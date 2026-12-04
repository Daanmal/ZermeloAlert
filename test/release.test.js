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

  it('publishes the release from a version bump on main', () => {
    const workflow = read('.github/workflows/release.yml')
    assert.match(workflow, /branches:\s*\r?\n\s*- main/)
    assert.match(workflow, /repos\/\$\{GITHUB_REPOSITORY\}\/git\/refs/)
    assert.match(workflow, /releases\/tags\/\$\{TAG\}/)
    assert.match(workflow, /needs\.resolve\.outputs\.release == 'true'/)
    assert.match(workflow, /tag_name: \$\{\{ needs\.resolve\.outputs\.tag \}\}/)
    assert.match(workflow, /ref: \$\{\{ needs\.resolve\.outputs\.tag \}\}/)
    assert.match(workflow, /permissions:\s*\r?\n\s*contents: write/)
    assert.match(workflow, /needs: \[resolve, test\]/)
    assert.match(workflow, /if: needs\.resolve\.outputs\.release == 'true'/)
    assert.match(workflow, /Only a run on main publishes a release/)
    assert.doesNotMatch(workflow, /^concurrency:/m)
    assert.match(workflow, /timeout-minutes: 60/)
  })

  it('runs every action on the current Node.js runtime', () => {
    const workflow = read('.github/workflows/release.yml')
    assert.match(workflow, /actions\/checkout@v7/)
    assert.match(workflow, /actions\/setup-node@v7/)
    assert.match(workflow, /softprops\/action-gh-release@v3/)
    assert.doesNotMatch(workflow, /actions\/checkout@v4/)
    assert.doesNotMatch(workflow, /actions\/setup-node@v4/)
    assert.doesNotMatch(workflow, /softprops\/action-gh-release@v2/)
  })

  it('only treats a missing release as unpublished', () => {
    const workflow = read('.github/workflows/release.yml')
    assert.match(workflow, /\*"HTTP 404"\*/)
    assert.match(workflow, /could not be checked; nothing was published/)
    assert.match(workflow, /timeout 60 git ls-remote/)
    assert.match(workflow, /Reading the tags failed with exit/)
    assert.match(workflow, /\[ "\$status" -ne 2 \]/)
  })

  it('rebuilds a release that is missing one of its assets', () => {
    const workflow = read('.github/workflows/release.yml')
    assert.match(workflow, /\["ZermeloAlert-Setup\.exe", "ZermeloAlert-Setup\.bat", "ZermeloAlertWin\.bat"\]/)
    assert.match(workflow, /- \[\.assets\[\]\.name\]/)
    assert.match(workflow, /is published without \$\{missing\}; rebuilding it/)
  })

  it('moves an existing tag that carries another version', () => {
    const workflow = read('.github/workflows/release.yml')
    assert.match(workflow, /contents\/package\.json\?ref=\$\{TAG\}/)
    assert.match(workflow, /carries version \$\{tag_version:-unknown\}, not \$\{VERSION\}/)
    assert.match(workflow, /git\/refs\/tags\/\$\{TAG\}" \\\n\s*--field sha="\$\{GITHUB_SHA\}" --field force=true/)
    assert.match(workflow, /\[ -z "\$missing" \] && \[ "\$stale_tag" != true \]/)
    assert.match(workflow, /was moved to \$\{GITHUB_SHA\}; rebuilding it/)
    assert.match(
      workflow,
      /releases\/tags\/\$\{TAG\}[\s\S]*--method PATCH "repos\/\$\{GITHUB_REPOSITORY\}\/git\/refs\/tags\/\$\{TAG\}"/,
    )
  })

  it('survives a tag that another run created first', () => {
    const workflow = read('.github/workflows/release.yml')
    assert.match(workflow, /\*"HTTP 422"\*/)
    assert.match(workflow, /was created by another run; building that tag/)
    assert.match(workflow, /Could not create \$\{TAG\}; nothing was published/)
  })

  it('does not rebuild a version that already has a release', () => {
    const workflow = read('.github/workflows/release.yml')
    assert.match(workflow, /is already published; nothing to build/)
    assert.match(workflow, /release=false/)
    assert.match(workflow, /workflow_dispatch:/)
  })

  it('takes the release notes from the repository', () => {
    const workflow = read('.github/workflows/release.yml')
    assert.match(workflow, /body_path: \.github\/release-notes\/\$\{\{ needs\.resolve\.outputs\.tag \}\}\.md/)
    assert.match(workflow, /release already begins with these notes/)
    assert.match(workflow, /--method PATCH "repos\/\$\{GITHUB_REPOSITORY\}\/releases\/\$\{release_id\}"/)
    assert.doesNotMatch(workflow, /--method PATCH "repos\/\$\{GITHUB_REPOSITORY\}\/releases\/tags\//)
    assert.match(workflow, /jq -Rs '\{body: \.\}'/)
    assert.match(workflow, /release == 'false' && github\.ref == 'refs\/heads\/main'/)
    const notes = read('.github/release-notes/v2.0.0.md')
    assert.match(notes, /2\.0\.0/)
    assert.match(notes, /Update app/)
  })

  it('installs per user and bundles the Node.js runtime', () => {
    const iss = read('installer/windows/ZermeloAlert.iss')
    assert.match(iss, /DefaultDirName=\{localappdata\}\\Programs\\ZermeloAlert/)
    assert.match(iss, /PrivilegesRequired=lowest/)
    assert.match(iss, /Source: "node\\\*"/)
    assert.match(iss, /Install Zermelo Alert\.bat/)
    assert.match(iss, /Start Zermelo Alert\.vbs/)
  })

  it('offers the downloaded setup script in the release', () => {
    const workflow = read('.github/workflows/release.yml')
    assert.match(workflow, /ZermeloAlert-Setup\.bat/)
  })

  it('refuses a tag that does not match package.json', () => {
    const workflow = read('.github/workflows/release.yml')
    assert.match(workflow, /Check the tag matches package\.json/)
    assert.match(workflow, /require\('\.\/package\.json'\)\.version/)
    assert.match(workflow, /tag#v/)
  })

  it('pins the release setup script to the tag and keeps the Windows alias', () => {
    const workflow = read('.github/workflows/release.yml')
    assert.match(workflow, /archive\/refs\/heads\/main\.zip/)
    assert.match(workflow, /archive\/refs\/tags\/\$tag\.zip/)
    assert.match(workflow, /\[Text\.Encoding\]::ASCII/)
    assert.match(workflow, /dist\\ZermeloAlert-Setup\.bat/)
    assert.match(workflow, /dist\\ZermeloAlertWin\.bat/)
  })

  it('attaches the exe and both setup-script names', () => {
    const workflow = read('.github/workflows/release.yml')
    assert.match(
      workflow,
      /files: \|\s*\r?\n\s*dist\/ZermeloAlert-Setup\.exe\s*\r?\n\s*dist\/ZermeloAlert-Setup\.bat\s*\r?\n\s*dist\/ZermeloAlertWin\.bat/,
    )
  })
})

describe('Dashboard update guard', () => {
  it('only offers an update when the release has a setup asset', () => {
    const app = read('public/app.js')
    assert.match(
      app,
      /canInstall =\s*info\.updateAvailable === true && info\.canUpdate === true && Boolean\(info\.setupDownloadUrl\)/,
    )
    assert.match(app, /button\.hidden = !canInstall/)
    assert.match(app, /manual\.hidden = canInstall \|\| !info\.updateAvailable/)
  })
})

describe('Windows setup script', () => {
  const setup = read('ZermeloAlert-Setup.bat')

  it('downloads the app ZIP and extracts it to a temporary folder', () => {
    assert.match(setup, /archive\/refs\/heads\/main\.zip/)
    assert.match(setup, /Invoke-WebRequest[\s\S]*Expand-Archive/)
    assert.match(setup, /TEMP_ROOT=%TEMP%\\ZermeloAlert-Setup/)
  })

  it('copies the app per user and keeps data and the installed libraries', () => {
    assert.match(setup, /INSTALL_DIR=%LOCALAPPDATA%\\Programs\\ZermeloAlert/)
    assert.match(setup, /robocopy[^\r\n]*\/E \/XD data node_modules/)
    assert.match(setup, /if errorlevel 8 goto copy_failed/)
  })

  it('runs the app installer from the installed folder', () => {
    assert.match(setup, /call "%INSTALL_DIR%\\Install Zermelo Alert\.bat"/)
    assert.match(setup, /cd \/d "%INSTALL_DIR%"/)
  })

  it('closes the updater console before its batch file deletes itself', () => {
    assert.match(
      setup,
      /start "" "%INSTALL_DIR%\\Start Zermelo Alert\.vbs"\r?\n\s*set "STOP_CODE=0"\r?\n\s*goto :stop\r?\n/,
    )
    assert.doesNotMatch(setup, /start "" "%INSTALL_DIR%\\Start Zermelo Alert\.vbs"\r?\n\s*exit/)
  })

  it('closes the updater console on every hidden exit, including errors', () => {
    assert.match(setup, /set "HIDDEN="\r?\nif \/i "%~1"=="\/hidden" set "HIDDEN=1"/)
    assert.match(setup, /set "HIDDEN=1"\r?\nset "STOP_CODE=0"/)
    assert.match(setup, /:stop\r?\n[\s\S]*?if defined HIDDEN exit\r?\nexit \/b %STOP_CODE%/)
    assert.match(setup, /set "STATUS=%ERRORLEVEL%"\r?\nset "STOP_CODE=%STATUS%"\r?\ngoto :stop/)
    assert.doesNotMatch(setup, /call :stop/)
    assert.doesNotMatch(setup, /exit \/b 1/)
    for (const label of [
      'app_running',
      'no_localappdata',
      'temp_failed',
      'download_failed',
      'extract_failed',
      'install_failed',
      'copy_failed',
    ]) {
      assert.match(setup, new RegExp(`:${label}\\r?\\n[\\s\\S]*?goto :stop`))
    }
  })

  it('does not track the main branch commit', () => {
    assert.doesNotMatch(setup, /commits\/main/)
    assert.doesNotMatch(setup, /update\.json/)
  })

  it('can restart the app hidden for the dashboard updater', () => {
    assert.match(setup, /"%~1"=="\/hidden"/i)
    assert.match(setup, /Start Zermelo Alert\.vbs/)
  })

  it('does not overwrite a running copy', () => {
    assert.match(setup, /\/api\/health/)
    assert.match(setup, /if "%ERRORLEVEL%"=="10" goto app_running/)
    assert.match(setup, /Stop it with "Stop app" in the dashboard/)
  })

  it('strands no temporary files behind and explains failures', () => {
    assert.match(setup, /rd \/s \/q "%TEMP_ROOT%"/)
    assert.match(setup, /:download_failed/)
    assert.match(setup, /:extract_failed/)
    assert.match(setup, /:copy_failed/)
    assert.match(setup, /pause/)
  })
})
