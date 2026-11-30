/** Appointment types that count as a lesson worth warning about. */
export const ALERTABLE_TYPES = new Set(['lesson', 'exam'])

const asText = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null)
const asBoolean = (value, fallback = false) => {
  if (typeof value === 'boolean') return value
  if (value === 1 || value === '1' || value === 'true') return true
  if (value === 0 || value === '0' || value === 'false') return false
  return fallback
}
const asList = (value) => (Array.isArray(value) ? value.map(asText).filter(Boolean) : [])
const firstOf = (value) => asList(value)[0] ?? null
const asNumber = (value) => {
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

/**
 * `/appointments` returns appointment *versions*: a changed or cancelled lesson can
 * appear more than once. Keep the newest version per appointment instance.
 */
function isNewer(candidate, current) {
  if (candidate.lastModified !== current.lastModified) return candidate.lastModified > current.lastModified
  if (candidate.valid !== current.valid) return candidate.valid
  if (candidate.cancelled !== current.cancelled) return candidate.cancelled
  return true
}

export function normalizeAppointments(raw) {
  const byKey = new Map()

  for (const appointment of Array.isArray(raw) ? raw : []) {
    if (!appointment || typeof appointment !== 'object') continue

    const start = asNumber(appointment.start)
    const end = asNumber(appointment.end)
    if (start === null) continue

    const key = String(appointment.appointmentInstance ?? appointment.id ?? `${start}-${end ?? start}`)
    const lesson = {
      key,
      id: appointment.id ?? null,
      start,
      end: end ?? start,
      subject: firstOf(appointment.subjects) ?? asText(appointment.content) ?? 'Lesson',
      teachers: asList(appointment.teachers),
      locations: asList(appointment.locations),
      groups: asList(appointment.groups),
      type: asText(appointment.type),
      cancelled: asBoolean(appointment.cancelled),
      valid: asBoolean(appointment.valid, true),
      hidden: asBoolean(appointment.hidden),
      optional: asBoolean(appointment.optional),
      changeDescription: asText(appointment.changeDescription),
      schedulerRemark: asText(appointment.schedulerRemark),
      lastModified: asNumber(appointment.lastModified) ?? 0,
    }

    const current = byKey.get(key)
    if (!current || isNewer(lesson, current)) byKey.set(key, lesson)
  }

  return [...byKey.values()]
    .filter((lesson) => !lesson.hidden)
    .sort((a, b) => a.start - b.start || a.subject.localeCompare(b.subject))
}
