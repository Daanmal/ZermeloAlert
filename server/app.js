import { randomUUID } from 'node:crypto'
import express from 'express'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

import {
  EVENT_KINDS,
  MAX_ACCOUNTS,
  MAX_TARGETS,
  POLL_SECONDS_MAX,
  POLL_SECONDS_MIN,
  Store,
  clampPollSeconds,
  normalizeEvents,
  normalizeTarget,
} from './store.js'
import { Watcher } from './watcher.js'
import {
  DEFAULT_NTFY_SERVER,
  NotifyError,
  sendNtfy,
  validatePriority,
  validateQuietHours,
  validateServer,
  validateTopic,
} from './notifier.js'
import { ZermeloClient, ZermeloError, resolvePortal } from './zermelo.js'
import { UpdateError, createUpdater } from './updater.js'
import { createStartup } from './startup.js'
import { isValidTimeZone } from './format.js'

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)))
const PUBLIC_DIR = path.join(ROOT, 'public')
const DIGEST_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/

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

function connectionSummary(connection, nowSeconds) {
  if (!connection?.accessToken) return { connected: false }
  return {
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
}

function accountLabel(account) {
  const label = typeof account?.label === 'string' ? account.label.trim() : ''
  if (label) return label
  return account?.connection?.userName?.trim() || account?.connection?.school?.trim() || 'Zermelo'
}

function normalizeAccountSelection(value, accounts) {
  const known = new Set(accounts.map((account) => account.id))
  if (value === undefined || value === null || value === 'all') return 'all'
  const list = Array.isArray(value) ? value : [value]
  const ids = [...new Set(list.map((id) => String(id ?? '').trim()).filter((id) => known.has(id)))]
  if (ids.length === 0) throw new SettingsError('Choose at least one Zermelo account for this destination.')
  return ids
}

function validateTargets(value, accounts) {
  if (!Array.isArray(value)) throw new SettingsError('Push destinations must be a list.')
  if (value.length > MAX_TARGETS) {
    throw new SettingsError(`Use at most ${MAX_TARGETS} push destinations.`)
  }

  const ids = new Set()
  return value.map((raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new SettingsError('One of the push destinations is not valid.')
    }

    const target = normalizeTarget(raw)
    if (ids.has(target.id)) throw new SettingsError('Two push destinations have the same id.')
    ids.add(target.id)

    const topic = String(raw.topic ?? '').trim()
    if (target.enabled && !topic) {
      throw new SettingsError(`Add an ntfy topic for “${target.label}” before turning it on.`)
    }
    target.topic = topic ? validateTopic(topic) : ''
    target.server = validateServer(raw.server)
    target.priority = validatePriority(raw.priority)
    target.quietHours = validateQuietHours(raw.quietHours)
    target.events = normalizeEvents(raw.events)
    target.accounts = normalizeAccountSelection(raw.accounts, accounts)
    target.language = raw.language === 'nl' ? 'nl' : 'en'
    target.template = raw.template === 'compact' ? 'compact' : 'detailed'
    target.label = String(raw.label ?? '').trim().slice(0, 40) || target.label

    if (target.enabled && !EVENT_KINDS.some((kind) => target.events[kind] === true)) {
      throw new SettingsError(`Choose at least one kind of warning for “${target.label}”.`)
    }
    return target
  })
}

function validateDigest(value, current) {
  if (value === undefined) return current
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new SettingsError('The daily summary setting is not valid.')
  }
  const enabled =
    typeof value.enabled === 'boolean' ? value.enabled : current?.enabled === true
  const time = value.time === undefined ? current?.time ?? '07:30' : String(value.time).trim()
  if (!DIGEST_TIME_PATTERN.test(time)) {
    throw new SettingsError('Choose a daily summary time such as 07:30.')
  }
  return {
    enabled,
    time,
    lastSentDate: current?.lastSentDate ?? null,
    lastSentByTarget: current?.lastSentByTarget ?? {},
    lastError: current?.lastError ?? null,
    lastAttemptAt: current?.lastAttemptAt ?? null,
  }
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
    sendAlert({ title, message, connection, target }) {
      return sendNtfy({
        server: ntfyBaseOverride ?? target?.server ?? DEFAULT_NTFY_SERVER,
        topic: target?.topic,
        title,
        message,
        priority: target?.priority ?? 4,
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
      fetchImpl: options.updateFetchImpl,
      platform: options.platform,
      localAppData: options.localAppData,
      spawnImpl: options.spawnImpl,
      logger,
    })

  const startup =
    options.startup ??
    createStartup({
      root: ROOT,
      platform: options.platform,
      spawnImpl: options.startupSpawnImpl,
      logger,
    })

  const snapshot = () => {
    const current = store.get()
    const nowSeconds = Math.floor(Date.now() / 1000)
    const accounts = (current.accounts ?? []).map((account) => ({
      id: account.id,
      label: accountLabel(account),
      connection: connectionSummary(account.connection, nowSeconds),
      lessons: account.lessons ?? [],
      alerts: (account.alerts ?? []).slice(0, 25),
      stats: { warningsSent: account.stats?.warningsSent ?? 0 },
      baselineAt: account.baselineAt ?? null,
      lastCheckAt: account.lastCheckAt ?? null,
      lastError: account.lastError ?? null,
      checking: watcher.isCheckingAccount(account.id),
    }))

    return {
      accounts,
      notifications: {
        targets: current.notifications?.targets ?? [],
      },
      watcher: {
        pollSeconds: watcher.pollSeconds,
        timeZone,
        watchDays: watcher.watchDays,
        checking: watcher.isChecking,
        includeStudyHours: current.watcher?.includeStudyHours !== false,
      },
      digest: current.digest ?? null,
      stats: {
        accounts: accounts.length,
        warningsSent: accounts.reduce((sum, account) => sum + account.stats.warningsSent, 0),
      },
    }
  }

  const app = express()
  app.disable('x-powered-by')
  app.use(express.json({ limit: '128kb' }))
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
    '/api/accounts',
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
      const nowMs = Date.now()

      const reconnectId = typeof body.accountId === 'string' ? body.accountId : null
      if (reconnectId) {
        const existing = (store.get().accounts ?? []).find((account) => account.id === reconnectId)
        if (!existing) throw new SettingsError('That Zermelo account is no longer in this app.')
        watcher.invalidate(reconnectId)
        await watcher.drain(reconnectId)
        store.update((current) => {
          const account = current.accounts.find((entry) => entry.id === reconnectId)
          account.connection = {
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
          if (!account.label || account.label === 'Zermelo') account.label = me.name || account.label
          account.appointments = {}
          account.lessons = []
          account.baselineAt = null
          account.lastCheckAt = null
          account.lastError = null
        })
        const check = await watcher.check('reconnect', reconnectId)
        res.json({ ok: true, accountId: reconnectId, check, state: snapshot() })
        return
      }

      if ((store.get().accounts ?? []).length >= MAX_ACCOUNTS) {
        throw new SettingsError(`Use at most ${MAX_ACCOUNTS} Zermelo accounts.`)
      }

      const accountId = randomUUID()
      store.update((current) => {
        current.accounts.push({
          id: accountId,
          label: String(body.label ?? '').trim().slice(0, 40) || me.name || school || 'Zermelo',
          connection: {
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
          },
          appointments: {},
          lessons: [],
          alerts: [],
          stats: { warningsSent: 0 },
          baselineAt: null,
          lastCheckAt: null,
          lastError: null,
        })
      })

      const check = await watcher.check('connect', accountId)
      res.json({ ok: true, accountId, check, state: snapshot() })
    }),
  )

  app.post(
    '/api/connect',
    route(async (req, res) => {
      // Kept for older dashboards and bookmarks: connect a first account.
      const body = req.body ?? {}
      const { portalUrl, school, host } = resolvePortal({
        school: body.school,
        baseUrlOverride: portalBaseOverride,
      })
      const client = new ZermeloClient({ baseUrl: portalUrl })
      const token = await client.exchangeCode(body.code)
      const me = await client.whoAmI(token.accessToken)
      if ((store.get().accounts ?? []).length >= MAX_ACCOUNTS) {
        throw new SettingsError(`Use at most ${MAX_ACCOUNTS} Zermelo accounts.`)
      }
      const accountId = randomUUID()
      const nowMs = Date.now()
      store.update((current) => {
        current.accounts.push({
          id: accountId,
          label: me.name || school || 'Zermelo',
          connection: {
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
          },
          appointments: {},
          lessons: [],
          alerts: [],
          stats: { warningsSent: 0 },
          baselineAt: null,
          lastCheckAt: null,
          lastError: null,
        })
      })
      const check = await watcher.check('connect', accountId)
      res.json({ ok: true, accountId, check, state: snapshot() })
    }),
  )

  app.patch(
    '/api/accounts/:id',
    route(async (req, res) => {
      const account = (store.get().accounts ?? []).find((entry) => entry.id === req.params.id)
      if (!account) throw new SettingsError('That Zermelo account is no longer in this app.')
      const label = String(req.body?.label ?? '').trim().slice(0, 40)
      if (!label) throw new SettingsError('Give this account a name.')
      store.update((current) => {
        const entry = current.accounts.find((candidate) => candidate.id === req.params.id)
        if (entry) entry.label = label
      })
      res.json({ ok: true, state: snapshot() })
    }),
  )

  app.delete(
    '/api/accounts/:id',
    route(async (req, res) => {
      const account = (store.get().accounts ?? []).find((entry) => entry.id === req.params.id)
      if (!account) throw new SettingsError('That Zermelo account is no longer in this app.')
      watcher.invalidate(req.params.id)
      await watcher.drain(req.params.id)
      store.update((current) => {
        current.accounts = current.accounts.filter((entry) => entry.id !== req.params.id)
        // Do not leave a destination routed only to an account that is gone:
        // its routing select would otherwise have no valid option in the UI.
        for (const target of current.notifications?.targets ?? []) {
          if (!Array.isArray(target.accounts)) continue
          target.accounts = target.accounts.filter((id) => id !== req.params.id)
          if (target.accounts.length === 0) target.accounts = 'all'
        }
      })
      res.json({ ok: true, state: snapshot() })
    }),
  )

  app.post(
    '/api/accounts/:id/check',
    route(async (req, res) => {
      const account = (store.get().accounts ?? []).find((entry) => entry.id === req.params.id)
      if (!account) throw new SettingsError('That Zermelo account is no longer in this app.')
      const check = await watcher.check('manual', req.params.id)
      res.json({ ...check, state: snapshot() })
    }),
  )

  app.patch(
    '/api/settings',
    route(async (req, res) => {
      const body = req.body ?? {}
      const current = store.get()
      let targets = current.notifications?.targets ?? []
      if (body.notifications?.targets !== undefined) {
        targets = validateTargets(body.notifications.targets, current.accounts ?? [])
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

      const digest = validateDigest(body.digest, current.digest)

      store.update((next) => {
        next.notifications = { targets }
        if (pollSeconds !== null || includeStudyHours !== null) {
          next.watcher = { ...(next.watcher ?? {}) }
          if (pollSeconds !== null) next.watcher.pollSeconds = pollSeconds
          if (includeStudyHours !== null) next.watcher.includeStudyHours = includeStudyHours
        }
        next.digest = digest
      })
      if (pollSeconds !== null) watcher.setPollSeconds(pollSeconds)
      res.json({ ok: true, state: snapshot() })
    }),
  )

  app.post(
    '/api/test-notification',
    route(async (req, res) => {
      const body = req.body ?? {}
      const current = store.get()
      let target = null

      if (body.targetId) {
        target = (current.notifications?.targets ?? []).find((entry) => entry.id === body.targetId) ?? null
        if (!target) throw new SettingsError('That push destination is no longer in this app.')
      } else if (body.target && typeof body.target === 'object') {
        target = normalizeTarget(body.target)
        target.topic = validateTopic(body.target.topic)
        target.server = validateServer(body.target.server)
        target.priority = validatePriority(body.target.priority)
      } else if (Array.isArray(body.topic) || typeof body.topic === 'string') {
        // Older dashboard: one topic and server.
        target = normalizeTarget({
          label: 'Test',
          topic: body.topic,
          server: body.baseUrl,
          enabled: true,
        })
      } else {
        target = (current.notifications?.targets ?? []).find((entry) => entry.enabled && entry.topic) ?? null
      }

      if (!target?.topic) throw new SettingsError('Add an ntfy topic before sending a test.')
      const language = target.language === 'nl' ? 'nl' : 'en'
      await sendNtfy({
        server: ntfyBaseOverride ?? target.server ?? DEFAULT_NTFY_SERVER,
        topic: target.topic,
        title: language === 'nl' ? 'Zermelo Alert werkt' : 'Zermelo Alert is working',
        message:
          language === 'nl'
            ? 'Testmelding. Een geannuleerde, gewijzigde of verwijderde les komt er zo uit te zien, met de gegevens die Zermelo geeft.'
            : 'Test warning. A cancelled, changed or removed lesson will arrive like this, with the details Zermelo provides.',
        priority: target.priority ?? 4,
        tags: ['warning', 'school'],
      })
      res.json({ ok: true })
    }),
  )

  app.post(
    '/api/check',
    route(async (req, res) => {
      const result = await watcher.checkAll('manual')
      res.json({ ...result, state: snapshot() })
    }),
  )

  app.get(
    '/api/digest',
    route(async (req, res) => {
      res.json(store.get().digest ?? null)
    }),
  )

  app.get(
    '/api/startup',
    route(async (req, res) => {
      res.json(await startup.status())
    }),
  )

  app.post(
    '/api/startup',
    route(async (req, res) => {
      if (typeof req.body?.enabled !== 'boolean') {
        throw new SettingsError('Choose whether Zermelo Alert should start when you sign in.')
      }
      const result = await startup.setEnabled(req.body.enabled)
      if (result.supported === false) {
        res.status(400).json(result)
        return
      }
      res.json(result)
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
      if (!status.setupDownloadUrl) {
        throw new UpdateError(
          'The latest release does not include the setup script. Download ZermeloAlert-Setup.bat from GitHub and run it to update.',
        )
      }
      if (typeof options.onStop !== 'function') {
        throw new UpdateError('Updating from the dashboard is not available in this copy.')
      }

      await updater.start({
        version: status.latestVersion,
        downloadUrl: status.setupDownloadUrl,
        port: options.port ?? req.socket.localPort,
        host: options.host,
      })
      res.json({ ok: true, version: status.latestVersion })
      // The setup script waits a few seconds, then replaces the files; this
      // process must be gone by then.
      setImmediate(() => options.onStop())
    }),
  )

  app.post(
    '/api/disconnect',
    route(async (req, res) => {
      // Older dashboard: remove every account.
      watcher.invalidate()
      await watcher.drain()
      store.update((current) => {
        current.accounts = []
      })
      res.json({ ok: true, state: snapshot() })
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
