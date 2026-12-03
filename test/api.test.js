import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'

import { createApp } from '../server/app.js'
import { DEFAULT_EVENTS } from '../server/store.js'

const silentLogger = { info() {}, warn() {}, error() {} }
const TOKEN = 'zermelo-access-token'
// One fixed base for every fixture: calling Date.now() per appointment creates
// accidental one-second "time changed" events when a test crosses a second.
const TEST_NOW = Math.floor(Date.now() / 1000)
const NOW_HOURS = (hours) => TEST_NOW + Math.round(hours * 3600)

const zermelo = {
  appointments: [],
  tokenRequests: [],
  appointmentQueries: [],
}

const ntfy = { messages: [], fail: false }
let stopRequests = 0
let startupEnabled = false

const updates = {
  status: {
    ok: true,
    currentVersion: '2.0.0',
    latestVersion: '2.0.1',
    latestTag: 'v2.0.1',
    latestName: 'v2.0.1',
    latestDate: null,
    releaseUrl: 'https://github.com/Daanmal/ZermeloAlert/releases/tag/v2.0.1',
    releaseNotes: 'A newer release.',
    updateAvailable: true,
    canUpdate: true,
    setupUrl: 'https://github.com/Daanmal/ZermeloAlert/releases/tag/v2.0.1',
    setupDownloadUrl: 'https://github.com/Daanmal/ZermeloAlert/releases/download/v2.0.1/ZermeloAlert-Setup.bat',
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

  if (url.pathname === '/api/v3/liveschedule') {
    return sendJson(res, 200, { response: { status: 200, data: [] } })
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

const appointment = (overrides = {}) => ({
  id: 11,
  appointmentInstance: 1001,
  start: NOW_HOURS(3),
  end: NOW_HOURS(4),
  subjects: ['Nederlands'],
  teachers: ['Jansen'],
  locations: ['204'],
  groups: ['2A'],
  type: 'lesson',
  cancelled: false,
  valid: true,
  lastModified: 100,
  ...overrides,
})

const firstAccount = (body) => body.state.accounts[0]
const firstTarget = (body) => body.state.notifications.targets[0]

const newTarget = (overrides = {}) => ({
  id: 'phone',
  label: 'Phone',
  enabled: true,
  server: '',
  topic: 'zermelo-alert-test',
  events: { ...DEFAULT_EVENTS },
  accounts: 'all',
  priority: 4,
  quietHours: { enabled: false, start: '22:00', end: '07:00' },
  language: 'en',
  template: 'detailed',
  ...overrides,
})

describe('Zermelo Alert app', () => {
  let workdir
  let base
  let appServer
  let firstAccountId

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

  const saveTargets = async (targets) =>
    request('/api/settings', {
      method: 'PATCH',
      body: { notifications: { targets } },
    })

  before(async () => {
    workdir = await mkdtemp(path.join(tmpdir(), 'zermelo-alert-'))
    const zermeloPort = await start(zermeloServer)
    const ntfyPort = await start(ntfyServer)

    zermelo.appointments = [
      appointment(),
      appointment({
        id: 12,
        appointmentInstance: 1002,
        start: NOW_HOURS(26),
        end: NOW_HOURS(27),
        subjects: ['Wiskunde'],
        teachers: ['De Vries'],
        locations: ['112'],
      }),
      appointment({
        id: 13,
        appointmentInstance: 1004,
        start: NOW_HOURS(28),
        end: NOW_HOURS(29),
        subjects: ['Aardrijkskunde'],
        locations: ['009'],
        cancelled: true,
      }),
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
      startup: {
        async status() {
          return {
            supported: true,
            enabled: startupEnabled,
            method: 'test',
            detail: 'Test startup registration',
            error: null,
          }
        },
        async setEnabled(enabled) {
          startupEnabled = enabled
          return this.status()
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

  it('reports health and an empty v2 state', async () => {
    const health = await request('/api/health')
    assert.equal(health.status, 200)
    assert.equal(health.json.ok, true)

    const state = await request('/api/state')
    assert.equal(state.status, 200)
    assert.deepEqual(state.json.accounts, [])
    assert.deepEqual(state.json.notifications.targets, [])
    assert.equal(state.json.watcher.pollSeconds, 60)
    assert.equal(state.json.watcher.includeStudyHours, true)
    assert.deepEqual(state.json.digest, {
      enabled: false,
      time: '07:30',
      lastSentDate: null,
      lastSentByTarget: {},
      lastError: null,
      lastAttemptAt: null,
    })
    assert.equal(state.json.stats.accounts, 0)
    assert.equal(state.json.stats.warningsSent, 0)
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
    assert.equal(response.json.check.ok, true)
    assert.equal(response.json.check.alerts, 0)
    assert.equal(response.json.state.accounts.length, 1)
    const account = firstAccount(response.json)
    firstAccountId = account.id
    assert.equal(account.connection.connected, true)
    assert.equal(account.connection.userName, 'Daan van Dam')
    assert.equal(account.connection.status, 'ok')
    assert.equal(account.label, 'Daan van Dam')
    assert.equal(account.lessons.length, 3)
    assert.equal(account.alerts.length, 0)
    assert.equal(account.stats.warningsSent, 0)
    assert.equal(typeof account.baselineAt, 'number')
    assert.equal(response.json.state.stats.accounts, 1)

    assert.equal(zermelo.tokenRequests.at(-1).grant_type, 'authorization_code')
    assert.equal(zermelo.tokenRequests.at(-1).code, '998877')
    assert.equal(zermelo.appointmentQueries.at(-1).user, 'u123')
    assert.equal(ntfy.messages.length, 0, 'linking must not push anything')
  })

  it('validates push destinations before saving them', async () => {
    const missingTopic = await saveTargets([newTarget({ topic: '' })])
    assert.equal(missingTopic.status, 400)
    assert.match(missingTopic.json.error, /topic/i)

    const badTopic = await saveTargets([newTarget({ topic: 'has spaces' })])
    assert.equal(badTopic.status, 400)

    const nullTopic = await saveTargets([newTarget({ topic: null })])
    assert.equal(nullTopic.status, 400, 'null must not become the literal topic "null"')

    const noKinds = await saveTargets([
      newTarget({
        events: {
          cancelled: false,
          removed: false,
          added: false,
          time: false,
          room: false,
          teacher: false,
          group: false,
          content: false,
        },
      }),
    ])
    assert.equal(noKinds.status, 400)
    assert.match(noKinds.json.error, /at least one/i)

    const duplicate = await saveTargets([newTarget(), newTarget({ label: 'Second phone' })])
    assert.equal(duplicate.status, 400)
    assert.match(duplicate.json.error, /same id/i)

    const saved = await saveTargets([newTarget({ server: 'https://ntfy.sh/', priority: 5, events: { group: false } })])
    assert.equal(saved.status, 200)
    const target = firstTarget(saved.json)
    assert.equal(target.label, 'Phone')
    assert.equal(target.enabled, true)
    assert.equal(target.topic, 'zermelo-alert-test')
    assert.equal(target.server, 'https://ntfy.sh')
    assert.equal(target.priority, 5)
    assert.equal(target.language, 'en')
    assert.equal(target.template, 'detailed')
    assert.equal(target.events.group, false)
    assert.equal(target.events.cancelled, true, 'unspecified kinds keep their default')
    assert.equal(target.events.added, true)
    assert.equal(target.events.content, false)
  })

  it('sends a test warning to the saved destination without changing it', async () => {
    const before = ntfy.messages.length
    const result = await request('/api/test-notification', { method: 'POST', body: {} })

    assert.equal(result.status, 200)
    assert.equal(result.json.ok, true)
    assert.equal(ntfy.messages.length, before + 1)
    assert.equal(ntfy.messages.at(-1).topic, 'zermelo-alert-test')

    const form = await request('/api/test-notification', {
      method: 'POST',
      body: { topic: 'zermelo-alert-form', baseUrl: '' },
    })
    assert.equal(form.status, 200)
    assert.equal(ntfy.messages.at(-1).topic, 'zermelo-alert-form')

    const state = await request('/api/state')
    assert.equal(firstTarget({ state: state.json }).topic, 'zermelo-alert-test', 'testing must not save the form')
  })

  it('sends one push warning with the school’s note when a lesson is cancelled', async () => {
    const before = ntfy.messages.length

    // Zermelo adds a new version of the same appointment with cancelled = true.
    zermelo.appointments = [
      appointment({
        id: 21,
        cancelled: true,
        lastModified: 200,
        changeDescription: 'Uitval: docent afwezig',
      }),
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
    assert.equal(message.priority, 5)
    assert.equal(message.title, 'Lesson cancelled: Nederlands')
    assert.match(message.message, /Nederlands is cancelled\./)
    assert.match(message.message, /Jansen · 204/)
    assert.match(message.message, /School note: Uitval: docent afwezig/)

    const account = firstAccount(result.json)
    const entry = account.alerts[0]
    assert.equal(entry.delivered, true)
    assert.equal(entry.title, 'Lesson cancelled: Nederlands')
    assert.deepEqual(
      entry.events.map((event) => event.kind),
      ['cancelled'],
    )
    assert.equal(entry.deliveries.phone.delivered, true)
    assert.equal(entry.lesson.subject, 'Nederlands')
    assert.equal(account.stats.warningsSent, 1)
    assert.equal(account.lessons.find((lesson) => lesson.key === '1001').cancelled, true)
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
      appointment({
        id: 22,
        appointmentInstance: 1002,
        start: NOW_HOURS(26),
        end: NOW_HOURS(27),
        subjects: ['Wiskunde'],
        teachers: ['De Vries'],
        locations: ['113'],
        lastModified: 210,
      }),
    ]

    const result = await request('/api/check', { method: 'POST' })

    assert.equal(result.json.ok, true)
    assert.equal(result.json.alerts, 1)
    assert.equal(ntfy.messages.length, before + 1)

    const message = ntfy.messages.at(-1)
    assert.equal(message.title, 'Room changed: Wiskunde')
    assert.match(message.message, /Wiskunde has changed\./)
    assert.match(message.message, /Room: 112 → 113/)

    const account = firstAccount(result.json)
    const entry = account.alerts.find((alert) => alert.lesson.key === '1002')
    assert.equal(entry.title, 'Room changed: Wiskunde')
    assert.equal(entry.events[0].kind, 'room')
    assert.equal(entry.events[0].text, '112 → 113')
    assert.equal(account.stats.warningsSent, 2)
  })

  it('does not send or replay a warning whose type is switched off', async () => {
    const saved = await saveTargets([
      newTarget({
        priority: 5,
        events: { ...DEFAULT_EVENTS, room: false },
      }),
    ])
    assert.equal(saved.json.state.notifications.targets[0].events.room, false)
    assert.equal(saved.json.state.notifications.targets[0].events.teacher, true, 'other kinds keep their value')

    const before = ntfy.messages.length
    zermelo.appointments = [
      zermelo.appointments[0],
      appointment({
        id: 23,
        appointmentInstance: 1002,
        start: NOW_HOURS(26),
        end: NOW_HOURS(27),
        subjects: ['Wiskunde'],
        teachers: ['De Vries'],
        locations: ['114'],
        lastModified: 220,
      }),
    ]

    const off = await request('/api/check', { method: 'POST' })
    assert.equal(off.json.alerts, 0)
    assert.equal(ntfy.messages.length, before)
    assert.deepEqual(
      firstAccount(off.json).lessons.find((lesson) => lesson.key === '1002').locations,
      ['114'],
    )

    const reenabled = await saveTargets([
      newTarget({
        priority: 5,
        events: { ...DEFAULT_EVENTS, room: true },
      }),
    ])
    assert.equal(reenabled.json.state.notifications.targets[0].events.room, true)

    const replay = await request('/api/check', { method: 'POST' })
    assert.equal(replay.json.alerts, 0, 'a switched-off change is not announced later')
    assert.equal(ntfy.messages.length, before)
  })

  it('combines a time and teacher change into one push', async () => {
    const before = ntfy.messages.length
    zermelo.appointments = [
      zermelo.appointments[0],
      appointment({
        id: 24,
        appointmentInstance: 1002,
        start: NOW_HOURS(27),
        end: NOW_HOURS(28),
        subjects: ['Wiskunde'],
        teachers: ['Bakker'],
        locations: ['114'],
        lastModified: 230,
      }),
    ]

    const result = await request('/api/check', { method: 'POST' })

    assert.equal(result.json.alerts, 1)
    assert.equal(ntfy.messages.length, before + 1)

    const message = ntfy.messages.at(-1)
    assert.equal(message.title, 'Lesson changed: Wiskunde')
    assert.match(message.message, /Teacher: De Vries → Bakker/)
    assert.match(message.message, /Time: .+ → .+/)

    const account = firstAccount(result.json)
    const entry = account.alerts.find((alert) => alert.lesson.key === '1002')
    assert.deepEqual(
      entry.events.map((event) => event.kind),
      ['time', 'teacher'],
    )
    assert.equal(account.stats.warningsSent, 3)
  })

  it('warns when a lesson disappears from the timetable', async () => {
    const before = ntfy.messages.length
    zermelo.appointments = zermelo.appointments.filter((item) => item.appointmentInstance !== 1002)

    const result = await request('/api/check', { method: 'POST' })

    assert.equal(result.json.alerts, 1)
    assert.equal(result.json.delivered, 1)
    assert.equal(ntfy.messages.length, before + 1)

    const message = ntfy.messages.at(-1)
    assert.equal(message.title, 'Lesson removed: Wiskunde')
    assert.match(message.message, /was removed from the timetable/)
    assert.match(message.message, /Bakker/)
    assert.match(message.message, /114/)

    const account = firstAccount(result.json)
    const entry = account.alerts.find((alert) => alert.title === 'Lesson removed: Wiskunde')
    assert.equal(entry.events[0].kind, 'removed')

    const again = await request('/api/check', { method: 'POST' })
    assert.equal(again.json.alerts, 0)
    assert.equal(ntfy.messages.length, before + 1)
  })

  it('retries a warning when ntfy is unavailable', async () => {
    ntfy.fail = true
    zermelo.appointments = [
      ...zermelo.appointments,
      appointment({
        id: 31,
        appointmentInstance: 1003,
        start: NOW_HOURS(5),
        end: NOW_HOURS(6),
        subjects: ['Frans'],
        teachers: ['Bakker'],
        locations: ['101'],
        cancelled: true,
        lastModified: 150,
      }),
    ]

    const failed = await request('/api/check', { method: 'POST' })
    assert.equal(failed.json.ok, true)
    assert.equal(failed.json.alerts, 1)
    assert.equal(failed.json.delivered, 0)

    const account = firstAccount(failed.json)
    const pending = account.alerts.find((alert) => alert.lesson.key === '1003')
    assert.equal(pending.delivered, false)
    assert.match(pending.error, /HTTP 503/)

    ntfy.fail = false
    const retried = await request('/api/check', { method: 'POST' })

    assert.equal(retried.json.delivered, 1)
    assert.equal(ntfy.messages.at(-1).title, 'Lesson cancelled: Frans')

    const delivered = firstAccount(retried.json).alerts.filter((alert) => alert.lesson.key === '1003')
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
    assert.equal(firstTarget(updated.json).topic, 'zermelo-alert-test', 'other settings stay put')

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
      body: { notifications: { targets: [newTarget({ priority: 5 })] } },
    })
    assert.equal(saved.json.state.watcher.includeStudyHours, false, 'saving destinations keeps the switch')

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

  it('sends to every destination with its own language and template', async () => {
    const saved = await saveTargets([
      newTarget({ id: 'phone', label: 'Phone', template: 'detailed' }),
      newTarget({
        id: 'parents',
        label: 'Parents',
        topic: 'zermelo-alert-parents',
        language: 'nl',
        template: 'compact',
        priority: 3,
      }),
    ])
    assert.equal(saved.status, 200)

    const before = ntfy.messages.length
    zermelo.appointments = [
      zermelo.appointments[0],
      appointment({
        id: 25,
        appointmentInstance: 1002,
        start: NOW_HOURS(27),
        end: NOW_HOURS(28),
        subjects: ['Wiskunde'],
        teachers: ['Bakker'],
        locations: ['115'],
        lastModified: 240,
      }),
    ]

    const result = await request('/api/check', { method: 'POST' })

    assert.equal(result.json.alerts, 1)
    assert.equal(result.json.delivered, 2)
    assert.equal(ntfy.messages.length, before + 2)

    const english = ntfy.messages.slice(before).find((message) => message.topic === 'zermelo-alert-test')
    const dutch = ntfy.messages.slice(before).find((message) => message.topic === 'zermelo-alert-parents')
    assert.equal(english.template, undefined)
    assert.match(english.message, /Room: 114 → 115/)
    assert.equal(dutch.title, 'Lokaal gewijzigd: Wiskunde')
    assert.equal(dutch.priority, 3)
    assert.match(dutch.message, /Wiskunde · .+ · Lokaal 114 → 115/)

    const entry = firstAccount(result.json).alerts.find((alert) => alert.lesson.key === '1002')
    assert.equal(entry.deliveries.phone.delivered, true)
    assert.equal(entry.deliveries.parents.delivered, true)
  })

  it('can route a destination to one account only', async () => {
    const second = await request('/api/accounts', {
      method: 'POST',
      body: { school: 'testschool', code: '998877', label: 'Brother' },
    })
    assert.equal(second.status, 200)
    const secondId = second.json.accountId
    assert.equal(second.json.state.accounts.length, 2)
    assert.equal(second.json.check.alerts, 0, 'the new account starts with a baseline')

    const routed = await saveTargets([
      newTarget({ id: 'phone', label: 'Phone', accounts: [firstAccountId] }),
      newTarget({ id: 'brother', label: 'Brother', topic: 'zermelo-alert-brother', accounts: [secondId] }),
    ])
    assert.equal(routed.status, 200)

    const before = ntfy.messages.length
    zermelo.appointments = [
      zermelo.appointments[0],
      appointment({
        id: 26,
        appointmentInstance: 1002,
        start: NOW_HOURS(27),
        end: NOW_HOURS(28),
        subjects: ['Wiskunde'],
        teachers: ['Bakker'],
        locations: ['116'],
        lastModified: 250,
      }),
    ]

    const result = await request('/api/check', { method: 'POST' })
    assert.equal(result.json.alerts, 2, 'both accounts see the change')
    assert.equal(ntfy.messages.length, before + 2)
    assert.equal(firstTarget(result.json).accounts[0], firstAccountId)

    const targets = ntfy.messages.slice(before).map((message) => message.topic).sort()
    assert.deepEqual(targets, ['zermelo-alert-brother', 'zermelo-alert-test'])

    const renamed = await request(`/api/accounts/${secondId}`, {
      method: 'PATCH',
      body: { label: 'Brother' },
    })
    assert.equal(renamed.status, 200)
    assert.equal(renamed.json.state.accounts.find((account) => account.id === secondId).label, 'Brother')

    const removed = await request(`/api/accounts/${secondId}`, { method: 'DELETE' })
    assert.equal(removed.status, 200)
    assert.equal(removed.json.state.accounts.length, 1)
    assert.equal(
      removed.json.state.notifications.targets.find((target) => target.id === 'brother').accounts,
      'all',
      'a destination routed only to a removed account must not keep a dangling id',
    )
  })

  it('saves and validates the daily summary', async () => {
    const badTime = await request('/api/settings', {
      method: 'PATCH',
      body: { digest: { enabled: true, time: '25:00' } },
    })
    assert.equal(badTime.status, 400)
    assert.match(badTime.json.error, /07:30/)

    const saved = await request('/api/settings', {
      method: 'PATCH',
      body: { digest: { enabled: true, time: '07:45' } },
    })
    assert.equal(saved.status, 200)
    assert.equal(saved.json.state.digest.enabled, true)
    assert.equal(saved.json.state.digest.time, '07:45')

    const fetched = await request('/api/digest')
    assert.equal(fetched.status, 200)
    assert.equal(fetched.json.enabled, true)
    assert.equal(fetched.json.time, '07:45')

    const off = await request('/api/settings', {
      method: 'PATCH',
      body: { digest: { enabled: false } },
    })
    assert.equal(off.json.state.digest.enabled, false)
    assert.equal(off.json.state.digest.time, '07:45', 'the chosen time stays put')
  })

  it('reports and changes the start-at-login setting', async () => {
    const status = await request('/api/startup')
    assert.equal(status.status, 200)
    assert.equal(status.json.supported, true)
    assert.equal(status.json.enabled, false)

    const on = await request('/api/startup', { method: 'POST', body: { enabled: true } })
    assert.equal(on.status, 200)
    assert.equal(on.json.enabled, true)

    const bad = await request('/api/startup', { method: 'POST', body: { enabled: 'yes' } })
    assert.equal(bad.status, 400)

    const off = await request('/api/startup', { method: 'POST', body: { enabled: false } })
    assert.equal(off.json.enabled, false)
  })

  it('never exposes the Zermelo token through the API', async () => {
    const state = await request('/api/state')
    const serialized = JSON.stringify(state.json)

    assert.equal(serialized.includes(TOKEN), false)
    assert.equal(serialized.includes('accessToken'), false)
    assert.equal(serialized.includes('refreshToken'), false)
  })

  it('stops watching after disconnecting', async () => {
    await saveTargets([newTarget()])
    const result = await request('/api/disconnect', { method: 'POST' })

    assert.equal(result.status, 200)
    assert.deepEqual(result.json.state.accounts, [])
    assert.deepEqual(result.json.state.notifications.targets, [
      {
        id: 'phone',
        label: 'Phone',
        enabled: true,
        server: 'https://ntfy.sh',
        topic: 'zermelo-alert-test',
        events: { ...DEFAULT_EVENTS },
        accounts: 'all',
        priority: 4,
        quietHours: { enabled: false, start: '22:00', end: '07:00' },
        language: 'en',
        template: 'detailed',
      },
    ])
    assert.equal(result.json.state.stats.accounts, 0)
    assert.equal(result.json.state.stats.warningsSent, 0)
  })

  it('reports and starts an app update from the dashboard', async () => {
    updates.status = { ...updates.status, updateAvailable: true, canUpdate: true }
    updates.started.length = 0

    const status = await request('/api/update')
    assert.equal(status.status, 200)
    assert.equal(status.json.updateAvailable, true)
    assert.equal(status.json.latestVersion, '2.0.1')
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
    assert.equal(updates.started[0].version, '2.0.1')
    assert.equal(updates.started[0].downloadUrl, updates.status.setupDownloadUrl)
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

  it('refuses an update without a release setup script', async () => {
    updates.status = { ...updates.status, updateAvailable: true, canUpdate: true, setupDownloadUrl: null }
    updates.started.length = 0

    const result = await request('/api/update', {
      method: 'POST',
      body: { confirm: true },
      headers: { origin: base },
    })

    assert.equal(result.status, 400)
    assert.match(result.json.error, /setup script/i)
    assert.equal(updates.started.length, 0)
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
