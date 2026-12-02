const PORTAL_SUFFIX = '.zportal.nl'

const APPOINTMENT_FIELDS = [
  'id',
  'appointmentInstance',
  'start',
  'end',
  'startTimeSlotName',
  'endTimeSlotName',
  'subjects',
  'teachers',
  'locations',
  'groups',
  'type',
  'cancelled',
  'changeDescription',
  'schedulerRemark',
  'content',
  'optional',
  'valid',
  'hidden',
  'lastModified',
].join(',')

/** The live schedule asks for its own fields instead of appointment fields. */
const LIVESCHEDULE_FIELDS = 'appointments,status,replacements,week,user'

export class ZermeloError extends Error {
  constructor(message, { status = 0, details = null } = {}) {
    super(message)
    this.name = 'ZermeloError'
    this.status = status
    this.details = details
  }
}

export function normalizeSchoolHost(input) {
  const raw = String(input ?? '')
    .trim()
    .toLowerCase()
  if (!raw) throw new ZermeloError('Enter your school name, for example “mijnschool”.')

  let host = raw.replace(/^https?:\/\//, '').replace(/[/?#].*$/, '')
  if (!host.includes('.')) host = `${host}${PORTAL_SUFFIX}`

  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(host)) {
    throw new ZermeloError(
      'That school name contains characters Zermelo does not use. Use the part before “.zportal.nl”, for example “mijnschool”.',
    )
  }
  if (!host.endsWith(PORTAL_SUFFIX)) {
    throw new ZermeloError('Zermelo Alert talks to Zermelo portals only (addresses ending in .zportal.nl).')
  }

  return host
}

/**
 * Turns the school field into a portal address. `baseUrlOverride` exists for
 * Zermelo partner portals and for running the app against a test server.
 */
export function resolvePortal({ school, baseUrlOverride } = {}) {
  if (baseUrlOverride) {
    let url
    try {
      url = new URL(String(baseUrlOverride))
    } catch {
      throw new ZermeloError('ZERMELO_BASE_URL must be a full URL, like https://mijnschool.zportal.nl.')
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw new ZermeloError('ZERMELO_BASE_URL must start with http:// or https://.')
    }
    return {
      school: String(school ?? '').trim() || url.hostname,
      host: url.hostname,
      portalUrl: `${url.origin}${url.pathname.replace(/\/+$/, '')}`,
    }
  }

  const host = normalizeSchoolHost(school)
  return { school: host.slice(0, -PORTAL_SUFFIX.length), host, portalUrl: `https://${host}` }
}

/**
 * The week key Zermelo expects, for example `202649`: the ISO year and week
 * number without a dash. ISO weeks start on Monday and belong to the year of
 * their Thursday.
 */
export function isoWeekKey(timestamp) {
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return null

  const thursday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
  thursday.setUTCDate(thursday.getUTCDate() + 4 - (thursday.getUTCDay() || 7))

  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1)
  const week = Math.ceil(((thursday.getTime() - yearStart) / 86_400_000 + 1) / 7)
  return `${thursday.getUTCFullYear()}${String(week).padStart(2, '0')}`
}

/** Every ISO week that overlaps a window, oldest first. */
export function isoWeeksInWindow(from, to) {
  const start = Math.min(from, to)
  const end = Math.max(from, to)
  const weeks = []
  const seen = new Set()

  const add = (time) => {
    const key = isoWeekKey(time)
    if (!key || seen.has(key)) return
    seen.add(key)
    weeks.push(key)
  }

  for (let time = start; time <= end; time += 86_400_000) add(time)
  add(end)
  return weeks
}

function readTokenPayload(payload) {
  const source = payload?.response?.data?.[0] ?? payload?.response ?? payload ?? {}
  const accessToken = source.access_token ?? source.accessToken ?? null
  if (!accessToken) {
    throw new ZermeloError(
      'Zermelo did not return an access token. The link code may be invalid or already used — generate a new one in the portal (Koppelingen → Koppel App).',
    )
  }

  const expiresIn = Number(source.expires_in)
  return {
    accessToken,
    refreshToken: source.refresh_token ?? null,
    expiresIn: Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : null,
  }
}

export class ZermeloClient {
  constructor({ baseUrl, fetchImpl, timeoutMs = 15_000, userAgent = 'ZermeloAlert/1.0' } = {}) {
    if (!baseUrl) throw new ZermeloError('No Zermelo portal address configured.')
    this.baseUrl = String(baseUrl).replace(/\/+$/, '')
    this.fetchImpl = fetchImpl ?? globalThis.fetch
    this.timeoutMs = timeoutMs
    this.userAgent = userAgent
  }

  #apiError(status, json) {
    const message = json?.response?.message ?? json?.error_description ?? json?.error ?? json?.message ?? null
    const details = json?.response?.details ?? null

    if (status === 401) {
      return new ZermeloError('Zermelo rejected the access token (401). Reconnect with a new link code.', {
        status,
        details: message,
      })
    }
    if (status === 403) {
      return new ZermeloError(
        message ??
          'This Zermelo link may not read your timetable (403). Use a personal link code from “Koppel App”, not a partner token.',
        { status, details },
      )
    }
    if (status === 404) {
      return new ZermeloError('Zermelo does not know that address (404). Check the school name.', { status })
    }
    return new ZermeloError(message ?? `Zermelo returned HTTP ${status}.`, { status, details })
  }

  async #request(path, { method = 'GET', query, token, raw = false } = {}) {
    const url = new URL(`${this.baseUrl}${path}`)
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value === undefined || value === null || value === '') continue
      url.searchParams.set(key, String(value))
    }

    const headers = { Accept: 'application/json', 'User-Agent': this.userAgent }
    if (token) headers.Authorization = `Bearer ${token}`

    let response
    try {
      response = await this.fetchImpl(url, {
        method,
        headers,
        redirect: 'follow',
        signal: AbortSignal.timeout(this.timeoutMs),
      })
    } catch (error) {
      const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError'
      throw new ZermeloError(
        timedOut
          ? 'Zermelo took too long to answer. It will try again on the next check.'
          : `Could not reach ${url.host}. Check the school name and your internet connection.`,
      )
    }

    const text = await response.text().catch(() => '')
    let json = null
    if (text) {
      try {
        json = JSON.parse(text)
      } catch {
        json = null
      }
    }

    if (!response.ok) throw this.#apiError(response.status, json)
    if (json === null) throw new ZermeloError('Zermelo answered with something this app could not read (not JSON).')

    return raw ? json : (json.response ?? json)
  }

  /** Exchange the one-time personal link code ("Koppel App") for a long-lived token. */
  async exchangeCode(code) {
    const normalized = String(code ?? '').replace(/[\s-]+/g, '')
    if (!normalized) throw new ZermeloError('Enter the link code from the Zermelo portal.')

    const payload = await this.#request('/api/v3/oauth/token', {
      method: 'POST',
      query: { grant_type: 'authorization_code', code: normalized },
      raw: true,
    })
    return readTokenPayload(payload)
  }

  async refresh(refreshToken) {
    if (!refreshToken) throw new ZermeloError('Your Zermelo link expired. Connect again with a new link code.')
    const payload = await this.#request('/api/v3/oauth/token', {
      method: 'POST',
      query: { grant_type: 'refresh_token', refresh_token: refreshToken },
      raw: true,
    })
    return readTokenPayload(payload)
  }

  async whoAmI(token) {
    const response = await this.#request('/api/v3/users/~me', {
      token,
      query: { fields: 'code,firstName,lastName,prefix,isStudent,isEmployee' },
    })
    const raw = response?.data ?? response
    const list = Array.isArray(raw) ? raw : [raw]
    const user = list.find((entry) => entry && (entry.code || entry.firstName))

    if (!user) throw new ZermeloError('Zermelo returned no user for this link code.')

    const name = [user.firstName, user.prefix, user.lastName].filter(Boolean).join(' ').trim()
    return {
      code: user.code ?? null,
      name: name || user.code || 'Zermelo user',
      isStudent: user.isStudent === true,
      isEmployee: user.isEmployee === true,
    }
  }

  /**
   * Choice hours and self-study are not part of `/appointments`; Zermelo only
   * lists them on the live schedule of their week. One request covers one ISO
   * week, so the add-on to the normal timetable costs a request per week.
   */
  async getLiveschedule({ token, userCode, from, to }) {
    if (!userCode) return []

    const appointments = []
    const errors = []
    const weeks = isoWeeksInWindow(from, to)

    for (const week of weeks) {
      try {
        const response = await this.#request('/api/v3/liveschedule', {
          token,
          query: { student: userCode, week, fields: LIVESCHEDULE_FIELDS },
        })
        const days = Array.isArray(response?.data) ? response.data : []
        for (const day of days) {
          if (!Array.isArray(day?.appointments)) continue
          for (const appointment of day.appointments) {
            // The week covers more than the watch window: keep only what falls in it.
            const start = Number(appointment?.start)
            const end = Number(appointment?.end)
            if (!Number.isFinite(start) || !Number.isFinite(end)) continue
            if (start > to / 1000 || end < from / 1000) continue
            appointments.push(appointment)
          }
        }
      } catch (error) {
        // A week that is not published yet must not hide the other weeks.
        errors.push(error)
      }
    }

    if (weeks.length > 0 && errors.length === weeks.length) throw errors[0]
    return appointments
  }

  /** Appointments for one user in a window; `from`/`to` are milliseconds. */
  async getAppointments({ token, userCode, from, to }) {
    const response = await this.#request('/api/v3/appointments', {
      token,
      query: {
        user: userCode || '~me',
        start: Math.floor(from / 1000),
        end: Math.floor(to / 1000),
        fields: APPOINTMENT_FIELDS,
      },
    })
    return Array.isArray(response?.data) ? response.data : []
  }
}
