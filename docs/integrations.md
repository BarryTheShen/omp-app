# Integrations

The app's chat can appear in a panel inside another app, such as a browser extension's side panel, an editor's webview, a notes app's side panel, or your own web page. The panel shows the app's lite view (`/lite`) in a frame. The page that contains the frame is the **host**. The host can tell the panel what the person is viewing, give the chat tools of its own, and set the panel's appearance.

The lite view has one chat and its message box. The header shows the chat's name. Select the name to list the folder's recent chats, and **Search chats** in that list to find any chat of the folder by its title. The pencil beside the name starts a new chat. The arrow opens the chat in the full app, in a browser tab. If you select **Open in the desktop app** in the menu beside the arrow (⌄), it opens in the desktop app's window from then on. The desktop app opens it through an `omp-app:` link, which its package registers ([Configuration](configuration.md#what-does-the-omp-app-desktop-command-take)). The panel keeps this choice. The first time, the browser asks whether to open omp app. A reply's link to a file in the chat's folder opens the file over the view. This also applies to an image. Select **Chat** to return. A tool's result image opens at full size over the view. The panel has no room beside the chat, and its frame usually cannot open a window.

**Theme** (the sun or moon in the header) sets the panel's appearance. **Match omp app** follows the app's appearance setting for every device (Settings → App → Appearance, on Every device). That setting is light, dark, or the system's choice, with the themes selected there. A change in the full app on any device appears at once in every panel that follows it. **Match <host>** (SiYuan, VS Code, Zen; "Match the system" where no app frames it) is the default. It uses the light or dark appearance requested by the host, with the host's colors. **Light** and **Dark** use the app's own light or dark theme instead, without the host's colors. The host's font and text size remain. The list under those options selects one of the app's themes, which the panel then keeps, regardless of the app's appearance setting. The browser stores the choice for every lite view. It never changes the full app's theme.

## How do I get the chat into my browser or VS Code?

The chat can appear beside what you have open: in the sidebar of Firefox or Zen, in the side panel of Chrome or Edge, or in VS Code. Each needs its extension and the address of omp app. On the computer that runs the app, the address is `http://127.0.0.1:4317`. Everywhere else, use [the HTTPS address you gave it](devices.md#how-do-i-tell-the-app-its-address). The files are on the [releases page](https://github.com/BarryTheShen/omp-app/releases/latest).

**Chrome and Edge:**

1. Download `omp-app-chrome_<version>.zip` and unpack it into a folder of its own. The browser reads the extension from that folder, so leave it there.
2. Open `chrome://extensions` (in Edge `edge://extensions`), turn on "Developer mode", select **Load unpacked**, and choose the folder.
3. Select the extension's button in the toolbar. In Chrome, first select the puzzle piece, which lists the extensions. The panel opens at the side and asks for the address of omp app.

To update the extension, unpack the new version into the same folder and select the round arrow on the extension's card.

**Firefox and Zen** (Firefox 140 or newer):

1. Download `omp-app-zen_<version>.xpi`. Its version can be older than the app's because it is signed again only when the extension changes.
2. Open `about:addons`, select the gear, then select "Install Add-on From File". Choose the file.
3. Select the extension's button in the toolbar, or select it in the list behind the puzzle piece. The sidebar opens and asks for the address of omp app.

**VS Code** (1.106 or newer):

1. Download `omp-app-vscode_<version>.vsix`, and type `code --install-extension omp-app-vscode_<version>.vsix` in that folder. Or, in VS Code, select Extensions → ⋯ → "Install from VSIX".
2. In VS Code's settings, search for `ompApp.address` and enter the address of omp app.
3. Press Ctrl+Alt+B to open the side bar on the right, and open its **omp app** tab.

**Then pair it, once.** The panel asks for access. Select **Allow** in omp app, or type a one-time code into the panel ([pairing](devices.md#how-do-i-pair-a-device)). What each panel can do is [below](#hosts-in-this-repository).

## Which pages may show the app in a panel?

The app runs commands on its computer. As a result, only some pages may frame the app. Pages on the internet cannot frame it.

- **Browser extensions and VS Code, always.** Every Firefox and Zen extension (`moz-extension:`), every Chrome and Edge extension (`chrome-extension:`), and VS Code panels (`vscode-webview:` with `vscode-file:`) may show the app in a panel. You do not need to turn on anything. Each panel must still pair, like any other device. An extension or editor that is not paired sees only the pairing page.
- **Another page, by its address.** Name the page in `OMP_APP_FRAME_ANCESTORS` when the app starts ([Configuration](configuration.md#environment-variables)). Use an HTTPS address (`https://notes.example.com`, a port allowed) or a loopback address with its port (`http://127.0.0.1:<port>`, `http://localhost:<port>`). Any other value prevents the app from starting. The message says which values the app accepts. A change requires a server restart.

No other page of the app can be framed, regardless of what you name.

## How does a panel sign in?

A panel is a device. It pairs once, like any other device ([Other devices](devices.md#how-do-i-pair-a-device)). The panel asks to pair, and you allow it, or you enter a one-time code in the panel.

A panel on a page of the app's own site keeps its key in the app's cookie, as a browser tab does. Such a page has the same host name on a different port. A panel inside another app, such as an extension or an editor, cannot use the cookie, because browsers keep no cookies for a frame on another site. It would have to pair at every start. For these panels, the host keeps the key:

1. The host frames `/lite?embed=1`. The library does this when you provide a place for the key (`keys`, below).
2. When the panel pairs, the app gives the key to the panel's page. The page passes the key to the host (`credential`).
3. The host keeps the key in its own storage, such as an extension's `storage.local` or an editor's secret storage. Web pages cannot access this storage. Each time the panel loads, the host returns the key in its `hello`. The panel signs in with the key and sends it in its connection's handshake, through the WebSocket's protocols. The key never appears in an address, where a proxy could log it.

The key is the device. Whoever holds it is signed in as that panel. Removing the panel in **Settings → App → Devices** ends the sign-in at once. Because the host holds the key, the prompt that asks you to allow a panel says "In a panel inside" and which app it is. The request in Settings → App → Devices says the same. An extension is named by the start of its id, VS Code by its name, and any other page by its address. An unknown one is "another app that did not identify itself". Both also say "It will hold this device's key", and whether that app paired before and as which device.

## What can a host do?

| The host can | The host cannot |
|---|---|
| Set the panel's appearance and the words shown in an empty chat, including its theme, colors, font, greeting, suggestions, and placeholder. | Read the chat, the transcript, or anything else in the panel. The frame belongs to another site. |
| Say what the person is viewing, such as a title, an address, a selection, or some text. The panel sends this information with each message and shows it as a chip that the person can remove. | Send a message, answer a question, or approve anything. Only the person can do these things in the panel. |
| Give the chat tools. omp offers these by name, along with its own tools, and sends the host's answer back to omp. Only the chat in that panel gets these tools. Only that panel answers their calls. When the panel closes, any waiting call fails. | Reach other chats, pages on other devices, or the app's server. The host communicates only with its own panel. |
| Say which project is open on the host's own computer (`files`), which is the project its tools can reach. The panel's chats remain ordinary chats in the app's folder on the server, alongside omp's own tools for the server's files and shell and the host's tools. | Choose the panel's folder on the server. The panel's chats run where the app's other chats run. |

## The embed protocol

The host and panel communicate with `postMessage`. Each message is an object with `omp: "embed"`, the version `v: 1`, and a `type`. The panel accepts messages only from the window that frames it and from the origin of its first `hello`. It sends messages only to that origin, except `listening`, which carries no data. The schemas are in `packages/contracts/src/core/embed.ts`.

| From | `type` | What it carries |
|---|---|---|
| panel | `listening` | Nothing. The panel page has loaded and is listening. The panel sends this at every load, so the host sends `hello` again after each load. |
| host | `hello` | `host` (its name, made of lowercase letters, digits, and dashes), and optionally `settings`, `context`, `tools`, `credential` (the key it keeps), and `files` (below). |
| panel | `ready` | `chat` (the displayed chat) and `tools` (the host's tools the chat took). The panel sends this again whenever it displays another chat. |
| host | `settings` | `theme`, `look`, `greeting`, `suggestions`, and `placeholder`. Each omitted setting stays as it was. |
| host | `context` | The item open now: `{ kind, title, uri, text?, selection? }`, or `null`. |
| host | `tools` | The host's tools from this point on: `{ name, description, parameters }`. `parameters` is a JSON Schema object. The maximum is 64 tools. |
| panel | `tool_call` | `callId`, `name`, and `arguments` for a call made by omp. |
| host | `tool_result` | `callId` and `result`: `{ content: [{ type: "text", text } or { type: "image", data, mimeType }], isError? }`. |
| panel | `tool_cancel` | `callId` for a call omp canceled. No answer is needed. |
| panel | `credential` | `key`: the panel paired, and the host keeps this key. This is only for `/lite?embed=1`. |
| panel | `open` | `url`: an address to open outside the panel. This can be the app's own page or the desktop app's `omp-app://` link. A frame in an editor's webview may not be able to open the address itself. |
| host | `opened` | `url`: the address the host opened. If this answer does not arrive within a second, the panel opens the address as a page would. |
| panel | `copy` | `id` and `text`: the browser refused the panel's clipboard request. VS Code allows clipboard writes only for its own webview pages, not for a page framed inside one. The panel asks the host to put the text in the clipboard. |
| host | `copied` | `id` and `ok`: whether the text is in the clipboard. If this answer does not arrive within 2 seconds, the copy failed. The host copies only immediately after the person's selection or key in the panel. |
| panel | `reveal` | `id` and `uri`: the person selected a reference in a reply (`siyuan://blocks/<id>`, a block in a SiYuan note). The host shows that location by scrolling to it and marking it. |
| host | `revealed` | `id` and `ok`: whether the host showed the location. `ok: false` means the host does not know the location. If this answer does not arrive within a second, the panel opens the reference as a link through `open`. The system's SiYuan app handles `siyuan://` links. This applies to a host from before `reveal`. |
| host | `edits` | `chat` and `pages`: the changes that the last reply in that chat made to the host's documents. The host finds these changes after the reply ends (`turn` with `working: false`). The format is `[{ title, uri, blocks: [{ id, status, before?, after?, uri }] }]`. `status` is one of `added`, `removed`, `changed`, or `moved`. `before` and `after` are plain text. `uri` is the location that `reveal` shows. The maximum is 20 pages and 50 blocks per page. This replaces the previous entry. The panel shows it while that chat is displayed. |
| panel | `turn` | `working`: `true` means a reply is running in the displayed chat. `false` means no reply is running. The value stays `true` while omp runs the reply again automatically, such as a retry after an error or its queued message. It becomes `false` when the reply ends, waits for a background job, or the panel displays another chat. `sent: true` means the person's message in the panel started the reply while no reply was running. This also applies to Retry. The panel omits `sent` when a reply starts in another way. These include starts from another device, a queued task, Resume, answers, or a plan's approval. They also include the app's continue after a usage limit and a reply already running when the panel loaded. A message sent into a running reply sends nothing. A host whose tools act on what is in front of the person, such as a browser tab, keeps those tools on that item. This applies when the person's message starts the reply. At other times, including between replies, the host keeps them on nothing. `openPanel`'s `onTurn` receives this message. |

**`files`: the project open on the host's computer.** An editor on a computer other than the app's server reports which project is open: `files: { project, id }`. The report includes the project name, up to 64 characters, and an id that the host derives from the project's folder. The id contains 8 to 64 lowercase hex digits. The VS Code extension uses 16 digits from the SHA-256 hash of the folder's path. Only the first `hello` message for a load counts. The message names the project that the host's tools can access. The panel's chats run in the app's folder on the server, as the app's other chats do. They work with the server's files and shell through omp's tools, and with the project on the host's computer through the host's tools.

**References.** A chat that cites a block in a SiYuan note writes a link in this format: `[a few of its words](siyuan://blocks/<id>)`. Chats are instructed to use the note's `{: id="…"}` marks. The panel displays the link as a chip with ↗. Selecting the chip sends `reveal`. A panel inside SiYuan responds by calling `window.open("siyuan://blocks/<id>")` without a target. SiYuan's web app handles the call. It opens the block's page, scrolls to the block, and flashes it, as it does for its own block links. The full app, outside any panel, opens the link as a page. The desktop's SiYuan app then opens it.

A passage on a web page is also a reference. It uses a link with a text fragment in this format: `[its words](https://…#:~:text=<first words>,<last words>)`. This is the browsers' own syntax. Chats are instructed to quote passages this way. In the browser's panel, selecting the link shows the passage in the tab already open to that page. The browser selects the passage and brings it to the middle. If no tab is open to that page, or if the page no longer contains those words, the link opens in a new tab. The browser highlights the passage there. Elsewhere, the link opens in a new tab and highlights the passage in the same way.

**Show edits.** After a reply, a host may report what it changed (`edits`). The panel then shows one line above the message box: "The last reply changed 3 blocks in 2 pages". **Show edits** lists the changed blocks for each page, with the previous text struck through and the new text after it. **Reveal** sends `reveal` for that block. For a removed block, it sends `reveal` for the block's page. ✕ hides the list until the next reply's edits. A SiYuan panel can find edits itself. When a reply starts, the panel notes the time. When the reply ends, the panel asks SiYuan which blocks changed since then, based on their `updated` time. For each page, the panel takes the first history point after the reply started and compares it with the current page (`/api/history/diffDocVersions`). The point contains the page as it was before the reply's first write only if a history point is saved before each write (`/api/history/createDocHistory`). Whatever makes the writes must save it. SiYuan's own timed points alone may come after the first write. A change made by hand during the reply also appears.

## The `@omp-app/embed` library

The `packages/embed` library performs these tasks for a host. It creates the frame and sends `hello` each time the panel loads. It sends updates, answers each tool call with its handler, and stores the key where you specify. `bun run --cwd packages/embed build` writes one module, `packages/embed/dist/omp-embed.js`, with no other code.

```ts
openPanel(options: PanelOptions): Panel
```

| Option | What it is |
|---|---|
| `app` | The app's address. Use an HTTPS address or a loopback address on the host's computer. |
| `into` | The element that contains the frame. The frame fills the element. |
| `host` | The host's name, shown beside the content associated with each message. |
| `settings`, `context` | As defined in the protocol. |
| `tools` | The host's tools, each with `run(args, signal)`. The function returns the answer's text or a `result`. If the function throws an error, the call returns that error. `signal` aborts when omp gives up on the call, or when the panel loads again or closes. |
| `files` | `{ project, id }`: the project's files are on the host's computer (see `files` above). |
| `keys` | `{ get(), set(key) }`: where the host stores the panel's key. Provide it for a panel inside another app. Leave it out for a page on the app's own site, which stores the app's cookie. |
| `params` | The address parameters for the first paint (`theme`, `greeting`, `placeholder`, the look's colors). |
| `chat` | The chat to open, as named earlier by `onReady`. A host that keeps one chat per tab or document provides that chat, and the panel opens it again (the lite view's `?chat=<id>`). If the server no longer has the chat, the panel opens a new chat with nothing said. The server stops a chat that nobody wrote in 30 seconds after it was left, and the chat is gone. If you leave this option out, the panel starts a new chat. |
| `onAnswer` | Called each time the panel's page says it is listening, at each load. The app has opened at its chat or first at its pairing screen. A note added by `onNoAnswer` appears here. |
| `onReady` | Called with `{ chat, tools }` when the panel shows a chat. |
| `onTurn` | Called with `(working, sent)` at each `turn` (above). |
| `onNoAnswer` | Called once if the panel's page has not said it is listening 10 seconds after the panel opens. This means the app is not at the address, cannot be reached from there, or does not allow this host to frame it. The frame stays in case the page still loads. |
| `onOpen` | Opens an address that the panel asks to open outside itself (`open`) and returns true. Use it for a host whose frame cannot open a window or a link in another app, such as an editor's webview. |
| `onCopy` | Puts text copied by the panel in the clipboard and returns true. Use it for a host whose frame cannot let the panel write to the clipboard, such as VS Code's webview. The library calls it only right after the person's click or key in the panel (`copyAllowed`). |
| `onReveal` | Shows the place cited in a reply (`siyuan://blocks/<id>`, or `file:<path>:<line>` in a panel whose host holds the project) and returns true. Without this option, or if it returns false, the panel opens the place in its own way. |
| `title` | The frame's name for screen readers. |

The returned `Panel` has `setSettings`, `setContext`, `setTools`, `setEdits(chat, pages)` and `close`, as well as the `frame` itself. `setEdits(chat, pages)` provides the changes made by the last reply in that chat, sent once the reply ends. These changes appear in the panel's Show edits. `appAddressOf(typed)` checks an address a person typed. It returns `{ address }`, the origin, for an `https` address or a loopback `http` address with its port. For anything else, it returns `{ problem }`, a sentence to show.

## A minimal host

This plain HTML page shows the panel, stores its key in the page’s storage, and gives the chat one tool. Serve the page from an address that the app allows to frame it. In this example, the address is `http://localhost:8080`. Add the address to `OMP_APP_FRAME_ANCESTORS` when the app starts. Place `omp-embed.js` beside the page:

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

The first time, the panel asks you to pair. Allow the request, or create a one-time code in **Settings → App → Devices** (**Pair a new device**, then **Enter a code instead**) and enter it in the panel. After that, the panel opens signed in each time it loads. The end-to-end test `apps/web/e2e/v2-embed-hosts.spec.ts` runs this page against the real app.

## Hosts in this repository

- **Firefox and Zen** ([apps/zen](../apps/zen/README.md)): The chat appears in the sidebar. Each window has one panel, which stays open and loaded as you switch tabs. The chat follows the tab in front. Each message carries that tab, and the tools act on it for the reply that the message starts. They continue to act on that tab until the reply ends, even if you switch to another tab. A reply started any other way acts on no tab. The tools read the page, capture an image, click, type, scroll, go to an address, open their own tabs, and wait for text. They act only on that tab and the tabs they opened. They never act on omp app pages because a chat on those pages could answer its own approvals. Before the tools go to another site than the one in front of you, the panel asks once for each site in a chat. The browser is signed in as you, and words hidden in a page could otherwise send the chat to your mail. A reply's quote of a page, a link with `#:~:text=`, is a ↗ reference. Selecting it selects that passage in the tab on that page and scrolls to it. You do not need to turn anything on in the app. Firefox and Zen extensions may always show it, and the sidebar pairs once.
- **Chrome and Edge** ([apps/zen](../apps/zen/README.md), built with `--chrome`): The same extension appears as a side panel. Open it from the toolbar button. It has the same chat, tools, and rules. Chrome allows an image only of the tab in front. Each release attaches the extension as `omp-app-chrome_<version>.zip`. Unzip it, then open `chrome://extensions` or `edge://extensions`. Turn on Developer mode and select **Load unpacked**. You do not need to turn anything on in the app, and the panel pairs once.
- **VS Code** ([apps/vscode](../apps/vscode/README.md)): The chat appears in VS Code's secondary side bar, on the right beside its other chat panels. It works on the folder that is open there, on the computer where VS Code runs. This requires VS Code 1.106 or newer. Its tools read, list, search, and change the folder's files, run commands in the folder, and show VS Code's errors. Each change appears as a diff for you to accept or reject. Each command asks first. A reply's link to a file in the folder, such as `src/check.ts:12` or `README.md#L3-L9`, opens the file in VS Code's editor at that line. The editor marks the lines briefly. A file that the folder does not contain opens in the app's viewer. After a reply changes files, **Show edits** above the box lists each file's changed lines before and after the changes you accepted. Each file has **Reveal**. You do not need to turn anything on in the app. VS Code's panels may always show it, and the panel pairs once.
