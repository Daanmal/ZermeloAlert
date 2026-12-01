import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { describe, it } from 'node:test'

import { askYesNo, cancelPrompt, isYes } from '../installer/prompt.mjs'

/** A console-like pair of streams: no terminal, but enough for readline. */
function consoleStreams() {
  const input = new PassThrough()
  input.isTTY = true
  return { input, output: new PassThrough() }
}

describe('yes/no answers', () => {
  it('treats an empty answer as yes', () => {
    assert.equal(isYes(''), true)
    assert.equal(isYes('   '), true)
  })

  it('accepts y and yes in any case', () => {
    for (const answer of ['y', 'Y', 'yes', 'YES', ' yes ']) {
      assert.equal(isYes(answer), true, answer)
    }
  })

  it('treats everything else as no', () => {
    for (const answer of ['n', 'N', 'no', 'nope', 'later', '0']) {
      assert.equal(isYes(answer), false, answer)
    }
  })
})

describe('asking a question', () => {
  it('writes the question and takes an empty answer as yes', async () => {
    const { input, output } = consoleStreams()
    let written = ''
    output.on('data', (chunk) => {
      written += chunk
    })

    const answer = askYesNo('Create the shortcut? [Y/n] ', { input, output })
    input.write('\n')
    assert.equal(await answer, true)
    assert.match(written, /Create the shortcut\? \[Y\/n\]/)
  })

  it('reads yes and no', async () => {
    const yes = consoleStreams()
    const yesAnswer = askYesNo('Continue? ', yes)
    yes.input.write('y\n')
    assert.equal(await yesAnswer, true)

    const no = consoleStreams()
    const noAnswer = askYesNo('Continue? ', no)
    no.input.write('no\n')
    assert.equal(await noAnswer, false)
  })

  it('answers no when the input ends', async () => {
    const { input, output } = consoleStreams()
    const answer = askYesNo('Continue? ', { input, output })
    input.end()
    assert.equal(await answer, false)
  })

  it('answers no when the input has already ended', async () => {
    const { input, output } = consoleStreams()
    input.end()
    assert.equal(await askYesNo('Continue? ', { input, output }), false)
  })

  it('answers no when the prompt is cancelled', async () => {
    const { input, output } = consoleStreams()
    const answer = askYesNo('Continue? ', { input, output })
    cancelPrompt()
    assert.equal(await answer, false)
  })

  it('does not wait when there is no console', async () => {
    const { input, output } = consoleStreams()
    input.isTTY = false
    assert.equal(await askYesNo('Continue? ', { input, output }), false)
  })

  it('does not leave the input flowing after an answer', async () => {
    const { input, output } = consoleStreams()
    const answer = askYesNo('Continue? ', { input, output })
    input.write('y\n')
    assert.equal(await answer, true)
    assert.equal(input.isPaused(), true)
  })
})
