# The iPhone app

omp app for the iPhone and the iPad (#112): a native app ([apps/native](../apps/native/README.md)), connected to your
server. It keeps its pairing in the iPhone's Keychain and your chats on the phone, so they show at once, as you left them
(also what you sent last and a reply that was still being written, when iOS ended the app meanwhile), and it is
installed and kept signed from a Linux or Windows computer with a free Apple ID: no Mac and no paid Apple account. The
Home Screen web app stays as it is, as a fallback.

You need: an iPhone with iOS 16.4 or later, a computer (Linux or Windows), a USB cable, and an Apple ID (a separate one
just for this is best: apps signed by a free Apple ID belong to it, and a free ID signs at most 3 apps on a phone,
SideStore included).

The app is built by GitHub (`.github/workflows/release.yml`) as an unsigned `.ipa`, attached to each release as
`omp-app_<version>.ipa` with its `.sha256`; your computer or your phone signs
it when it installs it. A free signature lasts 7 days, and SideStore on the phone renews it. The app carries a Home and
Lock Screen widget; `omp-app-watch_<version>.ipa`, the same app with an Apple Watch app in it, is for the watch.

## How do I install it the first time?

Once, on the computer and the phone:

1. **Computer (Linux):** install `usbmuxd` (`sudo apt install usbmuxd`), download the iloader AppImage for your computer
   from [iloader's releases](https://github.com/nab138/iloader/releases/latest), make it runnable (`chmod +x`) and start
   it. On Windows, iloader's installer from the same page. ([SideStore prerequisites](https://docs.sidestore.io/docs/installation/prerequisites))
2. **iPhone:** set a passcode if it has none. Connect it to the computer by USB and tap **Trust** (then the passcode).
3. In iloader: sign in with the Apple ID, then **Install SideStore**. ([iloader](https://github.com/nab138/iloader))
4. **iPhone:** Settings → Privacy & Security → **Developer Mode** (at the bottom, under Security) → on; the phone
   restarts; tap **Turn On** and enter the passcode. The switch shows only once the phone was paired with a computer or
   has a developer-signed app, so after steps 2 and 3, not before; if it is still missing, unplug and replug the cable,
   or open SideStore once. ([Apple: Enabling Developer Mode](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device))
5. **iPhone:** install **LocalDevVPN** from the App Store, open it and connect it (allow its VPN configuration). Then
   Settings → General → VPN & Device Management → your Apple ID → **Trust**.
6. Open SideStore, sign in with the same Apple ID, and refresh SideStore once before anything else.
   ([SideStore FAQ](https://docs.sidestore.io/docs/faq))
7. Download `omp-app_<version>.ipa` from the newest release (use the same version as your server's, shown in Settings →
   App), and in iloader **Import any IPA** and pick it. The app appears on the phone as **omp app**.

## How do I pair it with my server?

1. On a computer or phone where the app is open: Settings → App → Devices → **Pair a new device**. It shows a QR code.
2. Open omp app on the iPhone, tap **Scan a code** and point it at the QR code. The first time, iOS asks whether the app
   may use the camera.
3. The iPhone names the server it is about to pair with: tap **Pair**. Both screens show the same 6 digits; press
   **Allow** on the other one.

**Without the camera:** on the iPhone, type your server's address (as you open it in a browser, for example
`https://your-computer.your-tailnet.ts.net`). Then tap **Enter a code instead** and type the code that **Type a code
instead** shows on the other screen. Or tap **Ask a paired device** and allow the iPhone on a device already paired that
shows the same 6 digits. An app installed from a file older than December 27, 2026 has only these two ways.

The app keeps the address and its key in the iPhone's Keychain: it reopens without pairing again, also after a
refresh or an update. Once you remove it in Settings → App → Devices on the server, it has to pair again.

**Another server:** the app opens one server. **Forget server** in Settings → App ends the pairing, on the phone and on
the server, and the app asks for an address again. What the phone keeps of the server's chats goes from it, the widget's
list too, and so does what you typed and did not send. When the server cannot be reached, remove the iPhone in its
Devices too; the app says so.

## What works differently in the app?

- **Chats are kept on the phone:** the newest messages of your chats and the older parts you read. A chat opens at once
  from them and catches up behind, on a poor connection too.
- **The chat list and the details** come in from the sides: the list with a swipe from the left, the details (the web
  app's side panel) with one that starts at the screen's right edge. The first four parts of the details sit in the bar at
  their foot; **More** holds the rest, and **Edit** orders them.
- **A chat's helpers** (omp's subagents) stand under it in the list: the arrow at the end of its row unfolds them, and one
  opens as a screen of its own, with its log, **Stop** and a box to write to it ([Using it](using.md#subagents)).
- **A row opens on its actions with a swipe:** a chat's on Pin and Delete (to the right), a Workbench thread's on Pin and
  Close (to the left).
- **On an iPad, or in any window at least 700 pt wide,** the chat list, one to three chats and the details of the chat in
  front stand side by side. **Open beside**, in the menu of a touch-and-hold on a chat, puts it next to the others; the
  lines between them are dragged. What does not fit after turning the iPad is hidden, not closed. Settings has its sections
  at the left and the chosen one at the right; where that needs more room, it covers the details, then the chat list, until
  you go back.
- **The keyboard goes** when you tap the text above it, pull that text down onto the message box, or swipe down over the
  box's own keys. While it is up a small key stands over the box at the right, which closes it, too; forms and sheets have
  the same key over the keyboard, and close it as you scroll. What you typed stays.
- **After you leave it** the app stays connected for 10 minutes, so coming back finds your chats current. Settings → App →
  **Stay connected** has Off, 10 min, 30 min and Always. iOS stops an app a few seconds after it leaves the screen unless
  it plays sound, so the app plays silence for that time.
- **Notifications:** now and then (iOS decides when, at the earliest every 15 minutes) the app looks at the server and
  shows one for each chat that began waiting for you or ended its turn. To get them at once, use
  [Bark](devices.md#notifications-through-bark). When they reach this iPhone already, through Bark or through the web app
  on its Home Screen, the app shows none of its own.
- **A file** you take out of the app goes to the iPhone's share sheet: Save to Files, AirDrop, or another app.
- **Links** to other sites open in your browser.
- **The microphone, the camera and your photos** are asked for the first time you use each.

## The widget

The widget shows what waits on you in Workbench: how many questions wait, then your open threads (those with questions
first, then the newest), each with its kind's colour and its progress. Long-press the Home Screen → **Edit** → **Add
Widget** → **omp app**:

- **Small:** the count and the newest thread.
- **Medium:** the count and three threads.
- **Large:** the count, the first waiting question, and six threads.
- **Lock Screen:** a round one with the count, or a line with the count and the first question.

A tap opens omp app at that thread, in its chat's Workbench. The widget is as new as the app's last look at the server:
the app looks whenever it opens and whenever Workbench changes while it is open; iOS redraws the widget about every 15
to 60 minutes on its own. The line at the bottom says when ("as of 5 min ago"), orange once it is more than 6 hours old.
"Open omp app once" means it has nothing yet: open the app, paired, and it fills in. If it stays like that after the
app was open (the app and its widget could not share their folder after a renewal), install the `.ipa` again with
iloader (unverified: seen only in the simulator so far).

## The Apple Watch app

omp on the watch: questions waiting on you, with their options as buttons or an answer you say or scribble (an ask of
several questions goes to its chat once each has its answer, as on the page); **Ask the main chat** for something new
(it opens a question thread for the main chat, as Workbench's message box does); your open threads, each with its
latest words and progress, **Write in it**, and **Close thread** or **Reopen**.

The watch has no key of its own: it asks the iPhone app, which does it on your server and sends back what is new. So
the iPhone must be near (Bluetooth or the same Wi-Fi), with omp app installed and paired; it need not be open, iOS wakes
it. Without the iPhone the watch shows what it last had and says "iPhone not reachable".

SideStore cannot install watch apps. Install it with **WatchBridge**, a version of iloader that can
([WatchBridge](https://github.com/AdminZachary/WatchBridge), unverified on a real watch):

1. Watch: Settings → Privacy & Security → **Developer Mode** → on (it shows once the iPhone was connected to a
   computer for development, as in the install steps above); the watch restarts; confirm.
2. Computer: install WatchBridge from its releases (a `.deb` on Linux), connect the iPhone by USB, sign in with the
   same Apple ID.
3. Install `omp-app-watch_<version>.ipa` (the newest release, as your server's version). It replaces omp app on the
   iPhone, with its pairing kept, and puts omp on the watch.

Renew it from the computer with WatchBridge every 7 days, as SideStore cannot. The watch app, the iPhone app and the
widget use 3 of the 10 App IDs a free Apple ID may make in 7 days.

## How does it stay current with my server?

Over the air. A new `.ipa` is needed only when the app's native part changes; new features and fixes come as an update
from the server the phone is paired with, once one is published there.

- **Publishing,** on the server's own computer, from a checkout of the code:
  `bun apps/native/scripts/publish-update.ts --ipa <the .ipa installed on the phone>`. The script stops when the update
  does not fit that build: install the newer `.ipa` then. The server signs each update, and the app refuses one that is
  not signed with the key it was built for ([apps/native](../apps/native/README.md#updates-over-the-air)). Where nobody
  publishes, install the `.ipa` of each release you update the server to.
- **On the phone:** the app looks when it starts and when it comes back to the front (at most every ten minutes). A banner
  offers what it finds: **Download** or **Later**, then its bar, then **Restart** (or **Later**: it runs from the next
  start). Settings → App → This app says which update runs and has **Check for updates**, **Restart to update** and
  **Download updates automatically** (off at first).
- **A download is small:** the phone gets only what differs from the update it runs, some hundred KB, where the server
  has that.
- **An update that does not start** is left again, and the server offers that phone the one before it.
- **A look or download that fails** (the phone was locked, a slow connection) is tried again when you come back to the app
  after a minute.

## How do I update it to a new build?

Install the new `omp-app_<version>.ipa` with the **same Apple ID** (iloader's **Import any IPA**, or in SideStore **+** and the
file): it replaces the app and keeps its pairing and drafts. With another Apple ID it would be another app, with its own
empty data. A new build starts as it was built, then takes the newest update your server has for it, as above.

## How do I renew its signature every 7 days?

On the iPhone, on Wi-Fi with LocalDevVPN connected: SideStore → My Apps → **Refresh All**. Do it before the 7 days run
out (the date shows in SideStore). SideStore can also refresh in the background, but do not rely on it alone
(unverified).

## What if it expired?

- **The app will not open, SideStore does:** refresh it in SideStore as above.
- **SideStore will not open either:** connect the phone to the computer, open iloader, sign in with the same Apple ID
  and install SideStore again over itself, then refresh; the app's data stays when it is renewed with the same Apple ID.
  ([SideStore issue 1790 guide](https://github.com/SideStore/SideStore/issues/1790))
- **SideStore reports error 1414:** check Wi-Fi and LocalDevVPN, then replace its pairing file in iloader.
  ([SideStore error codes](https://docs.sidestore.io/docs/troubleshooting/error-codes))
- **Apple sign-in fails in iloader or SideStore:** try again later or pick another anisette server in SideStore's
  settings; this happens on Apple's side now and then (unverified community steps).

## How do I remove it?

Delete omp app from the Home Screen, and remove the device in Settings → App → Devices on the server, which ends its
key. iloader's revoke frees the Apple ID's slots; App IDs cannot be deleted and run out on their own after 7 days.

## What the free signature cannot do

A free Apple ID gives the app no push notifications and no iCloud
([Apple's capabilities by membership](https://developer.apple.com/help/account/reference/supported-capabilities-ios/)):
notifications come through Bark or the app's own looks (above), and the app catches up whenever it is opened. TestFlight
(Apple Developer Program, $99 a year) would remove
the 7-day refresh; it is not needed.
