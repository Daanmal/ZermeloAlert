# Zermelo Alert

Zermelo Alert watches your Zermelo timetable and sends a notification to your phone when a lesson is cancelled, disappears, or changes its time, room, teacher or group. The notification includes the details, for example `Room: 204 → 112`.

It is a small program that runs on your own computer. You do not need to know how to program: you install one free program on your computer, download this app, and type two commands. Then you open the dashboard in your browser.

> **Important:** in this setup, the app only checks your timetable while it is running. Your computer must be on, awake and online, and the terminal window must stay open. While the app is off or the computer is asleep, checks pause. When it runs again, it compares the timetable with the last saved state, so it can still warn about changes to lessons that are upcoming or started less than 15 minutes ago. Lessons that started more than 15 minutes ago are not announced. For all-day warnings, run it on a device that stays on — see [Keeping it running](#keeping-it-running).

## What it warns you about

- A lesson is **cancelled**, or a cancelled lesson first appears in your timetable.
- A lesson **disappears** from the timetable (deleted or hidden by the school), with its last known time, teacher and room.
- A lesson's **time**, **room**, **teacher** or **group** changes, with the old and new value in the notification.
- Several changes to the same lesson are combined into one notification, so a moved lesson does not ring four times.
- Every warning type has its own switch: keep cancellations, for example, but turn off group changes.
- Breaks, activities and meetings are ignored, and so are lessons that started more than 15 minutes ago.
- The dashboard shows the next two weeks of your timetable and a history of warnings with their details.
- Linking does **not** send a backlog of old cancellations, so your phone stays quiet during setup.

## What you need

All of this is free. You do not need an account for Node.js or ntfy, and you do not need a credit card.

| What | Where to get it | What it is for |
| --- | --- | --- |
| **Node.js** | [nodejs.org → LTS](https://nodejs.org/en/download) | The engine that runs Zermelo Alert |
| **Zermelo Alert** | [Download the ZIP](https://github.com/Daanmal/ZermeloAlert/archive/refs/heads/main.zip) | The app itself |
| **ntfy** | [ntfy.sh/app](https://ntfy.sh/app) | Sends the notifications to your phone |
| **A Zermelo link code** | Your school's Zermelo portal (Step 6) | Lets the app read your timetable |

You also need:

- A Windows 10/11 PC, a Mac, or a Linux computer. It cannot run on a phone or tablet; those only run the ntfy app.
- An internet connection.
- A computer that can stay on while you want warnings. A laptop is fine, but it must be awake and online. See [Keeping it running](#keeping-it-running).
- About 10–15 minutes.

If the GitHub download link asks you to sign in, use the GitHub account that was given access to the project — or ask whoever shared the app with you for the ZIP file.

## Step 1 — Install Node.js

**Node.js** is a free program that runs apps written in JavaScript. Zermelo Alert is written in JavaScript, so it needs Node.js to run. **npm** is a helper that is installed together with Node.js; it downloads the libraries the app needs. You will not have to write any code.

1. Open <https://nodejs.org/en/download>.
2. Download the **LTS** version for your computer:
   - **Windows:** the **Windows Installer (.msi)**.
   - **Mac:** the **macOS Installer (.pkg)**.
   - **Linux:** use your distribution's package manager, or the installer on that page.
3. Open the downloaded file and click **Next** / **Continue** through the installer. Accept the defaults.
   - On Windows you can leave the optional **Tools for Native Modules** unchecked; this app does not need it.
   - On a Mac you may need to enter your Mac password.
4. You do not need to open Node.js after installing it. It will be used when you start the app.

The app needs Node.js 20.11 or newer. The current LTS version is newer than that, so the LTS download is always fine. If Node.js 20.11 or newer is already installed, you can skip this step; you can check later with `node --version`.

## Step 2 — Download Zermelo Alert

1. Open <https://github.com/Daanmal/ZermeloAlert>.
2. Click the green **Code** button and choose **Download ZIP**.
3. Open your Downloads folder and unzip the file:
   - **Windows:** right-click the ZIP → **Extract All…** → **Extract**.
   - **Mac:** double-click the ZIP.
4. Move the extracted folder somewhere you will remember, such as **Documents**. The folder should contain `package.json`, `server`, `public` and this `README.md`. If you see only a folder inside a folder, open it until you find those files.
5. Do not try to run the app from inside the ZIP preview. Extract it first.

If you already received the app folder from someone else, you can skip this step.

## Step 3 — Open a terminal in the app folder

A **terminal** is a text window where you type commands. Every computer has one. You will use it to install and start the app.

### Windows

1. Open the extracted app folder in File Explorer.
2. Click the address bar at the top (the bar that shows the folder path), type `cmd`, and press **Enter**.
3. A black **Command Prompt** window opens, already in the app folder.

If that does not work, open **Command Prompt** from the Start menu, type `cd ` (with a space), drag the app folder from File Explorer into the window, and press **Enter**.

### Mac

1. Open **Terminal**: press **Command (⌘) + Space**, type `Terminal`, and press **Enter**.
2. Type `cd ` (the letters c and d followed by a space), then drag the app folder from Finder into the Terminal window. Press **Enter**.
3. The Terminal should now be in the app folder.

You can also right-click the folder in Finder → **Services** → **New Terminal at Folder**, if that option is enabled.

### Linux

Open a terminal, type `cd ` and drag the folder in, or type `cd ~/Downloads/ZermeloAlert-main`, then press **Enter**.

### Check that you are in the right folder

Type `dir` on Windows or `ls` on Mac/Linux and press **Enter**. You should see `package.json` in the list. If you do not, you are in the wrong folder: use `cd` to go to the folder that contains `package.json`.

Then check that Node.js is ready:

```text
node --version
npm --version
```

The first command should print `v20.11.0` or a newer version, and the second a version number. If you see “not recognized” or “command not found”, see [Troubleshooting](#troubleshooting).

## Step 4 — Install and start the app

In the same terminal window, type this and press **Enter**:

```text
npm install
```

Wait while it downloads the libraries the app needs. This can take a minute. Warnings during the install are normal; an error is not (see [Troubleshooting](#troubleshooting)). **You only need to do this once.**

Then start the app:

```text
npm start
```

You should see something like:

```text
Zermelo Alert is running on http://127.0.0.1:3000 (listening on 127.0.0.1)
```

Open your browser and go to <http://localhost:3000> (or the address printed in the terminal). `localhost` and `127.0.0.1` both mean “this computer”: the address only works on the computer that is running the app.

> **Keep this terminal window open.** The app is running inside it. You can minimize the window, but if you close it — or shut down the computer — the app stops and no warnings are sent until you start it again.

To stop the app later, click the terminal window and press **Ctrl + C**.

Do not double-click `public/index.html`; the dashboard only works through the running app.

If you see an error instead of the “running” message, jump to [Troubleshooting](#troubleshooting).

## Step 5 — Set up notifications on your phone

1. On the dashboard, find the **Push warnings** card.
2. Press **Generate** next to **ntfy topic**. The app fills in a long random name, such as `zermelo-alert-7f3k2m`. This is the channel your phone will listen to. Keep the name.
   - Anyone who knows this topic name can read the messages on the public `ntfy.sh` server, so use **Generate** instead of a guessable name such as `school`.
3. Install the free **ntfy** app on your phone: <https://ntfy.sh/app>
   - **iPhone/iPad:** App Store.
   - **Android:** Google Play or F-Droid.
   - Or open <https://ntfy.sh> in a browser on your phone and use the web app.
4. Subscribe to your topic:
   - **Phone app:** tap **+** (or **Subscribe to topic**), type or paste the exact topic from the dashboard, and confirm.
   - **Web app:** type the topic at the top of the page and click **Subscribe**.
5. Back on the dashboard:
   - Turn on **Send push warnings**.
   - Tick the kinds of warnings you want. All six are on by default.
   - Press **Save**.
6. Press **Send test**. A sample notification should arrive within a few seconds. On an iPhone, allow notifications if the app asks.

If the test does not arrive, see [Troubleshooting](#troubleshooting). Do not continue until the test works: the real warnings use the same path.

## Step 6 — Connect your Zermelo timetable

1. In the **Zermelo connection** card, type your school's portal name — the part before `.zportal.nl`.
   - Example: if your school's Zermelo is at `https://mijnschool.zportal.nl`, type `mijnschool`. The card adds `.zportal.nl` for you.
2. Get a link code:
   - Open your school's Zermelo portal and go to **Koppelingen → Koppel App**.
   - The dashboard's **Open the portal** link takes you straight to that page once you have typed your school name.
   - The portal shows a code such as `441 440 997 507`.
3. Type the code into **Link code** and press **Connect Zermelo**.
4. The first check records your timetable. It deliberately does **not** send notifications for lessons that were already cancelled or changed before you connected.
5. You should now see your name and the next two weeks of lessons.

The code can be used once. In exchange, the app receives a link that lasts about a year; the dashboard warns you before it expires. If the code has expired, generate a fresh one and use **Use a new link code**. The code belongs to your own Zermelo account, so the app only ever sees your timetable. Do not share it. Use a personal link code from **Koppel App**; a partner token belongs to a partner account, not to you, and will not work.

## Step 7 — Choose what you get warned about

On the dashboard:

- **Push warnings:** tick or untick **Cancelled lessons**, **Removed lessons**, **Time changes**, **Room changes**, **Teacher changes** and **Group changes**. Press **Save** after changing them.
- **Watcher:** choose how often Zermelo is checked (60 seconds by default). The new interval is applied immediately and saved.

The app ignores breaks, activities and meetings, and it does not warn about lessons that started more than 15 minutes ago. The dashboard always shows the current timetable, even for those lessons.

## Keeping it running

The app only checks the timetable while it is running, so:

- Keep the terminal window open. Minimize it instead of closing it. You can close the browser tab; the app keeps running in the terminal.
- Keep the computer awake and connected to the internet. A laptop with the lid closed usually goes to sleep, which pauses the checks; when it wakes, the app resumes by itself.
- After a shutdown, or if you closed the terminal, open a terminal in the app folder and run `npm start` again. You do **not** need to run `npm install` again.
- While the app is off, warnings are delayed rather than lost: the first check compares the timetable with the last saved state, so it can still warn about changes to lessons that are upcoming or started less than 15 minutes ago. Lessons that started more than 15 minutes ago are not announced.

For warnings throughout the day, run the app on something that stays on: an old laptop, a Raspberry Pi, a home server, or a small VPS. The [Linux service example](#run-it-permanently-on-linux-systemd) shows how to start it automatically on Linux.

> The dashboard has no login screen. By default it is only reachable from the computer it runs on. Do not open it to the internet without a password in front of it — see [Privacy and safety](#privacy-and-safety).

## Troubleshooting

| Problem | What to try |
| --- | --- |
| `node` or `npm` is not recognized / command not found | Node.js is not installed, or the terminal was opened before the installation finished. Close the terminal, open a new one in the app folder, and try `node --version` again. If it still fails, reinstall the **LTS** version; on Windows make sure **Add to PATH** is selected. |
| PowerShell says `npm.ps1 cannot be loaded because running scripts is disabled` | Use **Command Prompt** instead: click the folder's address bar, type `cmd`, and press Enter. The steps above use Command Prompt for this reason. |
| `npm install` stops with `EACCES` or “permission denied” | The app folder is read-only or in a protected place. Move it to **Documents** or the **Desktop** and try again. Do not use `sudo`. |
| `npm install` cannot reach the network | Check your internet connection and try again. School or company Wi-Fi may block npm; try another network. |
| `npm start` says the port is already in use | Another copy of the app is already running. Close that terminal, or use another port. **Windows Command Prompt:** `set "PORT=3001" && npm start`. **Mac/Linux:** `PORT=3001 npm start`. Then open <http://localhost:3001>. |
| The dashboard does not open | Is the terminal still running `npm start`? Try <http://127.0.0.1:3000>. Look for red error text in the terminal. |
| The test notification does not arrive | Press **Save** before **Send test**. Check that the topic in ntfy is exactly the same as the dashboard (including dashes). Make sure notifications are allowed for ntfy and battery saver is not blocking it. Try the ntfy web app. Check the terminal for errors. |
| Zermelo says the link code is invalid or expired | Get a fresh code from **Koppelingen → Koppel App**. If you are already connected, press **Use a new link code**; otherwise paste the new code into the form and press **Connect Zermelo**. Codes are single-use and short-lived. Check that the school name is the part before `.zportal.nl`. |
| Zermelo says the token was rejected | The link expired or was revoked. Reconnect with a new link code; your warning settings stay. |
| No warning when a lesson changes | Check that the warning type is ticked and saved. The lesson must not have started more than 15 minutes ago. The app must be running. Wait up to one check interval (60 seconds by default). |
| The app pauses when the computer sleeps | That is expected: the process is suspended. When the computer wakes, the next check catches up on lessons that are upcoming or started less than 15 minutes ago. Keep the computer awake or use an always-on device for checks while you are away. |
| I closed the terminal by accident | Open a terminal in the app folder and run `npm start` again. The app reloads its saved timetable and can still warn about changes to lessons that are upcoming or started less than 15 minutes ago; lessons that started more than 15 minutes ago are not announced. |

## Privacy and safety

- The dashboard has **no login screen**. By default it listens only on `127.0.0.1`, so only your own computer can open it. Do not forward port 3000 or put the dashboard on the internet without authentication in front of it.
- `data/state.json` contains your Zermelo access token and your timetable. Never email it, put it in a shared folder, or commit it to git. The project's `.gitignore` already excludes `data/`.
- On the public `ntfy.sh` server, anyone who knows your topic name can read the messages. Use the **Generate** button and keep the topic to yourself. If you run your own ntfy server, you can enter it under **Advanced → ntfy server**.
- The app talks only to your Zermelo portal and your ntfy server.
- To stop sharing access, press **Disconnect** on the dashboard (this forgets the token and timetable on your computer). You can also remove the app's access in the Zermelo portal if your school offers that.
- To back up your link and settings, stop the app and copy `data/state.json` somewhere safe.

## Updating the app

1. Stop the app with **Ctrl + C**.
2. Copy the `data` folder somewhere safe. It contains your Zermelo link and settings.
3. Download the new ZIP and extract it into a new folder.
4. Copy your `data` folder into the new folder.
5. Open a terminal in the new folder, run `npm install` once (this is harmless even if nothing changed), then `npm start`.

If you use git instead of the ZIP, run `git pull`, then `npm install` if `package.json` changed, then `npm start`.

## Technical details

### Requirements

- Node.js **20.11 or newer**.
- One direct runtime dependency, Express, installed by `npm install` / `npm ci`.
- Outbound access to your Zermelo portal and your ntfy server.
- No database, no build step and no external service besides Zermelo and ntfy.

### Quick start for developers

```bash
npm ci
npm start
```

Open <http://localhost:3000>. For development with automatic restart:

```bash
npm run dev
```

Run the tests with:

```bash
npm test
```

### Configuration

| Variable           | Default            | Meaning                                                                                  |
| ------------------ | ------------------ | ---------------------------------------------------------------------------------------- |
| `PORT`             | `3000`             | HTTP port                                                                                |
| `HOST`             | `127.0.0.1`        | Bind address; `0.0.0.0` to listen on every interface                                      |
| `POLL_SECONDS`     | `60`               | Initial seconds between checks (15–3600); the dashboard setting takes over once saved    |
| `SCHOOL_TIME_ZONE` | `Europe/Amsterdam` | Time zone used in push messages                                                          |
| `DATA_FILE`        | `data/state.json`  | Where the link token, settings and timetable are stored                                  |
| `ZERMELO_BASE_URL` | —                  | Override the portal address (e.g. a test server)                                         |
| `NTFY_BASE_URL`    | —                  | Force an ntfy server, ignoring the dashboard setting                                     |

### How it works

1. `POST /api/v3/oauth/token?grant_type=authorization_code&code=…` exchanges your link code for a bearer token.
2. `GET /api/v3/users/~me` resolves your user code and display name.
3. Every check calls `GET /api/v3/appointments?user=…&start=…&end=…&fields=…` for the window from 12 hours ago to 14 days ahead.
4. Appointments come back as *versions*. The newest version per `appointmentInstance` wins, so a cancelled lesson is the version with `cancelled: true`.
5. The watcher compares each appointment with what it saw last time. A lesson that is now cancelled produces one warning; so does a changed time, room, teacher or group. Several changes to the same lesson are merged into one push, and a cancellation supersedes changes to the same lesson. A lesson that is no longer in the response (or arrives hidden) is announced as removed, using its last known time, teacher and room; a cancelled lesson that later disappears is not announced twice.
6. Each warning type has its own switch. A change of a type that is switched off is forgotten, not replayed when the switch goes back on.
7. The warning is published to ntfy as JSON (`POST <server>/` with `topic`, `title`, `message`, `priority: 4`, `tags`, and `click` to the portal). The message names the lesson, the current time, every old → new value, and the school's own change note when Zermelo provides one.
8. A failed send stays pending, with its old and new values, and is retried on the next check — including across a restart. History entries say whether the push was sent.

Checks run on the interval saved in the dashboard (`state.watcher.pollSeconds`, 15–3600 seconds); `POLL_SECONDS` only seeds a fresh install. The first check after connecting records the timetable and the current room/teacher/time values (the baseline). After that, new cancellations and changes are announced.

If five or more lessons vanish in one check, the removals are held for one confirmation check before they are pushed, so a temporary empty or partial Zermelo response cannot flood your phone. Smaller removals are immediate.

### Code map

| Path                | Role                                                    |
| ------------------- | ------------------------------------------------------- |
| `server/zermelo.js` | Zermelo API client and portal-name handling              |
| `server/lessons.js` | Appointment versions → lessons                          |
| `server/watcher.js` | Polling, cancellation/change/removal detection, alert history |
| `server/notifier.js`| ntfy delivery and warning text                           |
| `server/app.js`     | HTTP API and static dashboard                            |
| `server/store.js`   | Small JSON store on disk                                 |
| `public/`           | Dashboard (plain HTML, CSS and JS, no build step)        |

### API

| Route                          | Purpose                                  |
| ------------------------------ | ---------------------------------------- |
| `GET /api/state`               | Dashboard state (never includes the token) |
| `POST /api/connect`            | `{ school, code }` — link Zermelo        |
| `POST /api/disconnect`         | Remove the link and timetable            |
| `PATCH /api/settings`          | `{ notifications: { enabled, topic, baseUrl, events }, watcher: { pollSeconds } }` |
| `POST /api/check`              | Run a check now                          |
| `POST /api/test-notification`  | Send a sample warning                    |
| `GET /api/health`              | Liveness check                           |

### Tests

```bash
npm test
```

The suite covers cancellation, change and removal detection, the per-type switches, merged changes, pending retries, the mass-removal confirmation and the check interval, plus an end-to-end run of the HTTP API against a mock Zermelo portal and a local ntfy sink. No Zermelo account or internet access is needed.

### Run it permanently on Linux (systemd)

Checks only run while the process is running, so an always-on machine is the reliable option. Copy the app to `/opt/zermelo-alert`, make your Linux user the owner of that folder (`sudo chown -R your-user:your-user /opt/zermelo-alert`), and run `npm ci --omit=dev` there. Then create the unit below. Replace `your-user` with your Linux username, and if `command -v node` prints a path other than `/usr/bin/node`, put that path in `ExecStart`.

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

### Exposing the dashboard

The dashboard has no authentication, and `data/state.json` holds your Zermelo access token (written with mode `600`). The app listens on `127.0.0.1` by default, so only the machine it runs on can reach it. Bind to `0.0.0.0` only when a container or a reverse proxy needs it, and put authentication in front of it then.

```bash
HOST=0.0.0.0 PORT=3000 npm start   # reachable from your network
```

Do not forward the port straight to the internet.

### Limitations

- One Zermelo account per running instance.
- ntfy is the only notification channel (no email or SMS).
- A warning can be up to one check interval behind Zermelo.
- Cancellations, timetable changes and removals that already happened when you connected cannot be announced; only new ones are.
- Change and removal warnings follow the same 15-minute rule as cancellations: a lesson that already started more than 15 minutes ago is not pushed when it changes or disappears. The dashboard always shows the current timetable.
- A removal push uses the last known details of the lesson. A lesson that was already cancelled and later disappears does not send a second, removal warning.
- If five or more lessons vanish in one check, the app waits one check before pushing the removals, so a temporary empty or partial Zermelo response cannot flood your phone. Single removals are immediate.
- Removal detection follows Zermelo's appointment instance id. If a portal replaces an appointment with a new instance while keeping the same lesson, the old instance can be announced as removed even though the lesson is still on the timetable.
- Turning a warning type off also drops any undelivered warning of that type; it is not replayed later.
- The app is tested against the documented Zermelo v3 API with a mock portal. If your school's portal answers differently, the dashboard shows Zermelo's own error message; request shapes live in `server/zermelo.js`.
