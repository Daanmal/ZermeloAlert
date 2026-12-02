import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const COMMIT_PATTERN = /^[0-9a-f]{40}$/i
const FETCH_TIMEOUT_MS = 10_000

export const UPDATE_REPO = 'Daanmal/ZermeloAlert'
export const SETUP_DOWNLOAD_URL = `https://raw.githubusercontent.com/${UPDATE_REPO}/main/ZermeloAlert-Setup.bat`
export const SETUP_PAGE_URL = `https://github.com/${UPDATE_REPO}/blob/main/ZermeloAlert-Setup.bat`

export class UpdateError extends Error {
  constructor(message, { details = null } = {}) {
    super(message)
    this.name = 'UpdateError'
    this.details = details
  }
}

function readVersion(root) {
  try {
    const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
    return typeof manifest.version === 'string' && manifest.version ? manifest.version : 'unknown'
  } catch {
    return 'unknown'
  }
}

function readMarker(file) {
  try {
    const marker = JSON.parse(readFileSync(file, 'utf8'))
    return COMMIT_PATTERN.test(String(marker?.commit ?? '')) ? marker : null
  } catch {
    return null
  }
}

/**
 * The dashboard may only replace the copy the Windows setup script installed:
 * that script owns the install folder and the launcher. A ZIP or git checkout
 * keeps its own files.
 */
function sameFolder(left, right) {
  return path.resolve(left).toLowerCase() === path.resolve(right).toLowerCase()
}

export function createUpdater({
  root = DEFAULT_ROOT,
  dataFile = path.join(DEFAULT_ROOT, 'data', 'state.json'),
  repo = UPDATE_REPO,
  fetchImpl = globalThis.fetch,
  spawnImpl = spawn,
  platform = process.platform,
  localAppData = process.env.LOCALAPPDATA,
  logger = console,
  now = () => Date.now(),
} = {}) {
  const version = readVersion(root)
  const markerFile = path.join(path.dirname(dataFile), 'update.json')
  const installFolder = localAppData ? path.join(localAppData, 'Programs', 'ZermeloAlert') : null

  const canUpdate = () =>
    platform === 'win32' && Boolean(installFolder) && sameFolder(root, installFolder)

  async function request(url, { accept } = {}) {
    let response
    try {
      response = await fetchImpl(url, {
        headers: { Accept: accept, 'User-Agent': `ZermeloAlert/${version}` },
        redirect: 'follow',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      })
    } catch (error) {
      const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError'
      throw new UpdateError(
        timedOut
          ? 'GitHub took too long to answer. Check the internet connection and try again.'
          : 'Could not reach GitHub. Check the internet connection and try again.',
      )
    }
    return response
  }

  async function check() {
    const response = await request(`https://api.github.com/repos/${repo}/commits/main`, {
      accept: 'application/vnd.github+json',
    })
    if (!response.ok) {
      throw new UpdateError(`GitHub could not report the latest version (HTTP ${response.status}).`)
    }

    let payload = null
    try {
      payload = await response.json()
    } catch {
      payload = null
    }
    const commit = payload?.sha
    if (!COMMIT_PATTERN.test(String(commit ?? ''))) {
      throw new UpdateError('GitHub answered with something this app could not read.')
    }

    const marker = readMarker(markerFile)
    return {
      ok: true,
      currentVersion: version,
      latestCommit: commit,
      latestCommitShort: commit.slice(0, 7),
      latestDate: payload?.commit?.committer?.date ?? payload?.commit?.author?.date ?? null,
      installedCommit: marker?.commit ?? null,
      updateAvailable: marker?.commit !== commit,
      canUpdate: canUpdate(),
      setupUrl: SETUP_PAGE_URL,
    }
  }

  async function downloadSetup() {
    const response = await request(SETUP_DOWNLOAD_URL, { accept: 'text/plain' })
    if (!response.ok) {
      throw new UpdateError(`The update could not be downloaded (HTTP ${response.status}).`)
    }

    let script
    try {
      script = Buffer.from(await response.arrayBuffer())
    } catch {
      throw new UpdateError('The downloaded update could not be read.')
    }
    const text = script.toString('utf8')
    // Refuse anything that is not the setup script we know, such as a proxy's
    // error page that still answered 200.
    if (!text.includes('Zermelo Alert setup') || !text.includes('INSTALL_DIR')) {
      throw new UpdateError('The downloaded update does not look like Zermelo Alert. Nothing was changed.')
    }
    return script
  }

  async function start({ commit, port, host } = {}) {
    if (platform !== 'win32') {
      throw new UpdateError(
        'Automatic updates are only available in the Windows app. Download ZermeloAlert-Setup.bat and run it to update.',
      )
    }
    if (!canUpdate()) {
      throw new UpdateError(
        'This copy was not installed by the Windows setup script. Download ZermeloAlert-Setup.bat and run it to update.',
      )
    }
    if (!COMMIT_PATTERN.test(String(commit ?? ''))) {
      throw new UpdateError('Check for an update before installing one.')
    }

    // Download before stopping the app: a network problem leaves it running.
    const script = await downloadSetup()

    const folder = mkdtempSync(path.join(tmpdir(), 'zermelo-alert-update-'))
    const setupFile = path.join(folder, 'ZermeloAlert-Setup.bat')
    const launcherFile = path.join(folder, 'update.cmd')
    writeFileSync(setupFile, script)
    writeFileSync(
      launcherFile,
      [
        '@echo off',
        'rem Wait for this app to stop before the setup script checks for a running copy.',
        'ping -n 11 127.0.0.1 >nul',
        `call "${setupFile}" /hidden`,
        'del /f /q "%~f0" >nul 2>&1',
        '',
      ].join('\r\n'),
    )

    let child
    try {
      child = spawnImpl('cmd.exe', ['/c', 'start', '', launcherFile], {
        cwd: folder,
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
        env: {
          ...process.env,
          PORT: String(port ?? process.env.PORT ?? 3000),
          HOST: host ?? process.env.HOST ?? '127.0.0.1',
        },
      })
      child?.unref?.()
    } catch (error) {
      throw new UpdateError(
        `The update could not be started: ${error?.message ?? error}. Download ZermeloAlert-Setup.bat and run it yourself.`,
      )
    }

    try {
      mkdirSync(path.dirname(markerFile), { recursive: true })
      writeFileSync(
        markerFile,
        `${JSON.stringify({ commit, requestedAt: now() }, null, 2)}\n`,
        { mode: 0o600 },
      )
    } catch (error) {
      // The update is already on its way; a missing marker only means the next
      // check offers the update again.
      logger.warn?.(`[zermelo-alert] could not remember the update: ${error?.message ?? error}`)
    }

    logger.info?.(`[zermelo-alert] updating to ${commit.slice(0, 7)}`)
    return { ok: true, commit }
  }

  return { check, start }
}
