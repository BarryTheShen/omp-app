# The Qt desktop app

`omp-desktop`, "omp app (Qt)": the omp app as a native Qt 6 window for Linux, written in Rust (cxx-qt) and QML. Like
the iPhone app it is a client: it pairs with an omp app server and talks to it over the same WebSocket ports as the web
app. On a computer with the `omp-app` package, the pairing screen also offers **Use this computer's server**, which
starts that server and pairs with it by itself.

## Layout

| Path | What it is |
|---|---|
| `core/` | `omp-core`, the Rust library with no Qt in it: the connection, pairing, the ports' calls and the chat's rows. |
| `src/` | The Qt side: `session.rs` exposes the core to QML; drafts, attachments, the clipboard and agent access. |
| `qml/` | The window. The `.mjs` files hold the logic the QML calls, kept apart so it can be tested without Qt. |
| `cpp/` | What only Qt's C++ does: the clipboard, a picture's light copy, formulas, the log and the tests' eyes. |
| `packaging/` | `build-deb.sh` and the desktop entry. |

## Building

The package is built in a clean Ubuntu 26.04 container, the distribution it targets, against the system's Qt 6:

```sh
docker run --rm -v <apps/qt>:/src -v <cargo cache>:/cargo -v <out>:/out ubuntu:26.04 \
  bash /src/packaging/build-deb.sh <version>
```

The version given is the package's; the app compares it with a newer release's to update itself.

## Using it

- **Folders:** click the folder at the top of the sidebar to see **Folders with chats**, or choose **Open a folder…**
  and enter a path on the server. The sidebar and **New chat** use that folder without closing the chat on screen.
  The app remembers the choice on this computer. If the folder no longer opens, the app shows the server's launch
  folder and says why.
- **One place at a time:** the window's middle shows a chat, a new chat, an agent's page or the dashboard, and opening
  another takes its place; **＋** beside **Chats** (or **Ctrl+O**) begins one. **Alt+←**, **Alt+→** and the buttons at the mouse's side go back and forward through the last 50, passing chats
  and agents deleted meanwhile; each chat keeps its reading place and what stands in its box. The place, the way back and the open
  side panel are kept for the next start (`core/src/place.rs`, `src/place.rs`). **Ctrl+Shift+N** opens a second window,
  with a place and a side panel of its own; the next start opens the first.
- **The chat list:** as the web app's, in sections: **Agents**, **Pinned** and **Chats**, each chat marked waiting, paused,
  running or continuing after its usage limit. In each part the chats that wait for you come first, then those at work;
  under **Chats** also those at work in other folders. A chat that had helpers (omp's subagents) in the last day says how
  many under its title, and an arrow at the row's end (or → and ← on the row) unfolds them: at most eight, those at work
  first, each with what it does or came to and how long, then the way to all of them. They stand still while the mouse
  moves over the list. Nothing of a folded chat's helpers is asked for (`ChatHelpers.qml`, `HelperListRow.qml`,
  `ListHold.qml`, `qml/helperlist.mjs`; on a server that has `host.helpers`). A section folds with a click on its name (kept on this computer). A right click on a chat, or
  its ⋯ while hovered, gives Pin, Rename (in place), Stop running, Add to the to-do list and Delete; Delete asks
  first, and so does Stop running while the chat works. The list follows the server as it changes
  (`core/src/chat_list.rs`, `qml/chatlist.mjs`).
- **Agents** (on a server that has them): each has a row with what it does now or what wakes it next, and under it the chats
  of its open jobs; the ＋ makes one. Its page lies over the chat, as the dashboard does: a box that gives it a job, its
  jobs (a click opens the job's thread in its chat), what wakes it, what it does, its notes, and what it may use. A change
  shows at once and goes on if another device changed the agent meanwhile (`qml/agents.mjs`, `qml/AgentState.qml`,
  `qml/AgentPage.qml`).
- **Updates:** a card at the foot of the chat list offers a newer omp-app for the server (or says why the server cannot
  install it itself) and for this app. **Update this app** downloads the package with a bar that fills as it comes,
  then installs it with the system's password prompt; a failure says why, with the command to run by hand. The app
  looks again every hour.
- **Scrolling:** the transcript scrolls as Zen does, measured in the same bench: a wheel notch moves 114 px on a
  spring that is half way in about 60 ms and at rest in about 300 ms, notches in a row carrying on its speed; a touchpad
  moves 7.6 px for each pixel the system reports and glides on after the fingers lift (`qml/scroll.mjs`,
  `SmoothScroll.qml`).
- **The message box:** `/` lists omp's commands and `@` the folder's files and folders, Up and Down go through what
  was sent, Shift+Tab steps the thinking level, Alt+R runs omp's `/retry`, and a message starting `!` or `$` runs as
  omp's shell or Python prefix (`!!`, `$$` keep it out of the model's context), marked with a badge.

- **Files:** any other file goes up into the chat's folder, and the message names it. Text of more than 50,000 characters
  pasted into a box that takes files goes as one, `pasted-text.txt`. One that did not get there stays in the box, **Not
  uploaded**, with **Try again** while this computer has it. A file goes on over
  the next link when the line drops, here and in the Files panel, and begins anew at a server that was replaced.
- **Boxes after a quit:** what stands beside a box's text, its pictures and files, is kept on this computer as the text is
  (`core/src/kept_boxes.rs`), until it is sent or taken out: at most 64 MB of pictures, the box touched longest ago gives
  up its own first. What of a recording the server had not got is kept too (`core/src/voice.rs`), and goes at the next start.
- **Pictures:** one starts its way to the server the moment it is in a box, the chat's or Workbench's, so Send does not wait
  for all of it on a slow line (`core/src/pictures_ahead.rs`, by the rules of the web's `packages/client/src/pictures.ts`;
  shown by the server's `host.pictures-ahead`). A PNG or JPEG over 300 KB goes as a WebP that looks the same, at most 2,560
  points on its longer side, written by Qt (`src/light_copy.rs`); that copy counts for the 10 MB a message's pictures take.
- **Voice input:** the mic in the message box or **Alt+V** starts recording; **Pause** and **Resume** keep the same
  recording. Every 30 seconds a 16 kHz mono PCM WAV part goes to the server's speech-to-text port, and the words come
  back into the box as they are transcribed. **Done** puts the words in the box, **Send now** sends them, and **Cancel**
  keeps the audio in **Recent recordings**. Settings → App → Voice input holds transcription servers, language, words
  to recognise and how long the server keeps recordings. The app has one recording at a time, in the box it was begun in:
  while that box is not on the screen it is paused, the microphone off, and the microphone of any other box says where it
  is, with **Go there** and **Stop it**. `Recording.qml`, `VoiceRecorder.qml` and `VoiceSettings.qml` use Qt Multimedia.
- **The queue:** while omp works, Enter steers the reply and Ctrl+Enter queues the message behind it as a follow-up.
  The queued messages show above the box as Steer or Follow-up, each with ✎ to take it back into the box (Alt+Up takes
  the last one). Esc never stops omp; the Stop button does.
- **Replies and links:** replies, your own messages and threads' texts are Markdown; a code block shows in the theme's
  code colours (Sublime grammars through syntect, with bat's extra ones: `core/src/highlight.rs`) with **Copy** while
  the pointer is over it. A link does what the web app's does (`qml/links.mjs`): a Workbench thread's id opens that
  thread; `#section` scrolls to that heading; a file of the chat's folder opens over the chat (**Esc** or its × gives the chat back), read over the app's
  connection, a small one in one answer and those the last reply links to before the click (Markdown as Markdown, text and code in colour, a picture as itself, a PDF and an Office file as pages, sound and video with their controls, a CSV or TSV file as a table, a notebook's cells, what is in an archive, anything else with **Open with the
  system's app**, which keeps a copy under `~/.cache/omp-desktop/files`, at most 500 MB of them; `core/src/files.rs`, `FileViewer.qml`); a file sent with
  a message opens the same way from its chip, in a thread too (`SentFiles.qml`); a link
  out of the folder says why it does not open; a SiYuan block, a page or mail goes to the system. Links take the
  theme's accent. While the Files panel shows, the file opens in it.
- **Figures in replies** (as the web's, `packages/visuals`): a ` ```mermaid ` diagram is drawn by the core
  (`mermaid-rs-renderer`, `core/src/diagram.rs`) in the theme's colours; ` ```svg ` and a reply's numbers table (as a
  chart) are pictures; a ` ```ui ` card runs its program in QuickJS on a thread of its own (`core/src/cards.rs`: no
  network, a memory limit, stopped when it does not answer in 2 s) and is drawn with the window's own controls
  (`CardView.qml`, `CardNode.qml`); a ` ```widget ` runs in Qt's web view (`WidgetView.qml`). Each figure's `</>`
  shows its source. `tools/visuals-qt.ts` makes `qml/vendor/visuals.mjs` and the card engine's scripts from the
  shared core; run it again after `packages/visuals` changes.
- **What omp is doing:** a line above the box names omp's step (compacting, retrying, the tool's intent or "Running
  <tool>", thinking, writing) and the time on it, with **Pause**, which holds every agent at its next step (as does a
  typed `/pause`). Paused, the line says how long and how many messages wait, with **Resume**; Esc, Enter or Space in
  the empty box resume too. A chat stopped by its usage limit says when it goes on. Short notes of omp's pass by as a
  toast over the box; longer ones and command output stay in the transcript with × to dismiss them. A failed request
  shows its error with **Retry**, **Copy error**, **Switch model**, and while it waits for its limit, when it continues,
  with **Continue now** and **Don't continue**. A sign-in that is missing is a card with **Sign in again**: the
  sign-in's page opens live in the window from the app's own browser on the server's computer (`SignInHere.qml`), or in this
  computer's browser with the last page's address to paste, and the chat goes on after it (`SignedOutRow.qml`,
  `SignBack.qml`, `qml/signin.mjs`, held to the web's by `tools/signin.test.ts`; `core/src/signed_out.rs`). Three days before a sign-in
  ends, and once more the day before, its chats say so over their message box, with **Sign in again** and **Later**, and
  Settings → Providers says until when it lasts (`SignIns.qml`, `SignInSoon.qml`; the status hub's `sign-ins`). Away from the end of a chat, **Jump to latest** goes back
  (`core/src/chat.rs` status, `qml/working.mjs`, `WorkingLine.qml`, `Toast.qml`, `FailureRow.qml`).
- **Side panels:** the rail along the window's right edge opens, as the web's: **Usage** (the chat's context, its
  whole history from omp's statistics and omp's /session counts; **Pause this chat at its usage limit** and **Pause
  this chat after its own part** of its provider's 5-hour window; your accounts' limits with **Pause chats** and
  **Continue chats** per provider, and each account's own windows), **Subagents** (each one's name, kind, state and
  what it does now; a click opens it, as below), **Progress** (the goal with its state, tokens and time, Pause, Resume and
  Drop, or **Set a goal…** with an objective and an optional token budget; omp's todo list phase by phase with the task
  it works on; plan mode on or off), **Jobs** (**Pause all chats** and **Resume all**, then the chat's running and
  recent background jobs, read every second while the panel shows; a job opens with its directory, command, output and
  **Cancel job**), **Workbench**, **Questions** (the side questions asked with `/btw <question>` in the message box,
  which opens it, or `/btw` alone: the topics newest first, each question with its answer as it comes and its
  follow-ups; **Stop answer** (X), **Copy answer** (C), **Follow up** (F)), **Files** (the chat folder's files as a
  tree, listed directory by directory as they open, the ones open last time opening again; **Show ignored**, git's
  M/A/U/D badges, a note with **Find in … by name** under a folder cut short at 5,000 entries; arrows, Right/Left,
  Enter and typing a name, F2 renames, Delete deletes; the server watches the folder, the open directories and the open
  file, and a change lists its directory again; a file opens in a preview under the tree, its height dragged and kept;
  **+ File**, **+ Folder**, **Upload** and each row's **⋯** menu (New file, New folder, Rename, Delete, Copy path,
  Mention in chat, Download, Upload here); Delete offers **Undo**; uploads go one after another with their progress and
  Cancel, asking **Skip**, **Keep both** or **Replace** for a name there already; a row dragged onto a folder moves
  there, and files dropped from this computer upload; a text file is edited after **Edit** and saved (**Save**,
  Ctrl+S) against the version it was opened from: changed on disk meanwhile, it asks **Discard mine**, **Save as
  copy**, **Overwrite** or **Compare** (the disk's text beside yours, changed lines marked, **Save merged**), and
  deleted on disk, saving puts it back after asking; a change on disk reloads an unedited file and says so over an
  edited one; unsaved edits are kept on this computer and come back (**Drop them**); **Load all** for a text read to
  its first 2 MB, **Wrap**, a picture **Fit** or at **100%** (HEIC and AVIF by KDE's plugins for Qt,
  `kimageformat6-plugins`), Markdown as **Source** or **Rendered**; an HTML file as its page or its **Source**
  (`HtmlPage.qml`: Qt's web view with nothing kept, the file in a frame without an origin; a link pressed in it opens in
  the browser), with **Share as a page** (its folder shared to the paired devices) and then **Open in browser** through a
  one-time link; a PDF drawn by Qt PDF in pieces, only near what is in view, as wide as the panel or
  zoomed, its words marked with the mouse and copied, its links pressed (`PdfPage.qml`, `qml/pdfpages.mjs`); a Word,
  PowerPoint or Excel file as pages its server makes with LibreOffice (`host.file-pages`; an older server's as before), a
  workbook's sheets by name over them (`SheetRow.qml`), or the words why it has none (`NotShown.qml`); sound and video by
  Qt Multimedia, which pause out of sight and as a recording begins (`MediaPage.qml`); a CSV or TSV file as a table of its
  first 5,000 rows, in the order of the column pressed (`TablePage.qml`; one in UTF-16 or GB18030 is only shown), a
  notebook's cells with their outputs (`NotebookPage.qml`: an output's HTML in Qt's web view with programs off), what is
  inside a ZIP, TAR or TAR.GZ (`ArchivePage.qml`, `host.file-archives`), and JSON as **Folds**, which open and shut, or as
  its **Source** (`JsonPage.qml`; up to 5 million letters): `core/src/previews.rs` reads them on a thread of
  its own with the web's code, which `tools/reader-qt.ts` puts into `core/src/previews/reader.js`; run it again after
  `csv.ts`, `notebook.ts`, `archive.ts` or `json.ts` in `apps/ui/src/panels/files` change), **Ports** (the services
  listening on the server's machine and the pages shared from it: the chats' services and the shared ones first, the
  others folded under **Other services on this machine**; **Share**, and for a shared one **Open** in the browser
  through a one-time link, **Copy link** and **Stop sharing**, with who opened it) and **Agent access**
  (`core/src/details.rs`, `core/src/btw.rs`, `core/src/kept.rs`, `core/src/save.rs`, `qml/details.mjs`,
  `qml/usage.mjs`, `qml/btw.mjs`, `qml/filetree.mjs`, `qml/merge.mjs`, `qml/ports.mjs`, `UsagePanel.qml`,
  `AgentsPanel.qml`, `ProgressPanel.qml`, `JobsPanel.qml`, `QuestionsPanel.qml`, `FilesPanel.qml`, `FileViewer.qml`,
  `PortsPanel.qml`).
- **A helper** opens in its chat's place (`HelperView.qml`, `HelperBox.qml`), from the chat list, the Subagents panel, the
  card of the call that started it, its job, or the pill over the message box: its state, time, tools, tokens, cost and
  model, its brief, its steps as it takes them (from its own file, also while its chat is not open), **Stop** while it
  works, and a box that writes to it alone and keeps its words on this computer over the end of the app; a message wakes one
  that has finished (`omp.cmd.wake_subagent`). Its chat's name at the top, Esc, **Alt+A** and **Alt+←** lead back. Which helpers show, in what order and in what words is the web's
  own (`qml/vendor/helpers.mjs`, made by `tools/helpers-qt.ts`: `tools/helpers.test.ts` says when to run it again).
- **Workbench:** threads two chats share stand in the Workbench of each: the row says **with** the other chat, and at the
  thread's head stand their names (a click opens that chat, × takes it off) and **Share**, which adds one (`ThreadChats.qml`;
  shown when the server has `host.threads-shared`). A thread and each chat's list open where they were left. A thread read
  before asks only for its entries since, and the newest ones are read ahead (`core/src/threads.rs`, `qml/threads.mjs`, held
  to the web's by `tools/threads.test.ts`). Your own words that a chat put under what it posted stand there on cards, as the
  server looked them up (`EntryQuotes.qml`, `host.quotes`), and a press goes to where you said them; what they and the rest of
  whose word counts say is the web's own (`qml/vendor/authority.mjs`, made by `tools/authority-qt.ts`).
- **The questions that wait, one at a time** (`Round.qml`, `RoundDialog.qml`, `RoundQuestion.qml`, `RoundStop.qml`,
  `RoundEnd.qml`), as the web asks them, in a window over the app: from the amber **N questions** over a chat's message
  box, **Answer N questions** on top of its Workbench, and **N questions** at the dashboard's head for every chat's. It is
  offered where the server sorts the questions (`host.question-types`). Its rules are the web's own
  (`qml/vendor/round.mjs`, made by `tools/round-qt.ts`: run it again after `round.ts`, `roundRun.ts`, `keptForms.ts` or
  `confetti.ts` change in `apps/ui`, `tools/round.test.ts` says when); `qml/roundlink.mjs` stands for what they ask of the
  web app around them. An answer goes the way of Workbench's posts (`core/src/outbox.rs`), so it is kept on this computer
  until the server has it, and goes on after a restart of the app. A question that ends while something is written to it
  stays until the reader goes on: the words then go to its thread as a message, or into the thread's reply box when the
  window closes first. A card in a thread does the same with what stood in it (`ThreadAsk.qml`).
- **Resizing:** the chat list's right edge and the side panel's left edge drag to resize them, as the web's splitters;
  the arrow keys move a focused edge, a double click gives the layout's own width back, and the widths
  are kept for the next start (`Edge.qml`, `core/src/kept.rs`).
- **Keys, palette and zoom:** the web app's key table (`qml/keys.mjs`, held to `apps/ui`'s by `tools/keys.test.ts`),
  bound wherever this app has the target; **Ctrl+K** opens the palette over its commands, the folder's files, the
  chats and the models (`Palette.qml`, `qml/palette.mjs`); **Ctrl+/** the keys sheet (`KeysSheet.qml`);
  **Ctrl+=**, **Ctrl+-** and **Ctrl+0** zoom the whole window through the web desktop's levels, kept for the next start
  (`qml/zoom.mjs`).
- **Icons:** the web app's (lucide, as `apps/ui` draws them), at its sizes and in the theme's colours (`Icon.qml`):
  `qml/icons/*.svg`, made from `apps/ui`'s lucide-react by `bun tools/lucide-icons.ts`, which `tools/icons.test.ts` holds
  to it; run it again after lucide-react changes, or to add one (its list, then `build.rs`).
- **Settings** (**Ctrl+,**, the gear by the server's row, or the palette): omp's settings by its tabs, each with how many
  this scope's file changes, the tab's lead and sections, a search over every tab, and **Every folder** / **This
  folder** for where changes go. What only omp's terminal reads is behind one line at its page's end, closed until it is
  pressed (`FoldLine.qml`). Each row's control follows its type (switch, choice, menu, number, text, secret, list,
  JSON, and rows for a table such as which tool may do what: **Add**, a field or choice for each part, ×, **Save**,
  `TableControl.qml`, `qml/tables.mjs`); a change is written at once, and a changed row has a dot and **Reset**
  (`SettingsSheet.qml`, `SettingRow.qml`, `qml/settings.mjs`, `core/src/config.rs`). The Providers tab opens, as the web's, with sign-in to
  omp's providers (through the open chat, `SignInSection.qml`) and omp's saved secrets: each by name with the
  placeholder a chat sees, **Copy**, **Show**, **Copy placeholder**, **Remove**, and **Add a secret** (`SavedSecrets.qml`;
  a value comes from the server only when asked, one at a time). The Tools tab opens with omp's MCP servers: yours
  and the folder's, each with how omp reaches it, its state in the open chat, an on/off switch, **Test**, **Sign in
  again**, **Edit** and **Remove**, servers omp found in other apps' settings (on/off only), and **Add a server** with a
  form or JSON as MCP pages publish it (`McpServers.qml`, `McpEditor.qml`, `qml/mcp.mjs`, held to the web's
  `mcpForm.ts` cases by `tools/mcp.test.ts`). The settings list is
  `data/omp-settings.json`, a copy of `apps/ui/src/settings/omp-settings.json` (the Qt build has only this folder):
  `tools/settings.test.ts` fails until it is copied again after omp's list changes.
- **Settings → App**, the first tab (the web's App page): **omp-app** (the server's release and this app's, a newer
  release with **Update server** after a question, its download and install, **Go back**, **Look for a newer
  release**, this app's own update), **Look** (every device's look, kept by the server, or **This device**'s own,
  kept on this computer; light, dark or the system's; the style; the dark and the light themes, each behind a line
  that names the one in use, as cards in their own colours; Group tool calls), **What needs your yes** (what chats and agents
  ask you about first, one a line; `YourYesSection.qml`, shown when the server has `host.your-yes`), **Voice input** (transcription servers, language, words to recognise, and the server's kept recordings),
  **Notifications** (this app's own, the devices the server sends pushes to, and Bark), **Server** (the one it is
  connected to, this computer's own, another by address and code), **omp** (the release the chats run on; where a job
  updates omp at night, its switch, how often, the install hour on a clock, **Update now** and what the job
  did), **Search by meaning** (on or off, the embedding service, **Test**, how far the index is), **Devices**
  (requests to Allow or Deny, each with where it comes from, the devices paired, each with the omp-app it runs and what brings the newest, Rename
  and Remove, one whose words do not count as yours yet with **It is mine** on a device that counts, **Pair a new device**: a code to scan, in whose place the device that scanned it then asks to be let in, or one
  to type), **Sharing**, **Debug log** (saved to Downloads) and the **Keys** (`AppVersionSection.qml`, `LookSection.qml`,
  `ThemesSection.qml`, `GroupToolsSection.qml`,
  `NotificationsSection.qml`, `ServerSection.qml`, `OmpSection.qml`, `MeaningSection.qml`, `DevicesSection.qml`, `ShowCode.qml`,
  `SharingSection.qml`, `DebugLogSection.qml`, `KeyList.qml`; their words in `qml/omp.mjs`, `qml/appwords.mjs` and
  `qml/look.mjs`, held to the web's by `tools/omp.test.ts`, `tools/appwords.test.ts` and `tools/look.test.ts`; the
  look kept here by `core/src/kept.rs`, the QR code from `core/src/qr.rs`).
- **Your words** (`WordsNotice.qml`): a notice says when what the server checks your own words with is another than this
  computer saw first (`host.quotes`, asked once for each link, after the rest). **I set it up anew** knows the new one from
  then on, kept for each server in `words-marks.json` (`core/src/kept.rs`); **Dismiss** puts it away for this run.
- **Models** (**Alt+M**, **Roles and models…** at the model menu's foot and in Settings → Model, or the palette):
  omp's model panel through the open chat, as the web's. **Roles**: every role (default, slow, smol, …, then the other
  kinds) with its model and thinking level; a picked role's models, its levels and **Clear role** (X), its model's
  compaction limit (K) with omp's line for what is typed, and its fallbacks in order; presets (**Save as…**, a switch,
  **Delete**), **New role…**, and **Project** / **Global** where omp keeps roles per project. **Models**: Recent, All
  models and each provider (those not signed in sign in from here), by kind and search, and a picked model's role
  chips, which give it the role or clear it (`ModelsDialog.qml`, `ModelBrowser.qml`, `qml/hub.mjs`, held to the web's
  `hub.ts` by `tools/hub.test.ts`). The Web search role shows omp's search engines instead (also from **Search
  engines…** under sign-in in Settings → Providers): the order a search tries them in, each engine by standing with
  where its key comes from, and, opened, its key (masked, saved in omp's store through the chat), its sign-in, a test
  search and its place in the order (`SearchEngines.qml`, `SearchEngineRow.qml`, `qml/search.mjs`, held to the web's
  `search.ts` by `tools/search.test.ts`).
- **The app's log:** every message of Qt and QML goes to `~/.local/state/omp-desktop/app.log` as well as stderr
  (`cpp/applog.cpp`, set first thing in `main`; the file before it kept as `app.log.1` from 1 MiB). Each new QML or
  JavaScript error goes to the server's log within seconds, once a run (`reportClientError`), and **Send the app's
  log** (the server's ⋯ menu, or the palette) hands the log's end to the server, which keeps it beside its own log
  (`reportClientLog`) and says the file's name.

## Checks

- `cargo test` in `core/`: the core's tests (`core/tests/`). Their fixtures (`core/tests/fixtures/*.json`) are made by
  the `.ts` beside each from the web app's own code, so the Rust core is held to what the web app shows for the same
  chat. `live.rs` and `live_chat.rs` run against a real server only with `OMP_LIVE_ORIGIN` and `OMP_LIVE_CODE` (a code
  from `omp-app pair`) set, and are skipped otherwise.
- `bun test tools/` here: the QML's `.mjs` logic and the themes.
- `tests/ui/`: the built `.deb` on a clean Ubuntu 26.04 in a container, each script's header giving its `docker run`
  line. `pair-and-list.sh` pairs with a throwaway server on its fake model, sends a message and follows the reply, and
  checks the chat list after a restart; `local-server.sh` checks **Use this computer's server**. Both write
  screenshots to the folder given.
