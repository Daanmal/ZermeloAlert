import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  EVENT_KINDS,
  NotifyError,
  buildLessonAlert,
  describeEvents,
  isQuietHours,
  sendNtfy,
  validatePriority,
  validateQuietHours,
  validateServer,
  validateTopic,
} from '../server/notifier.js'

const START = Date.UTC(2026, 0, 13, 8, 0, 0) / 1000 // Tue 13 Jan 2026, 08:00 UTC
const END = START + 3600
const TZ = 'UTC'

const lesson = (overrides = {}) => ({
  key: 'a',
  subject: 'Nederlands',
  start: START,
  end: END,
  teachers: ['Jansen'],
  locations: ['204'],
  groups: ['2A'],
  type: 'lesson',
  cancelled: false,
  ...overrides,
})

describe('notification settings validation', () => {
  it('accepts ntfy topics and rejects unsafe ones', () => {
    assert.equal(validateTopic('zermelo-alert-4f8c1a'), 'zermelo-alert-4f8c1a')
    assert.throws(() => validateTopic(''), NotifyError)
    assert.throws(() => validateTopic('has spaces'), NotifyError)
    assert.throws(() => validateTopic('a'.repeat(65)), NotifyError)
  })

  it('accepts normal ntfy servers and strips a trailing slash', () => {
    assert.equal(validateServer('https://ntfy.sh/'), 'https://ntfy.sh')
    assert.equal(validateServer('https://ntfy.example.com/ntfy'), 'https://ntfy.example.com/ntfy')
    assert.equal(validateServer(''), 'https://ntfy.sh')
    assert.throws(() => validateServer('ftp://ntfy.sh'), NotifyError)
    assert.throws(() => validateServer('https://user:pass@ntfy.sh'), NotifyError)
  })

  it('defaults priority to 4 and accepts only whole values 1–5', () => {
    assert.equal(validatePriority(undefined), 4)
    assert.equal(validatePriority(null), 4)
    assert.equal(validatePriority(''), 4)
    assert.equal(validatePriority('3'), 3)
    assert.equal(validatePriority(5), 5)
    assert.throws(() => validatePriority(0), NotifyError)
    assert.throws(() => validatePriority(6), NotifyError)
    assert.throws(() => validatePriority(2.5), NotifyError)
    assert.throws(() => validatePriority('high'), NotifyError)
  })

  it('normalises quiet hours and defaults to disabled', () => {
    assert.deepEqual(validateQuietHours(undefined), { enabled: false, start: '22:00', end: '07:00' })
    assert.deepEqual(validateQuietHours(null), { enabled: false, start: '22:00', end: '07:00' })
    assert.deepEqual(validateQuietHours({ enabled: true, start: '21:30', end: '06:15' }), {
      enabled: true,
      start: '21:30',
      end: '06:15',
    })
    assert.deepEqual(validateQuietHours({ enabled: false }), {
      enabled: false,
      start: '22:00',
      end: '07:00',
    })
    assert.throws(() => validateQuietHours({ start: '25:00' }), NotifyError)
    assert.throws(() => validateQuietHours({ start: '7:00' }), NotifyError)
    assert.throws(() => validateQuietHours({ end: '07:60' }), NotifyError)
    assert.throws(() => validateQuietHours('22:00-07:00'), NotifyError)
  })
})

describe('quiet hours', () => {
  const overnight = { enabled: true, start: '22:00', end: '07:00' }

  it('is true after the start, through midnight, until the end', () => {
    // Europe/Amsterdam is UTC+1 in January.
    assert.equal(isQuietHours(overnight, Date.UTC(2026, 0, 13, 21, 0), 'Europe/Amsterdam'), true)
    assert.equal(isQuietHours(overnight, Date.UTC(2026, 0, 13, 21, 30), 'Europe/Amsterdam'), true)
    assert.equal(isQuietHours(overnight, Date.UTC(2026, 0, 14, 0, 30), 'Europe/Amsterdam'), true)
    assert.equal(isQuietHours(overnight, Date.UTC(2026, 0, 14, 5, 59), 'Europe/Amsterdam'), true)
  })

  it('excludes the end and includes the start', () => {
    assert.equal(isQuietHours(overnight, Date.UTC(2026, 0, 14, 6, 0), 'Europe/Amsterdam'), false)
    assert.equal(isQuietHours(overnight, Date.UTC(2026, 0, 13, 20, 59), 'Europe/Amsterdam'), false)
  })

  it('supports daytime windows and treats equal start/end as all day', () => {
    const daytime = { enabled: true, start: '12:00', end: '14:00' }
    assert.equal(isQuietHours(daytime, Date.UTC(2026, 0, 13, 11, 30), 'Europe/Amsterdam'), true)
    assert.equal(isQuietHours(daytime, Date.UTC(2026, 0, 13, 13, 0), 'Europe/Amsterdam'), false)
    assert.equal(isQuietHours({ enabled: true, start: '08:00', end: '08:00' }, Date.UTC(2026, 0, 13, 12, 0), TZ), true)
  })

  it('is false when disabled, invalid or the time zone is unknown', () => {
    assert.equal(isQuietHours({ enabled: false, start: '22:00', end: '07:00' }, Date.now(), TZ), false)
    assert.equal(isQuietHours({ enabled: true, start: '99:00', end: '07:00' }, Date.now(), TZ), false)
    assert.equal(isQuietHours(overnight, Date.now(), 'Not/AZone'), false)
  })
})

describe('event descriptions', () => {
  it('labels every event kind, with no text for whole-lesson events', () => {
    const events = [
      { kind: 'cancelled' },
      { kind: 'removed' },
      { kind: 'added' },
      { kind: 'time', from: { start: START, end: END }, to: { start: START + 3600, end: END + 3600 } },
      { kind: 'room', from: ['204'], to: ['112'] },
      { kind: 'teacher', from: ['Jansen'], to: ['De Vries'] },
      { kind: 'group', from: ['2A'], to: ['2B'] },
      { kind: 'content', from: 'Read chapter 2', to: 'Read chapter 3' },
    ]
    const described = describeEvents(events, { timeZone: TZ })

    assert.equal(described.length, 8)
    assert.equal(described[0].label, 'Cancelled')
    assert.equal(described[0].text, null)
    assert.equal(described[2].label, 'New lesson')
    assert.equal(described[2].text, null)
    assert.equal(described[3].text, '08:00–09:00 → 09:00–10:00')
    assert.equal(described[4].text, '204 → 112')
    assert.equal(described[6].label, 'Group')
    assert.equal(described[7].label, 'Content')
    assert.equal(described[7].text, 'Read chapter 2 → Read chapter 3')
  })

  it('translates labels and keeps every event kind present', () => {
    const described = describeEvents(
      EVENT_KINDS.map((kind) => {
        if (kind === 'time') {
          return {
            kind,
            from: { start: START, end: END },
            to: { start: START + 3600, end: END + 3600 },
          }
        }
        if (kind === 'content') return { kind, from: 'oud', to: 'nieuw' }
        return { kind, from: ['oud'], to: ['nieuw'] }
      }),
      { timeZone: TZ, language: 'nl' },
    )
    assert.deepEqual(
      described.map((event) => event.label),
      ['Geannuleerd', 'Verwijderd', 'Nieuwe les', 'Tijd', 'Lokaal', 'Docent', 'Groep', 'Inhoud'],
    )
  })

  it('truncates long content changes to 160 characters with an ellipsis', () => {
    const described = describeEvents(
      [{ kind: 'content', from: 'a'.repeat(200), to: 'b'.repeat(20) }],
      { timeZone: TZ },
    )
    assert.equal(described[0].text.length, 160)
    assert.ok(described[0].text.endsWith('…'))
  })
})

describe('lesson alerts', () => {
  it('builds a detailed cancellation with the account label', () => {
    const alert = buildLessonAlert(lesson(), [{ kind: 'cancelled' }], {
      timeZone: TZ,
      accountLabel: 'Sam',
    })
    assert.equal(alert.title, 'Sam · Lesson cancelled: Nederlands')
    assert.equal(
      alert.message,
      'Nederlands is cancelled.\nTue 13 Jan · 08:00–09:00\nJansen · 204',
    )
    assert.deepEqual(alert.events, [{ kind: 'cancelled', label: 'Cancelled', text: null }])
  })

  it('builds an added-lesson alert with the room and teacher', () => {
    const alert = buildLessonAlert(lesson(), [{ kind: 'added' }], { timeZone: TZ })
    assert.equal(alert.title, 'New lesson: Nederlands')
    assert.equal(alert.message, 'Nederlands was added to the timetable.\nTue 13 Jan · 08:00–09:00\nJansen · 204')
  })

  it('spells out a content change', () => {
    const alert = buildLessonAlert(
      lesson(),
      [{ kind: 'content', from: 'Read chapter 2', to: 'Read chapter 3' }],
      { timeZone: TZ },
    )
    assert.equal(alert.title, 'Content changed: Nederlands')
    assert.equal(alert.message, 'Nederlands has changed.\nTue 13 Jan · 08:00–09:00\nContent: Read chapter 2 → Read chapter 3')
  })

  it('combines several changes into one alert', () => {
    const alert = buildLessonAlert(
      lesson(),
      [
        { kind: 'time', from: { start: START, end: END }, to: { start: START + 3600, end: END + 3600 } },
        { kind: 'room', from: ['204'], to: ['112'] },
      ],
      { timeZone: TZ },
    )
    assert.equal(alert.title, 'Lesson changed: Nederlands')
    assert.equal(
      alert.message,
      'Nederlands has changed.\nTue 13 Jan · 08:00–09:00\nTime: 08:00–09:00 → 09:00–10:00\nRoom: 204 → 112',
    )
  })

  it('builds a compact one-line message', () => {
    const alert = buildLessonAlert(lesson(), [{ kind: 'cancelled' }], {
      timeZone: TZ,
      accountLabel: 'Sam',
      template: 'compact',
    })
    assert.equal(alert.title, 'Sam · Lesson cancelled: Nederlands')
    assert.equal(alert.message, 'Sam: Nederlands · Tue 13 Jan · 08:00–09:00 · Cancelled')
  })

  it('writes the alert in Dutch', () => {
    const alert = buildLessonAlert(lesson(), [{ kind: 'cancelled' }], {
      timeZone: TZ,
      language: 'nl',
    })
    assert.equal(alert.title, 'Les geannuleerd: Nederlands')
    assert.equal(alert.message, 'Nederlands is geannuleerd.\nTue 13 Jan · 08:00–09:00\nJansen · 204')
  })

  it('uses Dutch labels in a compact message', () => {
    const alert = buildLessonAlert(lesson(), [{ kind: 'room', from: ['204'], to: ['112'] }], {
      timeZone: TZ,
      language: 'nl',
      template: 'compact',
    })
    assert.equal(alert.title, 'Lokaal gewijzigd: Nederlands')
    assert.equal(alert.message, 'Nederlands · Tue 13 Jan · 08:00–09:00 · Lokaal 204 → 112')
  })

  it('includes the school note and survives missing lists', () => {
    const alert = buildLessonAlert(
      lesson({ teachers: undefined, locations: undefined, schedulerRemark: 'Lokaal is bezet' }),
      [{ kind: 'removed' }],
      { timeZone: TZ },
    )
    assert.equal(alert.title, 'Lesson removed: Nederlands')
    assert.equal(
      alert.message,
      'Nederlands was removed from the timetable.\nTue 13 Jan · 08:00–09:00\nSchool note: Lokaal is bezet',
    )
  })
})

describe('sending through ntfy', () => {
  it('posts JSON with the destination priority and returns ok', async () => {
    const calls = []
    const result = await sendNtfy(
      {
        server: 'https://ntfy.sh/',
        topic: 'zermelo-alert-test',
        title: 'Test',
        message: 'Hello',
        priority: 5,
        tags: ['warning'],
        click: 'https://school.zportal.nl',
      },
      {
        fetchImpl: async (url, options) => {
          calls.push({ url, options })
          return { ok: true, status: 200, text: async () => '' }
        },
      },
    )

    assert.deepEqual(result, { ok: true })
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, 'https://ntfy.sh/')
    const body = JSON.parse(calls[0].options.body)
    assert.equal(body.topic, 'zermelo-alert-test')
    assert.equal(body.priority, 5)
    assert.equal(body.click, 'https://school.zportal.nl')
  })

  it('reports an HTTP refusal with ntfy’s own message', async () => {
    await assert.rejects(
      sendNtfy(
        { server: 'https://ntfy.sh', topic: 'test-topic', title: 'T', message: 'M' },
        {
          fetchImpl: async () => ({ ok: false, status: 503, text: async () => 'unavailable' }),
        },
      ),
      /ntfy refused the warning \(HTTP 503\)\. unavailable/,
    )
  })

  it('reports a timeout and a network failure differently', async () => {
    const timeout = new Error('timed out')
    timeout.name = 'TimeoutError'
    await assert.rejects(
      sendNtfy(
        { server: 'https://ntfy.sh', topic: 'test-topic', title: 'T', message: 'M' },
        { fetchImpl: async () => { throw timeout } },
      ),
      /took too long to answer/,
    )

    await assert.rejects(
      sendNtfy(
        { server: 'https://ntfy.sh', topic: 'test-topic', title: 'T', message: 'M' },
        { fetchImpl: async () => { throw new Error('offline') } },
      ),
      /Could not reach the ntfy server/,
    )
  })

  it('refuses invalid settings before touching the network', async () => {
    let called = false
    await assert.rejects(
      sendNtfy(
        { server: 'https://ntfy.sh', topic: 'bad topic', title: 'T', message: 'M' },
        { fetchImpl: async () => { called = true } },
      ),
      NotifyError,
    )
    assert.equal(called, false)
  })
})
