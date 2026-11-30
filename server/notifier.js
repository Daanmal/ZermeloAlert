import { formatDateKey, formatMoment, formatTimeRange } from './format.js'

export const DEFAULT_NTFY_SERVER = 'https://ntfy.sh'
const TOPIC_PATTERN = /^[-_A-Za-z0-9]{1,64}$/
const EVENT_LABELS = {
  cancelled: 'Cancelled',
  removed: 'Removed',
  time: 'Time',
  room: 'Room',
  teacher: 'Teacher',
  group: 'Group',
}

export class NotifyError extends Error {
  constructor(message) {
    super(message)
    this.name = 'NotifyError'
  }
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

const joinList = (values) => (Array.isArray(values) && values.length ? values.join(', ') : '—')

function formatTimeChange(from, to, timeZone) {
  if (!from || !to) return '—'
  const sameDay = formatDateKey(from.start, timeZone) === formatDateKey(to.start, timeZone)
  if (sameDay) return `${formatTimeRange(from.start, from.end, timeZone)} → ${formatTimeRange(to.start, to.end, timeZone)}`
  return `${formatMoment(from.start, from.end, timeZone)} → ${formatMoment(to.start, to.end, timeZone)}`
}

/**
 * Turns the raw event records from the watcher into the lines shown in a push
 * and in the dashboard history. Every change spells out the old and new value.
 */
export function describeEvents(events, { timeZone }) {
  return events.map((event) => {
    if (event.kind === 'cancelled' || event.kind === 'removed') {
      return { kind: event.kind, label: EVENT_LABELS[event.kind], text: null }
    }
    if (event.kind === 'time') {
      return { kind: 'time', label: EVENT_LABELS.time, text: formatTimeChange(event.from, event.to, timeZone) }
    }
    return {
      kind: event.kind,
      label: EVENT_LABELS[event.kind] ?? event.kind,
      text: `${joinList(event.from)} → ${joinList(event.to)}`,
    }
  })
}

/** The push warning for one lesson: cancellation plus every change it just had. */
export function buildLessonAlert(lesson, events, { timeZone }) {
  const described = describeEvents(events, { timeZone })
  const cancelled = events.some((event) => event.kind === 'cancelled')
  const removed = events.some((event) => event.kind === 'removed')
  const changes = described.filter((event) => event.text)

  let title
  let headline
  if (removed) {
    title = `Lesson removed: ${lesson.subject}`
    headline = `${lesson.subject} was removed from the timetable.`
  } else if (cancelled) {
    title = `Lesson cancelled: ${lesson.subject}`
    headline = `${lesson.subject} is cancelled.`
  } else {
    title = changes.length === 1 ? `${changes[0].label} changed: ${lesson.subject}` : `Lesson changed: ${lesson.subject}`
    headline = `${lesson.subject} has changed.`
  }

  const lines = [headline, formatMoment(lesson.start, lesson.end, timeZone)]

  if (cancelled || removed) {
    const who = [lesson.teachers.join(', '), lesson.locations.join(', ')].filter(Boolean).join(' · ')
    if (who) lines.push(who)
  } else {
    for (const change of changes) lines.push(`${change.label}: ${change.text}`)
  }

  const note = lesson.changeDescription ?? lesson.schedulerRemark
  if (note) lines.push(`School note: ${note}`)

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
  const payload = { topic: cleanTopic, title, message, priority, tags }
  if (click) payload.click = click

  let response
  try {
    response = await (fetchImpl ?? globalThis.fetch)(`${baseUrl}/`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'ZermeloAlert/1.0',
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
