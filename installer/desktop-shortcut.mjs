/**
 * Optional shortcut on the Windows Desktop.
 *
 * Creating a .lnk file needs the Windows scripting host, so two very small
 * PowerShell commands do the work: one reports whether the shortcut is already
 * there (and whether it still starts this copy), one creates it. Paths travel
 * in environment variables, which keeps spaces, apostrophes and accents intact
 * and lets the PowerShell code itself stay plain ASCII.
 */
import { spawnSync } from 'node:child_process'

export const SHORTCUT_LABEL = 'Zermelo Alert'
export const SHORTCUT_FILENAME = `${SHORTCUT_LABEL}.lnk`

// Both commands need the same shortcut location: the Desktop Windows reports,
// which is also right when OneDrive or a school moves it.
const PREAMBLE = `
$ErrorActionPreference = 'Stop'
$desktop = [Environment]::GetFolderPath('Desktop')
if (-not $desktop) { [Console]::Error.WriteLine('DESKTOP_NOT_FOUND'); exit 1 }
$link = Join-Path $desktop $env:ZERMELO_ALERT_NAME
`.trim()

const STATUS_SCRIPT = `${PREAMBLE}
if (-not (Test-Path -LiteralPath $link)) { 'missing'; exit 0 }
$shell = New-Object -ComObject WScript.Shell
$target = $shell.CreateShortcut($link).TargetPath
if ($target -and $target -eq $env:ZERMELO_ALERT_TARGET) { 'current' } else { 'stale' }
`

const CREATE_SCRIPT = `${PREAMBLE}
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($link)
$shortcut.TargetPath = $env:ZERMELO_ALERT_TARGET
$shortcut.Arguments = ''
$shortcut.WorkingDirectory = $env:ZERMELO_ALERT_FOLDER
$shortcut.Description = 'Start Zermelo Alert and open the dashboard'
$shortcut.WindowStyle = 1
if ($env:ZERMELO_ALERT_ICON -and (Test-Path -LiteralPath $env:ZERMELO_ALERT_ICON)) {
  $shortcut.IconLocation = $env:ZERMELO_ALERT_ICON + ',0'
}
$shortcut.Save()
if (-not (Test-Path -LiteralPath $link)) {
  [Console]::Error.WriteLine('SHORTCUT_NOT_CREATED')
  exit 1
}
'created'
`

function powershellCommand(script, environment) {
  return {
    args: [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64'),
    ],
    env: environment,
  }
}

/**
 * The words for the optional question, or null when there is nothing to ask
 * because the shortcut already starts this copy of the app.
 */
export function shortcutOffer(status) {
  if (status === 'current') return null
  if (status === 'stale') {
    return {
      headline:
        'The shortcut on your Desktop starts Zermelo Alert in a different way or from another folder, for example an older copy.',
      question: 'Replace the shortcut? [Y/n] ',
      declined: 'The old shortcut was left as it is.',
    }
  }
  return {
    headline: 'A shortcut on your Desktop starts Zermelo Alert next time without opening this folder.',
    question: 'Create the shortcut? [Y/n] ',
    declined: 'No shortcut created. Run the installer again if you want one.',
  }
}

export function buildStatusCommand(targetPath) {
  return powershellCommand(STATUS_SCRIPT, {
    ZERMELO_ALERT_NAME: SHORTCUT_FILENAME,
    ZERMELO_ALERT_TARGET: targetPath,
  })
}

export function buildCreateCommand({ targetPath, workingDirectory, iconPath = '' }) {
  return powershellCommand(CREATE_SCRIPT, {
    ZERMELO_ALERT_NAME: SHORTCUT_FILENAME,
    ZERMELO_ALERT_TARGET: targetPath,
    ZERMELO_ALERT_FOLDER: workingDirectory,
    ZERMELO_ALERT_ICON: iconPath,
  })
}

/**
 * Runs one PowerShell command. Output is only read as text, and both scripts
 * print ASCII tokens, so the code page of the console cannot corrupt what the
 * installer looks for.
 */
export function runPowerShell(command) {
  return spawnSync('powershell.exe', command.args, {
    encoding: 'utf8',
    env: { ...process.env, ...command.env },
    timeout: 15000,
    windowsHide: true,
  })
}

/** One place that turns a failed or throwing runner into a result object. */
function safely(run, command) {
  try {
    const result = run(command) ?? {}
    return {
      status: result.status ?? 1,
      stdout: result.stdout ?? '',
      stderr: result.stderr ?? '',
      error: result.error ?? null,
    }
  } catch (error) {
    return { status: 1, stdout: '', stderr: '', error }
  }
}

function lastLine(text) {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  return (lines.at(-1) ?? '').replace(/^\uFEFF/, '')
}

/**
 * 'missing' (no shortcut yet), 'current' (it starts this copy), 'stale' (it
 * starts another folder, for example an older download) or 'unknown' when
 * PowerShell is unavailable.
 */
export function readShortcutStatus(targetPath, run = runPowerShell) {
  const result = safely(run, buildStatusCommand(targetPath))
  if (result.error || result.status !== 0) return 'unknown'
  const answer = lastLine(result.stdout)
  return answer === 'missing' || answer === 'current' || answer === 'stale' ? answer : 'unknown'
}

export function createDesktopShortcut(options, run = runPowerShell) {
  const result = safely(run, buildCreateCommand(options))
  if (result.error) return { ok: false, detail: result.error.message ?? String(result.error) }
  if (result.status !== 0) return { ok: false, detail: lastLine(result.stderr) }
  return { ok: true, detail: '' }
}
