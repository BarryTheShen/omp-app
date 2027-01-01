# omp app: your omp chats on your own server, on every device

omp app keeps your [omp](https://github.com/can1357/oh-my-pi) chats running on your own computer, the server, so they keep working when every window is closed, for as long as the server runs. Every device you pair reaches the same chats: the Linux, macOS and Windows windows, a browser, the iPhone app and its Apple Watch app, and panels in VS Code, Firefox, Zen, Chrome, Edge, and a SiYuan page you allow. Work and questions are asynchronous: a chat keeps its work in Workbench threads, its questions wait until you answer them, and notifications tell you when a chat needs you. omp is the coding agent inside; this app is its interface.

**Setting it up with an AI agent?** Point it at [AGENTS.md](AGENTS.md): installing for someone and working on the code, step by step.

![A chat in the desktop window: omp runs a project's tests, three fail, it changes one line and runs them again, and all four pass](docs/images/chat.png)

## What it does

### Chats run on your server

- **Chats keep running.** Each open chat runs in its own process on the server, so it keeps working when every window closes, for as long as the server runs. A restart stops the chats unless the server is set to keep them ([docs/architecture.md](docs/architecture.md#chats-that-outlive-the-server)).
- **One chat at a time.** The middle of the window shows one chat or page, Back and Forward go through what you looked at, and every other chat goes on working behind it. Runs of tool calls fold into one card, so a long turn stays readable.
- **A message box that speaks omp.** `/` lists omp's commands, `@` mentions a file or another chat, `!` runs a shell command and `$` runs Python. Attach pictures and files, and while omp works, steer it, queue a follow-up, pause it or stop it.
- **Voice input.** Speak a message, and your own transcription server writes it down.
- **Search.** The chat list finds chats by their names, and with an embedding service you set also by what was said in them, in whatever words.
- **Models and roles.** A model menu with Favorites, Recent and each provider's models, a thinking-level menu, and omp's roles, each with its own model.
- **Plan mode.** omp plans first and changes nothing until you approve the plan.
- **Usage limits.** See your accounts' usage and pace on the dashboard. Rules pause the chats you pick while a condition holds and continue them in turn afterwards, and a chat that a limit stopped continues by itself once the limit resets.
- **omp in the terminal on the same chats.** `omp-app tui` opens omp's own terminal app on the app's chats, so you can go on in either.

### Work and questions wait for you

- **Workbench threads.** Each chat keeps its work in threads, one per bug, feature, task or question, with its updates, steps, links and questions, kept on the server. A thread is open while there is work on it, and closed once it is done.
- **Agents.** A chat can be a persistent agent, which stays and keeps its own work in order, or you make one with a form: it gets jobs at set times, from GitHub issues or from you, and works each in a chat of its own, in the folders you allow it.
- **Wake-ups and watches.** A wake-up tells a chat something at a set time. A watch keeps a program going for hours or days, and its thread hears how it ended.
- **Questions.** omp's questions come in one card above the message box, sent with **Submit** or left with **Skip**. A question that a thread asks waits there while the chat keeps working. The answers you pick wait too, until you send them; they then reach the chat as one notice, also while it works.
- **Side questions.** The Questions panel holds your `/btw` side questions, which are answered beside the chat without joining it.
- **Notifications.** A device that turns them on gets one when a chat starts waiting for you or a reply ends ([docs/devices.md](docs/devices.md#how-do-i-get-notifications-on-a-device)).
- **A side panel** beside your chats: Usage, Subagents (open one for its live log), Progress (goal, to-do list, plan mode), Jobs, Workbench, Questions, Files, Ports, Browser and Agent access.

### The same chats on every device

- **Your other devices,** at an HTTPS address that you serve the app at (Tailscale Serve, a reverse proxy, a tunnel). The server listens on this computer only; each device pairs once with a code or by being allowed from a paired device ([docs/devices.md](docs/devices.md)).
- **Phone and iPad.** A layout for phones and touch screens, which you can add to the Home Screen of an iPhone or iPad. The native iPhone and iPad app keeps your chats on the device, and the Apple Watch app shows the questions waiting on you and answers them through the iPhone app ([docs/ios.md](docs/ios.md)).
- **Panels in other apps.** The chat in Firefox's and Zen's sidebar, Chrome's and Edge's side panel, VS Code's side bar, or a SiYuan page you allow, acting on the page or folder you have open ([docs/integrations.md](docs/integrations.md)).
- **Unsent text is kept on the server,** per chat, so what you typed is not lost when a page closes.

### Other computers and browsers

- **Agent access to your other computers.** Chats can run commands on another computer of yours while you allow it there: only the chats you allow, as a separate account, with every command shown and kept ([docs/agent-access.md](docs/agent-access.md)).
- **A browser for chats.** Choose the browser they use: omp's hidden one, a Chrome on the app's computer shown live in the panel, or your own browser through omp's relay.

### Looks, updates and tours

- **Looks and updates.** Themes and styles in Settings → App → Look. Settings → App → omp-app shows the newer releases: **Update server** installs one, checked against the release's signed `SHA256SUMS`, and restarts the server; **Update this app** does the same for the desktop window on Linux ([docs/install.md](docs/install.md#how-do-i-update-it)).
- **Guided tours and What's new.** Click-through tours of the basics, and a list of every update with the tours it brought.

<table>
  <tr>
    <td><img src="docs/images/questions.png" alt="The Workbench panel beside a chat: one answer is picked and waiting to be sent, while the thread's other question is still open"></td>
    <td width="27%"><img src="docs/images/phone.png" alt="The same chat in the phone layout"></td>
  </tr>
  <tr>
    <td>omp's questions wait in a Workbench thread, and the answers you pick wait there until you send them.</td>
    <td>The phone layout, at iPhone width.</td>
  </tr>
</table>

The screenshots show a made-up project and chat.

## Install

Each app has its own list of releases:

| App | Releases |
| --- | --- |
| The server with its web app, the window for Linux, macOS and Windows, and the extensions | [omp-app](https://github.com/BarryTheShen/omp-app/releases) |
| The iPhone and iPad app | [omp-app-iphone](https://github.com/BarryTheShen/omp-app-iphone/releases) |
| The new desktop app for Linux (Qt), still being tested | [omp-app-desktop](https://github.com/BarryTheShen/omp-app-desktop/releases) |

On Linux (amd64), the first list holds two Debian packages of the same version, with one `SHA256SUMS` file:

```bash
gh release download --repo BarryTheShen/omp-app --pattern '*.deb' --pattern SHA256SUMS   # both packages and their checksums
sha256sum -c --ignore-missing SHA256SUMS                                                   # each file must say OK
sudo apt install ./omp-app-desktop_*_amd64.deb   # the window: then open "omp app" from the applications menu
sudo apt install ./omp-app_*_amd64.deb           # the terminal command: then run omp-app
```

Both packages hold the omp release the app is built for, so omp needs no separate install. [docs/install.md](docs/install.md) covers requirements, the user service, updating and removing.

On macOS (Apple silicon) and Windows (x64), the same release has the window: `omp-app-desktop_*_aarch64.dmg` and `omp-app-desktop_*_x64-setup.exe` ([docs/install.md](docs/install.md#can-i-use-it-on-macos-or-windows)).

Each release also carries the extensions that show the app's chat in other apps ([docs/integrations.md](docs/integrations.md)): `omp-app-zen_*` for Firefox and Zen ([apps/zen](apps/zen/README.md)), `omp-app-chrome_*.zip` for Chrome and Edge, and `omp-app-vscode_*.vsix` for VS Code ([apps/vscode](apps/vscode/README.md)).

Each release also carries `omp-app_*.ipa`, the native iPhone app, unsigned: it is signed when you install it with a free Apple ID from Linux or Windows ([docs/ios.md](docs/ios.md)). `omp-app-watch_*.ipa` is the same app with the Apple Watch app in it.

## Documentation

| Page | What it covers |
|---|---|
| [docs/install.md](docs/install.md) | Requirements, installing (Linux, and the window on macOS and Windows), the user service, updating, uninstalling, and where the app keeps its files. |
| [docs/devices.md](docs/devices.md) | Opening the app from a phone or another computer, pairing, the iPhone and iPad Home Screen app, notifications, and shared ports. |
| [docs/ios.md](docs/ios.md) | The native iPhone app and its Apple Watch app: installing, pairing, updating, and renewing the signature. |
| [docs/agent-access.md](docs/agent-access.md) | Letting chats run commands on another computer of yours, safely. |
| [docs/using.md](docs/using.md) | Every part of the app, and its keys. |
| [docs/configuration.md](docs/configuration.md) | Commands and flags, environment variables, folders and files, and the omp settings the app uses. |
| [docs/troubleshooting.md](docs/troubleshooting.md) | What each message means and what to do, and the debug log. |
| [docs/README.md](docs/README.md) | The index of all the documentation. |
| [docs/architecture.md](docs/architecture.md) | How the app is put together. |
| [docs/development.md](docs/development.md) | Running and changing the code. |
| [docs/testing.md](docs/testing.md) | The tests and how to run them. |
| [docs/releasing.md](docs/releasing.md) | How releases are built and published. |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Who can contribute, and the checks a change must pass. |
| [AGENTS.md](AGENTS.md) | For AI coding agents: setting the app up for someone, and working on the code. |
| [SECURITY.md](SECURITY.md) | What the app guards, and how to report a vulnerability. |
| [packages/server](packages/server/README.md), [packages/client](packages/client/README.md), [packages/contracts](packages/contracts/README.md), [packages/embed](packages/embed/README.md), [apps/ui](apps/ui/README.md), [apps/desktop](apps/desktop/README.md), [apps/native](apps/native/README.md), [apps/device](apps/device/README.md), [apps/zen](apps/zen/README.md), [apps/vscode](apps/vscode/README.md), [apps/web](apps/web/README.md) | One short page for each part of the code. |

## Project status

The app runs the omp release it pins (the version of `@oh-my-pi/pi-coding-agent` in [`packages/server/package.json`](packages/server/package.json)), and no other. Features are switched on by the capabilities omp reports when a session starts, not by version numbers.

It is a personal project, used and tested on Ubuntu (GNOME) and, as a Home Screen app over [Tailscale](https://tailscale.com), on iPhone and iPad; the macOS and Windows windows are built and started on every release but not used day to day. Issues and pull requests are open to collaborators only. Report a security problem through [SECURITY.md](SECURITY.md), not in an issue.

## License

[MIT](LICENSE). The logo is omp's, copied under its [MIT license](NOTICE). Security reports: see [SECURITY.md](SECURITY.md).
