import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export const MAX_ALERTS = 50
export const POLL_SECONDS_MIN = 15
export const POLL_SECONDS_MAX = 3600
export const POLL_SECONDS_DEFAULT = 60

export const EVENT_KINDS = Object.freeze(['cancelled', 'removed', 'time', 'room', 'teacher', 'group'])

/** Self-study and choice hours are watched by default; the dashboard can switch them off. */
export const DEFAULT_INCLUDE_STUDY_HOURS = true

/** Every kind of warning is on by default; the dashboard lets each one be switched off. */
export const DEFAULT_EVENTS = Object.freeze({
  cancelled: true,
  removed: true,
  time: true,
  room: true,
  teacher: true,
  group: true,
})

export function clampPollSeconds(value) {
  const seconds = Math.round(Number(value))
  if (!Number.isFinite(seconds) || seconds <= 0) return POLL_SECONDS_DEFAULT
  return Math.min(POLL_SECONDS_MAX, Math.max(POLL_SECONDS_MIN, seconds))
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

export function createEmptyState() {
  return {
    version: 1,
    connection: null,
    notifications: {
      enabled: false,
      topic: '',
      baseUrl: 'https://ntfy.sh',
      events: { ...DEFAULT_EVENTS },
    },
    watcher: { includeStudyHours: DEFAULT_INCLUDE_STUDY_HOURS },
    appointments: {},
    lessons: [],
    alerts: [],
    stats: { warningsSent: 0 },
    baselineAt: null,
    lastCheckAt: null,
    lastError: null,
  }
}

function normalizeState(raw) {
  const base = createEmptyState()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base

  const state = { ...base, ...raw }
  const notifications = raw.notifications && typeof raw.notifications === 'object' ? raw.notifications : {}
  state.notifications = {
    enabled: notifications.enabled === true,
    topic: typeof notifications.topic === 'string' ? notifications.topic : '',
    baseUrl:
      typeof notifications.baseUrl === 'string' && notifications.baseUrl
        ? notifications.baseUrl
        : base.notifications.baseUrl,
    events: normalizeEvents(notifications.events),
  }
  const watcher = raw.watcher && typeof raw.watcher === 'object' ? raw.watcher : {}
  state.watcher = {
    ...(Number.isFinite(Number(watcher.pollSeconds))
      ? { pollSeconds: clampPollSeconds(watcher.pollSeconds) }
      : {}),
    includeStudyHours: watcher.includeStudyHours !== false,
  }
  state.appointments =
    raw.appointments && typeof raw.appointments === 'object' && !Array.isArray(raw.appointments)
      ? raw.appointments
      : {}
  state.lessons = Array.isArray(raw.lessons) ? raw.lessons : []
  state.alerts = Array.isArray(raw.alerts)
    ? raw.alerts.filter((alert) => alert && typeof alert === 'object').slice(0, MAX_ALERTS)
    : []
  state.stats = {
    warningsSent: Number.isFinite(raw.stats?.warningsSent) ? Math.max(0, Math.trunc(raw.stats.warningsSent)) : 0,
  }
  state.baselineAt = typeof raw.baselineAt === 'number' ? raw.baselineAt : null
  state.lastCheckAt = typeof raw.lastCheckAt === 'number' ? raw.lastCheckAt : null
  state.lastError = raw.lastError && typeof raw.lastError === 'object' ? raw.lastError : null
  state.connection =
    raw.connection && typeof raw.connection === 'object' && typeof raw.connection.accessToken === 'string'
      ? raw.connection
      : null

  return state
}

/**
 * Tiny persistent store. State is small (a personal timetable plus settings),
 * so a JSON file is enough and keeps the app dependency-free at runtime.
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
