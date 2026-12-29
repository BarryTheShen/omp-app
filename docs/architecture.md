# Architecture

How omp app is put together: the processes, the wire between the page and the server, the protocol between the server and each chat, where data is kept, and the checks that keep the app reachable by its owner alone. To install or use the app, start from the [README](../README.md). To build or test it, see [development.md](development.md) and [testing.md](testing.md).

## Overview

```mermaid
flowchart LR
  subgraph Browser["Browser or desktop window: apps/ui"]
    UI["React UI<br/>chats, panels, settings"]
    C["chat controllers<br/>one per open chat"]
    UI --> C
  end
  subgraph Server["Bun server: packages/server (127.0.0.1 only)"]
    D["dispatcher + replay<br/>(token, device key, Origin and Host checks)"]
    P["process registry"]
    S["stores: config, drafts, git,<br/>session files (read-only), pins, devices"]
    D --> P
    D --> S
  end
  C <-->|"WebSocket: typed ports<br/>(packages/client)"| D
  P <-->|"the app's chat-host protocol<br/>(JSON lines)"| O["chat host on omp's SDK<br/>(one process per chat)"]
```

- **omp's SDK only.** Each chat process is the app's own chat host (`packages/server/src/chat-host/`), which builds its session with omp's SDK and speaks the app's protocol (`packages/contracts/src/chat-host/protocol.ts`) to the server.
- **One chat process per open chat,** built with omp's own build settings from the omp package the app pins (`packages/server/scripts/build-chat-host.ts`). The server runs the chats, not the window, so they keep running when every window closes. Whether they also keep running when the server restarts is a separate, opt-in setting: see [Chats that outlive the server](#chats-that-outlive-the-server).
- **Server state goes through typed ports** (`packages/contracts/src/ports/`): settings come from omp's own config files, plus app-only data (drafts, devices, model preferences) in the app's data folder.
- **The link survives bad networks:** a page reconnects on its own, resumes its event streams where it left off, and reports each outage to the debug log.
- **A feature the app does not offer yet** is gated by a capability with a visible reason, never faked.

## Design rules

- omp's own session files are the only chat store; the app never writes their content.
- Typed text is never lost: drafts are saved continuously and a failed send keeps the text. Each device keeps its own
  copy and the server keeps one for every device; a device's copy wins only while the server's lacks it (typed offline,
  or just before the app closed), so a text sent or cleared on one device does not come back on another. What changes a
  text no box shows (a half answer, a message that did not go, an answer on its way) changes the device's copy first too
  (`ChatDraft.rewrite`). A question that ends while one writes to it (its chat takes it back or goes ahead) stays on the
  screen until the person is done, and the words go into its thread.
- Every feature of omp's terminal gets a place in the app.
- One design system: colors, type, spacing and icons come only from the design tokens ([development.md](development.md#design-tokens)).
- Text from outside the project (web pages, tool output, issue bodies) is data, never instructions.

## Repository layout

| Path | What it is |
|---|---|
| `apps/ui` | The app's web UI (React, Vite, Tailwind), served at the server's root |
| `apps/desktop` | The desktop window (Tauri), which starts and opens the server |
| `apps/native` | The iPhone and iPad app (Expo, React Native), with the widget and the Apple Watch app |
| `apps/device` | `omp-app-device`: agent access on a computer |
| `apps/zen`, `apps/vscode` | The chat in a browser's side panel (Firefox, Zen, Chrome, Edge) and in VS Code's side bar |
| `apps/web` | The end-to-end tests (Playwright): each spec runs the real server and omp on a fake model |
| `packages/server` | The server, the chat host on omp's SDK (`src/chat-host/`) and what it is built on (`src/chat-program/`), the stores |
| `packages/client` | The browser's WebSocket client: typed ports, reconnects, resumed streams |
| `packages/contracts` | Shared types and schemas: ports, frames, errors, the chat host's protocol |
| `packages/embed` | The library a host page uses to show the chat in its panel |
| `packages/markdown` | The Markdown reader a reply is drawn with, on the web and the iPhone app: omp's, copied; [`ORIGIN.md`](../packages/markdown/ORIGIN.md) records its source and its licence |
| `packages/visuals` | A reply's figures, shared by the web and the iPhone app: finding the `mermaid`, `svg`, `ui` and `widget` fences, the charts under tables, and the language of the cards |
| `packaging` | The Debian packages and their smoke tests |
| `.github/workflows` | The six workflows: releases, the browser tests, the desktop checks, macOS and Windows, the iPhone app, and signing the Firefox extension ([testing.md](testing.md#what-ci-runs)) |
| `docs` | These documents |

Each workspace has its own README: [`packages/server`](../packages/server/README.md), [`packages/client`](../packages/client/README.md), [`packages/contracts`](../packages/contracts/README.md), [`apps/ui`](../apps/ui/README.md), [`apps/web`](../apps/web/README.md), [`apps/desktop`](../apps/desktop/README.md), [`apps/native`](../apps/native/README.md), [`apps/device`](../apps/device/README.md), [`apps/zen`](../apps/zen/README.md), [`apps/vscode`](../apps/vscode/README.md), [`packages/embed`](../packages/embed/README.md). `packages/visuals` has none: its files' comments say what each does.

## The processes

### The server

The server is a Bun process that listens on 127.0.0.1 only (`hostname: "127.0.0.1"` in `packages/server/src/server.ts`), on port 4317 unless `OMP_APP_PORT` or the launcher says otherwise. It serves:

- the built UI (`apps/ui/dist` in a checkout, `/usr/share/omp-app/ui` for the installed command, `/usr/lib/omp-app-desktop/ui` for the window), with headers that forbid framing (`frame-ancestors 'none'`), sniffing and referrers; the one exception is `/lite`, which the browser extensions' and VS Code's panels and the pages named in `OMP_APP_FRAME_ANCESTORS` may frame;
- the WebSocket at `/ws`, the only way the page calls the server;
- the `/pair/*` routes that pair a device (`packages/server/src/devices/http.ts`), and `/launch-ticket`, which gives a page opened by `omp-app` its token;
- files for a signed-in device: downloads of the Files panel (`/download/`), and the iPhone app's updates (`/app-updates/`, `packages/server/src/app-updates/route.ts`);
- `/preview-frame`, the sandboxed page an HTML file is shown in, `/browser-relay`, the socket another computer's browser comes through, and `/ping`, which says nothing and is timed;
- for the command on this computer, with the launch token: `/threads/hook`, `/agents/wake` and `/watches/command` (`omp-app thread`, `agent wake` and `watch`);
- permanent redirects from the old UI's addresses (`/old`, `/v2`) to the root.

The server is built from three layers:

- `packages/server/src/server.ts` (`createAppServer`) is the HTTP and WebSocket shell: it checks who may connect and hands each connection to the dispatcher.
- `packages/server/scripts/dev.ts` (`createCompositionServer`) is the composition root. Before it listens it asks omp for its version, its capabilities and its setting defaults (`packages/server/src/capabilities/`, `packages/server/src/modules/A1/config/omp-defaults.ts`; the results are cached in the app data folder by `packages/server/src/probe-cache.ts`), then it builds the process registry, every store and every port registration. Run directly, it starts a server and prints its link.
- `packages/server/scripts/omp-app.ts` is the `omp-app` command. It adds what a long-lived install needs on top of the composition: one instance per user (an `instance.json` record in the state folder), a launch token kept across restarts, a free port when 4317 is taken, the debug log, and the subcommands ([Configuration](configuration.md#subcommands) lists them; `packages/server/src/launcher/`). `packaging/build-deb.sh` compiles it into the terminal-command package, and `packaging/build-desktop-deb.sh` compiles the same file into the desktop package's server.

### One chat host per chat

Each open chat is its own process, the chat host:

- **Entry.** `packages/server/src/chat-host/main.ts` runs one chat when its first argument is `__omp_app_chat` (`packages/contracts/src/chat-host/args.ts`); `__omp_app_wall` runs the keeper of an agent's job ([below](#threads-agents-wake-ups-and-watches)), and every other argument list goes to omp's own command line. So the same program answers `--version`, `models`, `usage`, `config` and `--smoke-test` the way omp's own binary does, and the server runs omp's commands on it.
- **Session.** `chat.ts` takes the link to the server first, then `session-factory.ts` builds the chat's session with omp's SDK (`createAgentSession`), following the steps omp takes for a chat it launches itself, and `loop.ts` says what omp does for each of the server's requests until the server closes the link.
- **What it is built on.** `packages/server/src/chat-program/` knows nothing of omp. Its `link.ts` takes the line to the server (stdin and stdout, or a socket) and gives the chat back when the server stays away; `frame.ts` reads the server's requests, keeps their order, answers each once and numbers the chat's events; `events.ts` gives each message its id and knows what is live, for a server that attaches later; `requests.ts` holds what the chat asks the server. The app's own tools (Workbench's threads, the shared to-do list, an agent's notes, messages to all, whether a chat is a persistent agent) are plain descriptions there (`app-tool.ts`, listed in `app-tools.ts`): each harness makes tools of its own kind of them, omp's program in `chat-host/tool-definition.ts`, and says in `traits.ts` what of them holds for its chats alone. `access-note.ts` makes what the app tells every chat as it starts (how messages here are made, whose word counts and what needs the user's yes, the linked computers; an agent's chat: its instructions) from the environment the server gives each chat's program, whatever its harness. For harnesses other than omp there is more (omp does these things itself): `turns.ts` takes what is said to the chat in turn (runs, messages that wait, stop, pause, another try, the end of each prompt), `chat-file.ts` writes the chat's file in the form the app reads, `sent-files.ts` names the files sent with a message, or in a thread, by their paths, since only omp's tools open a `local://` address, `instructions.ts` reads what the person wrote for their chats where omp does (`AGENTS.md`, `RULES.md` and the skills of the folder's `.omp/` and of omp's agent folder, with the settings of both, `persons-settings.ts`), `memory.ts` gives the agent the memory omp's chats have (a Hindsight server, by omp's settings: the tools `recall` and `retain`, what fits a chat's first message, and the last turns stored as they come), and `program.ts` makes a process of it, so that such a harness only has to answer. No build of the app has one yet; the tests' own is the echo (`packages/server/test/harness-echo/`), which answers with the words it was sent.
- **Features.** One file per feature sits beside them: `btw.ts` (side questions), `goal.ts`, `plan.ts`, `form.ts` (the questions of omp's `ask`), `jobs.ts`, `subagents.ts`, `live.ts` (live voice), `host-tools.ts`, `model-hub.ts`, `history.ts`, `sign-in.ts` and others.
- **Where it runs from.** The installed packages ship it as one compiled program, built by `packages/server/scripts/build-chat-host.ts` with the same build settings as omp's own binary, and on the Bun release that omp's release is built with (`packages/server/scripts/chat-host-bun.ts`; the script refuses another Bun). `OMP_APP_CHAT_HOST_BIN` names a built one. Without it, a source checkout runs `src/chat-host/main.ts` on the Bun that runs the server, which is for development only. The app never runs an omp installed on the computer.
- **What starts it.** A chat's harness says that: the program whose agent runs the chat, which for every chat today is omp. What a harness is to the server is the interface in `packages/server/src/harness/harness.ts` (what starts one of its chats, whether it can run here, whether a chat is open outside the app, when a provider was signed in to and when what a new chat starts from last changed), and `harness/omp.ts` is omp behind it: its flags, its settings files, its lease.
- **The server's side.** `packages/server/src/process/omp-process.ts` starts the host and links its stdin and stdout to a `ChatHostClient` (`packages/server/src/chat-program/client.ts`). `packages/server/src/process/registry.ts` (`OmpProcessRegistry`) keeps one process per chat while a page watches it or it is busy. A chat nobody watches is stopped after a day, once it has settled, and at most 12 unwatched chats stay up (past that, chats that never got a message go first, then the one unwatched longest). A chat that never got a message (no session file yet; no unsent draft, queued message, usage mark or budget for it; and not a new chat kept ready) is stopped 30 seconds after it was left, so a person passing through tabs or pages that each start a chat leaves nothing running. Coming back to a stopped chat starts omp again and replays its history; a stopped chat that never got a message is gone, and the lite view, loaded with its id in the address (`?chat=`), opens a new chat in its place when the server says the chat is not there at all (`notFoundReason: "chat_gone"`). The installed app also keeps a new chat ready in the folders where new chats were opened last (`newChatsReady`), so the next "New chat" opens at once.
- **Chats held elsewhere.** omp lets one process hold a chat at a time. `packages/server/src/process/session-lease.ts` and `packages/server/src/process/external-omp.ts` find a chat that another omp (such as the one `omp-app tui` opens) holds, and the app does not open it.

### Chats that outlive the server

By default a chat's host is a child of the server and ends with it. With `OMP_APP_DETACHED_HOSTS=1` in the server's environment, each host is started so that it survives the server (`packages/server/src/process/detached-process.ts`):

- It starts in its own systemd user scope when the user's service manager answers (`systemd-run`), otherwise in a session of its own.
- The link is a Unix socket in a folder only the user can enter, `omp-app-hosts-<id>` under `XDG_RUNTIME_DIR` (the system's temporary folder without it), where `<id>` comes from the app data folder, so each server finds only its own hosts (`packages/server/src/process/hosts-folder.ts`). The chats of a harness other than omp have a folder of their own beside it, `omp-app-hosts-<id>-<harness>`, where a server that does not know that harness never looks. The host is told its socket with `--app-host-socket=<path>`, placed right after `__omp_app_chat`. One server at a time is connected; the host's output goes to `<socket>.log`.
- A server that starts finds the hosts an earlier one left and takes them over (`adoptRunningHosts`) before it serves any browser. A host that the new server could serve poorly is restarted once its chat is idle: see [Restarting older hosts](#restarting-older-hosts).
- A host whose server has been gone for two minutes hands its chat back when the chat is settled (`packages/server/src/chat-program/handback.ts`), because omp lets one process hold a chat at a time and omp's terminal must be able to open it. `omp-app tui` also asks the hosts to hand their chats back before it opens omp.
- `OMP_APP_HOST_SOCKET`, `OMP_APP_DETACHED_HOSTS` and `OMP_APP_NEW_CHATS_READY` are the server's own switches: they are removed from the environment each chat gets (`SERVER_ONLY_VARIABLES` in `packages/server/src/process/omp-process.ts`).

### The app's own browser and the relay to your own

Chats can drive two browsers, and the Browser panel (`apps/ui/src/panels/browser/`) shows and controls both through the `A0.browser` port (`packages/contracts/src/ports/A0/browser.ts`, `packages/server/src/ports/A0/browser/browser.ts`).

- **The app's browser** (`packages/server/src/browser/server-browser.ts`) is a headless Chrome or Chromium on the server's computer: `OMP_APP_CHROME`, else the first of `google-chrome`, `google-chrome-stable`, `chromium` and `chromium-browser` on the path; with no Chrome the app has none. It keeps its own profile in `server-browser/profile` in the app data folder, so sign-ins stay across restarts, and it names itself plain Chrome to websites. Its DevTools endpoint listens on 127.0.0.1, port 9333 (`OMP_APP_BROWSER_PORT`). What a page saves goes into the folder `omp-app browser` in the person's Downloads folder, never among their own files, as a page there needs nobody's leave to save. `packages/server/src/browser/cdp.ts` is the DevTools Protocol connection. The server streams the shown page to the panel as frames (published live, with no copy kept) and sends the viewer's mouse and key input back. omp's browser tool attaches to the same Chrome through omp's `browser.cdpUrl` setting, so the person and the agent share its tabs.
- **Your own browser** goes through omp's relay (`packages/server/src/browser/edge-relay.ts`). Since omp 19.1, a browser with omp's extension has a relay of its own on its own computer: omp's native host (the omp installed there, `omp browser-relay install`) serves it on a port of its own while the browser runs, and publishes it in `~/.omp/browser-relay/endpoints`, where omp's chats on that computer find it. A browser on another computer comes through a carrier there (`packages/server/src/launcher/relay-carrier.ts`, the `omp-app relay` command, which the desktop window runs as `apps/desktop/src-tauri/src/relay.rs`), as a paired device over the server's `/browser-relay` WebSocket, in one of two ways. With omp 19.1 or later there, the carrier links the native host's relay (`launcher/native-link.ts`): on a control link (`?link=relay`) the server's proxy for it (`browser/remote-relay.ts`, on 127.0.0.1 of the server's computer, published for the chats while the link lasts) asks for each of the chats' requests; an HTTP request is fetched there and answered on the link, with the proxy's address as the `Host`, so the relay's socket addresses name the proxy, and a socket gets a channel of its own (`?channel=<id>`, from the same device) joined to one on the relay. That browser is signed in to the app as the person, so `browser/own-pages.ts` stands in each of those sockets and keeps the app's own pages from the chats: it reads the messages that name tabs, pages and frames, refuses to open the app's address (`OMP_APP_REMOTE_ORIGIN`), and takes a tab that shows the app, at its address or in a panel, away from the chat as the relay does with one that was closed. With omp 19.0 or older there, the extension connects to the carrier at 127.0.0.1:9224 itself, and the server joins that connection to omp's relay server, which it runs on 127.0.0.1, port 9224, while you have chosen "Your own browser" in the panel, published for the chats only while such a carrier is joined. One computer's browser at a time; the chats of a computer with its own browser keep using that browser's relay. The proxy and the relay listen on 127.0.0.1 only; like omp's own relay they take any program of the server's user and refuse a web page (one that sends an `Origin`), the only guard omp 19.1 keeps (omp removed the relay's token). omp's browser tool (omp's `browser.relay` setting) drives your tabs through the relay. The choice is kept in `browser-edge.json` in the app data folder.

## The wire between the page and the server

### Frames

The page and the server speak protocol `omp-app/1` over one WebSocket at `/ws` (`packages/contracts/src/core/envelope.ts`). Every frame is one JSON object checked against a zod schema on both sides; a frame that fails closes the connection.

| Direction | Frame | Meaning |
|---|---|---|
| client to server | `hello` | The protocols the client speaks. Must come first. |
| client to server | `call` | Calls a port method with arguments. |
| client to server | `cancel` | Cancels a running call. |
| client to server | `subscribe`, `unsubscribe` | Starts or ends an event stream, optionally resuming with `afterSeq`. |
| server to client | `welcome` | Answers `hello` with the server's `instanceId` and version, omp's version and the capability map. |
| server to client | `result` | The one answer to each `call`, `subscribe` and `unsubscribe`: a value or an `AppError`. |
| server to client | `event` | One event on a stream, with its `seq`. |

Errors use one shape, `AppError` (`packages/contracts/src/core/errors.ts`): a code such as `unavailable`, `invalid_args`, `conflict`, `cancelled` or `not_found`, a message, and whether retrying may help.

The server compresses the WebSocket for a client that asks (`permessage-deflate`); the iPhone app, whose WebSocket has no compression, deflates its frames itself. A page load's frames shrink about 14 times. A chat's history goes out light: each step as its closed line shows it, long outputs and long thinking cut, and the rest is read when it is opened (`host.window-thinking-cut` and its neighbours in the capability map).

A picture goes up ahead of its message, in parts of 32 KB, two of them on the line at first and more where answers come quickly, from the moment it is in a message box (`A0.pictures`, `packages/client/src/pictures.ts`). The message then names it, and the dispatcher puts the picture back in its place before anything reads the message (`packages/server/src/pictures/ahead.ts`, in memory only). Whatever goes wrong on the way, the message goes with its pictures inside.

### Ports and the dispatcher

A port is a named set of methods and events declared with `definePort` (`packages/contracts/src/core/envelope.ts`): each method has an argument schema, a result schema and optionally the capability it needs. A port's name is `<group>.<name>`:

- **`A0.*`** (`packages/contracts/src/ports/A0/`) are the server's live state: `A0.chatSession` (open a chat, send any chat host method by name, and receive its events), `A0.runningChats`, `A0.devices`, `A0.shares`, `A0.browser`, `A0.app` (server info, capabilities, health, the debug report), `A0.tasks` (messages that wait for their chat), those of [threads, agents, wake-ups and watches](#threads-agents-wake-ups-and-watches), and the dashboard's `A0.todos` (the to-do list and its copy in SiYuan), `A0.questions` (omp's questions that stop a chat until they are answered, in every chat) and `A0.stats` (omp's statistics in brief, read from omp's own stats page on the loopback address). Their handlers are in `packages/server/src/ports/A0/`. A chat's agent reaches the to-do list through its own tool, `shared_todos`: the chat host asks the server with the host request `app.todos`, which the server answers itself (`todos/agent.ts`) and never shows a page; subagents only read.
- **`A1.*`** (`packages/contracts/src/ports/A1/`) are stores and gateways over files and omp's commands: session files, config, drafts, checkpoints, rules, attachments, workspace files, usage limits and more. Their handlers are in `packages/server/src/modules/A1/ports/`, over the stores in `packages/server/src/modules/A1/`.

`packages/server/src/registry/ports.ts` builds the registry and refuses a registration that lacks a handler for one of its methods or has one the port does not declare. `packages/server/src/dispatcher.ts` is the rest: one session per connection. For each `call` it finds the port and method, checks the arguments against the schema, runs the handler with an `AbortSignal` that a `cancel` frame or a closed connection aborts, checks the result against its schema, and sends exactly one `result`. A handler that throws an `AppFailure` gives its typed error; any other throw reaches the page as `internal` and is written to the debug log without its arguments. The page's side is `createAppClient(...).port(P)` (`packages/client/src/client.ts`): a typed proxy with one async function per method.

### The status streams

What the panels show of a chat (its jobs, its subagents, its numbers) and of the app (the chats that run, the to-dos, the usage limits) is kept by the server and sent over one stream for each scope, `app` or `chat:<thread id>`, a section at a time and only when it changed (`A0.status`: `packages/contracts/src/ports/A0/status.ts`, `packages/server/src/ports/A0/status.ts`, capability `host.status`). A device reads a scope and follows its stream in one round trip, shows its last copy meanwhile, and after a reconnect goes on from its last event. A new panel takes its data from here, not from a read of its own every second.

### Replay and resumed streams

Events go through `EventReplayHub` (`packages/server/src/replay.ts`). Each stream key (`<port>/<event>` or `<port>/<event>/<scope>`) numbers its events from 1 and keeps the last 256. A client that reconnects subscribes again with the last `seq` it saw and receives what it missed before the subscription is acknowledged. When the server no longer holds those events, or the server restarted (the `welcome` carries a new `instanceId` and the numbering starts over), the subscription fails with `conflict` and the client reports a resync, so the page reads the state again instead of resuming. Live pictures, such as the app's browser's frames, are published with `publishLive`, which keeps no copy.

### The client's reconnects and link checks

`packages/client/src/client.ts` reconnects by itself: the first try after 100 ms, then doubling up to 5 seconds. A try that is not welcomed within 8 seconds is dropped and the next goes at once (the limit doubles after each such drop, up to 32 seconds). `nudge()` and `reconnectNow()` start a waiting try early, `checkLink(withinMs)` tests that an open link still answers, and `onOutage` reports each outage once its streams are resumed.

Silence tells a client that its link is dead: a link the server sent nothing on for 5 seconds gets a small beat (`packages/server/src/link-beat.ts`, `host.link-beat`), and a large message is announced before it goes, so a slow link that is bringing one is not taken for dead. A try not welcomed after 1.5 seconds, or a link silent for about 7, gets a spare connection beside it: the first one welcomed is the link, or the spare takes over at once when the old one stays silent. What must happen once (a message, a Workbench post) carries an id, so the server takes it once however often it is sent (`host.send-once`, `host.threads-send-once`).

The iPhone app goes on behind other apps for a while after it is left, and says so with `rest(true)` (`A0.app.restLink`, `host.link-rest`): the server then counts nobody as looking at the chats open there, so they are pushed about, and sends that link a beat every 45 seconds instead of 5. The client judges the link's silence by that, and waits up to a minute between two tries for a lost one.

`apps/ui/src/linkCheck.ts` drives those calls from the page. While the page is shown, it asks the server for its health every 30 seconds and allows 15 seconds for the answer. It also checks when the page is shown again, the window is focused again or the device comes back online. A page that was away for the server's silence limit (120 seconds, `LINK_SILENCE_LIMIT_SECONDS`, the idle timeout the server's WebSocket uses with its pings) reconnects at once, because that link is surely closed. One that was away for 5 seconds or more checks the link first, with 4 seconds to answer, so a message sent at once does not go into a dead link. `apps/ui/src/ConnectionBanner.tsx` shows the state, and each outage is written to the debug log as a `link` trace.

## The chat host protocol

`packages/contracts/src/chat-host/protocol.ts` defines the protocol between the server and one chat host, version 1 (`CHAT_HOST_PROTOCOL_VERSION`). It runs as JSON lines, one object per line, on the host's stdin and stdout (or on its Unix socket, for a host that outlives the server). Each line has a `kind`:

- **From the host:** `hello` (the first line, once the chat is ready), `response`, `event`, and `request` (the host's own requests to the server: omp's dialogs `ui.select`, `ui.confirm`, `ui.input`, `ui.editor`, `ui.ask`, `ui.form` and `ui.approve`, the calls of the app's tools and URI schemes, `tool.call`, `uri.read` and `uri.write`, and what the chat's agent asks the app itself, `app.todos`, `app.threads`, `app.persistent` and `app.broadcast`, all in `packages/contracts/src/chat-host/host-requests.ts`).
- **From the server:** `request` and `response` (the answer to a host request).

**Methods.** The server sends a request with a method name and params; the host answers with exactly one `response` carrying the same `id`, either a result or an error code (`unknown_method`, `invalid_params`, `failed`, `session_busy`, `agent_busy`, `unknown_since`, `stale_cursor`, and the plan and goal codes). The methods are listed in `packages/contracts/src/chat-host/method-names.ts` and typed with their params and results in `ChatHostMethodMap` in `protocol.ts`. They cover prompting and aborting, the queue, `pause` and `resume`, models and roles, thinking levels, compaction, session history and branching, sign-in, host tools, subagents, jobs, goals, plan mode, live voice, side questions and shell commands. The page reaches them through `A0.chatSession.request`, which takes the chat, the method name and the params and checks both against the protocol. The host answers requests one at a time in the order it read them, except a prompt (which runs in the background, so a later `abort` is answered while it is still being admitted) and the methods in `BACKGROUND_METHODS` in `packages/server/src/chat-host/loop.ts` (shell commands, sign-in, job reads and cancels, and a few more), which are answered as soon as they finish.

**Events.** Each event line has a `seq` that counts from 1 in the order the host wrote it, and an `event` with a string `type`. `ChatEvent` is omp's own session events, passed on in omp's shapes, plus the app's: `prompt_result` (how a prompt ended, and whether the session settled), `session_settled`, `available_commands`, `command_output`, `session_info_update`, `config_update`, `pause_changed`, `plan_mode_changed`, `extension_error`, the dialog, subagent, live-voice and side-question events. Message events carry a `messageId` (`msg-1`, `msg-2`, …), and `set_event_options` chooses whether message updates arrive whole or as increments.

**Capabilities.** The first line, `hello`, lists the methods this host answers, and a method it does not list gets `unknown_method`. At start the server runs a short-lived host in a temporary folder inside the app data folder (`packages/server/src/capabilities/index.ts`), reads its `hello` (which also says the omp release it was built from, or its harness and that one's release), and publishes `omp.cmd.<method>` as available for each listed method (`packages/contracts/src/core/capabilities.ts`). The rule is that a capability is `available` only when the running omp reports it or a probe with no side effects confirms it; a version number alone never turns a feature on. Capabilities that name features rather than methods (`omp.ui`, `omp.host-tools`, `omp.host-uris`, `omp.subagent-events`, `omp.live-voice`), and the app's own `host.*`, `client.*` and `upstream.*` keys, share the same map, which the server sends to every page in `welcome`.

**Whose chat it is.** `welcome` also lists the harnesses the server runs chats with: omp first, with its release, and of any other also the methods its chats answer, so an app knows what such a chat can do before its open has said so. A server that lists them says so with the capability `host.harnesses`. An app that knows it asks with `harnesses: true` in the chat list, in the read of a chat's row and in each open, and the answers then hold every harness's chats and name those that are not omp's; a new chat on another harness is opened with `harness`. An app from before asks for nothing and gets omp's chats alone, since it could not tell the others apart, and hears nothing of the others at work: those have an event of their own, `otherRunningChanged`. The web app and the iPhone app know it: what the program of a chat lacks they neither offer nor ask for (`apps/ui/src/chat/harness.ts` and `runsOn.ts`), from what a list or the last welcome said until the chat's open has answered.

**What a harness lacks.** The server sends another harness's program only the methods its hello names. What an app asks as it opens a chat (`get_subagents`, `get_plan_mode`, `goal` with `get`, and whether questions may come as cards: `set_ask_dialog`, `set_form_dialog`) is answered with "none", since the app would show a refusal as a warning; a panel's tools are taken by nobody; anything else is refused in words with the code `permission`, which no app takes for a server or an omp that is too old. Where a file sent along goes, the server says itself (`local_folder`), by the chat's file. omp's limits are not such a chat's: the server reads the usage of omp's accounts, and another harness may be signed in to the same provider with another account. So a usage rule holds the chat by its hours alone, a mark, a budget or a message "when the limit starts over" is refused for it, and what it spends is no part of a window. In an agent's folder only omp's chats start: the wall is given to omp's program.

**A chat the server cannot run.** After "Go back" a server can meet chats of a harness that only the newer version has. Each harness but omp keeps its chats under `chats/<harness>/sessions` in the app data folder, so `packages/server/src/harness/newer-chat.ts` finds such a chat by its id, and it is not said to be gone: an open is refused with "This chat needs a newer version", and what waits for it stays on the disk, untried until a server starts that has its harness: queued messages, notices of threads and jobs (outcome `newer` in `ports/A0/tasks.ts`), and the marks by which a chat goes on after a usage limit or an ended sign-in (`usage-resume.ts`, `sign-in-resume.ts`). A queued message for a new chat can name a harness, and waits the same way.

**Features.** `hello` also lists `features`, what a host can do beyond its methods; `CHAT_HOST_FEATURES` in `protocol.ts` holds the current list and says what each means (`work_threads`, for example: the agent has Workbench's `thread_*` tools). A host built before a feature existed does not list it.

### Restarting older hosts

A server that takes over a running host compares the host's `hello` with its own build (`restartsWhenSettled` in `packages/server/src/process/detached-process.ts`). The host is restarted on the server's build once its chat settles when it runs another release of its harness than this server's (for omp's chats: another omp), answers fewer of the methods this server's host answers, or lacks one of its features. A host that answers more is kept. A host on another protocol version is asked to hand its chat back (`hand_back`): it finishes the turn it is running, then ends.

## Threads, agents, wake-ups and watches

What goes on without the person looking is kept and started by the server, each in a folder of `packages/server/src` with a port of its own:

- **Workbench threads** (`threads/`, `A0.workThreads`). A thread is a file of entries, one line each, that is only added to. `store.ts` reads and writes them and is the one place that says what state a thread is in. A chat's agent works on threads with its `thread_*` tools, which reach the server as the host request `app.threads` (`agent.ts`); the person's answers and messages go back to the chat as notices, at its next step while it works (`packages/server/src/ports/A0/tasks.ts`).
- **Persistent agents** (`persistent/`, `A0.persistentChats`) are ordinary chats with a mark. Which chats one may bring into a thread, and so wake, stands in `persistent/wakes.ts`. **Messages to all** (`broadcasts/`, `A0.broadcasts`) start nothing: a chat reads one at its next step or turn.
- **Agents made with a form** (`agents/`, `A0.agents`) are no longer made; those there are go on working. Each job is a new chat with a thread of its own. `jobs.ts` holds the queue, `alarms.ts` and `issues.ts` what wakes an agent. The chat runs behind a wall (`agents/wall/`): `keeper.ts`, a program beside the server, starts it in `bwrap`, which shows it only its own folder and what its page allows, and stands at its two ways out, to the model and to the web addresses it may use. The sign-in to the model stays outside. The wall needs chats that run beside the server (`OMP_APP_DETACHED_HOSTS=1`) and a system that lets `bwrap` build one (`check.ts` tries it); elsewhere the jobs run without it, and the agent's page says why.
- **Wake-ups** (`wake-ups/`, `A0.wakeUps`) come into their chat as a notice, and a time that passed while the server was off comes once at its start.
- **Watches** (`watches/`, `A0.watches`) run as transient services of the user's systemd, so they go on while the server restarts; without systemd they are children of the server and end with it (`runs.ts`).

## Storage

- **omp's session files, read only.** Chats live in omp's session files under `sessions/` in omp's agent folder (`~/.omp/agent`, or `PI_CODING_AGENT_DIR`). The session file store (`packages/server/src/modules/A1/sessions/`) lists and reads them, and writes nothing into them; the only change it makes is to delete a chat's file, and its artifacts folder, when you delete the chat. It keeps its listing facts in the app data folder (below).
- **omp's own config, for settings.** The config store (`packages/server/src/modules/A1/config/config-store.ts`) reads and writes omp's settings files: `config.yml` in the agent folder (the global layer), `.omp/config.yml` in a project folder (the project layer), and the app's own layer, a `config.yml` in the app data folder. Writes are compare-and-swap on the file's content, files are watched so every page sees outside edits, and values that look like credentials are never sent to a page. `session-pins.json` in the agent folder is omp's own pin file, which the pin store reads and toggles; rules are read from `rules/` in the agent folder and in a project's `.omp` folder.
- **The app data folder.** Everything that is the app's alone is in one folder, private to the user (mode 0700): `<agent folder>/app`, which is `~/.omp/agent/app` by default, or the folder `OMP_APP_DATA_DIR` names. [Configuration](configuration.md#the-app-data-folder) lists everything in it; these are the ones whose code has more to say:

  | In the app data folder | What it keeps |
  |---|---|
  | `drafts/` | Unsent message text and failed sends, per chat and per folder (`modules/A1/drafts`) |
  | `attachments/` | Attached files that a draft still refers to; orphans older than a day are removed at start |
  | `checkpoints/` | A shadow git repository of each chat's working folder, for restoring files (`modules/A1/checkpoints`) |
  | `plans/` | Saved plan documents |
  | `workspace-files/` | The Files panel's pending uploads, its trash (kept a week), and Office files' pages as PDFs (`pages/`, named after what the file held; `modules/A1/workspace-files/pages.ts` makes them with LibreOffice behind the wall of `agents/wall/bwrap.ts`) |
  | `background-job-stops/` | One file per chat recording which background jobs were stopped from the app |
  | `devices.json` | The paired devices: name, kind, times, and a SHA-256 of each key, never the key (mode 0600) |
  | `launch-links.json` | Digests of earlier launch tokens, so an old link reads as expired rather than never printed |
  | `model-preferences.json` | Favorite and hidden models |
  | `app-look.json` | The look devices on Every device share (`app-look/store.ts`) |
  | `speech-to-text.json` | Voice input's servers (their keys never go to a page), language, words and kept days (`speech-to-text/settings.ts`) |
  | `voice/<id>/` | Voice input's recordings: each part as it came (`<n>.wav`), `recording.json` with each part's state, and once every part is in, `audio.wav` and `transcript.md` for agents to read. The queue (`speech-to-text/recordings.ts`) sends two parts at a time, tries each server three times before the next, takes up unfinished parts again at start, and sweeps recordings past the kept days once a day. Before a part is sent, the speech detector (`speech-to-text/vad.ts`: Silero VAD v5 computed in TypeScript from `silero-vad-16k.bin`, matching Silero's ONNX model to 10⁻⁶) must hear a quarter of a second of voice in it; text in a language the setting does not take, or an answer cut at its token cap, is left out. The page keeps each part in IndexedDB until the server has it (`apps/ui/src/voice/local.ts`) |
  | `threads/` | Workbench threads, `<id>.jsonl` each, and what is known of them beside the files: who shares them, their plans, questions' times and tags (`src/threads/`) |
  | `agents/`, `persistent-chats.json`, `broadcasts.json`, `wake-ups.json`, `watches.json` | The books of agents, messages to all, wake-ups and watches ([above](#threads-agents-wake-ups-and-watches)) |
  | `tasks.json` | The messages that wait for their chat (`src/ports/A0/tasks.ts`) |
  | `said/`, `seal/` | The signatures of the person's own words, and the locked key that makes them (`src/authority/`) |
  | `chat-index.dat`, `search-settings.json`, `search-key` | Search by meaning: the index, with a vector for each title and passage, its service and the service's key (`src/ports/A0/chat-search/`) |
  | `todos.json` | The dashboard's to-do list and its last 200 changes (`todos/store.ts`) |
  | `siyuan-copy.json` | The to-do list's copy in SiYuan: the address, the page, the copy's block and the API token (mode 0600; `todos/siyuan-mirror.ts`) |
  | `session-summaries.json`, `session-subagents.json` | Caches of what the chat list shows, rebuilt when missing |
  | `omp-probe-cache.json` | The results of the start-up checks of omp, valid while the omp program and its environment are unchanged |
  | `helpers.json` | Which subagents each chat had at work in the last day, and when each ended (`src/chat-helpers.ts`), for its row in the chat list |
  | `usage-readings.json`, `usage-resume.json`, `sign-in-resume.json`, `usage-pause.json` | The usage readings kept for each window's pace, the chats the app continues after a usage limit or a sign-in (one whose omp is gone is opened for it), and the saved state of the usage pause |
  | `waiting-messages/` | What a chat has left to do, a file a chat, while a reply is under way or messages wait in its queue, which omp has in memory only. When omp ended together with the server, the chat is opened as the server starts, told that its reply was cut off and given what waited behind it; a paused chat is paused again once it is opened, and gets what it had left when it is resumed, or when the usage rule that held it lets it go on. One cut off with the server a fourth time in a row is left alone until somebody opens it (`src/ports/A0/waiting-messages.ts`) |
  | `browser-edge.json`, `server-browser/` | Whether "your own browser" is chosen, and the app's browser's profile |
  | `omp-app-usage-reset-policy.yml` | A policy the server adds to every chat's config files so that omp does not redeem saved provider resets by itself |

  Paths without `src/` are below `packages/server/src/` or its `modules/A1/`. Files are written atomically (`modules/A1/fs/atomic-file.ts`) with mode 0600.
- **The state folder.** `$XDG_STATE_HOME/omp-app`, or `~/.local/state/omp-app`, holds the running server's `instance.json` (its pid and address), the `launch-token` file, and the debug log. The launch token and the log are readable by the user only.

## The UI

`apps/ui` is a React 19 app built by Vite and styled with Tailwind 4. Its source is `apps/ui/src`:

| Path | What it holds |
|---|---|
| `main.tsx`, `App.tsx` | The entry, and the root that connects, watches the link and lays out the list, the middle and the side panel |
| `chat/` | One chat: the composer, the transcript list, the model and thinking menus, and `controller.ts`, the per-chat controller that talks to `A0.chatSession` and keeps the chat's state |
| `place/` | What the middle of the window shows (`places.ts`), the way back and forward through the browser's history (`placeStore.ts`), and the chats kept open behind it |
| `panels/` | The side panels, each one file registered in `panels/registry.tsx`: Usage, Subagents, Progress, Jobs, Workbench, Questions, Files, Ports, Browser and Agent access |
| `sidebar/` | The chat list and the running chats |
| `settings/` | The settings sheet: omp's settings from `omp-settings.json`, sign-in, MCP servers, devices, quick prompts |
| `models/`, `agents/`, `goal/`, `plan/`, `todos/`, `questions/`, `btw/` | The model hub, a chat's subagents, goals, plan review, the checklist and the questions the agent asks |
| `pairing/`, `inbox/`, `palette/`, `keys/`, `shares/`, `dashboard/`, `folders/` | Pairing screens, the inbox, the command palette, the key table, shared pages, the dashboard and the folder choice |
| `visuals/` | The figures in replies, over `packages/visuals`: diagrams, charts, and the sandboxed frames that cards and small pages run in |
| `standing/`, `wakeUps/`, `watches/` | Agents and their pages, messages to all, wake-ups and watches |
| `look/`, `setup/`, `secrets/`, `push/`, `voice/` | The look kept for every device, the setup questions, saved secrets, notifications and voice input |
| `status/` | The page's side of [the status streams](#the-status-streams) |
| `tour/` | The guided tours and the "What's new" list |
| `theme/`, `styles/` | The themes and the design tokens |
| `desktop/` | The bridge to the desktop window's commands, which exists only inside the window |
| `lite/` | The lite view, one chat for another app's side panel, served at `/lite` |
| `perf/` | The page's scroll, viewport and follow traces |
| `components/ui/` | The shadcn-style building blocks |
| `vendor/collab-web/` | Code copied from omp's `collab-web`, which draws the transcript and tool cards; `ORIGIN.md` there records its source, its licence and every local change |

Biome does not check `vendor/`, and it has its own TypeScript project (`apps/ui/tsconfig.vendor.json`). See [`apps/ui/README.md`](../apps/ui/README.md).

## The desktop window

`apps/desktop` is a Tauri 2 app written in Rust (`apps/desktop/src-tauri/`), on the system's WebKitGTK through the `webkit2gtk` and `gtk` crates, with `tauri-plugin-single-instance`. It is a window around the server, not a second app:

- **What it bundles.** The package holds the window, in `/usr/lib/omp-app-desktop` (the resource folder): the server compiled from `packages/server/scripts/omp-app.ts` (`omp-app-desktop-server`), the built UI (`ui`), the chat host (`chat-host`), and omp's native addon, one file per CPU variant, which the server and the chat host load from their own folder (`packages/server/scripts/native-addon.ts`). Those inputs are created by `packaging/build-desktop-deb.sh` and ignored by git.
- **How it finds a server.** At launch it reads the server's `instance.json` record. If the record names a live process whose address answers, the window attaches to it and starts nothing. Otherwise it starts the server from its resource folder, detached, in a session of its own with no input or output, on port 4317 (or a free port when that is busy), with `OMP_APP_UI_ROOT` and `OMP_APP_CHAT_HOST_BIN` pointing into the package, and waits for the record to name a server that answers (`src/server.rs`, `src/address.rs`). The window never stops a server, so closing or killing it leaves chats running.
- **Another computer's server.** `--remote '<address>'` keeps an `https://` address in `~/.config/omp-app/desktop-server` (or under `XDG_CONFIG_HOME`) and opens that server, starting nothing here; `--local` forgets it (`src/remote.rs`). The window's own web data, including its device key cookie, lives under `omp-app/desktop-window` in `XDG_DATA_HOME` (`~/.local/share` by default; `src/webdata.rs`).
- **What it adds for the page.** A few commands (clipboard files and images, notifications, windows, switching servers; `src/clipboard.rs`, `src/commands.rs`), granted only to the pages of the server it opened, by exact origin. It also hands the app's pane keys, which use Super, to the page (`src/keys.rs`), shows static pages from `apps/desktop/ui` while the server starts or when it fails, and keeps several windows (`src/windows.rs`). It switches WebKitGTK's own memory check off (`WEBKIT_DISABLE_MEMORY_PRESSURE_MONITOR`, `src/main.rs`): with a page past about 1 GB that check held the window every 30 s.

See [`apps/desktop/README.md`](../apps/desktop/README.md) for building and checking it.

## Security checks

[`SECURITY.md`](../SECURITY.md) says what the app guards and what it assumes. These are the checks in code:

- **Where it listens.** 127.0.0.1 only. A WebSocket upgrade is refused with 403 unless its `Host` is `127.0.0.1:<port>` or `localhost:<port>` (or the remote host below) and closed with 4403 unless its `Origin` is one of the app's own pages (`authorizeWebSocketUpgrade` in `packages/server/src/server.ts`).
- **The launch token.** The secret after `#token=` in the link `omp-app` prints: 32 random bytes, compared in constant time. The server accepts it only from this computer's own pages. A request that asks for the remote address, or that carries `X-Forwarded-For` or `X-Forwarded-Host` as proxies such as Tailscale Serve and Caddy add, can never use it, whatever its `Origin` says. The browser is started with a ticket in its place (`#ticket=`), as every account of the computer can read a program's arguments: the ticket is good once and for a minute, and the page it opens gives it for the token (`packages/server/src/launch-tickets.ts`).
- **Pairing and device keys.** Every other device pairs once (`packages/server/src/devices/`). A device asks, and a paired device allows it after both show the same six digits; or it scans the code a paired device's screen shows (`shown-codes.ts`), which that screen alone, the only one to know the code's id, then allows; or it enters a one-time code (`omp-app pair`, or **Settings → App → Devices**) that works once, within 10 minutes and five wrong entries. A scanned code's secret (128 bits, for two minutes and one device) is never sent: the device and the server each prove that they hold it (`packages/contracts/src/ports/A0/scan-code.ts`), over bytes the device made, and only who holds those bytes collects the key. The device then holds a key of 32 random bytes in an `HttpOnly`, `SameSite=Strict` cookie (`Secure` over HTTPS), renewed when its page loads; the server keeps only a hash of it. A panel inside another app gets no such cookie: when its page pairs with `keep: "host"` (`/lite?embed=1`), the answer also carries the key, which the page hands its host by `postMessage` to the host's origin only; the page then offers the key in its WebSocket's protocols (`omp-app`, then `omp-app.device.<key>`, in the `Sec-WebSocket-Protocol` header, not in the address, which proxies' access logs record), and the server names `omp-app` back; a socket that offers protocols without `omp-app` is refused. After the same `Origin` check, the WebSocket takes the first key that names a paired device: the cookie, then the protocols, then `?device=<key>`, which a panel page loaded before 0.3.1610 still sends until it loads again. The log notes that a key came, never the key, and the log scrubber removes a key in its cookie and protocol forms. `omp-app pair` and `omp-app devices` call routes that take the launch token as a bearer, on the loopback address only.
- **Whose words are the person's.** A thread's file says who wrote an entry and a chat's file does not, and any program under the same account can write both. So the server signs what comes over a device's connection (`packages/server/src/authority/seal.ts`, Ed25519; `said.ts` keeps the signatures beside the threads and the chats' messages), and a chat can only name the place of the person's words, which `quotes.ts` looks up and checks each time they are shown. The signing key lies on the disk only locked, once for each device that counts, under a key made from that device's own, which the server sees at each sign-in and never keeps: it opens when such a device connects. The half that checks lies open, and each app remembers its fingerprint (`A0.devices.vouched`) and warns when it is another. The launch token is no device: what comes with it is no word of the person's while devices are paired. This does not hold against a program that replaces the server itself. What chats and agents ask about first (`your-yes.ts`) is signed the same way and changes on such a device alone, as agents do; `note.ts` tells it to every chat and agent as it starts, from a variable the server sets in its chats' environment.
- **The remote address.** `OMP_APP_REMOTE_ORIGIN` accepts any `https://` address, with a port when it has one and nothing after it (`packages/server/src/remote-origin.ts`), and the app refuses to start with anything else. The server still listens on 127.0.0.1. What serves the address passes requests on with the browser's `Host` (Tailscale Serve, Caddy) or a loopback one of its own (nginx unless told otherwise), and with the browser's `Origin` either way; the server allows that host and origin besides its own.
- **Frame ancestors.** No page of the app may be framed, except `/lite`: by the browser extensions' and VS Code's panels (`moz-extension:`, `chrome-extension:`, `vscode-webview:`, `vscode-file:`), which always may, and by the sources in `OMP_APP_FRAME_ANCESTORS`, read when the app starts: HTTPS addresses (a port allowed) or loopback addresses with a port, or one extension's address. A panel still pairs as any device does, so pairing is the lock. `frameAncestorOf` in `packages/server/src/frame-ancestors.ts` takes nothing else, and no setting in the app adds a source. The lite view takes protocol messages only from the window that frames it and from the origin of its first `hello` (`apps/ui/src/lite/embed.ts`).
- **What a chat shows.** Every page of the app is held to its own address for pictures, styles, fonts and frames (`PAGE_LOADS` in `packages/server/src/server.ts`), so a diagram, a drawing or a card cannot ask another address for anything as it draws; the phone's figure page says the same in a `<meta>` (`apps/native/src/FigureDom.tsx`). An HTML file is shown in `/preview-frame`, a page with a rule of its own: a sandbox without an origin, and the network. A card's program answers with a tree that `isUiTree` checks, and only a click of the reader's sends, copies or opens for it. A picture a tool or a file brings opens in a window of its own only when it is a PNG, JPEG, GIF or WebP (`opensInWindow`), as an SVG or a page would run as one of the app's. Words agents write in a Workbench thread are set in when another reads them, so that none passes for an entry of the person's (`packages/server/src/threads/words.ts`).
- **The share gate.** A shared port or page (`packages/server/src/ports/A0/shares/`) opens on its own address on the computer's private-network address, behind a gate (`gate.ts`). A paired device enters with a ticket from the app, valid once for one minute, which the gate swaps for a cookie good for that address only. Without that cookie a request gets a page that says to open the share from the app. The app's own cookies never reach a shared service, a request that another page makes is refused, a shared page serves files from its folder only (a path out of it, also through a link, is refused) and no hidden files, and `NEVER_SHARE_PROGRAMS` in `services.ts` lists programs that are listed but never shared.
- **The hosts folder.** The folder of host sockets must be a real folder owned by the user that no one else may enter, or it is refused (`hostsFolderIsPrivate`).
- **The desktop window.** Its commands go only to the pages of the server it opened, by exact origin; any other page opens in the browser.

## Logging and traces

- **The debug log.** `packages/server/src/logging/` writes `omp-app.log` in the state folder, one event per line, mode 0600. When it reaches half of 15 MB it moves to `omp-app.log.1`, so the two never pass 15 MB. `scrub.ts` removes key, token, bearer, basic-credential and URL-password shapes from every line as it is written, and the launch token is registered as an exact secret. The dispatcher logs each connection (opened, closed with its code, refused), each failed call and each call slower than 250 ms; `packages/server/src/process/log.ts` logs every chat process and the last lines of one that dies; `stats.ts` writes a `stats` line every 30 seconds with the server's memory, its worst event-loop delay since the last line, and each chat process's memory. To learn what holds the server, `kill -USR2` with its process id (`instance.json`): for half an hour each hold of 150 ms or more leaves a `held` line with the functions it was in (`holds.ts`). A server started by `bun packages/server/scripts/dev.ts` writes no log, because that entry creates no logger.
- **Reading it.** `omp-app logs` prints the tail; `omp-app debug-report` writes a report that is scrubbed again (`logging/report.ts`: what is running, the last 2,000 lines, the processes). The `A0.app` port has a `debugReport` method that returns the same text, which the page's **Save debug log** downloads (`apps/ui/src/debugLog.ts`, from the palette and Settings → App).
- **The page's errors.** `apps/ui/src/pageErrors.ts` sends the page's uncaught errors, unhandled promise rejections and `console.error` calls through `A0.app.reportClientError`, written to the log as `client.error` lines (at most 30 a minute). A report carries the page's address without its query or fragment, where a launch link's token is, and an object passed to `console.error` only as its kind; the same message again within a second counts once, and up to 20 reports made before the connection opens wait for it.
- **Slow moments.** Every app keeps a recording of what the person could notice (a wait, a rough scroll, text that moved by itself, something cut, squeezed or covered) and what the app did around it, and tells the server (`A0.app.reportEvents`). `packages/server/src/moments.ts` writes them to `moments/` in the state folder with whose each was (`verdict.ts`) and how long each app was used; the dashboard's Speed reads them (`A0.moments`). `packages/server/src/alerts.ts` writes an alert for what took too long or never showed and tells the main chat once an hour. A new screen, or a new wait in one, is timed from the moment the person could see it waiting to the moment it showed (`apps/ui/src/perf/waits.ts`).
- **The network log.** `packages/server/src/netlog.ts` writes to `netlog/` what each link did: a ping's round trip every 5 seconds, each call's sizes and times, bytes by kind of frame, and what each device timed itself.
- **The page's traces.** The page reports measurements, never content, through `A0.app.reportClientTrace`: numbers and tags only, written to the log as `trace` lines. `apps/ui/src/linkCheck.ts` reports each outage of the link, and `apps/ui/src/perf/` reports samples of scrolling, of how a phone's page fits around its keyboard (touch screens only), and of a transcript that left its end without the reader's input.
