import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, it } from 'node:test'

import { UpdateError, compareVersions, createUpdater } from '../server/updater.js'

const RELEASE_URL = 'https://github.com/Daanmal/ZermeloAlert/releases/tag/v1.1.0'
const ASSET_URL =
  'https://github.com/Daanmal/ZermeloAlert/releases/download/v1.1.0/ZermeloAlert-Setup.bat'
const ASSET_HTML_URL =
  'https://github.com/Daanmal/ZermeloAlert/releases/download/v1.1.0/ZermeloAlert-Setup.bat'
const SETUP_SCRIPT =
  '@echo off\r\ntitle Zermelo Alert setup\r\nset "INSTALL_DIR=%LOCALAPPDATA%\\Programs\\ZermeloAlert"\r\n'

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function releasePayload(overrides = {}) {
  return {
    tag_name: 'v1.1.0',
    name: 'Version 1.1.0',
    published_at: '2026-12-03T08:20:47Z',
    html_url: RELEASE_URL,
    body: 'The dashboard update, choice hours and a safer setup script.',
    assets: [
      {
        name: 'ZermeloAlert-Setup.bat',
        browser_download_url: ASSET_URL,
        html_url: ASSET_HTML_URL,
      },
      {
        name: 'ZermeloAlert-Setup.exe',
        browser_download_url: 'https://example.test/ZermeloAlert-Setup.exe',
        html_url: 'https://example.test/ZermeloAlert-Setup.exe',
      },
    ],
    ...overrides,
  }
}

const workspaces = []

function workspace({ installed = true, version = '1.0.0' } = {}) {
  const directory = mkdtempSync(path.join(tmpdir(), 'zermelo-alert-update-test-'))
  workspaces.push(directory)
  const localAppData = path.join(directory, 'local')
  const root = installed ? path.join(localAppData, 'Programs', 'ZermeloAlert') : path.join(directory, 'app')
  mkdirSync(root, { recursive: true })
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'zermelo-alert', version }))
  return { directory, localAppData, root, dataFile: path.join(directory, 'data', 'state.json') }
}

function fakeSpawn() {
  const spawned = []
  const spawnImpl = (command, args, options) => {
    spawned.push({ command, args, options })
    return { unref() {} }
  }
  return { spawned, spawnImpl }
}

afterEach(() => {
  for (const directory of workspaces.splice(0)) rmSync(directory, { recursive: true, force: true })
})

describe('version comparison', () => {
  it('orders releases and pre-releases', () => {
    assert.equal(compareVersions('v1.1.0', '1.0.0'), 1)
    assert.equal(compareVersions('1.0.0', 'v1.1.0'), -1)
    assert.equal(compareVersions('v1.1.0', '1.1.0'), 0)
    assert.equal(compareVersions('2.0.0-rc.1', '2.0.0'), -1)
    assert.equal(compareVersions('2.0.0', '2.0.0-rc.1'), 1)
    assert.equal(compareVersions('1.0.0-beta.2', '1.0.0-beta.10'), -1)
    assert.equal(compareVersions('not-a-version', '1.0.0'), -1)
  })
})

describe('createUpdater', () => {
  it('reports the latest release and that an update is available', async () => {
    const { localAppData, root, dataFile } = workspace()
    const calls = []
    const updater = createUpdater({
      root,
      dataFile,
      localAppData,
      platform: 'win32',
      fetchImpl: async (url) => {
        calls.push(String(url))
        return jsonResponse(releasePayload())
      },
    })

    const status = await updater.check()

    assert.equal(calls.length, 1)
    assert.equal(calls[0], 'https://api.github.com/repos/Daanmal/ZermeloAlert/releases/latest')
    assert.equal(status.ok, true)
    assert.equal(status.currentVersion, '1.0.0')
    assert.equal(status.latestVersion, '1.1.0')
    assert.equal(status.latestTag, 'v1.1.0')
    assert.equal(status.latestName, 'Version 1.1.0')
    assert.equal(status.latestDate, '2026-12-03T08:20:47Z')
    assert.equal(status.releaseUrl, RELEASE_URL)
    assert.match(status.releaseNotes, /dashboard update/)
    assert.equal(status.updateAvailable, true)
    assert.equal(status.canUpdate, true)
    assert.equal(status.setupDownloadUrl, ASSET_URL)
    assert.equal(status.setupUrl, ASSET_HTML_URL)
  })

  it('treats an equal or newer local version as up to date', async () => {
    const same = workspace({ version: '1.1.0' })
    const sameUpdater = createUpdater({
      root: same.root,
      dataFile: same.dataFile,
      localAppData: same.localAppData,
      platform: 'win32',
      fetchImpl: async () => jsonResponse(releasePayload()),
    })
    assert.equal((await sameUpdater.check()).updateAvailable, false)

    const newer = workspace({ version: '2.0.0' })
    const newerUpdater = createUpdater({
      root: newer.root,
      dataFile: newer.dataFile,
      localAppData: newer.localAppData,
      platform: 'win32',
      fetchImpl: async () => jsonResponse(releasePayload()),
    })
    assert.equal((await newerUpdater.check()).updateAvailable, false)
  })

  it('does not offer a pre-release over the final version', async () => {
    const { localAppData, root, dataFile } = workspace({ version: '2.0.0' })
    const updater = createUpdater({
      root,
      dataFile,
      localAppData,
      platform: 'win32',
      fetchImpl: async () => jsonResponse(releasePayload({ tag_name: 'v2.0.0-rc.1' })),
    })

    const status = await updater.check()
    assert.equal(status.latestVersion, '2.0.0-rc.1')
    assert.equal(status.updateAvailable, false)
  })

  it('reports an update even when the release has no setup asset', async () => {
    const { localAppData, root, dataFile } = workspace()
    const updater = createUpdater({
      root,
      dataFile,
      localAppData,
      platform: 'win32',
      fetchImpl: async () => jsonResponse(releasePayload({ assets: [] })),
    })

    const status = await updater.check()
    assert.equal(status.updateAvailable, true)
    assert.equal(status.setupDownloadUrl, null)
    assert.equal(status.setupUrl, RELEASE_URL)
  })

  it('leaves updates off when the local version is not readable', async () => {
    const { localAppData, root, dataFile } = workspace({ version: 'development' })
    const updater = createUpdater({
      root,
      dataFile,
      localAppData,
      platform: 'win32',
      fetchImpl: async () => jsonResponse(releasePayload()),
    })

    assert.equal((await updater.check()).updateAvailable, false)
  })

  it('truncates very long release notes', async () => {
    const { localAppData, root, dataFile } = workspace()
    const updater = createUpdater({
      root,
      dataFile,
      localAppData,
      platform: 'win32',
      fetchImpl: async () => jsonResponse(releasePayload({ body: 'a'.repeat(5000) })),
    })

    const status = await updater.check()
    assert.equal(status.releaseNotes.length, 1201)
    assert.ok(status.releaseNotes.endsWith('…'))
  })

  it('explains a missing release, a GitHub failure, a timeout and a bad answer', async () => {
    const missing = workspace()
    const missingUpdater = createUpdater({
      root: missing.root,
      dataFile: missing.dataFile,
      localAppData: missing.localAppData,
      platform: 'win32',
      fetchImpl: async () => jsonResponse({ message: 'Not Found' }, 404),
    })
    await assert.rejects(missingUpdater.check(), (error) => {
      assert.ok(error instanceof UpdateError)
      assert.match(error.message, /No published release/)
      return true
    })

    const failing = workspace()
    const failingUpdater = createUpdater({
      root: failing.root,
      dataFile: failing.dataFile,
      localAppData: failing.localAppData,
      platform: 'win32',
      fetchImpl: async () => jsonResponse({ message: 'rate limited' }, 403),
    })
    await assert.rejects(failingUpdater.check(), /HTTP 403/)

    const timeout = workspace()
    const timeoutUpdater = createUpdater({
      root: timeout.root,
      dataFile: timeout.dataFile,
      localAppData: timeout.localAppData,
      platform: 'win32',
      fetchImpl: async () => {
        const error = new Error('timed out')
        error.name = 'TimeoutError'
        throw error
      },
    })
    await assert.rejects(timeoutUpdater.check(), /took too long/)

    const offline = workspace()
    const offlineUpdater = createUpdater({
      root: offline.root,
      dataFile: offline.dataFile,
      localAppData: offline.localAppData,
      platform: 'win32',
      fetchImpl: async () => {
        throw new TypeError('fetch failed')
      },
    })
    await assert.rejects(offlineUpdater.check(), /Could not reach GitHub/)

    const malformed = workspace()
    const malformedUpdater = createUpdater({
      root: malformed.root,
      dataFile: malformed.dataFile,
      localAppData: malformed.localAppData,
      platform: 'win32',
      fetchImpl: async () => jsonResponse(releasePayload({ tag_name: 'nightly' })),
    })
    await assert.rejects(malformedUpdater.check(), /could not read/)
  })

  it('downloads the release asset and starts it hidden after a pause', async () => {
    const { localAppData, root, dataFile } = workspace()
    const calls = []
    const { spawned, spawnImpl } = fakeSpawn()
    const updater = createUpdater({
      root,
      dataFile,
      localAppData,
      platform: 'win32',
      fetchImpl: async (url) => {
        calls.push(String(url))
        return new Response(SETUP_SCRIPT, { status: 200, headers: { 'content-type': 'text/plain' } })
      },
      spawnImpl,
    })

    const result = await updater.start({
      version: 'v1.1.0',
      downloadUrl: ASSET_URL,
      port: 3456,
      host: '127.0.0.1',
    })

    assert.deepEqual(result, { ok: true, version: '1.1.0' })
    assert.deepEqual(calls, [ASSET_URL])
    assert.equal(spawned.length, 1)
    assert.equal(spawned[0].command, 'cmd.exe')
    assert.equal(spawned[0].options.detached, true)
    assert.equal(spawned[0].options.env.PORT, '3456')
    assert.equal(spawned[0].options.env.HOST, '127.0.0.1')

    const launcher = spawned[0].args.at(-1)
    const launcherText = readFileSync(launcher, 'utf8')
    assert.match(launcherText, /ping -n 11 127\.0\.0\.1/)
    assert.match(launcherText, /ZermeloAlert-Setup\.bat" \/hidden/)
    assert.match(launcherText, /\(goto\) 2>nul & del \/f \/q "%~f0"/)
    assert.doesNotMatch(launcherText, /^del \/f \/q "%~f0"/m)
    assert.equal(
      readFileSync(path.join(path.dirname(launcher), 'ZermeloAlert-Setup.bat'), 'utf8'),
      SETUP_SCRIPT,
    )

    rmSync(path.dirname(launcher), { recursive: true, force: true })
  })

  it('refuses an update when the release has no setup asset', async () => {
    const { localAppData, root, dataFile } = workspace()
    let fetches = 0
    const { spawned, spawnImpl } = fakeSpawn()
    const updater = createUpdater({
      root,
      dataFile,
      localAppData,
      platform: 'win32',
      fetchImpl: async () => {
        fetches += 1
        return new Response(SETUP_SCRIPT, { status: 200, headers: { 'content-type': 'text/plain' } })
      },
      spawnImpl,
    })

    await assert.rejects(updater.start({ version: '1.1.0', port: 3000 }), /does not include a setup script/)
    assert.equal(fetches, 0)
    assert.equal(spawned.length, 0)
  })

  it('does not touch anything when the download is not the setup script', async () => {
    const { localAppData, root, dataFile } = workspace()
    const { spawned, spawnImpl } = fakeSpawn()
    const updater = createUpdater({
      root,
      dataFile,
      localAppData,
      platform: 'win32',
      fetchImpl: async () => new Response('<html>Not found</html>', { status: 200 }),
      spawnImpl,
    })

    await assert.rejects(
      updater.start({ version: '1.1.0', downloadUrl: ASSET_URL }),
      /does not look like Zermelo Alert/,
    )
    assert.equal(spawned.length, 0)
  })

  it('requires a version before installing and refuses unsupported copies', async () => {
    const { localAppData, root, dataFile } = workspace()
    let fetches = 0
    const updater = createUpdater({
      root,
      dataFile,
      localAppData,
      platform: 'win32',
      fetchImpl: async () => {
        fetches += 1
        return new Response(SETUP_SCRIPT, { status: 200 })
      },
      spawnImpl: () => ({ unref() {} }),
    })

    await assert.rejects(updater.start({ downloadUrl: ASSET_URL }), /Check for an update/)
    await assert.rejects(updater.start({ version: 'latest' }), /Check for an update/)
    assert.equal(fetches, 0)

    const manual = workspace({ installed: false })
    const wrongFolder = createUpdater({
      root: manual.root,
      dataFile: manual.dataFile,
      localAppData: manual.localAppData,
      platform: 'win32',
      fetchImpl: async () => new Response(SETUP_SCRIPT, { status: 200 }),
    })
    await assert.rejects(wrongFolder.start({ version: '1.1.0' }), /setup script/)

    const linux = workspace()
    const otherSystem = createUpdater({
      root: linux.root,
      dataFile: linux.dataFile,
      localAppData: linux.localAppData,
      platform: 'linux',
      fetchImpl: async () => new Response(SETUP_SCRIPT, { status: 200 }),
    })
    await assert.rejects(otherSystem.start({ version: '1.1.0' }), /Windows/)
  })
})
