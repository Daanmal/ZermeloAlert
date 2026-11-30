# Zermelo Alert

Zermelo Alert watches your own Zermelo timetable and sends a push warning the moment a lesson is cancelled, disappears from the timetable, or changes its time, room, teacher or group — with the details in the notification.

It is a small self-hosted app: one Node process, a dashboard on `http://localhost:3000`, a check every 60 seconds (adjustable), and warnings through [ntfy](https://ntfy.sh) (free apps for iOS, Android and the web, no account needed). Each kind of warning has its own switch.

## What it does

- Links to your Zermelo account with a personal link code, the same code the Zermelo app uses.
- Reads your appointments at the interval you choose (default 60 seconds) and keeps the newest version of each appointment.
- Warns when a lesson is cancelled or when a cancelled lesson first appears in your timetable. It never warns twice about the same cancellation.
- Warns when a lesson disappears from your timetable (deleted or hidden by the school), showing its last known time, teacher and room. It never warns twice about the same removal.
- Warns when a scheduled lesson's **room**, **teacher**, **time** or **group** changes, and shows the old and new value in the push (e.g. `Room: 204 → 112`).
- Combines several changes to one lesson into one warning, so a moved lesson does not ring four times.
- Lets you switch every warning type on or off independently — cancellations, removals, time, room, teacher and group changes — for example keep cancellations but turn off group changes.
- Skips breaks, activities and meetings, and lessons that already started more than 15 minutes ago.
- Shows the coming two weeks of your timetable (cancelled lessons marked) and a history of warnings with their change details.
- Records cancellations and the timetable's current state when you connect **without** pushing a backlog, so linking does not flood your phone.

## Requirements

Node.js 20.11 or newer. No database and no service besides Zermelo and ntfy.

## Quick start

```bash
npm install
npm start
```

Open <http://localhost:3000>.

1. **Zermelo connection**: enter your school's portal name (the part before `.zportal.nl`) and a link code.
2. **Push warnings**: press *Generate* to get a random ntfy topic, switch warnings on, tick the kinds of warnings you want and press *Save*. Press *Send test* to confirm your phone receives it.
3. Install the ntfy app and subscribe to the same topic (the dashboard links to it).
4. **Watcher**: choose how often Zermelo is checked. The setting is saved and applied immediately, without a restart.

### Where to get a link code

In your school's Zermelo portal open **Koppelingen → Koppel App**. The portal shows a code such as `441 440 997 507`. The dashboard links straight to that page once you type your school name.

The code can be exchanged once and the resulting token is valid for about a year, which is why the app asks for it only when you connect or reconnect. When the link expires, the dashboard warns you and **Use a new link code** lets you paste a fresh one without losing your settings. The code belongs to *your* Zermelo account, so the app only ever sees your own timetable. A partner token is not supported: those belong to a partner account, not to you.

## Keep it running

A cancellation is only caught while the process is running, so run it on something that stays on — a Raspberry Pi, a small VPS, or an always-on computer at home.

```ini
# /etc/systemd/system/zermelo-alert.service
[Unit]
Description=Zermelo Alert
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=zermelo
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

### Before you expose it

The dashboard has no login screen, and `data/state.json` holds your Zermelo access token (written with mode `600`). The app listens on `127.0.0.1` by default, so only your own machine can reach it. Bind to `0.0.0.0` only when a container or a reverse proxy needs it, and put authentication in front of it then. Do not commit `data/`.

```bash
HOST=0.0.0.0 PORT=3000 npm start   # reachable from your network
```

ntfy topics on the public `ntfy.sh` server can be read by anyone who knows the name, so use the *Generate* button (or another long random topic) rather than a guessable name. Point the *Advanced → ntfy server* field at your own ntfy instance if you prefer.

## Configuration

| Variable            | Default              | Meaning                                                        |
| ------------------- | -------------------- | -------------------------------------------------------------- |
| `PORT`              | `3000`               | HTTP port                                                       |
| `HOST`              | `127.0.0.1`          | Bind address; `0.0.0.0` to listen on every interface             |
| `POLL_SECONDS`      | `60`                 | Initial seconds between checks (15–3600); the dashboard setting takes over once saved |
| `SCHOOL_TIME_ZONE`  | `Europe/Amsterdam`   | Time zone used in push messages                                 |
| `DATA_FILE`         | `data/state.json`    | Where the link token, settings and timetable are stored         |
| `ZERMELO_BASE_URL`  | —                    | Override the portal address (e.g. a test server)                |
| `NTFY_BASE_URL`     | —                    | Force an ntfy server, ignoring the dashboard setting            |

## How it works

1. `POST /api/v3/oauth/token?grant_type=authorization_code&code=…` exchanges your link code for a bearer token.
2. `GET /api/v3/users/~me` resolves your user code and display name.
3. Every check calls `GET /api/v3/appointments?user=…&start=…&end=…&fields=…` for the window from 12 hours ago to 14 days ahead.
4. Appointments come back as *versions*. The newest version per `appointmentInstance` wins, so a cancelled lesson is the version with `cancelled: true`.
5. The watcher compares each appointment with what it saw last time. A lesson that is now cancelled produces one warning; so does a changed time, room, teacher or group. Several changes to the same lesson are merged into one push, and a cancellation supersedes changes to the same lesson. A lesson that is no longer in the response (or arrives hidden) is announced as removed, using its last known time, teacher and room; a cancelled lesson that later disappears is not announced twice.
6. Each warning type has its own switch. A change of a type that is switched off is forgotten, not replayed when the switch goes back on.
7. The warning is published to ntfy as JSON (`POST <server>/` with `topic`, `title`, `message`, `priority: 4`, `tags`, and `click` to the portal). The message names the lesson, the current time, every old → new value, and the school's own change note when Zermelo provides one.
8. A failed send stays pending, with its old and new values, and is retried on the next check — including across a restart. History entries say whether the push was sent.

Checks run on the interval saved in the dashboard (`state.watcher.pollSeconds`, 15–3600 seconds); `POLL_SECONDS` only seeds a fresh install. The first check after connecting records the timetable and the current room/teacher/time values (the baseline). After that, new cancellations and changes are announced.

### Code map

| Path                | Role                                                    |
| ------------------- | ------------------------------------------------------- |
| `server/zermelo.js` | Zermelo API client and portal-name handling              |
| `server/lessons.js` | Appointment versions → lessons                          |
| `server/watcher.js` | Polling, cancellation/change detection, alert history    |
| `server/notifier.js`| ntfy delivery and warning text                           |
| `server/app.js`     | HTTP API and static dashboard                            |
| `server/store.js`   | Small JSON store on disk                                 |
| `public/`           | Dashboard (plain HTML, CSS and JS, no build step)        |

### API

| Route                     | Purpose                                  |
| ------------------------- | ---------------------------------------- |
| `GET /api/state`          | Dashboard state (never includes the token) |
| `POST /api/connect`       | `{ school, code }` — link Zermelo        |
| `POST /api/disconnect`    | Remove the link and timetable            |
| `PATCH /api/settings`     | `{ notifications: { enabled, topic, baseUrl, events }, watcher: { pollSeconds } }` |
| `POST /api/check`         | Run a check now                          |
| `POST /api/test-notification` | Send a sample warning                |
| `GET /api/health`         | Liveness check                           |

## Tests

```bash
npm test
```

The suite covers cancellation, change and removal detection, the per-type switches, merged changes, pending retries and the check interval, plus an end-to-end run of the HTTP API against a mock Zermelo portal and a local ntfy sink. No Zermelo account or internet access is needed.

## Limitations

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
