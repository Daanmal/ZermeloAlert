import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { bundledNpmCliPaths, findNpm } from '../installer/npm.mjs'

const NODE = '/opt/node/bin/node'
const CLI = '/opt/node/bin/node_modules/npm/bin/npm-cli.js'

function fakeRun(replies) {
  const calls = []
  return {
    calls,
    run(command, args, options) {
      calls.push({ command, args, options })
      const reply = replies.shift() ?? { status: 0 }
      if (reply instanceof Error) {
        return { status: null, signal: null, stdout: '', stderr: '', error: reply }
      }
      return { status: 0, signal: null, stdout: '', stderr: '', error: null, ...reply }
    },
  }
}

describe('findNpm', () => {
  it('uses npm from PATH when it works', () => {
    const { run, calls } = fakeRun([{ status: 0, stdout: '10.8.2\n' }])
    const npm = findNpm({ platform: 'win32', execPath: NODE, exists: () => false, run })

    assert.equal(npm.ok, true)
    assert.equal(npm.label, 'npm from PATH')
    assert.equal(npm.command, 'npm.cmd install --no-audit --no-fund')
    assert.equal(npm.args, undefined)
    assert.equal(npm.shell, true)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].command, 'npm.cmd --version')
    assert.equal(calls[0].args, undefined)
    assert.equal(calls[0].options.shell, true)
  })

  it('falls back to the npm bundled with Node.js when the PATH shim fails', () => {
    const { run, calls } = fakeRun([
      { status: 1, stderr: 'npm ERR! broken\n' },
      { status: 0, stdout: '10.8.2\n' },
    ])
    const npm = findNpm({
      platform: 'win32',
      execPath: NODE,
      exists: (candidate) => candidate === CLI,
      run,
    })

    assert.equal(npm.ok, true)
    assert.equal(npm.label, 'the npm bundled with Node.js')
    assert.equal(npm.command, NODE)
    assert.deepEqual(npm.args, [CLI, 'install', '--no-audit', '--no-fund'])
    assert.equal(npm.shell, false)
    assert.equal(calls.length, 2)
    assert.equal(calls[1].command, NODE)
    assert.deepEqual(calls[1].args, [CLI, '--version'])
  })

  it('reports what was tried when no npm can run', () => {
    const { run } = fakeRun([{ status: 1, stderr: 'npm ERR! nope\n' }, new Error('spawn EPERM')])
    const npm = findNpm({
      platform: 'win32',
      execPath: NODE,
      exists: (candidate) => candidate === CLI,
      run,
    })

    assert.equal(npm.ok, false)
    assert.match(npm.message, /npm could not be started/)
    assert.match(npm.message, /npm from PATH \(exit code 1: npm ERR! nope\)/)
    assert.match(npm.message, /bundled with Node\.js \(spawn EPERM\)/)
    assert.ok(npm.message.includes(NODE))
    assert.ok(npm.message.includes(process.versions.node))
    assert.ok(npm.message.includes('nodejs.org'))
  })

  it('uses an argument list instead of a shell outside Windows', () => {
    const { run, calls } = fakeRun([{ status: 0 }])
    const npm = findNpm({ platform: 'linux', execPath: '/usr/bin/node', exists: () => false, run })

    assert.equal(npm.ok, true)
    assert.equal(npm.command, 'npm')
    assert.deepEqual(npm.args, ['install', '--no-audit', '--no-fund'])
    assert.equal(npm.shell, false)
    assert.deepEqual(calls[0].args, ['--version'])
    assert.equal(calls[0].options.shell, false)
  })
})

describe('bundledNpmCliPaths', () => {
  it('looks next to the Node.js binary and in its lib folder', () => {
    assert.deepEqual(bundledNpmCliPaths('/opt/node/bin/node'), [
      '/opt/node/bin/node_modules/npm/bin/npm-cli.js',
      '/opt/node/lib/node_modules/npm/bin/npm-cli.js',
    ])
  })
})
