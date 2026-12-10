# The iPhone app

omp app for the iPhone (#112): the app's own pages inside a native app, connected to your server. It starts from the
phone without loading the pages from the server, keeps its pairing in the iPhone's Keychain, and is installed and kept
signed from a Linux or Windows computer with a free Apple ID: no Mac and no paid Apple account. The Home Screen web app
stays as it is, as a fallback.

You need: an iPhone with iOS 15 or later, a computer (Linux or Windows), a USB cable, and an Apple ID (a separate one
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

1. On a computer where the app is open: Settings → App → Devices → **Pair a new device**. It shows a one-time code and
   a link.
2. Open omp app on the iPhone. Enter your server's address (as you open it in a browser, for example
   `https://your-computer.your-tailnet.ts.net`) and the code, then **Pair**. Pasting the whole link fills in both. Or
   **Ask to pair** and allow the request on a paired device.

The app keeps the address and its key in the iPhone's Keychain: it reopens without pairing again, also after a
refresh or an update. Removing it in Settings → App → Devices signs it out at once: the app says "This iPhone is no
longer paired with the server." with **Pair again**, which opens pairing with the address filled in. If the iPhone
cannot keep the key, the pairing screen says so (the code is used up by then): pair again with a new code.

**Another server:** the app opens one server. Settings → App → Server shows it and has **Pair with another server**;
remove the iPhone in the first server's Devices too.

## What works differently in the app?

- **Files** the app makes (a download, "Open" on a PDF, a tool's image opened full size) go to the iPhone's share sheet:
  Save to Files, AirDrop, or another app. The app has no tabs or downloads list.
- **Voice input and photos** ask for the microphone and the camera the first time, as any app does.
- **Links** to other sites open in Safari.
- **The keyboard** has no ▲ ▼ ✓ bar above it, so the chat keeps that room; drag down anywhere outside the box you
  type in (on the chat, say) to put the keyboard away, as in Messages.
- **The whole screen** is the app's, edge to edge: the chat list starts right under the status bar (the Home Screen
  web app had to leave room there for a blur iOS draws over it).
- **Scrolling and motion** follow the screen's own rate: 120 frames a second on a ProMotion iPhone, where Safari and
  the Home Screen web app stay at 60. (iOS holds a web page at 60; the app lifts that with a setting of WebKit's own
  that only an app outside the App Store may use.)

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

By itself. The app is installed with the pages of its release, and your server's pages change with every server
update. Each time the app connects, it compares its pages with the server's (`/app-pages.json` lists every file of the
server's pages with its SHA-256). When they differ it downloads the server's pages in the background, checks each file,
and shows "The app was updated. Reload to use the new version."; **Reload** opens them, back on the chat you had open,
and the app keeps opening them after that. Nothing is downloaded when they are the same.

So a new `.ipa` is needed only when the app's native part changes; new features and fixes in the pages arrive this way.

- **Pages that need a newer app** (they call something the installed app's native part does not have) are not taken:
  the banner says "The server has newer pages than this app, which could not take them" with the reason. Install the
  newest `omp-app_<version>.ipa` then.
- **Pages that fail to start** within 30 seconds of the app on screen go back to the pages it was installed with. Time
  the app spends in the background (switched away, screen locked) does not count. A build is offered a second time;
  failing again, it is not taken, and the banner says it "did not start in this app".
- **A download that fails** (a file that did not arrive, the server restarting for a release) says nothing: the app
  tries again at its next look.
- **The banner goes** once a later look finds nothing wrong (the server's pages are the app's own again, say).
- **Every look's result** goes to the server's log (a `trace` line with `pages-update` and what happened), so a phone
  that keeps its old pages shows why.
- **A server older than this** lists no pages; the app keeps its own.

## How do I update it to a new build?

Install the new `omp-app_<version>.ipa` with the **same Apple ID** (iloader's **Import any IPA**, or in SideStore **+** and the
file): it replaces the app and keeps its pairing and drafts. With another Apple ID it would be another app, with its own
empty data. A new build opens its own pages first, then takes the server's as above. Only a change to the app's native
part needs a new build; the release notes say when.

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
the app reconnects and catches up whenever it is opened. TestFlight (Apple Developer Program, $99 a year) would remove
the 7-day refresh; it is not needed.
