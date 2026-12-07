# Zermelo Alert

Zermelo Alert watches one or more Zermelo timetables and sends a push notification when a lesson is cancelled, disappears, changes, or is added. It can send to several phones or people at once, each with its own warning types, language, priority and quiet hours.

It runs on your own computer. You do not need to write code: run the installer, then set everything up in the dashboard. The dashboard follows your system's light or dark appearance; the **Theme** selector in the header switches between **Automatic**, **Light** and **Dark**.

**Ready to install?** Use the [automated installer](#automated-installer-recommended): one download on Windows that includes everything the app needs, or the installer inside the ZIP on macOS and Linux. Choose the [manual installer](#manual-installer-advanced) if you would rather manage the app folder yourself.

> **Important:** Zermelo Alert only checks the timetable while it is running. Keep the computer awake and online while you want warnings. On Windows the app runs without a console window; on macOS and Linux, the installer can register it to start when you sign in. When the app or computer was off, the next check compares the timetable with the last saved state and can still warn about lessons that are upcoming or started less than 15 minutes ago.

## Contents

- [What it warns you about](#what-it-warns-you-about)
- [What you need](#what-you-need)
- [Install](#install)
- [Set up push destinations](#set-up-push-destinations)
- [Connect a Zermelo account](#connect-a-zermelo-account)
- [Choose what each destination gets](#choose-what-each-destination-gets)
- [Keeping it running](#keeping-it-running)
- [Updating the app](#updating-the-app)
- [Troubleshooting](#troubleshooting)
- [Privacy and safety](#privacy-and-safety)
- [Technical details](#technical-details)
- [Publishing a release](#publishing-a-release)

## What it warns you about

- A lesson is **cancelled**, or a cancelled lesson first appears in the timetable, even when it only scrolls into the 14-day window.
- A lesson **disappears** from the timetable, with its last known time, teacher and room.
- A lesson's **time**, **room**, **teacher** or **group** changes, with the old and new value in the notification.
- A **new lesson** appears inside the timetable the app has already seen after the baseline check, for example a substitution or a free hour that became a lesson. A lesson that only scrolls into the 14-day window is the normal timetable and is not announced.
- The lesson **content** changes. This is off by default because schools edit homework text often; turn it on per destination if you want it.
- Several changes to one lesson are combined into one push.
- Every warning type has its own switch, **per destination**. One phone can get cancellations and room changes, while another only gets cancellations.
- **Self-study and choice hours** are watched too, including optional lessons and study activities. The **Self-study and choice hours** switch can ignore them.
- **Multiple Zermelo accounts** can be watched at once, for example your own timetable and a child's.
- **Multiple push destinations** can be configured, each with its own ntfy topic, account routing, language (`English` or `Nederlands`), message style (`Detailed` or `Compact`), priority and quiet hours.
- **Quiet hours** postpone only the destination that configured them; other destinations still receive their warning. The postponed warning is sent after the quiet window.
- A **daily summary** lists today's lessons and cancellations once a day, in each destination's language.
- **Start at login** can keep the app running after a restart. It is offered during installation and can be changed in the dashboard.
- The dashboard shows the timetable and warning history. Linking does **not** send old cancellations, so the phone stays quiet during setup.

## What you need

All of this is free. You do not need an account for ntfy, and you do not need a credit card.

| What | Where to get it | What it is for |
| --- | --- | --- |
| **ntfy** | [ntfy.sh/app](https://ntfy.sh/app) | Sends notifications to each phone or computer. |
| **A Zermelo link code** | Your school's Zermelo portal | Lets the app read a timetable. One code per Zermelo account. |

You also need Windows 10/11, macOS or Linux — the app runs on a computer, not on a phone or tablet; those only run the ntfy app. That computer needs an internet connection and must stay on while you want warnings (see [Keeping it running](#keeping-it-running)). Setup takes about 10–15 minutes.

The Windows `ZermeloAlert-Setup.exe` includes Node.js. Every other route — the `.bat` script, the macOS and Linux installer, and the manual installer — needs **Node.js 20.11 or newer**. The app's installer checks the version and explains what to do if it is missing.

## Install

Zermelo Alert has two installer routes. On Windows the automated installer is one file that includes everything. On macOS and Linux there is no one-file installer: the automated route is the installer inside the ZIP, and it needs Node.js. The manual installer is for a folder or server you manage yourself.

### Automated installer (recommended)

#### Windows

1. Download **[ZermeloAlert-Setup.exe](https://github.com/Daanmal/ZermeloAlert/releases/latest/download/ZermeloAlert-Setup.exe)**. It includes the Node.js runtime, so there is nothing else to install first.
2. Double-click it. If Windows shows **Windows protected your PC**, choose **More info**, then **Run anyway**.
3. The installer copies the app to `%LOCALAPPDATA%\Programs\ZermeloAlert`, downloads the libraries it needs, offers a **Desktop shortcut** and **Start when I sign in** (press **Enter** to accept the recommended defaults), and opens the dashboard.
4. Next time, use the **Zermelo Alert** shortcut. It starts in the background without a console window.

Already have Node.js, or prefer a script? **[ZermeloAlert-Setup.bat](https://github.com/Daanmal/ZermeloAlert/releases/latest/download/ZermeloAlert-Setup.bat)** does the same install and needs Node.js 20.11 or newer. It downloads the app from the release, keeps `data/` and `node_modules/`, and starts the app. Keep its window open while you want warnings; use the **Zermelo Alert** shortcut next time to run without a window. Stop the app with **Stop app** before running it again. Running it again is how you update the app manually; your Zermelo link, settings and warning history are kept.

#### macOS and Linux

The installer is inside the download. It needs **Node.js 20.11 or newer**; if Node.js is missing, it tells you where to download it, and on macOS it opens the page for you.

1. Download the [ZIP](https://github.com/Daanmal/ZermeloAlert/archive/refs/heads/main.zip) and extract it to a folder you will remember, such as Documents. Do not run the app from inside the ZIP preview.
2. Start the installer:
   - **macOS:** Control-click (or right-click) **Install Zermelo Alert.command**, choose **Open**, then **Open** again if macOS asks.
   - **Linux:** open a terminal in the folder and run `bash install.sh`.
3. Wait until the installer says the app is ready. It downloads the libraries once, starts Zermelo Alert, offers **Start when I sign in**, and opens the dashboard. If no browser opens, go to <http://127.0.0.1:3000>.

Keep that window open while you want warnings; press Ctrl+C to stop. If you turned on **Start when I sign in**, the app starts again by itself after you sign in. You can also run the same command again later. If Zermelo Alert is already running, the installer opens the existing dashboard instead of starting a second copy.

### Manual installer (advanced)

Use this when you want the app in a folder you manage, for example on a server, a VPS, or a git checkout.

1. Install **Node.js 20.11 or newer** from <https://nodejs.org/en/download> (the LTS version). **npm** comes with it and downloads the app's libraries. On Windows accept the defaults and leave **Tools for Native Modules** unchecked; on Linux use your distribution's package manager or the installer on that page. You do not need to open Node.js after installing it.
2. Download the [ZIP](https://github.com/Daanmal/ZermeloAlert/archive/refs/heads/main.zip) and extract it, or run `git clone https://github.com/Daanmal/ZermeloAlert.git`.
3. Install the app from that folder:
   - **Windows, from the ZIP:** double-click **Install Zermelo Alert.bat**. It downloads the libraries, offers a **Desktop shortcut** and **Start when I sign in**, and starts the app.
   - **ZIP or git checkout, any system:** run `npm ci` to download the libraries, then `npm start`.
4. Open <http://127.0.0.1:3000>.

This copy has no automatic updater. For a ZIP install, stop the app, extract the new ZIP into a new folder, copy your old `data/` folder into it, run `npm ci` there, and start the app from there. For a git checkout, run `git pull`, `npm ci` when `package.json` changed, then `npm start`. `npm ci` needs internet access; school or company Wi-Fi sometimes blocks npm.

For development, `npm run dev` restarts the app when you edit a file, and `npm test` runs the test suite. See [Technical details](#technical-details).

## Set up push destinations

Each destination is one ntfy topic, for example your phone, a parent's phone, or a tablet.

1. On the dashboard, find **Push destinations** and press **Add**.
2. Press **Generate** next to **ntfy topic**. Give the destination a name such as `My phone` or `Parents`.
   - Anyone who knows the topic name can read messages on the public `ntfy.sh` server. Use **Generate** instead of a guessable name such as `school`.
3. Install the free **ntfy** app on the device: <https://ntfy.sh/app>.
4. Subscribe to that exact topic in ntfy.
5. Back in the destination card, choose:
   - **Send me:** which warning types this destination receives. All are on except **Content**.
   - **Accounts:** all Zermelo accounts, or one specific account.
   - **Priority:** 1 (low) to 5 (urgent). The default is 4.
   - **Message:** Detailed includes old and new values and the school note; Compact puts everything on one line.
   - **Language:** English or Nederlands.
   - **Quiet hours:** for this destination only. Warnings that arrive inside the window stay pending and are sent after it ends.
6. Press **Save destinations**.
7. Press **Send test** on the destination. A sample notification should arrive within a few seconds.

Repeat for every phone or person who should receive warnings. A destination with **Quiet hours** on does not block the other destinations.

## Connect a Zermelo account

1. In **Zermelo accounts**, press **Add**.
2. Type your school's portal name — the part before `.zportal.nl`. For `https://mijnschool.zportal.nl`, type `mijnschool`.
3. Open your school's Zermelo portal and go to **Koppelingen → Koppel App**. The dashboard's **Open the portal** link goes there once the school name is filled in.
4. Copy the link code from the portal and press **Connect Zermelo**.
5. The first check records the timetable and deliberately does not warn about lessons that were already cancelled or changed. You should see the account and its lessons in the dashboard.
6. To add another account, press **Add** again. Give it a name such as `Sam` or `Alex` so the destinations and push titles can tell the accounts apart.

Each Zermelo account needs its own link code. A code can be used once. In exchange, the app receives a link that lasts about a year; the dashboard warns before it expires. Use **Reconnect** on an account when it expires or is revoked. **Remove** deletes that account's token, timetable and warning history from this computer.

Use a personal link code from **Koppel App**. A partner token belongs to a partner account and will not read your timetable.

## Choose what each destination gets

Open each destination card and adjust it independently:

- **Warning types:** cancelled, removed, new lesson, time, room, teacher, group and content. Changes of a type that is switched off are forgotten, not replayed when it is switched on again.
- **Accounts:** route a destination to all accounts or to one account. Add another destination if several people should each follow a different account.
- **Language and message style:** each destination gets its own text. Push titles include the account name when more than one account is watched.
- **Priority and quiet hours:** per destination.
- **Watcher:** the check interval (60 seconds by default, 15–3600 seconds) is global. **Self-study and choice hours** is global too. **Stop app** stops the process until you start it again.
- **Daily summary:** turn on **Send a summary at the start of the day** and choose a time. Every enabled destination that follows at least one account receives it in its own language and at its own priority; quiet hours apply. Each destination gets it at most once per day. A destination that failed is retried after about 10 minutes without repeating it on destinations that already received it.

## Keeping it running

- On Windows the app runs in the background without a console window; you can close the browser tab. Use **Stop app** to stop it.
- **Start when I sign in** is offered during installation and can be changed under **App** in the dashboard. On Windows it uses a per-user Run entry; on macOS a LaunchAgent; on Linux a systemd user service when available, otherwise an XDG autostart entry.
- Keep the computer awake and connected to the internet. A laptop with the lid closed usually sleeps and pauses checks; the app resumes after waking.
- If the app is not running, start it again with the **Zermelo Alert** shortcut (Windows) or the installer (macOS/Linux). You do not need to install anything again.

For warnings throughout the day, run the app on something that stays on: an old laptop, a Raspberry Pi, a home server, or a small VPS. The [Linux systemd example](#run-it-permanently-on-linux-systemd) is useful for that.

## Updating the app

**Windows setup (`ZermeloAlert-Setup.exe` or `ZermeloAlert-Setup.bat`):** open the **App** card and press **Update app**. The app asks GitHub for the latest published release, downloads that release's attached setup script, and runs it hidden. The setup keeps `data/` and `node_modules/`, restarts the app, and the dashboard reopens when it is ready. The App card shows the installed and latest version and links to the release notes.

You can also run the installer again yourself: **[ZermeloAlert-Setup.exe](https://github.com/Daanmal/ZermeloAlert/releases/latest/download/ZermeloAlert-Setup.exe)** or **[ZermeloAlert-Setup.bat](https://github.com/Daanmal/ZermeloAlert/releases/latest/download/ZermeloAlert-Setup.bat)**. Stop the app first with **Stop app**; your Zermelo link, settings and warning history are kept.

The update download is tied to the release: the updater only accepts the setup script attached to the release and refuses a release without one. It does not download the `main` branch. As with any self-update, the app trusts GitHub over HTTPS; keep the release publishing account secure.

**ZIP install (macOS, Linux, or a Windows folder you extracted yourself):** this copy has no **Update app** button. Stop the app, download the new ZIP, extract it into a new folder, copy your old `data/` folder into it, and start the app from there with **Install Zermelo Alert.bat** (Windows), **Install Zermelo Alert.command** (macOS), `bash install.sh` (Linux), or `npm ci` and `npm start`. If you use git, run `git pull` and `npm ci` when `package.json` changed, then `npm start`.

## Troubleshooting

| Problem | What to try |
| --- | --- |
| `node` or `npm` is not recognized | The `.bat` script, the macOS/Linux installer and the manual installer need Node.js. Install the **LTS** version from <https://nodejs.org/en/download>, open a new terminal, and run `node --version`. On Windows make sure **Add to PATH** is selected. |
| Windows shows “Windows protected your PC” | Choose **More info**, then **Run anyway**. If that is missing, right-click the file → **Properties** → **Unblock** → **OK**. |
| The installer cannot download the libraries | Check the internet connection and run it again. School or company Wi-Fi can block npm; try another network. |
| The installer says the app is already running | Zermelo Alert is open in another window and the installer opened its dashboard. Use that window, or press **Stop app** and run the installer again. |
| Port 3000 is already in use | Close the other program, or start with another port: **Windows:** `set "PORT=3001" && npm start`; **macOS/Linux:** `PORT=3001 npm start`. Then open <http://127.0.0.1:3001>. |
| The dashboard does not open | Check that the app is still running. On Windows, read `data/launcher.log`; on macOS/Linux, look for red error text in the terminal. Try <http://127.0.0.1:3000>. |
| A test notification does not arrive | Press **Save destinations** first, then **Send test**. Check that the ntfy app is subscribed to exactly the same topic. Allow notifications for ntfy and check battery saver. |
| Zermelo says the link code is invalid or expired | Generate a fresh code in **Koppelingen → Koppel App** and use **Reconnect**. Check that the school name is the part before `.zportal.nl`. |
| The link expired | Use **Reconnect** on that account with a new code. The account, settings and destinations stay. |
| No warning when a lesson changes | Check the destination's warning types and account routing, then save. The lesson must be upcoming or started less than 15 minutes ago. The app must be running, and checks wait up to the poll interval. |
| Warning arrived after quiet hours | That is intentional: quiet hours postpone only that destination and the pending warning is sent after the window. |
| A destination failed but the other received the warning | Each destination has its own pending queue. The failed one retries on the next check without repeating the delivered one. |

## Privacy and safety

- The dashboard has **no login screen**. By default it listens only on `127.0.0.1`, so only your computer can open it. Do not put it on the internet without authentication in front of it.
- `data/state.json` contains your Zermelo access tokens, timetable and settings. Never email it, share it, or commit it. `.gitignore` excludes `data/`.
- On the public `ntfy.sh` server, anyone who knows a topic name can read its messages. Use **Generate** and keep each topic private. A self-hosted ntfy server can be entered per destination.
- The app talks to your Zermelo portal, the ntfy servers you configure, and GitHub when it checks for or downloads an app update.
- To stop sharing access, remove the account in the dashboard; that forgets its token and timetable on this computer. You can also revoke the app's access in the Zermelo portal.
- To back up a link and settings, stop the app and copy `data/state.json` somewhere safe.

## Technical details

### Requirements

- Node.js **20.11 or newer**, included in the Windows `ZermeloAlert-Setup.exe`; every other route needs it installed (see [What you need](#what-you-need)).
- One direct runtime dependency, Express, installed by `npm ci` / `npm install`.
- Outbound access to each Zermelo portal and each ntfy server.
- No database, no build step and no external service besides Zermelo, ntfy, and GitHub for app updates.

### Quick start for developers

```bash
npm ci
npm start
```

Open <http://localhost:3000>. For automatic restart while editing:

```bash
npm run dev
```

Run the tests with:

```bash
npm test
```

### Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `HOST` | `127.0.0.1` | Bind address; `0.0.0.0` to listen on every interface |
| `POLL_SECONDS` | `60` | Initial seconds between checks (15–3600); a saved dashboard setting takes over |
| `SCHOOL_TIME_ZONE` | `Europe/Amsterdam` | Time zone used in messages and digest dates |
| `DATA_FILE` | `data/state.json` | Where tokens, settings, timetable and history are stored |
| `ZERMELO_BASE_URL` | — | Override the portal address (for a test server) |
| `NTFY_BASE_URL` | — | Force an ntfy server, ignoring every destination's setting |

### State and behavior

`data/state.json` has `accounts[]`, `notifications.targets[]`, a global `watcher` and a `digest`. Each account keeps its own connection, timetable baseline, pending deliveries and warning history. Each destination keeps its own event filters, account routing, priority, quiet hours, language and template. The first destination created from a v1 state inherits the old topic and switches.

1. `POST /api/v3/oauth/token?grant_type=authorization_code&code=…` exchanges a link code for a bearer token.
2. `GET /api/v3/users/~me` resolves the user code and display name.
3. Every check calls `GET /api/v3/appointments` for the window from 12 hours ago to 14 days ahead.
4. `GET /api/v3/liveschedule` adds choice and self-study hours that the appointment list does not contain. If it fails, the normal timetable is still checked.
5. The newest appointment version per `appointmentInstance` wins.
6. The watcher compares each appointment with the last saved record. A cancellation, removal, new lesson, or time/room/teacher/group/content change is queued **per destination**. Several changes to one lesson are merged, and a cancellation supersedes other changes. A normal lesson only counts as new when it appears inside the part of the timetable the previous check already covered; anything beyond that horizon was simply not visible yet and is recorded quietly. A cancelled lesson is the exception: when it first appears, it is announced even if it only just scrolled into the window, because the cancellation itself is news.
7. A destination that is quiet, disabled, filtered out, or failing keeps its own queue. A delivered destination does not repeat the warning when the other retries. Queues survive a restart.
8. The first check after connecting records the baseline and sends nothing for pre-existing lessons. Later checks warn about new changes. After the app was off for a while, normal new lessons beyond the last watched window are recorded quietly instead of being announced as new.
9. If five or more lessons vanish in one check, removals are held for one confirmation check before pushing, so a temporary empty response cannot flood the phone.
10. Pushes go to ntfy as JSON. Each destination's language, template and priority are applied independently.
11. Failed pushes stay pending and retry on the next check. History entries record per-destination delivery, error and attempt count.

The check interval is saved in `state.watcher.pollSeconds` (15–3600); `POLL_SECONDS` only seeds a fresh install. The digest runs after a check when its local time has passed, once per destination per local day, and respects each destination's quiet hours.

### Code map

| Path | Role |
| --- | --- |
| `server/zermelo.js` | Zermelo API client and portal-name handling |
| `server/lessons.js` | Appointment versions and live choice hours → lessons |
| `server/store.js` | v2 state, v1 migration, destinations and digest |
| `server/watcher.js` | Multi-account polling, per-destination queues, digest |
| `server/notifier.js` | ntfy delivery, i18n, templates and quiet hours |
| `server/updater.js` | Latest-release check and release-attached updater |
| `server/startup.js` | Windows/macOS/Linux start-at-login registration |
| `server/app.js` | HTTP API and static dashboard |
| `server/index.js` | Process entry, listener and graceful shutdown |
| `installer/install.mjs` | Installer and launcher used by the three launcher files |
| `installer/desktop-shortcut.mjs` | Optional Windows Desktop shortcut |
| `installer/prompt.mjs` | Yes/no questions in the installer |
| `Start Zermelo Alert.vbs` | Windows hidden launcher (`/background` skips the browser) |
| `public/` | Dashboard (plain HTML, CSS and JS, no build step) |

### API

| Route | Purpose |
| --- | --- |
| `GET /api/state` | Dashboard state, never including tokens |
| `POST /api/accounts` | `{ school, code, label?, accountId? }` — add or reconnect an account |
| `PATCH /api/accounts/:id` | `{ label }` — rename an account |
| `DELETE /api/accounts/:id` | Remove an account and its history |
| `POST /api/accounts/:id/check` | Check one account now |
| `POST /api/connect` | Legacy alias for adding the first account |
| `POST /api/disconnect` | Legacy alias for removing every account |
| `PATCH /api/settings` | `{ notifications: { targets }, watcher: { pollSeconds, includeStudyHours }, digest: { enabled, time } }` |
| `POST /api/check` | Check every account now |
| `POST /api/test-notification` | Send a sample to one saved destination or form values |
| `GET /api/digest` | Daily summary status |
| `GET /api/startup` / `POST /api/startup` | Read or change start-at-login |
| `GET /api/update` / `POST /api/update` | Check or start a release update |
| `POST /api/stop` | Stop the app |
| `GET /api/health` | Liveness check |

### Tests

```bash
npm test
```

The suite covers v1→v2 migration, multiple accounts, per-destination filters and queues, quiet hours, added lessons, content changes, digest, start-at-login registration, release updates, the HTTP API against a mock Zermelo portal and a local ntfy sink, and the installer/launcher files. No Zermelo account or internet access is needed. Windows `.bat`/`.vbs`, macOS LaunchAgent, Linux systemd and live ntfy/GitHub behavior are tested as far as possible without those machines or services.

### Run it permanently on Linux (systemd)

Copy the app to `/opt/zermelo-alert`, make your user the owner, and run `npm ci --omit=dev`. Then create a unit (replace `your-user`, and use the path printed by `command -v node`):

```ini
# /etc/systemd/system/zermelo-alert.service
[Unit]
Description=Zermelo Alert
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=your-user
WorkingDirectory=/opt/zermelo-alert
ExecStart=/usr/bin/node server/index.js
Environment=HOST=127.0.0.1
Environment=PORT=3000
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now zermelo-alert
```

The dashboard's **Start when I sign in** writes a per-user systemd unit when systemd is available, otherwise an XDG autostart entry.

### Exposing the dashboard

The dashboard has no authentication, and `state.json` holds Zermelo tokens. It listens on `127.0.0.1` by default. Bind to `0.0.0.0` only behind a reverse proxy with authentication, and never forward the port straight to the internet.

```bash
HOST=0.0.0.0 PORT=3000 npm start
```

### Limitations

- ntfy is the only notification channel (no email or SMS).
- At most 5 Zermelo accounts and 10 push destinations per install.
- A warning can be up to one check interval behind Zermelo.
- Cancellations, additions and changes that happened before a connection's baseline cannot be announced; only later ones are.
- A lesson that started more than 15 minutes ago is not pushed when it changes or disappears. The dashboard still shows it.
- Removal detection follows the appointment instance id. A portal that replaces an instance while keeping the same lesson can announce the old instance as removed.
- Self-study and choice hours are recognised from Zermelo's `optional` flag, the `choice`/`study` types, or study-like activity subjects. Schools that name them differently may be treated as ordinary activities.
- A daily summary is tracked per destination. A destination that failed retries after about 10 minutes, while destinations that already received it do not get a duplicate. Persistent failures are shown in the dashboard until the next attempt.
- The app is tested against the documented Zermelo v3 API with a mock portal. If a school's portal answers differently, the dashboard shows Zermelo's error message.

## Publishing a release

The version in `package.json` is `2.2.0`. The release workflow publishes the release by itself: bump `version` in `package.json` (and `package-lock.json`), commit with the release notes in `.github/release-notes/v<version>.md`, and push to `main`. The workflow tags that commit `v<version>`, runs the tests, builds the Windows setup files and publishes the GitHub release.

```text
npm version 2.2.1 --no-git-tag-version
git add package.json package-lock.json .github/release-notes/
git commit -m "Release 2.2.1"
git push origin main
```

A pushed tag publishes too, and it must match `package.json`:

```text
git tag -a v2.0.0 -m "Zermelo Alert 2.0.0"
git push origin v2.0.0
```

A version that already has a published release is skipped, so an ordinary push to `main` runs one short job and nothing else. An existing tag is only reused when its own `package.json` carries that same version; a tag left by a hand-made draft release at another commit is moved to the pushed commit and rebuilt, so a release cannot ship older code under a new version. A build that failed after its tag was created is retried by the next push to `main`, which publishes that tag. You can also start the workflow from **Actions** → **Windows installer** → **Run workflow**: it tags the current `main` when the tag is still missing, otherwise it builds the existing tag. The tag is created with the workflow token, which does not start a second workflow run, so the run that creates the tag also publishes it.

Release notes come from `.github/release-notes/<tag>.md` when that file exists, otherwise GitHub's generated notes are used. Editing that file and pushing to `main` replaces the notes of a release that is already published, without rebuilding it.

`.github/workflows/release.yml` builds `ZermeloAlert-Setup.bat` from the repository, pins its ZIP URL to the tag, attaches it as `ZermeloAlert-Setup.bat` and the identical `ZermeloAlertWin.bat`, bundles Node.js into `ZermeloAlert-Setup.exe`, and publishes all three on the GitHub release. The dashboard updater reads `/releases/latest` and downloads the attached setup script. A release without that asset is not offered as a one-click update.

Creating a release by hand on GitHub (**Releases** → **Draft a new release**) does not add the assets, because a release made there does not start a workflow run. Let the workflow publish it instead, or replace the assets yourself.
