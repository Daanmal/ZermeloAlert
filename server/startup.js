import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
const VALUE_NAME = 'ZermeloAlert'
const MAC_LABEL = 'com.zermeloalert.app'
const LINUX_UNIT = 'zermelo-alert.service'
const LINUX_UNIT_NAME = 'zermelo-alert'

function messageOf(error) {
  return error?.message ? String(error.message) : String(error ?? 'Unknown error')
}

function xmlEscape(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

/** Quotes one systemd ExecStart argument, keeping spaces and accents intact. */
function systemdArgument(value) {
  return `"${String(value).replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
}

/** Quotes one XDG desktop Exec argument. */
function desktopArgument(value) {
  return `"${String(value).replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
}

/**
 * Start Zermelo Alert when the user signs in.
 *
 * The app is a local background watcher, so the operating system needs a small
 * registration: a Windows Run value, a macOS LaunchAgent, a systemd user unit,
 * or an XDG autostart entry. Everything that touches the machine is injectable
 * so the tests never write to the real home folder or run system tools.
 */
export function createStartup({
  root,
  platform = process.platform,
  home = homedir(),
  uid,
  nodePath = process.execPath,
  spawnImpl = spawn,
  existsImpl = existsSync,
  writeFileImpl = writeFileSync,
  mkdirImpl = mkdirSync,
  rmImpl = rmSync,
  logger = console,
} = {}) {
  const appRoot = path.resolve(String(root ?? process.cwd()))
  const userHome = path.resolve(String(home))
  const windowsScript = path.win32.join(appRoot, 'Start Zermelo Alert.vbs')
  const windowsValue = `wscript.exe "${windowsScript}" /background`

  const launchAgentFile = path.join(userHome, 'Library', 'LaunchAgents', `${MAC_LABEL}.plist`)
  const systemdUnitFile = path.join(userHome, '.config', 'systemd', 'user', LINUX_UNIT)
  const xdgAutostartFile = path.join(userHome, '.config', 'autostart', 'zermelo-alert.desktop')
  const macLogFile = path.join(appRoot, 'data', 'launcher.log')
  const serverEntry = path.join(appRoot, 'server', 'index.js')

  const state = (supported, enabled, method, detail, error = null) => ({
    supported,
    enabled,
    method,
    detail,
    error,
  })

  function run(command, args) {
    return new Promise((resolve) => {
      let child
      try {
        child = spawnImpl(command, args, {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        })
      } catch (error) {
        resolve({ code: null, stdout: '', stderr: '', error })
        return
      }

      let stdout = ''
      let stderr = ''
      let settled = false
      const finish = (result) => {
        if (settled) return
        settled = true
        resolve({ stdout, stderr, ...result })
      }

      child.stdout?.on?.('data', (chunk) => {
        stdout += String(chunk)
      })
      child.stderr?.on?.('data', (chunk) => {
        stderr += String(chunk)
      })
      child.once?.('error', (error) => finish({ code: null, error }))
      child.once?.('close', (code) => finish({ code, error: null }))
    })
  }

  function failureDetail(result) {
    const output = String(result.stderr ?? '').trim() || String(result.stdout ?? '').trim()
    if (output) return output.split(/\r?\n/).at(-1).slice(0, 240)
    if (result.error) return messageOf(result.error)
    return `The command exited with code ${result.code}.`
  }

  async function windowsStatus() {
    const result = await run('reg.exe', ['query', RUN_KEY, '/v', VALUE_NAME])
    if (result.error) {
      return state(true, false, 'registry', 'Windows Run key', messageOf(result.error))
    }
    if (result.code === 0) {
      return state(true, true, 'registry', 'Windows Run key (HKCU)')
    }
    if (result.code === 1) {
      return state(true, false, 'registry', 'Windows Run key (HKCU)')
    }
    return state(true, false, 'registry', 'Windows Run key', failureDetail(result))
  }

  async function windowsSet(enabled) {
    let error = null
    if (enabled) {
      const result = await run('reg.exe', [
        'add',
        RUN_KEY,
        '/v',
        VALUE_NAME,
        '/t',
        'REG_SZ',
        '/d',
        windowsValue,
        '/f',
      ])
      if (result.error) error = messageOf(result.error)
      else if (result.code !== 0) error = failureDetail(result)
    } else {
      const result = await run('reg.exe', ['delete', RUN_KEY, '/v', VALUE_NAME, '/f'])
      if (result.error) error = messageOf(result.error)
      // reg.exe exits with 1 when the value did not exist; that is not a failure.
      else if (result.code !== 0 && result.code !== 1) error = failureDetail(result)
    }

    const status = await windowsStatus()
    return { ...status, error: status.error ?? error }
  }

  function macPlist() {
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '<plist version="1.0">',
      '<dict>',
      '  <key>Label</key>',
      `  <string>${MAC_LABEL}</string>`,
      '  <key>ProgramArguments</key>',
      '  <array>',
      `    <string>${xmlEscape(nodePath)}</string>`,
      `    <string>${xmlEscape(serverEntry)}</string>`,
      '  </array>',
      '  <key>WorkingDirectory</key>',
      `  <string>${xmlEscape(appRoot)}</string>`,
      '  <key>RunAtLoad</key>',
      '  <true/>',
      '  <key>StandardOutPath</key>',
      `  <string>${xmlEscape(macLogFile)}</string>`,
      '  <key>StandardErrorPath</key>',
      `  <string>${xmlEscape(macLogFile)}</string>`,
      '</dict>',
      '</plist>',
      '',
    ].join('\n')
  }

  function macUid() {
    if (uid !== undefined && uid !== null && String(uid).trim() !== '') return String(uid).trim()
    if (typeof process.getuid === 'function') return String(process.getuid())
    return ''
  }

  async function macStatus() {
    const enabled = existsImpl(launchAgentFile)
    return state(true, enabled, 'launch-agent', `${MAC_LABEL} LaunchAgent`)
  }

  async function macSet(enabled) {
    let error = null
    if (enabled) {
      try {
        mkdirImpl(path.dirname(launchAgentFile), { recursive: true })
        mkdirImpl(path.dirname(macLogFile), { recursive: true })
        writeFileImpl(launchAgentFile, macPlist())
      } catch (writeError) {
        return state(true, false, 'launch-agent', `${MAC_LABEL} LaunchAgent`, messageOf(writeError))
      }

      // Writing the plist is enough for the next login. Loading it now makes
      // the setting effective immediately; a failure here is not fatal.
      const domain = `gui/${macUid()}`
      const result = await run('launchctl', ['bootstrap', domain, launchAgentFile])
      if (result.error) error = messageOf(result.error)
      else if (result.code !== 0) error = failureDetail(result)
    } else {
      const result = await run('launchctl', ['bootout', `gui/${macUid()}/${MAC_LABEL}`])
      if (result.error) error = messageOf(result.error)
      else if (result.code !== 0) {
        // Not loaded (or already removed) is fine; the plist is what matters.
        error = null
      }
      try {
        rmImpl(launchAgentFile, { force: true })
      } catch (removeError) {
        error = messageOf(removeError)
      }
    }

    const status = await macStatus()
    return { ...status, error: status.error ?? error }
  }

  async function systemdAvailable() {
    const result = await run('systemctl', ['--user', 'show-environment'])
    return !result.error && result.code === 0
  }

  async function systemdEnabled() {
    const result = await run('systemctl', ['--user', 'is-enabled', LINUX_UNIT_NAME])
    if (result.error) return { enabled: false, error: messageOf(result.error) }
    return { enabled: result.code === 0 && /enabled/i.test(String(result.stdout)), error: null }
  }

  function systemdUnit() {
    return [
      '[Unit]',
      'Description=Zermelo Alert',
      'After=network-online.target',
      'Wants=network-online.target',
      '',
      '[Service]',
      'Type=simple',
      `WorkingDirectory=${systemdArgument(appRoot)}`,
      `ExecStart=${systemdArgument(nodePath)} ${systemdArgument(serverEntry)}`,
      'Restart=on-failure',
      'RestartSec=5',
      '',
      '[Install]',
      'WantedBy=default.target',
      '',
    ].join('\n')
  }

  function xdgDesktop() {
    return [
      '[Desktop Entry]',
      'Type=Application',
      'Name=Zermelo Alert',
      'Comment=Watch the Zermelo timetable and send push warnings',
      `Exec=${desktopArgument(nodePath)} ${desktopArgument(serverEntry)}`,
      `Path=${appRoot}`,
      'Terminal=false',
      'X-GNOME-Autostart-enabled=true',
      '',
    ].join('\n')
  }

  async function linuxStatus() {
    const systemd = await systemdAvailable()
    if (systemd) {
      let enabled = false
      let error = null
      if (existsImpl(systemdUnitFile)) {
        const result = await systemdEnabled()
        enabled = result.enabled
        error = result.error
      }
      return state(true, enabled, 'systemd', `${LINUX_UNIT_NAME} systemd user service`, error)
    }

    const enabled = existsImpl(xdgAutostartFile)
    return state(true, enabled, 'xdg', 'XDG autostart entry')
  }

  async function linuxSet(enabled) {
    let error = null
    const systemd = await systemdAvailable()

    if (enabled) {
      if (systemd) {
        try {
          mkdirImpl(path.dirname(systemdUnitFile), { recursive: true })
          writeFileImpl(systemdUnitFile, systemdUnit())
        } catch (writeError) {
          return state(
            true,
            false,
            'systemd',
            `${LINUX_UNIT_NAME} systemd user service`,
            messageOf(writeError),
          )
        }

        const reload = await run('systemctl', ['--user', 'daemon-reload'])
        if (reload.error) error = messageOf(reload.error)
        else if (reload.code !== 0) error = failureDetail(reload)

        const result = await run('systemctl', ['--user', 'enable', '--now', LINUX_UNIT_NAME])
        if (!error) {
          if (result.error) error = messageOf(result.error)
          else if (result.code !== 0) error = failureDetail(result)
        }
      } else {
        try {
          mkdirImpl(path.dirname(xdgAutostartFile), { recursive: true })
          writeFileImpl(xdgAutostartFile, xdgDesktop())
        } catch (writeError) {
          return state(true, false, 'xdg', 'XDG autostart entry', messageOf(writeError))
        }
      }
    } else {
      if (systemd) {
        const result = await run('systemctl', ['--user', 'disable', '--now', LINUX_UNIT_NAME])
        if (result.error) error = messageOf(result.error)
        else if (result.code !== 0) {
          // The unit may never have been enabled; removing the file still
          // makes the setting off.
          error = null
        }
      }

      try {
        rmImpl(systemdUnitFile, { force: true })
        rmImpl(xdgAutostartFile, { force: true })
      } catch (removeError) {
        error = messageOf(removeError)
      }

      if (systemd) {
        const reload = await run('systemctl', ['--user', 'daemon-reload'])
        if (!error && reload.error) error = messageOf(reload.error)
      }
    }

    const status = await linuxStatus()
    return { ...status, error: status.error ?? error }
  }

  async function status() {
    try {
      if (platform === 'win32') return await windowsStatus()
      if (platform === 'darwin') return await macStatus()
      if (platform === 'linux') return await linuxStatus()
      return state(
        false,
        false,
        null,
        null,
        `Starting at login is not supported on ${platform}.`,
      )
    } catch (error) {
      logger.warn?.(`[startup] could not read the start-at-login setting: ${messageOf(error)}`)
      return state(
        platform === 'win32' || platform === 'darwin' || platform === 'linux',
        false,
        platform === 'win32'
          ? 'registry'
          : platform === 'darwin'
            ? 'launch-agent'
            : platform === 'linux'
              ? 'systemd'
              : null,
        null,
        messageOf(error),
      )
    }
  }

  async function setEnabled(enabled) {
    try {
      if (platform === 'win32') return await windowsSet(enabled === true)
      if (platform === 'darwin') return await macSet(enabled === true)
      if (platform === 'linux') return await linuxSet(enabled === true)
      return state(
        false,
        false,
        null,
        null,
        `Starting at login is not supported on ${platform}.`,
      )
    } catch (error) {
      logger.warn?.(`[startup] could not change the start-at-login setting: ${messageOf(error)}`)
      return state(
        platform === 'win32' || platform === 'darwin' || platform === 'linux',
        false,
        platform === 'win32'
          ? 'registry'
          : platform === 'darwin'
            ? 'launch-agent'
            : platform === 'linux'
              ? 'systemd'
              : null,
        null,
        messageOf(error),
      )
    }
  }

  return { status, setEnabled }
}
