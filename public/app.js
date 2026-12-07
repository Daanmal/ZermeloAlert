const REFRESH_MS = 15_000
const FALLBACK_TIME_ZONE = 'Europe/Amsterdam'
const EVENT_KINDS = ['cancelled', 'removed', 'added', 'time', 'room', 'teacher', 'group', 'content']
const EVENT_LABELS = {
  cancelled: 'Cancelled',
  removed: 'Removed',
  added: 'New lesson',
  time: 'Time',
  room: 'Room',
  teacher: 'Teacher',
  group: 'Group',
  content: 'Content',
}
const POLL_OPTIONS = [30, 60, 120, 300, 600]

const ui = {
  data: null,
  toastTimer: null,
  showConnectForm: false,
  reconnectId: null,
  targetsDirty: false,
  accountId: readStorage('zermelo-account') || 'all',
  update: null,
  updateChecked: false,
  updateError: null,
  updating: false,
  startup: null,
}

const formatters = new Map()
const byId = (id) => document.getElementById(id)

const THEME_KEY = 'zermelo-theme'
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)')

function readStorage(key) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function themeChoice() {
  const stored = readStorage(THEME_KEY)
  return stored === 'light' || stored === 'dark' ? stored : 'system'
}

/**
 * One rule for the three choices: an explicit Light or Dark wins, anything else
 * follows the system. The inline script in index.html applies the same rule
 * before the first paint, so a reload never flashes the wrong theme.
 */
function resolveTheme(choice) {
  if (choice === 'light' || choice === 'dark') return choice
  return darkQuery.matches ? 'dark' : 'light'
}

function applyTheme(choice) {
  document.documentElement.dataset.theme = resolveTheme(choice)
  // The browser colours its own chrome from this meta tag. Read the value from
  // the palette, so styles.css stays the only place that names a colour.
  const background = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
  if (background) byId('theme-color')?.setAttribute('content', background)
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue
    if (key === 'class') node.className = value
    else if (key === 'text') node.textContent = value
    else if (value === true) node.setAttribute(key, '')
    else node.setAttribute(key, String(value))
  }
  for (const child of [].concat(children)) {
    if (child) node.append(child)
  }
  return node
}

function timeZone() {
  return ui.data?.watcher?.timeZone || FALLBACK_TIME_ZONE
}

function intl(options) {
  const key = `${timeZone()}|${JSON.stringify(options)}`
  let formatter = formatters.get(key)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', { timeZone: timeZone(), ...options })
    formatters.set(key, formatter)
  }
  return formatter
}

function formatClock(seconds) {
  return intl({ hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(seconds * 1000))
}

function formatTimeRange(start, end) {
  return `${formatClock(start)}–${formatClock(end)}`
}

function formatDay(seconds) {
  const parts = intl({ weekday: 'short', day: 'numeric', month: 'short' }).formatToParts(new Date(seconds * 1000))
  const value = (type) => parts.find((part) => part.type === type)?.value ?? ''
  return `${value('weekday')} ${value('day')} ${value('month')}`.replace(/\s+/g, ' ').trim()
}

function formatMoment(start, end) {
  return `${formatDay(start)} · ${formatTimeRange(start, end)}`
}

function formatLongDate(milliseconds) {
  const parts = intl({ day: 'numeric', month: 'short', year: 'numeric' }).formatToParts(new Date(milliseconds))
  const value = (type) => parts.find((part) => part.type === type)?.value ?? ''
  return `${value('day')} ${value('month')} ${value('year')}`.replace(/\s+/g, ' ').trim()
}

function dayKey(seconds) {
  return intl({ year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(seconds * 1000))
    .replaceAll('/', '-')
}

function relative(milliseconds) {
  const seconds = Math.max(0, Math.round((Date.now() - milliseconds) / 1000))
  if (seconds < 10) return 'just now'
  if (seconds < 60) return `${seconds} s ago`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  return `${Math.round(hours / 24)} d ago`
}

function pollLabel(seconds) {
  if (seconds < 60) return `${seconds} seconds`
  const minutes = seconds / 60
  return minutes === 1 ? '1 minute' : `${minutes} minutes`
}

function safeServerBase(value) {
  const raw = String(value ?? '').trim() || 'https://ntfy.sh'
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'https://ntfy.sh'
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
  } catch {
    return 'https://ntfy.sh'
  }
}

function randomId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
  return `t-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

function randomTopic() {
  const bytes = new Uint32Array(1)
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes)
  else bytes[0] = Math.floor(Math.random() * 2 ** 32)
  return `zermelo-alert-${bytes[0].toString(36).padStart(7, '0').slice(0, 7)}`
}

async function api(path, { method = 'GET', body } = {}) {
  const response = await fetch(path, {
    method,
    headers:
      body === undefined
        ? { Accept: 'application/json' }
        : { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

  let payload = null
  try {
    payload = await response.json()
  } catch {
    payload = null
  }

  if (!response.ok) throw new Error(payload?.error ?? `The app returned HTTP ${response.status}.`)
  return payload
}

function showToast(message, tone = 'info') {
  const toast = byId('toast')
  toast.textContent = message
  toast.className = tone === 'danger' ? 'toast danger' : 'toast'
  toast.hidden = false
  clearTimeout(ui.toastTimer)
  ui.toastTimer = setTimeout(() => {
    toast.hidden = true
  }, 5000)
}

function showError(node, message) {
  node.textContent = message
  node.hidden = false
}

function hideError(node) {
  node.hidden = true
  node.textContent = ''
}

async function withBusy(button, label, task) {
  const original = button.textContent
  button.disabled = true
  button.textContent = label
  try {
    return await task()
  } finally {
    button.disabled = false
    button.textContent = original
  }
}

function emptyState(message) {
  return el('p', { class: 'empty', text: message })
}

function accountLabel(account) {
  return account?.label || account?.connection?.userName || account?.connection?.school || 'Zermelo'
}

function connectedAccounts(data = ui.data) {
  return (data?.accounts ?? []).filter((account) => account.connection?.connected)
}

function selectedAccounts(data = ui.data) {
  const accounts = data?.accounts ?? []
  if (ui.accountId === 'all') return accounts
  return accounts.filter((account) => account.id === ui.accountId)
}

function render() {
  const data = ui.data
  if (!data) return
  renderStatus(data)
  renderAccountSelect(data)
  renderAccounts(data)
  renderConnectForm(data)
  renderTargets(data)
  renderWatcher(data)
  renderDigest(data)
  renderSchedule(data)
  renderHistory(data)
  renderUpdate()
  renderStartup()
}

function renderStatus(data) {
  const pill = byId('status-pill')
  const accounts = connectedAccounts(data)
  const targets = data.notifications?.targets ?? []
  const warningsOn = targets.some(
    (target) =>
      target.enabled === true &&
      target.topic &&
      EVENT_KINDS.some((kind) => target.events?.[kind] === true),
  )
  const failed = (data.accounts ?? []).some((account) => account.lastError)

  let label = 'Not connected'
  let tone = ''
  if (accounts.length > 0) {
    if (failed) {
      label = 'Check failed'
      tone = 'danger'
    } else if (!warningsOn) {
      label = 'Watching · warnings off'
      tone = 'warn'
    } else {
      label = accounts.length === 1 ? 'Watching for updates' : `Watching ${accounts.length} accounts`
      tone = 'ok'
    }
  }

  pill.className = tone ? `pill ${tone}` : 'pill'
  pill.textContent = label
}

function renderAccountSelect(data) {
  const picker = byId('account-picker')
  const select = byId('account-select')
  const accounts = data.accounts ?? []
  picker.hidden = accounts.length === 0
  select.replaceChildren()
  if (accounts.length === 0) return

  select.append(el('option', { value: 'all', text: 'All accounts' }))
  for (const account of accounts) {
    select.append(el('option', { value: account.id, text: accountLabel(account) }))
  }

  if (ui.accountId !== 'all' && !accounts.some((account) => account.id === ui.accountId)) {
    ui.accountId = 'all'
  }
  select.value = ui.accountId
}

function renderAccounts(data) {
  const list = byId('accounts-list')
  const accounts = data.accounts ?? []
  list.replaceChildren()
  byId('accounts-empty').hidden = accounts.length > 0 || ui.showConnectForm

  for (const account of accounts) {
    const row = el('div', { class: 'account-row' })
    const head = el('div', { class: 'account-head' })
    head.append(el('strong', { class: 'account-name', text: accountLabel(account) }))

    const connection = account.connection ?? {}
    let statusText = connection.isStudent ? 'student' : 'connected'
    let statusTone = 'ok'
    if (connection.status === 'expired') {
      statusText = 'link expired'
      statusTone = 'danger'
    } else if (connection.status === 'expiring') {
      statusText = 'link expires soon'
      statusTone = 'warn'
    }
    head.append(el('span', { class: `tag ${statusTone}`, text: statusText }))
    row.append(head)

    const meta = [connection.host || connection.school]
    if (connection.expiresAt) meta.push(`valid until ${formatLongDate(connection.expiresAt * 1000)}`)
    row.append(el('p', { class: 'meta', text: meta.filter(Boolean).join(' · ') }))

    if (connection.status === 'expired' || connection.status === 'expiring') {
      row.append(
        el('p', {
          class: connection.status === 'expired' ? 'hint danger' : 'hint warn',
          text:
            connection.status === 'expired'
              ? 'This link has expired, so checks stopped. Reconnect with a new link code from the portal.'
              : 'This link expires within two weeks. Reconnect with a new link code when convenient.',
        }),
      )
    }

    if (account.lastError) {
      row.append(el('p', { class: 'hint danger', text: account.lastError.message }))
    }

    const actions = el('div', { class: 'account-actions' })
    const reconnect = el('button', { class: 'btn subtle small', type: 'button', text: 'Reconnect' })
    reconnect.addEventListener('click', () => {
      ui.showConnectForm = true
      ui.reconnectId = account.id
      byId('school').value = connection.school || ''
      byId('account-label').value = accountLabel(account)
      byId('code').value = ''
      hideError(byId('connect-error'))
      renderConnectForm(ui.data)
      byId('code').focus()
    })
    const remove = el('button', { class: 'btn subtle small danger-text', type: 'button', text: 'Remove' })
    remove.addEventListener('click', async () => {
      if (!window.confirm(`Remove ${accountLabel(account)} and its warning history?`)) return
      try {
        const result = await api(`/api/accounts/${encodeURIComponent(account.id)}`, { method: 'DELETE' })
        ui.data = result.state
        if (ui.accountId === account.id) ui.accountId = 'all'
        localStorage.setItem('zermelo-account', ui.accountId)
        render()
        showToast(`${accountLabel(account)} removed.`)
      } catch (error) {
        showToast(error.message, 'danger')
      }
    })
    actions.append(reconnect, remove)
    row.append(actions)
    list.append(row)
  }
}

function renderConnectForm(data) {
  const form = byId('connect-form')
  form.hidden = !ui.showConnectForm
  byId('add-account-button').hidden = ui.showConnectForm
  if (!ui.showConnectForm) return
  updatePortalLink()
  byId('connect-button').textContent = ui.reconnectId ? 'Reconnect' : 'Connect Zermelo'
  byId('account-label').hidden = Boolean(ui.reconnectId)
  void data
}

function portalHref(value) {
  let name = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[/?#].*$/, '')

  if (name.endsWith('.zportal.nl')) name = name.slice(0, -'.zportal.nl'.length)
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) return null
  return `https://${name}.zportal.nl/main/#connectionsModule-connectApp`
}

function updatePortalLink() {
  const link = byId('portal-link')
  const href = portalHref(byId('school').value)
  if (!href) {
    link.hidden = true
    link.removeAttribute('href')
    return
  }
  link.href = href
  link.hidden = false
}

function targetNode(target, accounts) {
  const card = el('div', { class: 'target-card' })
  card.dataset.target = target.id

  const head = el('div', { class: 'target-head' })
  const label = el('input', {
    class: 'target-label',
    type: 'text',
    'data-field': 'label',
    maxlength: '40',
    'aria-label': 'Destination name',
    placeholder: 'My phone',
  })
  label.value = target.label ?? ''
  head.append(label)

  const toggle = el('label', { class: 'switch compact' })
  const enabled = el('input', { type: 'checkbox', 'data-field': 'enabled' })
  enabled.checked = target.enabled === true
  toggle.append(enabled, el('span', { class: 'switch-track', 'aria-hidden': 'true' }), el('span', { text: 'On' }))
  head.append(toggle)

  const remove = el('button', { class: 'btn subtle small danger-text', type: 'button', 'data-action': 'remove', text: 'Remove' })
  head.append(remove)
  card.append(head)

  const topicRow = el('div', { class: 'target-topic-row' })
  const topic = el('input', { type: 'text', 'data-field': 'topic', placeholder: 'zermelo-alert-4f8c1a', 'aria-label': 'ntfy topic' })
  topic.value = target.topic ?? ''
  const generate = el('button', { class: 'btn subtle small', type: 'button', 'data-action': 'generate', text: 'Generate' })
  topicRow.append(topic, generate)
  card.append(field('ntfy topic', topicRow))

  const server = el('input', { type: 'url', 'data-field': 'server', placeholder: 'https://ntfy.sh', 'aria-label': 'ntfy server' })
  server.value = target.server ?? 'https://ntfy.sh'
  card.append(field('ntfy server', server))

  const events = el('fieldset', { class: 'events target-events' })
  events.append(el('legend', { text: 'Send me' }))
  for (const kind of EVENT_KINDS) {
    const check = el('input', { type: 'checkbox', 'data-event': kind })
    check.checked = target.events?.[kind] === true
    events.append(el('label', { class: 'check' }, [check, document.createTextNode(` ${EVENT_LABELS[kind]}`)]))
  }
  card.append(events)

  const routing = el('fieldset', { class: 'events target-events target-routing' })
  routing.append(el('legend', { text: 'Accounts' }))
  const allAccounts = el('label', { class: 'check' })
  const allCheck = el('input', { type: 'checkbox', 'data-account': 'all' })
  const allSelected = target.accounts === 'all'
  allCheck.checked = allSelected
  allAccounts.append(allCheck, document.createTextNode(' All accounts'))
  routing.append(allAccounts)

  const accountChecks = []
  for (const account of accounts) {
    const option = el('label', { class: 'check' })
    const check = el('input', { type: 'checkbox', 'data-account': account.id })
    check.checked = allSelected || (target.accounts ?? []).includes(account.id)
    check.disabled = allSelected
    accountChecks.push(check)
    option.append(check, document.createTextNode(` ${accountLabel(account)}`))
    routing.append(option)
  }

  allCheck.addEventListener('change', () => {
    for (const check of accountChecks) {
      check.disabled = allCheck.checked
      check.checked = allCheck.checked
    }
    markDirty()
  })
  card.append(routing)

  const options = el('div', { class: 'target-options' })
  const priority = el('select', { 'data-field': 'priority' })
  for (const value of [1, 2, 3, 4, 5]) {
    priority.append(el('option', { value: String(value), text: value === 4 ? '4 · normal' : String(value) }))
  }
  priority.value = String(target.priority ?? 4)
  options.append(field('Priority', priority))

  const template = el('select', { 'data-field': 'template' })
  template.append(el('option', { value: 'detailed', text: 'Detailed' }), el('option', { value: 'compact', text: 'Compact' }))
  template.value = target.template ?? 'detailed'
  options.append(field('Message', template))

  const language = el('select', { 'data-field': 'language' })
  language.append(el('option', { value: 'en', text: 'English' }), el('option', { value: 'nl', text: 'Nederlands' }))
  language.value = target.language ?? 'en'
  options.append(field('Language', language))
  card.append(options)

  const quiet = el('div', { class: 'target-quiet' })
  const quietSwitch = el('label', { class: 'switch compact' })
  const quietEnabled = el('input', { type: 'checkbox', 'data-field': 'quiet-enabled' })
  quietEnabled.checked = target.quietHours?.enabled === true
  quietSwitch.append(
    quietEnabled,
    el('span', { class: 'switch-track', 'aria-hidden': 'true' }),
    el('span', { text: 'Quiet hours' }),
  )
  quiet.append(quietSwitch)
  const start = el('input', { type: 'time', 'data-field': 'quiet-start', 'aria-label': 'Quiet hours start' })
  start.value = target.quietHours?.start ?? '22:00'
  const end = el('input', { type: 'time', 'data-field': 'quiet-end', 'aria-label': 'Quiet hours end' })
  end.value = target.quietHours?.end ?? '07:00'
  quiet.append(start, el('span', { class: 'meta', text: 'to' }), end)
  card.append(quiet)

  const actions = el('div', { class: 'target-actions' })
  const test = el('button', { class: 'btn subtle small', type: 'button', 'data-action': 'test', text: 'Send test' })
  actions.append(test)
  const preview = el('a', {
    class: 'meta',
    href: 'https://docs.ntfy.sh/',
    target: '_blank',
    rel: 'noopener noreferrer',
    text: 'How ntfy works',
  })
  actions.append(preview)
  card.append(actions)

  const updatePreview = () => {
    const value = topic.value.trim()
    if (/^[-_A-Za-z0-9]{1,64}$/.test(value)) {
      preview.href = `${safeServerBase(server.value)}/${encodeURIComponent(value)}`
      preview.textContent = 'Preview the topic'
    } else {
      preview.href = 'https://docs.ntfy.sh/'
      preview.textContent = 'How ntfy works'
    }
  }
  updatePreview()

  const markDirty = () => {
    ui.targetsDirty = true
    byId('targets-empty').hidden = true
  }
  card.addEventListener('input', () => {
    markDirty()
    updatePreview()
  })
  card.addEventListener('change', markDirty)

  generate.addEventListener('click', () => {
    topic.value = randomTopic()
    markDirty()
    updatePreview()
    topic.focus()
  })

  remove.addEventListener('click', () => {
    card.remove()
    ui.targetsDirty = true
    byId('targets-empty').hidden = byId('targets-list').children.length > 0
  })

  test.addEventListener('click', () =>
    withBusy(test, 'Sending…', async () => {
      try {
        await api('/api/test-notification', { method: 'POST', body: { target: collectTarget(card) } })
        showToast('Test warning sent. Check your phone.')
      } catch (error) {
        showToast(error.message, 'danger')
      }
    }),
  )

  return card
}

function field(label, control) {
  const wrap = el('label', { class: 'field' })
  wrap.append(el('span', { text: label }), control)
  return wrap
}

function collectTarget(card) {
  const get = (name) => card.querySelector(`[data-field="${name}"]`)
  const value = (name) => get(name)?.value?.trim?.() ?? ''
  const events = {}
  for (const kind of EVENT_KINDS) {
    events[kind] = card.querySelector(`[data-event="${kind}"]`)?.checked === true
  }
  const allAccounts = card.querySelector('[data-account="all"]')?.checked === true
  const chosenAccounts = [...card.querySelectorAll('[data-account]')]
    .filter((check) => check.dataset.account !== 'all' && check.checked)
    .map((check) => check.dataset.account)

  return {
    id: card.dataset.target,
    label: value('label') || 'Phone',
    enabled: get('enabled')?.checked === true,
    topic: value('topic'),
    server: value('server') || 'https://ntfy.sh',
    events,
    accounts: allAccounts ? 'all' : chosenAccounts,
    priority: Number(get('priority')?.value ?? 4),
    quietHours: {
      enabled: get('quiet-enabled')?.checked === true,
      start: get('quiet-start')?.value || '22:00',
      end: get('quiet-end')?.value || '07:00',
    },
    language: get('language')?.value === 'nl' ? 'nl' : 'en',
    template: get('template')?.value === 'compact' ? 'compact' : 'detailed',
  }
}

function renderTargets(data) {
  if (ui.targetsDirty) return
  const list = byId('targets-list')
  const targets = data.notifications?.targets ?? []
  list.replaceChildren()
  byId('targets-empty').hidden = targets.length > 0
  for (const target of targets) {
    list.append(targetNode(target, data.accounts ?? []))
  }
}

function newTarget() {
  return {
    id: randomId(),
    label: 'My phone',
    enabled: true,
    topic: randomTopic(),
    server: 'https://ntfy.sh',
    events: {
      cancelled: true,
      removed: true,
      added: true,
      time: true,
      room: true,
      teacher: true,
      group: true,
      content: false,
    },
    accounts: 'all',
    priority: 4,
    quietHours: { enabled: false, start: '22:00', end: '07:00' },
    language: 'en',
    template: 'detailed',
  }
}

function renderWatcher(data) {
  const seconds = data.watcher.pollSeconds
  const lastCheck = (data.accounts ?? [])
    .map((account) => account.lastCheckAt)
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => b - a)[0]
  byId('poll-every').textContent = `every ${pollLabel(seconds)}`
  byId('last-check').textContent = lastCheck ? relative(lastCheck) : 'not yet'
  byId('warning-count').textContent = String(data.stats?.warningsSent ?? 0)
  byId('check-button').disabled = (data.accounts ?? []).length === 0 || data.watcher.checking
  byId('watch-study').checked = data.watcher.includeStudyHours !== false

  const select = byId('poll-interval')
  if (select.options.length === 0) {
    for (const option of POLL_OPTIONS) select.append(el('option', { value: String(option), text: pollLabel(option) }))
  }
  if (![...select.options].some((option) => Number(option.value) === seconds)) {
    select.append(el('option', { value: String(seconds), text: pollLabel(seconds) }))
  }
  if (document.activeElement !== select) select.value = String(seconds)

  const error = byId('watch-error')
  const failed = (data.accounts ?? []).find((account) => account.lastError)
  if (failed) showError(error, `${accountLabel(failed)}: ${failed.lastError.message}`)
  else hideError(error)
}

function renderDigest(data) {
  const digest = data.digest ?? {}
  if (document.activeElement !== byId('digest-enabled')) {
    byId('digest-enabled').checked = digest.enabled === true
  }
  if (document.activeElement !== byId('digest-time')) {
    byId('digest-time').value = digest.time ?? '07:30'
  }
  byId('digest-status').textContent = digest.lastSentDate
    ? `Last summary sent for ${digest.lastSentDate}.`
    : 'No summary sent yet.'
  const error = byId('digest-error')
  if (digest.lastError) showError(error, digest.lastError)
  else hideError(error)
}

function renderSchedule(data) {
  const container = byId('schedule')
  container.replaceChildren()
  const accounts = selectedAccounts(data)
  byId('schedule-note').hidden = accounts.length === 0

  if (accounts.length === 0) {
    container.append(emptyState('Add a Zermelo account to see the timetable.'))
    byId('schedule-range').textContent = ''
    return
  }

  const rows = []
  for (const account of accounts) {
    for (const lesson of account.lessons ?? []) {
      rows.push({ lesson, account })
    }
  }
  rows.sort((a, b) => a.lesson.start - b.lesson.start)
  if (rows.length === 0) {
    container.append(emptyState('No lessons in the next two weeks.'))
    byId('schedule-range').textContent = ''
    return
  }

  byId('schedule-range').textContent = `${formatDay(rows[0].lesson.start)} – ${formatDay(rows.at(-1).lesson.start)}`
  const byDay = new Map()
  for (const row of rows) {
    const key = dayKey(row.lesson.start)
    if (!byDay.has(key)) byDay.set(key, [])
    byDay.get(key).push(row)
  }

  for (const [key, entries] of byDay) {
    const day = el('div', { class: 'schedule-day' })
    day.append(el('h3', { class: 'day-title', text: entries[0] ? formatDay(entries[0].lesson.start) : key }))
    for (const { lesson, account } of entries) {
      const row = el('div', { class: `lesson${lesson.cancelled ? ' cancelled' : ''}` })
      const time = el('div', { class: 'lesson-time', text: formatTimeRange(lesson.start, lesson.end) })
      const body = el('div', { class: 'lesson-body' })
      const title = el('div', { class: 'lesson-subject' })
      title.append(document.createTextNode(lesson.subject || 'Lesson'))
      if (accounts.length > 1) title.append(el('span', { class: 'lesson-account', text: accountLabel(account) }))
      if (lesson.cancelled) title.append(el('span', { class: 'tag danger', text: 'cancelled' }))
      body.append(title)
      const meta = [lesson.teachers?.join(', '), lesson.locations?.join(', '), lesson.groups?.join(', ')]
        .filter(Boolean)
        .join(' · ')
      if (meta) body.append(el('div', { class: 'lesson-meta', text: meta }))
      if (lesson.changeDescription || lesson.schedulerRemark) {
        body.append(el('div', { class: 'lesson-note', text: lesson.changeDescription || lesson.schedulerRemark }))
      }
      row.append(time, body)
      day.append(row)
    }
    container.append(day)
  }
}

function renderHistory(data) {
  const list = byId('history')
  list.replaceChildren()
  const accounts = selectedAccounts(data)
  const rows = []
  for (const account of accounts) {
    for (const alert of account.alerts ?? []) rows.push({ alert, account })
  }
  rows.sort((a, b) => b.alert.at - a.alert.at)
  if (rows.length === 0) {
    list.append(el('li', { class: 'empty-item' }, [emptyState('No warnings yet.')]))
    return
  }

  for (const { alert, account } of rows.slice(0, 30)) {
    const item = el('li', { class: 'history-item' })
    const title = el('div', { class: 'history-title', text: alert.title || 'Timetable change' })
    const meta = el('div', { class: 'history-meta' })
    meta.append(document.createTextNode(`${accountLabel(account)} · ${relative(alert.at)}`))
    const lesson = alert.lesson
    if (lesson?.start) meta.append(document.createTextNode(` · ${formatMoment(lesson.start, lesson.end)}`))
    item.append(title, meta)

    const events = el('div', { class: 'history-events' })
    for (const event of alert.events ?? []) {
      events.append(
        el('span', {
          class: 'history-event',
          text: event.text ? `${event.label}: ${event.text}` : event.label,
        }),
      )
    }
    if (events.children.length > 0) item.append(events)

    const deliveries = Object.entries(alert.deliveries ?? {})
    if (deliveries.length > 0) {
      const chips = el('div', { class: 'history-deliveries' })
      for (const [targetId, entry] of deliveries) {
        const target = (data.notifications?.targets ?? []).find((candidate) => candidate.id === targetId)
        const label = target?.label || 'Destination'
        const text = entry.delivered ? `${label}: sent` : `${label}: ${entry.error || 'not sent'}`
        chips.append(el('span', { class: `chip ${entry.delivered ? 'ok' : 'danger'}`, text }))
      }
      item.append(chips)
    } else if (alert.error) {
      item.append(el('div', { class: 'history-deliveries' }, [el('span', { class: 'chip danger', text: alert.error })]))
    }

    list.append(item)
  }
}

function renderUpdate() {
  const info = ui.update
  const version = byId('app-version')
  const status = byId('app-status')
  const button = byId('update-button')
  const detail = byId('update-detail')
  const manual = byId('update-manual')
  const errorBox = byId('update-error')

  if (!info) {
    version.textContent = 'Version …'
    status.textContent = ui.updateError ? 'could not check' : ui.updateChecked ? 'up to date' : 'Checking for updates…'
    button.hidden = true
    detail.hidden = true
    if (ui.updateError) showError(errorBox, ui.updateError)
    else hideError(errorBox)
    return
  }

  hideError(errorBox)
  version.textContent = `Version ${info.currentVersion}`
  const canInstall =
    info.updateAvailable === true && info.canUpdate === true && Boolean(info.setupDownloadUrl)
  manual.hidden = canInstall || !info.updateAvailable

  if (ui.updating) {
    status.textContent = 'updating…'
    button.hidden = true
    detail.hidden = false
    detail.textContent = 'Zermelo Alert is restarting. The dashboard reopens when it is ready.'
    return
  }

  if (info.updateAvailable) {
    status.textContent = `update available (${info.latestVersion ?? info.latestTag ?? ''})`
    button.hidden = !canInstall
    detail.hidden = !canInstall
    const notes = info.releaseNotes ? ` ${info.releaseNotes.slice(0, 240)}` : ''
    detail.textContent = `You have ${info.currentVersion}. Version ${info.latestVersion} is available.${notes}`
    return
  }

  status.textContent = info.latestVersion ? `up to date (${info.latestVersion})` : 'up to date'
  button.hidden = true
  detail.hidden = true
}

function renderStartup() {
  const checkbox = byId('startup-enabled')
  const status = byId('startup-status')
  const errorBox = byId('startup-error')
  const info = ui.startup
  if (!info) {
    checkbox.disabled = true
    status.textContent = 'Checking…'
    return
  }
  checkbox.disabled = info.supported === false
  checkbox.checked = info.enabled === true
  status.textContent = info.supported === false ? info.error || 'Not supported on this computer.' : info.detail || ''
  if (info.error) showError(errorBox, info.error)
  else hideError(errorBox)
}

async function load({ quiet = false } = {}) {
  try {
    const data = await api('/api/state')
    ui.data = data
    if (ui.accountId !== 'all' && !(data.accounts ?? []).some((account) => account.id === ui.accountId)) {
      ui.accountId = 'all'
      localStorage.setItem('zermelo-account', ui.accountId)
    }
    render()
  } catch (error) {
    if (!quiet) showToast(error.message, 'danger')
  }
}

async function loadUpdate() {
  try {
    ui.update = await api('/api/update')
    ui.updateError = null
  } catch (error) {
    ui.update = null
    ui.updateError = error.message
  }
  ui.updateChecked = true
  renderUpdate()
}

async function loadStartup() {
  try {
    ui.startup = await api('/api/startup')
  } catch (error) {
    ui.startup = { supported: false, enabled: false, error: error.message }
  }
  renderStartup()
}

async function saveSettings(body, message) {
  const result = await api('/api/settings', { method: 'PATCH', body })
  ui.data = result.state
  render()
  if (message) showToast(message)
}

function wireEvents() {
  const themeSelect = byId('theme-select')
  themeSelect.value = themeChoice()
  applyTheme(themeSelect.value)
  themeSelect.addEventListener('change', () => {
    const choice = themeSelect.value
    try {
      localStorage.setItem(THEME_KEY, choice)
    } catch {
      // A browser that blocks storage still gets the theme for this page.
    }
    applyTheme(choice)
    showToast(
      choice === 'system'
        ? 'Theme follows the system.'
        : `${choice === 'dark' ? 'Dark' : 'Light'} theme on.`,
    )
  })

  // While the choice is "Automatic", follow the system when it switches. The
  // select is the live choice: storage may be blocked, and it may not persist.
  darkQuery.addEventListener('change', () => {
    if (themeSelect.value === 'system') applyTheme('system')
  })

  byId('account-select').addEventListener('change', (event) => {
    ui.accountId = event.target.value
    localStorage.setItem('zermelo-account', ui.accountId)
    renderSchedule(ui.data)
    renderHistory(ui.data)
  })

  byId('add-account-button').addEventListener('click', () => {
    ui.showConnectForm = true
    ui.reconnectId = null
    byId('account-label').value = ''
    byId('school').value = ''
    byId('code').value = ''
    hideError(byId('connect-error'))
    renderAccounts(ui.data)
    renderConnectForm(ui.data)
    byId('school').focus()
  })

  byId('connect-cancel').addEventListener('click', () => {
    ui.showConnectForm = false
    ui.reconnectId = null
    byId('code').value = ''
    hideError(byId('connect-error'))
    renderAccounts(ui.data)
    renderConnectForm(ui.data)
  })

  byId('school').addEventListener('input', updatePortalLink)

  byId('connect-form').addEventListener('submit', async (event) => {
    event.preventDefault()
    const errorBox = byId('connect-error')
    hideError(errorBox)
    const body = {
      school: byId('school').value.trim(),
      code: byId('code').value.trim(),
    }
    if (ui.reconnectId) body.accountId = ui.reconnectId
    else body.label = byId('account-label').value.trim()

    await withBusy(byId('connect-button'), ui.reconnectId ? 'Reconnecting…' : 'Connecting…', async () => {
      try {
        const result = await api('/api/accounts', { method: 'POST', body })
        ui.data = result.state
        ui.accountId = result.accountId
        localStorage.setItem('zermelo-account', ui.accountId)
        ui.showConnectForm = false
        ui.reconnectId = null
        byId('code').value = ''
        render()
        showToast(
          result.check?.ok === false
            ? `Linked, but the first check failed: ${result.check.error ?? 'unknown error'}`
            : 'Zermelo account linked.',
          result.check?.ok === false ? 'danger' : 'info',
        )
      } catch (error) {
        showError(errorBox, error.message)
      }
    })
  })

  byId('add-target-button').addEventListener('click', () => {
    const target = newTarget()
    byId('targets-list').append(targetNode(target, ui.data?.accounts ?? []))
    ui.targetsDirty = true
    byId('targets-empty').hidden = true
  })

  byId('targets-form').addEventListener('submit', async (event) => {
    event.preventDefault()
    const errorBox = byId('targets-error')
    hideError(errorBox)
    const targets = [...byId('targets-list').querySelectorAll('[data-target]')].map(collectTarget)
    await withBusy(byId('save-targets-button'), 'Saving…', async () => {
      try {
        const result = await api('/api/settings', {
          method: 'PATCH',
          body: { notifications: { targets } },
        })
        ui.data = result.state
        ui.targetsDirty = false
        render()
        showToast('Push destinations saved.')
      } catch (error) {
        showError(errorBox, error.message)
      }
    })
  })

  byId('poll-interval').addEventListener('change', async (event) => {
    try {
      await saveSettings({ watcher: { pollSeconds: Number(event.target.value) } }, 'Check interval saved.')
    } catch (error) {
      showToast(error.message, 'danger')
    }
  })

  byId('watch-study').addEventListener('change', async (event) => {
    try {
      await saveSettings(
        { watcher: { includeStudyHours: event.target.checked } },
        event.target.checked ? 'Watching self-study and choice hours.' : 'Self-study and choice hours ignored.',
      )
    } catch (error) {
      showToast(error.message, 'danger')
    }
  })

  byId('digest-enabled').addEventListener('change', async () => {
    try {
      await saveSettings(
        { digest: { enabled: byId('digest-enabled').checked, time: byId('digest-time').value || '07:30' } },
        byId('digest-enabled').checked ? 'Daily summary on.' : 'Daily summary off.',
      )
    } catch (error) {
      showToast(error.message, 'danger')
    }
  })

  byId('digest-time').addEventListener('change', async () => {
    try {
      await saveSettings({
        digest: { enabled: byId('digest-enabled').checked, time: byId('digest-time').value || '07:30' },
      })
    } catch (error) {
      showToast(error.message, 'danger')
    }
  })

  byId('check-button').addEventListener('click', () =>
    withBusy(byId('check-button'), 'Checking…', async () => {
      try {
        const result = await api('/api/check', { method: 'POST' })
        if (result.state) {
          ui.data = result.state
          render()
        }
        if (result.ok) {
          showToast(
            result.alerts === 0 ? 'Checked. No new updates.' : `Checked. ${result.alerts} update${result.alerts === 1 ? '' : 's'} found.`,
          )
        } else {
          showToast(result.error ?? 'The check failed.', 'danger')
        }
      } catch (error) {
        showToast(error.message, 'danger')
      }
    }),
  )

  byId('update-check-button').addEventListener('click', () => {
    if (!ui.updating) loadUpdate()
  })

  byId('update-button').addEventListener('click', async () => {
    if (
      !window.confirm(
        'Update Zermelo Alert now? The app restarts and the dashboard closes for a moment. Your Zermelo link, settings and warning history are kept.',
      )
    ) {
      return
    }

    const errorBox = byId('update-error')
    hideError(errorBox)
    await withBusy(byId('update-button'), 'Starting…', async () => {
      try {
        await api('/api/update', { method: 'POST', body: { confirm: true } })
        ui.updating = true
        renderUpdate()
        showToast('Updating Zermelo Alert. The dashboard reopens when the app is ready.')
      } catch (error) {
        showError(errorBox, error.message)
      }
    })
  })

  byId('startup-enabled').addEventListener('change', async () => {
    const checkbox = byId('startup-enabled')
    const wanted = checkbox.checked
    checkbox.disabled = true
    try {
      const result = await api('/api/startup', { method: 'POST', body: { enabled: wanted } })
      ui.startup = result
      renderStartup()
      if (result.error) showToast(result.error, 'danger')
      else showToast(wanted ? 'Zermelo Alert will start when you sign in.' : 'Start at login turned off.')
    } catch (error) {
      checkbox.checked = !wanted
      showToast(error.message, 'danger')
    } finally {
      checkbox.disabled = false
    }
  })

  byId('stop-button').addEventListener('click', async () => {
    if (!window.confirm('Stop Zermelo Alert? Warnings pause until you start it again.')) return
    try {
      await api('/api/stop', { method: 'POST' })
      const pill = byId('status-pill')
      pill.className = 'pill'
      pill.textContent = 'Stopped'
      showToast('Zermelo Alert stopped. Start it again the same way you started it.')
    } catch (error) {
      showToast(error.message, 'danger')
    }
  })

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') load()
  })
}

wireEvents()
load({ quiet: false })
loadUpdate()
loadStartup()
setInterval(() => {
  if (document.visibilityState === 'visible') load()
}, REFRESH_MS)
