import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

import {
  SHORTCUT_FILENAME,
  buildCreateCommand,
  buildStatusCommand,
  createDesktopShortcut,
  readShortcutStatus,
  shortcutOffer,
} from '../installer/desktop-shortcut.mjs'

const TARGET = 'C:\\Users\\Sam\\Documents\\Zermelo Alert\\Install Zermelo Alert.bat'
const FOLDER = 'C:\\Users\\Sam\\Documents\\Zermelo Alert'
const ICON = `${FOLDER}\\public\\icon.ico`

function decodeScript(command) {
  const index = command.args.indexOf('-EncodedCommand')
  assert.notEqual(index, -1, 'the command should carry an encoded PowerShell script')
  return Buffer.from(command.args[index + 1], 'base64').toString('utf16le')
}

function fakeRun(result) {
  return (command) => {
    assert.ok(command?.args?.length > 0, 'a PowerShell command is passed to the runner')
    return { status: 0, stdout: '', stderr: '', error: null, ...result }
  }
}

describe('shortcut PowerShell commands', () => {
  const commands = [
    ['status', buildStatusCommand(TARGET)],
    ['create', buildCreateCommand({ targetPath: TARGET, workingDirectory: FOLDER, iconPath: ICON })],
  ]

  it('runs Windows PowerShell without a profile and with an encoded command', () => {
    for (const [, command] of commands) {
      assert.deepEqual(command.args.slice(0, 6), [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-EncodedCommand',
      ])
      assert.match(command.args[6], /^[A-Za-z0-9+/]+={0,2}$/)
    }
  })

  it('keeps the PowerShell code plain ASCII', () => {
    for (const [, command] of commands) {
      assert.match(decodeScript(command), /^[\x00-\x7f]*$/)
    }
  })

  it('looks in the Desktop folder reported by Windows', () => {
    for (const [, command] of commands) {
      const script = decodeScript(command)
      assert.match(script, /\[Environment\]::GetFolderPath\('Desktop'\)/)
      assert.match(script, /Join-Path \$desktop \$env:ZERMELO_ALERT_NAME/)
    }
    assert.equal(SHORTCUT_FILENAME, 'Zermelo Alert.lnk')
    assert.equal(buildStatusCommand(TARGET).env.ZERMELO_ALERT_NAME, SHORTCUT_FILENAME)
  })

  it('creates the shortcut with the Windows scripting host', () => {
    const script = decodeScript(commands[1][1])
    assert.match(script, /New-Object -ComObject WScript\.Shell/)
    assert.match(script, /CreateShortcut\(\$link\)/)
    assert.match(script, /\$shortcut\.TargetPath = \$env:ZERMELO_ALERT_TARGET/)
    assert.match(script, /\$shortcut\.Arguments = ''/)
    assert.match(script, /\$shortcut\.WorkingDirectory = \$env:ZERMELO_ALERT_FOLDER/)
    assert.match(script, /\$shortcut\.IconLocation/)
    assert.match(script, /\$shortcut\.Save\(\)/)
  })

  it('compares an existing shortcut with this copy of the app', () => {
    const command = buildStatusCommand(TARGET)
    const script = decodeScript(command)
    assert.match(script, /Test-Path -LiteralPath \$link/)
    assert.match(script, /CreateShortcut\(\$link\)\.TargetPath/)
    assert.match(script, /'current'/)
    assert.match(script, /'stale'/)
    assert.equal(command.env.ZERMELO_ALERT_TARGET, TARGET)
  })

  it('passes paths through environment variables without changing them', () => {
    const options = {
      targetPath: "C:\\Users\\O'Brien\\My Apps\\Zermelo Alert\\Install Zermelo Alert.bat",
      workingDirectory: "C:\\Users\\O'Brien\\My Apps\\Zermelo Alert",
      iconPath: "C:\\Users\\O'Brien\\My Apps\\Zermelo Alert\\public\\icon.ico",
    }
    const command = buildCreateCommand(options)
    assert.deepEqual(command.env, {
      ZERMELO_ALERT_NAME: SHORTCUT_FILENAME,
      ZERMELO_ALERT_TARGET: options.targetPath,
      ZERMELO_ALERT_FOLDER: options.workingDirectory,
      ZERMELO_ALERT_ICON: options.iconPath,
    })

    const script = decodeScript(command)
    assert.ok(!script.includes(options.targetPath), 'paths should not be pasted into the script')
    assert.ok(!script.includes("O'Brien"), 'quotes in a path should stay out of the script')
  })

  it('skips the icon when the installer does not have one', () => {
    const command = buildCreateCommand({ targetPath: TARGET, workingDirectory: FOLDER })
    assert.equal(command.env.ZERMELO_ALERT_ICON, '')
    assert.match(decodeScript(command), /if \(\$env:ZERMELO_ALERT_ICON -and/)
  })
})

describe('Windows background launcher', () => {
  const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8')

  it('starts the batch file hidden and asks it to keep its output', () => {
    const vbs = read('Start Zermelo Alert.vbs')
    assert.match(vbs, /Install Zermelo Alert\.bat/)
    assert.match(vbs, /--hidden/)
    assert.match(vbs, /shell\.Run .*, 0, False/i)
    assert.match(vbs, /Chr\(34\)/)
    assert.match(vbs, /WinHttp\.WinHttpRequest/)
    assert.match(vbs, /url & "\/api\/health"/)
    assert.match(vbs, /shell\.Run url, 1, False/)
    assert.match(vbs, /WScript\.Quit/)
    assert.match(vbs, /LCase\(WScript\.Arguments\(index\)\) = "\/background"/)
    assert.match(vbs, /If background Then WScript\.Quit/)
    assert.match(vbs, /extra = extra & " --background"/)
  })

  it('relaunches itself hidden once the libraries are installed', () => {
    const bat = read('Install Zermelo Alert.bat')
    assert.match(bat, /cscript\.exe .*Start Zermelo Alert\.vbs/)
    assert.match(bat, /--hidden/)
    assert.match(bat, /ZERMELO_ALERT_LOG/)
    assert.match(bat, /Starting Zermelo Alert >"data\\launcher\.log"/)
    assert.match(bat, /call "%~f0" %\* >>"data\\launcher\.log" 2>&1/)
    assert.match(bat, /if not defined HIDDEN pause/)
  })

  it('finds Node.js in its install folder when the window PATH is stale', () => {
    const bat = read('Install Zermelo Alert.bat')
    assert.match(bat, /if exist "%~dp0node\\node\.exe" set "NODE_EXE=%~dp0node\\node\.exe"/)
    assert.match(
      bat,
      /if not defined NODE_EXE for \/f "delims=" %%n in \('where node 2\^>nul'\) do if not defined NODE_EXE set "NODE_EXE=%%n"/,
    )
    assert.match(
      bat,
      /if exist "%ProgramFiles%\\nodejs\\node\.exe" set "STD_NODE=%ProgramFiles%\\nodejs\\node\.exe"/,
    )
    assert.match(bat, /if defined STD_NODE set "NODE_EXE=%STD_NODE%"/)
    assert.match(bat, /"%NODE_EXE%" "installer\\install\.mjs" %\*/)
    assert.match(bat, /Detected: Node\.js %NODE_VERSION% from "%NODE_EXE%"/)
  })

  it('explains when only the installer was downloaded', () => {
    const bat = read('Install Zermelo Alert.bat')
    assert.match(bat, /if not exist "package\.json" goto missing_app/)
    assert.match(bat, /if not exist "installer\\install\.mjs" goto missing_app/)
    assert.match(bat, /:missing_app/)
    assert.match(bat, /Download the whole app, extract the ZIP/)
  })

  it('checks the Node.js it found instead of trusting where alone', () => {
    const bat = read('Install Zermelo Alert.bat')
    assert.match(bat, /call :node_works/)
    assert.match(bat, /"%NODE_EXE%" -e "var v=process\.versions\.node/)
    assert.doesNotMatch(bat, /where node >nul 2>nul\r?\nif errorlevel 1 goto need_node/)
  })

  it('opens the log when a background start fails', () => {
    const bat = read('Install Zermelo Alert.bat')
    assert.match(bat, /:show_log/)
    assert.match(bat, /start "" notepad\.exe "%~dp0data\\launcher\.log"/)
    assert.equal(
      (bat.match(/if defined HIDDEN call :show_log/g) ?? []).length,
      3,
      'a missing app, a missing Node.js and a failed install should open the log',
    )

    const stopped = bat.slice(bat.indexOf(':app_stopped'), bat.indexOf(':install_failed'))
    assert.doesNotMatch(stopped, /:show_log/, 'a normal stop must not open the log')
  })

  it('points the desktop shortcut at the hidden launcher', () => {
    const installer = read('installer/install.mjs')
    assert.match(installer, /path\.join\(ROOT, 'Start Zermelo Alert\.vbs'\)/)
    assert.match(installer, /if \(HIDDEN \|\| process\.platform !== 'win32'/)
    assert.match(installer, /if \(HIDDEN && \(await isAppHealthy\(\)\)\)/)
  })
})

describe('what the installer asks', () => {
  it('asks nothing when the shortcut already starts this copy', () => {
    assert.equal(shortcutOffer('current'), null)
  })

  it('offers to create a missing shortcut', () => {
    const offer = shortcutOffer('missing')
    assert.match(offer.headline, /without opening this folder/)
    assert.match(offer.question, /^Create the shortcut\? \[Y\/n\] $/)
    assert.match(offer.declined, /No shortcut created/)
  })

  it('offers to replace a shortcut for another folder', () => {
    const offer = shortcutOffer('stale')
    assert.match(offer.headline, /starts Zermelo Alert in a different way or from another folder/)
    assert.match(offer.question, /^Replace the shortcut\? \[Y\/n\] $/)
    assert.match(offer.declined, /left as it is/)
  })

  it('offers to create when the status could not be read', () => {
    assert.match(shortcutOffer('unknown').question, /^Create the shortcut\? \[Y\/n\] $/)
  })
})

describe('reading an existing shortcut', () => {
  it('reports a shortcut that starts this copy', () => {
    assert.equal(readShortcutStatus(TARGET, fakeRun({ stdout: 'current\r\n' })), 'current')
    assert.equal(readShortcutStatus(TARGET, fakeRun({ stdout: '\uFEFFcurrent\n' })), 'current')
  })

  it('reports a shortcut that starts another folder', () => {
    assert.equal(readShortcutStatus(TARGET, fakeRun({ stdout: 'stale\n' })), 'stale')
  })

  it('reports a missing shortcut', () => {
    assert.equal(readShortcutStatus(TARGET, fakeRun({ stdout: 'missing\n' })), 'missing')
  })

  it('reports unknown when PowerShell fails or answers something else', () => {
    assert.equal(readShortcutStatus(TARGET, fakeRun({ status: 1 })), 'unknown')
    assert.equal(readShortcutStatus(TARGET, fakeRun({ error: new Error('not found') })), 'unknown')
    assert.equal(readShortcutStatus(TARGET, fakeRun({ stdout: 'WARNING: something\n' })), 'unknown')
    assert.equal(readShortcutStatus(TARGET, fakeRun({ stdout: 'present\n' })), 'unknown')
    assert.equal(readShortcutStatus(TARGET, fakeRun({ stdout: '' })), 'unknown')
  })

  it('reports unknown when the runner throws', () => {
    assert.equal(
      readShortcutStatus(TARGET, () => {
        throw new Error('boom')
      }),
      'unknown',
    )
  })
})

describe('creating the shortcut', () => {
  const options = { targetPath: TARGET, workingDirectory: FOLDER, iconPath: ICON }

  it('succeeds when PowerShell creates the shortcut', () => {
    const seen = []
    const result = createDesktopShortcut(options, (command) => {
      seen.push(command)
      return { status: 0, stdout: 'created\n', stderr: '', error: null }
    })
    assert.deepEqual(result, { ok: true, detail: '' })
    assert.equal(seen.length, 1)
    assert.equal(seen[0].env.ZERMELO_ALERT_TARGET, TARGET)
  })

  it('fails with the last error line when PowerShell exits with an error', () => {
    const result = createDesktopShortcut(
      options,
      fakeRun({ status: 1, stderr: 'WARNING: nope\r\nSHORTCUT_NOT_CREATED\r\n' }),
    )
    assert.equal(result.ok, false)
    assert.equal(result.detail, 'SHORTCUT_NOT_CREATED')
  })

  it('fails with the runner error when PowerShell cannot start', () => {
    const result = createDesktopShortcut(options, fakeRun({ error: new Error('spawn powershell.exe ENOENT') }))
    assert.equal(result.ok, false)
    assert.match(result.detail, /ENOENT/)
  })

  it('fails when the runner throws', () => {
    const result = createDesktopShortcut(options, () => {
      throw new Error('boom')
    })
    assert.equal(result.ok, false)
    assert.match(result.detail, /boom/)
  })
})
