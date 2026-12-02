import express from 'express'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

import {
  DEFAULT_EVENTS,
  EVENT_KINDS,
  POLL_SECONDS_MAX,
  POLL_SECONDS_MIN,
  Store,
  clampPollSeconds,
  normalizeEvents,
} from './store.js'
import { Watcher } from './watcher.js'
import { DEFAULT_NTFY_SERVER, NotifyError, sendNtfy, validateServer, validateTopic } from './notifier.js'
import { ZermeloClient, ZermeloError, resolvePortal } from './zermelo.js'
import { UpdateError, createUpdater } from './updater.js'
import { isValidTimeZone } from './format.js'

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)))
const PUBLIC_DIR = path.join(ROOT, 'public')

class SettingsError extends Error {}

/** A browser form on another site must not be able to start an update here. */
function isSameOrigin(request) {
  const origin = request.get('origin')
  if (!origin) return true
  try {
    return new URL(origin).host === request.get('host')
  } catch {
    return false
  }
}

function connectionStatus(connection, nowSeconds) {
  if (!connection?.expiresAt) return 'ok'
  if (connection.expiresAt <= nowSeconds) return 'expired'
  if (connection.expiresAt - nowSeconds < 14 * 24 * 60 * 60) return 'expiring'
  return 'ok'
}

export function createApp(options = {}) {
  const logger = options.logger ?? console
  const dataFile = options.dataFile ?? process.env.DATA_FILE ?? path.join(ROOT, 'data', 'state.json')
  const portalBaseOverride = options.portalBaseOverride ?? process.env.ZERMELO_BASE_URL ?? null
  const ntfyBaseOverride = options.ntfyBaseOverride ?? process.env.NTFY_BASE_URL ?? null
  const timeZone = options.timeZone ?? process.env.SCHOOL_TIME_ZONE ?? 'Europe/Amsterdam'
  const watchDays = options.watchDays ?? 14

  if (!isValidTimeZone(timeZone)) {
    throw new Error(`Unknown time zone “${timeZone}”. Use an IANA name such as Europe/Amsterdam.`)
  }

  const store = new Store(dataFile, { logger })
  const state = store.get()
  // The saved setting wins; POLL_SECONDS is only the default for a fresh install.
  const pollMs = options.pollMs ?? clampPollSeconds(state.watcher?.pollSeconds ?? process.env.POLL_SECONDS) * 1000

  const notifier = {
    sendAlert({ title, message, connection, notifications }) {
      return sendNtfy({
        server: ntfyBaseOverride ?? notifications.baseUrl ?? DEFAULT_NTFY_SERVER,
        topic: notifications.topic,
        title,
        message,
        priority: 4,
        tags: ['warning', 'school'],
        click: connection?.portalUrl ?? null,
      })
    },
  }

  const watcher = new Watcher({
    store,
    notifier,
    pollMs,
    timeZone,
    watchDays,
    logger,
    clientFactory: (connection) => new ZermeloClient({ baseUrl: portalBaseOverride ?? connection.portalUrl }),
  })

  const updater =
    options.updater ??
    createUpdater({
      root: ROOT,
      dataFile,
      fetchImpl: options.updateFetchImpl,
      platform: options.platform,
      localAppData: options.localAppData,
      spawnImpl: options.spawnImpl,
      logger,
    })

  const snapshot = () => {
    const state = store.get()
    const connection = state.connection
    const nowSeconds = Math.floor(Date.now() / 1000)

    return {
      connection: connection
        ? {
            connected: true,
            school: connection.school ?? null,
            host: connection.host ?? connection.portalUrl ?? null,
            portalUrl: connection.portalUrl ?? null,
            userName: connection.userName ?? null,
            isStudent: connection.isStudent === true,
            connectedAt: connection.connectedAt ?? null,
            expiresAt: connection.expiresAt ?? null,
            status: connectionStatus(connection, nowSeconds),
          }
        : { connected: false },
      notifications: {
        enabled: state.notifications.enabled === true,
        topic: state.notifications.topic ?? '',
        baseUrl: state.notifications.baseUrl ?? DEFAULT_NTFY_SERVER,
        events: normalizeEvents(state.notifications.events, DEFAULT_EVENTS),
      },
      watcher: {
        pollSeconds: watcher.pollSeconds,
        timeZone,
        watchDays: watcher.watchDays,
        checking: watcher.isChecking,
        includeStudyHours: state.watcher?.includeStudyHours !== false,
      },
      baselineAt: state.baselineAt ?? null,
      lastCheckAt: state.lastCheckAt ?? null,
      lastError: state.lastError ?? null,
      lessons: state.lessons ?? [],
      alerts: (state.alerts ?? []).slice(0, 25),
      stats: { warningsSent: state.stats?.warningsSent ?? 0 },
    }
  }

  const app = express()
  app.disable('x-powered-by')
  app.use(express.json({ limit: '64kb' }))
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff')
    res.set('Referrer-Policy', 'no-referrer')
    if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store')
    next()
  })

  const route = (handler) => async (req, res, next) => {
    try {
      await handler(req, res)
    } catch (error) {
      if (res.headersSent) return next(error)
      const known =
        error instanceof ZermeloError ||
        error instanceof NotifyError ||
        error instanceof SettingsError ||
        error instanceof UpdateError
      res.status(known ? 400 : 500).json({
        error: error?.message ?? 'Something went wrong.',
        details: error?.details ?? null,
      })
    }
  }

  app.get('/api/health', (req, res) => {
    res.json({ ok: true, app: 'zermelo-alert' })
  })

  app.get('/api/state', (req, res) => {
    res.json(snapshot())
  })

  app.post(
    '/api/connect',
    route(async (req, res) => {
      const body = req.body ?? {}
      const { portalUrl, school, host } = resolvePortal({
        school: body.school,
        baseUrlOverride: portalBaseOverride,
      })

      logger.info?.(`[zermelo-alert] linking ${host}`)
      const client = new ZermeloClient({ baseUrl: portalUrl })
      const token = await client.exchangeCode(body.code)
      const me = await client.whoAmI(token.accessToken)

      // A check that overlapped the link exchange belongs to the old account:
      // make it obsolete, wait for it to settle, then swap the state atomically.
      watcher.invalidate()
      await watcher.drain()

      const nowMs = Date.now()
      store.update((state) => {
        state.connection = {
          school,
          host,
          portalUrl,
          accessToken: token.accessToken,
          refreshToken: token.refreshToken,
          expiresAt: token.expiresIn ? Math.floor(nowMs / 1000) + token.expiresIn : null,
          userCode: me.code,
          userName: me.name,
          isStudent: me.isStudent,
          connectedAt: nowMs,
        }
        state.appointments = {}
        state.lessons = []
        state.alerts = []
        state.stats = { warningsSent: 0 }
        state.baselineAt = null
        state.lastCheckAt = null
        state.lastError = null
      })

      const check = await watcher.check('connect')
      res.json({ ok: true, check, state: snapshot() })
    }),
  )

  app.post(
    '/api/disconnect',
    route(async (req, res) => {
      watcher.invalidate()
      await watcher.drain()
      store.update((state) => {
        state.connection = null
        state.appointments = {}
        state.lessons = []
        state.alerts = []
        state.stats = { warningsSent: 0 }
        state.baselineAt = null
        state.lastCheckAt = null
        state.lastError = null
      })
      res.json({ ok: true, state: snapshot() })
    }),
  )

  app.patch(
    '/api/settings',
    route(async (req, res) => {
      const body = req.body ?? {}
      const incoming = body.notifications ?? {}
      const current = store.get().notifications
      const currentEvents = normalizeEvents(current.events, DEFAULT_EVENTS)

      const enabled = typeof incoming.enabled === 'boolean' ? incoming.enabled : current.enabled === true
      const rawTopic =
        incoming.topic === undefined ? current.topic ?? '' : String(incoming.topic ?? '').trim()
      const topic = rawTopic ? validateTopic(rawTopic) : ''
      const baseUrl = incoming.baseUrl === undefined ? current.baseUrl ?? DEFAULT_NTFY_SERVER : validateServer(incoming.baseUrl)
      const events = normalizeEvents(incoming.events, currentEvents)

      if (enabled && !topic) throw new NotifyError('Add an ntfy topic before turning push warnings on.')
      if (enabled && !EVENT_KINDS.some((kind) => events[kind])) {
        throw new SettingsError('Choose at least one kind of warning before turning push warnings on.')
      }

      let pollSeconds = null
      if (body.watcher && body.watcher.pollSeconds !== undefined) {
        const seconds = Number(body.watcher.pollSeconds)
        if (!Number.isFinite(seconds) || seconds < POLL_SECONDS_MIN || seconds > POLL_SECONDS_MAX) {
          throw new SettingsError(
            `Choose a check interval between ${POLL_SECONDS_MIN} and ${POLL_SECONDS_MAX} seconds.`,
          )
        }
        pollSeconds = Math.round(seconds)
      }

      let includeStudyHours = null
      if (body.watcher && body.watcher.includeStudyHours !== undefined) {
        if (typeof body.watcher.includeStudyHours !== 'boolean') {
          throw new SettingsError('Choose whether to watch self-study and choice hours.')
        }
        includeStudyHours = body.watcher.includeStudyHours
      }

      store.update((next) => {
        next.notifications = { enabled, topic, baseUrl, events }
        if (pollSeconds !== null || includeStudyHours !== null) {
          next.watcher = { ...(next.watcher ?? {}) }
          if (pollSeconds !== null) next.watcher.pollSeconds = pollSeconds
          if (includeStudyHours !== null) next.watcher.includeStudyHours = includeStudyHours
        }
      })
      if (pollSeconds !== null) watcher.setPollSeconds(pollSeconds)
      res.json({ ok: true, state: snapshot() })
    }),
  )

  app.post(
    '/api/test-notification',
    route(async (req, res) => {
      const body = req.body ?? {}
      const notifications = store.get().notifications
      const topic = validateTopic(body.topic ?? notifications.topic)
      await sendNtfy({
        server: ntfyBaseOverride ?? validateServer(body.baseUrl ?? notifications.baseUrl ?? DEFAULT_NTFY_SERVER),
        topic,
        title: 'Zermelo Alert is working',
        message:
          'Test warning. A cancelled, changed or removed lesson will arrive like this, with the details Zermelo provides.',
        priority: 4,
        tags: ['warning', 'school'],
      })
      res.json({ ok: true })
    }),
  )

  app.post(
    '/api/check',
    route(async (req, res) => {
      const result = await watcher.check('manual')
      res.json({ ...result, state: snapshot() })
    }),
  )

  app.get(
    '/api/update',
    route(async (req, res) => {
      res.json(await updater.check())
    }),
  )

  app.post(
    '/api/update',
    route(async (req, res) => {
      if (!isSameOrigin(req)) {
        res.status(403).json({ error: 'This update request did not come from the dashboard.' })
        return
      }
      if (req.body?.confirm !== true) {
        throw new UpdateError('Confirm the update before installing it.')
      }

      const status = await updater.check()
      if (!status.updateAvailable) throw new UpdateError('Zermelo Alert is already up to date.')
      if (!status.canUpdate) {
        throw new UpdateError(
          'This app cannot update itself. Download ZermeloAlert-Setup.bat from GitHub and run it to update.',
        )
      }
      if (typeof options.onStop !== 'function') {
        throw new UpdateError('Updating from the dashboard is not available in this copy.')
      }

      await updater.start({
        commit: status.latestCommit,
        port: options.port ?? req.socket.localPort,
        host: options.host,
      })
      res.json({ ok: true, commit: status.latestCommit })
      // The setup script waits a few seconds, then replaces the files; this
      // process must be gone by then.
      setImmediate(() => options.onStop())
    }),
  )

  app.post(
    '/api/stop',
    (req, res) => {
      if (typeof options.onStop !== 'function') {
        res.status(501).json({ error: 'Stopping from the dashboard is not available in this copy.' })
        return
      }
      res.json({ ok: true })
      // Let the response reach the browser before the app shuts down.
      setImmediate(() => options.onStop())
    },
  )

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Unknown API route.' })
  })

  app.use(express.static(PUBLIC_DIR, { maxAge: 0 }))

  app.use((error, req, res, next) => {
    logger.error?.('[zermelo-alert] unexpected error', error)
    if (res.headersSent) return next(error)
    res.status(500).json({ error: 'Unexpected server error.' })
  })

  app.locals.watcher = watcher

  return app
}
