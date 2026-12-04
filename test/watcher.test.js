import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'

import { DEFAULT_EVENTS, Store } from '../server/store.js'
import { Watcher, isAlertable, isAlertableLesson, planAlerts } from '../server/watcher.js'

const NOW = 1_800_000_000

function lesson(overrides = {}) {
  return {
    key: 'a',
    subject: 'Nederlands',
    start: NOW + 3600,
    end: NOW + 7200,
    type: 'lesson',
    cancelled: true,
    teachers: ['Jansen'],
    locations: ['204'],
    groups: ['2A'],
    ...overrides,
  }
}

/** A record as the watcher wrote it on an earlier poll. */
function known(overrides = {}) {
  const record = {
    cancelled: false,
    removed: false,
    start: NOW + 3600,
    end: NOW + 7200,
    teachers: ['Jansen'],
    locations: ['204'],
    groups: ['2A'],
    lastSeen: NOW - 60,
    pending: [],
    ...overrides,
  }
  record.snapshot = overrides.snapshot ?? {
    key: 'a',
    subject: 'Nederlands',
    start: record.start,
    end: record.end,
    teachers: record.teachers,
    locations: record.locations,
    groups: record.groups,
    type: 'lesson',
    cancelled: record.cancelled,
    changeDescription: null,
    schedulerRemark: null,
  }
  return record
}

/** A raw appointment as the Zermelo API returns it. */
function apiAppointment(overrides = {}) {
  return {
    id: 1,
    appointmentInstance: 'a',
    start: NOW + 3600,
    end: NOW + 7200,
    subjects: ['Nederlands'],
    teachers: ['Jansen'],
    locations: ['204'],
    groups: ['2A'],
    type: 'lesson',
    cancelled: false,
    valid: true,
    lastModified: 100,
    ...overrides,
  }
}

function seedStore(store) {
  Object.assign(store.get(), {
    accounts: [
      {
        id: 'account-1',
        label: 'Test',
        connection: { accessToken: 'token', userCode: 'u1', portalUrl: 'https://school.zportal.nl' },
        appointments: {},
        lessons: [],
        alerts: [],
        stats: { warningsSent: 0 },
        baselineAt: null,
        lastCheckAt: null,
        lastError: null,
      },
    ],
    notifications: {
      targets: [
        {
          id: 'phone',
          label: 'Phone',
          enabled: true,
          server: 'https://ntfy.sh',
          topic: 'test-topic',
          events: { ...DEFAULT_EVENTS },
          accounts: 'all',
          priority: 4,
          quietHours: { enabled: false, start: '22:00', end: '07:00' },
          language: 'en',
          template: 'detailed',
        },
      ],
    },
    watcher: { includeStudyHours: true },
    digest: { enabled: false, time: '07:30', lastSentDate: null, lastError: null, lastAttemptAt: null },
  })
  store.save()
}

function harness({
  appointments,
  liveschedule = [],
  now = () => NOW * 1000,
  notifications = {
    enabled: true,
    topic: 'test-topic',
    baseUrl: 'https://ntfy.sh',
    events: { ...DEFAULT_EVENTS },
  },
}) {
  const connection = {
    accessToken: 'token',
    userCode: 'u1',
    portalUrl: 'https://school.zportal.nl',
    school: 'school',
    host: 'school.zportal.nl',
  }
  const target = {
    id: 'phone',
    label: 'Phone',
    enabled: notifications.enabled === true,
    server: notifications.baseUrl ?? 'https://ntfy.sh',
    topic: notifications.topic ?? '',
    events: { ...DEFAULT_EVENTS, ...(notifications.events ?? {}) },
    accounts: 'all',
    priority: 4,
    quietHours: { enabled: false, start: '22:00', end: '07:00' },
    language: 'en',
    template: 'detailed',
  }
  const account = {
    id: 'account-1',
    label: '',
    connection,
    appointments: {},
    lessons: [],
    alerts: [],
    stats: { warningsSent: 0 },
    baselineAt: null,
    lastCheckAt: null,
    lastError: null,
  }
  const state = {
    version: 2,
    accounts: [account],
    notifications: { targets: [target] },
    watcher: { includeStudyHours: true },
    digest: { enabled: false, time: '07:30', lastSentDate: null, lastError: null, lastAttemptAt: null },
  }

  // The watcher tests were written against the v1 flat state. These aliases keep
  // the assertions readable while the real objects live on the account.
  Object.defineProperties(state, {
    connection: { get: () => account.connection, set: (value) => { account.connection = value } },
    appointments: { get: () => account.appointments, set: (value) => { account.appointments = value } },
    lessons: { get: () => account.lessons, set: (value) => { account.lessons = value } },
    alerts: { get: () => account.alerts, set: (value) => { account.alerts = value } },
    stats: { get: () => account.stats, set: (value) => { account.stats = value } },
    baselineAt: { get: () => account.baselineAt, set: (value) => { account.baselineAt = value } },
    lastCheckAt: { get: () => account.lastCheckAt, set: (value) => { account.lastCheckAt = value } },
    lastError: { get: () => account.lastError, set: (value) => { account.lastError = value } },
  })
  Object.defineProperties(state.notifications, {
    enabled: { get: () => target.enabled, set: (value) => { target.enabled = value === true } },
    topic: { get: () => target.topic, set: (value) => { target.topic = String(value ?? '') } },
    baseUrl: { get: () => target.server, set: (value) => { target.server = String(value ?? '') } },
    events: { get: () => target.events, set: (value) => { target.events = { ...value } } },
  })

  const store = {
    get: () => state,
    save: () => state,
  }

  const sent = []
  const notifier = {
    async sendAlert(payload) {
      if (notifier.fail) throw new Error('ntfy is down')
      sent.push(payload)
      notifier.onSend?.(payload, sent.length)
    },
    fail: false,
    onSend: null,
  }

  const client = {
    async getAppointments() {
      return typeof appointments === 'function' ? appointments() : appointments
    },
    async getLiveschedule() {
      return typeof liveschedule === 'function' ? liveschedule() : liveschedule
    },
    async refresh() {
      throw new Error('No refresh token')
    },
  }

  const watcher = new Watcher({
    store,
    clientFactory: () => client,
    notifier,
    pollMs: 60_000,
    timeZone: 'Europe/Amsterdam',
    now,
    logger: { warn() {} },
  })

  return { state, watcher, sent, notifier, store }
}

/** A clock the tests can move forward to let the fetched window slide. */
function advancingClock(startSeconds = NOW) {
  let clockMs = startSeconds * 1000
  return {
    now: () => clockMs,
    advance(seconds) {
      clockMs += seconds * 1000
    },
  }
}

describe('planAlerts', () => {
  it('records the timetable without warning on the baseline check', () => {
    const { alerts, next } = planAlerts({ lessons: [lesson()], previous: {}, baseline: false, nowSeconds: NOW })

    assert.equal(alerts.length, 0)
    assert.equal(next.a.cancelled, true)
    assert.deepEqual(next.a.pending, [], 'a cancellation present at connect counts as announced')
    assert.deepEqual(next.a.locations, ['204'])
  })

  it('stays quiet about baseline cancellations on the following check', () => {
    const baseline = planAlerts({ lessons: [lesson()], previous: {}, baseline: false, nowSeconds: NOW })
    const followUp = planAlerts({
      lessons: [lesson()],
      previous: baseline.next,
      baseline: true,
      nowSeconds: NOW + 60,
    })

    assert.equal(followUp.alerts.length, 0)
  })

  it('warns when a known lesson becomes cancelled', () => {
    const { alerts, next } = planAlerts({
      lessons: [lesson()],
      previous: { a: known() },
      baseline: true,
      nowSeconds: NOW,
    })

    assert.equal(alerts.length, 1)
    assert.equal(alerts[0].lesson.key, 'a')
    assert.deepEqual(
      alerts[0].events.map((event) => event.kind),
      ['cancelled'],
    )
    assert.equal(next.a.pending.length, 1, 'the event waits until the warning is delivered')
  })

  it('does not warn twice about the same cancellation', () => {
    const { alerts } = planAlerts({
      lessons: [lesson()],
      previous: { a: known({ cancelled: true }) },
      baseline: true,
      nowSeconds: NOW,
    })

    assert.equal(alerts.length, 0)
  })

  it('retries a warning that was never delivered', () => {
    const pending = [{ kind: 'cancelled', since: NOW - 60 }]
    const { alerts } = planAlerts({
      lessons: [lesson()],
      previous: { a: known({ cancelled: true, pending }) },
      baseline: true,
      nowSeconds: NOW,
    })

    assert.equal(alerts.length, 1)
    assert.equal(alerts[0].events[0].since, NOW - 60, 'a retry keeps its original identity')
  })

  it('warns about a lesson that shows up already cancelled after the baseline', () => {
    const { alerts } = planAlerts({
      lessons: [lesson({ key: 'b' })],
      previous: {},
      baseline: true,
      nowSeconds: NOW,
    })

    assert.equal(alerts.length, 1)
  })

  it('records a pre-cancelled lesson beyond the watched window without warning', () => {
    const horizon = NOW + 14 * 24 * 60 * 60
    const { alerts, next } = planAlerts({
      lessons: [lesson({ key: 'pre-cancelled', start: horizon + 24 * 60 * 60, end: horizon + 25 * 60 * 60 })],
      previous: {},
      baseline: true,
      nowSeconds: NOW,
      knownUntil: horizon,
    })

    assert.equal(alerts.length, 0)
    assert.equal(next['pre-cancelled'].snapshot.cancelled, true)
    assert.deepEqual(next['pre-cancelled'].pending, [])
  })

  it('still warns about a lesson that is cancelled inside the watched window', () => {
    const horizon = NOW + 14 * 24 * 60 * 60
    const { alerts } = planAlerts({
      lessons: [lesson({ key: 'new-cancelled', start: NOW + 3600, end: NOW + 7200 })],
      previous: {},
      baseline: true,
      nowSeconds: NOW,
      knownUntil: horizon,
    })

    assert.equal(alerts.length, 1)
    assert.deepEqual(
      alerts[0].events.map((event) => event.kind),
      ['cancelled'],
    )
  })

  it('only calls a lesson new when it was inside the timetable already watched', () => {
    const horizon = NOW + 14 * 24 * 60 * 60
    const cases = [
      { label: 'inside the watched window', start: NOW + 3600, alerts: 1 },
      { label: 'right at the previous horizon', start: horizon, alerts: 1 },
      { label: 'beyond the previous horizon', start: horizon + 24 * 60 * 60, alerts: 0 },
    ]

    for (const { label, start, alerts } of cases) {
      const result = planAlerts({
        lessons: [lesson({ key: 'case', cancelled: false, start, end: start + 3600 })],
        previous: {},
        baseline: true,
        nowSeconds: NOW,
        knownUntil: horizon,
      })

      assert.equal(result.alerts.length, alerts, label)
      assert.equal(result.next.case.snapshot.start, start, `${label} is recorded for later checks`)
    }
  })

  it('keeps quiet on later checks about a lesson recorded at the window edge', () => {
    const horizon = NOW + 14 * 24 * 60 * 60
    const edge = lesson({
      key: 'edge',
      cancelled: false,
      start: horizon + 24 * 60 * 60,
      end: horizon + 25 * 60 * 60,
    })
    const first = planAlerts({
      lessons: [edge],
      previous: {},
      baseline: true,
      nowSeconds: NOW,
      knownUntil: horizon,
    })
    assert.equal(first.alerts.length, 0, 'the normal timetable must not be announced')
    assert.deepEqual(first.next.edge.pending, [])

    const followUp = planAlerts({
      lessons: [edge],
      previous: first.next,
      baseline: true,
      nowSeconds: NOW + 60,
      knownUntil: horizon + 60,
    })
    assert.equal(followUp.alerts.length, 0)
  })

  it('warns about room, teacher, time and group changes', () => {
    const cases = [
      { overrides: { locations: ['112'] }, kind: 'room' },
      { overrides: { teachers: ['De Vries'] }, kind: 'teacher' },
      { overrides: { start: NOW + 5400, end: NOW + 9000 }, kind: 'time' },
      { overrides: { groups: ['2B'] }, kind: 'group' },
    ]

    for (const { overrides, kind } of cases) {
      const { alerts } = planAlerts({
        lessons: [lesson({ cancelled: false, ...overrides })],
        previous: { a: known() },
        baseline: true,
        nowSeconds: NOW,
      })

      assert.equal(alerts.length, 1, kind)
      assert.deepEqual(
        alerts[0].events.map((event) => event.kind),
        [kind],
      )
    }
  })

  it('keeps the old and new value of every change', () => {
    const { alerts } = planAlerts({
      lessons: [lesson({ cancelled: false, start: NOW + 5400, end: NOW + 9000, locations: ['112'] })],
      previous: { a: known() },
      baseline: true,
      nowSeconds: NOW,
    })

    const time = alerts[0].events.find((event) => event.kind === 'time')
    const room = alerts[0].events.find((event) => event.kind === 'room')
    assert.deepEqual(time.from, { start: NOW + 3600, end: NOW + 7200 })
    assert.deepEqual(time.to, { start: NOW + 5400, end: NOW + 9000 })
    assert.deepEqual(room.from, ['204'])
    assert.deepEqual(room.to, ['112'])
  })

  it('merges several changes to one lesson into one warning', () => {
    const { alerts } = planAlerts({
      lessons: [lesson({ cancelled: false, locations: ['112'], teachers: ['De Vries'] })],
      previous: { a: known() },
      baseline: true,
      nowSeconds: NOW,
    })

    assert.equal(alerts.length, 1)
    assert.deepEqual(
      alerts[0].events.map((event) => event.kind),
      ['room', 'teacher'],
    )
  })

  it('forgets changes of a warning type that is switched off', () => {
    const changed = lesson({ cancelled: false, locations: ['112'] })
    const off = planAlerts({
      lessons: [changed],
      previous: { a: known() },
      baseline: true,
      nowSeconds: NOW,
      enabled: { ...DEFAULT_EVENTS, room: false },
    })

    assert.equal(off.alerts.length, 0)
    assert.deepEqual(off.next.a.pending, [])
    assert.deepEqual(off.next.a.locations, ['112'])

    const onAgain = planAlerts({
      lessons: [changed],
      previous: off.next,
      baseline: true,
      nowSeconds: NOW + 60,
      enabled: DEFAULT_EVENTS,
    })

    assert.equal(onAgain.alerts.length, 0, 'a switched-off warning must not be replayed')
  })

  it('drops a change that reverted before it was delivered', () => {
    const pending = [{ kind: 'room', since: NOW - 60, from: ['204'], to: ['999'] }]
    const { alerts, next } = planAlerts({
      lessons: [lesson({ cancelled: false, locations: ['204'] })],
      previous: { a: known({ locations: ['999'], pending }) },
      baseline: true,
      nowSeconds: NOW,
    })

    assert.equal(alerts.length, 0)
    assert.deepEqual(next.a.pending, [])
  })

  it('lets a cancellation supersede a pending change', () => {
    const pending = [{ kind: 'room', since: NOW - 60, from: ['204'], to: ['112'] }]
    const { alerts } = planAlerts({
      lessons: [lesson()],
      previous: { a: known({ locations: ['112'], pending }) },
      baseline: true,
      nowSeconds: NOW,
    })

    assert.equal(alerts.length, 1)
    assert.deepEqual(
      alerts[0].events.map((event) => event.kind),
      ['cancelled'],
    )
  })

  it('drops a pending cancellation when the lesson is restored', () => {
    const pending = [{ kind: 'cancelled', since: NOW - 60 }]
    const { alerts } = planAlerts({
      lessons: [lesson({ cancelled: false })],
      previous: { a: known({ cancelled: true, pending }) },
      baseline: true,
      nowSeconds: NOW,
    })

    assert.equal(alerts.length, 0)
  })

  it('warns again when a restored lesson is cancelled a second time', () => {
    const { alerts } = planAlerts({
      lessons: [lesson()],
      previous: { a: known({ cancelled: false }) },
      baseline: true,
      nowSeconds: NOW,
    })

    assert.equal(alerts.length, 1)
  })

  it('adopts records from an older version without announcing every field', () => {
    const oldRecord = { cancelled: false, start: NOW + 3600, lastSeen: NOW - 60, notified: false }
    const { alerts, next } = planAlerts({
      lessons: [lesson({ cancelled: false, locations: ['999'], teachers: ['Bakker'] })],
      previous: { a: oldRecord },
      baseline: true,
      nowSeconds: NOW,
    })

    assert.equal(alerts.length, 0)
    assert.deepEqual(next.a.locations, ['999'])
    assert.deepEqual(next.a.teachers, ['Bakker'])
  })

  it('ignores changes to lessons that already started', () => {
    const { alerts } = planAlerts({
      lessons: [lesson({ cancelled: false, start: NOW - 3600, locations: ['112'] })],
      previous: { a: known({ start: NOW - 3600 }) },
      baseline: true,
      nowSeconds: NOW,
    })

    assert.equal(alerts.length, 0)
  })

  it('ignores cancellations of lessons that already started', () => {
    const { alerts } = planAlerts({
      lessons: [lesson({ start: NOW - 3600 })],
      previous: {},
      baseline: true,
      nowSeconds: NOW,
    })

    assert.equal(alerts.length, 0)
  })

  it('ignores appointment types that are not lessons', () => {
    for (const type of ['interlude', 'activity', 'meeting', 'talk']) {
      const { alerts } = planAlerts({
        lessons: [lesson({ type })],
        previous: {},
        baseline: true,
        nowSeconds: NOW,
      })
      assert.equal(alerts.length, 0, `type ${type}`)
    }
  })

  it('warns about self-study and choice hours unless they are switched off', () => {
    for (const type of ['activity', 'interlude']) {
      const study = lesson({ type, subject: 'Zelfstudie' })
      assert.equal(
        planAlerts({ lessons: [study], previous: {}, baseline: true, nowSeconds: NOW }).alerts.length,
        1,
        `type ${type} on`,
      )

      const off = planAlerts({
        lessons: [study],
        previous: {},
        baseline: true,
        nowSeconds: NOW,
        includeStudyHours: false,
      })
      assert.equal(off.alerts.length, 0, `type ${type} off`)
      assert.deepEqual(off.next.a.pending, [])
    }

    const elective = lesson({ key: 'b', type: 'choice', subject: 'Workshop' })
    assert.equal(planAlerts({ lessons: [elective], previous: {}, baseline: true, nowSeconds: NOW }).alerts.length, 1)

    const trip = lesson({ key: 'c', type: 'activity', subject: 'Schoolreis' })
    assert.equal(planAlerts({ lessons: [trip], previous: {}, baseline: true, nowSeconds: NOW }).alerts.length, 0)
  })

  it('does not announce switched-off study hours that disappear', () => {
    const elective = lesson({ key: 'a', subject: 'Kunst', optional: true, cancelled: false })
    const first = planAlerts({
      lessons: [elective],
      previous: {},
      baseline: true,
      nowSeconds: NOW,
      enabled: { ...DEFAULT_EVENTS, added: false },
    })
    assert.equal(first.alerts.length, 0)
    assert.equal(first.next.a.snapshot.optional, true, 'the record remembers it is an elective hour')

    const removedElective = planAlerts({
      lessons: [],
      previous: first.next,
      baseline: true,
      nowSeconds: NOW + 60,
      includeStudyHours: false,
    })
    assert.equal(removedElective.alerts.length, 0)

    const study = lesson({ key: 's', type: 'activity', subject: 'Zelfstudie', cancelled: false })
    const studyFirst = planAlerts({
      lessons: [study],
      previous: {},
      baseline: true,
      nowSeconds: NOW,
      enabled: { ...DEFAULT_EVENTS, added: false },
    })
    const removedStudy = planAlerts({
      lessons: [],
      previous: studyFirst.next,
      baseline: true,
      nowSeconds: NOW + 60,
      includeStudyHours: false,
    })
    assert.equal(removedStudy.alerts.length, 0)
  })

  it('warns about cancelled exams', () => {
    const { alerts } = planAlerts({
      lessons: [lesson({ key: 'exam', type: 'exam' })],
      previous: {},
      baseline: true,
      nowSeconds: NOW,
    })

    assert.equal(alerts.length, 1)
  })

  it('warns when a known lesson disappears, with its last known details', () => {
    const { alerts, next } = planAlerts({
      lessons: [],
      previous: { a: known() },
      baseline: true,
      nowSeconds: NOW,
    })

    assert.equal(alerts.length, 1)
    assert.equal(alerts[0].lesson.subject, 'Nederlands')
    assert.equal(alerts[0].lesson.start, NOW + 3600)
    assert.deepEqual(alerts[0].lesson.teachers, ['Jansen'])
    assert.deepEqual(
      alerts[0].events.map((event) => event.kind),
      ['removed'],
    )
    assert.equal(next.a.removed, true)
    assert.equal(next.a.pending.length, 1)
  })

  it('warns immediately when only a few lessons disappear', () => {
    const previous = Object.fromEntries(['a', 'b', 'c', 'd'].map((key) => [key, known()]))
    const { alerts } = planAlerts({ lessons: [], previous, baseline: true, nowSeconds: NOW })

    assert.equal(alerts.length, 4)
  })

  it('confirms a mass disappearance on the next check', () => {
    const previous = Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((key) => [key, known()]))
    const first = planAlerts({ lessons: [], previous, baseline: true, nowSeconds: NOW })

    assert.equal(first.alerts.length, 0, 'the first missing check must not flood the phone')
    assert.equal(first.next.a.removed, false)
    assert.equal(first.next.a.missingAt, NOW)

    const second = planAlerts({ lessons: [], previous: first.next, baseline: true, nowSeconds: NOW + 60 })

    assert.equal(second.alerts.length, 5)
    assert.equal(second.next.a.removed, true)
    assert.equal(second.next.a.pending.length, 1)
    assert.equal(second.next.a.pending[0].since, NOW, 'the removal keeps the time it went missing')
  })

  it('does not warn when a mass disappearance turns out to be temporary', () => {
    const previous = Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((key) => [key, known()]))
    const held = planAlerts({ lessons: [], previous, baseline: true, nowSeconds: NOW }).next
    const lessons = ['a', 'b', 'c', 'd', 'e'].map((key) => lesson({ key, cancelled: false }))
    const { alerts, next } = planAlerts({ lessons, previous: held, baseline: true, nowSeconds: NOW + 60 })

    assert.equal(alerts.length, 0)
    assert.equal(next.a.removed, false)
    assert.equal(next.a.missingAt, null)
  })

  it('does not warn twice about the same removal', () => {
    const first = planAlerts({ lessons: [], previous: { a: known() }, baseline: true, nowSeconds: NOW })
    const delivered = { ...first.next.a, pending: [], batchId: null }
    const second = planAlerts({ lessons: [], previous: { a: delivered }, baseline: true, nowSeconds: NOW + 60 })

    assert.equal(second.alerts.length, 0)
  })

  it('retries a removal that was never delivered', () => {
    const pending = [{ kind: 'removed', since: NOW - 60 }]
    const { alerts } = planAlerts({
      lessons: [],
      previous: { a: known({ removed: true, pending }) },
      baseline: true,
      nowSeconds: NOW,
    })

    assert.equal(alerts.length, 1)
    assert.equal(alerts[0].events[0].since, NOW - 60)
  })

  it('forgets a removal when its warning type is switched off', () => {
    const off = planAlerts({
      lessons: [],
      previous: { a: known() },
      baseline: true,
      nowSeconds: NOW,
      enabled: { ...DEFAULT_EVENTS, removed: false },
    })

    assert.equal(off.alerts.length, 0)
    assert.equal(off.next.a.removed, true)
    assert.deepEqual(off.next.a.pending, [])

    const onAgain = planAlerts({
      lessons: [],
      previous: off.next,
      baseline: true,
      nowSeconds: NOW + 60,
      enabled: DEFAULT_EVENTS,
    })

    assert.equal(onAgain.alerts.length, 0, 'a switched-off removal must not be replayed')
  })

  it('does not warn when a cancelled lesson disappears', () => {
    const { alerts } = planAlerts({
      lessons: [],
      previous: { a: known({ cancelled: true }) },
      baseline: true,
      nowSeconds: NOW,
    })

    assert.equal(alerts.length, 0)
  })

  it('does not warn when a past lesson or another appointment type disappears', () => {
    const base = known().snapshot
    const past = known({ snapshot: { ...base, start: NOW - 3600 } })
    const other = known({ snapshot: { ...base, type: 'break' } })

    assert.equal(planAlerts({ lessons: [], previous: { a: past }, baseline: true, nowSeconds: NOW }).alerts.length, 0)
    assert.equal(
      planAlerts({ lessons: [], previous: { b: other }, baseline: true, nowSeconds: NOW }).alerts.length,
      0,
    )
  })

  it('drops a pending removal when the lesson comes back', () => {
    const pending = [{ kind: 'removed', since: NOW - 60 }]
    const { alerts, next } = planAlerts({
      lessons: [lesson({ cancelled: false })],
      previous: { a: known({ removed: true, pending }) },
      baseline: true,
      nowSeconds: NOW,
    })

    assert.equal(alerts.length, 0)
    assert.equal(next.a.removed, false)
    assert.deepEqual(next.a.pending, [])
  })

  it('adopts a vanished old record without inventing a removal', () => {
    const old = { cancelled: false, start: NOW + 3600, lastSeen: NOW - 60 }
    const { alerts, next } = planAlerts({ lessons: [], previous: { a: old }, baseline: true, nowSeconds: NOW })

    assert.equal(alerts.length, 0)
    assert.equal(next.a.removed, true)
  })

  it('remembers vanished lessons for a while, then forgets them', () => {
    const previous = { a: known({ lastSeen: NOW - 60 }) }
    const soon = planAlerts({ lessons: [], previous, baseline: true, nowSeconds: NOW })
    assert.ok(soon.next.a, 'a moved lesson should stay remembered for a moment')

    const later = planAlerts({ lessons: [], previous, baseline: true, nowSeconds: NOW + 4 * 86_400 })
    assert.equal(later.next.a, undefined)
  })
})

describe('isAlertable', () => {
  it('needs a cancellation inside the alert window', () => {
    assert.equal(isAlertable(lesson(), NOW), true)
    assert.equal(isAlertable(lesson({ cancelled: false }), NOW), false)
    assert.equal(isAlertable(lesson({ start: NOW - 16 * 60 }), NOW), false)
    assert.equal(isAlertable(lesson({ start: NOW - 5 * 60 }), NOW), true)
  })

  it('treats lessons and exams as alertable, whatever their cancellation state', () => {
    assert.equal(isAlertableLesson(lesson({ cancelled: false }), NOW), true)
    assert.equal(isAlertableLesson(lesson({ type: 'exam', cancelled: false }), NOW), true)
    assert.equal(isAlertableLesson(lesson({ type: 'break', cancelled: false }), NOW), false)
    assert.equal(isAlertableLesson(lesson({ start: NOW - 16 * 60 }), NOW), false)
  })

  it('includes self-study and choice hours, and can switch them off', () => {
    const study = lesson({ type: 'activity', subject: 'Zelfstudie' })
    const elective = lesson({ type: 'lesson', subject: 'Kunst', optional: true })

    assert.equal(isAlertableLesson(study, NOW), true)
    assert.equal(isAlertableLesson(study, NOW, false), false)
    assert.equal(isAlertableLesson(elective, NOW), true)
    assert.equal(isAlertableLesson(elective, NOW, false), false)
    assert.equal(isAlertableLesson(lesson({ type: 'choice', subject: 'Workshop' }), NOW), true)
    assert.equal(isAlertableLesson(lesson({ type: 'activity', subject: 'Schoolreis' }), NOW), false)
    assert.equal(isAlertableLesson(lesson({ subject: 'Studievaardigheden' }), NOW, false), true)
  })
})

describe('Store', () => {
  it('keeps the self-study switch and defaults it to on', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zermelo-alert-store-'))
    try {
      const file = join(dir, 'state.json')
      const logger = { warn() {} }
      const store = new Store(file, { logger })
      store.update((state) => {
        state.watcher = { ...state.watcher, includeStudyHours: false }
      })

      assert.equal(new Store(file, { logger }).get().watcher.includeStudyHours, false)
      assert.equal(new Store(join(dir, 'fresh.json'), { logger }).get().watcher.includeStudyHours, true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('Watcher', () => {
  it('baselines on the first check, then sends exactly one warning', async () => {
    const appointments = [apiAppointment()]
    const { watcher, state, sent } = harness({ appointments })

    const first = await watcher.check('test')
    assert.equal(first.ok, true)
    assert.equal(first.alerts, 0)
    assert.equal(sent.length, 0)
    assert.equal(typeof state.baselineAt, 'number')
    assert.equal(state.lessons.length, 1)

    appointments[0] = apiAppointment({
      id: 2,
      cancelled: true,
      lastModified: 200,
      changeDescription: 'Uitval: docent afwezig',
    })
    const second = await watcher.check('test')
    assert.equal(second.ok, true)
    assert.equal(second.alerts, 1)
    assert.equal(second.delivered, 1)
    assert.equal(sent.length, 1)
    assert.equal(sent[0].title, 'Lesson cancelled: Nederlands')
    assert.match(sent[0].message, /is cancelled/)
    assert.match(sent[0].message, /204/)
    assert.match(sent[0].message, /School note: Uitval: docent afwezig/)
    assert.equal(sent[0].events[0].kind, 'cancelled')

    assert.equal(state.stats.warningsSent, 1)
    assert.equal(state.appointments.a.pending.length, 0)

    const third = await watcher.check('test')
    assert.equal(third.alerts, 0)
    assert.equal(sent.length, 1)
    assert.equal(state.alerts.length, 1)
    assert.equal(state.alerts[0].delivered, true)
    assert.equal(state.alerts[0].title, 'Lesson cancelled: Nederlands')
    assert.equal(state.stats.warningsSent, 1, 'a duplicate check must not count as a warning')
  })

  it('sends one alert listing every change to the lesson', async () => {
    const appointments = [apiAppointment()]
    const { watcher, state, sent } = harness({ appointments })
    await watcher.check('test')

    appointments[0] = apiAppointment({
      id: 2,
      locations: ['112'],
      teachers: ['De Vries'],
      lastModified: 200,
      changeDescription: 'Lokaal en docent gewijzigd',
    })
    const result = await watcher.check('test')

    assert.equal(result.alerts, 1)
    assert.equal(result.delivered, 1)
    assert.equal(sent.length, 1)
    assert.equal(sent[0].title, 'Lesson changed: Nederlands')
    assert.match(sent[0].message, /Room: 204 → 112/)
    assert.match(sent[0].message, /Teacher: Jansen → De Vries/)
    assert.match(sent[0].message, /School note: Lokaal en docent gewijzigd/)
    assert.equal(sent[0].events.filter((event) => event.text).length, 2)
    assert.equal(state.alerts[0].title, 'Lesson changed: Nederlands')
    assert.equal(state.stats.warningsSent, 1)
  })

  it('sends one alert when a lesson disappears', async () => {
    const appointments = [apiAppointment()]
    const { watcher, state, sent } = harness({ appointments })
    await watcher.check('test')

    appointments.length = 0
    const removed = await watcher.check('test')

    assert.equal(removed.alerts, 1)
    assert.equal(removed.delivered, 1)
    assert.equal(sent.length, 1)
    assert.equal(sent[0].title, 'Lesson removed: Nederlands')
    assert.match(sent[0].message, /was removed from the timetable/)
    assert.match(sent[0].message, /204/)
    assert.equal(state.alerts[0].title, 'Lesson removed: Nederlands')
    assert.deepEqual(
      state.alerts[0].events.map((event) => event.kind),
      ['removed'],
    )
    assert.equal(state.appointments.a.removed, true)
    assert.equal(state.appointments.a.pending.length, 0)

    const next = await watcher.check('test')
    assert.equal(next.alerts, 0)
    assert.equal(sent.length, 1)
    assert.equal(state.alerts.length, 1)
  })

  it('retries a removal when sending fails', async () => {
    const appointments = [apiAppointment()]
    const { watcher, state, sent, notifier } = harness({ appointments })
    await watcher.check('test')

    notifier.fail = true
    appointments.length = 0
    const failed = await watcher.check('test')

    assert.equal(failed.delivered, 0)
    assert.equal(state.alerts.length, 1)
    assert.equal(state.appointments.a.pending.length, 1)

    notifier.fail = false
    const retried = await watcher.check('test')

    assert.equal(retried.delivered, 1)
    assert.equal(state.alerts.length, 1)
    assert.equal(state.alerts[0].attempts, 2)
    assert.equal(sent.length, 1)
    assert.equal(state.appointments.a.pending.length, 0)
  })

  it('keeps the failed removal row when the lesson comes back with a change', async () => {
    const appointments = [apiAppointment()]
    const { watcher, state, sent, notifier } = harness({ appointments })
    await watcher.check('test')

    notifier.fail = true
    appointments.length = 0
    await watcher.check('test')

    assert.equal(state.alerts.length, 1)
    assert.equal(state.alerts[0].title, 'Lesson removed: Nederlands')
    assert.equal(state.alerts[0].delivered, false)

    notifier.fail = false
    appointments.push(apiAppointment({ id: 2, locations: ['112'], lastModified: 300 }))
    const returned = await watcher.check('test')

    assert.equal(returned.delivered, 1)
    assert.equal(sent.length, 1)
    assert.equal(state.alerts.length, 2, 'the failed removal row must survive')
    assert.deepEqual(
      state.alerts.map((alert) => alert.title).sort(),
      ['Lesson removed: Nederlands', 'Room changed: Nederlands'],
    )
  })

  it('retries a pending removal after a restart', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'zermelo-alert-'))
    const file = join(directory, 'state.json')

    try {
      const appointments = [apiAppointment()]
      const makeWatcher = (store, notifier) =>
        new Watcher({
          store,
          clientFactory: () => ({ getAppointments: async () => appointments }),
          notifier,
          pollMs: 60_000,
          timeZone: 'Europe/Amsterdam',
          now: () => NOW * 1000,
          logger: { warn() {} },
        })

      const store = new Store(file, { logger: { warn() {} } })
      seedStore(store)
      store.save()

      const first = makeWatcher(store, {
        async sendAlert() {
          throw new Error('offline')
        },
      })
      await first.check('test')
      appointments.length = 0
      await first.check('test')
      assert.equal(store.get().accounts[0].appointments.a.pending.length, 1)

      const reloaded = new Store(file, { logger: { warn() {} } })
      assert.equal(reloaded.get().accounts[0].appointments.a.pending.length, 1, 'the removal must survive a restart')

      const sent = []
      const restarted = makeWatcher(reloaded, {
        async sendAlert(payload) {
          sent.push(payload)
        },
      })
      const result = await restarted.check('test')

      assert.equal(result.delivered, 1)
      assert.equal(sent.length, 1)
      assert.equal(sent[0].title, 'Lesson removed: Nederlands')
      assert.equal(reloaded.get().accounts[0].appointments.a.pending.length, 0)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('does not send a change whose warning type is switched off', async () => {
    const appointments = [apiAppointment()]
    const { watcher, sent } = harness({
      appointments,
      notifications: {
        enabled: true,
        topic: 'test-topic',
        baseUrl: 'https://ntfy.sh',
        events: { ...DEFAULT_EVENTS, room: false },
      },
    })
    await watcher.check('test')

    appointments[0] = apiAppointment({ id: 2, locations: ['112'], lastModified: 200 })
    const result = await watcher.check('test')

    assert.equal(result.alerts, 0)
    assert.equal(sent.length, 0)
  })

  it('drops a check that became obsolete while it was fetching', async () => {
    let release
    const gate = new Promise((resolve) => {
      release = resolve
    })
    const { state, sent, store } = harness({ appointments: [] })
    state.baselineAt = NOW * 1000 - 60_000

    const slow = new Watcher({
      store,
      clientFactory: () => ({
        async getAppointments() {
          await gate
          return [apiAppointment({ cancelled: true })]
        },
      }),
      notifier: {
        async sendAlert(payload) {
          sent.push(payload)
        },
      },
      pollMs: 60_000,
      timeZone: 'Europe/Amsterdam',
      now: () => NOW * 1000,
      logger: { warn() {} },
    })

    const run = slow.check('test')
    slow.invalidate()
    release()
    const result = await run

    assert.equal(result.stale, true)
    assert.equal(sent.length, 0, 'a stale check must not send anything')
    assert.deepEqual(state.lessons, [], 'a stale check must not write the old account’s timetable')
  })

  it('keeps the warning pending and retries when sending fails', async () => {
    const appointments = [apiAppointment()]
    const { watcher, state, sent, notifier } = harness({ appointments })
    await watcher.check('test')

    notifier.fail = true
    appointments[0] = apiAppointment({ id: 2, cancelled: true, lastModified: 200 })
    const failed = await watcher.check('test')

    assert.equal(failed.ok, true)
    assert.equal(failed.delivered, 0)
    assert.equal(sent.length, 0)
    assert.equal(state.alerts.length, 1)
    assert.equal(state.alerts[0].delivered, false)
    assert.match(state.alerts[0].error, /ntfy is down/)
    assert.equal(state.appointments.a.pending.length, 1)

    notifier.fail = false
    const retried = await watcher.check('test')

    assert.equal(retried.delivered, 1)
    assert.equal(sent.length, 1)
    assert.equal(state.alerts.length, 1)
    assert.equal(state.alerts[0].delivered, true)
    assert.equal(state.alerts[0].attempts, 2)
    assert.equal(state.appointments.a.pending.length, 0)
  })

  it('keeps one history row when more changes join a failed alert', async () => {
    const appointments = [apiAppointment()]
    const { watcher, state, sent, notifier } = harness({ appointments })
    await watcher.check('test')

    notifier.fail = true
    appointments[0] = apiAppointment({ id: 2, locations: ['112'], lastModified: 200 })
    await watcher.check('test')

    assert.equal(state.alerts.length, 1)
    assert.equal(state.alerts[0].delivered, false)
    assert.equal(state.alerts[0].events[0].kind, 'room')

    notifier.fail = false
    appointments[0] = apiAppointment({ id: 3, locations: ['112'], teachers: ['De Vries'], lastModified: 300 })
    const retried = await watcher.check('test')

    assert.equal(retried.delivered, 1)
    assert.equal(sent.length, 1)
    assert.equal(state.alerts.length, 1, 'the retry must update the failed row')
    assert.equal(state.alerts[0].delivered, true)
    assert.equal(state.alerts[0].attempts, 2)
    assert.match(sent[0].message, /Room: 204 → 112/)
    assert.match(sent[0].message, /Teacher: Jansen → De Vries/)
  })

  it('re-checks the warning switches before every push in one check', async () => {
    const appointments = [
      apiAppointment({ id: 1, appointmentInstance: 'a' }),
      apiAppointment({
        id: 2,
        appointmentInstance: 'b',
        subjects: ['Wiskunde'],
        start: NOW + 5400,
        end: NOW + 7200,
      }),
    ]
    const { watcher, state, sent, notifier } = harness({ appointments })
    await watcher.check('test')

    appointments[0] = apiAppointment({ id: 3, appointmentInstance: 'a', locations: ['112'], lastModified: 200 })
    appointments[1] = apiAppointment({
      id: 4,
      appointmentInstance: 'b',
      subjects: ['Wiskunde'],
      start: NOW + 5400,
      end: NOW + 7200,
      locations: ['113'],
      lastModified: 200,
    })

    // Turning room warnings off while the first push is on the wire must stop the second one.
    notifier.onSend = () => {
      state.notifications.events.room = false
    }

    const result = await watcher.check('test')

    assert.equal(result.alerts, 2)
    assert.equal(result.delivered, 1)
    assert.equal(sent.length, 1)
    assert.equal(state.appointments.b.pending.length, 0)
    assert.equal(state.appointments.b.batchId, null)
  })

  it('keeps two history rows for two batches detected in the same second', async () => {
    const appointments = [apiAppointment()]
    const { watcher, state, sent } = harness({ appointments })
    await watcher.check('test')

    appointments[0] = apiAppointment({ id: 2, locations: ['112'], lastModified: 200 })
    await watcher.check('test')

    appointments[0] = apiAppointment({ id: 3, locations: ['113'], lastModified: 300 })
    await watcher.check('test')

    assert.equal(sent.length, 2)
    assert.equal(state.alerts.length, 2, 'each delivered batch keeps its own history row')
    assert.deepEqual(
      state.alerts.map((alert) => alert.lesson.locations[0]).sort(),
      ['112', '113'],
    )
    assert.equal(state.stats.warningsSent, 2)
  })

  it('refreshes the lesson time in history when a failed time change moves again', async () => {
    const appointments = [apiAppointment()]
    const { watcher, state, sent, notifier } = harness({ appointments })
    await watcher.check('test')

    notifier.fail = true
    appointments[0] = apiAppointment({ id: 2, start: NOW + 7200, end: NOW + 9000, lastModified: 200 })
    await watcher.check('test')

    assert.equal(state.alerts.length, 1)
    assert.equal(state.alerts[0].delivered, false)
    assert.equal(state.alerts[0].lesson.start, NOW + 7200)

    notifier.fail = false
    appointments[0] = apiAppointment({ id: 3, start: NOW + 10_800, end: NOW + 12_600, lastModified: 300 })
    const retried = await watcher.check('test')

    assert.equal(retried.delivered, 1)
    assert.equal(sent.length, 1)
    assert.equal(state.alerts.length, 1, 'the retry must update the same row')
    assert.equal(state.alerts[0].delivered, true)
    assert.equal(state.alerts[0].attempts, 2)
    assert.equal(state.alerts[0].lesson.start, NOW + 10_800, 'the row must show the latest time')
    assert.match(sent[0].message, /Time: .+ → .+/)
  })

  it('records the cancellation but does not send when warnings are off', async () => {
    const appointments = [apiAppointment()]
    const { watcher, state, sent } = harness({
      appointments,
      notifications: { enabled: false, topic: '', baseUrl: 'https://ntfy.sh' },
    })
    await watcher.check('test')

    appointments[0] = apiAppointment({ id: 2, cancelled: true, lastModified: 200 })
    const result = await watcher.check('test')

    assert.equal(result.alerts, 1)
    assert.equal(result.delivered, 0)
    assert.equal(sent.length, 0)
    assert.equal(state.alerts[0].delivered, false)
    assert.match(state.alerts[0].error, /warnings were off/i)
    assert.equal(state.appointments.a.pending.length, 0)
  })

  it('does not send the warning again after a restart', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'zermelo-alert-'))
    const file = join(directory, 'state.json')

    try {
      const appointments = [apiAppointment()]
      const makeWatcher = (store, sink) =>
        new Watcher({
          store,
          clientFactory: () => ({ getAppointments: async () => appointments }),
          notifier: {
            async sendAlert(payload) {
              sink.push(payload)
            },
          },
          pollMs: 60_000,
          timeZone: 'Europe/Amsterdam',
          now: () => NOW * 1000,
          logger: { warn() {} },
        })

      const firstStore = new Store(file, { logger: { warn() {} } })
      seedStore(firstStore)
      firstStore.save()

      const sent = []
      const firstWatcher = makeWatcher(firstStore, sent)
      await firstWatcher.check('test')
      appointments[0] = apiAppointment({ id: 2, cancelled: true, lastModified: 200 })
      await firstWatcher.check('test')
      assert.equal(sent.length, 1)

      const reloaded = new Store(file, { logger: { warn() {} } })
      assert.equal(reloaded.get().accounts[0].appointments.a.pending.length, 0, 'the delivered warning must be on disk')
      assert.equal(reloaded.get().accounts[0].alerts.length, 1)

      const resent = []
      const restarted = makeWatcher(reloaded, resent)
      const afterRestart = await restarted.check('test')

      assert.equal(afterRestart.ok, true)
      assert.equal(resent.length, 0, 'a restart must not repeat a warning')
      assert.equal(reloaded.get().accounts[0].alerts.length, 1)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('retries a pending warning after a restart', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'zermelo-alert-'))
    const file = join(directory, 'state.json')

    try {
      const appointments = [apiAppointment()]
      const makeWatcher = (store, notifier) =>
        new Watcher({
          store,
          clientFactory: () => ({ getAppointments: async () => appointments }),
          notifier,
          pollMs: 60_000,
          timeZone: 'Europe/Amsterdam',
          now: () => NOW * 1000,
          logger: { warn() {} },
        })

      const store = new Store(file, { logger: { warn() {} } })
      seedStore(store)
      store.save()

      const first = makeWatcher(store, {
        async sendAlert() {
          throw new Error('offline')
        },
      })
      await first.check('test')
      appointments[0] = apiAppointment({ id: 2, cancelled: true, lastModified: 200 })
      await first.check('test')
      assert.equal(store.get().accounts[0].appointments.a.pending.length, 1)

      const reloaded = new Store(file, { logger: { warn() {} } })
      assert.equal(
        reloaded.get().accounts[0].appointments.a.pending.length,
        1,
        'the undelivered warning must survive a restart',
      )

      const sent = []
      const restarted = makeWatcher(reloaded, {
        async sendAlert(payload) {
          sent.push(payload)
        },
      })
      const result = await restarted.check('test')

      assert.equal(result.delivered, 1)
      assert.equal(sent.length, 1)
      assert.equal(sent[0].title, 'Lesson cancelled: Nederlands')
      assert.equal(reloaded.get().accounts[0].appointments.a.pending.length, 0)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('announces a lesson that is added after the baseline', async () => {
    const appointments = [apiAppointment()]
    const { watcher, state, sent } = harness({ appointments })
    await watcher.check('test')

    appointments.push(
      apiAppointment({
        id: 2,
        appointmentInstance: 'b',
        start: NOW + 5400,
        end: NOW + 7200,
        subjects: ['Frans'],
        teachers: ['Bakker'],
        locations: ['101'],
      }),
    )
    const result = await watcher.check('test')

    assert.equal(result.alerts, 1)
    assert.equal(result.delivered, 1)
    assert.equal(sent.length, 1)
    assert.equal(sent[0].title, 'New lesson: Frans')
    assert.match(sent[0].message, /Frans was added to the timetable/)
    assert.deepEqual(
      state.alerts[0].events.map((event) => event.kind),
      ['added'],
    )
  })

  it('quietly records the normal timetable that scrolls in, then warns about changes', async () => {
    const day = 24 * 60 * 60
    const clock = advancingClock()
    const appointments = [apiAppointment({ id: 1, appointmentInstance: 'today' })]
    const { watcher, state, sent } = harness({ appointments, now: clock.now })
    const first = await watcher.check('test')

    assert.equal(first.alerts, 0)
    assert.equal(sent.length, 0)

    // A day later the fetched window reaches one day further ahead. The first
    // lesson of that new day is ordinary timetable, not a substitution.
    clock.advance(day)
    appointments.push(
      apiAppointment({
        id: 2,
        appointmentInstance: 'edge',
        start: NOW + 15 * day - 60,
        end: NOW + 15 * day,
        subjects: ['Frans'],
        teachers: ['Bakker'],
        locations: ['101'],
      }),
    )
    const result = await watcher.check('test')

    assert.equal(result.ok, true)
    assert.equal(result.alerts, 0)
    assert.equal(sent.length, 0)
    assert.deepEqual(state.appointments.edge.pending, [])
    assert.equal(state.appointments.edge.snapshot.subject, 'Frans', 'the lesson is recorded for later checks')

    // A change to that quietly recorded lesson is a real change and still warns.
    appointments[1] = apiAppointment({
      id: 3,
      appointmentInstance: 'edge',
      start: NOW + 15 * day - 60,
      end: NOW + 15 * day,
      subjects: ['Frans'],
      teachers: ['Bakker'],
      locations: ['102'],
      lastModified: 400,
    })
    const changed = await watcher.check('test')

    assert.equal(changed.alerts, 1)
    assert.equal(sent.length, 1)
    assert.equal(sent[0].title, 'Room changed: Frans')
    assert.match(sent[0].message, /Room: 101 → 102/)
  })

  it('quietly records a pre-cancelled lesson that scrolls into the window', async () => {
    const day = 24 * 60 * 60
    const clock = advancingClock()
    const appointments = [apiAppointment({ id: 1, appointmentInstance: 'today' })]
    const { watcher, state, sent } = harness({ appointments, now: clock.now })
    await watcher.check('test')

    clock.advance(day)
    appointments.push(
      apiAppointment({
        id: 2,
        appointmentInstance: 'cancelled-edge',
        start: NOW + 15 * day - 60,
        end: NOW + 15 * day,
        cancelled: true,
      }),
    )
    const result = await watcher.check('test')

    assert.equal(result.ok, true)
    assert.equal(result.alerts, 0, 'the standard timetable must not be announced')
    assert.equal(sent.length, 0)
    assert.equal(state.appointments['cancelled-edge'].snapshot.cancelled, true, 'the lesson is recorded for later checks')
    assert.deepEqual(state.appointments['cancelled-edge'].pending, [])
  })

  it('announces a genuinely new lesson inside the window after the window moved', async () => {
    const day = 24 * 60 * 60
    const clock = advancingClock()
    const appointments = [apiAppointment({ id: 1, appointmentInstance: 'today' })]
    const { watcher, state, sent } = harness({ appointments, now: clock.now })
    await watcher.check('test')

    clock.advance(day)
    appointments.push(
      apiAppointment({
        id: 2,
        appointmentInstance: 'substitution',
        start: NOW + 3 * day,
        end: NOW + 3 * day + 3600,
        subjects: ['Frans'],
        teachers: ['Bakker'],
        locations: ['101'],
      }),
    )
    const result = await watcher.check('test')

    assert.equal(result.alerts, 1, 'a substitution inside the watched timetable still warns')
    assert.equal(sent.length, 1)
    assert.equal(sent[0].title, 'New lesson: Frans')
    assert.deepEqual(
      state.alerts[0].events.map((event) => event.kind),
      ['added'],
    )
  })

  it('records the timetable quietly after a pause longer than the fetched window', async () => {
    const day = 24 * 60 * 60
    const clock = advancingClock()
    const appointments = []
    const { watcher, state, sent } = harness({ appointments, now: clock.now })
    await watcher.check('test')

    // Three weeks off: everything in view is beyond the window watched before
    // the pause, so it becomes the new quiet baseline instead of a push storm.
    clock.advance(21 * day)
    appointments.push(
      apiAppointment({
        id: 1,
        appointmentInstance: 'after-pause',
        start: NOW + 21 * day + 3600,
        end: NOW + 21 * day + 7200,
      }),
      apiAppointment({
        id: 2,
        appointmentInstance: 'after-pause-2',
        start: NOW + 22 * day + 3600,
        end: NOW + 22 * day + 7200,
        subjects: ['Frans'],
      }),
    )
    const result = await watcher.check('test')

    assert.equal(result.ok, true)
    assert.equal(result.alerts, 0)
    assert.equal(sent.length, 0)
    assert.equal(state.appointments['after-pause'].snapshot.subject, 'Nederlands')
    assert.equal(state.appointments['after-pause-2'].snapshot.subject, 'Frans')
  })

  it('announces content changes only when that destination asks for them', async () => {
    const appointments = [apiAppointment({ content: 'Lees hoofdstuk 2.' })]
    const { watcher, state, sent } = harness({ appointments })
    await watcher.check('test')

    appointments[0] = apiAppointment({ id: 2, content: 'Lees hoofdstuk 3.', lastModified: 200 })
    const off = await watcher.check('test')
    assert.equal(off.alerts, 0, 'content is off by default')
    assert.equal(sent.length, 0)

    state.notifications.targets[0].events.content = true
    appointments[0] = apiAppointment({ id: 3, content: 'Lees hoofdstuk 4.', lastModified: 300 })
    const on = await watcher.check('test')

    assert.equal(on.alerts, 1)
    assert.equal(sent.length, 1)
    assert.equal(sent[0].title, 'Content changed: Nederlands')
    assert.match(sent[0].message, /Content: Lees hoofdstuk 3\. → Lees hoofdstuk 4\./)
    assert.equal(state.alerts[0].events[0].kind, 'content')
  })

  it('keeps a failed destination pending while the other destination is sent once', async () => {
    const appointments = [apiAppointment()]
    const { watcher, state, sent, notifier } = harness({ appointments })
    const second = {
      id: 'parents',
      label: 'Parents',
      enabled: true,
      server: 'https://ntfy.sh',
      topic: 'parents-topic',
      events: { ...DEFAULT_EVENTS },
      accounts: 'all',
      priority: 3,
      quietHours: { enabled: false, start: '22:00', end: '07:00' },
      language: 'nl',
      template: 'compact',
    }
    state.notifications.targets.push(second)
    await watcher.check('test')

    const originalSend = notifier.sendAlert.bind(notifier)
    notifier.sendAlert = async (payload) => {
      if (payload.target.id === 'phone') throw new Error('Phone is offline')
      return originalSend(payload)
    }

    appointments[0] = apiAppointment({ id: 2, locations: ['112'], lastModified: 200 })
    const first = await watcher.check('test')

    assert.equal(first.alerts, 1)
    assert.equal(first.delivered, 1, 'only the parent destination accepted the push')
    assert.equal(sent.length, 1)
    assert.equal(sent[0].target.id, 'parents')
    assert.equal(sent[0].title, 'Lokaal gewijzigd: Nederlands')
    const record = state.appointments.a
    assert.equal(record.pendingByTarget.phone.length, 1)
    assert.equal(record.pendingByTarget.parents, undefined)
    assert.equal(state.alerts[0].deliveries.phone.delivered, false)
    assert.equal(state.alerts[0].deliveries.parents.delivered, true)

    notifier.sendAlert = originalSend
    const retried = await watcher.check('test')

    assert.equal(retried.delivered, 1)
    assert.equal(sent.length, 2)
    assert.equal(sent[1].target.id, 'phone')
    assert.equal(state.appointments.a.pendingByTarget.phone, undefined)
    assert.equal(state.alerts.length, 1, 'the retry updates the same history row')
    assert.equal(state.alerts[0].attempts, 2)
  })

  it('keeps the union of differently filtered events in one history row', async () => {
    const appointments = [apiAppointment()]
    const { watcher, state, sent } = harness({ appointments })
    const second = {
      id: 'parents',
      label: 'Parents',
      enabled: true,
      server: 'https://ntfy.sh',
      topic: 'parents-topic',
      events: { ...DEFAULT_EVENTS, room: false, teacher: true },
      accounts: 'all',
      priority: 3,
      quietHours: { enabled: false, start: '22:00', end: '07:00' },
      language: 'en',
      template: 'detailed',
    }
    state.notifications.targets[0].events.teacher = false
    state.notifications.targets.push(second)
    await watcher.check('test')

    appointments[0] = apiAppointment({
      id: 2,
      locations: ['112'],
      teachers: ['Bakker'],
      lastModified: 200,
    })
    const result = await watcher.check('test')

    assert.equal(result.alerts, 1)
    assert.equal(result.delivered, 2)
    assert.equal(sent.length, 2)
    assert.equal(sent.find((payload) => payload.target.id === 'phone').title, 'Room changed: Nederlands')
    assert.equal(sent.find((payload) => payload.target.id === 'parents').title, 'Teacher changed: Nederlands')
    assert.equal(state.alerts.length, 1)
    assert.equal(state.alerts[0].title, 'Lesson changed: Nederlands')
    assert.deepEqual(
      state.alerts[0].events.map((event) => event.kind).sort(),
      ['room', 'teacher'],
    )
    assert.equal(state.alerts[0].deliveries.phone.delivered, true)
    assert.equal(state.alerts[0].deliveries.parents.delivered, true)
  })

  it('postpones only the destination whose quiet hours are on', async () => {
    const appointments = [apiAppointment()]
    const { watcher, state, sent } = harness({ appointments })
    state.notifications.targets[0].quietHours = { enabled: true, start: '00:00', end: '00:00' }
    await watcher.check('test')

    appointments[0] = apiAppointment({ id: 2, locations: ['112'], lastModified: 200 })
    const quiet = await watcher.check('test')

    assert.equal(quiet.alerts, 1)
    assert.equal(quiet.delivered, 0)
    assert.equal(sent.length, 0)
    assert.equal(state.appointments.a.pendingByTarget.phone.length, 1)

    state.notifications.targets[0].quietHours.enabled = false
    const later = await watcher.check('test')

    assert.equal(later.delivered, 1)
    assert.equal(sent.length, 1)
    assert.equal(state.appointments.a.pendingByTarget.phone, undefined)
  })

  it('sends one daily summary per day after the chosen time', async () => {
    const appointments = [apiAppointment({ start: NOW + 3600, end: NOW + 7200 })]
    const { watcher, state, sent } = harness({ appointments })
    await watcher.check('test')

    state.digest = {
      enabled: true,
      time: '00:00',
      lastSentDate: null,
      lastError: null,
      lastAttemptAt: null,
    }
    const first = await watcher.check('test')

    assert.equal(first.digest.sent, 1)
    assert.equal(sent.length, 1)
    assert.equal(sent[0].digest, true)
    assert.equal(sent[0].title, 'Zermelo Alert · Today')
    assert.match(sent[0].message, /Today: 1 lesson, 0 cancelled\./)
    assert.equal(state.digest.lastSentDate, '2027-01-15')

    const again = await watcher.check('test')
    assert.equal(again.digest, null, 'the summary is not repeated on the same day')
    assert.equal(sent.length, 1)
  })

  it('retries only the destination that missed the daily summary', async () => {
    const appointments = [apiAppointment()]
    const { watcher, state, sent, notifier } = harness({ appointments })
    const second = {
      id: 'parents',
      label: 'Parents',
      enabled: true,
      server: 'https://ntfy.sh',
      topic: 'parents-topic',
      events: { ...DEFAULT_EVENTS },
      accounts: 'all',
      priority: 3,
      quietHours: { enabled: false, start: '22:00', end: '07:00' },
      language: 'nl',
      template: 'compact',
    }
    state.notifications.targets.push(second)
    await watcher.check('test')

    state.digest = {
      enabled: true,
      time: '00:00',
      lastSentDate: null,
      lastSentByTarget: {},
      lastError: null,
      lastAttemptAt: null,
    }
    const originalSend = notifier.sendAlert.bind(notifier)
    notifier.sendAlert = async (payload) => {
      if (payload.target.id === 'phone') throw new Error('Phone is offline')
      return originalSend(payload)
    }

    const partial = await watcher.check('test')
    assert.equal(partial.digest.sent, 1)
    assert.equal(partial.digest.pending, 1)
    assert.equal(partial.digest.error, 'Phone is offline')
    assert.equal(state.digest.lastSentByTarget.parents, '2027-01-15')
    assert.equal(state.digest.lastSentByTarget.phone, undefined)
    assert.equal(state.digest.lastSentDate, '2027-01-15')

    // The retry window has passed; the parent destination already has the
    // summary, so only the failed phone receives it now.
    state.digest.lastAttemptAt = NOW * 1000 - 11 * 60 * 1000
    notifier.sendAlert = originalSend
    const retried = await watcher.check('test')

    assert.equal(retried.digest.sent, 1)
    assert.equal(retried.digest.pending, 0)
    assert.equal(state.digest.lastSentByTarget.phone, '2027-01-15')
    assert.equal(state.digest.lastSentByTarget.parents, '2027-01-15')
    assert.equal(state.digest.lastError, null)
    assert.deepEqual(
      sent.filter((payload) => payload.digest).map((payload) => payload.target.id).sort(),
      ['parents', 'phone'],
    )
  })

  it('watches several accounts and names them in the push title', async () => {
    const appointments = [apiAppointment()]
    const { watcher, state, sent } = harness({ appointments })
    const second = {
      id: 'account-2',
      label: 'Brother',
      connection: { ...state.accounts[0].connection },
      appointments: {},
      lessons: [],
      alerts: [],
      stats: { warningsSent: 0 },
      baselineAt: null,
      lastCheckAt: null,
      lastError: null,
    }
    state.accounts.push(second)
    await watcher.check('test')

    appointments[0] = apiAppointment({ id: 2, locations: ['112'], lastModified: 200 })
    const result = await watcher.check('test')

    assert.equal(result.accounts.length, 2)
    assert.equal(result.alerts, 2)
    assert.equal(result.delivered, 2)
    assert.equal(sent.length, 2)
    assert.deepEqual(
      sent.map((payload) => payload.title).sort(),
      ['Brother · Room changed: Nederlands', 'school · Room changed: Nederlands'],
    )
    assert.equal(state.accounts[0].alerts.length, 1)
    assert.equal(state.accounts[1].alerts.length, 1)
  })

  it('keeps exactly one live interval when the cadence changes', () => {
    const originalSetInterval = globalThis.setInterval
    const originalClearInterval = globalThis.clearInterval
    const timers = new Set()

    globalThis.setInterval = (callback, milliseconds) => {
      const timer = { callback, milliseconds, unref() {} }
      timers.add(timer)
      return timer
    }
    globalThis.clearInterval = (timer) => {
      timers.delete(timer)
    }

    try {
      const store = { get: () => ({ connection: null }), save: () => ({}) }
      const watcher = new Watcher({
        store,
        clientFactory: () => ({}),
        notifier: {},
        pollMs: 60_000,
        now: () => NOW * 1000,
        logger: { warn() {} },
      })

      watcher.start()
      assert.equal(timers.size, 1)
      const first = [...timers][0]

      watcher.setPollSeconds(120)
      assert.equal(timers.size, 1, 'the old interval must be cleared')
      assert.equal(timers.has(first), false)
      assert.equal([...timers][0].milliseconds, 120_000)

      watcher.setPollSeconds(60)
      assert.equal(timers.size, 1)
      assert.equal([...timers][0].milliseconds, 60_000)

      watcher.stop()
      assert.equal(timers.size, 0)
    } finally {
      globalThis.setInterval = originalSetInterval
      globalThis.clearInterval = originalClearInterval
    }
  })

  it('changes the check interval at runtime and clamps silly values', () => {
    const { watcher } = harness({ appointments: [] })

    assert.equal(watcher.pollSeconds, 60)
    assert.equal(watcher.setPollSeconds(120), 120)
    assert.equal(watcher.pollSeconds, 120)
    assert.equal(watcher.setPollSeconds(5), 15)
    assert.equal(watcher.setPollSeconds(999_999), 3600)
  })

  it('refuses a timetable that clearly is not one person’s', async () => {
    const many = Array.from({ length: 401 }, (_, index) =>
      apiAppointment({ id: index + 1, appointmentInstance: `x${index}` }),
    )
    const { watcher, state } = harness({ appointments: many })

    const result = await watcher.check('test')

    assert.equal(result.ok, false)
    assert.match(result.error, /far more than one person/)
    assert.deepEqual(state.lessons, [])
    assert.equal(typeof state.lastError.at, 'number')
  })

  it('reports API failures without throwing', async () => {
    const { state, store } = harness({ appointments: [] })

    const failing = new Watcher({
      store,
      clientFactory: () => ({
        async getAppointments() {
          throw new Error('Zermelo is having a bad day')
        },
      }),
      notifier: { async sendAlert() {} },
      now: () => NOW * 1000,
      logger: { warn() {} },
    })

    const result = await failing.check('test')
    assert.equal(result.ok, false)
    assert.match(result.error, /bad day/)
    assert.match(state.lastError.message, /bad day/)
  })

  it('adds choice hours from the live schedule to the timetable', async () => {
    const start = NOW + 7200
    const liveschedule = [
      {
        appointmentInstance: null,
        id: null,
        start,
        end: start + 2700,
        appointmentType: 'choice',
        subjects: [],
        cancelled: false,
      },
    ]
    const { watcher, state } = harness({ appointments: [apiAppointment()], liveschedule })

    const result = await watcher.check('test')

    assert.equal(result.ok, true)
    assert.equal(state.lessons.length, 2)
    const added = state.lessons.find((lesson) => lesson.type === 'choice')
    assert.equal(added.subject, 'Choice hour')
    assert.equal(added.key, `${start}-${start + 2700}`)
  })

  it('warns when a choice hour from the live schedule is cancelled', async () => {
    const start = NOW + 7200
    let cancelled = false
    const liveschedule = () => [
      {
        appointmentInstance: null,
        id: null,
        start,
        end: start + 2700,
        appointmentType: 'choice',
        subjects: [],
        cancelled,
      },
    ]
    const { watcher, state, sent } = harness({ appointments: [], liveschedule })
    await watcher.check('test')

    cancelled = true
    const result = await watcher.check('test')

    assert.equal(result.alerts, 1)
    assert.equal(sent.length, 1)
    assert.equal(sent[0].title, 'Lesson cancelled: Choice hour')
    assert.equal(state.lessons[0].cancelled, true)
  })

  it('keeps checking the timetable when the live schedule cannot be read', async () => {
    const { store, state } = harness({ appointments: [apiAppointment()] })

    const resilient = new Watcher({
      store,
      clientFactory: () => ({
        async getAppointments() {
          return [apiAppointment()]
        },
        async getLiveschedule() {
          throw new Error('Zermelo does not allow the live schedule (403)')
        },
      }),
      notifier: { async sendAlert() {} },
      now: () => NOW * 1000,
      logger: { warn() {} },
    })

    const result = await resilient.check('test')

    assert.equal(result.ok, true)
    assert.equal(state.lessons.length, 1)
    assert.equal(state.lastError, null)
  })
})
