import { formatDateKey, formatMoment, formatTimeRange } from './format.js'

export const DEFAULT_NTFY_SERVER = 'https://ntfy.sh'
const TOPIC_PATTERN = /^[-_A-Za-z0-9]{1,64}$/
const QUIET_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/
const CONTENT_LIMIT = 160

/** Every kind of change a destination can be asked to deliver. */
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

const EVENT_LABELS = {
  en: {
    cancelled: 'Cancelled',
    removed: 'Removed',
    added: 'New lesson',
    time: 'Time',
    room: 'Room',
    teacher: 'Teacher',
    group: 'Group',
    content: 'Content',
  },
  nl: {
    cancelled: 'Geannuleerd',
    removed: 'Verwijderd',
    added: 'Nieuwe les',
    time: 'Tijd',
    room: 'Lokaal',
    teacher: 'Docent',
    group: 'Groep',
    content: 'Inhoud',
  },
}

const COPY = {
  en: {
    moment: (lesson, timeZone) => formatMoment(lesson.start, lesson.end, timeZone),
    removedTitle: (subject) => `Lesson removed: ${subject}`,
    cancelledTitle: (subject) => `Lesson cancelled: ${subject}`,
    addedTitle: (subject) => `New lesson: ${subject}`,
    contentTitle: (subject) => `Content changed: ${subject}`,
    changedTitle: (label, subject) => `${label} changed: ${subject}`,
    combinedTitle: (subject) => `Lesson changed: ${subject}`,
    removedHeadline: (subject) => `${subject} was removed from the timetable.`,
    cancelledHeadline: (subject) => `${subject} is cancelled.`,
    addedHeadline: (subject) => `${subject} was added to the timetable.`,
    changedHeadline: (subject) => `${subject} has changed.`,
    schoolNote: (note) => `School note: ${note}`,
    contentLine: (text) => `Content: ${text}`,
  },
  nl: {
    moment: (lesson, timeZone) => formatMoment(lesson.start, lesson.end, timeZone),
    removedTitle: (subject) => `Les verwijderd: ${subject}`,
    cancelledTitle: (subject) => `Les geannuleerd: ${subject}`,
    addedTitle: (subject) => `Nieuwe les: ${subject}`,
    contentTitle: (subject) => `Inhoud gewijzigd: ${subject}`,
    changedTitle: (label, subject) => `${label} gewijzigd: ${subject}`,
    combinedTitle: (subject) => `Les gewijzigd: ${subject}`,
    removedHeadline: (subject) => `${subject} is verwijderd van het rooster.`,
    cancelledHeadline: (subject) => `${subject} is geannuleerd.`,
    addedHeadline: (subject) => `${subject} is toegevoegd aan het rooster.`,
    changedHeadline: (subject) => `${subject} is gewijzigd.`,
    schoolNote: (note) => `Opmerking van school: ${note}`,
    contentLine: (text) => `Inhoud: ${text}`,
  },
}

export class NotifyError extends Error {
  constructor(message) {
    super(message)
    this.name = 'NotifyError'
  }
}

export function languageOf(value) {
  return value === 'nl' ? 'nl' : 'en'
}

export function validateTopic(value) {
  const topic = String(value ?? '').trim()
  if (!topic) throw new NotifyError('Add an ntfy topic, for example “zermelo-alert-4f8c1a”.')
  if (!TOPIC_PATTERN.test(topic)) {
    throw new NotifyError('An ntfy topic can only contain letters, numbers, “-” and “_” (at most 64 characters).')
  }
  return topic
}

export function validateServer(value) {
  const raw = String(value ?? '').trim()
  if (!raw) return DEFAULT_NTFY_SERVER

  let url
  try {
    url = new URL(raw)
  } catch {
    throw new NotifyError('The ntfy server must be a full URL, like https://ntfy.sh.')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new NotifyError('The ntfy server must start with http:// or https://.')
  }
  if (url.username || url.password) {
    throw new NotifyError('Remove the username and password from the ntfy server URL.')
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
}

export function validatePriority(value) {
  if (value === undefined || value === null || value === '') return 4
  const priority = Number(value)
  if (!Number.isInteger(priority) || priority < 1 || priority > 5) {
    throw new NotifyError('Choose a priority from 1 (low) to 5 (urgent).')
  }
  return priority
}

function quietTime(value, field) {
  const text = String(value ?? '').trim()
  if (!QUIET_TIME_PATTERN.test(text)) {
    throw new NotifyError(`${field} must be a 24-hour time such as 22:00.`)
  }
  return text
}

export function validateQuietHours(value) {
  const fallback = { enabled: false, start: '22:00', end: '07:00' }
  if (value === undefined || value === null) return { ...fallback }
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new NotifyError('Quiet hours must be an on/off setting with a start and end time.')
  }

  return {
    enabled: value.enabled === true,
    start: value.start === undefined ? fallback.start : quietTime(value.start, 'The quiet-hours start'),
    end: value.end === undefined ? fallback.end : quietTime(value.end, 'The quiet-hours end'),
  }
}

function minutesOfDay(value) {
  const [hours, minutes] = value.split(':').map(Number)
  return hours * 60 + minutes
}

/**
 * True when the destination asked for quiet hours and the moment falls inside
 * them. Start is inclusive, end is exclusive. A window that crosses midnight
 * (22:00–07:00) and an equal start/end (whole day) are both supported.
 */
export function isQuietHours(quietHours, dateMs, timeZone) {
  let hours
  try {
    hours = validateQuietHours(quietHours)
  } catch {
    return false
  }
  if (!hours.enabled) return false

  let parts
  try {
    parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hourCycle: 'h23',
      hour: '2-digit',
      minute: '2-digit',
    }).formatToParts(new Date(dateMs))
  } catch {
    return false
  }

  const part = (type) => parts.find((entry) => entry.type === type)?.value
  const hour = Number(part('hour')) % 24
  const minute = Number(part('minute'))
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return false

  const now = hour * 60 + minute
  const start = minutesOfDay(hours.start)
  const end = minutesOfDay(hours.end)
  if (start === end) return true
  return start < end ? now >= start && now < end : now >= start || now < end
}

const joinList = (values) => (Array.isArray(values) && values.length ? values.join(', ') : '—')

function formatTimeChange(from, to, timeZone) {
  if (!Number.isFinite(from?.start) || !Number.isFinite(from?.end)) return '—'
  if (!Number.isFinite(to?.start) || !Number.isFinite(to?.end)) return '—'
  const sameDay = formatDateKey(from.start, timeZone) === formatDateKey(to.start, timeZone)
  if (sameDay) return `${formatTimeRange(from.start, from.end, timeZone)} → ${formatTimeRange(to.start, to.end, timeZone)}`
  return `${formatMoment(from.start, from.end, timeZone)} → ${formatMoment(to.start, to.end, timeZone)}`
}

function textValue(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : '—'
}

function truncate(value, limit = CONTENT_LIMIT) {
  const text = String(value ?? '')
  if (text.length <= limit) return text
  return `${text.slice(0, Math.max(0, limit - 1))}…`
}

function contentChange(from, to) {
  return truncate(`${textValue(from)} → ${textValue(to)}`)
}

/**
 * Turns the raw event records from the watcher into the lines shown in a push
 * and in the dashboard history. Every change spells out the old and new value.
 */
export function describeEvents(events, { timeZone, language = 'en' }) {
  const lang = languageOf(language)
  const labels = EVENT_LABELS[lang]

  return (Array.isArray(events) ? events : []).map((event) => {
    const kind = event?.kind
    const label = labels[kind] ?? kind

    if (kind === 'cancelled' || kind === 'removed' || kind === 'added') {
      return { kind, label, text: null }
    }
    if (kind === 'time') {
      return { kind, label, text: formatTimeChange(event.from, event.to, timeZone) }
    }
    if (kind === 'content') {
      return { kind, label, text: contentChange(event.from, event.to) }
    }
    return {
      kind,
      label,
      text: `${joinList(event?.from)} → ${joinList(event?.to)}`,
    }
  })
}

function subjectOf(lesson, language) {
  const subject = typeof lesson?.subject === 'string' && lesson.subject.trim() ? lesson.subject.trim() : null
  if (subject) return subject
  return language === 'nl' ? 'Les' : 'Lesson'
}

function peopleLine(lesson) {
  const teachers = Array.isArray(lesson?.teachers) ? lesson.teachers.join(', ') : ''
  const locations = Array.isArray(lesson?.locations) ? lesson.locations.join(', ') : ''
  return [teachers, locations].filter(Boolean).join(' · ')
}

function compactSummary(described, language) {
  const labels = EVENT_LABELS[language]
  const parts = described.map((event) => {
    if (event.text) {
      if (event.kind === 'content') return `${event.label}: ${event.text}`
      return `${event.label} ${event.text}`
    }
    return event.label ?? labels[event.kind] ?? event.kind
  })
  return parts.join('; ')
}

/**
 * The push warning for one lesson: cancellation plus every change it just had.
 * `template` is `detailed` (default) or `compact`; `language` is `en` or `nl`.
 * `accountLabel` names the child/account when more than one is watched.
 */
export function buildLessonAlert(
  lesson,
  events,
  { timeZone, accountLabel = null, language = 'en', template = 'detailed' } = {},
) {
  const lang = languageOf(language)
  const copy = COPY[lang]
  const subject = subjectOf(lesson, lang)
  const described = describeEvents(events, { timeZone, language: lang })
  const rawEvents = Array.isArray(events) ? events : []
  const cancelled = rawEvents.some((event) => event.kind === 'cancelled')
  const removed = rawEvents.some((event) => event.kind === 'removed')
  const added = rawEvents.some((event) => event.kind === 'added')
  const changes = described.filter((event) => event.text)
  const label = accountLabel ? String(accountLabel).trim() : ''

  let title
  let headline
  if (removed) {
    title = copy.removedTitle(subject)
    headline = copy.removedHeadline(subject)
  } else if (cancelled) {
    title = copy.cancelledTitle(subject)
    headline = copy.cancelledHeadline(subject)
  } else if (added) {
    title = copy.addedTitle(subject)
    headline = copy.addedHeadline(subject)
  } else if (changes.length === 1) {
    title =
      changes[0].kind === 'content'
        ? copy.contentTitle(subject)
        : copy.changedTitle(changes[0].label, subject)
    headline = copy.changedHeadline(subject)
  } else {
    title = copy.combinedTitle(subject)
    headline = copy.changedHeadline(subject)
  }

  if (label) title = `${label} · ${title}`

  if (template === 'compact') {
    const moment = copy.moment(lesson, timeZone)
    const summary = compactSummary(described, lang)
    const message = `${label ? `${label}: ` : ''}${subject} · ${moment}${summary ? ` · ${summary}` : ''}`
    return { title, message, events: described }
  }

  const lines = [headline, copy.moment(lesson, timeZone)]

  if (cancelled || removed || added) {
    const who = peopleLine(lesson)
    if (who) lines.push(who)
  } else {
    for (const change of changes) {
      lines.push(change.kind === 'content' ? copy.contentLine(change.text) : `${change.label}: ${change.text}`)
    }
  }

  const note = lesson?.changeDescription ?? lesson?.schedulerRemark
  if (note) lines.push(copy.schoolNote(note))

  return { title, message: lines.join('\n'), events: described }
}

/**
 * Publish through ntfy's JSON API, which keeps UTF-8 titles and topics intact
 * and works the same on ntfy.sh and self-hosted servers.
 */
export async function sendNtfy(
  { server, topic, title, message, priority = 4, tags = ['warning'], click },
  { fetchImpl, timeoutMs = 15_000 } = {},
) {
  const baseUrl = validateServer(server)
  const cleanTopic = validateTopic(topic)
  const payload = { topic: cleanTopic, title, message, priority: validatePriority(priority), tags }
  if (click) payload.click = click

  let response
  try {
    response = await (fetchImpl ?? globalThis.fetch)(`${baseUrl}/`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'ZermeloAlert/2.0',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError'
    throw new NotifyError(
      timedOut
        ? `The ntfy server at ${baseUrl} took too long to answer.`
        : `Could not reach the ntfy server at ${baseUrl}.`,
    )
  }

  if (!response.ok) {
    let details = ''
    try {
      details = (await response.text()).slice(0, 200).trim()
    } catch {
      // Ignore unreadable error bodies.
    }
    throw new NotifyError(`ntfy refused the warning (HTTP ${response.status}).${details ? ` ${details}` : ''}`)
  }

  return { ok: true }
}
