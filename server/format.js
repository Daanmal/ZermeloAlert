const formatters = new Map()

function formatterFor(timeZone, options) {
  const key = `${timeZone}|${JSON.stringify(options)}`
  let formatter = formatters.get(key)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', { timeZone, ...options })
    formatters.set(key, formatter)
  }
  return formatter
}

export function isValidTimeZone(timeZone) {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone })
    return true
  } catch {
    return false
  }
}

export function formatDay(seconds, timeZone) {
  const parts = formatterFor(timeZone, { weekday: 'short', day: 'numeric', month: 'short' }).formatToParts(
    new Date(seconds * 1000),
  )
  const value = (type) => parts.find((part) => part.type === type)?.value ?? ''
  return `${value('weekday')} ${value('day')} ${value('month')}`.replace(/\s+/g, ' ').trim()
}

export function formatClock(seconds, timeZone) {
  return formatterFor(timeZone, { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(seconds * 1000))
}

export function formatTimeRange(startSeconds, endSeconds, timeZone) {
  return `${formatClock(startSeconds, timeZone)}–${formatClock(endSeconds, timeZone)}`
}

export function formatMoment(startSeconds, endSeconds, timeZone) {
  return `${formatDay(startSeconds, timeZone)} · ${formatTimeRange(startSeconds, endSeconds, timeZone)}`
}

/** Stable per-day key, used to tell whether a moved lesson kept its date. */
export function formatDateKey(seconds, timeZone) {
  return formatterFor(timeZone, { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(seconds * 1000))
}
