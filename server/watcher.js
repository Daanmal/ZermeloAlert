import { randomUUID } from 'node:crypto'

import { DEFAULT_EVENTS, EVENT_KINDS, MAX_ALERTS, clampPollSeconds, normalizeEvents } from './store.js'
import { ALERTABLE_TYPES, isStudyOrChoice, normalizeAppointments, withLiveChoiceHours } from './lessons.js'
import { buildLessonAlert, describeEvents, isQuietHours } from './notifier.js'
import { formatClock, formatDateKey } from './format.js'
import { ZermeloError } from './zermelo.js'

/** A lesson that started longer ago than this is no longer worth a warning. */
export const ALERT_GRACE_SECONDS = 15 * 60

/** Keep remembered appointments this long so a cancellation is not announced twice. */
const PRUNE_SECONDS = 3 * 24 * 60 * 60

/** A mass disappearance is confirmed on the next check before it is announced. */
const MASS_REMOVAL_THRESHOLD = 5

/** Do not retry a failed digest more often than this. */
const DIGEST_RETRY_MS = 10 * 60 * 1000

const EVENT_ORDER = ['cancelled', 'removed', 'added', 'time', 'room', 'teacher', 'group', 'content']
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
function diffEvents(earlier, lesson, nowSeconds, { fields = true, content = true } = {}) {
  if (lesson.cancelled) {
    return earlier.cancelled ? [] : [{ kind: 'cancelled', since: nowSeconds }]
  }
  // A lesson that is back on the timetable updates silently.
  if (earlier.cancelled) return []

  const events = []
  if (!fields) return events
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
  if (!content) return events
  const earlierContent = typeof earlier.content === 'string' ? earlier.content : null
  const lessonContent = typeof lesson.content === 'string' ? lesson.content : null
  if (earlierContent !== lessonContent) {
    events.push({ kind: 'content', since: nowSeconds, from: earlierContent, to: lessonContent })
  }
  return events
}

/**
 * Fold new changes into the ones still waiting to be delivered: keep the oldest
 * starting point and the newest destination, so a failed push retries with the
 * full old → new story.
 */
function isNoopEvent(event) {
  if (event.kind === 'cancelled' || event.kind === 'removed' || event.kind === 'added') return false
  if (event.kind === 'time') return sameTime(event.from, event.to)
  if (event.kind === 'content') return (event.from ?? null) === (event.to ?? null)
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
    content: lesson.content ?? null,
  }
}

function targetPlan(targets) {
  if (!Array.isArray(targets)) return []
  const seen = new Set()
  const plan = []
  for (const target of targets) {
    if (!target || typeof target !== 'object') continue
    const id = typeof target.id === 'string' ? target.id : ''
    if (!id || seen.has(id)) continue
    seen.add(id)
    plan.push({ id, events: normalizeEvents(target.events) })
  }
  return plan
}

function wantsKind(targets, kind) {
  if (targets.length === 0) return true
  return targets.some((target) => target.events[kind] === true)
}

function targetQueues(earlier, targets) {
  const queues = {}
  const prior = earlier?.pendingByTarget
  const globalPending = Array.isArray(earlier?.pending) ? earlier.pending : []

  for (const target of targets) {
    let queue = Array.isArray(prior?.[target.id]) ? [...prior[target.id]] : []
    // Records written before v2 had one pending list. Adopt it into every
    // destination that now exists instead of losing an undelivered warning.
    if (!prior && globalPending.length > 0) queue = mergeEvents(queue, globalPending)
    queues[target.id] = queue.filter((event) => target.events[event?.kind] === true)
  }

  let global = []
  if (targets.length === 0) {
    global = mergeEvents([], globalPending)
    if (!prior && globalPending.length === 0 && earlier?.pendingByTarget) {
      global = mergeEvents([], Object.values(earlier.pendingByTarget).flat())
    }
  }
  return { queues, global }
}

function addEvents(queues, global, targets, events) {
  if (!Array.isArray(events) || events.length === 0) return { queues, global }
  if (targets.length === 0) {
    return { queues, global: mergeEvents(global, events.filter((event) => wantsKind(targets, event.kind))) }
  }
  for (const target of targets) {
    const fresh = events.filter((event) => target.events[event?.kind] === true)
    if (fresh.length > 0) queues[target.id] = mergeEvents(queues[target.id] ?? [], fresh)
  }
  return { queues, global }
}

function unionOf(queues) {
  const byKind = new Map()
  for (const list of Object.values(queues)) {
    for (const event of list) {
      if (event?.kind) byKind.set(event.kind, event)
    }
  }
  return [...byKind.values()]
}

function queuesWithEvents(queues) {
  const result = {}
  for (const [id, events] of Object.entries(queues)) {
    if (Array.isArray(events) && events.length > 0) result[id] = [...events]
  }
  return result
}

function hasQueues(record) {
  const queues = record?.pendingByTarget
  if (!queues || typeof queues !== 'object') return false
  return Object.values(queues).some((events) => Array.isArray(events) && events.length > 0)
}

function anyPending(record) {
  return hasQueues(record) || (Array.isArray(record?.pending) && record.pending.length > 0)
}

function clearQueues(record) {
  record.pendingByTarget = {}
  record.pending = []
  record.batchId = null
}

/**
 * Works out which lessons newly changed or were cancelled.
 *
 * `previous` holds what we already knew per appointment and `pendingByTarget`
 * holds changes that still have to be delivered to each destination. `baseline`
 * is false until the first successful check after connecting: that check
 * records the timetable without warning about anything that was already true.
 * Anything detected but not yet sent stays queued per destination, so one failed
 * or quiet destination does not repeat a warning on the destinations that
 * already received it.
 *
 * The timetable is fetched for a fixed window that moves forward every check.
 * `knownUntil` is the end of the window the previous check covered: a lesson
 * that first appears beyond it was always on the timetable and only came into
 * view, so it is recorded without an `added` warning. A cancelled lesson is
 * the exception: it is announced when it first appears, even beyond that
 * horizon, because the cancellation itself is news.
 */
export function planAlerts({
  lessons,
  previous = {},
  baseline = false,
  nowSeconds,
  knownUntil = null,
  targets = [],
  enabled = null,
  includeStudyHours = true,
}) {
  const alerts = []
  const next = {}
  let targetList = targetPlan(targets)
  // Older callers passed one `enabled` switch set instead of destinations.
  if (targetList.length === 0 && enabled && typeof enabled === 'object') {
    targetList = [{ id: 'default', events: normalizeEvents(enabled) }]
  }

  for (const lesson of lessons) {
    const earlier = previous[lesson.key]
    const earlierQueues = earlier?.pendingByTarget ?? {}
    // A returned lesson must not reuse the batch of a removal that never went out.
    const hadRemoval =
      earlier?.removed === true ||
      (Array.isArray(earlier?.pending) && earlier.pending.some((event) => event.kind === 'removed')) ||
      Object.values(earlierQueues).some(
        (queue) => Array.isArray(queue) && queue.some((event) => event.kind === 'removed'),
      )
    const record = {
      cancelled: lesson.cancelled === true,
      removed: false,
      missingAt: null,
      start: lesson.start,
      end: lesson.end,
      locations: lesson.locations ?? [],
      teachers: lesson.teachers ?? [],
      groups: lesson.groups ?? [],
      content: lesson.content ?? null,
      snapshot: lessonSnapshot(lesson),
      firstSeen: earlier?.firstSeen ?? nowSeconds,
      lastSeen: nowSeconds,
      pending: [],
      pendingByTarget: {},
      // A batch keeps its identity through merges and retries; a new batch gets a new id.
      batchId: hadRemoval ? null : earlier?.batchId ?? null,
    }

    let { queues, global } = targetQueues(earlier, targetList)

    // Records written by an older version have no field values yet. Adopt them
    // quietly instead of announcing every room, teacher and content as changed;
    // a cancellation is still a cancellation, so that is always compared.
    const fieldsComparable = Boolean(
      earlier &&
        Array.isArray(earlier.locations) &&
        Array.isArray(earlier.teachers) &&
        Array.isArray(earlier.groups),
    )
    const contentComparable = Boolean(earlier && Object.hasOwn(earlier, 'content'))

    if (earlier) {
      ;({ queues, global } = addEvents(
        queues,
        global,
        targetList,
        diffEvents(earlier, lesson, nowSeconds, {
          fields: fieldsComparable,
          content: contentComparable,
        }),
      ))
    } else if (baseline && lesson.cancelled) {
      // A lesson that appears already cancelled is a cancellation the user has
      // not been told about yet. Unlike a normal new lesson, it must be
      // announced even when it only just scrolled into the fetch window.
      ;({ queues, global } = addEvents(queues, global, targetList, [{ kind: 'cancelled', since: nowSeconds }]))
    } else if (!earlier && baseline && lesson.valid !== false) {
      // A lesson inside the part of the timetable the previous check already
      // covered is a substitution or a free hour that became a lesson. A
      // lesson beyond that horizon was always there; the 14-day fetch window
      // simply reached it. Calling that one new would warn about the normal
      // timetable every time another day scrolls into view.
      const onlyJustVisible = Number.isFinite(knownUntil) && lesson.start > knownUntil
      if (!onlyJustVisible) {
        ;({ queues, global } = addEvents(queues, global, targetList, [{ kind: 'added', since: nowSeconds }]))
      }
    }

    // A cancellation supersedes changes; a returned lesson drops a stale
    // cancellation and the removal that never went out.
    for (const target of targetList) {
      queues[target.id] = (queues[target.id] ?? []).filter((event) =>
        lesson.cancelled
          ? event.kind === 'cancelled'
          : event.kind !== 'cancelled' && event.kind !== 'removed',
      )
    }
    if (targetList.length === 0) {
      global = global.filter((event) =>
        lesson.cancelled
          ? event.kind === 'cancelled'
          : event.kind !== 'cancelled' && event.kind !== 'removed',
      )
    }

    const union = targetList.length > 0 ? unionOf(queues) : global.filter((event) => wantsKind(targetList, event.kind))
    const pending = union.length > 0
    record.pendingByTarget = queuesWithEvents(queues)
    record.pending = union
    record.batchId = pending ? record.batchId ?? randomUUID() : null

    if (baseline && pending && isAlertableLesson(lesson, nowSeconds, includeStudyHours)) {
      const alertEvents = sortEvents(union)
      alerts.push({
        lesson,
        events: alertEvents,
        byTarget: queuesWithEvents(queues),
        pending: alertEvents,
        id: `${lesson.key}@${record.batchId}`,
      })
    } else if (!baseline || !isAlertableLesson(lesson, nowSeconds, includeStudyHours)) {
      clearQueues(record)
    }

    next[lesson.key] = record
  }

  // Lessons that vanished from the timetable: warn once, then retry until delivered.
  const vanished = []
  for (const [key, earlier] of Object.entries(previous)) {
    if (next[key]) continue

    const { queues, global } = targetQueues(earlier, targetList)
    const record = {
      ...earlier,
      removed: earlier?.removed === true,
      missingAt: typeof earlier?.missingAt === 'number' ? earlier.missingAt : null,
      pending: global,
      pendingByTarget: queues,
      batchId: earlier?.batchId ?? null,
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
        clearQueues(record)
        vanished.push({ key, record, fresh: false })
        continue
      } else if (record.missingAt === null) {
        // First time this lesson is missing. A pending change is moot now; the
        // mass check below decides whether to push right away or confirm first.
        clearQueues(record)
        vanished.push({ key, record, fresh: true })
        continue
      } else {
        // It was held for confirmation and is still gone: announce it now.
        record.removed = true
        const added = addEvents(queues, global, targetList, [{ kind: 'removed', since: record.missingAt }])
        record.pendingByTarget = queuesWithEvents(added.queues)
        record.pending = targetList.length > 0 ? unionOf(added.queues) : added.global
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
        clearQueues(record)
        if (nowSeconds - (record.lastSeen ?? 0) < PRUNE_SECONDS) next[key] = record
        continue
      }
      record.removed = true
      const added = addEvents(record.pendingByTarget, record.pending, targetList, [
        { kind: 'removed', since: nowSeconds },
      ])
      record.pendingByTarget = queuesWithEvents(added.queues)
      record.pending = targetList.length > 0 ? unionOf(added.queues) : added.global
    }

    // A warning type that is switched off is forgotten, not replayed when it is switched back on.
    for (const target of targetList) {
      record.pendingByTarget[target.id] = (record.pendingByTarget[target.id] ?? []).filter(
        (event) => target.events[event.kind] === true,
      )
    }
    record.pendingByTarget = queuesWithEvents(record.pendingByTarget)
    record.pending =
      targetList.length > 0
        ? unionOf(record.pendingByTarget)
        : (record.pending ?? []).filter((event) => wantsKind(targetList, event.kind))

    const pending = anyPending(record)
    record.batchId = pending ? record.batchId ?? randomUUID() : null
    const alertable = Boolean(
      record.snapshot && isAlertableLesson(record.snapshot, nowSeconds, includeStudyHours),
    )

    if (baseline && pending && alertable) {
      const alertEvents = sortEvents(record.pending)
      alerts.push({
        lesson: record.snapshot,
        events: alertEvents,
        byTarget: queuesWithEvents(record.pendingByTarget),
        pending: alertEvents,
        id: `${key}@${record.batchId}`,
      })
    } else if (!baseline || !alertable) {
      clearQueues(record)
    }

    // Keep vanished lessons briefly (a moved lesson keeps its instance id).
    if (nowSeconds - (record.lastSeen ?? 0) < PRUNE_SECONDS) next[key] = record
  }

  return { alerts, next }
}

function accountLabel(account) {
  const label = typeof account?.label === 'string' ? account.label.trim() : ''
  if (label) return label
  const connection = account?.connection
  return connection?.userName?.trim() || connection?.school?.trim() || 'Zermelo'
}

function targetMatchesAccount(target, accountId) {
  if (!target || target.enabled !== true) return false
  return target.accounts === 'all' || (Array.isArray(target.accounts) && target.accounts.includes(accountId))
}

function targetsForAccount(state, accountId) {
  return (state.notifications?.targets ?? [])
    .filter((target) => targetMatchesAccount(target, accountId))
    .map((target) => ({ id: target.id, events: normalizeEvents(target.events) }))
}

function digestDate(nowMs, timeZone) {
  return formatDateKey(Math.floor(nowMs / 1000), timeZone)
}

function digestClock(nowMs, timeZone) {
  return formatClock(Math.floor(nowMs / 1000), timeZone)
}

function digestText(accounts, { nowMs, timeZone, language = 'en' }) {
  const today = digestDate(nowMs, timeZone)
  const lines = []
  const cancelledLines = []
  let totalLessons = 0
  let totalCancelled = 0

  for (const account of accounts) {
    const label = accountLabel(account)
    const lessons = (account.lessons ?? []).filter(
      (lesson) => Number.isFinite(lesson.start) && digestDate(lesson.start * 1000, timeZone) === today,
    )
    const cancelled = lessons.filter((lesson) => lesson.cancelled === true)
    totalLessons += lessons.length
    totalCancelled += cancelled.length

    if (accounts.length > 1) {
      if (language === 'nl') {
        lines.push(
          lessons.length === 0
            ? `${label}: geen lessen vandaag.`
            : `${label}: ${lessons.length} ${lessons.length === 1 ? 'les' : 'lessen'}, ${cancelled.length} geannuleerd.`,
        )
      } else {
        lines.push(
          lessons.length === 0
            ? `${label}: no lessons today.`
            : `${label}: ${lessons.length} ${lessons.length === 1 ? 'lesson' : 'lessons'}, ${cancelled.length} cancelled.`,
        )
      }
    }

    for (const lesson of cancelled.slice(0, 8)) {
      const time = formatClock(lesson.start, timeZone)
      cancelledLines.push(`${label}: ${lesson.subject || 'Lesson'} ${time}`)
    }
  }

  if (accounts.length === 1) {
    if (language === 'nl') {
      lines.push(
        totalLessons === 0
          ? 'Geen lessen vandaag.'
          : `Vandaag: ${totalLessons} ${totalLessons === 1 ? 'les' : 'lessen'}, ${totalCancelled} geannuleerd.`,
      )
    } else {
      lines.push(
        totalLessons === 0
          ? 'No lessons today.'
          : `Today: ${totalLessons} ${totalLessons === 1 ? 'lesson' : 'lessons'}, ${totalCancelled} cancelled.`,
      )
    }
  } else if (lines.length === 0) {
    lines.push(language === 'nl' ? 'Geen lessen vandaag.' : 'No lessons today.')
  }

  if (cancelledLines.length > 0) {
    lines.push(`${language === 'nl' ? 'Geannuleerd' : 'Cancelled'}: ${cancelledLines.join(' · ')}`)
  }

  return {
    title: language === 'nl' ? 'Zermelo Alert · Dagoverzicht' : 'Zermelo Alert · Today',
    message: lines.join('\n'),
  }
}

/**
 * One watcher for every account. Each account keeps its own timetable, pending
 * deliveries and history; the poll interval stays global.
 */
export class Watcher {
  #store
  #clientFactory
  #notifier
  #pollMs
  #timeZone
  #watchDays
  #now
  #logger
  #inFlight = new Map()
  #timer = null
  #generation = new Map()
  #lastLiveScheduleError = new Map()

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
    return this.#inFlight.size > 0
  }

  isCheckingAccount(accountId) {
    return this.#inFlight.has(accountId)
  }

  /** Changes how often every account is checked, without a restart. */
  setPollSeconds(seconds) {
    const next = clampPollSeconds(seconds)
    if (next * 1000 === this.#pollMs) return this.pollSeconds
    this.#pollMs = next * 1000
    if (this.#timer) this.#schedule()
    return this.pollSeconds
  }

  /** Makes a running check obsolete, e.g. when an account is linked or removed. */
  invalidate(accountId = null) {
    if (accountId) {
      this.#generation.set(accountId, (this.#generation.get(accountId) ?? 0) + 1)
      return
    }
    for (const account of this.#store.get().accounts ?? []) {
      this.#generation.set(account.id, (this.#generation.get(account.id) ?? 0) + 1)
    }
  }

  /** Waits for running checks to settle. */
  async drain(accountId = null) {
    if (accountId) {
      const running = this.#inFlight.get(accountId)
      if (running) await running
      return
    }
    await Promise.all([...this.#inFlight.values()])
  }

  #schedule() {
    if (this.#timer) clearInterval(this.#timer)
    this.#timer = setInterval(() => {
      this.checkAll('interval').catch(() => {})
    }, this.#pollMs)
    this.#timer.unref?.()
  }

  start() {
    if (this.#timer) return
    this.#schedule()
    this.checkAll('startup').catch(() => {})
  }

  stop() {
    if (this.#timer) {
      clearInterval(this.#timer)
      this.#timer = null
    }
  }

  /** Ask for a check of one account, or of every account when no id is given. */
  check(reason = 'manual', accountId = null) {
    if (accountId) return this.#checkOne(accountId, reason)
    return this.checkAll(reason)
  }

  async checkAll(reason = 'manual') {
    const state = this.#store.get()
    const results = []
    for (const account of state.accounts ?? []) {
      results.push(await this.#checkOne(account.id, reason))
    }
    const digest = await this.#maybeSendDigest(reason)
    const summary = {
      ok: results.every((result) => result.ok !== false),
      accounts: results,
      alerts: results.reduce((sum, result) => sum + (result.alerts ?? 0), 0),
      delivered: results.reduce((sum, result) => sum + (result.delivered ?? 0), 0),
      digest,
    }
    // A one-account install keeps the familiar flat result (`ok`, `error`,
    // `stale`), which the dashboard and older callers read directly.
    if (results.length === 1) return { ...results[0], ...summary }
    return summary
  }

  #checkOne(accountId, reason) {
    if (this.#inFlight.has(accountId)) return this.#inFlight.get(accountId)
    const running = this.#run(accountId, reason).finally(() => {
      this.#inFlight.delete(accountId)
    })
    this.#inFlight.set(accountId, running)
    return running
  }

  async #refreshIfNeeded(account, client, nowMs) {
    const connection = account.connection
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

  async #run(accountId, reason) {
    const state = this.#store.get()
    const account = (state.accounts ?? []).find((entry) => entry.id === accountId)
    if (!account?.connection?.accessToken) return { ok: false, skipped: true, accountId }

    const generation = this.#generation.get(accountId) ?? 0
    const nowMs = this.#now()
    const nowSeconds = Math.floor(nowMs / 1000)

    try {
      const client = this.#clientFactory(account.connection)
      await this.#refreshIfNeeded(account, client, nowMs)
      if (generation !== (this.#generation.get(accountId) ?? 0)) return { ok: false, stale: true, accountId }

      const from = nowMs - 12 * 60 * 60 * 1000
      const to = nowMs + this.#watchDays * 24 * 60 * 60 * 1000
      const appointments = await client.getAppointments({
        token: account.connection.accessToken,
        userCode: account.connection.userCode || '~me',
        from,
        to,
      })

      if (generation !== (this.#generation.get(accountId) ?? 0)) return { ok: false, stale: true, accountId }

      // Choice hours and self-study only exist on the live schedule. Without
      // them the dashboard shows an incomplete timetable.
      let liveAppointments = []
      if (
        account.connection.userCode &&
        account.connection.isStudent !== false &&
        typeof client.getLiveschedule === 'function'
      ) {
        try {
          liveAppointments = await client.getLiveschedule({
            token: account.connection.accessToken,
            userCode: account.connection.userCode,
            from,
            to,
          })
          this.#lastLiveScheduleError.delete(accountId)
        } catch (error) {
          const message = error?.message ?? 'Could not read the live schedule.'
          if (this.#lastLiveScheduleError.get(accountId) !== message) {
            this.#lastLiveScheduleError.set(accountId, message)
            this.#logger.warn?.(`[zermelo-alert] ${accountLabel(account)}: choice hours unavailable: ${message}`)
          }
        }

        if (generation !== (this.#generation.get(accountId) ?? 0)) return { ok: false, stale: true, accountId }
      }

      const lessons = normalizeAppointments(withLiveChoiceHours(appointments, liveAppointments))
      if (lessons.length > 400) {
        throw new ZermeloError(
          `Zermelo returned ${lessons.length} appointments, which is far more than one person's timetable. Nothing was changed and no warnings were sent; check that the link code belongs to your own account.`,
        )
      }

      const baseline = typeof account.baselineAt === 'number'
      const targets = targetsForAccount(state, accountId)
      // The previous check fetched up to its own start plus the watch window.
      // Anything later than that was not covered yet and must not be mistaken
      // for a lesson that was just added.
      const knownUntil = Number.isFinite(account.lastCheckAt)
        ? Math.floor(account.lastCheckAt / 1000) + this.#watchDays * 24 * 60 * 60
        : null
      const { alerts, next } = planAlerts({
        lessons,
        previous: account.appointments ?? {},
        baseline,
        nowSeconds,
        knownUntil,
        targets,
        includeStudyHours: state.watcher?.includeStudyHours !== false,
      })

      account.appointments = next
      account.lessons = lessons
      account.lastCheckAt = nowMs
      account.lastError = null
      if (!baseline) account.baselineAt = nowMs
      this.#store.save()

      let delivered = 0
      for (const alert of alerts) {
        if (generation !== (this.#generation.get(accountId) ?? 0)) {
          return { ok: false, stale: true, accountId }
        }
        delivered += await this.#deliver(account, alert, state, nowMs)
      }

      return { ok: true, reason, accountId, alerts: alerts.length, delivered }
    } catch (error) {
      if (generation !== (this.#generation.get(accountId) ?? 0)) return { ok: false, stale: true, accountId }
      const message = error?.message ?? 'Zermelo check failed.'
      account.lastError = { at: nowMs, message, details: error?.details ?? null }
      this.#store.save()
      this.#logger.warn?.(`[zermelo-alert] ${accountLabel(account)}: ${message}`)
      return { ok: false, reason, accountId, error: message, details: error?.details ?? null }
    }
  }

  async #deliver(account, alert, state, nowMs) {
    const { lesson, events } = alert
    const record = account.appointments?.[lesson.key]
    const targets = (state.notifications?.targets ?? []).filter((target) => targetMatchesAccount(target, account.id))
    const byTarget = alert.byTarget && typeof alert.byTarget === 'object' ? alert.byTarget : {}
    const historyEvents =
      Array.isArray(alert.events) && alert.events.length > 0
        ? alert.events
        : Array.isArray(events)
          ? events
          : []
    const historyAccountLabel = (state.accounts ?? []).length > 1 ? accountLabel(account) : null
    // History is one row for the whole change, not one row per destination. It
    // therefore shows the union of the events and a stable title, even when two
    // destinations filter different kinds or use different languages.
    const historyTitle = buildLessonAlert(lesson, historyEvents, {
      timeZone: this.#timeZone,
      language: 'en',
      template: 'detailed',
      accountLabel: historyAccountLabel,
    }).title
    let delivered = 0

    if (Object.keys(byTarget).length === 0) {
      // Nothing is enabled, or every event kind was switched off. Keep a history
      // entry so the dashboard still explains what happened.
      if (historyEvents.length > 0) {
        this.#record(account, {
          id: alert.id,
          lesson,
          events: historyEvents,
          title: historyTitle,
          at: nowMs,
          targetId: null,
          delivered: false,
          error: 'Push warnings were off.',
        })
        clearQueues(record)
        this.#store.save()
      }
      return 0
    }

    for (const [targetId, queued] of Object.entries(byTarget)) {
      const target = targets.find((entry) => entry.id === targetId && entry.enabled === true)
      if (!target) {
        if (record?.pendingByTarget) delete record.pendingByTarget[targetId]
        continue
      }

      const targetEvents = (Array.isArray(queued) ? queued : []).filter(
        (event) => normalizeEvents(target.events)[event.kind] === true,
      )
      if (targetEvents.length === 0) {
        if (record?.pendingByTarget) delete record.pendingByTarget[targetId]
        continue
      }

      // Quiet hours postpone only this destination. The others still get their
      // warning, and this one keeps its own queue for after the window.
      if (isQuietHours(target.quietHours, nowMs, this.#timeZone)) continue

      const built = buildLessonAlert(lesson, targetEvents, {
        timeZone: this.#timeZone,
        accountLabel: (state.accounts ?? []).length > 1 ? accountLabel(account) : null,
        language: target.language,
        template: target.template,
      })

      try {
        await this.#notifier.sendAlert({
          title: built.title,
          message: built.message,
          events: built.events,
          connection: account.connection,
          target,
          account,
        })
        if (record?.pendingByTarget) delete record.pendingByTarget[targetId]
        account.stats = { ...(account.stats ?? {}), warningsSent: (account.stats?.warningsSent ?? 0) + 1 }
        this.#record(account, {
          id: alert.id,
          lesson,
          events: historyEvents,
          title: historyTitle,
          at: nowMs,
          targetId,
          delivered: true,
          error: null,
        })
        // Persist immediately: a restart must not repeat a warning that was already sent.
        this.#store.save()
        delivered += 1
      } catch (error) {
        this.#record(account, {
          id: alert.id,
          lesson,
          events: historyEvents,
          title: historyTitle,
          at: nowMs,
          targetId,
          delivered: false,
          error: error?.message ?? 'Could not send the warning.',
        })
        this.#store.save()
        this.#logger.warn?.(
          `[zermelo-alert] ${accountLabel(account)}: could not send to ${target.label}: ${error?.message}`,
        )
      }
    }

    if (record) {
      record.pendingByTarget = record.pendingByTarget ?? {}
      for (const targetId of Object.keys(record.pendingByTarget)) {
        if (!targets.some((target) => target.id === targetId)) delete record.pendingByTarget[targetId]
      }
      record.pending = unionOf(record.pendingByTarget)
      if (!anyPending(record)) record.batchId = null
      this.#store.save()
    }

    return delivered
  }

  #record(account, { id, lesson, events, title, at, targetId, delivered, error = null }) {
    if (!Array.isArray(account.alerts)) account.alerts = []
    if (!id) return
    const existing = account.alerts.find((entry) => entry.id === id)
    const described = describeEvents(events, { timeZone: this.#timeZone, language: 'en' })
    const delivery = targetId
      ? {
          delivered: delivered === true,
          error,
          attempts: (existing?.deliveries?.[targetId]?.attempts ?? 0) + 1,
          at,
        }
      : null

    const updateAggregate = (entry) => {
      if (!targetId) {
        entry.delivered = false
        entry.error = error
        return
      }
      const deliveries = Object.values(entry.deliveries ?? {})
      entry.delivered = deliveries.some((item) => item.delivered === true)
      entry.error = deliveries.find((item) => item.delivered !== true && item.error)?.error ?? null
      entry.attempts = Math.max(1, ...deliveries.map((item) => item.attempts ?? 0))
    }

    if (existing) {
      existing.at = at
      existing.title = title
      existing.lesson = lessonSnapshot(lesson)
      existing.events = described
      existing.attempts = (existing.attempts ?? 1) + 1
      if (delivery) existing.deliveries = { ...(existing.deliveries ?? {}), [targetId]: delivery }
      updateAggregate(existing)
    } else {
      const entry = {
        id,
        at,
        title,
        lesson: lessonSnapshot(lesson),
        events: described,
        deliveries: delivery ? { [targetId]: delivery } : {},
        delivered: false,
        error: null,
        attempts: 1,
      }
      updateAggregate(entry)
      account.alerts.push(entry)
    }

    account.alerts.sort((a, b) => b.at - a.at)
    if (account.alerts.length > MAX_ALERTS) account.alerts.length = MAX_ALERTS
  }

  async #maybeSendDigest(reason) {
    const state = this.#store.get()
    const digest = state.digest
    if (!digest?.enabled) return null

    const nowMs = this.#now()
    const today = digestDate(nowMs, this.#timeZone)
    if (digestClock(nowMs, this.#timeZone) < digest.time) return null

    const accounts = (state.accounts ?? []).filter((account) => account.connection?.accessToken)
    const targets = (state.notifications?.targets ?? []).filter(
      (target) =>
        target.enabled === true &&
        target.topic &&
        accounts.some((account) => targetMatchesAccount(target, account.id)),
    )

    if (accounts.length === 0 || targets.length === 0) {
      state.digest = {
        ...digest,
        lastAttemptAt: nowMs,
        lastError:
          accounts.length === 0
            ? 'Connect a Zermelo account before turning on the daily summary.'
            : 'Add an enabled push destination before turning on the daily summary.',
      }
      this.#store.save()
      return { sent: false, error: state.digest.lastError }
    }

    const sentByTarget =
      digest.lastSentByTarget &&
      typeof digest.lastSentByTarget === 'object' &&
      !Array.isArray(digest.lastSentByTarget)
        ? { ...digest.lastSentByTarget }
        : {}

    // A v2.0.0 state written before per-destination tracking only has the
    // single date. Treat that as "everything was sent" for backward compatibility.
    if (Object.keys(sentByTarget).length === 0 && digest.lastSentDate === today) return null

    const due = targets.filter((target) => sentByTarget[target.id] !== today)
    if (due.length === 0) return null

    if (Number.isFinite(digest.lastAttemptAt) && nowMs - digest.lastAttemptAt < DIGEST_RETRY_MS) {
      return null
    }

    let sent = 0
    let firstError = null
    let quiet = 0
    for (const target of due) {
      const routed = accounts.filter((account) => targetMatchesAccount(target, account.id))
      if (routed.length === 0) continue
      if (isQuietHours(target.quietHours, nowMs, this.#timeZone)) {
        quiet += 1
        continue
      }
      const text = digestText(routed, { nowMs, timeZone: this.#timeZone, language: target.language })
      try {
        await this.#notifier.sendAlert({
          title: text.title,
          message: text.message,
          connection: routed[0].connection,
          target,
          account: routed[0],
          digest: true,
        })
        sentByTarget[target.id] = today
        sent += 1
      } catch (error) {
        firstError = firstError ?? error?.message ?? 'Could not send the daily summary.'
      }
    }

    state.digest = {
      ...digest,
      lastAttemptAt: nowMs,
      lastSentDate: sent > 0 ? today : digest.lastSentDate ?? null,
      lastSentByTarget: sentByTarget,
      lastError:
        firstError ??
        (quiet > 0 ? 'Quiet hours postponed the daily summary.' : sent > 0 ? null : 'The daily summary could not be sent.'),
    }
    this.#store.save()
    return {
      sent,
      quiet,
      date: today,
      error: state.digest.lastError,
      pending: due.filter((target) => sentByTarget[target.id] !== today).length,
      reason,
    }
  }
}
