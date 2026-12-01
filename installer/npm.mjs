/**
 * Finds the npm that installs the app's libraries.
 *
 * npm is normally the `npm` command on PATH. On Windows that is a batch shim
 * which can be stale or broken even though npm works in another terminal, so
 * the npm that ships inside the running Node.js installation is used as a
 * fallback.
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'

const PROBE_TIMEOUT_MS = 15000

/** Where official Node.js installations keep their bundled npm. */
export function bundledNpmCliPaths(nodePath = process.execPath) {
  const folder = path.dirname(nodePath)
  return [
    path.join(folder, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(folder, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ]
}

export function lastLine(text) {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  return lines.at(-1) ?? ''
}

function describeFailure(result) {
  if (result?.error) return result.error.message ?? String(result.error)
  const detail = lastLine(result?.stderr)
  return `exit code ${result?.status ?? 'unknown'}${detail ? `: ${detail}` : ''}`
}

/**
 * Returns `{ ok: true, label, command, args, shell }` for spawnSync, or
 * `{ ok: false, message }` when no npm can run.
 */
export function findNpm({
  platform = process.platform,
  execPath = process.execPath,
  exists = existsSync,
  run = spawnSync,
  timeout = PROBE_TIMEOUT_MS,
} = {}) {
  const attempts = []

  if (platform === 'win32') {
    attempts.push({
      label: 'npm from PATH',
      probeCommand: 'npm.cmd --version',
      installCommand: 'npm.cmd install --no-audit --no-fund',
      shell: true,
    })
  } else {
    attempts.push({
      label: 'npm from PATH',
      probeCommand: 'npm',
      probeArgs: ['--version'],
      installCommand: 'npm',
      installArgs: ['install', '--no-audit', '--no-fund'],
      shell: false,
    })
  }

  const cli = bundledNpmCliPaths(execPath).find((candidate) => exists(candidate))
  if (cli) {
    attempts.push({
      label: 'the npm bundled with Node.js',
      probeCommand: execPath,
      probeArgs: [cli, '--version'],
      installCommand: execPath,
      installArgs: [cli, 'install', '--no-audit', '--no-fund'],
      shell: false,
    })
  }

  const failures = []
  for (const attempt of attempts) {
    const probe = run(attempt.probeCommand, attempt.probeArgs, {
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
      timeout,
      windowsHide: true,
      shell: attempt.shell,
    })

    if (!probe?.error && probe?.status === 0) {
      return {
        ok: true,
        label: attempt.label,
        command: attempt.installCommand,
        args: attempt.installArgs,
        shell: attempt.shell,
      }
    }

    failures.push(`${attempt.label} (${describeFailure(probe)})`)
  }

  return {
    ok: false,
    message:
      'npm could not be started.\n' +
      `Tried ${failures.join(' and ')}.\n` +
      `The installer is running on Node.js ${process.versions.node} from ${execPath}.\n` +
      'If `npm --version` works in your terminal, close this window and start the installer again from there.\n' +
      'Otherwise install the current LTS version from https://nodejs.org/en/download and run the installer again.\n' +
      "On Linux you can also install npm with your distribution's package manager.",
  }
}
