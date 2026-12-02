# Zermelo Alert

Zermelo Alert watches your Zermelo timetable and sends a notification to your phone when a lesson is cancelled, disappears, or changes its time, room, teacher or group. The notification includes the details, for example `Room: 204 → 112`.

It is a small program that runs on your own computer. You do not need to know how to program: you install one free program on your computer, download this app, and run the installer. The installer sets everything up and opens the dashboard in your browser.

> **Important:** in this setup, the app only checks your timetable while it is running. Your computer must be on, awake and online, and the app must stay running. On Windows it runs in the background without a window; on Mac and Linux, keep the Terminal window open. While the app is off or the computer is asleep, checks pause. When it runs again, it compares the timetable with the last saved state, so it can still warn about changes to lessons that are upcoming or started less than 15 minutes ago. Lessons that started more than 15 minutes ago are not announced. For all-day warnings, run it on a device that stays on — see [Keeping it running](#keeping-it-running).

## What it warns you about

- A lesson is **cancelled**, or a cancelled lesson first appears in your timetable.
- A lesson **disappears** from the timetable (deleted or hidden by the school), with its last known time, teacher and room.
- A lesson's **time**, **room**, **teacher** or **group** changes, with the old and new value in the notification.
- Several changes to the same lesson are combined into one notification, so a moved lesson does not ring four times.
- Every warning type has its own switch: keep cancellations, for example, but turn off group changes.
- **Self-study and choice hours** are watched too, including elective hours that Zermelo lists as an optional lesson or a study activity. Untick **Self-study and choice hours** to ignore them.
- Breaks, meetings and other activities are ignored, and so are lessons that started more than 15 minutes ago.
- The dashboard shows the next two weeks of your timetable and a history of warnings with their details.
- Linking does **not** send a backlog of old cancellations, so your phone stays quiet during setup.

## What you need

All of this is free. You do not need an account for Node.js or ntfy, and you do not need a credit card.

| What | Where to get it | What it is for |
| --- | --- | --- |
| **Node.js** | [nodejs.org → LTS](https://nodejs.org/en/download) | The engine that runs Zermelo Alert. Install the LTS version first (Step 1). |
| **Zermelo Alert** | [Windows setup script](https://github.com/Daanmal/ZermeloAlert/releases/latest/download/ZermeloAlert-Setup.bat) or [Download the ZIP](https://github.com/Daanmal/ZermeloAlert/archive/refs/heads/main.zip) | The app itself. The setup script downloads and installs it for you on Windows. |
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

The app needs Node.js 20.11 or newer. The current LTS version is newer than that, so the LTS download is always fine. If Node.js 20.11 or newer is already installed, you can skip this step; the installer in Step 4 checks the version for you. If Node.js is missing or too old, it says what to do; on Windows and Mac it opens the download page for you.

## Step 2 — Download Zermelo Alert

**Windows:** download **[ZermeloAlert-Setup.bat](https://github.com/Daanmal/ZermeloAlert/releases/latest/download/ZermeloAlert-Setup.bat)** and follow Step 4. It downloads and installs the app for you, so you can skip the ZIP steps below. Use the ZIP for Mac/Linux or if you prefer a manual install.

1. Open <https://github.com/Daanmal/ZermeloAlert>.
2. Click the green **Code** button and choose **Download ZIP**.
3. Open your Downloads folder and unzip the file:
   - **Windows:** right-click the ZIP → **Extract All…** → **Extract**.
   - **Mac:** double-click the ZIP.
4. Move the extracted folder somewhere you will remember, such as **Documents**. The folder should contain `package.json`, `server`, `public`, `install.sh`, `Install Zermelo Alert.bat`, `Install Zermelo Alert.command`, `Start Zermelo Alert.vbs` and this `README.md`. If you see only a folder inside a folder, open it until you find those files.
5. Do not try to run the app from inside the ZIP preview. Extract it first.

If you already received the app folder from someone else, you can skip this step.

## Step 3 — Open the app folder

**Windows setup script users:** skip this step; the script installs the app for you.

You do not need a terminal to install the app on Windows or Mac: you start the installer from File Explorer or Finder. On Linux you run it in a terminal.

- **Windows:** open the extracted folder in File Explorer.
- **Mac:** open the extracted folder in Finder.
- **Linux:** open a terminal, type `cd ` (with a space), drag the folder into the window and press **Enter**. You can also type `cd ~/Downloads/ZermeloAlert-main` and press **Enter**.

The folder should contain `package.json`, `server`, `public`, the installer files and this `README.md`. If you see only a folder inside a folder, open it until you find those files.

### Check that you are in the right folder (optional)

The installer checks Node.js for you. If you want to check yourself, open a terminal in the app folder, type `dir` on Windows or `ls` on Mac/Linux and press **Enter**: you should see `package.json`. Then run:

```text
node --version
npm --version
```

The first command should print `v20.11.0` or a newer version, and the second a version number. If you see “not recognized” or “command not found”, see [Troubleshooting](#troubleshooting).

## Step 4 — Run the installer

The installer does the work: it checks Node.js, downloads the libraries the app needs (once), starts Zermelo Alert and opens the dashboard in your browser.

### Windows setup script (recommended)

1. Download **[ZermeloAlert-Setup.bat](https://github.com/Daanmal/ZermeloAlert/releases/latest/download/ZermeloAlert-Setup.bat)**. If your browser shows the script instead of saving it, right-click the page and choose **Save as**, or open [ZermeloAlert-Setup.bat](https://github.com/Daanmal/ZermeloAlert/blob/main/ZermeloAlert-Setup.bat) and click **Download raw file**.
2. Double-click the downloaded file. If Windows shows **Windows protected your PC**, choose **More info**, then **Run anyway**.
3. A window shows what the script is doing. It downloads the latest app, installs it for your user in `%LOCALAPPDATA%\Programs\ZermeloAlert`, runs the app's installer and opens the dashboard.
4. If the app installer asks **Create the shortcut? [Y/n]**, press **Enter** to put **Zermelo Alert** on your Desktop.
5. Next time, use the **Zermelo Alert** shortcut. It runs in the background, without a command window. Stop it with **Stop app** in the dashboard's Watcher card. Opening the shortcut while Zermelo Alert is already running reopens the dashboard instead of starting a second copy.

The script needs Node.js 20.11 or newer, so complete Step 1 first. The first setup also needs an internet connection to download the app libraries. If Zermelo Alert is already running, stop it with **Stop app** before you run the script. Running the script again updates the app without losing your Zermelo link, settings or warning history.

### Windows (ZIP or manual install)

If you downloaded the ZIP instead of using the setup script, follow these steps.

1. In the app folder, double-click **Install Zermelo Alert.bat**.
2. If Windows shows **Windows protected your PC**, click **More info**, then **Run anyway**. Windows asks because the file came from the internet.
3. A black window opens and shows what it is doing. The first time it downloads the libraries; this can take a minute. Wait until it says the app is ready.
4. The installer asks **Create the shortcut? [Y/n]**. Press **Enter** to put **Zermelo Alert** on your Desktop, so you can start the app later without opening this folder. Type `n` and press **Enter** to skip it. If the shortcut on your Desktop already starts this copy of the app, the installer does not ask again.
5. Your browser opens on the dashboard by itself. If it does not, open <http://127.0.0.1:3000>.
6. The black window is only needed for this first setup; closing it stops the app. From now on, double-click **Zermelo Alert** on your Desktop, or **Install Zermelo Alert.bat** if you skipped the shortcut. It starts the app in the background, without a command window, and opens the dashboard. Stop it with **Stop app** in the dashboard's Watcher card.

### Mac

1. In the app folder, Control-click (or right-click) **Install Zermelo Alert.command** and choose **Open**.
2. If macOS asks whether to open it, choose **Open** again. It asks because the file came from the internet.
3. A Terminal window opens and shows what the installer is doing. Wait until it says the app is ready; the browser opens by itself.
4. **Leave the Terminal window open while you want warnings.**

If macOS opens the file in a text editor instead, or will not open it: open **Terminal**, type `bash ` (with a space), drag **Install Zermelo Alert.command** into the window and press **Enter**.

### Linux

1. In a terminal in the app folder, run:

   ```bash
   bash install.sh
   ```

2. Wait until it says the app is ready; the browser opens by itself. If no browser opens, open the address it prints.
3. **Keep the terminal window open while you want warnings.**

### What the installer does

- It checks that Node.js 20.11 or newer is installed. If it is missing or too old, it says what to do (and on Windows and Mac it opens the Node.js download page); install the **LTS** version and run the installer again.
- It downloads the libraries the app needs, once. Later runs see they are already there and skip this step.
- It starts the app, waits until the dashboard answers, and opens it in your browser.
- On Windows, it offers a shortcut on your Desktop before opening the browser. The shortcut starts a small hidden launcher, so later runs check the libraries, start the app and open the dashboard without a command window. The output of a background start is written to `data/launcher.log`, and that log opens automatically when a background start fails.
- After the first install, double-clicking `Install Zermelo Alert.bat` also starts the app in the background.
- If Zermelo Alert is already running, it opens the dashboard of that copy instead of starting a second one.

The dashboard address is <http://127.0.0.1:3000> unless you changed `PORT` or `HOST`. `localhost` and `127.0.0.1` both mean “this computer”: the address only works on the computer that is running the app.

To stop the app later on Windows, press **Stop app** in the dashboard's Watcher card. On Mac and Linux, click the Terminal window and press **Ctrl + C**.

Do not double-click `public/index.html`; the dashboard only works through the running app.

If something goes wrong during a Windows background start, the error is written to `data/launcher.log`; see [Troubleshooting](#troubleshooting). When you run the installer directly, the window stays open and tells you what to do.

### If you prefer to type the commands yourself

The installer does the same as these two commands, run in a terminal in the app folder:

```text
npm install
npm start
```

`npm install` is only needed the first time and after an update. Warnings during `npm install` are normal; an error is not. To open a terminal in the app folder: on Windows, click the address bar in File Explorer, type `cmd` and press **Enter**; on Mac, open **Terminal**, type `cd `, drag the folder into the window and press **Enter**.

You should see something like:

```text
Zermelo Alert is running on http://127.0.0.1:3000 (listening on 127.0.0.1)
```

Then open <http://localhost:3000> yourself.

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
- **Also watch:** **Self-study and choice hours** is ticked by default. It adds study periods and elective hours that Zermelo lists as an optional lesson or an activity. Untick it and press **Save** to ignore those hours.
- **Watcher:** choose how often Zermelo is checked (60 seconds by default). The new interval is applied immediately and saved. **Stop app** stops the app until you start it again.

The app ignores breaks, meetings and other activities, and it does not warn about lessons that started more than 15 minutes ago. Self-study and choice hours are the exception: they are watched unless you untick them. The dashboard always shows the current timetable, even for the ignored appointments.

## Keeping it running

The app only checks the timetable while it is running, so:

- On Windows the app runs in the background without a window; you can close the browser tab. On Mac and Linux, keep the Terminal window open and minimize it instead of closing it.
- Keep the computer awake and connected to the internet. A laptop with the lid closed usually goes to sleep, which pauses the checks; when it wakes, the app resumes by itself.
- After a shutdown, or if you closed the window, start it again. On Windows, double-click **Zermelo Alert** on your Desktop, or run the installer again as in Step 4. If the shortcut does nothing, run `Install Zermelo Alert.bat` directly; Windows may block the hidden launcher (see Troubleshooting). On Mac and Linux, run the installer again as in Step 4 (on Linux that is `bash install.sh`). You do **not** need to install anything again; it starts the app and opens the dashboard. If you started the app with `npm start`, open a terminal in the app folder and run `npm start` again.
- While the app is off, warnings are delayed rather than lost: the first check compares the timetable with the last saved state, so it can still warn about changes to lessons that are upcoming or started less than 15 minutes ago. Lessons that started more than 15 minutes ago are not announced.

For warnings throughout the day, run the app on something that stays on: an old laptop, a Raspberry Pi, a home server, or a small VPS. The [Linux service example](#run-it-permanently-on-linux-systemd) shows how to start it automatically on Linux.

> The dashboard has no login screen. By default it is only reachable from the computer it runs on. Do not open it to the internet without a password in front of it — see [Privacy and safety](#privacy-and-safety).

## Troubleshooting

| Problem | What to try |
| --- | --- |
| `node` or `npm` is not recognized / command not found | Node.js is not installed, or the terminal was opened before the installation finished. Close the terminal, open a new one in the app folder, and try `node --version` again. If it still fails, reinstall the **LTS** version; on Windows make sure **Add to PATH** is selected. |
| Windows shows “Windows protected your PC” when I start the installer | Click **More info**, then **Run anyway**. If there is no **More info**, right-click the file → **Properties** → tick **Unblock** → **OK**, then double-click it again. |
| There is no **Zermelo Alert** shortcut on my Desktop, or it says the item is missing | The installer offers the shortcut on Windows only. Run the installer again and press **Enter** at the shortcut question, or make one yourself: right-click **Install Zermelo Alert.bat** → **Send to** → **Desktop (create shortcut)**. If it says the item is missing, the app folder was moved or deleted: delete the old shortcut and make a new one. |
| The installer says it could not create the shortcut | Windows blocked the automated step, for example because of a company policy. The app itself still works; make the shortcut yourself: right-click **Install Zermelo Alert.bat** → **Send to** → **Desktop (create shortcut)**. |
| Mac will not open the installer, or opens it in a text editor | Control-click the file → **Open** → **Open**. If that does not work, open **Terminal** in the app folder and run `bash "Install Zermelo Alert.command"`. |
| The installer says Node.js is missing or too old | Install the **LTS** version from <https://nodejs.org/en/download>, then run the installer again. On Windows and Mac the installer opens that page for you; on Linux it prints the address. |
| The installer says the app files are missing | The ZIP was not extracted, or only the installer file was downloaded. Download the whole ZIP, extract it, and run the installer from the extracted folder — not from inside the ZIP preview. |
| `node --version` and `npm --version` work, but the installer says Node.js or npm is missing | The Windows launcher checks the PATH of the window it runs in, then the usual install folders (`C:\Program Files\nodejs`, `%LOCALAPPDATA%\Programs\nodejs`, Volta and Scoop), so a normal Node.js install is found even when Explorer has an old PATH. If it still fails, restart Windows so the installer gets the new PATH, or reinstall the LTS version with **Add to PATH** selected. Node.js installed only inside WSL or another Linux environment is not visible to Windows. The launcher also tries the npm bundled with Node.js when the `npm` command itself cannot start. |
| PowerShell says `npm.ps1 cannot be loaded because running scripts is disabled` | Only the manual commands are affected. Use **Command Prompt** instead: click the folder's address bar, type `cmd`, and press Enter. The installer is a `.bat` file, so it does not have this problem. |
| `npm install` stops with `EACCES` or “permission denied”, or the installer says it cannot save files | The app folder is read-only or in a protected place. Move it to **Documents** or the **Desktop** and try again. Do not use `sudo`. |
| `npm install` or the installer cannot reach the network | Check your internet connection and try again. School or company Wi-Fi may block npm; try another network. |
| The installer cannot download the libraries | Check the internet connection and run the installer again; running it again is safe. School or company Wi-Fi can block downloads from npm, so try another network. |
| The installer says Zermelo Alert is already running | Zermelo Alert is open in another window, and the installer opened its dashboard. Use that window; you do not need a second copy. |
| The installer or app says the port is already in use | Another program, or another copy of Zermelo Alert, is using port 3000. Close it, or use another port. **Windows Command Prompt:** `set "PORT=3001" && npm start`. **Mac/Linux:** `PORT=3001 npm start`. Then open <http://localhost:3001>. |
| The dashboard does not open | Is the app still running? Try <http://127.0.0.1:3000>. On Windows, look in `data/launcher.log`; on Mac and Linux, look for red error text in the Terminal window. |
| The test notification does not arrive | Press **Save** before **Send test**. Check that the topic in ntfy is exactly the same as the dashboard (including dashes). Make sure notifications are allowed for ntfy and battery saver is not blocking it. Try the ntfy web app. On Windows, check `data/launcher.log` for errors; on Mac and Linux, check the Terminal window. |
| Zermelo says the link code is invalid or expired | Get a fresh code from **Koppelingen → Koppel App**. If you are already connected, press **Use a new link code**; otherwise paste the new code into the form and press **Connect Zermelo**. Codes are single-use and short-lived. Check that the school name is the part before `.zportal.nl`. |
| Zermelo says the token was rejected | The link expired or was revoked. Reconnect with a new link code; your warning settings stay. |
| No warning when a lesson changes | Check that the warning type is ticked and saved. The lesson must not have started more than 15 minutes ago. The app must be running. Wait up to one check interval (60 seconds by default). |
| The app pauses when the computer sleeps | That is expected: the process is suspended. When the computer wakes, the next check catches up on lessons that are upcoming or started less than 15 minutes ago. Keep the computer awake or use an always-on device for checks while you are away. |
| Windows asks “Terminate batch job (Y/N)?” after Ctrl + C | Press **Y**, or close the window. Zermelo Alert stops, and you can start it again with the **Zermelo Alert** shortcut. |
| Nothing happens when I double-click the **Zermelo Alert** shortcut | A failed background start opens `data/launcher.log` in Notepad. If no window opened at all, Windows may block the launcher that keeps the window hidden: double-click **Install Zermelo Alert.bat** in the app folder instead, and read the message there. |
| The dashboard says it cannot reach the app after I pressed **Stop app** | The app is stopped. Double-click **Zermelo Alert** on your Desktop to start it again. |
| I closed the installer or terminal window by accident | On Windows, double-click **Zermelo Alert** on your Desktop. Otherwise, run the installer again the same way as in Step 4 (on Linux, `bash install.sh`), or open a terminal in the app folder and run `npm start`. The app reloads its saved timetable and can still warn about changes to lessons that are upcoming or started less than 15 minutes ago; lessons that started more than 15 minutes ago are not announced. |

## Privacy and safety

- The dashboard has **no login screen**. By default it listens only on `127.0.0.1`, so only your own computer can open it. Do not forward port 3000 or put the dashboard on the internet without authentication in front of it.
- `data/state.json` contains your Zermelo access token and your timetable. Never email it, put it in a shared folder, or commit it to git. The project's `.gitignore` already excludes `data/`.
- On the public `ntfy.sh` server, anyone who knows your topic name can read the messages. Use the **Generate** button and keep the topic to yourself. If you run your own ntfy server, you can enter it under **Advanced → ntfy server**.
- The app talks only to your Zermelo portal and your ntfy server.
- To stop sharing access, press **Disconnect** on the dashboard (this forgets the token and timetable on your computer). You can also remove the app's access in the Zermelo portal if your school offers that.
- To back up your link and settings, stop the app (**Stop app** on Windows, **Ctrl + C** on Mac/Linux) and copy `data/state.json` somewhere safe.

## Updating the app

If you installed with the **Zermelo Alert** setup script, you can update from the dashboard. Open the **App** card and press **Update app**: the app downloads the latest version from GitHub, keeps your `data` folder and restarts. The dashboard closes for a moment while that happens. The same card shows whether a newer version is available. You can still download and run the setup script again instead. The steps below are for the ZIP install.

1. Stop the app with **Stop app** in the dashboard on Windows, or **Ctrl + C** in the Terminal window on Mac and Linux.
2. Copy the `data` folder somewhere safe. It contains your Zermelo link and settings.
3. Download the new ZIP and extract it into a new folder.
4. Copy your `data` folder into the new folder.
5. Run the installer in the new folder the same way as in Step 4. If you use the terminal commands instead, run `npm install` once (this is harmless even if nothing changed), then `npm start`.
6. If you have a **Zermelo Alert** shortcut on your Desktop, the installer sees that it starts the app from the old folder and asks **Replace the shortcut?**. Press **Enter** to point it at the new folder. You can keep the old folder as a backup.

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
4. Choice hours and self-study are not in that response. The check also calls `GET /api/v3/liveschedule?student=…&week=…&fields=…` for every ISO week in the window, and adds the `choice`/`study` hours that the appointment list does not already contain. If the live schedule cannot be read, the normal timetable is still checked.
5. Appointments come back as *versions*. The newest version per `appointmentInstance` wins, so a cancelled lesson is the version with `cancelled: true`.
6. The watcher compares each appointment with what it saw last time. A lesson that is now cancelled produces one warning; so does a changed time, room, teacher or group. Several changes to the same lesson are merged into one push, and a cancellation supersedes changes to the same lesson. A lesson that is no longer in the response (or arrives hidden) is announced as removed, using its last known time, teacher and room; a cancelled lesson that later disappears is not announced twice.
7. Each warning type has its own switch. A change of a type that is switched off is forgotten, not replayed when the switch goes back on. Self-study and choice hours count as watchable too: Zermelo's `optional: true` (Keuzeles), the `choice`/`study` types, and activities whose subject names study or choice (`Zelfstudie`, `Keuze-uur`, `KWT`, …). The **Self-study and choice hours** switch turns this on or off.
8. The warning is published to ntfy as JSON (`POST <server>/` with `topic`, `title`, `message`, `priority: 4`, `tags`, and `click` to the portal). The message names the lesson, the current time, every old → new value, and the school's own change note when Zermelo provides one.
9. A failed send stays pending, with its old and new values, and is retried on the next check — including across a restart. History entries say whether the push was sent.

Checks run on the interval saved in the dashboard (`state.watcher.pollSeconds`, 15–3600 seconds); `POLL_SECONDS` only seeds a fresh install. The first check after connecting records the timetable and the current room/teacher/time values (the baseline). After that, new cancellations and changes are announced.

If five or more lessons vanish in one check, the removals are held for one confirmation check before they are pushed, so a temporary empty or partial Zermelo response cannot flood your phone. Smaller removals are immediate.

### Code map

| Path                | Role                                                    |
| ------------------- | ------------------------------------------------------- |
| `server/zermelo.js` | Zermelo API client and portal-name handling              |
| `server/lessons.js` | Appointment versions → lessons                          |
| `server/watcher.js` | Polling, cancellation/change/removal detection, alert history |
| `server/notifier.js`| ntfy delivery and warning text                           |
| `server/updater.js` | GitHub update check and the Windows updater              |
| `server/app.js`     | HTTP API and static dashboard                            |
| `installer/install.mjs` | Installer and launcher used by the three launcher files |
| `installer/desktop-shortcut.mjs` | Optional Desktop shortcut, created through Windows PowerShell |
| `installer/prompt.mjs` | Yes/no question in the installer window |
| `Start Zermelo Alert.vbs` | Windows launcher that starts the app without a console window |
| `server/store.js`   | Small JSON store on disk                                 |
| `public/`           | Dashboard (plain HTML, CSS and JS, no build step)        |

### Installer

`Install Zermelo Alert.bat` (Windows), `Install Zermelo Alert.command` (macOS) and `install.sh` (Linux) all start `installer/install.mjs`. It checks Node.js, checks npm when it needs to install the libraries, runs `npm install` when the libraries are missing or were installed from an older lockfile, starts `server/index.js`, waits for `/api/health` to answer, and opens the dashboard in the default browser. It uses npm from PATH and falls back to the npm bundled with the running Node.js when that command cannot start. On Windows the launcher looks for Node.js on PATH first and then in the usual install folders, so a stale Explorer PATH does not block startup. Running it again detects the running instance and only opens the browser. `PORT` and `HOST` work as they do with `npm start`.

`ZermeloAlert-Setup.bat` is the one-file Windows setup script attached to the release. It downloads the app ZIP from `main`, extracts it to a temporary folder, copies the files to `%LOCALAPPDATA%\Programs\ZermeloAlert` (keeping `data` and `node_modules`), and runs `Install Zermelo Alert.bat`. It does not include Node.js, and it refuses to overwrite a copy that is still running. The dashboard's **Update app** button runs the same script with `/hidden`, which restarts the app through the hidden launcher.

On Windows it also offers a shortcut on the Desktop. The shortcut points at `Start Zermelo Alert.vbs`, a tiny hidden launcher: starting it checks the libraries, starts the app and opens the dashboard without a console window. A background start writes its output to `data/launcher.log`, and the launcher opens that file in Notepad when the start fails. `Install Zermelo Alert.bat` starts the same hidden launcher once the libraries are installed, so double-clicking it after setup also leaves no window open. The link is created through Windows PowerShell and the Windows scripting host; `public/icon.ico` is its icon, rendered from `public/favicon.svg`. A shortcut that starts another folder, for example an older download, is offered for replacement. When the automated step fails, or the user says no, the installer continues without a shortcut.

### API

| Route                          | Purpose                                  |
| ------------------------------ | ---------------------------------------- |
| `GET /api/state`               | Dashboard state (never includes the token) |
| `POST /api/connect`            | `{ school, code }` — link Zermelo        |
| `POST /api/disconnect`         | Remove the link and timetable            |
| `PATCH /api/settings`          | `{ notifications: { enabled, topic, baseUrl, events }, watcher: { pollSeconds, includeStudyHours } }` |
| `POST /api/check`              | Run a check now                          |
| `GET /api/update`              | Check GitHub for a newer version         |
| `POST /api/update`             | `{ confirm: true }` — update and restart (installed Windows app) |
| `POST /api/stop`               | Stop the app (the dashboard's **Stop app** button) |
| `POST /api/test-notification`  | Send a sample warning                    |
| `GET /api/health`              | Liveness check                           |

### Tests

```bash
npm test
```

The suite covers cancellation, change and removal detection, the per-type switches, the self-study/choice switch, merged changes, pending retries, the mass-removal confirmation and the check interval, plus an end-to-end run of the HTTP API against a mock Zermelo portal and a local ntfy sink. The updater's GitHub check, refusal paths and downloaded setup script are covered too. The installer's Windows shortcut code is covered as far as possible without Windows: the generated PowerShell commands, the shortcut status, the yes/no question, the hidden launcher files and the npm fallback used by the installer. No Zermelo account or internet access is needed.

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
- Self-study and choice hours are recognised from Zermelo's `optional` flag (Keuzeles), the `choice`/`study` types, or the subject of an activity (`zelfstudie`, `studie`, `keuze`, `KWT`, …). A school that names them differently may have them treated as an ordinary activity and ignored.
- Turning a warning type off also drops any undelivered warning of that type; it is not replayed later.
- The app is tested against the documented Zermelo v3 API with a mock portal. If your school's portal answers differently, the dashboard shows Zermelo's own error message; request shapes live in `server/zermelo.js`.

## Publishing the Windows setup script

The setup script is stored in the repository and attached to a GitHub release by the workflow. Push a version tag:

```text
git tag v1.0.0
git push origin v1.0.0
```

`.github/workflows/release.yml` runs the tests and attaches `ZermeloAlert-Setup.bat` to the GitHub release. The script installs the app per user; it does not include Node.js, so users need Node.js 20.11 or newer. The first launch downloads the app's npm libraries.

You can also create the tag and release from the GitHub website: **Releases** → **Draft a new release** → choose a new tag such as `v1.0.0` → **Publish release**. The workflow runs on the tag and adds the setup script to that release.
