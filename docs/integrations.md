# Integrations

omp app's chat can sit in another app's panel: a browser extension's side panel, an editor's webview, a notes app's side panel, a web page of your own. The panel shows the app's lite view (`/lite`) in a frame. The page that frames it is the **host**: it can tell the panel what the person is looking at, give the chat tools of its own, and set the panel's look.

The lite view is one chat and its message box. Its header names the chat; a click on the name lists the folder's recent chats, and **Search chats** there finds any of the folder's chats by its title. Beside it, a pencil starts a new chat, and the arrow opens the chat in the full app: in a browser tab, or, once **Open in the desktop app** was chosen in the menu beside it (⌄), in the desktop app's window, through an `omp-app:` link that the desktop app's package registers ([Configuration](configuration.md#what-does-the-omp-app-desktop-command-take)). The panel keeps that choice. The first time, the browser asks whether to open the omp app. A reply's link to a file of the chat's folder (an image too) opens the file over the view, with **Chat** to go back, and a tool's result image opens full size over it: a panel has no room beside the chat, and its frame usually may not open a window.

**Theme** (the sun or moon in the header) chooses the panel's look. **Match omp app** shows the theme of the app's look kept for every device (Settings → App → Look, on Every device), light, dark or the system's with the light and dark themes chosen there, and follows it: a change made in the full app on any device shows in every panel set this way at once. **Match <host>** (SiYuan, VS Code, Zen; "Match the system" where no app frames it) is the default: light or dark as the host asks, in its colours. **Light** and **Dark** use the app's own light or dark theme instead, without the host's colours (its font and text size stay), and the list under them picks which of the app's themes: the panel then keeps its own, whatever the app's look does. The choice is kept in the browser for every lite view, from its first paint, and never touches the full app's theme.

## How do I get the chat into my browser or VS Code?

The chat can sit beside what you look at: in the side bar of Firefox or Zen, in the side panel of Chrome or Edge, and in VS Code. Each needs two things: the extension, and omp app's address. The address is `http://127.0.0.1:4317` on the computer the app runs on, and [the HTTPS address you gave it](devices.md#how-do-i-tell-the-app-its-address) everywhere else. The files are on the [releases page](https://github.com/BarryTheShen/omp-app/releases/latest).

**Chrome and Edge:**

1. Download `omp-app-chrome_<version>.zip` and unpack it into a folder of its own. The browser reads the extension from that folder, so leave it there.
2. Open `chrome://extensions` (in Edge `edge://extensions`), turn on "Developer mode", press **Load unpacked** and choose the folder.
3. Press the extension's button in the toolbar (in Chrome first the puzzle piece, which lists the extensions). The panel opens at the side and asks for omp app's address.

To update it, unpack the new version into the same folder and press the round arrow on the extension's card.

**Firefox and Zen** (Firefox 140 or newer):

1. Download `omp-app-zen_<version>.xpi`. Its version can be older than the app's: it is signed anew only when the extension changed.
2. Open `about:addons`, press the gear, then "Install Add-on From File", and choose the file.
3. Press the extension's button in the toolbar, or in the list behind the puzzle piece there. The sidebar opens and asks for omp app's address.

**VS Code** (1.106 or newer):

1. Download `omp-app-vscode_<version>.vsix`, and type `code --install-extension omp-app-vscode_<version>.vsix` in that folder. Or, in VS Code: Extensions → ⋯ → "Install from VSIX".
2. In VS Code's settings, search for `ompApp.address` and enter omp app's address.
3. Press Ctrl+Alt+B for the side bar at the right, and open its **omp app** tab.

**Then pair it, once.** The panel asks to be let in: in omp app, press **Allow**. Or type a one-time code into it ([pairing](devices.md#how-do-i-pair-a-device)). What each of them can do is [below](#hosts-in-this-repository).

## Which pages may show the app in a panel?

The app runs commands on its computer, so it lets only some pages frame it, and never a page of the internet:

- **Browser extensions and VS Code, always.** Every Firefox and Zen extension (`moz-extension:`), every Chrome and Edge extension (`chrome-extension:`) and VS Code's panels (`vscode-webview:` with `vscode-file:`) may show the app in a panel. There is nothing to turn on. A panel still has to pair, as any device does (below), so an extension or editor that is not paired sees only the pairing page.
- **Another page, by its address.** Name it in `OMP_APP_FRAME_ANCESTORS` when the app starts ([Configuration](configuration.md#environment-variables)): an HTTPS address (`https://notes.example.com`, a port allowed) or a loopback address with its port (`http://127.0.0.1:<port>`, `http://localhost:<port>`). Anything else stops the app from starting, and the message says what the app takes. A change needs a restart of the server.

No other page of the app can be framed, whatever is named.

## How does a panel sign in?

A panel is a device, and pairs once, as any device does ([Other devices](devices.md#how-do-i-pair-a-device)): it asks and you allow it, or you type a one-time code into it.

After that, a panel on a page of the app's own site (the same host name, on another port) keeps its key in the app's cookie, as a browser tab does. A panel inside another app (an extension's, an editor's) cannot: a browser keeps no cookie of the app in another site's frame, so the panel would pair at every start. For these, the host keeps the key:

1. The host frames `/lite?embed=1`. The library does this when you give it a place for the key (`keys`, below).
2. When the panel pairs, the app hands the key to the panel's page, which passes it to the host (`credential`).
3. The host keeps it in its own storage (an extension's `storage.local`, an editor's secret storage), out of any web page's reach, and gives it back in its `hello` each time the panel loads. The panel signs in with it, sending it in its connection's handshake (the WebSocket's protocols), never in an address, where a proxy could log it.

The key is the device: whoever holds it is signed in as that panel. Removing the panel in **Settings → App → Devices** ends it at once. Because the panel's host holds the key, the prompt that asks you to allow a panel (and the request in Settings → App → Devices) says "In a panel inside" the app (an extension by the start of its id, VS Code by name, any other page by its address, or "another app that did not identify itself"), "It will hold this device's key", and whether that app paired before and as which device.

## What can a host do?

| The host can | The host cannot |
|---|---|
| Set the panel's look and the empty chat's words (theme, colours, font, greeting, suggestions, placeholder). | Read the chat, the transcript or anything else in the panel: the frame is another site's. |
| Say what the person is looking at (a title, an address, a selection, some text). It goes with each message sent from the panel, which shows it as a chip the person can remove. | Send a message, answer a question or approve anything: only the person, in the panel, does that. |
| Give the chat tools: omp offers them by name, with its own, and the host's answer goes back to omp. Only the chat in that panel gets them, and only that panel answers their calls; when the panel closes, a call that waits fails. | Reach other chats, other devices' pages or the app's server: it talks to its own panel only. |
| Say which project is open on its own computer (`files`), the one its tools reach. The panel's chats stay ordinary chats in the app's folder on the server, with omp's own tools for the server's files and shell beside the host's. | Choose the panel's folder on the server: its chats run where the app's other chats run. |

## The embed protocol

The host and the panel talk with `postMessage`. Every message is an object with `omp: "embed"`, the version `v: 1` and a `type`. The panel takes messages only from the window that frames it, and only from the origin of its first `hello`; it sends only to that origin, except `listening`, which carries nothing. The schemas are in `packages/contracts/src/core/embed.ts`.

| From | `type` | What it carries |
|---|---|---|
| panel | `listening` | Nothing: the panel's page loaded and listens. Sent at every load, so the host says `hello` again after each. |
| host | `hello` | `host` (its name: lowercase letters, digits and dashes), and optionally `settings`, `context`, `tools`, `credential` (the key it keeps) and `files` (below). |
| panel | `ready` | `chat` (the chat shown) and `tools` (the host's tools the chat took); again whenever the panel shows another chat. |
| host | `settings` | `theme`, `look`, `greeting`, `suggestions`, `placeholder`; each one left out stays as it was. |
| host | `context` | What is open now: `{ kind, title, uri, text?, selection? }`, or `null`. |
| host | `tools` | The host's tools from now on: `{ name, description, parameters }`, `parameters` a JSON Schema object; 64 at most. |
| panel | `tool_call` | `callId`, `name` and `arguments` of a call omp made. |
| host | `tool_result` | `callId` and `result`: `{ content: [{ type: "text", text } or { type: "image", data, mimeType }], isError? }`. |
| panel | `tool_cancel` | `callId` of a call omp gave up: no answer is needed. |
| panel | `credential` | `key`: the panel paired, and the host keeps this key. Only for `/lite?embed=1`. |
| panel | `open` | `url`: an address to open outside the panel, the app's own page or the desktop app's `omp-app://` link, which a frame in an editor's webview may not open itself. |
| host | `opened` | `url`: the host opened it. Without this answer within a second, the panel opens it as a page would. |
| panel | `copy` | `id` and `text`: the browser's clipboard refused the panel (VS Code allows clipboard writes only for its own webview pages, not a page framed in one), so it asks the host to put the text in the clipboard. |
| host | `copied` | `id` and `ok`: whether the text is in the clipboard. Without this answer within 2 seconds, the copy failed. A host copies only right after the person's click or key in the panel. |
| panel | `reveal` | `id` and `uri`: the person clicked a reference in a reply (`siyuan://blocks/<id>`, a block of a SiYuan note), and the host shows that place: scrolled to and marked. |
| host | `revealed` | `id` and `ok`: whether the host showed it. `ok: false` for a place it does not know. Without this answer within a second (a host from before `reveal`), the panel opens the reference as a link, through `open`, and the system's SiYuan app takes `siyuan://` links. |
| host | `edits` | `chat` and `pages`: what the last reply in that chat changed in the host's documents, found by the host after the reply ended (`turn` with `working: false`): `[{ title, uri, blocks: [{ id, status, before?, after?, uri }] }]`, `status` one of `added`, `removed`, `changed`, `moved`, `before` and `after` as plain text, `uri` the place `reveal` shows; 20 pages and 50 blocks each at most. It replaces the previous one; the panel shows it while that chat is shown. |
| panel | `turn` | `working`: a reply runs in the chat shown (`true`) or none does any more (`false`); it stays `true` while omp runs the reply again by itself (a retry after an error, its queued message), and is `false` once the reply ends, waits for a background job, or the panel shows another chat. `sent: true` when the person's message in the panel (Retry too), sent while no reply ran, began it; left out for a reply begun any other way (another device, a queued task, Resume, answers, a plan's approval, the app's continue after a usage limit, one already running when the panel loaded), and a message sent into a running reply sends nothing. A host whose tools act on what is in front of the person (a browser's tab) keeps them on what was in front when the person's message began the reply, and on nothing otherwise, between replies too. `openPanel`'s `onTurn` hears it. |

**`files`: the project open on the host's computer.** An editor on another computer than the app's server says which project is open: `files: { project, id }`, the project's name (64 characters at most) and an id the host derives from its folder (8 to 64 lowercase hex digits; the VS Code extension takes 16 of the SHA-256 of the folder's path). Only the first `hello` of a load counts. It names the project the host's tools reach; the panel's chats still run where the app's other chats run, in the app's folder on the server, with omp's own tools for the server's files and shell, so a chat in the panel works on both: the server's files with omp's tools, the project on the host's computer with the host's.

**References.** A chat that cites a block of a SiYuan note writes it as a link, `[a few of its words](siyuan://blocks/<id>)` (chats are told to, from the `{: id="…"}` marks of the note's text), and the panel draws it as a chip with ↗. A click sends `reveal`. A panel inside SiYuan answers by calling `window.open("siyuan://blocks/<id>")` without a target, which SiYuan's web app handles itself: it opens the block's page scrolled to the block and flashes it, as its own block links do. The full app, outside any panel, opens the link as a page would, so the desktop's SiYuan app takes it.

A passage of a web page is a reference too: a link with a text fragment, `[its words](https://…#:~:text=<first words>,<last words>)`, the browsers' own syntax (chats are told to quote that way). In the browser's panel a click shows it in the tab already on that page, the passage selected and brought to the middle; on no tab of that page, or when the page no longer has those words, it opens in a new tab, where the browser highlights it. Elsewhere it opens as a link to a new tab, highlighted the same way.

**Show edits.** After a reply, a host may say what it changed (`edits`). The panel then shows one line above the message box, "The last reply changed 3 blocks in 2 pages"; **Show edits** lists each page's changed blocks, before (struck through) and after, and **Reveal** sends `reveal` for that block (for a removed one, its page). ✕ hides it until the next reply's edits. A SiYuan panel can find the edits itself: when a reply starts it notes the time, and when it ends it asks SiYuan which blocks changed since (their `updated` time), takes each page's first history point after the start and compares it with the page now (`/api/history/diffDocVersions`). That point holds the page as it was before the reply's first write only when one is saved before each write (`/api/history/createDocHistory`, called by whatever makes the writes); SiYuan's own timed points alone may fall after it. A change made by hand during the reply shows too.

## The `@omp-app/embed` library

`packages/embed` does all of the above for a host: it makes the frame, says `hello` at each load of the panel, sends what changes, answers each call of a tool with its handler, and keeps the key where you say. `bun run --cwd packages/embed build` writes it as one module, `packages/embed/dist/omp-embed.js`, with no other code in it.

```ts
openPanel(options: PanelOptions): Panel
```

| Option | What it is |
|---|---|
| `app` | The app's address: an HTTPS one, or a loopback one on the host's computer. |
| `into` | The element the frame goes into; the frame fills it. |
| `host` | The host's name, shown beside what goes with each message. |
| `settings`, `context` | As in the protocol. |
| `tools` | The host's tools, each with `run(args, signal)`: it returns the answer's text or a `result`; an error thrown goes back as the call's error; `signal` aborts when omp gives the call up, or when the panel loads again or closes. |
| `files` | `{ project, id }`: the project's files are on the host's computer (see `files` above). |
| `keys` | `{ get(), set(key) }`: where the host keeps the panel's key. Give it for a panel inside another app; leave it out for a page on the app's own site, which keeps the app's cookie. |
| `params` | The address's parameters for the first paint (`theme`, `greeting`, `placeholder`, the look's colours). |
| `chat` | The chat to open, as `onReady` named it before: a host that keeps one chat per tab or document gives it back, and the panel opens it again (the lite view's `?chat=<id>`). A chat the server no longer has (one nobody wrote in is stopped 30 seconds after it was left, and is gone) is replaced by a new chat with nothing said. Left out, the panel starts a new chat. |
| `onAnswer` | Called when the panel's page says it listens, at each load: the app opened, at its chat or first at its pairing screen. A note `onNoAnswer` put up goes here. |
| `onReady` | Called with `{ chat, tools }` when the panel shows a chat. |
| `onTurn` | Called with `(working, sent)` at each `turn` (above). |
| `onNoAnswer` | Called once when the panel's page has not said it listens 10 seconds after the panel opened: the app is not at the address, cannot be reached from there, or does not let this host frame it. The frame stays, in case the page still comes. |
| `onOpen` | Opens an address the panel asks to open outside it (`open`) and returns true; for a host whose frame may open no window or other app's link, as an editor's webview. |
| `onCopy` | Puts text the panel copies in the clipboard and returns true; for a host whose frame may not let the panel write the clipboard, as VS Code's webview. The library calls it only right after the person's click or key in the panel (`copyAllowed`). |
| `onReveal` | Shows the place a reply cites (`siyuan://blocks/<id>`, or `file:<path>:<line>` in a panel whose host holds the project) and returns true; without it, or false, the panel opens the place its own way. |
| `title` | The frame's name for screen readers. |

The `Panel` it returns has `setSettings`, `setContext`, `setTools`, `setEdits(chat, pages)` (what the last reply in that chat changed, sent once it ended: the panel's Show edits) and `close`, and the `frame` itself. `appAddressOf(typed)` checks an address a person typed: it gives `{ address }`, the origin, for an `https` address or a loopback `http` one with its port, and `{ problem }`, a sentence to show, for anything else.

## A minimal host

A page of plain HTML that shows the panel, keeps its key in the page's own storage and gives the chat one tool. Serve it from an address the app lets frame it (here `http://localhost:8080`, named in `OMP_APP_FRAME_ANCESTORS` when the app starts), with `omp-embed.js` beside it:

```html
<!doctype html>
<title>My host</title>
<div id="panel" style="width: 420px; height: 760px"></div>
<script type="module">
  import { openPanel } from "./omp-embed.js";

  const panel = openPanel({
    app: "http://127.0.0.1:4317",
    into: document.getElementById("panel"),
    host: "my-host",
    // A real extension or editor keeps the key in its own storage, not a web page's.
    keys: {
      get: () => localStorage.getItem("omp-key"),
      set: (key) => localStorage.setItem("omp-key", key),
    },
    tools: [
      {
        name: "page_title",
        description: "Says the title of the page the host shows",
        parameters: { type: "object", properties: {} },
        run: () => `The page is called ${document.title}.`,
      },
    ],
  });

  panel.setContext({ kind: "page", title: document.title, uri: location.href });
</script>
```

The first time, the panel asks to pair; allow it, or make a one-time code in **Settings → App → Devices** (**Pair a new device**, then **Enter a code instead**) and type it in the panel. Each load after that, the panel opens signed in. The end-to-end test `apps/web/e2e/v2-embed-hosts.spec.ts` runs this page against the real app.

## Hosts in this repository

- **Firefox and Zen** ([apps/zen](../apps/zen/README.md)): the chat in the sidebar, one panel for the window that stays open and loaded from tab to tab, with one chat pointed at the tab in front: each message carries that tab, and the tools act on it for the reply that message begins (until it ends, though you turn to another tab; a reply begun any other way acts on no tab). Its tools read the page, take a picture of it, click, type, scroll, go to an address, open tabs of its own and wait for text, on that tab and the tabs it opened only, and never on omp app's own pages (a chat there could answer its own approvals). Before they go to another site than the one in front of you, the panel asks, once for each site in a chat: the browser is signed in as you are, and words hidden in a page could otherwise send the chat to your mail. A reply's quote of a page (a link with `#:~:text=`) is a ↗ reference: a click selects that passage in the tab on that page and scrolls to it. Nothing to turn on in the app: Firefox and Zen extensions may always show it, and the sidebar pairs once.
- **Chrome and Edge** ([apps/zen](../apps/zen/README.md), built with `--chrome`): the same extension as a side panel, opened from the toolbar button, with the same chat, tools and rules; a picture covers only the tab in front, as Chrome allows. Each release attaches it as `omp-app-chrome_<version>.zip`: unzip it, then in `chrome://extensions` or `edge://extensions` turn on Developer mode and choose **Load unpacked**. Nothing to turn on in the app, and the panel pairs once.
- **VS Code** ([apps/vscode](../apps/vscode/README.md)): the chat in VS Code's secondary side bar, on the right beside its other chat panels, for the folder open there, on the computer VS Code runs on (VS Code 1.106 or newer). Its tools read, list, search and change the folder's files, run commands in it, and show VS Code's errors; each change shows as a diff to accept or reject, and each command asks first. A reply's link to a file of the folder (`src/check.ts:12`, `README.md#L3-L9`) opens it in VS Code's editor at that line, the lines marked for a moment (a file the folder lacks opens in the app's viewer); after a reply that changed files, **Show edits** above the box lists each file's changed lines, before and after, from the changes you accepted, each with **Reveal**. Nothing to turn on in the app: VS Code's panels may always show it, and the panel pairs once.
