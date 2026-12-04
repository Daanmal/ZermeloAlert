import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FETCH_TIMEOUT_MS = 10_000
const RELEASE_NOTES_LIMIT = 1200

export const UPDATE_REPO = 'Daanmal/ZermeloAlert'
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

/**
 * The dashboard may only replace the copy the Windows setup script installed:
 * that script owns the install folder and the launcher. A ZIP or git checkout
 * keeps its own files.
 */
function sameFolder(left, right) {
  return path.resolve(left).toLowerCase() === path.resolve(right).toLowerCase()
}

/**
 * A small semantic-version reader. Releases use tags such as `v1.2.0`; a
 * pre-release (`v2.0.0-rc.1`) sorts below the final `2.0.0`, as it should.
 */
export function parseVersion(value) {
  const text = String(value ?? '')
    .trim()
    .replace(/^v/i, '')
  const match = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(text)
  if (!match) return null
  return {
    numbers: [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)],
    prerelease: match[4] ? match[4].split('.') : null,
  }
}

function comparePrerelease(left, right) {
  if (!left && !right) return 0
  if (!left) return 1
  if (!right) return -1

  const length = Math.max(left.length, right.length)
  for (let index = 0; index < length; index += 1) {
    const a = left[index]
    const b = right[index]
    if (a === undefined) return -1
    if (b === undefined) return 1
    const aNumeric = /^\d+$/.test(a)
    const bNumeric = /^\d+$/.test(b)
    if (aNumeric && bNumeric) {
      const difference = Number(a) - Number(b)
      if (difference !== 0) return difference < 0 ? -1 : 1
      continue
    }
    if (aNumeric !== bNumeric) return aNumeric ? -1 : 1
    if (a !== b) return a < b ? -1 : 1
  }
  return 0
}

/** Returns -1, 0 or 1 like a comparator. Invalid versions sort below valid ones. */
export function compareVersions(left, right) {
  const a = typeof left === 'string' ? parseVersion(left) : left
  const b = typeof right === 'string' ? parseVersion(right) : right
  if (!a && !b) return 0
  if (!a) return -1
  if (!b) return 1

  for (let index = 0; index < 3; index += 1) {
    const difference = a.numbers[index] - b.numbers[index]
    if (difference !== 0) return difference < 0 ? -1 : 1
  }
  return comparePrerelease(a.prerelease, b.prerelease)
}

function releaseNotes(body) {
  const text = typeof body === 'string' ? body.trim() : ''
  return text.length > RELEASE_NOTES_LIMIT ? `${text.slice(0, RELEASE_NOTES_LIMIT).trimEnd()}…` : text
}

export function createUpdater({
  root = DEFAULT_ROOT,
  repo = UPDATE_REPO,
  fetchImpl = globalThis.fetch,
  spawnImpl = spawn,
  platform = process.platform,
  localAppData = process.env.LOCALAPPDATA,
  logger = console,
} = {}) {
  const version = readVersion(root)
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
    const response = await request(`https://api.github.com/repos/${repo}/releases/latest`, {
      accept: 'application/vnd.github+json',
    })
    if (response.status === 404) {
      throw new UpdateError('No published release was found on GitHub. Check again later.')
    }
    if (!response.ok) {
      throw new UpdateError(`GitHub could not report the latest release (HTTP ${response.status}).`)
    }

    let payload = null
    try {
      payload = await response.json()
    } catch {
      payload = null
    }

    const tag = typeof payload?.tag_name === 'string' ? payload.tag_name.trim() : ''
    const latest = parseVersion(tag)
    if (!tag || !latest) {
      throw new UpdateError('GitHub answered with something this app could not read.')
    }

    const current = parseVersion(version)
    const updateAvailable = Boolean(current && compareVersions(latest, current) > 0)
    const assets = Array.isArray(payload.assets) ? payload.assets : []
    const setupAsset =
      assets.find((asset) => String(asset?.name ?? '').toLowerCase() === 'zermeloalert-setup.bat') ?? null
    const releaseUrl =
      typeof payload.html_url === 'string' && payload.html_url ? payload.html_url : SETUP_PAGE_URL
    const setupUrl =
      (typeof setupAsset?.html_url === 'string' && setupAsset.html_url) || releaseUrl

    return {
      ok: true,
      currentVersion: version,
      latestVersion: tag.replace(/^v/i, ''),
      latestTag: tag,
      latestName: typeof payload.name === 'string' ? payload.name : tag,
      latestDate: payload.published_at ?? null,
      releaseUrl,
      releaseNotes: releaseNotes(payload.body),
      updateAvailable,
      canUpdate: canUpdate(),
      setupUrl,
      setupDownloadUrl:
        typeof setupAsset?.browser_download_url === 'string' && setupAsset.browser_download_url
          ? setupAsset.browser_download_url
          : null,
    }
  }

  async function downloadSetup(downloadUrl) {
    if (!downloadUrl) {
      throw new UpdateError('The latest release does not include a setup script. Nothing was changed.')
    }
    const response = await request(downloadUrl, { accept: 'text/plain' })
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

  async function start({ version: requestedVersion, downloadUrl, port, host } = {}) {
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

    const cleanVersion = String(requestedVersion ?? '')
      .trim()
      .replace(/^v/i, '')
    if (!cleanVersion || !parseVersion(cleanVersion)) {
      throw new UpdateError('Check for an update before installing one.')
    }

    // Download before stopping the app: a network problem leaves it running.
    const script = await downloadSetup(downloadUrl)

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
        // Deleting a running batch file on its own line makes cmd.exe report
        // "The batch file cannot be found." when it reads the next line.
        // (goto) 2>nul leaves the batch first, then runs the delete cleanly.
        '(goto) 2>nul & del /f /q "%~f0" >nul 2>&1',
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

    logger.info?.(`[zermelo-alert] updating to ${cleanVersion}`)
    return { ok: true, version: cleanVersion }
  }

  return { check, start }
}
