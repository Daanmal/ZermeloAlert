#!/usr/bin/env node
/**
 * Zermelo Alert installer and launcher.
 *
 * This file is started by one of the three small files in the app folder:
 *   Install Zermelo Alert.bat      Windows, double-click
 *   Install Zermelo Alert.command  macOS, double-click
 *   install.sh                     Linux, `bash install.sh`
 *
 * It checks Node.js and npm, installs the libraries the app needs, starts the
 * app, waits until the dashboard answers, and opens it in the browser.
 * On Windows it also offers a shortcut on the Desktop, so the app can be
 * started later without finding this folder again.
 * Running it again is safe: the libraries are only downloaded once, and an
 * already running copy is detected instead of starting a second one.
 */
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import {
  SHORTCUT_LABEL,
  createDesktopShortcut,
  readShortcutStatus,
  shortcutOffer,
} from './desktop-shortcut.mjs'
import { askYesNo, cancelPrompt } from './prompt.mjs'
import { findNpm } from './npm.mjs'
import { createStartup } from '../server/startup.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const NODE_DOWNLOAD = 'https://nodejs.org/en/download'
const MIN_NODE = [20, 11]
const PORT = Number(process.env.PORT) || 3000
const HOST = process.env.HOST || '127.0.0.1'
const CONNECT_HOST = reachableHost(HOST)
const DASHBOARD_URL = dashboardUrl(HOST, PORT)
const DIVIDER = '='.repeat(64)
/** Set by Start Zermelo Alert.vbs: there is no console window to talk to. */
const HIDDEN = process.argv.includes('--hidden')
/** Set by the start-at-login entry: start hidden and leave the browser closed. */
const BACKGROUND = process.argv.includes('--background')

class FriendlyError extends Error {}
class CancelledError extends Error {}

function reachableHost(host) {
  return host === '0.0.0.0' || host === '::' || host === 'localhost' ? '127.0.0.1' : host
}

function dashboardUrl(host, port) {
  const shown = reachableHost(host)
  const address = shown.includes(':') && !shown.startsWith('[') ? `[${shown}]` : shown
  return `http://${address}:${port}`
}

function banner() {
  console.log(DIVIDER)
  console.log('  Zermelo Alert')
  console.log(DIVIDER)
  console.log('')
}

/** Running from a ZIP preview extracts to a temporary folder; data would be lost. */
function checkFolder() {
  const normalized = ROOT.replaceAll('\\', '/')
  const temporary = tmpdir().replaceAll('\\', '/').replace(/\/+$/, '')
  if (temporary && normalized.toLowerCase().startsWith(temporary.toLowerCase() + '/')) {
    throw new FriendlyError(
      'It looks like the app is running from a temporary folder, for example from inside the ZIP file.\n' +
        'Extract the ZIP to your Documents or Desktop first, then run the installer there.',
    )
  }

  if (!existsSync(path.join(ROOT, 'package.json'))) {
    throw new FriendlyError(
      'The installer is not inside the Zermelo Alert app folder.\n' +
        'Keep the installer files in the app folder and run the installer again.',
    )
  }

  const missing = ['server/index.js', 'public/index.html'].filter(
    (file) => !existsSync(path.join(ROOT, file)),
  )
  if (missing.length > 0) {
    throw new FriendlyError(
      `The app folder is incomplete: ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} missing.\n` +
        'Extract the ZIP again into a new folder and run the installer there.',
    )
  }
}

function checkNodeVersion() {
  const [major, minor] = process.versions.node.split('.').map(Number)
  const supported = major > MIN_NODE[0] || (major === MIN_NODE[0] && minor >= MIN_NODE[1])
  if (!supported) {
    throw new FriendlyError(
      `Zermelo Alert needs Node.js ${MIN_NODE.join('.')} or newer.\n` +
        `This computer is running Node.js ${process.versions.node} from ${process.execPath}.\n` +
        `Download the current LTS version from ${NODE_DOWNLOAD}, install it, and run this installer again.`,
    )
  }
}

function checkNpm() {
  const npm = findNpm()
  if (!npm.ok) throw new FriendlyError(npm.message)
  return npm
}

/**
 * The app writes its token and timetable to data/state.json. Finding out now
 * that the folder is read-only gives a clear message instead of a server crash.
 */
function ensureWritableDataFolder() {
  const dataFolder = path.join(ROOT, 'data')
  const probeFile = path.join(dataFolder, '.install-check')
  try {
    mkdirSync(dataFolder, { recursive: true })
    writeFileSync(probeFile, 'Zermelo Alert')
    rmSync(probeFile, { force: true })
  } catch {
    throw new FriendlyError(
      'Zermelo Alert cannot save its files in this folder.\n' +
        'Move the whole app folder to your Documents or Desktop and run the installer again.',
    )
  }
}

function readStamp(file) {
  try {
    return readFileSync(file, 'utf8').trim()
  } catch {
    return ''
  }
}

function missingDependencies() {
  let manifest
  try {
    manifest = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  } catch {
    return ['package.json']
  }

  return Object.keys(manifest.dependencies ?? {}).filter(
    (name) => !existsSync(path.join(ROOT, 'node_modules', ...name.split('/'), 'package.json')),
  )
}

function installLibraries(wasCancelled = () => false) {
  const packageFile = path.join(ROOT, 'package.json')
  const lockFile = path.join(ROOT, 'package-lock.json')
  const fingerprint = createHash('sha256')
    .update(readFileSync(packageFile))
    .update('\n')
    .update(existsSync(lockFile) ? readFileSync(lockFile) : '')
    .digest('hex')

  const stampFile = path.join(ROOT, 'node_modules', '.zermelo-alert-installed')
  const missing = missingDependencies()

  if (missing.length === 0 && readStamp(stampFile) === fingerprint) {
    console.log('      The libraries are already installed. Nothing to download.')
    return
  }

  const npm = checkNpm()
  if (npm.label !== 'npm from PATH') console.log(`      Using ${npm.label}.`)
  console.log('      Downloading the libraries Zermelo Alert needs. This can take a minute...')
  const result = spawnSync(npm.command, npm.args, {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, npm_config_update_notifier: 'false' },
    shell: npm.shell,
  })

  const cancelled =
    wasCancelled() ||
    result.signal === 'SIGINT' ||
    result.signal === 'SIGTERM' ||
    result.status === 130 ||
    result.status === 143

  if (result.error) {
    if (cancelled) throw new CancelledError()
    throw new FriendlyError(
      `npm could not be started (${result.error.message}).\n` +
        `Install the current LTS version of Node.js from ${NODE_DOWNLOAD} and run this installer again.`,
    )
  }

  if (result.status !== 0 || missingDependencies().length > 0) {
    if (cancelled) throw new CancelledError()
    throw new FriendlyError(
      'The libraries could not be downloaded.\n' +
        'Check the internet connection and run this installer again. School or company Wi-Fi can block downloads from the npm server; try another network.\n' +
        'If it keeps failing, open README.md and read the Troubleshooting section.',
    )
  }

  writeFileSync(stampFile, `${fingerprint}\n`)
  console.log('      The libraries are installed.')
}

async function isAppHealthy() {
  try {
    const response = await fetch(`${DASHBOARD_URL}/api/health`, {
      signal: AbortSignal.timeout(1500),
      headers: { accept: 'application/json' },
    })
    if (!response.ok) return false
    const body = await response.json()
    return body?.app === 'zermelo-alert'
  } catch {
    return false
  }
}

function isPortBusy() {
  return new Promise((resolve) => {
    let socket
    try {
      socket = net.connect({ host: CONNECT_HOST, port: PORT })
    } catch {
      resolve(false)
      return
    }

    let settled = false
    const finish = (busy) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(busy)
    }

    socket.setTimeout(800)
    socket.once('connect', () => finish(true))
    socket.once('timeout', () => finish(false))
    socket.once('error', () => finish(false))
  })
}

function startApp() {
  return spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, PORT: String(PORT), HOST },
  })
}

async function waitForReady(child) {
  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null || !child.pid) return false
    if (await isAppHealthy()) return true
    await sleep(250)
  }
  return false
}

function printReady() {
  console.log('')
  console.log(DIVIDER)
  console.log('  Zermelo Alert is ready.')
  console.log('')
  console.log(`  Dashboard: ${DASHBOARD_URL}`)
  console.log('')
  console.log('  Next: set up phone notifications and link Zermelo in the dashboard.')
  if (HIDDEN || BACKGROUND) {
    console.log('  Zermelo Alert runs in the background, without a command window.')
    console.log('  Stop it with Stop app in the dashboard. Details: data\\launcher.log.')
  } else {
    console.log('  Keep this window open while you want warnings. Press Ctrl+C to stop.')
    if (process.platform === 'win32') {
      console.log('  Use the Zermelo Alert shortcut next time to run without a window.')
    }
  }
  console.log(DIVIDER)
  console.log('')
}

function openBrowser(url) {
  console.log(`      Opening your browser at ${url} ...`)
  const [command, args] =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]]

  return new Promise((resolve) => {
    let settled = false
    let timer = null
    const finish = (failed) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (failed) console.log(`      Could not open a browser automatically. Open ${url} yourself.`)
      resolve()
    }

    let opener
    try {
      opener = spawn(command, args, { stdio: 'ignore' })
    } catch {
      finish(true)
      return
    }

    // Keep the installer (and its console window) alive until the opener has
    // handed the URL over, but never let a hanging opener block startup.
    timer = setTimeout(() => finish(false), 2500)
    opener.once('error', () => finish(true))
    opener.once('exit', (code) => finish(code !== 0))
    opener.unref()
  })
}

function shortcutTarget() {
  // The shortcut starts the hidden launcher, not the batch file. Fall back to
  // the batch file if an older copy of the folder has no VBS launcher.
  const hidden = path.join(ROOT, 'Start Zermelo Alert.vbs')
  if (existsSync(hidden)) return hidden
  const target = path.join(ROOT, 'Install Zermelo Alert.bat')
  return existsSync(target) ? target : null
}

/**
 * Optional and Windows only, offered once the app is running. The shortcut
 * points at the hidden Windows launcher: it checks the libraries, starts the
 * app and opens the dashboard without a console window.
 */
async function offerDesktopShortcut(isStopping) {
  // A background start has no visible window to ask in; the shortcut it was
  // started from already exists.
  if (HIDDEN || process.platform !== 'win32' || !process.stdin.isTTY) return

  const target = shortcutTarget()
  if (!target) return

  const offer = shortcutOffer(readShortcutStatus(target))
  // Nothing to ask: the shortcut already starts this copy of the app.
  if (!offer) return

  console.log('')
  console.log('Desktop shortcut (optional)')
  console.log(offer.headline)
  const create = await askYesNo(offer.question)
  if (isStopping()) return

  if (!create) {
    console.log(offer.declined)
    return
  }

  const icon = path.join(ROOT, 'public', 'icon.ico')
  const result = createDesktopShortcut({
    targetPath: target,
    workingDirectory: ROOT,
    iconPath: existsSync(icon) ? icon : '',
  })

  if (result.ok) {
    console.log(`The shortcut "${SHORTCUT_LABEL}" is on your Desktop. Double-click it to start Zermelo Alert.`)
    return
  }

  console.log('The shortcut could not be created automatically.')
  console.log(
    'You can make one yourself: right-click "Install Zermelo Alert.bat", choose "Send to", then "Desktop (create shortcut)".',
  )
  // Windows translates PowerShell's own messages, so only show plain ASCII.
  if (result.detail && /^[\x20-\x7e]+$/.test(result.detail)) console.log(`Details: ${result.detail}`)
}

/**
 * Start-at-login is the difference between "warns while I remember to open it"
 * and "warns all day". Offer it once, defaulting to yes; the dashboard can
 * change it later.
 */
async function offerStartAtLogin(isStopping) {
  if (HIDDEN || !process.stdin.isTTY) return
  const startup = createStartup({ root: ROOT, platform: process.platform })
  const status = await startup.status()
  if (!status.supported || status.enabled) return

  console.log('')
  console.log('Start at login (optional)')
  console.log('Zermelo Alert only checks your timetable while it is running.')
  console.log('Starting it when you sign in keeps warnings on after a restart.')
  const enable = await askYesNo('Start Zermelo Alert when you sign in? [Y/n] ')
  if (isStopping()) return

  if (!enable) {
    console.log('You can turn this on later in the dashboard, under App.')
    return
  }

  const result = await startup.setEnabled(true)
  if (result.enabled) {
    console.log('Zermelo Alert will start when you sign in.')
  } else {
    console.log(`The start-at-login setting could not be saved${result.error ? `: ${result.error}` : '.'}`)
  }
}

async function main() {
  // The shortcut starts this file hidden. If the app is already answering,
  // just open the dashboard; do not touch the libraries or the launcher log.
  // A start-at-login launch stays quiet instead of opening a browser.
  if (HIDDEN && (await isAppHealthy())) {
    if (!BACKGROUND) await openBrowser(DASHBOARD_URL)
    return 0
  }

  banner()
  checkFolder()
  checkNodeVersion()
  ensureWritableDataFolder()

  let server = null
  let stopping = false

  const stop = (signal) => {
    if (stopping) return
    stopping = true
    cancelPrompt()
    // On Windows the console sends Ctrl+C to the whole group, so the server has
    // already received it; killing it again could skip its graceful shutdown.
    if (process.platform !== 'win32' && server && server.exitCode === null && server.signalCode === null) {
      server.kill(signal)
    }
  }
  process.on('SIGINT', () => stop('SIGINT'))
  process.on('SIGTERM', () => stop('SIGTERM'))

  console.log('[1/2] Installing the app')
  try {
    installLibraries(() => stopping)
  } catch (error) {
    if (stopping || error instanceof CancelledError) {
      console.log('')
      console.log('Installation cancelled. Run the installer again when you are ready.')
      return 0
    }
    throw error
  }
  if (stopping) return 0

  console.log('')
  console.log('[2/2] Starting Zermelo Alert')
  console.log('')

  if (await isAppHealthy()) {
    console.log(`Zermelo Alert is already running at ${DASHBOARD_URL}.`)
    await offerDesktopShortcut(() => stopping)
    if (stopping) return 0
    console.log('Opening the dashboard instead of starting a second copy.')
    if (!BACKGROUND) await openBrowser(DASHBOARD_URL)
    return 0
  }
  if (stopping) return 0

  if (await isPortBusy()) {
    console.log('')
    console.log(`Port ${PORT} is already in use by another program.`)
    console.log('Close the program that uses it, or start Zermelo Alert on another port.')
    console.log('See README.md, section Troubleshooting.')
    return 1
  }
  if (stopping) return 0

  server = startApp()
  const exit = new Promise((resolve) => {
    server.once('exit', (code, signal) => resolve(code ?? (signal ? 0 : 1)))
    server.once('error', () => resolve(1))
  })

  const ready = await waitForReady(server)
  if (ready) {
    printReady()
    // Ask before the browser takes the focus away from this window.
    await offerDesktopShortcut(() => stopping)
    if (!stopping && !BACKGROUND) await offerStartAtLogin(() => stopping)
    if (!stopping && !BACKGROUND) await openBrowser(DASHBOARD_URL)
  } else if (stopping) {
    // The user stopped the installer; no error to report.
  } else if (server.exitCode === null && server.signalCode === null && server.pid) {
    console.log('')
    console.log('Zermelo Alert is taking longer than usual to start.')
    console.log(`Open ${DASHBOARD_URL} in your browser to check whether it is ready.`)
    await openBrowser(DASHBOARD_URL)
  } else {
    console.log('')
    console.log('Zermelo Alert stopped before the dashboard was ready.')
    console.log('Read the message above, then run the installer again.')
  }

  const code = await exit
  if (stopping) return 0
  if (!ready) return code || 1
  return 2
}

main()
  .then((code) => {
    process.exitCode = code ?? 0
  })
  .catch((error) => {
    console.log('')
    if (error instanceof FriendlyError) {
      console.error(error.message)
    } else {
      console.error(`Zermelo Alert could not be installed: ${error?.message ?? error}`)
      console.error('Open README.md and read the Troubleshooting section.')
    }
    process.exitCode = 1
  })
