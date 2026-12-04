import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

describe('Dashboard layout', () => {
  const html = read('public/index.html')
  const side = html.slice(html.indexOf('<div class="column side">'), html.indexOf('<div class="column main">'))
  const main = html.slice(html.indexOf('<div class="column main">'))

  it('keeps the sent warnings under the watcher in the left column', () => {
    assert.ok(side.includes('id="watch-title"'))
    assert.ok(side.includes('id="history-title"'))
    assert.ok(side.indexOf('id="watch-title"') < side.indexOf('id="history-title"'))
    assert.ok(!main.includes('id="history-title"'))
  })

  it('sizes the shell from the window instead of a fixed 16:9 canvas', () => {
    const css = read('public/styles.css')
    assert.match(css, /--shell:/)
    assert.match(css, /--side-column: clamp\(/)
    assert.match(css, /max-width: var\(--shell\)/)
    assert.match(css, /grid-template-columns: var\(--side-column\) minmax\(0, 1fr\)/)
    assert.match(css, /@media \(max-aspect-ratio: 1\/1\)/)
  })
})
