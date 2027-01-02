# The iPhone app (React Native)

The omp app as a native iPhone app, built with Expo and React Native. It talks to an omp app server over the same
WebSocket ports as the web app (`@omp-app/client`, `@omp-app/contracts`); it has no server of its own.

## Building and installing

`.github/workflows/native.yml` builds it on GitHub's macOS runners, with no Apple account and no signing key: two
unsigned device `.ipa` files of one build (`omp-native.ipa` with the widget, for iloader and SideStore;
`omp-native-watch.ipa` with the Apple Watch app as well, for WatchBridge, since SideStore cannot install a watch app),
and the same app for the iOS simulator, driven through the checks of [`scripts/sim-check.ts`](scripts/sim-check.ts)
against a throwaway server. The `.ipa` is signed when it is installed, with iloader or SideStore on your own computer
and phone.

Replies' math (`$…$` and `$$…$$`) is drawn natively by the markdown library's RaTeX (`"enriched-markdown"` in
`package.json`, `enableMath`). Its library downloads RaTeX in a postinstall that Bun does not run, so a build runs
[`scripts/math-assets.ts`](scripts/math-assets.ts) after `bun install`; without it the iOS build stops.

The app pairs with a server as any device does: open it, give the server's address and a one-time code from
`omp-app pair` (or from a device already paired). Its key is kept in the Keychain.

## Updates over the air

A new `.ipa` is needed only when the app's native side changes. Its JavaScript is updated over the air from the
server it is paired with:

```sh
bun apps/native/scripts/publish-update.ts --ipa <the installed build's .ipa> [--data <server data folder>]
```

- Run it on the server's computer. It writes the update into `app-updates/<runtime version>/<published at>/` in the
  server's data folder (`--data`, else `OMP_APP_DATA_DIR`, else `~/.omp/agent/app`), keeps the newest five per
  runtime version, and logs each publish in `app-updates/publish.log`.
- The runtime version is a fingerprint of the native side. It must equal the installed `.ipa`'s, or the phone never
  takes the update; the script checks and stops when they differ. The `scripts` of `package.json` count in it: they stay
  as they are until the next `.ipa`.
- The server signs each manifest when it serves it, with `app-updates/signing/private-key.pem`, and sends the bundle
  and assets gzipped to a phone that accepts it.
- The phone looks at launch, and again when it comes back to the front (at most every ten minutes). An update found
  while the app is open is offered in a banner under the top bar (**Download** or **Later**: offered again at the next
  start), unless Settings → App → About and updates → **Download updates automatically** is on (off by default; then it
  downloads quietly, also in the background check). `expo-updates` never looks by itself (`checkAutomatically: NEVER`;
  a native setting, so it changes only with a new `.ipa`). While an update downloads the banner shows
  its bar, then **Restart** (or **Later**: it runs from the next start). Settings → App → About and updates has the same
  (**Check for updates**, which downloads what it finds, and **Restart**). A look that fails (iOS froze a
  download when the phone locked, a slow connection) is tried again on the next return after a minute.

The **server's** own update (Settings → App → About and updates, **Update** beside the server) is followed through its restart
(`src/serverUpdate.ts`): the download with its share, the install, the server gone, and the server back on the new
release, or why it did not install. The banner under the top bar shows it over every other screen, also for an update
begun on another device and after iOS ended the app meanwhile. The phone offers no new server release by itself: Settings
→ App says when there is one.

## The widget and the Apple Watch app

- **The widget** (Home and Lock Screen) shows what waits on you in Workbench: the threads with questions first, then
  the newest. A tap opens that thread over its chat (`ompapp-native://thread/<id>?chat=<chat>`).
- **The watch app** shows the same and answers a thread's questions; it has no key of its own, and each request goes
  through the iPhone app, which iOS wakes in the background for it.
- **How:** the app's native side (`modules/glance`, `GlanceRelay.swift`) reads the paired server with the app's key
  whenever the app comes to the front, Workbench changes while it is open, or the watch asks, and keeps the result in
  the App Group the widget reads (`group.` and the installed bundle id). The widget's and the watch's code, and what
  they share (GlanceKit), are in `glance/` and `modules/glance/ios/GlanceKit`; `scripts/glance-targets.rb` adds their
  targets to the Xcode project Expo makes.
- Both come with a new `.ipa` (a change of the native side); the JavaScript updates over the air as before.

## What is different from the web app

- **The right panel's modules:** Progress, Workbench, Agents, Files, Jobs, Usage, Questions, Ports, Browser and
  Agent access. The first four in your order sit in the tab bar at the panel's foot; **More** holds the rest and
  **Edit**, one list of every module with handles to drag and Move up/Move down. Holding a tab in the bar also opens
  Edit. The order is kept on the phone.
- **Sharing by link:** an HTML file has **Share as page** in the bar over it, and the dashboard's Statistics have
  **Show omp's statistics**; both then show **Open** (in Safari), **Copy link** and **Stop sharing** (`src/pageShares.ts`,
  `src/SharedRow.tsx`). A link works once, within a minute. **Share** on a file hands over the file itself.
- **Previews:** iOS shows a PDF, a document of Word, PowerPoint, Excel, Pages, Numbers or Keynote, a camera's picture,
  sound and video by itself, as Safari does (`src/Preview.tsx`). It shows one from a file, so each comes to the phone
  whole first (`src/previews.ts`): at once up to 16 MB, a longer one with **Show**, up to 100 MB. The last twelve stay
  in the cache. A link in a document opens outside the app. OpenDocument, which iOS does not draw, comes as the pages
  the server makes of it. The app draws the others itself, beside their source (`src/phoneViewer.ts` says which):
  tables (`TablePane.tsx`), notebooks (`NotebookPane.tsx`), JSON that folds (`JsonPane.tsx`), what is in an archive
  (`ArchivePane.tsx`); a web page and an SVG are in a page of ours, where they reach nothing of the app
  (`FramedPage.tsx`, `src/framed.ts`).
- **Pictures in text:** a picture of the chat's folder that a reply, a thread or a note names by its path, alone on its
  line (`![The new page](docs/look.png)`), shows in the text (`src/PictureView.tsx`); a tap opens its file. It comes over
  a connection of its own and stays on the phone, so it is there at once the next time. A picture from elsewhere, or one
  inside a sentence, is a link, as on the web: no address in a reply is fetched by itself.
- **The message box** is one (`src/MessageBox.tsx`): the card with its photos and files, voice, the panels in the
  keyboard's place and their keys. A chat's (`src/Composer.tsx`) adds what only a chat has: the model, plan mode, `/`
  commands, Pause and Stop, the queue. A thread's and Workbench's (`src/ThreadBox.tsx`) hold what the server takes (8
  pictures, 10 MB) and put files into the folder of the chat that gets them (`src/threadMessage.ts`; a server without
  `host.chat-folder` gets no files). A subagent's (`src/HelperScreen.tsx`) takes words, typed or said, and wakes one that
  has finished.
- **Side swipes:** the chats list comes from the left and the details panel from the right, each shut the way it
  came; the details panel only from a swipe that starts at the screen's right edge (32 pt). For each, the whole path
  decides, not its first points: a touch that goes flatter than about 42° is a swipe, steeper is the list's scroll, so a
  thumb that curls a little up or down at its start still swipes, and so does a quick one with a slant. Once the chat
  scrolls, a sideways run of about 60 pt that stays level still opens the side it goes to, and the chat stops under the
  finger (`src/sideSwipe.ts`, `src/sideSwipeScroll.tsx`). A row's own swipe goes by the same angle, but takes a touch or
  gives it up at once, never waits undecided: iOS starts no swipe beside one that waits unless the two are linked. Those
  in a list and the one that shuts what the list stands in are (`ShutSwipeContext`), and that one stays out of a touch a
  row has. The callbacks of a swipe are worklets, as one that is none has the whole swipe wait for JavaScript
  (`test/gestures.test.ts`).
- **Row actions:** a chat row in the chats list opens on Pin and Delete with a swipe to the right (the list itself
  shuts with a swipe to the left); a Workbench row opens on Pin and Close with a swipe to the left (`src/SwipeRow.tsx`).
- **Voice input:** recordings are cut into parts as the microphone hears them; Done waits for the text and puts it in the box, Send now sends it, failed parts can be retried, and an iOS background stop leaves the recording resumable. **Recent recordings** plays any device's recordings (`src/voicePlayer.ts`): fetched once into the cache, and on with the phone locked. The web's **Attach audio** is not there.
- **Staying connected:** left, the app goes on for the time chosen in Settings → App → Stay connected (10 minutes unless
  changed; Off, 30 minutes, Always), so a return finds its link open and its chats current (`src/stayConnected.ts`). iOS
  freezes an app a few seconds after it leaves the screen unless it plays audio, so it plays silence beside whatever else
  plays. Its link rests meanwhile (`A0.app.restLink`): chats open in it are still pushed about, and the server's beats
  come every 45 seconds. The chats that grow while others are on screen are kept current in one read, every 15 seconds in
  front and every minute behind (`src/chatRefresh.ts`). Each return is an `app-stay` line in the server's log
  (`went_on`, `link_open`, `away_s`): no simulator freezes an app, so a real phone's lines are what says that it works.
- **The background check:** now and then (iOS decides when; at the earliest every 15 minutes) iOS wakes the app. It
  asks the server which chats run and shows a notification for each chat that started waiting for you or ended its
  turn since the last check; a tap opens the chat. A server that sends notifications through Bark already reaches the
  phone, so the check then shows nothing. The same wake downloads a waiting update when updates download by themselves.
- **Errors in the server's log:** JavaScript errors, unhandled rejections, `console.error`/`console.warn` and failed
  update looks go to the server's debug log as `client.error` lines (page `ios-app`). A native crash ends the app
  before it can say anything, so a flight recorder on the phone keeps the app's last actions; a launch that finds the
  app ended while in front reports it with the recording. Reports wait on the phone until it reaches the server.
- **Tours and What's new:** the phone's own tours (`src/tours/tours.ts`) point at parts wrapped in `TourTarget`; the
  web's point at its page, so What's new only names them. What's new shows by itself once at launch, the first time
  and after an update, from what the phone keeps in `whats-new.json` ([Tours and What's new](../../docs/using.md#tours-and-whats-new)).

## A wide window (an iPad)

From 700 pt on the window has columns, by its width and never by the device (`src/layout.ts`); under that, as in a narrow
half beside another app, it is the iPhone's one screen.

- **The chat list** at the left, 280 pt: hidden by the button at its head, shown by the one at the left of the chat's bar.
  It starts shown from 1,000 pt and hidden under that; each keeps its own choice.
- **Chats** in the middle, one to three of at least 360 pt (`src/chatPanes.ts`). A tap in the list opens a chat in the
  window in front, or brings it to the front where it is open already; **Open beside**, in the menu of a touch-and-hold,
  opens it next to the others. The chat touched last is in front, with the accent's line under its header. A line between
  two is dragged to share the width.
- **The side panel** at the right, the details of the chat in front (`src/SidePanel.tsx`), opened and shut by the chat's
  Details button; its edge is dragged between 320 and 520 pt.
- What does not fit after turning is hidden, not closed, and comes back with the room. The keyboard lifts only the box being
  typed in (`src/KeyboardArea.tsx`). The chats, their order and widths, and the columns are kept for the next start.

## Checks

From `apps/native`:

```sh
bun run typecheck
BUN_JSC_numberOfGCMarkers=1 bun run test
```

(With one thread for Bun's memory clean-up the tests take half the time, and a tenth of the processor's.)
