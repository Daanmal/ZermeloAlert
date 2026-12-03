import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export const MAX_ALERTS = 50
export const MAX_ACCOUNTS = 5
export const MAX_TARGETS = 10
export const POLL_SECONDS_MIN = 15
export const POLL_SECONDS_MAX = 3600
export const POLL_SECONDS_DEFAULT = 60

export const EVENT_KINDS = Object.freeze([
  'cancelled',
  'removed',
  'added',
  'time',
  'room',
  'teacher',
  'group',
  'content',
])

/**
 * New lessons are announced by default because a substitution or a free hour
 * that becomes a lesson is exactly what this app exists for. Content changes
 * are off by default: schools edit homework text often, and a push for every
 * edit would make people mute the app.
 */
export const DEFAULT_EVENTS = Object.freeze({
  cancelled: true,
  removed: true,
  added: true,
  time: true,
  room: true,
  teacher: true,
  group: true,
  content: false,
})

export const DEFAULT_PRIORITY = 4
export const DEFAULT_QUIET_HOURS = Object.freeze({ enabled: false, start: '22:00', end: '07:00' })
export const DEFAULT_LANGUAGE = 'en'
export const DEFAULT_TEMPLATE = 'detailed'
export const DEFAULT_TARGET_LABEL = 'My phone'
export const DEFAULT_DIGEST = Object.freeze({
  enabled: false,
  time: '07:30',
  lastSentDate: null,
  lastSentByTarget: {},
  lastError: null,
  lastAttemptAt: null,
})

/** Self-study and choice hours are watched by default; the dashboard can switch them off. */
export const DEFAULT_INCLUDE_STUDY_HOURS = true

export function clampPollSeconds(value) {
  const seconds = Math.round(Number(value))
  if (!Number.isFinite(seconds) || seconds <= 0) return POLL_SECONDS_DEFAULT
  return Math.min(POLL_SECONDS_MAX, Math.max(POLL_SECONDS_MIN, seconds))
}

export function clampPriority(value, fallback = DEFAULT_PRIORITY) {
  const priority = Math.round(Number(value))
  if (!Number.isFinite(priority)) return fallback
  return Math.min(5, Math.max(1, priority))
}

export function normalizeEvents(value, fallback = DEFAULT_EVENTS) {
  const events = {}
  for (const kind of EVENT_KINDS) {
    const chosen =
      value && typeof value === 'object' && typeof value[kind] === 'boolean' ? value[kind] : fallback[kind] !== false
    events[kind] = chosen !== false
  }
  return events
}

function text(value, fallback = '') {
  return typeof value === 'string' ? value : fallback
}

function timeString(value, fallback) {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : fallback
}

function normalizeQuietHours(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...DEFAULT_QUIET_HOURS }
  return {
    enabled: value.enabled === true,
    start: timeString(value.start, DEFAULT_QUIET_HOURS.start),
    end: timeString(value.end, DEFAULT_QUIET_HOURS.end),
  }
}

function normalizeAccountList(value) {
  if (value === 'all' || value === undefined || value === null) return 'all'
  if (!Array.isArray(value)) return 'all'
  const ids = [...new Set(value.filter((id) => typeof id === 'string' && id.trim()).map((id) => id.trim()))]
  return ids.length > 0 ? ids : 'all'
}

/**
 * One ntfy destination. The old app had a single topic; the first destination
 * created by `normalizeState` inherits those settings.
 */
export function normalizeTarget(raw, { legacy = false } = {}) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const label = text(source.label).trim().slice(0, 40)

  return {
    id: text(source.id).trim() || (legacy ? 'legacy-phone' : randomUUID()),
    label: label || (legacy ? DEFAULT_TARGET_LABEL : 'Phone'),
    enabled: legacy ? source.enabled === true : source.enabled !== false,
    server: text(source.server ?? source.baseUrl, 'https://ntfy.sh').trim() || 'https://ntfy.sh',
    topic: text(source.topic).trim(),
    events: normalizeEvents(source.events),
    accounts: normalizeAccountList(source.accounts),
    priority: clampPriority(source.priority),
    quietHours: normalizeQuietHours(source.quietHours),
    language: source.language === 'nl' ? 'nl' : DEFAULT_LANGUAGE,
    template: source.template === 'compact' ? 'compact' : DEFAULT_TEMPLATE,
  }
}

function normalizeAlert(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const deliveries = {}
  if (raw.deliveries && typeof raw.deliveries === 'object' && !Array.isArray(raw.deliveries)) {
    for (const [targetId, entry] of Object.entries(raw.deliveries)) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
      deliveries[targetId] = {
        delivered: entry.delivered === true,
        error: typeof entry.error === 'string' ? entry.error : null,
        attempts: Number.isFinite(entry.attempts) ? Math.max(0, Math.trunc(entry.attempts)) : 1,
        at: Number.isFinite(entry.at) ? entry.at : null,
      }
    }
  }

  return {
    id: text(raw.id),
    at: Number.isFinite(raw.at) ? raw.at : 0,
    title: text(raw.title),
    lesson: raw.lesson && typeof raw.lesson === 'object' ? raw.lesson : null,
    events: Array.isArray(raw.events) ? raw.events.filter((event) => event && typeof event === 'object') : [],
    deliveries,
    // Kept for entries written before v2.0.0 and for a warning that could not
    // be sent because no destination was enabled.
    delivered: raw.delivered === true,
    error: typeof raw.error === 'string' ? raw.error : null,
    attempts: Number.isFinite(raw.attempts) ? Math.max(0, Math.trunc(raw.attempts)) : 0,
  }
}

function normalizeConnection(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.accessToken !== 'string' || !raw.accessToken) return null
  return {
    school: text(raw.school),
    host: text(raw.host),
    portalUrl: text(raw.portalUrl),
    accessToken: raw.accessToken,
    refreshToken: typeof raw.refreshToken === 'string' ? raw.refreshToken : null,
    expiresAt: Number.isFinite(raw.expiresAt) ? raw.expiresAt : null,
    userCode: text(raw.userCode),
    userName: text(raw.userName),
    isStudent: raw.isStudent === true,
    connectedAt: Number.isFinite(raw.connectedAt) ? raw.connectedAt : null,
  }
}

function normalizeAccount(raw, { legacy = false } = {}) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const connection = normalizeConnection(source.connection)
  if (!connection) return null

  return {
    id: text(source.id).trim() || (legacy ? 'legacy-account' : randomUUID()),
    label: text(source.label).trim().slice(0, 40) || connection.userName || connection.school || 'Zermelo',
    connection,
    appointments:
      source.appointments && typeof source.appointments === 'object' && !Array.isArray(source.appointments)
        ? source.appointments
        : {},
    lessons: Array.isArray(source.lessons) ? source.lessons : [],
    alerts: Array.isArray(source.alerts)
      ? source.alerts.map(normalizeAlert).filter(Boolean).slice(0, MAX_ALERTS)
      : [],
    stats: {
      warningsSent: Number.isFinite(source.stats?.warningsSent)
        ? Math.max(0, Math.trunc(source.stats.warningsSent))
        : 0,
    },
    baselineAt: Number.isFinite(source.baselineAt) ? source.baselineAt : null,
    lastCheckAt: Number.isFinite(source.lastCheckAt) ? source.lastCheckAt : null,
    lastError: source.lastError && typeof source.lastError === 'object' ? source.lastError : null,
  }
}

function normalizeDigest(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const lastSentByTarget = {}
  if (source.lastSentByTarget && typeof source.lastSentByTarget === 'object' && !Array.isArray(source.lastSentByTarget)) {
    for (const [targetId, date] of Object.entries(source.lastSentByTarget)) {
      if (typeof targetId === 'string' && typeof date === 'string') lastSentByTarget[targetId] = date
    }
  }
  return {
    enabled: source.enabled === true,
    time: timeString(source.time, DEFAULT_DIGEST.time),
    lastSentDate: typeof source.lastSentDate === 'string' ? source.lastSentDate : null,
    lastSentByTarget,
    lastError: typeof source.lastError === 'string' ? source.lastError : null,
    lastAttemptAt: Number.isFinite(source.lastAttemptAt) ? source.lastAttemptAt : null,
  }
}

export function createEmptyState() {
  return {
    version: 2,
    accounts: [],
    notifications: { targets: [] },
    watcher: { includeStudyHours: DEFAULT_INCLUDE_STUDY_HOURS },
    digest: { ...DEFAULT_DIGEST, lastSentByTarget: {} },
  }
}

/** The first destination used by the single-topic version of the app. */
function legacyTarget(notifications) {
  const source = notifications && typeof notifications === 'object' ? notifications : {}
  if (!text(source.topic).trim() && source.enabled !== true) return null
  return normalizeTarget(
    {
      enabled: source.enabled === true,
      baseUrl: source.baseUrl,
      topic: source.topic,
      events: source.events,
    },
    { legacy: true },
  )
}

function normalizeState(raw) {
  const base = createEmptyState()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base

  let accounts = []
  if (Array.isArray(raw.accounts)) {
    accounts = raw.accounts
      .map((account) => normalizeAccount(account))
      .filter(Boolean)
      .slice(0, MAX_ACCOUNTS)
  } else if (raw.connection) {
    const migrated = normalizeAccount(
      {
        connection: raw.connection,
        appointments: raw.appointments,
        lessons: raw.lessons,
        alerts: raw.alerts,
        stats: raw.stats,
        baselineAt: raw.baselineAt,
        lastCheckAt: raw.lastCheckAt,
        lastError: raw.lastError,
      },
      { legacy: true },
    )
    if (migrated) accounts = [migrated]
  }

  let targets = []
  if (Array.isArray(raw.notifications?.targets)) {
    targets = raw.notifications.targets
      .map((target) => normalizeTarget(target))
      .filter(Boolean)
      .slice(0, MAX_TARGETS)
  } else {
    const migrated = legacyTarget(raw.notifications)
    if (migrated) targets = [migrated]
  }

  const watcher = raw.watcher && typeof raw.watcher === 'object' ? raw.watcher : {}
  return {
    version: 2,
    accounts,
    notifications: { targets },
    watcher: {
      ...(Number.isFinite(Number(watcher.pollSeconds))
        ? { pollSeconds: clampPollSeconds(watcher.pollSeconds) }
        : {}),
      includeStudyHours: watcher.includeStudyHours !== false,
    },
    digest: normalizeDigest(raw.digest ?? base.digest),
  }
}

/**
 * Tiny persistent store. State is a personal timetable plus settings, so a JSON
 * file is enough and keeps the app dependency-free at runtime.
 */
export class Store {
  #file
  #state
  #logger

  constructor(file, { logger = console } = {}) {
    this.#file = file
    this.#logger = logger
    this.#state = this.#read()
  }

  get() {
    return this.#state
  }

  #read() {
    if (!existsSync(this.#file)) return createEmptyState()
    try {
      return normalizeState(JSON.parse(readFileSync(this.#file, 'utf8')))
    } catch {
      const backup = `${this.#file}.corrupt-${Date.now()}`
      try {
        renameSync(this.#file, backup)
      } catch {
        // Nothing else we can do; the store will start empty.
      }
      this.#logger.warn?.(`[store] ${this.#file} is not valid JSON. Moved it to ${backup} and started fresh.`)
      return createEmptyState()
    }
  }

  save() {
    mkdirSync(dirname(this.#file), { recursive: true })
    const temporary = `${this.#file}.${process.pid}.tmp`
    writeFileSync(temporary, `${JSON.stringify(this.#state, null, 2)}\n`, { mode: 0o600 })
    chmodSync(temporary, 0o600)
    renameSync(temporary, this.#file)
    return this.#state
  }

  update(mutator) {
    mutator(this.#state)
    return this.save()
  }
}
