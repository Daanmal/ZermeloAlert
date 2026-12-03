import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'

import { createStartup } from '../server/startup.js'

function workspace() {
  const base = mkdtempSync(path.join(tmpdir(), 'zermelo-alert-startup-'))
  const root = path.join(base, 'app')
  const home = path.join(base, 'home')
  mkdirSync(root, { recursive: true })
  mkdirSync(home, { recursive: true })
  return {
    base,
    root,
    home,
    cleanup: () => rmSync(base, { recursive: true, force: true }),
  }
}

/**
 * A spawn implementation that records every command and answers with the
 * result the test asks for. The child is a plain EventEmitter, which is all
 * `createStartup` needs.
 */
function fakeSpawn(handler) {
  const calls = []
  const spawnImpl = (command, args, options) => {
    const call = { command, args, options }
    calls.push(call)
    const result = handler(call) ?? { code: 0 }
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    process.nextTick(() => {
      if (result.stdout) child.stdout.emit('data', result.stdout)
      if (result.stderr) child.stderr.emit('data', result.stderr)
      if (result.error) child.emit('error', result.error)
      else child.emit('close', result.code ?? 0)
    })
    return child
  }
  return { spawnImpl, calls }
}

describe('start at login', () => {
  it('registers a hidden Windows launcher in the current user Run key', async () => {
    const files = workspace()
    try {
      writeFileSync(path.join(files.root, 'Start Zermelo Alert.vbs'), "' launcher")

      let installed = false
      const { spawnImpl, calls } = fakeSpawn((call) => {
        if (call.args[0] === 'query') {
          return installed ? { code: 0, stdout: 'ZermeloAlert REG_SZ ...' } : { code: 1 }
        }
        if (call.args[0] === 'add') {
          installed = true
          return { code: 0 }
        }
        if (call.args[0] === 'delete') {
          installed = false
          return { code: 0 }
        }
        return { code: 1 }
      })

      const startup = createStartup({
        root: files.root,
        home: files.home,
        platform: 'win32',
        spawnImpl,
        logger: { warn() {} },
      })

      assert.deepEqual(await startup.status(), {
        supported: true,
        enabled: false,
        method: 'registry',
        detail: 'Windows Run key (HKCU)',
        error: null,
      })

      const enabled = await startup.setEnabled(true)
      assert.equal(enabled.enabled, true)
      assert.equal(enabled.supported, true)

      const add = calls.find((call) => call.command === 'reg.exe' && call.args[0] === 'add')
      assert.ok(add)
      assert.deepEqual(add.args.slice(0, 4), [
        'add',
        'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
        '/v',
        'ZermeloAlert',
      ])
      const value = add.args[add.args.indexOf('/d') + 1]
      const vbs = path.win32.join(files.root, 'Start Zermelo Alert.vbs')
      assert.equal(value, `wscript.exe "${vbs}" /background`)
      assert.match(value, /wscript\.exe/)
      assert.match(value, /\/background$/)

      const disabled = await startup.setEnabled(false)
      assert.equal(disabled.enabled, false)
      assert.ok(calls.some((call) => call.command === 'reg.exe' && call.args[0] === 'delete'))
    } finally {
      files.cleanup()
    }
  })

  it('reports a registry query failure without throwing', async () => {
    const files = workspace()
    try {
      const { spawnImpl } = fakeSpawn(() => ({ code: 2, stderr: 'access denied' }))
      const startup = createStartup({
        root: files.root,
        home: files.home,
        platform: 'win32',
        spawnImpl,
        logger: { warn() {} },
      })
      const status = await startup.status()
      assert.equal(status.supported, true)
      assert.equal(status.enabled, false)
      assert.match(status.error, /access denied/)
    } finally {
      files.cleanup()
    }
  })

  it('writes and removes a macOS LaunchAgent', async () => {
    const files = workspace()
    try {
      const { spawnImpl, calls } = fakeSpawn(() => ({ code: 0 }))
      const startup = createStartup({
        root: files.root,
        home: files.home,
        platform: 'darwin',
        uid: 501,
        nodePath: '/usr/local/bin/node',
        spawnImpl,
        logger: { warn() {} },
      })

      assert.equal((await startup.status()).enabled, false)

      const enabled = await startup.setEnabled(true)
      assert.equal(enabled.enabled, true)
      assert.equal(enabled.method, 'launch-agent')

      const plistFile = path.join(files.home, 'Library', 'LaunchAgents', 'com.zermeloalert.app.plist')
      const plist = readFileSync(plistFile, 'utf8')
      assert.match(plist, /<string>com\.zermeloalert\.app<\/string>/)
      assert.match(plist, /<key>ProgramArguments<\/key>/)
      assert.match(plist, /<string>\/usr\/local\/bin\/node<\/string>/)
      assert.match(plist, /<string>.*server\/index\.js<\/string>/)
      assert.match(plist, /<key>WorkingDirectory<\/key>/)
      assert.match(plist, /<key>RunAtLoad<\/key>\s*<true\/>/)
      assert.match(plist, /<key>StandardOutPath<\/key>/)
      assert.match(plist, /data\/launcher\.log/)

      const bootstrap = calls.find((call) => call.command === 'launchctl' && call.args[0] === 'bootstrap')
      assert.ok(bootstrap)
      assert.equal(bootstrap.args[1], 'gui/501')
      assert.equal(bootstrap.args[2], plistFile)

      const disabled = await startup.setEnabled(false)
      assert.equal(disabled.enabled, false)
      assert.ok(calls.some((call) => call.command === 'launchctl' && call.args[0] === 'bootout'))
      assert.throws(() => readFileSync(plistFile, 'utf8'), /ENOENT/)
    } finally {
      files.cleanup()
    }
  })

  it('escapes XML in the LaunchAgent paths', async () => {
    const files = workspace()
    try {
      const specialRoot = path.join(files.base, 'A & B')
      mkdirSync(specialRoot, { recursive: true })
      const startup = createStartup({
        root: specialRoot,
        home: files.home,
        platform: 'darwin',
        nodePath: '/usr/local/bin/node',
        spawnImpl: fakeSpawn(() => ({ code: 0 })).spawnImpl,
        logger: { warn() {} },
      })
      await startup.setEnabled(true)
      const plist = readFileSync(
        path.join(files.home, 'Library', 'LaunchAgents', 'com.zermeloalert.app.plist'),
        'utf8',
      )
      assert.match(plist, /A &amp; B/)
      assert.doesNotMatch(plist, /A & B/)
    } finally {
      files.cleanup()
    }
  })

  it('uses a systemd user unit when systemd is available', async () => {
    const files = workspace()
    try {
      let enabled = false
      const { spawnImpl, calls } = fakeSpawn((call) => {
        if (call.args[0] === 'show-environment') return { code: 0 }
        if (call.args.includes('is-enabled')) return enabled ? { code: 0, stdout: 'enabled' } : { code: 1 }
        if (call.args.includes('enable') && !call.args.includes('is-enabled')) {
          enabled = true
          return { code: 0 }
        }
        if (call.args.includes('disable')) {
          enabled = false
          return { code: 0 }
        }
        return { code: 0 }
      })

      const startup = createStartup({
        root: files.root,
        home: files.home,
        platform: 'linux',
        nodePath: '/usr/bin/node',
        spawnImpl,
        logger: { warn() {} },
      })

      const before = await startup.status()
      assert.equal(before.method, 'systemd')
      assert.equal(before.enabled, false)

      const after = await startup.setEnabled(true)
      assert.equal(after.enabled, true)

      const unitFile = path.join(files.home, '.config', 'systemd', 'user', 'zermelo-alert.service')
      const unit = readFileSync(unitFile, 'utf8')
      assert.match(unit, /Description=Zermelo Alert/)
      assert.match(unit, /WorkingDirectory=/)
      assert.match(unit, /ExecStart="\/usr\/bin\/node" ".*server\/index\.js"/)
      assert.match(unit, /Restart=on-failure/)
      assert.match(unit, /WantedBy=default\.target/)
      assert.ok(calls.some((call) => call.args.join(' ') === '--user daemon-reload'))
      assert.ok(calls.some((call) => call.args.join(' ') === '--user enable --now zermelo-alert'))

      const disabled = await startup.setEnabled(false)
      assert.equal(disabled.enabled, false)
      assert.ok(calls.some((call) => call.args.join(' ') === '--user disable --now zermelo-alert'))
      assert.throws(() => readFileSync(unitFile, 'utf8'), /ENOENT/)
    } finally {
      files.cleanup()
    }
  })

  it('falls back to an XDG autostart entry when systemd is unavailable', async () => {
    const files = workspace()
    try {
      const { spawnImpl } = fakeSpawn((call) => {
        if (call.args[0] === 'show-environment') return { code: 1 }
        return { code: 1 }
      })
      const startup = createStartup({
        root: files.root,
        home: files.home,
        platform: 'linux',
        nodePath: '/usr/bin/node',
        spawnImpl,
        logger: { warn() {} },
      })

      const before = await startup.status()
      assert.equal(before.method, 'xdg')
      assert.equal(before.enabled, false)

      const enabled = await startup.setEnabled(true)
      assert.equal(enabled.method, 'xdg')
      assert.equal(enabled.enabled, true)

      const desktopFile = path.join(files.home, '.config', 'autostart', 'zermelo-alert.desktop')
      const desktop = readFileSync(desktopFile, 'utf8')
      assert.match(desktop, /Type=Application/)
      assert.match(desktop, /Exec="\/usr\/bin\/node" ".*server\/index\.js"/)
      assert.match(desktop, /Terminal=false/)

      const disabled = await startup.setEnabled(false)
      assert.equal(disabled.enabled, false)
      assert.throws(() => readFileSync(desktopFile, 'utf8'), /ENOENT/)
    } finally {
      files.cleanup()
    }
  })

  it('reports unsupported platforms without throwing', async () => {
    const files = workspace()
    try {
      const startup = createStartup({
        root: files.root,
        home: files.home,
        platform: 'aix',
        spawnImpl: fakeSpawn().spawnImpl,
        logger: { warn() {} },
      })
      const status = await startup.status()
      assert.deepEqual(status, {
        supported: false,
        enabled: false,
        method: null,
        detail: null,
        error: 'Starting at login is not supported on aix.',
      })
      const changed = await startup.setEnabled(true)
      assert.equal(changed.supported, false)
      assert.equal(changed.enabled, false)
    } finally {
      files.cleanup()
    }
  })

  it('turns a spawn failure into a readable error instead of throwing', async () => {
    const files = workspace()
    try {
      writeFileSync(path.join(files.root, 'Start Zermelo Alert.vbs'), "' launcher")
      const spawnImpl = () => {
        throw new Error('spawn reg.exe ENOENT')
      }
      const startup = createStartup({
        root: files.root,
        home: files.home,
        platform: 'win32',
        spawnImpl,
        logger: { warn() {} },
      })
      const status = await startup.status()
      assert.equal(status.supported, true)
      assert.equal(status.enabled, false)
      assert.match(status.error, /spawn reg\.exe ENOENT/)
    } finally {
      files.cleanup()
    }
  })
})
