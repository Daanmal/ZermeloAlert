import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, it } from 'node:test'

import { UpdateError, createUpdater } from '../server/updater.js'

const COMMIT = 'a'.repeat(40)
const SETUP_SCRIPT =
  '@echo off\r\ntitle Zermelo Alert setup\r\nset "INSTALL_DIR=%LOCALAPPDATA%\\Programs\\ZermeloAlert"\r\n'

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

const workspaces = []

function workspace({ installed = true } = {}) {
  const directory = mkdtempSync(path.join(tmpdir(), 'zermelo-alert-update-test-'))
  workspaces.push(directory)
  const localAppData = path.join(directory, 'local')
  const root = installed ? path.join(localAppData, 'Programs', 'ZermeloAlert') : path.join(directory, 'app')
  mkdirSync(root, { recursive: true })
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'zermelo-alert', version: '1.0.0' }))
  return { directory, localAppData, root, dataFile: path.join(directory, 'data', 'state.json') }
}

function commitResponse(sha = COMMIT) {
  return jsonResponse({ sha, commit: { committer: { date: '2026-12-02T10:00:00Z' } } })
}

afterEach(() => {
  for (const directory of workspaces.splice(0)) rmSync(directory, { recursive: true, force: true })
})

describe('createUpdater', () => {
  it('reports the latest commit and that an update is available', async () => {
    const { localAppData, root, dataFile } = workspace()
    const calls = []
    const updater = createUpdater({
      root,
      dataFile,
      localAppData,
      platform: 'win32',
      fetchImpl: async (url) => {
        calls.push(String(url))
        return commitResponse()
      },
    })

    const status = await updater.check()

    assert.equal(calls[0], 'https://api.github.com/repos/Daanmal/ZermeloAlert/commits/main')
    assert.equal(status.currentVersion, '1.0.0')
    assert.equal(status.latestCommit, COMMIT)
    assert.equal(status.latestCommitShort, 'aaaaaaa')
    assert.equal(status.latestDate, '2026-12-02T10:00:00Z')
    assert.equal(status.installedCommit, null)
    assert.equal(status.updateAvailable, true)
    assert.equal(status.canUpdate, true)
  })

  it('treats the commit it updated to as installed', async () => {
    const { directory, localAppData, root, dataFile } = workspace()
    mkdirSync(path.dirname(dataFile), { recursive: true })
    writeFileSync(path.join(directory, 'data', 'update.json'), JSON.stringify({ commit: COMMIT }))

    const updater = createUpdater({
      root,
      dataFile,
      localAppData,
      platform: 'win32',
      fetchImpl: async () => commitResponse(),
    })

    const status = await updater.check()

    assert.equal(status.installedCommit, COMMIT)
    assert.equal(status.updateAvailable, false)
  })

  it('explains a GitHub failure', async () => {
    const { localAppData, root, dataFile } = workspace()
    const failing = createUpdater({
      root,
      dataFile,
      localAppData,
      platform: 'win32',
      fetchImpl: async () => jsonResponse({ message: 'rate limited' }, 403),
    })
    await assert.rejects(failing.check(), (error) => {
      assert.ok(error instanceof UpdateError)
      assert.match(error.message, /HTTP 403/)
      return true
    })

    const offline = createUpdater({
      root,
      dataFile,
      localAppData,
      platform: 'win32',
      fetchImpl: async () => {
        throw new TypeError('fetch failed')
      },
    })
    await assert.rejects(offline.check(), /Could not reach GitHub/)
  })

  it('refuses to update copies that the Windows setup did not install', async () => {
    const windows = workspace({ installed: false })
    const linux = workspace()
    const fetchImpl = async () => commitResponse()

    const wrongFolder = createUpdater({
      root: windows.root,
      dataFile: windows.dataFile,
      localAppData: windows.localAppData,
      platform: 'win32',
      fetchImpl,
    })
    await assert.rejects(wrongFolder.start({ commit: COMMIT }), /setup script/)

    const otherSystem = createUpdater({
      root: linux.root,
      dataFile: linux.dataFile,
      localAppData: linux.localAppData,
      platform: 'linux',
      fetchImpl,
    })
    await assert.rejects(otherSystem.start({ commit: COMMIT }), /Windows/)
  })

  it('downloads the setup script and starts it hidden after a pause', async () => {
    const { directory, localAppData, root, dataFile } = workspace()
    const calls = []
    const spawned = []
    const updater = createUpdater({
      root,
      dataFile,
      localAppData,
      platform: 'win32',
      now: () => 123,
      fetchImpl: async (url) => {
        const address = String(url)
        calls.push(address)
        if (address.includes('ZermeloAlert-Setup.bat')) {
          return new Response(SETUP_SCRIPT, { status: 200, headers: { 'content-type': 'text/plain' } })
        }
        return commitResponse()
      },
      spawnImpl: (command, args, options) => {
        spawned.push({ command, args, options })
        return { unref() {} }
      },
    })

    const result = await updater.start({ commit: COMMIT, port: 3456, host: '127.0.0.1' })

    assert.deepEqual(result, { ok: true, commit: COMMIT })
    assert.equal(calls.length, 1)
    assert.match(calls[0], /raw\.githubusercontent\.com\/Daanmal\/ZermeloAlert\/main\/ZermeloAlert-Setup\.bat$/)
    assert.equal(spawned.length, 1)
    assert.equal(spawned[0].command, 'cmd.exe')
    assert.equal(spawned[0].options.detached, true)
    assert.equal(spawned[0].options.env.PORT, '3456')
    assert.equal(spawned[0].options.env.HOST, '127.0.0.1')

    const launcher = spawned[0].args.at(-1)
    const launcherText = readFileSync(launcher, 'utf8')
    assert.match(launcherText, /ping -n 11 127\.0\.0\.1/)
    assert.match(launcherText, /ZermeloAlert-Setup\.bat" \/hidden/)
    assert.equal(
      readFileSync(path.join(path.dirname(launcher), 'ZermeloAlert-Setup.bat'), 'utf8'),
      SETUP_SCRIPT,
    )

    const marker = JSON.parse(readFileSync(path.join(directory, 'data', 'update.json'), 'utf8'))
    assert.equal(marker.commit, COMMIT)
    assert.equal(marker.requestedAt, 123)

    const status = await updater.check()
    assert.equal(status.updateAvailable, false)

    rmSync(path.dirname(launcher), { recursive: true, force: true })
  })

  it('does not touch anything when the download is not the setup script', async () => {
    const { localAppData, root, dataFile } = workspace()
    let spawned = 0
    const updater = createUpdater({
      root,
      dataFile,
      localAppData,
      platform: 'win32',
      fetchImpl: async () => new Response('<html>Not found</html>', { status: 200 }),
      spawnImpl: () => {
        spawned += 1
        return { unref() {} }
      },
    })

    await assert.rejects(updater.start({ commit: COMMIT }), /does not look like Zermelo Alert/)
    assert.equal(spawned, 0)
  })
})
