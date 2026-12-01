import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

describe('Windows release installer', () => {
  it('builds the setup on a version tag and attaches it to the release', () => {
    const workflow = read('.github/workflows/release.yml')
    assert.match(workflow, /tags:\s*\r?\n\s*- 'v\*'/)
    assert.match(workflow, /installer\\windows\\ZermeloAlert\.iss/)
    assert.match(workflow, /dist\/ZermeloAlert-Setup\.exe/)
    assert.match(workflow, /softprops\/action-gh-release/)
  })

  it('installs per user and bundles the Node.js runtime', () => {
    const iss = read('installer/windows/ZermeloAlert.iss')
    assert.match(iss, /DefaultDirName=\{localappdata\}\\Programs\\ZermeloAlert/)
    assert.match(iss, /PrivilegesRequired=lowest/)
    assert.match(iss, /Source: "node\\\*"/)
    assert.match(iss, /Install Zermelo Alert\.bat/)
    assert.match(iss, /Start Zermelo Alert\.vbs/)
  })
})
