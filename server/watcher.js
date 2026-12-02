import { randomUUID } from 'node:crypto'

import { DEFAULT_EVENTS, MAX_ALERTS, clampPollSeconds, normalizeEvents } from './store.js'
import { ALERTABLE_TYPES, isStudyOrChoice, normalizeAppointments, withLiveChoiceHours } from './lessons.js'
import { buildLessonAlert } from './notifier.js'
import { ZermeloError } from './zermelo.js'

/** A lesson that started longer ago than this is no longer worth a warning. */
export const ALERT_GRACE_SECONDS = 15 * 60

/** Keep remembered appointments this long so a cancellation is not announced twice. */
const PRUNE_SECONDS = 3 * 24 * 60 * 60

/** A mass disappearance is confirmed on the next check before it is announced. */
const MASS_REMOVAL_THRESHOLD = 5

const EVENT_ORDER = ['cancelled', 'removed', 'time', 'room', 'teacher', 'group']
const EVENT_RANK = new Map(EVENT_ORDER.map((kind, index) => [kind, index]))

export function isAlertableLesson(lesson, nowSeconds, includeStudyHours = true) {
  if (!lesson || !Number.isFinite(lesson.start)) return false
  if (lesson.start < nowSeconds - ALERT_GRACE_SECONDS) return false
  const type = typeof lesson.type === 'string' ? lesson.type.toLowerCase() : ''
  // An appointment without a type is treated as a lesson, as it was before.
  const lessonLike = !type || ALERTABLE_TYPES.has(type)
  if (includeStudyHours) return lessonLike || isStudyOrChoice(lesson)
  return lessonLike && !isStudyOrChoice(lesson)
}

export function isAlertable(lesson, nowSeconds, includeStudyHours = true) {
  return lesson?.cancelled === true && isAlertableLesson(lesson, nowSeconds, includeStudyHours)
}

function listEquals(left, right) {
  const a = Array.isArray(left) ? left : []
  const b = Array.isArray(right) ? right : []
  if (a.length !== b.length) return false
  const sortedA = [...a].sort()
  const sortedB = [...b].sort()
  return sortedA.every((value, index) => value === sortedB[index])
}

function sameTime(left, right) {
  return left?.start === right?.start && left?.end === right?.end
}

/** What changed between the previous poll and this one. */
function diffEvents(earlier, lesson, nowSeconds) {
  if (lesson.cancelled) {
    return earlier.cancelled ? [] : [{ kind: 'cancelled', since: nowSeconds }]
  }
  // A lesson that is back on the timetable updates silently.
  if (earlier.cancelled) return []

  const events = []
  if (!sameTime(earlier, lesson)) {
    events.push({
      kind: 'time',
      since: nowSeconds,
      from: { start: earlier.start, end: earlier.end },
      to: { start: lesson.start, end: lesson.end },
    })
  }
  if (!listEquals(earlier.locations, lesson.locations)) {
    events.push({ kind: 'room', since: nowSeconds, from: earlier.locations, to: lesson.locations })
  }
  if (!listEquals(earlier.teachers, lesson.teachers)) {
    events.push({ kind: 'teacher', since: nowSeconds, from: earlier.teachers, to: lesson.teachers })
  }
  if (!listEquals(earlier.groups, lesson.groups)) {
    events.push({ kind: 'group', since: nowSeconds, from: earlier.groups, to: lesson.groups })
  }
  return events
}

/**
 * Fold new changes into the ones still waiting to be delivered: keep the oldest
 * starting point and the newest destination, so a failed push retries with the
 * full old → new story.
 */
function isNoopEvent(event) {
  if (event.kind === 'cancelled' || event.kind === 'removed') return false
  if (event.kind === 'time') return sameTime(event.from, event.to)
  return listEquals(event.from, event.to)
}

function mergeEvents(pending, fresh) {
  const byKind = new Map(pending.map((event) => [event.kind, event]))
  for (const event of fresh) {
    const existing = byKind.get(event.kind)
    if (!existing) {
      byKind.set(event.kind, event)
      continue
    }
    const merged = { ...event, from: existing.from, since: existing.since }
    // A change that reverted before it was delivered is no change at all.
    if (isNoopEvent(merged)) byKind.delete(event.kind)
    else byKind.set(event.kind, merged)
  }
  return [...byKind.values()]
}

function sortEvents(events) {
  return [...events].sort((a, b) => (EVENT_RANK.get(a.kind) ?? 99) - (EVENT_RANK.get(b.kind) ?? 99))
}

function lessonSnapshot(lesson) {
  return {
    key: lesson.key,
    subject: lesson.subject,
    start: lesson.start,
    end: lesson.end,
    teachers: lesson.teachers ?? [],
    locations: lesson.locations ?? [],
    groups: lesson.groups ?? [],
    type: lesson.type,
    optional: lesson.optional === true,
    cancelled: lesson.cancelled === true,
    changeDescription: lesson.changeDescription ?? null,
    schedulerRemark: lesson.schedulerRemark ?? null,
  }
}

/**
 * Works out which lessons newly changed or were cancelled.
 *
 * `previous` holds what we already knew per appointment and `pending` holds
 * changes that still have to be delivered. `baseline` is false until the first
 * successful check after connecting: that check records the timetable without
 * warning about anything that was already true. Anything detected but not yet
 * sent stays in `pending`, so a failed push is retried and a restart does not
 * forget it.
 */
export function planAlerts({
  lessons,
  previous = {},
  baseline = false,
  nowSeconds,
  enabled = DEFAULT_EVENTS,
  includeStudyHours = true,
}) {
  const alerts = []
  const next = {}

  for (const lesson of lessons) {
    const earlier = previous[lesson.key]
    const earlierPending = Array.isArray(earlier?.pending) ? earlier.pending : []
    // A returned lesson must not reuse the batch of a removal that never went out.
    const hadRemoval =
      earlier?.removed === true || earlierPending.some((event) => event.kind === 'removed')
    const record = {
      cancelled: lesson.cancelled === true,
      removed: false,
      missingAt: null,
      start: lesson.start,
      end: lesson.end,
      locations: lesson.locations ?? [],
      teachers: lesson.teachers ?? [],
      groups: lesson.groups ?? [],
      snapshot: lessonSnapshot(lesson),
      firstSeen: earlier?.firstSeen ?? nowSeconds,
      lastSeen: nowSeconds,
      pending: earlierPending.filter((event) => event.kind !== 'removed'),
      // A batch keeps its identity through merges and retries; a new batch gets a new id.
      batchId: hadRemoval ? null : earlier?.batchId ?? null,
    }

    // Records written by an older version have no field values yet. Adopt them
    // quietly instead of announcing every room and teacher as "changed".
    const comparable = Boolean(
      earlier &&
        Array.isArray(earlier.locations) &&
        Array.isArray(earlier.teachers) &&
        Array.isArray(earlier.groups),
    )

    if (comparable) {
      record.pending = mergeEvents(record.pending, diffEvents(earlier, lesson, nowSeconds))
    } else if (!earlier && baseline && lesson.cancelled) {
      record.pending = mergeEvents(record.pending, [{ kind: 'cancelled', since: nowSeconds }])
    }

    // A cancellation supersedes changes; a restored lesson drops a stale cancellation.
    record.pending = record.pending.filter((event) =>
      lesson.cancelled ? event.kind === 'cancelled' : event.kind !== 'cancelled',
    )
    // A warning type that is switched off is forgotten, not replayed when it is switched back on.
    record.pending = record.pending.filter((event) => enabled[event.kind] === true)

    if (record.pending.length > 0) {
      if (!record.batchId) record.batchId = randomUUID()
    } else {
      record.batchId = null
    }

    if (baseline && record.pending.length > 0 && isAlertableLesson(lesson, nowSeconds, includeStudyHours)) {
      const events = sortEvents(record.pending)
      alerts.push({ lesson, events, id: `${lesson.key}@${record.batchId}` })
    } else if (!baseline || !isAlertableLesson(lesson, nowSeconds, includeStudyHours)) {
      record.pending = []
      record.batchId = null
    }

    next[lesson.key] = record
  }

  // Lessons that vanished from the timetable: warn once, then retry until delivered.
  const vanished = []
  for (const [key, earlier] of Object.entries(previous)) {
    if (next[key]) continue

    const record = {
      ...earlier,
      removed: earlier?.removed === true,
      missingAt: typeof earlier?.missingAt === 'number' ? earlier.missingAt : null,
      pending: Array.isArray(earlier?.pending) ? [...earlier.pending] : [],
    }

    if (!record.removed) {
      const worthWarning = Boolean(
        record.snapshot &&
          record.cancelled !== true &&
          isAlertableLesson(record.snapshot, nowSeconds, includeStudyHours),
      )

      if (!worthWarning) {
        // Nothing worth announcing: just remember that this one is gone.
        record.removed = true
        record.missingAt = null
        record.pending = []
        record.batchId = null
      } else if (record.missingAt === null) {
        // First time this lesson is missing. A pending change is moot now; the
        // mass check below decides whether to push right away or confirm first.
        record.pending = []
        record.batchId = null
        vanished.push({ key, record, fresh: true })
        continue
      } else {
        // It was held for confirmation and is still gone: announce it now.
        record.removed = true
        record.pending = [{ kind: 'removed', since: record.missingAt }]
        record.batchId = null
      }
    }

    vanished.push({ key, record, fresh: false })
  }

  // One bad response can hide many lessons at once. Confirm a mass disappearance
  // on the next check instead of flooding the phone with false removals.
  const holdMass = vanished.filter((entry) => entry.fresh).length >= MASS_REMOVAL_THRESHOLD

  for (const { key, record, fresh } of vanished) {
    if (fresh) {
      if (holdMass) {
        record.missingAt = nowSeconds
        record.pending = []
        record.batchId = null
      } else {
        record.removed = true
        record.pending = [{ kind: 'removed', since: nowSeconds }]
        record.batchId = null
      }
    }

    // A warning type that is switched off is forgotten, not replayed when it is switched back on.
    record.pending = record.pending.filter((event) => enabled[event.kind] === true)
    const alertable = Boolean(
      record.snapshot && isAlertableLesson(record.snapshot, nowSeconds, includeStudyHours),
    )

    if (record.pending.length > 0) {
      if (!record.batchId) record.batchId = randomUUID()
    } else {
      record.batchId = null
    }

    if (baseline && record.pending.length > 0 && alertable) {
      const events = sortEvents(record.pending)
      alerts.push({ lesson: record.snapshot, events, id: `${key}@${record.batchId}` })
    } else if (!baseline || !alertable) {
      record.pending = []
      record.batchId = null
    }

    // Keep vanished lessons briefly (a moved lesson keeps its instance id).
    if (nowSeconds - (record.lastSeen ?? 0) < PRUNE_SECONDS) next[key] = record
  }

  return { alerts, next }
}

export class Watcher {
  #store
  #clientFactory
  #notifier
  #pollMs
  #timeZone
  #watchDays
  #now
  #logger
  #inFlight = null
  #timer = null
  #generation = 0
  #lastLiveScheduleError = null

  constructor({
    store,
    clientFactory,
    notifier,
    pollMs = 60_000,
    timeZone = 'Europe/Amsterdam',
    watchDays = 14,
    now = () => Date.now(),
    logger = console,
  }) {
    this.#store = store
    this.#clientFactory = clientFactory
    this.#notifier = notifier
    this.#pollMs = pollMs
    this.#timeZone = timeZone
    this.#watchDays = watchDays
    this.#now = now
    this.#logger = logger
  }

  get pollSeconds() {
    return Math.max(1, Math.round(this.#pollMs / 1000))
  }

  get watchDays() {
    return this.#watchDays
  }

  get isChecking() {
    return this.#inFlight !== null
  }

  /** Changes how often the timetable is checked, without a restart. */
  setPollSeconds(seconds) {
    const next = clampPollSeconds(seconds)
    if (next * 1000 === this.#pollMs) return this.pollSeconds
    this.#pollMs = next * 1000
    if (this.#timer) this.#schedule()
    return this.pollSeconds
  }

  /** Makes a running check obsolete, e.g. when the linked account changes. */
  invalidate() {
    this.#generation += 1
  }

  /** Waits for a running check to settle. */
  async drain() {
    if (this.#inFlight) await this.#inFlight
  }

  #schedule() {
    // Replace the previous interval: changing the cadence must not leave the
    // old timer running alongside the new one.
    if (this.#timer) clearInterval(this.#timer)
    this.#timer = setInterval(() => {
      this.check('interval').catch(() => {})
    }, this.#pollMs)
    this.#timer.unref?.()
  }

  start() {
    if (this.#timer) return
    this.#schedule()
    this.check('startup').catch(() => {})
  }

  stop() {
    if (this.#timer) {
      clearInterval(this.#timer)
      this.#timer = null
    }
  }

  /** Ask for a check. A second call while one runs returns the same promise. */
  check(reason = 'manual') {
    if (this.#inFlight) return this.#inFlight
    this.#inFlight = this.#run(reason).finally(() => {
      this.#inFlight = null
    })
    return this.#inFlight
  }

  async #refreshIfNeeded(connection, client, nowMs) {
    if (!connection.expiresAt) return
    const expiresIn = connection.expiresAt - Math.floor(nowMs / 1000)
    if (expiresIn > 120) return

    if (!connection.refreshToken) {
      throw new ZermeloError(
        'Your Zermelo link has expired. Generate a new code in the portal (Koppelingen → Koppel App) and connect again.',
      )
    }

    const fresh = await client.refresh(connection.refreshToken)
    connection.accessToken = fresh.accessToken
    connection.refreshToken = fresh.refreshToken ?? connection.refreshToken
    connection.expiresAt = fresh.expiresIn ? Math.floor(nowMs / 1000) + fresh.expiresIn : null
    this.#store.save()
  }

  async #run(reason) {
    const state = this.#store.get()
    const connection = state.connection
    if (!connection?.accessToken) return { ok: false, skipped: true, error: 'Not connected to Zermelo.' }

    const generation = this.#generation
    const nowMs = this.#now()
    const nowSeconds = Math.floor(nowMs / 1000)

    try {
      const client = this.#clientFactory(connection)
      await this.#refreshIfNeeded(connection, client, nowMs)
      if (generation !== this.#generation) return { ok: false, stale: true }

      const from = nowMs - 12 * 60 * 60 * 1000
      const to = nowMs + this.#watchDays * 24 * 60 * 60 * 1000
      const appointments = await client.getAppointments({
        token: connection.accessToken,
        userCode: connection.userCode || '~me',
        from,
        to,
      })

      if (generation !== this.#generation) return { ok: false, stale: true }

      // Choice hours and self-study only exist on the live schedule. Without
      // them the dashboard shows an incomplete timetable.
      let liveAppointments = []
      if (
        connection.userCode &&
        connection.isStudent !== false &&
        typeof client.getLiveschedule === 'function'
      ) {
        try {
          liveAppointments = await client.getLiveschedule({
            token: connection.accessToken,
            userCode: connection.userCode,
            from,
            to,
          })
          this.#lastLiveScheduleError = null
        } catch (error) {
          const message = error?.message ?? 'Could not read the live schedule.'
          // Warn once per distinct problem instead of on every poll.
          if (message !== this.#lastLiveScheduleError) {
            this.#lastLiveScheduleError = message
            this.#logger.warn?.(`[zermelo-alert] choice hours unavailable: ${message}`)
          }
        }

        if (generation !== this.#generation) return { ok: false, stale: true }
      }

      const lessons = normalizeAppointments(withLiveChoiceHours(appointments, liveAppointments))
      if (lessons.length > 400) {
        throw new ZermeloError(
          `Zermelo returned ${lessons.length} appointments, which is far more than one person's timetable. Nothing was changed and no warnings were sent; check that the link code belongs to your own account.`,
        )
      }

      const baseline = typeof state.baselineAt === 'number'
      const { alerts, next } = planAlerts({
        lessons,
        previous: state.appointments ?? {},
        baseline,
        nowSeconds,
        enabled: normalizeEvents(state.notifications.events, DEFAULT_EVENTS),
        includeStudyHours: state.watcher?.includeStudyHours !== false,
      })

      state.appointments = next
      state.lessons = lessons
      state.lastCheckAt = nowMs
      state.lastError = null
      if (!baseline) state.baselineAt = nowMs
      this.#store.save()

      let delivered = 0
      for (const alert of alerts) {
        if (generation !== this.#generation) return { ok: false, stale: true }
        if (await this.#deliver(alert, state, nowMs)) delivered += 1
      }

      return { ok: true, reason, alerts: alerts.length, delivered }
    } catch (error) {
      if (generation !== this.#generation) return { ok: false, stale: true }
      const message = error?.message ?? 'Zermelo check failed.'
      state.lastError = { at: nowMs, message, details: error?.details ?? null }
      this.#store.save()
      this.#logger.warn?.(`[zermelo-alert] ${message}`)
      return { ok: false, reason, error: message, details: error?.details ?? null }
    }
  }

  async #deliver(alert, state, nowMs) {
    const { lesson, events, id } = alert
    const notifications = state.notifications ?? {}
    const record = state.appointments?.[lesson.key]

    // A switch may have been turned off while this check was fetching or while
    // an earlier alert was being sent: never push a kind that is now off.
    const enabled = normalizeEvents(notifications.events, DEFAULT_EVENTS)
    const deliverable = events.filter((event) => enabled[event.kind] === true)

    // The study-hours switch may have been turned off while this check ran.
    if (deliverable.length === 0 || (state.watcher?.includeStudyHours === false && isStudyOrChoice(lesson))) {
      if (record) {
        record.pending = []
        record.batchId = null
      }
      this.#store.save()
      return false
    }

    const built = buildLessonAlert(lesson, deliverable, { timeZone: this.#timeZone })

    if (!notifications.enabled || !notifications.topic) {
      this.#record(state, {
        id,
        lesson,
        events: built.events,
        title: built.title,
        at: nowMs,
        delivered: false,
        error: 'Push warnings were off.',
      })
      if (record) {
        record.pending = []
        record.batchId = null
      }
      this.#store.save()
      return false
    }

    try {
      await this.#notifier.sendAlert({
        lesson,
        events: built.events,
        title: built.title,
        message: built.message,
        connection: state.connection,
        notifications,
      })
      if (record) {
        record.pending = []
        record.batchId = null
      }
      state.stats = { ...(state.stats ?? {}), warningsSent: (state.stats?.warningsSent ?? 0) + 1 }
      this.#record(state, { id, lesson, events: built.events, title: built.title, at: nowMs, delivered: true })
      // Persist immediately: a restart must not repeat a warning that was already sent.
      this.#store.save()
      return true
    } catch (error) {
      this.#record(state, {
        id,
        lesson,
        events: built.events,
        title: built.title,
        at: nowMs,
        delivered: false,
        error: error?.message ?? 'Could not send the warning.',
      })
      this.#store.save()
      this.#logger.warn?.(`[zermelo-alert] could not send a warning: ${error?.message}`)
      return false
    }
  }

  #record(state, { id, lesson, events, title, at, delivered, error = null }) {
    if (!Array.isArray(state.alerts)) state.alerts = []
    const existing = state.alerts.find((entry) => entry.id === id)

    if (existing) {
      existing.at = at
      existing.title = title
      existing.lesson = lessonSnapshot(lesson)
      existing.events = events
      existing.delivered = delivered
      existing.error = error
      existing.attempts = (existing.attempts ?? 1) + 1
    } else {
      state.alerts.push({
        id,
        at,
        title,
        lesson: lessonSnapshot(lesson),
        events,
        delivered,
        error,
        attempts: 1,
      })
    }

    state.alerts.sort((a, b) => b.at - a.at)
    if (state.alerts.length > MAX_ALERTS) state.alerts.length = MAX_ALERTS
  }
}
