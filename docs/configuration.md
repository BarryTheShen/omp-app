# Configuration

This page lists everything you can give the app from outside: the options of the `omp-app` and `omp-app-desktop` commands, the environment variables, the folders and files it keeps, and the omp settings it reads or changes. Settings you change inside the app are in [Using the app](using.md#settings).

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

`omp-app --help` prints these with a few words on each.

### Starting the app

`omp-app [folder] [options]` starts the app's server, prints its link and opens your browser on it. If the app is already running for your account (for example, started by the user service), it prints that instance's link and opens the browser on it instead; with a `folder` it opens the running app on that folder.

| Argument | What it does |
|---|---|
| `folder` | The folder to work in. The default is the current folder. The command stops with `"<path>" is not a folder.` when the path is not a folder. A folder named like one of the commands above (`tui`, `logs`, `guide` and so on) is written with `./` in front, for example `./logs`, because those words are commands when they come first. |
| `--port <n>`, `--port=<n>` | The port to listen on, from 0 to 65535. The default is 4317, or `OMP_APP_PORT` when that is set. With 0 the system picks a free port. When the port is busy and you did not give `--port`, the app says "Port 4317 is in use; using a free one." (with the port it tried) and takes a free one. When you did give `--port`, it stops with "port N is in use. Pick another with --port."; and with `OMP_APP_REMOTE_ORIGIN` set it stops too, as your other devices reach the app at that port alone. |
| `--no-open` | Starts without opening your browser. The user service uses this. |
| `-v`, `--version` | Prints the version and exits. |
| `-h`, `--help` | Prints the usage and exits. |

The server listens on 127.0.0.1 only, whatever the port. `--lines` does something only with `logs`. Any other option stops the command with "Unknown option", and a second folder with "Enter only one folder."

### Subcommands

| Command | What it does |
|---|---|
| `omp-app tui [folder] [-- omp's options]` | Opens omp's own terminal app in the folder (default: the current one), on the app's chats, inside a tmux session named for the folder. Everything after `--` goes to omp, for example `omp-app tui -- --resume <chat id>`. It takes no `--port`, `--no-open` or `--lines`. It needs a real terminal (over SSH, use `ssh -t`) and tmux, and it says so when either is missing. Run again in the same folder, it goes back to the session; inside tmux it switches to the session instead of nesting one. See [Using the app](using.md#omp-in-the-terminal-on-the-same-chats). |
| `omp-app pair` | Prints a one-time code for a new device, with its QR code. The code works once, for 10 minutes; running the command again makes a new code, and the old one stops working. It needs the app to be running, and it takes no folder or options. See [Other devices](devices.md#how-do-i-pair-a-device). |
| `omp-app devices` | Lists the paired devices: the start of each id, its name, its kind (Home Screen app, desktop window, browser or browser relay) and when it last connected, and how many devices are asking to pair. It needs the app to be running. |
| `omp-app devices remove <device>` | Removes a paired device, named by its id, the first characters of its id (at least 4), or its name in any letter case. The device's key stops working and its open windows close. It says so when no device or several devices match. |
| `omp-app thread <thread id> [--step <step>] [--text <words>] [--kind <kind>] [--title <name>] [--eta <time>] [--close]` | Tells a Workbench thread what a job did, for a job's command to run when it ends (`bash release.sh && omp-app thread <id> --step Release --close`): `--step` ticks the step named (any letter case) or numbered from 1, and a step already done stays done; `--text` posts the words; `--kind` sorts the thread (`bug`, `feature`, `task` or `question`); `--title` names it (a name you gave the thread yourself stays); `--eta` says when its work is there (`+90m`, `+2h`, `+3d`, a time with its zone, or `none`); `--close` closes the thread. Give at least one. The thread shows it as the app's entry. It runs on the app's computer only, with the running app's launch token (as `omp-app pair`); it says so when the thread or the step does not exist, and lists the thread's steps. A thread that [waits for your yes](using.md#workbench) takes no `--step` and no `--close` before it: the words are posted all the same, and the command says what was refused. The chats that share a thread hear that a job closed it. |
| `omp-app guide [<words>]` | Looks the words up in the app's own guide, these pages as they were when this version was built, and prints the places that have them, the best first. Without words it prints what the guide covers. Chats use it to learn what the app can do. |
| `omp-app agent wake <agent> --from <name> "<text>"` | Gives an agent a job from a program on the server's computer, such as a watcher that found something wrong: the text says what happened, and the job tells the agent so. `<name>` must be one of the programs that wake that agent (its page, under "Wakes it"); any other is refused, with why. The same words from the same program within an hour are one job. |
| `omp-app watch add <name> --for "<what for>" [--thread <thread id>] [--until <time>] [--every <time>] [--keep] [--replace] -- <command>` | Has the app run a program that looks after something for hours or days ([Watches](using.md#watches)): in this folder, with this shell's `PATH` and nothing else of its environment. How it ended, with its last lines, is posted in the thread and told to its chat. `--every` (`30s`, `10m`, `6h`) runs it again and again until it ends well (exit code 0), which is how it says that it found something. `--keep` starts it again however it ends; five errors in a row are told once. `--until` (`+3d`, or a time with its zone) stops it then. The same words again change nothing; other words under a name that is taken need `--replace`. |
| `omp-app watch list`, `omp-app watch stop <name>` | The watches, each with what it does now; stops one and takes it off the list. |
| `omp-app access ask <computer> --for <time> [--folder <path> [--write]]... [--sudo <time>] --why "<one line>" [--thread <thread id>]` | Run by a chat that needs a linked computer ([Agent access](agent-access.md)): asks its owner once for everything a job needs, a time (`30m`, `1h`, 8 hours at most), up to 6 folders (`'~/<folder>'` or a full path, to read, or with `--write` after it also to change) and sudo (30 minutes at most). Ends with 0, and prints where each folder is, when all of it is allowed already; with 3 when the owner was asked: the answer comes into the chat as a notice, and so does the end of the access. A new request takes the place of the chat's last one for that computer, and one that nobody answers ends after 24 hours. `--thread` adds a question to that Workbench thread, which the app settles itself. |
| `omp-app access status [<computer>]`, `omp-app access done [<computer>]`, `omp-app access withdraw <computer>` | What the chat may use, where and until when; ends its access, with its folders and sudo; takes its open request back. |
| `omp-app relay <app address> [--code <code>] [--port <n>]` | Run on the computer your own browser is on: links the browser to the app at that address, its `https` address or `http://127.0.0.1:<port>`. With omp 19.1 or later there, it links the relay omp's helper serves while the browser runs (found in `~/.omp/browser-relay/endpoints`); an extension of omp 19.0 or older connects to it at 127.0.0.1:9224 instead (or the port `--port` gives and the extension's options name), and when another program holds that port it says so and goes on. The first time it pairs as a device, "Browser relay on <computer>", with a one-time code (`--code`, or it asks), and keeps its key in `relay-keys.json` in the state folder (readable by your account only). It runs until Ctrl+C, and stops by itself when its device is removed. See [Using the app](using.md#browser). |
| `omp-app secret [add <name> [--replace] \| remove <name>]` | The secrets of omp's Hide Secrets, which a chat's AI sees only as placeholders. With no word it lists each saved secret's name and placeholder. `add <name>` saves what comes in (a pipe, or typed into the terminal, not shown) as a secret and turns Hide Secrets on; a command a chat runs with its placeholder gets the value: `openssl rand -hex 32 \| omp-app secret add API_KEY`. With `--replace` it gives a secret already saved its new value. `remove <name>` removes one. The app shows the same list in Settings → Providers → Secrets ([Using the app](using.md#settings)). |
| `omp-app logs [--lines <n>]` | Prints where the app's log is and its last lines, oldest first, from the current and the previous log file. `--lines <n>` (or `--lines=<n>`) sets how many; the default is 100. `n` is a whole number above 0. |
| `omp-app debug-report` | Writes `omp-app-debug-<time>.log` in the current folder (readable by your account only): the app and omp versions, the last 2,000 log lines and the omp processes of the running server. It is meant to be attached to an issue. **Save debug log** in the app (the palette, or Settings → App) downloads the same report. See [Troubleshooting](troubleshooting.md#how-do-i-save-the-debug-log). |
| `omp-app maintenance <action>` | What an omp update does to the running app, from a terminal; each action prints JSON, and the app's automatic omp update uses them. `status`: the server, its omp and health, the update hold, and each running chat (the omp it runs, whether it has settled and whether it is paused). `hold <minutes> <reason>`: holds queued tasks and the app's continues after a usage limit for 1 to 240 minutes; it ends by itself, and holding again makes it last longer. `release`: ends the hold. `pause`: pauses every running chat. `resume <chat id>...`: resumes the chats named. `open <chat id>...`: opens the chats named from their files and leaves them running (a chat an update found stopped), and prints which opened and why one did not. It runs on the app's computer, with the running app's launch token. |

## What does the `omp-app-desktop` command take?

The window reads these options when it starts:

| Option | What it does |
|---|---|
| `--remote <address>`, `--remote=<address>` | Keeps the address of the app's server on another computer, and opens that server in the window now and at every later start, starting nothing on this computer. The address must be an `https://` address, such as `https://omp.example.com/`. It stops with "omp app: --remote requires the server's address" when there is none, and with "omp app: The address must start with https://, for example https://omp.example.com/" for any other shape; the exit code is 2. See [Other devices](devices.md#how-do-i-open-another-computers-server-in-the-desktop-window). |
| `--local` | Forgets the kept address: the window opens this computer's own server again. When both options are given, the last one counts. |
| `--new-window` | Opens another window in the app that is already open. The applications-menu entry's "New Window" action runs it. |
| `omp-app://chat/<chat id>?server=<origin>`, `omp-app://open?server=<origin>` | A link, as the system passes it: the package registers the app for `omp-app:` links. The window on that server comes forward and shows the chat; with no window on it, a new window opens on it at the chat. Only a server the app already opens counts (this computer's, or one on another computer it opened before): a link to any other opens nothing, and the app logs "omp app: a link named a server this app has not opened, so nothing opened". The lite view's **Open in the desktop app** opens these links ([Integrations](integrations.md)). |

When the app is already open, a second launch with `--remote` or `--local` moves its first window to that server; a second launch with a link shows its chat; a second launch with nothing brings forward the window that had the focus last.

The server the window starts runs with the window's own environment, plus `OMP_APP_PORT=4317`. It asks for the same port as the `omp-app` command and the user service, so the web app keeps its stored settings (theme, sidebar, last chat) whichever of them started the server, and it takes a free port when 4317 is busy. When a server is already running, the window attaches to it and starts nothing, so with the user service running, the service's variables are the ones that apply.

## Environment variables

These are the variables you may set. Each is read by the server when it starts, so a change needs a restart of the server (see [Installing](install.md#how-do-i-update-the-app-and-its-server) for how). None of them is needed for a normal install.

| Variable | Meaning | Default |
|---|---|---|
| `OMP_APP_PORT` | The port the server listens on, on 127.0.0.1. `--port` wins over it. A value that is not a whole number is ignored. | `4317`, or a free port when that is busy |
| `OMP_APP_DATA_DIR` | The folder for the app's own data (see [below](#where-does-the-app-keep-its-data)). Give an absolute path. Moving it starts the app with no paired devices and no drafts. | The `app` folder inside omp's agent folder: `~/.omp/agent/app` |
| `OMP_APP_REMOTE_ORIGIN` | The one address other devices open the app at: an HTTPS address that something on this computer serves the app at (Tailscale Serve, a reverse proxy, a tunnel), such as `https://omp.example.com`. It must be `https`, with a port when it has one and nothing after it (no path, query or fragment). A value that is not that stops the app from starting, with the reason. The server still listens on 127.0.0.1 only. See [Other devices](devices.md#how-do-i-open-the-app-from-another-computer-or-device). | Unset: no other address |
| `OMP_APP_FRAME_ANCESTORS` | The pages that may show the app's `/lite` view in a frame, such as another app's side panel, separated by spaces. Browser extensions (Firefox, Zen, Chrome, Edge) and VS Code may always show it, each pairing once as any device does, so name only other pages here ([Integrations](integrations.md)). Each is an HTTPS address (`https://notes.example.com`, a port allowed) or a loopback address with its port (`http://127.0.0.1:<port>` or `http://localhost:<port>`); a kind of extension (`moz-extension:`, `chrome-extension:`), one extension's address, or VS Code's panels (`vscode-webview:`, `vscode-file:`) are accepted too. Any other value stops the app from starting. | Unset: only the browser extensions' and VS Code's panels may frame the app |
| `OMP_APP_CHROME` | The Chrome or Chromium program the Browser panel runs as the app's own browser. | The first of `google-chrome`, `google-chrome-stable`, `chromium` and `chromium-browser` found on the path |
| `OMP_APP_BROWSER_PORT` | The DevTools port of the app's own browser, on 127.0.0.1. omp attaches to it. If another program uses this port, the browser takes a free one. `0` lets Chrome choose one. | `9333` |
| `OMP_APP_BROWSER_NO_SANDBOX` | `1` runs the app's browser without Chrome's sandbox. Use it only where the sandbox cannot start, such as a container without user namespaces: it weakens Chrome against a hostile page. | Off (Chrome's sandbox is on) |
| `OMP_APP_SHARE_ADDRESS` | The address of this computer that shared ports and pages open at, over plain HTTP. Give an address of this computer on a network you trust, such as its Tailscale or home-network address. Only paired devices get past a share's sign-in. | This computer's Tailscale IPv4 address when it has one; with none, nothing can be shared |
| `OMP_APP_DETACHED_HOSTS` | `1` runs each chat in a host process that outlives the server, so restarting the server stops no chat. See [Installing](install.md#how-do-i-update-the-app-and-its-server). | Off: a chat ends with the server |
| `OMP_APP_NEW_CHATS_READY` | `1` keeps a new chat started and waiting in each of the last two folders new chats were opened in, so "New chat" opens at once. A waiting chat is replaced about every 9 minutes, is not used once omp's settings, models, instructions or sign-ins changed after it started, and costs one more omp process per folder. The installed `omp-app` command and the window always do this, so the variable changes nothing there; it matters only to a server started from a source checkout. | Off |
| `OMP_APP_HANDBACK_MS` | With `OMP_APP_DETACHED_HOSTS=1`: how many milliseconds a chat host waits for a server to come back before it hands its chat back (a running turn is finished first). A value that is not a number above 0 is ignored. | `120000` (two minutes) |
| `OMP_APP_CHAT_MEMORY_MAX` | With `OMP_APP_DETACHED_HOSTS=1` and systemd: what one chat, with its subagents and the commands it runs, may take of the computer's memory (systemd's `MemoryMax`, such as `40%` or `12G`). Past it a command that takes too much is ended; when omp itself took it, that chat's omp is, and the app starts it again. It seldom comes to that: a chat's omp that has grown past 1.5 GB is started again from the chat's file once the chat has rested for an hour, and one that holds 70% of its limit as soon as its chat rests (no turn, no job and no subagent at work). | A third of the memory, at most 8 GB; more on a computer with less than 12 GB, and for a chat of several GB |
| `OMP_APP_CHATS_MEMORY_MAX` | The same for all chats together, so that the app's server and the rest of the computer always keep some. | `70%` |
| `OMP_APP_DEVICE_ACCESS` | `1` offers agent access to your other computers ([Agent access](agent-access.md)). It needs `OMP_APP_REMOTE_ORIGIN` too: computers enroll with that address. It also needs `OMP_APP_DETACHED_HOSTS=1` and systemd: the server tells by them which chat a command comes from, and gives access to no other. | Off |
| `OMP_APP_OFFICE` | The LibreOffice program that makes pages of Word, PowerPoint, Excel and TIFF files for the [Files panel](using.md#files), as it lies in its own folder: `/opt/libreoffice26.8/program/soffice`. Linux only, and [bubblewrap](https://github.com/containers/bubblewrap) (`bwrap`) must be installed too: LibreOffice sees the one file and no network behind it. | `soffice` on the path |
| `OMP_APP_FONTS` | A folder of fonts LibreOffice uses beside the system's, for a computer without fonts for a language your files are in (Chinese, say). | Only the system's fonts |
| `OMP_APP_BIN` | With agent access: the `omp-app` program that chats' `ssh` runs as its proxy (`omp-app device-ssh`). | `omp-app` on the path |

The variables that only a build, a source checkout or the tests use, such as `OMP_APP_CHAT_HOST_BIN` (a compiled chat host) and `OMP_APP_UI_ROOT` (the built UI the launcher serves), are in [Testing](testing.md#the-variables-used-only-by-tests-and-the-build).

More variables that the app reads, and that are not its own:

| Variable | Meaning |
|---|---|
| `XDG_STATE_HOME` | Moves the state folder. Used only when it is an absolute path. |
| `XDG_CONFIG_HOME`, `XDG_DATA_HOME` | Move the window's config and web data folders. Used only when absolute. |
| `XDG_RUNTIME_DIR` | Where the sockets of detached chat hosts go (`omp-app-hosts-<id>`); the temporary folder when it is not set. |
| `PI_CODING_AGENT_DIR` | omp's own variable for its agent folder. The app passes it to every chat, and puts its data folder under it unless `OMP_APP_DATA_DIR` says otherwise. The default is `~/.omp/agent`. |
| `OMP_APP_ACCESS_SSH_CONFIG` | Not one to set: the server gives it to each chat while agent access is on, naming the `ssh_config` whose `Host` lines are the linked computers. |

### How do I set variables for the user service?

The service has its own environment, separate from your shell. Open an override file for it:

```bash
systemctl --user edit omp-app
```

In the editor that opens, add the variables under `[Service]`:

```ini
[Service]
Environment=OMP_APP_REMOTE_ORIGIN=https://omp.example.com
Environment="OMP_APP_FRAME_ANCESTORS=https://notes.example.com http://127.0.0.1:<port>"
```

Put quotes around a whole `NAME=value` when the value holds a space, and give absolute paths: systemd does not expand `~` here. Save, then restart the service so the server reads them:

```bash
systemctl --user restart omp-app
```

Undo: run `systemctl --user edit omp-app` again and delete the lines, or run `systemctl --user revert omp-app` to remove every override. Then restart the service again. For a server you start by hand with `omp-app`, set the variable in that terminal first, for example `OMP_APP_PORT=4400 omp-app`; if a server is already running, `omp-app` only attaches to it and the variable has no effect.

## Where does the app keep its data?

### The state folder

`~/.local/state/omp-app`, or `$XDG_STATE_HOME/omp-app` when that variable is an absolute path. Only your account can enter it.

| File | What it is |
|---|---|
| `omp-app.log`, `omp-app.log.1` | The app's log, and the part before it. Together they never pass 15 MiB. It records the versions and folders, omp's start and checks, every omp process, every browser connection (opened, closed with its code, turned away), every failed call, crashes, the page's errors, the page's measurements (such as how a lost connection came back), each stop of a chat's reply with the connection that asked, every 30 seconds the server's memory and how long it was blocked at worst, and every 10 minutes what each chat's omp holds in memory. It never holds your prompts, file contents, the access token in the launch link, or API keys, and each line is scrubbed for key and token shapes before it is saved. File paths and error messages can still appear. |
| `moments/` | The slow moments your apps reported and how long you used them, a file a day, kept 60 days: what the dashboard's **Speed** draws. Never sent anywhere. |
| `netlog/` | What each device's connection did (round trips, the size and time of each call, bytes sent), a file a day, kept 7 days. It holds no prompts and no file contents, and is never sent anywhere. |
| `client-logs/` | Logs an app handed to the server, readable by your account only; the newest 20 are kept. |
| `launch-token` | The secret in the launch link (after `#token=`), 43 characters, readable by your account only. It stays the same from one start to the next, so a saved link keeps working. Delete it and restart the app to get a new link; the old link then says it has expired. |
| `instance.json` | The record of the running server: its process id, its link (with the token) and its version. The command, the window and `omp-app pair` read it to find the running app. It is removed when the server stops, and readable by your account only. |
| `relay-keys.json` | On a computer that runs `omp-app relay` (or the desktop window's Use this computer's browser): the key it paired with for each app address. Readable by your account only. |

### The app data folder

`~/.omp/agent/app`, or the folder `OMP_APP_DATA_DIR` names. It holds:

| Path | What it is |
|---|---|
| `drafts/` | What you typed in message boxes, saved continuously. |
| `attachments/` | Pictures and files attached to drafts. Ones no draft refers to are removed after a day. |
| `devices.json` | The paired devices: each one's name, kind and times, and a hash of its key, never the key. |
| `model-preferences.json` | The models you starred and hid. |
| `app-look.json` | The app's look for every device: light or dark, the themes, the style and tool groups ([Using the app](using.md#settings)). |
| `checkpoints/`, `plans/`, `background-job-stops/` | Per-chat records of checkpoints, plan documents and background jobs you stopped. |
| `workspace-files/` | What the Files panel keeps: uploads in progress, deleted files that can still be undone, and the pages made of Office files (300 MB at most, gone 30 days after they were last looked at). |
| `helpers.json` | Which subagents each chat had in the last day, for the count on its row. |
| `usage-readings.json`, `usage-resume.json`, `sign-in-resume.json`, `usage-pause.json` | The usage numbers behind the dashboard's pace, and the chats the app will continue after a usage limit or a sign-in, or has paused at a usage limit. |
| `waiting-messages/` | Which chats have a reply under way, and the messages that wait in paused chats or behind a reply, for when the computer is started again. |
| `taken-sends.json` | The numbers of the last 512 messages the app took, so that one a device sends again (it did not hear that it had arrived) is not said twice, also after a restart. |
| `todos.json` | The dashboard's to-do list, with its last 200 changes for Undo. A file the app cannot read is moved aside as `todos.unreadable-<time>.json`, and the list starts empty. |
| `questions.json.migrated` | Only in a folder from before Workbench: the questions that waited then. They were carried into threads, and nothing reads the file any more. |
| `siyuan-copy.json` | Where the to-do list's copy in SiYuan goes, with SiYuan's API token: readable by your account only. Deleted when the copy is turned off. |
| `session-summaries.json`, `session-subagents.json`, `omp-probe-cache.json` | Caches of chat titles, subagents and what omp reported at its last start. |
| `launch-links.json` | Digests (not the tokens) of earlier launch tokens, so an old link can say it has expired. |
| `browser-edge.json` | Whether "Your own browser" is chosen in the Browser panel. |
| `browser-uses.json` | Which chats may use your own browser, for how long, and which of its tabs are theirs. |
| `browser-door.json` | The port on 127.0.0.1 where the chats reach your own browser; kept, so that they find it again after a restart. |
| `server-browser/profile/` | The profile of the app's own browser, with the sign-ins and cookies you made in it. |
| `omp-app-usage-reset-policy.yml` | A small omp settings file the app adds to every chat it runs (see below). |
| `tasks.json` | The queue of messages for chats (the Tasks list): scheduled messages and notices from programs, each sent when its chat is free. |
| `persistent-chats.json` | Which chats are persistent agents, since when, which one takes the feature requests, and what waits for their next turn. |
| `agents/` | The agents made with a form: each one's folder with its settings, its notes, what its jobs used and its own home folder (`<id>/`); their jobs (`jobs.json`) and what last woke them. |
| `broadcasts.json` | The [messages to all](using.md#a-message-to-all): what was sent, how long it counts, and who has read it. |
| `wake-ups.json` | The chats' [wake-ups](using.md#wake-ups): when each comes, what the chat is told, and when it came last. |
| `watches.json`, `watches/` | The programs `omp-app watch` keeps running, and what each wrote and how it ended last. |
| `threads/` | Workbench: each thread as `<id>.jsonl` (its entries, oldest first), its pictures in `<id>.files/`; `shared.json`, the chats each shared thread is shared with; `quotes.json`, where your own words stand that chats quoted; `plans.json`, which questions are the plans of [features that wait for your yes](using.md#workbench), and since when threads wait for one; what you have read, pinned and put away until later, what each question needs of you and when it goes ahead, and when each thread's work is there, each in a small `.json` file; and `briefing.json`, the day's briefing the server writes at 09:00. |
| `said/`, `seal/` | What you wrote in each chat and which chats you named there (`said/<chat>.jsonl`, up to 5 MB a chat, deleted with it), and the seal that tells what you wrote from what a program put into these files ([Whose words count as yours](devices.md#whose-words-count-as-yours)). `seal/your-yes.json` is [the actions that need approval](devices.md#actions-that-need-approval). |
| `shares-settings.json` | Whether services that chats start are shared by themselves (the Ports panel, "Share services that chats start"); on when the file is absent. |
| `shares.json` | The pages and services you share, so they open again at the same address after an update of the server; the devices signed in to them only as hashes. |
| `ui-files/` | The files of the web app's earlier builds, for pages still open on one; a build last served three days ago goes. |
| `app-updates/` | The iPhone app's updates over the air: each published update in `<runtime version>/<published at>/`, the newest served to paired phones (except one a phone reports failed to start on it: that phone is offered the one before), and `signing/private-key.pem`, the key the update manifests are signed with. The app does not make the key: it is put there with the app's signing certificate, and must be readable by your account only. |
| `push.json` | This server's notification keys, the devices that turned notifications on and the Bark server notifications also go to, with its keys: readable by your account only. |
| `push-told.json`, `sign-ins.json` | What the notifications have told already, and when each provider's sign-in ends, so that a restart tells nothing twice. |
| `device-versions.json` | Which version of the app each device runs, for the list of devices. |
| `updates/`, `update-hold.json` | Releases downloaded by Update server, checked before they install; what an omp update holds back meanwhile. |
| `omp-update.json`, `omp-update-settings.json`, `omp-update-request.json` | The state, settings and requests of omp's own update job, where one runs. |
| `usage-shares.json`, `usage-pause-extras.json` | Each chat's estimated part of its provider's usage window, and the chats' budgets and the usage rules' scopes. |
| `chat-index.dat`, `search-settings.json`, `search-key` | Search by meaning: the index of the chats' text, its settings, and the embedding service's key (readable by your account only). |
| `tui-settings.yml` | The omp settings `omp-app tui` adds to omp's own, so omp in the terminal never updates itself apart from the app. |
| `device-access/` | Agent access: the linked computers, what ran on each, what chats ask for and the jobs that run there. Its `ssh_config` and proxy socket live in `$XDG_RUNTIME_DIR/omp-app-access` (here, under `run/`, only when that variable is unset). |
| `speech-to-text.json` | Voice input's settings: the transcription servers with their keys (readable by your account only; keys are never sent to a page), the language, the words to recognise and how long recordings are kept. |
| `voice/<id>/` | One recording of voice input: `audio.wav` (the whole recording, once every part is in), `transcript.md` (its text, when it was made and how long it is), each part as `<n>.wav`, and `recording.json` (each part's state). Removed after the days Settings keeps them (14 by default), or by **Delete** in Recent recordings. |

Chats themselves are not here. omp keeps them in its own session files under `~/.omp/agent/sessions`, with the chats you pinned in `~/.omp/agent/session-pins.json`, and the app keeps no copy of them, only the caches above.

**To back up your chats** and everything above, stop the app (`systemctl --user stop omp-app` when the service runs it) and copy the folder `~/.omp/agent`: that copy is your backup. It holds your sign-ins and keys too, so keep the copy to yourself. To go back to it, stop the app and put the folder in its place.

### The desktop window's files

| Path | What it is |
|---|---|
| `~/.config/omp-app/desktop-server` | The address kept by `omp-app-desktop --remote`, readable by your account only. `--local` deletes it. Under `$XDG_CONFIG_HOME` when that is an absolute path. |
| `~/.config/omp-app/desktop-servers` | The servers on other computers the window opened, up to 8, for the palette and Settings. |
| `~/.local/share/omp-app/desktop-window` | The window's own web data: the pairing key (a cookie) and the pages' settings. Under `$XDG_DATA_HOME` when that is an absolute path. |

A file the window saves ("Download" in the Files panel, or **Save debug log**, for example) goes to your Downloads folder: the one named in `~/.config/user-dirs.dirs`, or `~/Downloads` when that is missing. It does not go to the folder the window was started from.

## How do I run a transcription server for voice input?

Voice input sends what you say to a speech recognition server you run, which omp-app does not include. It speaks two APIs (Settings → App → **Voice input** → **Add server**):

- **Chat with audio**: an OpenAI-style `/v1/chat/completions` that takes `input_audio`, as llama.cpp's `llama-server` does. It runs Qwen3-ASR (good at Chinese and English mixed in one sentence) on a small GPU, or slowly on the CPU. With llama.cpp built (with CUDA for an NVIDIA GPU: [llama.cpp's build guide](https://github.com/ggml-org/llama.cpp/blob/master/docs/build.md)):

  ```bash
  # Downloads the model and its audio part from Hugging Face the first time, then serves it on port 8080.
  llama-server -hf ggml-org/Qwen3-ASR-1.7B-GGUF:Q8_0 -ngl 99 -np 2 --host 0.0.0.0 --port 8080
  ```

  `-ngl 99` puts the whole model on the GPU, and `-np 2` lets it take two parts at once, as the app sends them. `ggml-org/Qwen3-ASR-0.6B-GGUF:Q8_0` is the smaller model, for a GPU with less memory. The server's address in Settings is then `http://<that computer>:8080/v1`.
- **Transcriptions**: OpenAI's `/v1/audio/transcriptions`, as OpenAI's own API and vLLM serve it. Give the address, the model's name and the key.

**Test** beside each server sends it a second of silence and says how long it took. Servers are tried in order: when one fails a part three times (2 and 8 seconds apart), the next one gets it. A part no server could transcribe keeps its audio for **Retry**.

## Which omp settings does the app read or change?

The app does not keep a copy of omp's settings. Settings → the omp tabs read and write omp's own files:

- **Every folder:** `config.yml` in omp's agent folder (`~/.omp/agent/config.yml`; `config.yaml` is read as a fallback).
- **This folder:** `.omp/config.yml` inside the folder.

The switch at the top of Settings, "All folders" or "This folder", chooses which file a change goes to. Model roles, fallbacks, presets and compaction limits set in the app's Models panel are omp's own settings too, so omp's terminal uses them. A setting that an environment variable overrides says so ("$NAME sets it while that variable is set") and cannot be edited while the variable is set; omp's `PI_BROWSER_RELAY`, for one, overrides `browser.relay`.

Two settings are changed by the app itself, in the global file, when you choose a browser in the Browser panel:

| Setting | What the app does with it |
|---|---|
| `browser.relay` | Set to `true` when you choose "Your own browser", and removed when you choose another browser. A `browser.relay` you set by hand counts as that choice and stays until you choose another browser in the panel. |
| `browser.cdpUrl` | Set to the address of the app's own browser (`http://127.0.0.1:<port>`, the DevTools port) when you choose "The one shown here", and removed when chats stop using it. |

Choosing "omp's hidden one" leaves both unset. With "Your own browser", the app gives each chat its own address for it as omp's `browser.relayUrl`, for that chat only; one you set yourself stays, and such a chat uses the browser without the app's question, card and bar. The app's relay for a browser on another computer listens on port 9224 of 127.0.0.1; a browser on the app's own computer has its own relay from omp's helper (see [Using the app](using.md#browser)).

The app also adds one settings file of its own to every chat it runs, through omp's `PI_CONFIG_FILES`: `omp-app-usage-reset-policy.yml` in the data folder, which turns off `codexResets.autoRedeem` and `claudeResets.autoRedeem`, so that a chat does not silently spend your saved provider resets. Chats you open with `omp-app tui` do not get it.
