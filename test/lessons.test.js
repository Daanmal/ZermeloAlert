import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { normalizeAppointments, withLiveChoiceHours } from '../server/lessons.js'

const base = {
  appointmentInstance: 1001,
  start: 1_800_000_000,
  end: 1_800_003_600,
  subjects: ['Nederlands'],
  teachers: ['Jansen'],
  locations: ['204'],
  type: 'lesson',
  valid: true,
  hidden: false,
}

describe('normalizeAppointments', () => {
  it('keeps the newest version of an appointment', () => {
    const lessons = normalizeAppointments([
      { ...base, id: 1, cancelled: false, valid: false, lastModified: 100 },
      { ...base, id: 2, cancelled: true, valid: true, lastModified: 200 },
    ])

    assert.equal(lessons.length, 1)
    assert.equal(lessons[0].cancelled, true)
    assert.equal(lessons[0].id, 2)
    assert.equal(lessons[0].subject, 'Nederlands')
  })

  it('ignores an older cancelled version once the lesson is restored', () => {
    const lessons = normalizeAppointments([
      { ...base, id: 3, cancelled: true, valid: false, lastModified: 300 },
      { ...base, id: 4, cancelled: false, valid: true, lastModified: 400 },
    ])

    assert.equal(lessons.length, 1)
    assert.equal(lessons[0].cancelled, false)
  })

  it('drops removed appointments', () => {
    const lessons = normalizeAppointments([{ ...base, id: 5, hidden: true }])
    assert.equal(lessons.length, 0)
  })

  it('accepts boolean flags that arrive as strings or numbers', () => {
    const lessons = normalizeAppointments([{ ...base, id: 6, cancelled: 'true', valid: '1', hidden: 0 }])

    assert.equal(lessons.length, 1)
    assert.equal(lessons[0].cancelled, true)
    assert.equal(lessons[0].valid, true)
    assert.equal(lessons[0].hidden, false)
  })

  it('sorts by start time and falls back to the appointment content for a subject', () => {
    const lessons = normalizeAppointments([
      { ...base, appointmentInstance: 2, start: 1_800_010_000, subjects: [], content: 'Mentoruur' },
      { ...base, appointmentInstance: 1, start: 1_800_000_000 },
    ])

    assert.deepEqual(
      lessons.map((lesson) => lesson.subject),
      ['Nederlands', 'Mentoruur'],
    )
  })

  it('reads the live schedule type and labels an hour without a subject', () => {
    const lessons = normalizeAppointments([
      {
        start: base.start,
        end: base.end,
        appointmentType: 'choice',
        scheduleLastModified: 500,
        subjects: [],
      },
      {
        start: base.start + 3600,
        end: base.end + 3600,
        appointmentType: 'study',
        subjects: [],
      },
    ])

    assert.deepEqual(
      lessons.map((lesson) => lesson.subject),
      ['Choice hour', 'Self-study'],
    )
    assert.deepEqual(
      lessons.map((lesson) => lesson.type),
      ['choice', 'study'],
    )
    assert.equal(lessons[0].lastModified, 500)
  })

  it('survives appointments without an instance id and without an end time', () => {
    const lessons = normalizeAppointments([{ id: 9, start: 1_800_000_000, subjects: ['Frans'] }])

    assert.equal(lessons.length, 1)
    assert.equal(lessons[0].key, '9')
    assert.equal(lessons[0].end, lessons[0].start)
  })
})

describe('withLiveChoiceHours', () => {
  it('adds the choice hours that the appointment list does not have', () => {
    const live = [
      { start: base.start + 7200, end: base.end + 7200, appointmentType: 'choice', subjects: [] },
      { start: base.start + 10_800, end: base.end + 10_800, appointmentType: 'lesson', subjects: ['Frans'] },
    ]

    const merged = withLiveChoiceHours([base], live)

    assert.equal(merged.length, 2)
    assert.equal(merged[0], base, 'the appointments endpoint stays authoritative')
    assert.equal(merged[1].appointmentType, 'choice')
  })

  it('does not add a choice hour the timetable already lists', () => {
    const merged = withLiveChoiceHours([base], [{ ...base, appointmentType: 'choice' }])
    assert.equal(merged.length, 1)
  })

  it('ignores live schedule lessons and missing lists', () => {
    assert.deepEqual(withLiveChoiceHours([base], undefined), [base])
    assert.equal(withLiveChoiceHours([], [{ start: base.start, end: base.end, appointmentType: 'lesson' }]).length, 0)
  })
})
