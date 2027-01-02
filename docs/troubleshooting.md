# Troubleshooting

Each section begins with a message as the app shows it, then explains what it means and what to do. The last section is about the debug log, which you attach when you ask for help.

## omp cannot start, or has no model

**What you see.** In the terminal where `omp-app` runs, after the link, or in `journalctl --user -u omp-app` when the user service runs it, after the address:

```text
Warning: omp could not start. The app opens, but chats cannot start. Run `omp-app debug-report` and attach the file to an issue.
```

The first sentence gives the reason. The reason is one of "omp was not found.", "omp could not start.", "omp did not answer in time.", "omp started but did not answer the app's checks.", "omp started but did not answer the app's checks in time." and "No chat can start because omp has no model."

A new chat opens even when no model is set up. If you send a message, the app responds with "No model is set up yet. Sign in to a provider or add an API key under Settings → Providers → Sign-in. Then select a model and send the message again."

A chat also opens on its own model if its provider is signed out. The chat says "Claude is signed out" and shows **Sign in** and **Switch model**. If you send a message while signed out, the app answers with the same message. Sign in from any one of these chats, and every chat that stopped for this reason continues automatically after a few seconds. A chat that you stopped yourself does not continue. A Claude sign-in ends about a month after you create it, regardless of how much you use it. The app gives notice three days before, in its chats and in a notification. Select **Sign in again** in the notice to keep the chats from stopping.

If a chat cannot open, the page says "Could not open this chat:" and one of these:

- "Its model is not set up. Sign in to a provider under Settings → Providers → Sign-in, select a model in the message box, then start a new chat."
- "The sign-in of its model is no longer valid. Sign in again under Settings → Providers → Sign-in, then start a new chat."
- "Its program stopped during startup. Run “omp-app tui” in a terminal to see why, then start a new chat."

**Why.** Each chat runs on the omp included in the package, without its terminal. omp signs in to a provider inside a chat, so a chat opens without a model too. A chat stops if omp no longer knows its model or the provider refuses the sign-in. Other causes are in the app's log, such as a damaged installation or a computer that is too busy to start omp in time.

**What to do.**

1. Open Settings → Providers → Sign-in and sign in to a provider, or set an API key there. Choose a model in the message box, then start a new chat. You can also run `omp-app tui` in a terminal, then use `/login` and `/model`.
2. If the reason is anything else, run `omp-app debug-report`. The command records omp's start and checks.
3. If `omp-app` says "the app's chat host is missing", with a path, a package file is missing. Reinstall the package ([Installing](install.md#the-shortest-way)). Do the same if the app says "could not find the app's web files. Reinstall the package, or run `bun run build` in a source checkout."

## The app does not start and names a variable

**What you see.** `omp-app` stops at once and shows a line that begins `omp-app:` and names `OMP_APP_REMOTE_ORIGIN` or `OMP_APP_FRAME_ANCESTORS`. For example: "OMP_APP_REMOTE_ORIGIN must be the HTTPS address the app is served at, like https://omp.example.com (a port allowed), with nothing after it, not "<what you set>"."

**Why.** The app accepts only an HTTPS address for the first variable. For the second, it accepts HTTPS addresses, loopback addresses with a port, and the panels of extensions and editors, separated by spaces. The app does not start with an incorrect value, because it must never serve an address it cannot check.

**What to do.** Correct the value or remove it, then start the app again. See [Other devices](devices.md#how-do-i-open-the-app-from-another-computer-or-device) and [Configuration](configuration.md#environment-variables). Under the user service, the message appears in `journalctl --user -u omp-app`. Correct the value with `systemctl --user edit omp-app`, then run `systemctl --user restart omp-app`.

## A link is refused

**What you see.** A banner appears under the status bar. The connection line at the bottom of the chat list says "Disconnected". The banner shows one of these messages:

| Banner | Why | What to do |
|---|---|---|
| "This link has expired. Open the app with the link omp-app printed when it last started." | The link contains an earlier secret. The app replaced its launch token after the link was created, for example, because the token file was deleted. | Open the app with the current link. `omp-app --no-open` prints the link. |
| "This link opens the app once, within a minute: it was used, or it is older." | The command opened the browser with a ticket instead of the link's secret. The ticket was used already or is more than a minute old. This can happen if you reopen the page from browser history or someone else with an account on this computer opened it first. | Run `omp-app` again. If no one here opened the link, delete `~/.local/state/omp-app/launch-token` and start the app again. The old link then no longer works. |
| "This link is not valid. Open the app with the link omp-app printed." | The link contains a secret that this app never had. For example, the link may be cut short or copied from another computer. | Use the link that `omp-app` prints. |
| "This device is not paired with the server. Reload the page to pair it." | The page does not have a paired device's key. The device is not paired yet, or was removed from the list. It is also possible that it used the launch link at the address for other devices, where only paired devices can use the app. | Reload the page. It shows **Pair this device**. Pair the device as described in [Other devices](devices.md#how-do-i-pair-a-device). |
| "The app does not accept connections from this page's address." | The page was opened at an address the app does not accept. The app accepts `http://127.0.0.1:<port>`, `http://localhost:<port>` and the exact address in `OMP_APP_REMOTE_ORIGIN`. | Open the app at one of those addresses. Check that `OMP_APP_REMOTE_ORIGIN` matches the browser address letter for letter. Also check that the address uses the port the app runs on. |

The pairing page may add "The link that opened this page is no longer valid." above its explanation. Refused pages do not retry because nothing would change. Fix the cause, then reload.

## "Reconnecting to the app…"

**What you see.** A banner displays "Reconnecting to the app…" with **Reconnect now**. The connection line at the bottom of the chat list says "Reconnecting…". The banner appears after the link to the server has been down for 2 seconds. It also appears 6 seconds after a page returns to the front, such as when you return from another app or wake a laptop. A short interruption shows only the dot. If the link closes without a reason, the banner says "The connection to the server has closed." with **Reload**.

**Why.** The page lost its link to the server. The server may be stopped or restarting because of an update or reboot. The computer that runs the server may be asleep or off. The network between you and the server may be down. The service that provides the app's address, such as Tailscale Serve, a proxy, or a tunnel, may also be down.

**What to do.**

- Wait. The page reconnects automatically and continues where it was. A link can stop working without closing, for example after a phone slept. The page therefore checks with the server every 30 seconds, and at once when you return to it. If the server does not answer, the page opens a new link.
- Select **Reconnect now** or the connection line to try immediately.
- Check that the server is running on the computer that hosts it: `systemctl --user status omp-app`, and `omp-app logs`. If another device cannot reach the server, see [Other devices](devices.md#how-do-i-open-the-app-from-another-computer-or-device).
- What you typed is not lost. Drafts are saved continuously. If a send fails, its text stays in the box.

## "The app was updated. Reload to use the new version."

**What you see.** A banner with a **Reload** button.

**Why.** The page you have open loaded before the app was updated. The server now serves a different build of the web app. A page runs the build it loaded until you reload it. The page checks again when its connection opens again, when you return to it, and every 10 minutes.

**What to do.** Select **Reload**. The page reloads and shows the same chat again.

## "The app did not reload"

**What you see.** After you select **Reload** or **Reconnect now**, the page stays as it was for a while. Then this message appears: "Could not reload the app. Close it (on an iPhone, swipe it away) and open it again."

**Why.** The browser started loading the page again, but the load never finished. In an iPhone Home Screen app, the old page remained in place and stopped responding. The page waits 8 seconds, then starts the load again. After 20 seconds, it shows this message. Each step is in the server's debug log (`supported=reload`), also how long a completed reload took.

**What to do.** Close the app and open it again. Your chats and anything you typed are kept. If this happens again, save the debug log ([below](#how-do-i-save-the-debug-log)) and attach it to an issue.

## A part of the app says the server needs an update

**What you see.** The message appears in one of these places:

- Settings → App → Devices: "This server cannot pair devices yet. Update the server."
- The Browser panel: "This server has no browser yet: it needs the app's next update."
- The Ports panel: "This server cannot share pages yet. Update the server."
- The dashboard: "This server does not support rules yet. Update the server.", and the same message appears for the pace, the queue, and the activity.

**Why.** The page is newer than the server. Installing a new package replaces the app's files, and the page loads from them. A server that was already running stays on the old release until it restarts.

**What to do.** Restart the server so the server and the page use the same release: [How do I update the app and its server?](install.md#how-do-i-update-the-app-and-its-server). Then reload the page.

## "This chat is open outside the app"

**What you see.** When you open a chat, you see: "Could not open this chat: This chat is open outside the app, for example in a terminal. Close it there, then open it here."

**Why.** omp allows only one omp to write to a chat at a time. Another omp, usually one running in a terminal, holds this chat.

**What to do.** Quit omp where the chat is open (`/exit`), or end its tmux session (`omp-app tui` names the session for the folder). Then open the chat again. The other way round, omp in a terminal opens a copy of a chat that the app has open. Both then list the copy as a separate chat.

A related message, "This chat is still finishing a reply from before the app update. It opens here when the reply ends.", appears only when chats run in hosts that outlive the server (see [Configuration](configuration.md#environment-variables)). Wait for the reply to end. The chat then opens.

## `omp-app tui` does not start

- "the tui command requires a terminal. Run it in a terminal (over SSH, use ssh -t)." You ran the command without an attached terminal. Run it in a terminal, or add `-t` to your `ssh` command.
- "the tui command requires tmux, which is not installed. Install it (on Ubuntu, use sudo apt install tmux), then try again."
- "The tui command accepts a folder, then omp's own options after --." You provided `--port`, `--no-open` or `--lines`, which the command does not accept. Put omp's own options after `--`.

## The Browser panel finds no Chrome

**What you see.** The Browser panel shows "No Chrome or Chromium was found on the server's machine." The choice "The one shown here" is greyed out.

**Why.** The app's own browser is Chrome or Chromium on the server, not on the phone or laptop you are using. The app looks for the program named by `OMP_APP_CHROME`. It also looks for `google-chrome`, `google-chrome-stable`, `chromium`, and `chromium-browser` in the path. It found none of these.

**What to do.** Install Google Chrome or Chromium on the server, or set `OMP_APP_CHROME` to the program's path. For the user service, see [Configuration](configuration.md#how-do-i-set-variables-for-the-user-service). Then restart the server. The other two choices do not need Chrome on the server.

Two more messages come from the same part:

- "The app's browser did not start." followed by the last line Chrome printed. Fix the problem that the line describes, then select **Start the browser** again. If Chrome's sandbox cannot start, for example in a container without user namespaces, `OMP_APP_BROWSER_NO_SANDBOX=1` runs Chrome without it. This weakens Chrome's protection against a harmful page.
- "No relay could listen on port 9224: another program holds it." The relay for "Your own browser" could not start. Stop the program that holds the port.

## A port is already in use

**What you see.** When you start `omp-app`:

- "Port 4317 is in use; using a free one." Another program uses the default port or the port named by `OMP_APP_PORT`. The app starts on a free port and prints a link with that port.
- "port N is in use. Pick another with --port." You specified `--port`, but another program uses that port. The app does not start.
- "port N is in use, and the app's address outside this computer leads there." `OMP_APP_REMOTE_ORIGIN` is set, so the app does not switch to another port. Your other devices would not find it on another port. The app does not start until the port is free.
- "port N was taken while omp app was starting. Start it again." Another start took the port between the check and the start.
- "omp app is running but does not respond. Restart it with systemctl --user restart omp-app.service" A server that uses the app's data folder has not responded for 30 seconds. Restart it as the message says. You can also end the `omp-app` process that you started by hand, then start it again.

**Why.** Another program is listening on the port. If that program is the app itself, `omp-app` starts nothing. It prints "omp app <version> is already running." and its link.

**What to do.** Stop the program that uses the port, or choose another port with `--port` or `OMP_APP_PORT`. A browser keeps the page's settings, such as the theme, the sidebar, and the last chat, for each address. On a new port, the page begins with the default settings, so keep to one port. For other devices, serve the port that the app actually uses. See [Other devices](devices.md#how-do-i-open-the-app-from-another-computer-or-device).

## The window says "omp app could not start"

**What you see.** The desktop window shows "omp app could not start": "The app's server did not start, or it stopped unexpectedly. Close this window and open omp app again."

**Why.** The window starts the server when no server is running. The server did not start or stopped while the window was open. During startup, the window shows "Starting omp app". Startup can take a few seconds and up to a minute the first time.

**What to do.** Close the window and open "omp app" again. If the problem continues, check the log for details. Run `omp-app logs` to print the log. The log is also available at `~/.local/state/omp-app/omp-app.log`.

The window can also show "omp app could not reach" a computer or "Could not open omp app on" a computer. This means the window is set to open a server on another computer. See [Other devices](devices.md#how-do-i-open-another-computers-server-in-the-desktop-window) to check that computer or return to the local server with `omp-app-desktop --local`.

## Pairing does not work

- "The request was denied." Someone selected **Deny** on a paired device. Select **Request again**.
- "The request expired after 5 minutes." No paired device allowed the request in time. Select **Request again**.
- "That code is not right: N tries left." Check that the code matches the one shown. Five incorrect entries end the code.
- "This code is no longer valid. Create a new one in Settings → App → Devices on a paired device, or with `omp-app pair` on the server." A code works once and remains valid for 10 minutes. A newer code replaces it.
- `omp-app pair` or `omp-app devices` says "the app is not running, but it is required to pair or list devices. Start it first (systemctl --user start omp-app for the service, or omp-app)." Start the app first.
- `omp-app devices remove <device>` says `no paired device is named "<device>". omp-app devices lists them.`, or `several paired devices match "<device>": give more of the id.` Use the ID or name listed by `omp-app devices`.

## The app is slow, or a message does not go out

1. **Look at the dashboard's Speed** (Ctrl+Shift+D, then **Speed**). It lists the slow moments you could notice. Each has its reason, and says whether the network, the server, or the app caused it ([Using the app](using.md#the-dashboard)).
2. **The network:** The page keeps working with the copies on this device. A message says "Sending" until the server has it, and nothing you send is lost. With Tailscale, `tailscale status` on the server says whether it reaches the device directly or through a relay, which is slower. The day's file in [`netlog/`](configuration.md#the-state-folder) has each round trip.
3. **A message that says "Could not send"** gives the reason: no connection, no answer, or what the server refused. The debug log has the same reason in a `send-failed` line.
4. **The server or the app:** Save the debug log as described below, and attach it to an issue with the time it happened.

## How do I save the debug log?

The app writes a log of its activity to `omp-app.log` in its state folder, `~/.local/state/omp-app` (or under `$XDG_STATE_HOME` when that is an absolute path). The previous part is in `omp-app.log.1`. Together, the files never exceed 15 MiB. The log records:

- the versions and folders, omp's start and checks, and every omp process
- every browser connection, also one that was refused, and the code each one closed with
- failed calls, crashes, and the pages' own errors, at most 30 per minute
- the pages' measurements, such as how a lost connection was restored
- every 30 seconds, the server's memory and its longest pause

The log never contains your prompts, file contents, the access token in the launch link, or API keys. The app removes everything that looks like a key or token from each line before it saves the line. File paths and error messages can still appear, so review a report before posting it.

In the app, **Save debug log** downloads the report described below. You can find it in the palette (Ctrl+K, then type "debug") and in Settings → App → Debug log. On a phone, use Settings → App → Debug log. The desktop window saves the report in your Downloads folder.

From a terminal, two commands read the log:

```bash
omp-app logs                  # where the log is, and its last 100 lines (--lines 500 for more)
omp-app debug-report          # writes omp-app-debug-<time>.log in this folder
```

`omp-app debug-report` writes one file that only your account can read. The file contains the app's version, the system, the omp version and its location, and the last 2,000 log lines. It also contains the omp processes of the running server. Attach the file to an issue. Issues are open to collaborators only. See the [README](../README.md#project-status).

When the user service runs the app, `journalctl --user -u omp-app` shows the app's output, including the warning at the top of this page. The output does not include the link that signs a browser in. `omp-app --no-open` prints that link.
