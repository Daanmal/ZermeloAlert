import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

describe('Dashboard layout', () => {
  const html = read('public/index.html')
  const side = html.slice(html.indexOf('<div class="column side">'), html.indexOf('<div class="column main">'))
  const main = html.slice(html.indexOf('<div class="column main">'))

  it('keeps the sent warnings under the watcher in the left column', () => {
    assert.ok(side.indexOf('id="watch-title"') >= 0)
    assert.ok(side.indexOf('id="history-title"') > side.indexOf('id="watch-title"'))
    assert.ok(main.indexOf('id="history-title"') === -1)
  })

  it('sizes the shell and the columns from the window', () => {
    const css = read('public/styles.css')
    assert.match(css, /max-width: var\(--shell\)/)
    assert.match(css, /min-aspect-ratio: 4\/3/)
  })
})
