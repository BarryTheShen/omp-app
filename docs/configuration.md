# Configuration

This page lists everything that you can set outside the app. It covers the options of the `omp-app` and `omp-app-desktop` commands, the environment variables, and the app's folders and files. It also lists the omp settings that the app reads or changes. For the settings inside the app, see [Using the app](using.md#settings).

## What does the `omp-app` command take?

```text
omp-app [folder] [options]
omp-app tui [folder] [-- omp's options]
omp-app pair
omp-app devices [remove <device>]
omp-app relay <app address> [--code <code>] [--port <n>]
omp-app guide [<words>]
omp-app thread <thread id> [--step <step>] [--text <words>] [--kind <kind>] [--title <name>] [--eta <time>] [--close]
omp-app agent wake <agent> --from <name> "<text>"
omp-app watch add <name> --for "<what for>" [options] -- <command>
omp-app watch list | stop <name>
omp-app access ask <computer> --for <time> --why "<one line>" [options]
omp-app access status [<computer>] | done [<computer>] | withdraw <computer>
omp-app secret [add <name> [--replace] | remove <name>]
omp-app logs [--lines <n>]
omp-app debug-report
omp-app maintenance status | hold <minutes> <reason> | release | pause | resume <chat id>... | open <chat id>...
```

`omp-app --help` prints these commands with a few words about each.

### Starting the app

`omp-app [folder] [options]` starts the app's server, prints its link, and opens the link in your browser. If the app is already running for your account, for example as the user service, the command prints and opens the link of the running app instead. With a `folder`, it opens the running app in that folder.

| Argument | What it does |
|---|---|
| `folder` | The folder to work in. The default is the current folder. The command stops with `"<path>" is not a folder.` if the path is not a folder. If a folder has the name of a command listed above, such as `tui`, `logs`, or `guide`, write `./` before it, as in `./logs`. |
| `--port <n>`, `--port=<n>` | The port to listen on, from 0 to 65535. The default is 4317, or `OMP_APP_PORT` if that variable is set. If you specify 0, the system selects a free port. If the port is busy and you did not provide `--port`, the app says "Port 4317 is in use; using a free one." with the port it tried. It then uses a free port. If you provided `--port`, the app stops with "port N is in use. Pick another with --port.". If `OMP_APP_REMOTE_ORIGIN` is set, the app also stops because your other devices reach the app only at that port. |
| `--no-open` | Starts the app without opening your browser. The user service uses this option. |
| `-v`, `--version` | Prints the version and exits. |
| `-h`, `--help` | Prints the usage and exits. |

The server listens only on 127.0.0.1, regardless of the port. `--lines` has an effect only with `logs`. Any other option stops the command with "Unknown option". A second folder stops the command with "Enter only one folder."

### Subcommands

| Command | What it does |
|---|---|
| `omp-app tui [folder] [-- omp's options]` | Opens omp's terminal app in the folder, with its chats, inside a tmux session named for the folder. The default is the current folder. Options after `--` go to omp, for example `omp-app tui -- --resume <chat id>`. This command does not accept `--port`, `--no-open`, or `--lines`. The command needs a real terminal and tmux. Over SSH, use `ssh -t`. The command reports when either requirement is missing. When you run it again in the same folder, it returns to the session. Inside tmux, it switches to the session instead of creating a nested session. See [Using the app](using.md#omp-in-the-terminal-on-the-same-chats). |
| `omp-app pair` | Prints a one-time code and its QR code for a new device. The code works once and expires after 10 minutes. Running the command again creates a new code and makes the old code stop working. The app must be running. This command does not accept a folder or options. See [Other devices](devices.md#how-do-i-pair-a-device). |
| `omp-app devices` | Lists the paired devices. For each device, the list shows its id's start, name, kind (Home Screen app, desktop window, browser, or browser relay), and last connection time. The list also shows how many devices are asking to pair. The app must be running. |
| `omp-app devices remove <device>` | Removes a paired device. You can identify the device by its id, the first characters of its id (at least 4), or its name in any letter case. The device's key stops working, and its open windows close. The command reports when no device or several devices match. |
| `omp-app thread <thread id> [--step <step>] [--text <words>] [--kind <kind>] [--title <name>] [--eta <time>] [--close]` | Tells a Workbench thread what a job did. Put it at the end of the job's command, as in `bash release.sh && omp-app thread <id> --step Release --close`. `--step` marks a step as done, by its name in any letter case or its number from 1. `--text` posts the words. `--kind` sets the thread's kind (`bug`, `feature`, `task`, or `question`). `--title` names the thread, unless you named it yourself. `--eta` says when its work will be available (`+90m`, `+2h`, `+3d`, a time with its zone, or `none`). `--close` closes the thread. You must give at least one option. The thread shows the result as the app's entry. The command runs only on the server, with the running app's launch token, as with `omp-app pair`. The command reports when the thread or step does not exist and lists the thread's steps. A thread that [waits for your yes](using.md#workbench) does not accept `--step` or `--close` before it. The command still posts the words and says what it refused. Every chat that shares the thread is told when a job closes it. |
| `omp-app guide [<words>]` | Looks up the words in the app's own guide. The guide contains these pages as they were when this version was built. The command prints the places that contain the words, with the best match first. Without words, the command prints what the guide covers. Chats use this command to learn what the app can do. |
| `omp-app agent wake <agent> --from <name> "<text>"` | Gives an agent a job from a program on the server, such as a watcher that found something wrong. The text says what happened, and the job tells the agent. `<name>` must be one of the programs that wake the agent, as listed on its page under "Wakes it". The command refuses any other name and explains why. The same words from the same program within an hour count as one job. |
| `omp-app watch add <name> --for "<what for>" [--thread <thread id>] [--until <time>] [--every <time>] [--keep] [--replace] -- <command>` | Has the app run a program that watches something for hours or days ([Watches](using.md#watches)). The program runs in this folder with this shell's `PATH` and no other environment variables. The app posts how the program ended, with its last lines, in the thread and tells its chat. `--every` (`30s`, `10m`, `6h`) runs the program repeatedly until it ends successfully with exit code 0. That is how the program reports that it found something. `--keep` starts the program again after any ending. The app reports five errors in a row once. `--until` (`+3d`, or a time with its zone) stops the program at the specified time. Repeating the same words changes nothing. Different words under a name that is already in use require `--replace`. |
| `omp-app watch list`, `omp-app watch stop <name>` | Lists the watches and what each one does now. Stops one watch and removes it from the list. |
| `omp-app access ask <computer> --for <time> [--folder <path> [--write]]... [--sudo <time>] --why "<one line>" [--thread <thread id>]` | Run by a chat that needs a linked computer ([Agent access](agent-access.md)), this command asks the computer's owner once for everything a job needs. The access time can be `30m` or `1h`, up to 8 hours. The command accepts up to 6 folders, specified as `'~/<folder>'` or a full path. Access is for reading, or for reading and changing when `--write` follows the folder. Sudo access lasts up to 30 minutes. The command exits with 0 and prints where each folder is when all requested access is already allowed. It exits with 3 when the owner was asked. The answer appears in the chat as a notice, as does the end of the access. A new request replaces the chat's previous request for that computer. A request that nobody answers ends after 24 hours. `--thread` adds a question to the Workbench thread, which the app settles itself. |
| `omp-app access status [<computer>]`, `omp-app access done [<computer>]`, `omp-app access withdraw <computer>` | Shows what the chat may use, where, and until when. Ends the chat's access, including its folders and sudo access. Withdraws the chat's open request. |
| `omp-app relay <app address> [--code <code>] [--port <n>]` | Run this command on the computer that runs your browser. It links the browser to the app at the specified address, which can be its `https` address or `http://127.0.0.1:<port>`. When omp 19.1 or later runs there, the command links the relay that omp's helper program serves while the browser runs. The command finds the relay in `~/.omp/browser-relay/endpoints`. An extension of omp 19.0 or older connects to the relay at 127.0.0.1:9224 instead. It can connect at the port specified by `--port` and named in the extension's options. If another program uses that port, the command reports this and continues. The first time, the command pairs as a device named "Browser relay on <computer>" with a one-time code. Use `--code` or enter a code when prompted. The command stores its key in `relay-keys.json` in the state folder, which only your account can read. The command runs until Ctrl+C and stops automatically when its device is removed. See [Using the app](using.md#browser). |
| `omp-app secret [add <name> [--replace] \| remove <name>]` | Lists and manages the secrets in omp's Hide Secrets. A chat's AI sees these secrets only as placeholders. Without `add` or `remove`, the command lists each saved secret's name and placeholder. `add <name>` saves a secret and turns on Hide Secrets. The secret comes through a pipe, or you type it in the terminal, where it is not shown. A command that a chat runs with the placeholder receives the value, for example: `openssl rand -hex 32 \| omp-app secret add API_KEY`. `--replace` gives a saved secret a new value. `remove <name>` removes a secret. The app shows the same list in Settings → Providers → Secrets ([Using the app](using.md#settings)). |
| `omp-app logs [--lines <n>]` | Prints the location of the app's log and its last lines, from oldest to newest, from the current and previous log files. `--lines <n>` or `--lines=<n>` sets the number of lines. The default is 100. `n` must be a whole number above 0. |
| `omp-app debug-report` | Writes `omp-app-debug-<time>.log` in the current folder. Only your account can read the file. The report includes the app and omp versions, the last 2,000 log lines, and the omp processes of the running server. Attach the report to an issue. **Save debug log** in the app, in the palette or under Settings → App, downloads the same report. See [Troubleshooting](troubleshooting.md#how-do-i-save-the-debug-log). |
| `omp-app maintenance <action>` | Manages the running app from a terminal while omp is updated. The app's automatic omp update uses it. Each action prints JSON. `status` shows the server, its omp and health, the update hold, and each running chat. For each chat, it shows the omp it runs, whether it has settled, and whether it is paused. For 1 to 240 minutes, `hold <minutes> <reason>` starts no queued task and continues no chat after a usage limit. The hold ends automatically, and a second one extends it. `release` ends the hold. `pause` pauses every running chat of omp's. `resume <chat id>...` resumes the named chats. `open <chat id>...` opens the named chats from their files and leaves them running. This action opens a chat that an update found stopped. It prints which chats opened and why any chat did not open. The command runs on the server with the running app's launch token. |

## What does the `omp-app-desktop` command take?

The window reads these options when it starts:

| Option | What it does |
|---|---|
| `--remote <address>`, `--remote=<address>` | Stores the address of the app's server on another computer. The window opens that server now and every time it starts later. The command does not start a server on this computer. The address must use `https://`, such as `https://omp.example.com/`. Without an address, the command exits with "omp app: --remote requires the server's address". For any other address format, it exits with "omp app: The address must start with https://, for example https://omp.example.com/". The exit code is 2. See [Other devices](devices.md#how-do-i-open-another-computers-server-in-the-desktop-window). |
| `--local` | Clears the stored address. The window opens this computer's own server again. If you provide both options, the last one applies. |
| `--new-window` | Opens another window in the app that is already open. The applications-menu entry's "New Window" action runs this command. |
| `omp-app://chat/<chat id>?server=<origin>`, `omp-app://open?server=<origin>` | The system passes these links to the app because the package registers the app for `omp-app:` links. The window for that server comes forward and shows the chat. If no window is open for that server, a new window opens at the chat. This works for this computer's server and for every server that the app opened before. A link to any other server opens nothing, and the app logs "omp app: a link named a server this app has not opened, so nothing opened". The lite view's **Open in the desktop app** opens these links ([Integrations](integrations.md)). |

When the app is already open, a second launch with `--remote` or `--local` moves its first window to that server. A second launch with a link shows its chat. A second launch with no options brings forward the window that last had focus.

The server that the window starts uses the window's environment, plus `OMP_APP_PORT=4317`. This is the same port as that of the `omp-app` command and the user service. The web app therefore keeps its settings, such as the theme, the sidebar, and the last chat, whichever of them started the server. If 4317 is busy, the server uses a free port. If a server is already running, the window attaches to it and does not start another one. When the user service is running, its variables apply.

## Environment variables

You can set the variables listed below. The server reads each variable when it starts. Restart the server for a change to take effect (see [Installing](install.md#how-do-i-update-the-app-and-its-server)). You do not need to set any of these variables for a normal install.

| Variable | Meaning | Default |
|---|---|---|
| `OMP_APP_PORT` | The port that the server listens on at 127.0.0.1. `--port` takes precedence. The server ignores values that are not whole numbers. | `4317`, or a free port when that is busy |
| `OMP_APP_DATA_DIR` | The folder for the app's own data (see [below](#where-does-the-app-keep-its-data)). Use an absolute path. If you move this folder, the app starts with no paired devices and no drafts. | The `app` folder inside omp's agent folder: `~/.omp/agent/app` |
| `OMP_APP_REMOTE_ORIGIN` | The single address that other devices use to open the app. Use an HTTPS address served by something on this computer, such as Tailscale Serve, a reverse proxy, or a tunnel. For example, `https://omp.example.com`. The address must use `https` and include a port if it has one. It cannot include a path, query, or fragment. If the value does not meet these requirements, the app does not start and reports the reason. The server still listens only on 127.0.0.1. See [Other devices](devices.md#how-do-i-open-the-app-from-another-computer-or-device). | Unset. No other address |
| `OMP_APP_FRAME_ANCESTORS` | The pages allowed to show the app's `/lite` view in a frame, such as another app's side panel. Separate addresses with spaces. Browser extensions (Firefox, Zen, Chrome, Edge) and VS Code may always show the view and pair once, so list only other pages here ([Integrations](integrations.md)). Each value can be an HTTPS address (`https://notes.example.com`, with an optional port) or a loopback address with its port (`http://127.0.0.1:<port>` or `http://localhost:<port>`). An extension type (`moz-extension:`, `chrome-extension:`), an address for one extension, or a VS Code panel (`vscode-webview:`, `vscode-file:`) is also accepted. Any other value prevents the app from starting. | Unset. Only the browser extensions' and VS Code's panels may frame the app |
| `OMP_APP_CHROME` | The Chrome or Chromium program that the Browser panel runs as the app's own browser. | The first of `google-chrome`, `google-chrome-stable`, `chromium` and `chromium-browser` found on the path |
| `OMP_APP_BROWSER_PORT` | The DevTools port for the app's own browser at 127.0.0.1. omp attaches to this port. If another program uses the port, the browser uses a free port. `0` lets Chrome choose a port. | `9333` |
| `OMP_APP_BROWSER_NO_SANDBOX` | `1` runs the app's browser without Chrome's sandbox. Use this only where the sandbox cannot start, such as in a container without user namespaces. This weakens Chrome's protection against hostile pages. | Off (Chrome's sandbox is on) |
| `OMP_APP_SHARE_ADDRESS` | The address of this computer that shared ports and pages use over plain HTTP. Use an address for this computer on a network you trust, such as its Tailscale or home-network address. Only paired devices can pass a share's sign-in. | This computer's Tailscale IPv4 address when it has one. If it has none, nothing can be shared |
| `OMP_APP_DETACHED_HOSTS` | `1` runs each chat in a host process that outlives the server. Restarting the server then stops no chat. See [Installing](install.md#how-do-i-update-the-app-and-its-server). | Off. A chat ends with the server |
| `OMP_APP_NEW_CHATS_READY` | `1` keeps a new chat started and waiting in each of the last two folders where you opened new chats. Then "New chat" opens at once. The app replaces a waiting chat about every 9 minutes. The app does not use a waiting chat if omp's settings, models, instructions, or sign-ins changed after it started. Each folder requires one additional omp process. The installed `omp-app` command and the window always do this, so this variable has no effect there. The variable matters only for a server started from a source checkout. | Off |
| `OMP_APP_HANDBACK_MS` | With `OMP_APP_DETACHED_HOSTS=1`, the number of milliseconds a chat host waits for the server to return before handing its chat back. The host finishes a running turn first. The server ignores values that are not numbers above 0. | `120000` (two minutes) |
| `OMP_APP_CHAT_MEMORY_MAX` | With `OMP_APP_DETACHED_HOSTS=1` and systemd, the memory limit for one chat, its subagents, and the commands it runs. This sets systemd's `MemoryMax`, such as `40%` or `12G`. If a command exceeds the limit, the system ends it. If omp itself exceeds the limit, the chat's omp process ends and the app starts it again. This rarely happens. If a chat's omp process grows past 1.5 GB, the app starts it again from the chat's file. This happens after the chat has paused for an hour. The app also restarts a chat's omp process if it uses 70% of its limit as soon as its chat pauses. No turn, job, or subagent can be at work. | A third of the memory, at most 8 GB. The limit is higher on a computer with less than 12 GB, and for a chat of several GB |
| `OMP_APP_CHATS_MEMORY_MAX` | The memory limit for all chats together. This leaves memory for the app's server and the rest of the computer. | `70%` |
| `OMP_APP_DEVICE_ACCESS` | `1` offers agent access to your other computers ([Agent access](agent-access.md)). This also requires `OMP_APP_REMOTE_ORIGIN`, because computers are linked to that address. It also requires `OMP_APP_DETACHED_HOSTS=1` and systemd, which tell the server which chat a command comes from. | Off |
| `OMP_APP_OFFICE` | The LibreOffice program that creates pages from Word, PowerPoint, Excel, and TIFF files for the [Files panel](using.md#files). Use the program in its own folder, for example, `/opt/libreoffice26.8/program/soffice`. This applies only to Linux. You must also install [bubblewrap](https://github.com/containers/bubblewrap) (`bwrap`). LibreOffice then sees only the file and no network behind it. | `soffice` on the path |
| `OMP_APP_FONTS` | A folder of fonts for LibreOffice and the app's browser to use alongside the system fonts. Use this for a computer without fonts for a language in your files or on websites, such as Chinese. | Only the system's fonts |
| `OMP_APP_BIN` | With agent access, the `omp-app` program that chats' `ssh` runs as its proxy (`omp-app device-ssh`). | `omp-app` on the path |

The variables used only by a build, a source checkout, or the tests, such as `OMP_APP_CHAT_HOST_BIN` (a compiled chat host) and `OMP_APP_UI_ROOT` (the built UI served by the launcher), are listed in [Testing](testing.md#the-variables-used-only-by-tests-and-the-build).

The app also reads these variables, which it does not define:

| Variable | Meaning |
|---|---|
| `XDG_STATE_HOME` | Sets the state folder. The app uses this variable only when its value is an absolute path. |
| `XDG_CONFIG_HOME`, `XDG_DATA_HOME` | Set the window's config and web data folders. The app uses these variables only when their values are absolute paths. |
| `XDG_RUNTIME_DIR` | Sets the location for sockets used by detached chat hosts (`omp-app-hosts-<id>`). If this variable is not set, the app uses the temporary folder. |
| `PI_CODING_AGENT_DIR` | omp's own variable for its agent folder. The app passes it to every chat. The app places its data folder under this folder unless `OMP_APP_DATA_DIR` specifies otherwise. The default is `~/.omp/agent`. |
| `OMP_APP_ACCESS_SSH_CONFIG` | Do not set this variable. While agent access is on, the server gives it to each chat. The variable names the `ssh_config` whose `Host` lines list the linked computers. |
| `OMP_APP_AGENT_DIR` | Do not set this variable. The server gives it to each chat. The variable names omp's agent folder, so that a chat on another program than omp finds the same instructions, skills and memory. |
| `OMP_APP_CHATS` | Do not set this variable. The server gives it to each chat. The variable lists the folders of all programs' chats in JSON, so that a chat finds another one by its id. |

### How do I set variables for the user service?

The service has an environment that is separate from your shell. Open an override file for the service:

```bash
systemctl --user edit omp-app
```

In the editor, add the variables under `[Service]`:

```ini
[Service]
Environment=OMP_APP_REMOTE_ORIGIN=https://omp.example.com
Environment="OMP_APP_FRAME_ANCESTORS=https://notes.example.com http://127.0.0.1:<port>"
```

Quote the entire `NAME=value` when the value contains a space. Use absolute paths because systemd does not expand `~` here. Save the file, then restart the service so the server reads the variables:

```bash
systemctl --user restart omp-app
```

To undo the changes, run `systemctl --user edit omp-app` again and delete the lines. Alternatively, run `systemctl --user revert omp-app` to remove every override. Then restart the service. If you start a server manually with `omp-app`, set the variable in that terminal first, for example `OMP_APP_PORT=4400 omp-app`. If a server is already running, `omp-app` only attaches to it, so the variable has no effect.

## Where does the app keep its data?

### The state folder

The folder is `~/.local/state/omp-app`, or `$XDG_STATE_HOME/omp-app` when that variable is an absolute path. Only your account can enter the folder.

| File | What it is |
|---|---|
| `omp-app.log`, `omp-app.log.1` | The app's log and the preceding part of the log. Together, the files never exceed 15 MiB. The log records versions and folders, omp's startup and checks, every omp process, and every browser connection. The log records when each browser connection opens, closes with its code, or is denied. The log also records every failed call, crashes, page errors, and page measurements, such as how a lost connection returns. The log also records each time a chat's reply stops and the connection that requested it. Every 30 seconds, the log records the server's memory use and the longest time it was blocked. Every 10 minutes, it records what each chat's omp holds in memory. The log never contains your prompts, file contents, the access token in the launch link, or API keys. The app removes everything that looks like a key or token from each line before it saves the line. File paths and error messages can still appear. |
| `moments/` | Slow moments reported by your apps and how long you used them. The folder contains one file per day and keeps files for 60 days. The dashboard's **Speed** shows this data. It is never sent anywhere. |
| `netlog/` | Records of each device's connection activity, including round trips, the size and time of each call, and bytes sent. The folder contains one file per day and keeps files for 7 days. The files contain no prompts or file contents and are never sent anywhere. |
| `client-logs/` | Logs that an app sends to the server. Only your account can read them. The folder keeps the 20 newest logs. |
| `launch-token` | The secret in the launch link after `#token=`. The token has 43 characters, and only your account can read it. The token stays the same between starts, so a saved link keeps working. Delete the token and restart the app to get a new link. The old link then says it has expired. |
| `instance.json` | The record of the running server, including its process ID, link with the token, and version. The command, the window, and `omp-app pair` read this file to find the running app. The file is removed when the server stops. Only your account can read it. |
| `relay-keys.json` | On a computer running `omp-app relay` or using the desktop window's Use this computer's browser, the file stores the key paired with each app address. Only your account can read it. |

### The app data folder

`~/.omp/agent/app`, or the folder named by `OMP_APP_DATA_DIR`. It holds:

| Path | What it is |
|---|---|
| `drafts/` | The text you type in message boxes. The app saves it continuously. |
| `attachments/` | Images and files attached to drafts. The app removes attachments that no draft refers to after a day. |
| `devices.json` | Paired devices, including each device's name, kind, times, and a hash of its key. The file never contains the key. |
| `model-preferences.json` | The models you starred and hid. |
| `app-look.json` | The app's appearance settings for each device. These include light or dark mode, themes, style, and tool groups ([Using the app](using.md#settings)). |
| `new-chats.json` | The program that your new chats run on. This file exists only if you selected one on a server that has more than omp. |
| `chats/` | Your [chats on pi](using.md#chats-on-pi), each in a file under `chats/pi/sessions`. They are stored only here. |
| `checkpoints/`, `plans/`, `background-job-stops/` | Per-chat records of checkpoints, plan documents, and background jobs you stopped. |
| `workspace-files/` | Files kept by the Files panel: uploads in progress, deleted files that you can still undo, and pages made from Office files. Pages can be at most 300 MB and are removed 30 days after they were last viewed. |
| `helpers.json` | The subagents each chat had in the last day, for the count shown on its row. |
| `usage-readings.json`, `usage-resume.json`, `sign-in-resume.json`, `usage-pause.json` | The usage numbers behind the dashboard's pace. The files also record chats the app will continue after a usage limit or sign-in, or has paused at a usage limit. |
| `waiting-messages/` | Chats with a reply in progress, and messages waiting in paused chats or behind a reply. These are kept for when the computer starts again. |
| `taken-sends.json` | The numbers of the last 512 messages the app received. A device may send a message again because it did not hear that the message arrived. The app does not show that message twice, even after a restart. |
| `todos.json` | The dashboard's to-do list and its last 200 changes for Undo. If the app cannot read the file, it moves the file aside as `todos.unreadable-<time>.json` and starts with an empty list. |
| `questions.json.migrated` | Present only in a folder from before Workbench. It contains questions that were waiting then. The questions were moved into threads, and the app no longer reads this file. |
| `siyuan-copy.json` | The location of the to-do list's copy in SiYuan, with SiYuan's API token. Only your account can read it. The app deletes the file when you turn off the copy. |
| `session-summaries.json`, `session-subagents.json`, `omp-probe-cache.json` | Caches of chat titles, subagents, and what omp reported at its last start. |
| `launch-links.json` | Hashes of earlier launch tokens, never the tokens. With them, the app can say that an old link has expired. |
| `browser-edge.json` | Whether "Your own browser" is selected in the Browser panel. |
| `browser-uses.json` | Which chats may use your own browser, for how long, and which of its tabs are theirs. |
| `browser-door.json` | The port on 127.0.0.1 where the chats reach your own browser. The app keeps it, so the chats find the browser again after a restart. |
| `server-browser/profile/` | The profile of the app's own browser, including sign-ins and cookies you created in it. |
| `omp-app-usage-reset-policy.yml` | A small omp settings file that the app adds to every chat it runs (see below). |
| `tasks.json` | The queue of messages for chats in the Tasks list. It contains scheduled messages and notices from programs. The app sends each message when its chat is free. |
| `persistent-chats.json` | Which chats are persistent agents, when they became persistent, which one receives feature requests, and what waits for their next turn. |
| `agents/` | Agents created with a form. Each agent has a folder with its settings, notes, records of what its jobs used, and its own home folder (`<id>/`). The folder also contains the agents' jobs (`jobs.json`) and records of what last woke them. |
| `broadcasts.json` | The [messages to all](using.md#a-message-to-all): what was sent, how long it counts, and who has read it. |
| `wake-ups.json` | The chats' [wake-ups](using.md#wake-ups): when each one comes, what the chat is told, and when it last came. |
| `watches.json`, `watches/` | The programs kept running by `omp-app watch`, and what each program last wrote and how it ended. |
| `threads/` | Workbench data. Each thread is stored as `<id>.jsonl`, with entries in oldest-first order, and its images are in `<id>.files/`. `shared.json` records which chats each shared thread is shared with. `quotes.json` records where your own words appear when chats quote them. `plans.json` records which questions are plans for [features that wait for your yes](using.md#workbench), and when threads began waiting for one. Small `.json` files record what you have read, pinned, or put away until later. Other small `.json` files record what each question needs from you and when it proceeds. They also record when each thread's work is available. `briefing.json` contains the day's briefing, which the server writes at 09:00. |
| `said/`, `seal/` | What you wrote in each chat and which chats you named there (`said/<chat>.jsonl`, up to 5 MB per chat, deleted with it). The seal distinguishes what you wrote from what a program put into these files ([Whose words count as yours](devices.md#whose-words-count-as-yours)). `seal/your-yes.json` contains [the actions that need approval](devices.md#actions-that-need-approval). |
| `shares-settings.json` | Whether services started by chats are shared automatically ("Share services that chats start" in the Ports panel). Sharing is on when the file is absent. |
| `shares.json` | The pages and services you share, so they reopen at the same address after a server update. The devices signed in to them are recorded only as hashes. |
| `ui-files/` | Files for earlier builds of the web app, kept for pages still open on a device. Files from a build last served three days ago are removed. |
| `app-updates/` | Over-the-air updates for the iPhone app. Each published update is in `<runtime version>/<published at>/`. The newest update is served to paired phones, except when a phone reports that it failed to start. In that case, the phone is offered the previous update. The folder also contains `signing/private-key.pem`, the key used to sign update manifests. The app does not create the key. The key is placed there with the app's signing certificate and must be readable only by your account. |
| `push.json` | This server's notification keys, the devices that enabled notifications, and the Bark server that also receives notifications, with its keys. Only your account can read it. |
| `push-told.json`, `sign-ins.json` | What notifications have already reported, and when each provider's sign-in ends. A restart does not repeat a notification. |
| `device-versions.json` | The version of the app that each device runs, for the list of devices. |
| `updates/`, `update-hold.json` | Releases of the server downloaded for an update and checked before installation, and what an omp update holds back in the meantime. |
| `omp-update.json`, `omp-update-settings.json`, `omp-update-request.json` | The state, settings, and requests for omp's own update job, where one runs. |
| `usage-shares.json`, `usage-pause-extras.json` | Each chat's estimated share of its provider's usage window, and the chats' budgets and the scopes of the usage rules. |
| `chat-index.dat`, `search-settings.json`, `search-key` | Search by meaning. These files contain the index of chat text, its settings, and the embedding service's key. Only your account can read the key. |
| `tui-settings.yml` | The omp settings that `omp-app tui` adds to omp's own settings, so omp in the terminal never updates itself apart from the app. |
| `device-access/` | Agent access data: linked computers, what ran on each, what chats ask for, and the jobs that run there. The `ssh_config` and proxy socket are in `$XDG_RUNTIME_DIR/omp-app-access` (under `run/` here, only when that variable is unset). |
| `speech-to-text.json` | Voice input settings. These include transcription servers and their keys, the language, words to recognize, and recording retention time. Only your account can read the keys. The keys are never sent to a page. |
| `voice/<id>/` | A voice input recording. `audio.wav` contains the full recording once every part is in. `transcript.md` contains the text, when it was made, and its length. Each part is stored as `<n>.wav`. `recording.json` records the state of each part. The app removes recordings after the number of days set in Settings, 14 by default. You can also select **Delete** in Recent recordings to remove a recording. |

Chats on omp are not stored here. omp keeps chats in its session files under `~/.omp/agent/sessions`. It keeps pinned chats in `~/.omp/agent/session-pins.json`. The app keeps no copies of these chats, only the caches above.

**To back up your chats** and everything above, stop the app. Use `systemctl --user stop omp-app` when the service runs it. Then copy the folder `~/.omp/agent`. That copy is your backup. If you set `OMP_APP_DATA_DIR`, also copy the folder that it names. The copy also contains your sign-ins and keys, so keep it private. It does not contain the sign-ins of pi, which are in `~/.pi/agent`. To restore the backup, stop the app and copy the folder to its original location.

### The desktop window's files

| Path | What it is |
|---|---|
| `~/.config/omp-app/desktop-server` | The address that `omp-app-desktop --remote` stores. Only your account can read it. `--local` deletes it. The file is under `$XDG_CONFIG_HOME` when that is an absolute path. |
| `~/.config/omp-app/desktop-servers` | The servers on other computers that the window opened, up to 8, for the palette and Settings. |
| `~/.local/share/omp-app/desktop-window` | The window's web data, including the pairing key, which is a cookie, and the pages' settings. The file is under `$XDG_DATA_HOME` when that is an absolute path. |

A file that the window saves, such as "Download" in the Files panel or **Save debug log**, goes to your Downloads folder. The folder is the one named in `~/.config/user-dirs.dirs`, or `~/Downloads` when that file is missing. The saved file does not go to the folder where the window started.

## How do I run a transcription server for voice input?

Voice input sends your speech to a speech recognition server that you run. omp app does not include this server. The app supports two APIs (Settings → App → **Voice input** → **Add server**):

- **Chat with audio**: An OpenAI-style `/v1/chat/completions` API that accepts `input_audio`, as llama.cpp's `llama-server` does. It can run Qwen3-ASR on a small GPU, or more slowly on the CPU. Qwen3-ASR handles Chinese and English mixed in one sentence well. First build llama.cpp, with CUDA for an NVIDIA GPU ([llama.cpp's build guide](https://github.com/ggml-org/llama.cpp/blob/master/docs/build.md)).

  ```bash
  # Downloads the model and its audio part from Hugging Face the first time, then serves it on port 8080.
  llama-server -hf ggml-org/Qwen3-ASR-1.7B-GGUF:Q8_0 -ngl 99 -np 2 --host 0.0.0.0 --port 8080
  ```

  `-ngl 99` places the whole model on the GPU. `-np 2` allows the server to process two parts at once, as the app sends them. `ggml-org/Qwen3-ASR-0.6B-GGUF:Q8_0` is the smaller model for a GPU with less memory. Set the server address in Settings to `http://<that computer>:8080/v1`.
- **Transcriptions**: OpenAI's `/v1/audio/transcriptions` API, served by OpenAI's own API and vLLM. Provide the address, the model name, and the key.

**Test** beside each server sends one second of silence and reports how long the test took. The app tries servers in order. If a server fails to transcribe a part three times, with 2 and 8 seconds between attempts, the app tries the next server. If no server can transcribe a part, the app keeps its audio for **Retry**.

## Which omp settings does the app read or change?

The app does not keep a copy of omp's settings. The omp tabs in Settings read and write omp's own files:

- **Every folder:** `config.yml` in omp's agent folder (`~/.omp/agent/config.yml`). `config.yaml` is read as a fallback.
- **This folder:** `.omp/config.yml` inside the folder.

The switch at the top of Settings, "All folders" or "This folder", selects the file for each change. Model roles, fallbacks, presets, and compaction limits that you set in the app's Models panel are also omp settings. omp in the terminal uses these settings too. If an environment variable overrides a setting, the setting says "$NAME sets it while that variable is set", and you cannot edit it. For example, omp's `PI_BROWSER_RELAY` overrides `browser.relay`.

The app changes two settings in the global file when you choose a browser in the Browser panel:

| Setting | What the app does with it |
|---|---|
| `browser.relay` | Set to `true` when you select "Your own browser", and removed when you select another option. A `browser.relay` that you set by hand counts as that choice and remains until you select another browser in the panel. |
| `browser.cdpUrl` | Set to the address of the app's own browser (`http://127.0.0.1:<port>`, the DevTools port) when you select "The app's browser". The setting is removed when chats stop using it. |

With "Hidden browser", both settings are unset. With "Your own browser", the app gives each chat its own address for the browser as omp's `browser.relayUrl`, for that chat only. A `browser.relayUrl` that you set yourself stays. Such a chat then uses the browser without the app's question, card, and bar. The app's relay for a browser on another computer listens on port 9224 of 127.0.0.1. It tells programs whether a browser is connected, but does not let them use it. A browser on the app's own computer has its own relay from omp's helper program (see [Using the app](using.md#browser)).

The app also gives every chat it runs one settings file of its own through omp's `PI_CONFIG_FILES`. This is `omp-app-usage-reset-policy.yml` in the data folder. It turns off `codexResets.autoRedeem` and `claudeResets.autoRedeem`, so that a chat does not use your saved provider resets without telling you. Chats that you open with `omp-app tui` do not get this file.
