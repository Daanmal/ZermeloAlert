import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'

import { DEFAULT_EVENTS, Store, createEmptyState, normalizeTarget } from '../server/store.js'

const silentLogger = { warn() {} }

function temporaryStore(contents = null) {
  const directory = mkdtempSync(join(tmpdir(), 'zermelo-store-'))
  const file = join(directory, 'state.json')
  if (contents !== null) writeFileSync(file, typeof contents === 'string' ? contents : JSON.stringify(contents))
  return { directory, file, store: new Store(file, { logger: silentLogger }) }
}

describe('Store', () => {
  it('starts with a v2 state and no destinations', () => {
    const { directory, store } = temporaryStore()
    try {
      const state = store.get()
      assert.equal(state.version, 2)
      assert.deepEqual(state.accounts, [])
      assert.deepEqual(state.notifications.targets, [])
      assert.equal(state.watcher.includeStudyHours, true)
      assert.equal(state.digest.enabled, false)
      assert.equal(state.digest.time, '07:30')
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('migrates the old single account and single topic without losing history', () => {
    const v1 = {
      connection: {
        school: 'school',
        host: 'school.zportal.nl',
        portalUrl: 'https://school.zportal.nl',
        accessToken: 'secret-token',
        userCode: 'u1',
        userName: 'Daan van Dam',
        connectedAt: 100,
      },
      notifications: {
        enabled: true,
        topic: 'old-topic',
        baseUrl: 'https://ntfy.sh',
        events: { cancelled: true, removed: false, room: true },
      },
      appointments: { a: { cancelled: false, pending: [] } },
      lessons: [{ key: 'a', subject: 'Nederlands' }],
      alerts: [
        {
          id: 'old',
          at: 50,
          title: 'Lesson cancelled: Nederlands',
          lesson: { key: 'a', subject: 'Nederlands' },
          events: [{ kind: 'cancelled' }],
          delivered: true,
        },
      ],
      baselineAt: 42,
      lastCheckAt: 43,
      stats: { warningsSent: 1 },
    }

    const { directory, file, store } = temporaryStore(v1)
    try {
      const state = store.get()
      assert.equal(state.version, 2)
      assert.equal(state.accounts.length, 1)
      const account = state.accounts[0]
      assert.equal(account.id, 'legacy-account')
      assert.equal(account.label, 'Daan van Dam')
      assert.equal(account.connection.accessToken, 'secret-token')
      assert.equal(account.baselineAt, 42)
      assert.equal(account.lastCheckAt, 43)
      assert.equal(account.stats.warningsSent, 1)
      assert.equal(account.lessons[0].subject, 'Nederlands')
      assert.equal(account.alerts[0].delivered, true, 'old history stays readable')

      assert.equal(state.notifications.targets.length, 1)
      const target = state.notifications.targets[0]
      assert.equal(target.id, 'legacy-phone')
      assert.equal(target.enabled, true)
      assert.equal(target.topic, 'old-topic')
      assert.equal(target.server, 'https://ntfy.sh')
      assert.equal(target.events.cancelled, true)
      assert.equal(target.events.removed, false)
      assert.equal(target.events.added, true, 'new warning kinds get their defaults')
      assert.equal(target.events.content, false)

      // Saving the migrated state must not write the token into a new shape or
      // forget the account.
      store.save()
      const saved = JSON.parse(readFileSync(file, 'utf8'))
      assert.equal(saved.version, 2)
      assert.equal(saved.accounts[0].connection.accessToken, 'secret-token')
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('does not invent a destination when the old app had notifications off', () => {
    const { directory, store } = temporaryStore({
      connection: { accessToken: 'token', userCode: 'u1', portalUrl: 'https://school.zportal.nl' },
      notifications: { enabled: false, topic: '', baseUrl: 'https://ntfy.sh' },
    })
    try {
      assert.equal(store.get().accounts.length, 1)
      assert.deepEqual(store.get().notifications.targets, [])
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('keeps v2 destinations, including disabled and routed ones', () => {
    const source = createEmptyState()
    source.accounts = [
      {
        id: 'one',
        label: 'Sam',
        connection: { accessToken: 'token', userCode: 'u1', portalUrl: 'https://school.zportal.nl' },
      },
      {
        id: 'two',
        label: 'Alex',
        connection: { accessToken: 'other-token', userCode: 'u2', portalUrl: 'https://school.zportal.nl' },
      },
    ]
    source.notifications.targets = [
      {
        id: 'phone',
        label: 'Phone',
        enabled: true,
        server: 'https://ntfy.sh',
        topic: 'phone-topic',
        events: { ...DEFAULT_EVENTS, content: true },
        accounts: ['one'],
        priority: 5,
        quietHours: { enabled: true, start: '21:30', end: '06:15' },
        language: 'nl',
        template: 'compact',
      },
      {
        id: 'old',
        label: 'Old phone',
        enabled: false,
        server: 'https://ntfy.example',
        topic: '',
        events: { ...DEFAULT_EVENTS },
        accounts: 'all',
      },
    ]
    source.digest = {
      enabled: true,
      time: '08:05',
      lastSentDate: '2027-01-14',
      lastSentByTarget: { phone: '2027-01-14' },
      lastError: null,
      lastAttemptAt: 10,
    }

    const { directory, store } = temporaryStore(source)
    try {
      const state = store.get()
      assert.equal(state.accounts.length, 2)
      assert.equal(state.notifications.targets.length, 2)
      assert.deepEqual(state.notifications.targets[0].accounts, ['one'])
      assert.equal(state.notifications.targets[0].events.content, true)
      assert.equal(state.notifications.targets[0].quietHours.start, '21:30')
      assert.equal(state.notifications.targets[0].language, 'nl')
      assert.equal(state.notifications.targets[0].template, 'compact')
      assert.equal(state.notifications.targets[1].enabled, false)
      assert.deepEqual(state.digest, source.digest)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('normalizes a new destination to safe defaults', () => {
    const target = normalizeTarget({
      label: '  Parents  ',
      topic: 'parents-topic',
      server: 'https://ntfy.sh/',
      events: { content: true },
    })

    assert.equal(target.label, 'Parents')
    assert.equal(target.enabled, true)
    assert.equal(target.priority, 4)
    assert.equal(target.language, 'en')
    assert.equal(target.template, 'detailed')
    assert.equal(target.accounts, 'all')
    assert.equal(target.events.content, true)
    assert.equal(target.events.cancelled, true)
    assert.match(target.id, /^[0-9a-f-]{36}$/)
  })

  it('backs up corrupt JSON and starts fresh instead of crashing', () => {
    const { directory, store } = temporaryStore('{not json')
    try {
      const state = store.get()
      assert.equal(state.version, 2)
      assert.deepEqual(state.accounts, [])
      // The original file is moved aside; a new save creates a clean state.
      store.save()
      assert.equal(JSON.parse(readFileSync(join(directory, 'state.json'), 'utf8')).version, 2)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})
