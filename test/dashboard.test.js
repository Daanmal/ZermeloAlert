import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

const luminance = (hex) => {
  const value = hex.replace('#', '')
  const [r, g, b] = [0, 2, 4].map((index) => {
    const channel = parseInt(value.slice(index, index + 2), 16) / 255
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

const contrast = (foreground, background) => {
  const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a)
  return (light + 0.05) / (dark + 0.05)
}

const palette = (css, selector) => {
  const start = css.indexOf(selector)
  const block = css.slice(start, css.indexOf('}', start))
  const tokens = {}
  for (const match of block.matchAll(/--([\w-]+):\s*([^;]+);/g)) tokens[`--${match[1]}`] = match[2].trim()
  return tokens
}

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

describe('Dark mode', () => {
  const html = read('public/index.html')
  const css = read('public/styles.css')
  const app = read('public/app.js')
  const head = html.slice(0, html.indexOf('</head>'))
  const topbar = html.slice(html.indexOf('class="topbar-actions"'), html.indexOf('</header>'))
  const dark = css.slice(css.indexOf(':root[data-theme="dark"]'))
  const darkPalette = palette(css, ':root[data-theme="dark"]')

  it('offers automatic, light and dark in the header', () => {
    assert.ok(topbar.indexOf('id="theme-select"') >= 0)
    assert.match(topbar, /aria-label="Theme"/)
    assert.match(html, /<option value="system">Automatic<\/option>/)
    assert.match(html, /<option value="light">Light<\/option>/)
    assert.match(html, /<option value="dark">Dark<\/option>/)
  })

  it('applies the saved theme before the first paint', () => {
    assert.match(head, /localStorage\.getItem\('zermelo-theme'\)/)
    assert.match(head, /prefers-color-scheme: dark/)
    assert.match(head, /document\.documentElement\.dataset\.theme/)
    // The script reads --bg from the parsed palette, so it follows the stylesheet.
    assert.ok(head.indexOf('<script>') > head.indexOf('<link rel="stylesheet"'))
  })

  it('remembers the choice and follows the system when asked to', () => {
    assert.match(app, /localStorage\.setItem\(THEME_KEY, choice\)/)
    assert.match(app, /matchMedia\('\(prefers-color-scheme: dark\)'\)/)
    assert.match(app, /darkQuery\.addEventListener\('change'/)
    assert.match(app, /themeSelect\.value === 'system'/)
    assert.match(app, /applyTheme\(choice\)/)
    assert.match(app, /applyTheme\(themeSelect\.value\)/)
  })

  it('overrides every colour of the light palette in dark mode', () => {
    assert.match(dark, /color-scheme: dark/)
    const layoutOnly = new Set(['--radius', '--shell', '--side-column'])
    for (const token of Object.keys(palette(css, ':root {'))) {
      if (layoutOnly.has(token)) continue
      assert.ok(darkPalette[token], `${token} is not overridden in the dark palette`)
    }
  })

  it('paints controls, rows and the toast from the theme tokens', () => {
    assert.match(css, /\.field input,\n\.field select \{[^}]*background: var\(--control\)/)
    assert.match(css, /\.btn \{[^}]*background: var\(--control\)/)
    assert.match(css, /\.lesson \{[^}]*background: var\(--row\)/)
    assert.match(css, /\.toast \{[^}]*background: var\(--toast-bg\)/)
    assert.match(css, /\.account-picker select \{[^}]*background: var\(--control\)/)
    assert.match(css, /\.theme-picker select \{[^}]*background: var\(--control\)/)
    assert.match(css, /\.switch input:checked \+ \.switch-track \{[^}]*background: var\(--primary-fill\)/)
    assert.match(css, /accent-color: var\(--primary-fill\)/)
  })
})

const TEXT_PAIRS = [
  ['--ink', '--surface'],
  ['--ink', '--bg'],
  ['--ink', '--control'],
  ['--ink', '--row'],
  ['--muted', '--surface'],
  ['--muted', '--surface-muted'],
  ['--muted', '--row'],
  ['--primary', '--surface'],
  ['--primary', '--surface-muted'],
  ['--primary', '--primary-soft-bg'],
  ['--danger', '--danger-bg'],
  ['--danger', '--row'],
  ['--ok', '--ok-bg'],
  ['--ok', '--row'],
  ['--warn', '--warn-bg'],
  ['--warn', '--row'],
  ['--toast-ink', '--toast-bg'],
]

describe('Theme contrast', () => {
  const css = read('public/styles.css')
  const themes = {
    light: palette(css, ':root {'),
    dark: palette(css, ':root[data-theme="dark"]'),
  }

  it('keeps text at 4.5:1 or better in both themes', () => {
    for (const [theme, tokens] of Object.entries(themes)) {
      for (const [foreground, background] of TEXT_PAIRS) {
        assert.ok(tokens[foreground], `${theme} is missing ${foreground}`)
        assert.ok(tokens[background], `${theme} is missing ${background}`)
        const ratio = contrast(tokens[foreground], tokens[background])
        assert.ok(ratio >= 4.5, `${theme}: ${foreground} on ${background} is ${ratio.toFixed(2)}:1`)
      }

      for (const fill of ['--primary-fill', '--primary-fill-hover']) {
        const button = contrast('#ffffff', tokens[fill])
        assert.ok(button >= 4.5, `${theme}: white on ${fill} is ${button.toFixed(2)}:1`)
      }
    }
  })
})
