const REFRESH_MS = 15_000
const FALLBACK_TIME_ZONE = 'Europe/Amsterdam'
const EVENT_KINDS = ['cancelled', 'removed', 'time', 'room', 'teacher', 'group']
const POLL_OPTIONS = [30, 60, 120, 300, 600]

const ui = {
  data: null,
  toastTimer: null,
  showConnectForm: false,
  notifyDirty: false,
  stopped: false,
  update: null,
  updateChecked: false,
  updating: false,
}
const formatters = new Map()

const byId = (id) => document.getElementById(id)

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

function formatLongDate(milliseconds) {
  const parts = intl({ day: 'numeric', month: 'short', year: 'numeric' }).formatToParts(new Date(milliseconds))
  const value = (type) => parts.find((part) => part.type === type)?.value ?? ''
  return `${value('day')} ${value('month')} ${value('year')}`.replace(/\s+/g, ' ').trim()
}

function pollLabel(seconds) {
  if (seconds < 60) return `${seconds} seconds`
  const minutes = seconds / 60
  return minutes === 1 ? '1 minute' : `${minutes} minutes`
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

function setInputValue(input, value) {
  if (document.activeElement === input) return
  if (input.value !== value) input.value = value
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

function render() {
  const data = ui.data
  if (!data) return
  renderStatus(data)
  renderConnection(data)
  renderNotifications(data)
  renderWatcher(data)
  renderSchedule(data)
  renderHistory(data)
  renderUpdate()
}

function renderStatus(data) {
  const pill = byId('status-pill')
  const events = data.notifications.events ?? {}
  const warningsOn =
    data.notifications.enabled && data.notifications.topic && EVENT_KINDS.some((kind) => events[kind] !== false)

  let label = 'Not connected'
  let tone = ''
  if (data.connection.connected) {
    if (data.lastError) {
      label = 'Check failed'
      tone = 'danger'
    } else if (!warningsOn) {
      label = 'Watching · warnings off'
      tone = 'warn'
    } else {
      label = 'Watching for updates'
      tone = 'ok'
    }
  }

  pill.className = tone ? `pill ${tone}` : 'pill'
  pill.textContent = label
}

function renderConnection(data) {
  const connection = data.connection
  const showForm = !connection.connected || ui.showConnectForm

  byId('connect-form').hidden = !showForm
  byId('connection-connected').hidden = !connection.connected
  byId('reconnect-button').hidden = !connection.connected || ui.showConnectForm
  if (showForm) updatePortalLink()

  if (!connection.connected) return

  const role = connection.isStudent ? 'student' : null
  const who = connection.userName ? `Linked as ${connection.userName}` : 'Linked to Zermelo'
  byId('connection-who').textContent = role ? `${who} · ${role}` : who
  const bits = [connection.host]
  if (connection.expiresAt) bits.push(`link valid until ${formatLongDate(connection.expiresAt * 1000)}`)
  byId('connection-meta').textContent = bits.join(' · ')

  const note = byId('connection-expiring')
  if (connection.status === 'expired') {
    note.hidden = false
    note.className = 'hint danger'
    note.textContent =
      'This link has expired, so checks stopped. Generate a new code in the portal (Koppelingen → Koppel App) and connect again.'
  } else if (connection.status === 'expiring') {
    note.hidden = false
    note.className = 'hint warn'
    note.textContent =
      'This link expires within two weeks. Generate a new code in the portal (Koppelingen → Koppel App) and connect again.'
  } else {
    note.hidden = true
  }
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

function renderNotifications(data) {
  const notifications = data.notifications

  // A background refresh must not overwrite edits that have not been saved yet.
  if (!ui.notifyDirty) {
    byId('notify-enabled').checked = notifications.enabled === true
    setInputValue(byId('notify-topic'), notifications.topic ?? '')
    setInputValue(byId('notify-server'), notifications.baseUrl ?? 'https://ntfy.sh')

    const events = notifications.events ?? {}
    for (const kind of EVENT_KINDS) {
      byId(`event-${kind}`).checked = events[kind] !== false
    }
    byId('watch-study').checked = data.watcher.includeStudyHours !== false
  }

  updateNtfyLink()
}

function updateNtfyLink() {
  const topic = byId('notify-topic').value.trim()
  const link = byId('ntfy-link')
  if (/^[-_A-Za-z0-9]{1,64}$/.test(topic)) {
    link.href = `${safeServerBase(byId('notify-server').value)}/${encodeURIComponent(topic)}`
    link.textContent = 'Preview the topic'
  } else {
    link.href = 'https://docs.ntfy.sh/'
    link.textContent = 'How ntfy works'
  }
}

function renderWatcher(data) {
  const seconds = data.watcher.pollSeconds
  byId('poll-every').textContent = `every ${pollLabel(seconds)}`
  byId('last-check').textContent = data.lastCheckAt ? relative(data.lastCheckAt) : 'not yet'
  byId('warning-count').textContent = String(data.stats?.warningsSent ?? 0)
  byId('check-button').disabled = !data.connection.connected || data.watcher.checking

  const select = byId('poll-interval')
  if (![...select.options].some((option) => Number(option.value) === seconds)) {
    select.append(el('option', { value: String(seconds), text: pollLabel(seconds) }))
  }
  if (document.activeElement !== select) select.value = String(seconds)

  const error = byId('watch-error')
  if (data.lastError) showError(error, data.lastError.message)
  else hideError(error)
}

function renderUpdate() {
  const info = ui.update
  const version = byId('app-version')
  const status = byId('app-status')
  const button = byId('update-button')
  const detail = byId('update-detail')
  const manual = byId('update-manual')

  if (!info) {
    version.textContent = 'Version …'
    status.textContent = ui.updateChecked ? 'could not check' : 'Checking for updates…'
    button.hidden = true
    detail.hidden = true
    return
  }

  version.textContent = `Version ${info.currentVersion}`
  manual.hidden = info.canUpdate

  if (ui.updating) {
    status.textContent = 'updating…'
    button.hidden = true
    detail.hidden = false
    detail.textContent = 'Zermelo Alert is restarting. The dashboard reopens when it is ready.'
    return
  }

  if (info.updateAvailable) {
    status.textContent = 'update available'
    button.hidden = !info.canUpdate
    detail.hidden = !info.canUpdate
    detail.textContent = info.canUpdate
      ? 'This installs the latest version from GitHub. Your Zermelo link, settings and warning history are kept. The dashboard closes while the app restarts.'
      : ''
  } else {
    status.textContent = 'up to date'
    button.hidden = true
    detail.hidden = false
    detail.textContent = info.latestCommitShort
      ? `You have the latest version (${info.latestCommitShort}).`
      : 'You have the latest version.'
  }
}

async function loadUpdate() {
  const errorBox = byId('update-error')
  hideError(errorBox)
  ui.updateChecked = false
  byId('update-check-button').disabled = true
  try {
    ui.update = await api('/api/update')
    ui.updateChecked = true
    renderUpdate()
  } catch (error) {
    ui.update = null
    ui.updateChecked = true
    renderUpdate()
    byId('update-manual').hidden = false
    showError(errorBox, error.message)
  } finally {
    byId('update-check-button').disabled = false
  }
}

function lessonRow(lesson, nowSeconds) {
  const cancelled = lesson.cancelled === true
  const past = lesson.start < nowSeconds

  const row = el('li', {
    class: `lesson${cancelled ? ' cancelled' : ''}${past && !cancelled ? ' past' : ''}`,
  })

  row.append(
    el('div', { class: 'time' }, [
      el('span', { text: formatClock(lesson.start) }),
      el('span', { text: formatClock(lesson.end) }),
    ]),
  )

  const line = el('div', { class: 'line' }, [el('span', { class: 'subject', text: lesson.subject })])
  if (cancelled) line.append(el('span', { class: 'chip danger', text: 'Cancelled' }))
  else if (lesson.type === 'exam') line.append(el('span', { class: 'chip', text: 'Exam' }))
  else if (lesson.optional) line.append(el('span', { class: 'chip', text: 'Optional' }))

  const body = el('div', { class: 'body' }, [line])
  const details = [lesson.teachers.join(', '), lesson.locations.join(' / '), lesson.groups.join(', ')]
    .filter(Boolean)
    .join(' · ')
  if (details) body.append(el('p', { class: 'detail', text: details }))

  if (cancelled) {
    const reason = lesson.changeDescription ?? lesson.schedulerRemark
    if (reason) body.append(el('p', { class: 'reason', text: reason }))
  }

  row.append(body)
  return row
}

function renderSchedule(data) {
  const container = byId('schedule')
  container.replaceChildren()

  byId('schedule-note').hidden = !data.connection.connected
  byId('schedule-range').textContent = data.connection.connected
    ? `${data.watcher.watchDays} days ahead`
    : ''

  if (!data.connection.connected) {
    container.append(emptyState('Connect Zermelo to see your timetable and watch for cancellations and changes.'))
    return
  }
  if (data.lastError && data.lessons.length === 0) {
    container.append(emptyState(data.lastError.message))
    return
  }

  const nowSeconds = Math.floor(Date.now() / 1000)
  const lessons = data.lessons.filter((lesson) => lesson.end >= nowSeconds)
  if (lessons.length === 0) {
    container.append(emptyState(`No lessons scheduled in the next ${data.watcher.watchDays} days.`))
    return
  }

  const groups = new Map()
  for (const lesson of lessons) {
    const key = dayKey(lesson.start)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(lesson)
  }

  const today = dayKey(nowSeconds)
  const tomorrow = dayKey(nowSeconds + 86_400)

  for (const [key, items] of groups) {
    const prefix = key === today ? 'Today · ' : key === tomorrow ? 'Tomorrow · ' : ''
    const heading = el('h3', { text: `${prefix}${formatDay(items[0].start)}` })
    const list = el('ul', { class: 'lessons' }, items.map((lesson) => lessonRow(lesson, nowSeconds)))
    container.append(el('div', { class: 'day' }, [heading, list]))
  }
}

function renderHistory(data) {
  const list = byId('history')
  list.replaceChildren()

  if (data.alerts.length === 0) {
    list.append(
              el('li', {
          class: 'empty',
          text: data.connection.connected
            ? 'No warnings yet. Cancellations, changes and removals appear here the moment Zermelo reports one.'
            : 'Warnings will appear here once Zermelo is connected.',
        }),
    )
    return
  }

  for (const alert of data.alerts) {
    const meta = el('p', { class: 'history-meta' }, [
      el('span', {
        text: `${formatDay(alert.lesson.start)} · ${formatTimeRange(alert.lesson.start, alert.lesson.end)}`,
      }),
      el('span', {
        class: alert.delivered ? 'chip ok' : 'chip warn',
        text: alert.delivered ? 'Sent' : 'Not sent',
      }),
    ])

    const changes = (alert.events ?? [])
      .filter((event) => event.text)
      .map((event) => el('p', { class: 'history-change', text: `${event.label}: ${event.text}` }))

    list.append(
      el('li', { class: 'history-item' }, [
        el('span', { class: `dot${alert.delivered ? '' : ' muted'}`, 'aria-hidden': 'true' }),
        el('div', {}, [
          el('p', {
            class: 'history-title',
            text: alert.title ?? `${alert.lesson.subject} ${alert.lesson.cancelled ? 'cancelled' : 'changed'}`,
          }),
          meta,
          ...changes,
          alert.error ? el('p', { class: 'history-error', text: alert.error }) : null,
        ]),
        el('time', { text: relative(alert.at) }),
      ]),
    )
  }
}

async function load({ quiet = true } = {}) {
  if (ui.stopped) return
  try {
    ui.data = await api('/api/state')
    if (ui.updating) {
      ui.updating = false
      ui.update = null
      ui.updateChecked = false
      loadUpdate()
    }
    render()
  } catch (error) {
    if (ui.updating) {
      const pill = byId('status-pill')
      pill.className = 'pill warn'
      pill.textContent = 'Updating…'
      return
    }
    if (!quiet) showToast(error.message, 'danger')
    const pill = byId('status-pill')
    pill.className = 'pill danger'
    pill.textContent = 'Cannot reach the app'
  }
}

function wireEvents() {
  byId('school').addEventListener('input', updatePortalLink)

  byId('connect-form').addEventListener('submit', async (event) => {
    event.preventDefault()
    const errorBox = byId('connect-error')
    hideError(errorBox)

    const school = byId('school').value.trim()
    const code = byId('code').value.trim()
    if (!school || !code) {
      showError(errorBox, 'Fill in your school and the link code.')
      return
    }

    await withBusy(byId('connect-button'), 'Connecting…', async () => {
      try {
        const result = await api('/api/connect', {
          method: 'POST',
          body: { school, code },
        })
        ui.data = result.state
        ui.showConnectForm = false
        byId('code').value = ''
        render()

        if (result.check?.ok === false) {
          showToast(`Linked, but the first check failed: ${result.check.error}`, 'danger')
        } else {
          showToast(`Linked as ${result.state.connection.userName ?? 'Zermelo user'}.`)
        }
      } catch (error) {
        showError(errorBox, error.message)
      }
    })
  })

  byId('disconnect-button').addEventListener('click', async () => {
    if (!window.confirm('Disconnect from Zermelo? You need a new link code to reconnect.')) return
    try {
      const result = await api('/api/disconnect', { method: 'POST' })
      ui.data = result.state
      ui.showConnectForm = false
      render()
      showToast('Disconnected from Zermelo.')
    } catch (error) {
      showToast(error.message, 'danger')
    }
  })

  byId('reconnect-button').addEventListener('click', () => {
    const schoolField = byId('school')
    if (!schoolField.value.trim() && ui.data?.connection?.school) schoolField.value = ui.data.connection.school
    ui.showConnectForm = true
    render()
    byId('code').focus()
  })

  const notifyForm = byId('notify-form')
  for (const type of ['input', 'change']) {
    notifyForm.addEventListener(type, () => {
      ui.notifyDirty = true
    })
  }

  notifyForm.addEventListener('submit', async (event) => {
    event.preventDefault()
    const errorBox = byId('notify-error')
    hideError(errorBox)

    try {
      const result = await api('/api/settings', {
        method: 'PATCH',
        body: {
          notifications: {
            enabled: byId('notify-enabled').checked,
            topic: byId('notify-topic').value.trim(),
            baseUrl: byId('notify-server').value.trim(),
            events: Object.fromEntries(EVENT_KINDS.map((kind) => [kind, byId(`event-${kind}`).checked])),
          },
          watcher: { includeStudyHours: byId('watch-study').checked },
        },
      })
      ui.data = result.state
      ui.notifyDirty = false
      render()
      showToast('Push settings saved.')
    } catch (error) {
      showError(errorBox, error.message)
    }
  })

  byId('notify-topic').addEventListener('input', updateNtfyLink)
  byId('notify-server').addEventListener('input', updateNtfyLink)

  byId('poll-interval').addEventListener('change', async (event) => {
    const seconds = Number(event.target.value)
    try {
      const result = await api('/api/settings', {
        method: 'PATCH',
        body: { watcher: { pollSeconds: seconds } },
      })
      ui.data = result.state
      render()
      showToast(`Checks now run every ${pollLabel(seconds)}.`)
    } catch (error) {
      showToast(error.message, 'danger')
      if (ui.data) byId('poll-interval').value = String(ui.data.watcher.pollSeconds)
    }
  })

  byId('generate-topic').addEventListener('click', () => {
    const bytes = new Uint32Array(1)
    if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes)
    else bytes[0] = Math.floor(Math.random() * 2 ** 32)
    byId('notify-topic').value = `zermelo-alert-${bytes[0].toString(36).padStart(7, '0').slice(0, 7)}`
    ui.notifyDirty = true
    byId('notify-topic').focus()
  })

  byId('test-button').addEventListener('click', async () => {
    const errorBox = byId('notify-error')
    hideError(errorBox)
    await withBusy(byId('test-button'), 'Sending…', async () => {
      try {
        await api('/api/test-notification', {
          method: 'POST',
          body: {
            topic: byId('notify-topic').value.trim(),
            baseUrl: byId('notify-server').value.trim(),
          },
        })
        showToast('Test warning sent. Check your phone.')
      } catch (error) {
        showError(errorBox, error.message)
      }
    })
  })

  byId('check-button').addEventListener('click', async () => {
    await withBusy(byId('check-button'), 'Checking…', async () => {
      try {
        const result = await api('/api/check', { method: 'POST' })
        if (result.state) {
          ui.data = result.state
          render()
        }
        if (result.ok) {
          const count = result.alerts ?? 0
          showToast(count === 0 ? 'Checked. No new updates.' : `Checked. ${count} update${count === 1 ? '' : 's'} found.`)
        } else {
          showToast(result.error ?? 'The check failed.', 'danger')
        }
      } catch (error) {
        showToast(error.message, 'danger')
      }
    })
  })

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

  byId('stop-button').addEventListener('click', async () => {
    if (!window.confirm('Stop Zermelo Alert? Warnings pause until you start it again.')) return
    try {
      await api('/api/stop', { method: 'POST' })
      ui.stopped = true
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

for (const seconds of POLL_OPTIONS) {
  byId('poll-interval').append(el('option', { value: String(seconds), text: pollLabel(seconds) }))
}

wireEvents()
load({ quiet: false })
loadUpdate()
setInterval(() => {
  if (document.visibilityState === 'visible') load()
}, REFRESH_MS)
