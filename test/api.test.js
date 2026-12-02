import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'

import { createApp } from '../server/app.js'

const silentLogger = { info() {}, warn() {}, error() {} }
const TOKEN = 'zermelo-access-token'

const inSeconds = (hours) => Math.floor(Date.now() / 1000) + Math.round(hours * 3600)

const zermelo = {
  appointments: [],
  tokenRequests: [],
  appointmentQueries: [],
}

const ntfy = { messages: [], fail: false }
let stopRequests = 0

const updates = {
  status: {
    ok: true,
    currentVersion: '1.0.0',
    latestCommit: 'a'.repeat(40),
    latestCommitShort: 'aaaaaaa',
    latestDate: null,
    installedCommit: null,
    updateAvailable: true,
    canUpdate: true,
    setupUrl: 'https://github.com/Daanmal/ZermeloAlert/blob/main/ZermeloAlert-Setup.bat',
  },
  started: [],
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

const zermeloServer = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')

  if (url.pathname === '/api/v3/oauth/token' && req.method === 'POST') {
    zermelo.tokenRequests.push(Object.fromEntries(url.searchParams))
    if (url.searchParams.get('grant_type') !== 'authorization_code' || url.searchParams.get('code') !== '998877') {
      return sendJson(res, 400, { error: 'invalid_grant', error_description: 'Onbekende koppelcode' })
    }
    return sendJson(res, 200, { access_token: TOKEN, token_type: 'bearer', expires_in: 31_536_000 })
  }

  if (url.pathname === '/api/v3/users/~me') {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) {
      return sendJson(res, 401, { response: { status: 401, message: 'Unauthorized' } })
    }
    return sendJson(res, 200, {
      response: { status: 200, data: [{ code: 'u123', firstName: 'Daan', prefix: 'van', lastName: 'Dam' }] },
    })
  }

  if (url.pathname === '/api/v3/appointments') {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) {
      return sendJson(res, 401, { response: { status: 401, message: 'Unauthorized' } })
    }
    zermelo.appointmentQueries.push(Object.fromEntries(url.searchParams))
    return sendJson(res, 200, { response: { status: 200, data: zermelo.appointments } })
  }

  return sendJson(res, 404, { response: { status: 404, message: 'Not found' } })
})

const ntfyServer = http.createServer((req, res) => {
  let body = ''
  req.on('data', (chunk) => {
    body += chunk
  })
  req.on('end', () => {
    if (ntfy.fail) {
      res.writeHead(503)
      res.end('unavailable')
      return
    }
    try {
      ntfy.messages.push(JSON.parse(body))
    } catch {
      ntfy.messages.push({ raw: body })
    }
    sendJson(res, 200, { id: 'ntfy-message-id' })
  })
})

function start(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve(server.address().port))
  })
}

function stop(server) {
  return new Promise((resolve) => server.close(resolve))
}

describe('Zermelo Alert app', () => {
  let workdir
  let base
  let appServer

  const request = async (pathname, { method = 'GET', body, headers } = {}) => {
    const response = await fetch(`${base}${pathname}`, {
      method,
      headers: body === undefined ? headers : { ...headers, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    let json = null
    try {
      json = await response.json()
    } catch {
      json = null
    }
    return { status: response.status, json }
  }

  before(async () => {
    workdir = await mkdtemp(path.join(tmpdir(), 'zermelo-alert-'))
    const zermeloPort = await start(zermeloServer)
    const ntfyPort = await start(ntfyServer)

    zermelo.appointments = [
      {
        id: 11,
        appointmentInstance: 1001,
        start: inSeconds(3),
        end: inSeconds(4),
        subjects: ['Nederlands'],
        teachers: ['Jansen'],
        locations: ['204'],
        groups: ['2A'],
        type: 'lesson',
        cancelled: false,
        valid: true,
        lastModified: 100,
      },
      {
        id: 12,
        appointmentInstance: 1002,
        start: inSeconds(26),
        end: inSeconds(27),
        subjects: ['Wiskunde'],
        teachers: ['De Vries'],
        locations: ['112'],
        type: 'lesson',
        cancelled: false,
        valid: true,
        lastModified: 100,
      },
      {
        id: 13,
        appointmentInstance: 1004,
        start: inSeconds(28),
        end: inSeconds(29),
        subjects: ['Aardrijkskunde'],
        teachers: ['Jansen'],
        locations: ['009'],
        type: 'lesson',
        cancelled: true,
        valid: true,
        lastModified: 100,
      },
    ]

    const app = createApp({
      dataFile: path.join(workdir, 'state.json'),
      portalBaseOverride: `http://127.0.0.1:${zermeloPort}`,
      ntfyBaseOverride: `http://127.0.0.1:${ntfyPort}`,
      pollMs: 60_000,
      logger: silentLogger,
      updater: {
        async check() {
          return updates.status
        },
        async start(payload) {
          updates.started.push(payload)
        },
      },
      onStop: () => {
        stopRequests += 1
      },
    })

    appServer = http.createServer(app)
    base = `http://127.0.0.1:${await start(appServer)}`
  })

  after(async () => {
    await stop(appServer)
    await stop(zermeloServer)
    await stop(ntfyServer)
    if (workdir) await rm(workdir, { recursive: true, force: true })
  })

  it('reports health and an empty, disconnected state', async () => {
    const health = await request('/api/health')
    assert.equal(health.status, 200)
    assert.equal(health.json.ok, true)

    const state = await request('/api/state')
    assert.equal(state.status, 200)
    assert.equal(state.json.connection.connected, false)
    assert.deepEqual(state.json.lessons, [])
    assert.equal(state.json.watcher.pollSeconds, 60)
    assert.deepEqual(state.json.notifications.events, {
      cancelled: true,
      removed: true,
      time: true,
      room: true,
      teacher: true,
      group: true,
    })
  })

  it('rejects an unknown link code with the portal’s message', async () => {
    const response = await request('/api/connect', {
      method: 'POST',
      body: { school: 'testschool', code: '000000' },
    })

    assert.equal(response.status, 400)
    assert.match(response.json.error, /Onbekende koppelcode/)
  })

  it('links with a personal link code and baselines the timetable', async () => {
    const response = await request('/api/connect', {
      method: 'POST',
      body: { school: 'testschool', code: '998 877' },
    })

    assert.equal(response.status, 200)
    assert.equal(response.json.state.connection.connected, true)
    assert.equal(response.json.state.connection.userName, 'Daan van Dam')
    assert.equal(response.json.state.connection.status, 'ok')
    assert.equal(response.json.state.lessons.length, 3)
    assert.equal(response.json.check.ok, true)
    assert.equal(response.json.check.alerts, 0)
    assert.equal(response.json.state.alerts.length, 0)
    assert.equal(response.json.state.stats.warningsSent, 0)
    assert.equal(typeof response.json.state.baselineAt, 'number')

    assert.equal(zermelo.tokenRequests.at(-1).grant_type, 'authorization_code')
    assert.equal(zermelo.tokenRequests.at(-1).code, '998877')
    assert.equal(zermelo.appointmentQueries.at(-1).user, 'u123')
    assert.equal(ntfy.messages.length, 0, 'linking must not push anything')
  })

  it('validates notification settings before saving them', async () => {
    const missingTopic = await request('/api/settings', {
      method: 'PATCH',
      body: { notifications: { enabled: true, topic: '' } },
    })
    assert.equal(missingTopic.status, 400)
    assert.match(missingTopic.json.error, /topic/i)

    const badTopic = await request('/api/settings', {
      method: 'PATCH',
      body: { notifications: { enabled: true, topic: 'has spaces' } },
    })
    assert.equal(badTopic.status, 400)

    const nullTopic = await request('/api/settings', {
      method: 'PATCH',
      body: { notifications: { enabled: true, topic: null } },
    })
    assert.equal(nullTopic.status, 400, 'null must not become the literal topic "null"')

    const noKinds = await request('/api/settings', {
      method: 'PATCH',
      body: {
        notifications: {
          enabled: true,
          topic: 'zermelo-alert-test',
          events: { cancelled: false, removed: false, time: false, room: false, teacher: false, group: false },
        },
      },
    })
    assert.equal(noKinds.status, 400)
    assert.match(noKinds.json.error, /at least one/i)

    const saved = await request('/api/settings', {
      method: 'PATCH',
      body: { notifications: { enabled: true, topic: 'zermelo-alert-test', events: { group: false } } },
    })
    assert.equal(saved.status, 200)
    assert.equal(saved.json.state.notifications.enabled, true)
    assert.equal(saved.json.state.notifications.topic, 'zermelo-alert-test')
    assert.deepEqual(saved.json.state.notifications.events, {
      cancelled: true,
      removed: true,
      time: true,
      room: true,
      teacher: true,
      group: false,
    })
  })

  it('sends a test warning to the topic in the request without saving it', async () => {
    const before = ntfy.messages.length

    const result = await request('/api/test-notification', {
      method: 'POST',
      body: { topic: 'zermelo-alert-form', baseUrl: '' },
    })

    assert.equal(result.status, 200)
    assert.equal(result.json.ok, true)
    assert.equal(ntfy.messages.length, before + 1)
    assert.equal(ntfy.messages.at(-1).topic, 'zermelo-alert-form')

    const state = await request('/api/state')
    assert.equal(state.json.notifications.topic, 'zermelo-alert-test', 'testing must not save the form')
  })

  it('sends one push warning with the school’s note when a lesson is cancelled', async () => {
    const before = ntfy.messages.length

    // Zermelo adds a new version of the same appointment with cancelled = true.
    zermelo.appointments = [
      {
        ...zermelo.appointments[0],
        id: 21,
        cancelled: true,
        lastModified: 200,
        changeDescription: 'Uitval: docent afwezig',
      },
      zermelo.appointments[1],
    ]

    const result = await request('/api/check', { method: 'POST' })

    assert.equal(result.status, 200)
    assert.equal(result.json.ok, true)
    assert.equal(result.json.alerts, 1)
    assert.equal(result.json.delivered, 1)
    assert.equal(ntfy.messages.length, before + 1)

    const message = ntfy.messages.at(-1)
    assert.equal(message.topic, 'zermelo-alert-test')
    assert.equal(message.priority, 4)
    assert.equal(message.title, 'Lesson cancelled: Nederlands')
    assert.match(message.message, /Nederlands is cancelled\./)
    assert.match(message.message, /Jansen · 204/)
    assert.match(message.message, /School note: Uitval: docent afwezig/)

    const entry = result.json.state.alerts[0]
    assert.equal(entry.delivered, true)
    assert.equal(entry.title, 'Lesson cancelled: Nederlands')
    assert.deepEqual(
      entry.events.map((event) => event.kind),
      ['cancelled'],
    )
    assert.equal(entry.lesson.subject, 'Nederlands')
    assert.equal(result.json.state.stats.warningsSent, 1)
    assert.equal(result.json.state.lessons.find((lesson) => lesson.key === '1001').cancelled, true)
  })

  it('does not repeat the warning on the next check', async () => {
    const before = ntfy.messages.length
    const result = await request('/api/check', { method: 'POST' })

    assert.equal(result.json.ok, true)
    assert.equal(result.json.alerts, 0)
    assert.equal(ntfy.messages.length, before)
  })

  it('warns about a room change and discloses the old and new room', async () => {
    const before = ntfy.messages.length
    zermelo.appointments = [
      zermelo.appointments[0],
      { ...zermelo.appointments[1], id: 22, locations: ['113'], lastModified: 210 },
    ]

    const result = await request('/api/check', { method: 'POST' })

    assert.equal(result.json.ok, true)
    assert.equal(result.json.alerts, 1)
    assert.equal(ntfy.messages.length, before + 1)

    const message = ntfy.messages.at(-1)
    assert.equal(message.title, 'Room changed: Wiskunde')
    assert.match(message.message, /Wiskunde has changed\./)
    assert.match(message.message, /Room: 112 → 113/)

    const entry = result.json.state.alerts.find((alert) => alert.lesson.key === '1002')
    assert.equal(entry.title, 'Room changed: Wiskunde')
    assert.equal(entry.events[0].kind, 'room')
    assert.equal(entry.events[0].text, '112 → 113')
    assert.equal(result.json.state.stats.warningsSent, 2)
  })

  it('does not send or replay a warning whose type is switched off', async () => {
    const saved = await request('/api/settings', {
      method: 'PATCH',
      body: { notifications: { enabled: true, topic: 'zermelo-alert-test', events: { room: false } } },
    })
    assert.equal(saved.json.state.notifications.events.room, false)
    assert.equal(saved.json.state.notifications.events.teacher, true, 'other kinds keep their value')

    const before = ntfy.messages.length
    zermelo.appointments = [
      zermelo.appointments[0],
      { ...zermelo.appointments[1], id: 23, locations: ['114'], lastModified: 220 },
    ]

    const off = await request('/api/check', { method: 'POST' })
    assert.equal(off.json.alerts, 0)
    assert.equal(ntfy.messages.length, before)
    assert.deepEqual(
      off.json.state.lessons.find((lesson) => lesson.key === '1002').locations,
      ['114'],
    )

    const reenabled = await request('/api/settings', {
      method: 'PATCH',
      body: { notifications: { enabled: true, topic: 'zermelo-alert-test', events: { room: true } } },
    })
    assert.equal(reenabled.json.state.notifications.events.room, true)

    const replay = await request('/api/check', { method: 'POST' })
    assert.equal(replay.json.alerts, 0, 'a switched-off change is not announced later')
    assert.equal(ntfy.messages.length, before)
  })

  it('combines a time and teacher change into one push', async () => {
    const before = ntfy.messages.length
    zermelo.appointments = [
      zermelo.appointments[0],
      {
        ...zermelo.appointments[1],
        id: 24,
        start: inSeconds(27),
        end: inSeconds(28),
        teachers: ['Bakker'],
        lastModified: 230,
      },
    ]

    const result = await request('/api/check', { method: 'POST' })

    assert.equal(result.json.alerts, 1)
    assert.equal(ntfy.messages.length, before + 1)

    const message = ntfy.messages.at(-1)
    assert.equal(message.title, 'Lesson changed: Wiskunde')
    assert.match(message.message, /Teacher: De Vries → Bakker/)
    assert.match(message.message, /Time: .+ → .+/)

    const entry = result.json.state.alerts.find((alert) => alert.lesson.key === '1002')
    assert.deepEqual(
      entry.events.map((event) => event.kind),
      ['time', 'teacher'],
    )
    assert.equal(result.json.state.stats.warningsSent, 3)
  })

  it('warns when a lesson disappears from the timetable', async () => {
    const before = ntfy.messages.length
    zermelo.appointments = zermelo.appointments.filter((appointment) => appointment.appointmentInstance !== 1002)

    const result = await request('/api/check', { method: 'POST' })

    assert.equal(result.json.alerts, 1)
    assert.equal(result.json.delivered, 1)
    assert.equal(ntfy.messages.length, before + 1)

    const message = ntfy.messages.at(-1)
    assert.equal(message.title, 'Lesson removed: Wiskunde')
    assert.match(message.message, /was removed from the timetable/)
    assert.match(message.message, /Bakker/)
    assert.match(message.message, /114/)

    const entry = result.json.state.alerts.find((alert) => alert.title === 'Lesson removed: Wiskunde')
    assert.equal(entry.events[0].kind, 'removed')

    const again = await request('/api/check', { method: 'POST' })
    assert.equal(again.json.alerts, 0)
    assert.equal(ntfy.messages.length, before + 1)
  })

  it('retries a warning when ntfy is unavailable', async () => {
    ntfy.fail = true
    zermelo.appointments = [
      ...zermelo.appointments,
      {
        id: 31,
        appointmentInstance: 1003,
        start: inSeconds(5),
        end: inSeconds(6),
        subjects: ['Frans'],
        teachers: ['Bakker'],
        locations: ['101'],
        type: 'lesson',
        cancelled: true,
        valid: true,
        lastModified: 150,
      },
    ]

    const failed = await request('/api/check', { method: 'POST' })
    assert.equal(failed.json.ok, true)
    assert.equal(failed.json.alerts, 1)
    assert.equal(failed.json.delivered, 0)

    const pending = failed.json.state.alerts.find((alert) => alert.lesson.key === '1003')
    assert.equal(pending.delivered, false)
    assert.match(pending.error, /HTTP 503/)

    ntfy.fail = false
    const retried = await request('/api/check', { method: 'POST' })

    assert.equal(retried.json.delivered, 1)
    assert.equal(ntfy.messages.at(-1).title, 'Lesson cancelled: Frans')

    const delivered = retried.json.state.alerts.filter((alert) => alert.lesson.key === '1003')
    assert.equal(delivered.length, 1, 'a retry must update the warning, not add another')
    assert.equal(delivered[0].delivered, true)
    assert.equal(delivered[0].attempts, 2)
  })

  it('changes the check interval from the dashboard settings', async () => {
    const updated = await request('/api/settings', {
      method: 'PATCH',
      body: { watcher: { pollSeconds: 120 } },
    })

    assert.equal(updated.status, 200)
    assert.equal(updated.json.state.watcher.pollSeconds, 120)
    assert.equal(updated.json.state.notifications.topic, 'zermelo-alert-test', 'other settings stay put')

    const tooFast = await request('/api/settings', {
      method: 'PATCH',
      body: { watcher: { pollSeconds: 5 } },
    })
    assert.equal(tooFast.status, 400)
    assert.match(tooFast.json.error, /between 15 and 3600/)

    const tooSlow = await request('/api/settings', {
      method: 'PATCH',
      body: { watcher: { pollSeconds: 7200 } },
    })
    assert.equal(tooSlow.status, 400)

    const reset = await request('/api/settings', {
      method: 'PATCH',
      body: { watcher: { pollSeconds: 60 } },
    })
    assert.equal(reset.json.state.watcher.pollSeconds, 60)
  })

  it('watches self-study and choice hours unless switched off', async () => {
    const initial = await request('/api/state')
    assert.equal(initial.json.watcher.includeStudyHours, true, 'on by default')

    const off = await request('/api/settings', {
      method: 'PATCH',
      body: { watcher: { includeStudyHours: false } },
    })
    assert.equal(off.status, 200)
    assert.equal(off.json.state.watcher.includeStudyHours, false)
    assert.equal(off.json.state.watcher.pollSeconds, 60, 'the check interval stays put')

    const saved = await request('/api/settings', {
      method: 'PATCH',
      body: { notifications: { topic: 'zermelo-alert-test' } },
    })
    assert.equal(saved.json.state.watcher.includeStudyHours, false, 'saving warnings keeps the switch')

    const bad = await request('/api/settings', {
      method: 'PATCH',
      body: { watcher: { includeStudyHours: 'no' } },
    })
    assert.equal(bad.status, 400)

    const on = await request('/api/settings', {
      method: 'PATCH',
      body: { watcher: { includeStudyHours: true } },
    })
    assert.equal(on.json.state.watcher.includeStudyHours, true)
  })

  it('never exposes the Zermelo token through the API', async () => {
    const state = await request('/api/state')
    const serialized = JSON.stringify(state.json)

    assert.equal(serialized.includes(TOKEN), false)
    assert.equal(serialized.includes('accessToken'), false)
    assert.equal(serialized.includes('refreshToken'), false)
  })

  it('stops watching after disconnecting', async () => {
    const result = await request('/api/disconnect', { method: 'POST' })

    assert.equal(result.status, 200)
    assert.equal(result.json.state.connection.connected, false)
    assert.deepEqual(result.json.state.lessons, [])
    assert.deepEqual(result.json.state.alerts, [])
    assert.equal(result.json.state.lastCheckAt, null)
    assert.equal(result.json.state.stats.warningsSent, 0, 'the counter belongs to the current link')
  })

  it('reports and starts an app update from the dashboard', async () => {
    updates.status = { ...updates.status, updateAvailable: true, canUpdate: true }
    updates.started.length = 0

    const status = await request('/api/update')
    assert.equal(status.status, 200)
    assert.equal(status.json.updateAvailable, true)
    assert.equal(status.json.canUpdate, true)

    const refused = await request('/api/update', {
      method: 'POST',
      body: { confirm: true },
      headers: { origin: 'http://evil.example' },
    })
    assert.equal(refused.status, 403)
    assert.equal(updates.started.length, 0, 'another site must not start an update')

    const unconfirmed = await request('/api/update', { method: 'POST', body: {} })
    assert.equal(unconfirmed.status, 400)
    assert.match(unconfirmed.json.error, /Confirm/)

    const before = stopRequests
    const started = await request('/api/update', {
      method: 'POST',
      body: { confirm: true },
      headers: { origin: base },
    })
    assert.equal(started.status, 200)
    assert.equal(updates.started.length, 1)
    assert.equal(updates.started[0].commit, updates.status.latestCommit)
    assert.equal(updates.started[0].port, appServer.address().port)
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(stopRequests, before + 1, 'the app stops so the setup can replace it')
  })

  it('does not update when there is nothing newer', async () => {
    updates.status = { ...updates.status, updateAvailable: false, canUpdate: true }
    updates.started.length = 0
    const before = stopRequests

    const result = await request('/api/update', { method: 'POST', body: { confirm: true } })

    assert.equal(result.status, 400)
    assert.match(result.json.error, /up to date/)
    assert.equal(updates.started.length, 0)
    assert.equal(stopRequests, before)
  })

  it('stops the app from the dashboard', async () => {
    const before = stopRequests
    const result = await request('/api/stop', { method: 'POST' })

    assert.equal(result.status, 200)
    assert.equal(result.json.ok, true)
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(stopRequests, before + 1)
  })
})
