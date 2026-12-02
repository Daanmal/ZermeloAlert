import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  ZermeloClient,
  ZermeloError,
  isoWeekKey,
  isoWeeksInWindow,
  normalizeSchoolHost,
  resolvePortal,
} from '../server/zermelo.js'

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

describe('normalizeSchoolHost', () => {
  it('accepts a portal name, a hostname or a portal URL', () => {
    assert.equal(normalizeSchoolHost('mijnschool'), 'mijnschool.zportal.nl')
    assert.equal(normalizeSchoolHost(' MijnSchool '), 'mijnschool.zportal.nl')
    assert.equal(normalizeSchoolHost('mijnschool.zportal.nl'), 'mijnschool.zportal.nl')
    assert.equal(normalizeSchoolHost('https://mijnschool.zportal.nl/main/#connections'), 'mijnschool.zportal.nl')
  })

  it('refuses addresses that are not Zermelo portals', () => {
    assert.throws(() => normalizeSchoolHost(''), ZermeloError)
    assert.throws(() => normalizeSchoolHost('example.com'), /zportal\.nl/)
    assert.throws(() => normalizeSchoolHost('mijn school'), ZermeloError)
  })

  it('resolves the portal address and display name', () => {
    assert.deepEqual(resolvePortal({ school: 'mijnschool' }), {
      school: 'mijnschool',
      host: 'mijnschool.zportal.nl',
      portalUrl: 'https://mijnschool.zportal.nl',
    })
  })
})

describe('live schedule weeks', () => {
  it('formats a date as the ISO year and week Zermelo asks for', () => {
    assert.equal(isoWeekKey(Date.UTC(2026, 11, 1, 12)), '202649')
    assert.equal(isoWeekKey(Date.UTC(2026, 0, 1, 12)), '202601')
    assert.equal(isoWeekKey(Date.UTC(2027, 0, 1, 12)), '202653')
    assert.equal(isoWeekKey(Number.NaN), null)
  })

  it('lists every ISO week a window touches, oldest first', () => {
    assert.deepEqual(
      isoWeeksInWindow(Date.UTC(2026, 10, 30, 8), Date.UTC(2026, 11, 16, 18)),
      ['202649', '202650', '202651'],
    )
    assert.deepEqual(isoWeeksInWindow(Date.UTC(2026, 11, 1, 8), Date.UTC(2026, 11, 1, 18)), ['202649'])
  })
})

describe('ZermeloClient', () => {
  it('exchanges a link code at the v3 token endpoint', async () => {
    const calls = []
    const client = new ZermeloClient({
      baseUrl: 'https://mijnschool.zportal.nl',
      fetchImpl: async (url, init) => {
        calls.push({ url: String(url), init })
        return jsonResponse({ access_token: 'abc123', token_type: 'bearer', expires_in: 31_536_000 })
      },
    })

    const token = await client.exchangeCode('998 877')

    assert.equal(
      calls[0].url,
      'https://mijnschool.zportal.nl/api/v3/oauth/token?grant_type=authorization_code&code=998877',
    )
    assert.equal(calls[0].init.method, 'POST')
    assert.equal(token.accessToken, 'abc123')
    assert.equal(token.expiresIn, 31_536_000)
  })

  it('explains a rejected link code', async () => {
    const client = new ZermeloClient({
      baseUrl: 'https://mijnschool.zportal.nl',
      fetchImpl: async () =>
        jsonResponse({ error: 'invalid_grant', error_description: 'Onbekende koppelcode' }, 400),
    })

    await assert.rejects(client.exchangeCode('000000'), /Onbekende koppelcode/)
  })

  it('reads the current user from an object or an array response', async () => {
    const objectForm = new ZermeloClient({
      baseUrl: 'https://mijnschool.zportal.nl',
      fetchImpl: async () =>
        jsonResponse({ response: { status: 200, data: { code: 'u1', firstName: 'Daan', prefix: 'van', lastName: 'Dam' } } }),
    })
    assert.deepEqual(await objectForm.whoAmI('token'), {
      code: 'u1',
      name: 'Daan van Dam',
      isStudent: false,
      isEmployee: false,
    })

    const arrayForm = new ZermeloClient({
      baseUrl: 'https://mijnschool.zportal.nl',
      fetchImpl: async () =>
        jsonResponse({ response: { status: 200, data: [{ code: 'u2', firstName: 'Sam', isStudent: true }] } }),
    })
    assert.equal((await arrayForm.whoAmI('token')).isStudent, true)
  })

  it('requests appointments for the resolved user with a bearer token', async () => {
    const calls = []
    const client = new ZermeloClient({
      baseUrl: 'https://mijnschool.zportal.nl/',
      fetchImpl: async (url, init) => {
        calls.push({ url: String(url), init })
        return jsonResponse({ response: { status: 200, data: [{ id: 7, start: 1_800_000_000 }] } })
      },
    })

    const appointments = await client.getAppointments({
      token: 'abc123',
      userCode: 'u1',
      from: 1_800_000_000_000,
      to: 1_800_086_400_000,
    })

    const url = new URL(calls[0].url)
    assert.equal(url.pathname, '/api/v3/appointments')
    assert.equal(url.searchParams.get('user'), 'u1')
    assert.equal(url.searchParams.get('start'), '1800000000')
    assert.equal(url.searchParams.get('end'), '1800086400')
    assert.match(url.searchParams.get('fields'), /cancelled/)
    assert.equal(calls[0].init.headers.Authorization, 'Bearer abc123')
    assert.equal(appointments.length, 1)
  })

  it('reads the live schedule week by week for choice hours', async () => {
    const calls = []
    const client = new ZermeloClient({
      baseUrl: 'https://mijnschool.zportal.nl',
      fetchImpl: async (url) => {
        const parsed = new URL(url)
        calls.push(parsed)
        const week = parsed.searchParams.get('week')
        if (week === '202650') {
          return jsonResponse({ response: { status: 404, message: 'Week not published' } }, 404)
        }
        return jsonResponse({
          response: {
            status: 200,
            data: [
              {
                week,
                appointments: [
                  {
                    appointmentInstance: null,
                    id: null,
                    start: 1_796_090_000,
                    end: 1_796_092_700,
                    appointmentType: 'choice',
                    subjects: [],
                  },
                  { appointmentInstance: 1, start: 1, end: 2, appointmentType: 'lesson' },
                ],
              },
            ],
          },
        })
      },
    })

    const appointments = await client.getLiveschedule({
      token: 'abc123',
      userCode: 'u1',
      from: 1_796_083_200_000,
      to: 1_797_292_800_000,
    })

    assert.deepEqual(
      calls.map((url) => url.searchParams.get('week')),
      ['202649', '202650', '202651'],
    )
    assert.ok(calls.every((url) => url.pathname === '/api/v3/liveschedule'))
    assert.ok(calls.every((url) => url.searchParams.get('student') === 'u1'))
    assert.match(calls[0].searchParams.get('fields'), /appointments/)
    assert.equal(appointments.length, 2, 'the unpublished week is skipped, the out-of-window lesson dropped')
    assert.ok(appointments.every((appointment) => appointment.appointmentType === 'choice'))
  })

  it('asks the user to reconnect when Zermelo rejects the token', async () => {
    const client = new ZermeloClient({
      baseUrl: 'https://mijnschool.zportal.nl',
      fetchImpl: async () => jsonResponse({ response: { status: 401, message: 'Unauthorized' } }, 401),
    })

    await assert.rejects(client.getAppointments({ token: 'old', userCode: 'u1', from: 0, to: 1 }), /Reconnect/i)
  })

  it('turns a network failure into a readable error', async () => {
    const client = new ZermeloClient({
      baseUrl: 'https://mijnschool.zportal.nl',
      fetchImpl: async () => {
        throw new TypeError('fetch failed')
      },
    })

    await assert.rejects(client.getAppointments({ token: 'x', userCode: 'u1', from: 0, to: 1 }), /Could not reach/)
  })
})
