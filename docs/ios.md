# The iPhone app

omp app for the iPhone and the iPad shows your server's chats in an app of its own. It keeps them on the phone, so they show at once as you left them, also what you sent last and a reply that was still being written. You install it with a free Apple ID from a Linux or Windows computer: no Mac and no paid Apple account.

It is not in the App Store. Apple lets you put an app like this on your own phone with your own Apple ID, and that lasts 7 days at a time; SideStore, a small app on the phone, [renews it](#how-do-i-renew-its-signature-every-7-days) with one tap. If that is too much for you, [put the web app on the Home Screen](devices.md#how-do-i-put-the-app-on-an-iphone-or-ipad-home-screen) instead: that needs nothing of what follows.

## What do I need?

- omp app running on your computer or server, and an HTTPS address for it that the phone reaches ([Other devices](devices.md#the-shortest-way-your-phone-with-tailscale), steps 1 to 3).
- An iPhone or iPad with iOS 16.4 or newer and a passcode, on Wi-Fi.
- A computer with Linux or Windows (64-bit), and a USB cable. Only the first time.
- An Apple ID. The one you have will do; one made for this alone is safer. Use the same one in every step. A free one signs at most 3 apps on a phone, SideStore included.

## How do I install it the first time?

Take half an hour. Steps 1 to 3 are on the computer, the rest on the phone.

iOS runs one VPN at a time, and two are of use here, at different moments:

| While you | Turn on |
|---|---|
| install or renew with SideStore (steps 6 to 9, and once a week) | WireGuard |
| use omp app, when its address is a Tailscale one | Tailscale |

**Step 1. Get iloader onto the computer.** It is the program that puts SideStore on the phone. On Ubuntu or Debian:

```bash
wget -O iloader.deb https://github.com/nab138/iloader/releases/latest/download/iloader-linux-amd64.deb
sudo apt install usbmuxd ./iloader.deb
```

On Windows, install [iTunes from Apple](https://www.apple.com/itunes/download/win64) first, then [iloader's installer](https://github.com/nab138/iloader/releases/latest/download/iloader-windows-x64.msi). For other systems see [SideStore's page](https://docs.sidestore.io/docs/installation/prerequisites).

**Step 2. Connect the phone.** Use the cable, and unlock the phone. Tap **Trust** when it asks, and enter the passcode. If it does not ask, take the cable off and on with the phone unlocked; some cables only charge, then try another.

**Step 3. Install SideStore.** Open iloader. Sign in with your Apple ID; Apple sends a code to your other devices or as a message. Choose your phone under "iDevice", then press **SideStore (Stable)** under "Installers". Wait for "SideStore Installed!". From here on you can take the cable off.

**Step 4. Trust your Apple ID on the phone.** Settings → General → VPN & Device Management → your Apple ID → Trust. From iOS 18 on the button says "Allow & Restart", and the phone restarts.

**Step 5. Turn on Developer Mode.** Settings → Privacy & Security → **Developer Mode**, at the very bottom. The phone restarts; then tap **Turn On** and enter the passcode. The switch is there only after step 3. ([Apple's page about it](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device))

**Step 6. Set up WireGuard.** SideStore needs a VPN that leads from the phone back to itself; nothing goes out through it.

1. Install [WireGuard](https://apps.apple.com/app/wireguard/id1441195209) from the App Store.
2. Open [this file](https://github.com/SideStore/SideStore/releases/download/0.3.1/SideStore.conf) in Safari on the phone and tap Download.
3. In WireGuard tap +, then "Create from file or archive", and choose `SideStore.conf`. (Files you download in Safari lie under Browse → Downloads, in iCloud Drive or On My iPhone.) Allow the VPN configuration.
4. Turn the switch beside SideStore on, and leave it on until step 9 is done. Tailscale goes off by itself meanwhile.

The file is the one that [SideStore's own guide](https://docs.sidestore.io/docs/installation/prerequisites) gives; the number in its address need not be that of your SideStore.

(LocalDevVPN, which older guides name, is no longer in the App Store. If you have it still, turn it on instead, and skip this step and the next.)

**Step 7. Let SideStore use it.** Open SideStore, and allow it the local network when it asks. Tap Settings at the foot of SideStore, scroll to User Customizations, turn on "EMProxy (WireGuard) Server", tap "Restart Now", and open SideStore again.

**Step 8. Sign in to SideStore.** That is in its Settings too, with the same Apple ID as in step 3; the Apple ID's e-mail address then stands there. Then open My Apps, at the foot, and tap the button beside SideStore that says how many days are left ("7 DAYS"). If it asks about a certificate, tap "Yes" or "Refresh Now". The phone goes to the Home Screen by itself: that means it worked. Do this before you install anything else.

**Step 9. Install omp app.** In Safari on the phone open the [newest version](https://github.com/BarryTheShen/omp-app-iphone/releases/latest), tap `omp-app_<version>.ipa` (not the one with `watch` in its name) and then Download. In SideStore open My Apps, tap + and choose the file in Downloads. After a minute **omp app** is on the Home Screen.

**Step 10. Turn WireGuard off,** and Tailscale on again when you use it. Then [pair the app](#how-do-i-pair-it-with-my-server).

When a step fails, see [what to do](#what-if-a-step-fails-or-the-app-expired).

## How do I pair it with my server?

1. In a browser, or on a phone, where omp app is open already (the one you set it up with, for example): Settings → App → Devices → **Pair a new device**. It shows a QR code.
2. Open omp app on the iPhone, tap **Scan a code** and point it at the QR code. The first time, iOS asks whether the app
   may use the camera.
3. The iPhone names the server it is about to pair with: tap **Pair**. Both screens show the same 6 digits; press
   **Allow** on the other one.

**Without the camera:** on the iPhone, type your server's address (as you open it in a browser, for example
`https://your-computer.your-tailnet.ts.net`). Then tap **Enter a code instead** and type the code that **Enter a code instead** shows on the other screen. Or tap **Use a paired device** and allow the iPhone on a device already paired that
shows the same 6 digits.

The app keeps the address and its key in the iPhone's Keychain: it reopens without pairing again, also after a
refresh or an update. Once you remove it in Settings → App → Devices on the server, it has to pair again.

**Another server:** the app opens one server. **Remove server** in Settings → App ends the pairing, on the phone and on
the server, and the app asks for an address again. What the phone keeps of the server's chats goes from it, the widget's
list too, and so does what you typed and did not send. When the server cannot be reached, remove the iPhone in its
Devices too; the app says so.

## What works differently in the app?

- **Chats are kept on the phone:** the newest messages of your chats and the older parts you read. A chat opens at once
  from them and catches up behind, on a poor connection too.
- **The chat list and the details** come in from the sides: the list with a swipe from the left, the details (the web
  app's side panel) with one that starts at the screen's right edge. The first four parts of the details sit in the bar at
  their foot; **More** holds the rest, and **Edit** orders them.
- **A chat's subagents** stand under it in the list: the arrow at the end of its row unfolds them, and one
  opens as a screen of its own, with its log, **Stop** and a box to write to it ([Using it](using.md#subagents)).
- **A row opens on its actions with a swipe:** a chat's on Pin and Delete (to the right), a Workbench thread's on Pin and
  Close (to the left).
- **On an iPad, or in any window that is wide enough,** the chat list, one to three chats and the details of the chat in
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
app was open, install the newest `.ipa` again (step 9 above).

## The Apple Watch app

omp on the watch: questions waiting on you, with their options as buttons or an answer you say or scribble (an ask of
several questions goes to its chat once each has its answer, as on the page); **Ask the main chat** for something new
(it opens a question thread for the main chat, as Workbench's message box does); your open threads, each with its
latest words and progress, **Write in it**, and **Close thread** or **Reopen**.

The watch has no key of its own: it asks the iPhone app, which does it on your server and sends back what is new. So
the iPhone must be near (Bluetooth or the same Wi-Fi), with omp app installed and paired; it need not be open, iOS wakes
it. Without the iPhone the watch shows what it last had and says "iPhone not reachable".

SideStore cannot install watch apps. [WatchBridge](https://github.com/AdminZachary/WatchBridge), a version of iloader, can. We have not tried it on a real watch:

1. Watch: Settings → Privacy & Security → **Developer Mode** → on (it shows once the iPhone was connected to a
   computer for development, as in the install steps above); the watch restarts; confirm.
2. Computer: install WatchBridge from its releases (a `.deb` on Linux), connect the iPhone by USB, sign in with the
   same Apple ID.
3. Install `omp-app-watch_<version>.ipa` from the [newest version](https://github.com/BarryTheShen/omp-app-iphone/releases/latest).
   It replaces omp app on the iPhone, with its pairing kept, and puts omp on the watch.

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
  start). Settings → App → About and updates says which update runs and has **Check for updates** (for this
  app, the server and omp at once), **Restart** and **Download updates automatically** (off at first).
- **A download is small:** the phone gets only what differs from the update it runs, some hundred KB, where the server
  has that.
- **An update that does not start** is left again, and the server offers that phone the one before it.
- **A look or download that fails** (the phone was locked, a slow connection) is tried again when you come back to the app
  after a minute.

## How do I update it to a new build?

Do step 9 of [the install](#how-do-i-install-it-the-first-time) again with the newest `.ipa`, with WireGuard on and the same Apple ID: it replaces the app and keeps its pairing and unsent texts. With another Apple ID it would be another app, with nothing in it. A new build then takes the newest update that your server has for it, as above.

## How do I renew its signature every 7 days?

On the phone, on Wi-Fi:

1. Turn WireGuard on.
2. Open SideStore → My Apps → **Refresh All**, and wait until each app shows 7 days again.
3. Turn WireGuard off, and Tailscale on again when you use it.

Do it before the 7 days are over, best with a weekly reminder; My Apps shows how many are left. When you forgot, the app does not open any more; do the same then, and nothing in it is lost. SideStore can also do it in the background, but do not rely on that.

It renews the apps that were installed with SideStore (step 9). If omp app is missing in My Apps, do step 9 again: it goes over the installed one and keeps its pairing.

## What if a step fails, or the app expired?

- **The app does not open any more, but SideStore does:** the 7 days are over. Renew as above.
- **SideStore does not open either:** connect the phone to the computer and do step 3 again, with the same Apple ID and without deleting anything first. Then renew. The apps keep their data.
- **iloader does not see the phone:** unlock it, take the cable off and on, and tap **Trust**. On Linux, `sudo systemctl restart usbmuxd` may help.
- **Developer Mode is not in the settings:** take the cable off and on, or open SideStore once, and look again.
- **SideStore says error 1414, or that it cannot reach the device:** is Wi-Fi on, WireGuard on, and "EMProxy (WireGuard) Server" on (step 7)? If all are, connect the phone to the computer, and in iloader press "Manage Pairing File", then "Place" beside SideStore. ([SideStore's error codes](https://docs.sidestore.io/docs/troubleshooting/error-codes), [replacing the pairing file](https://docs.sidestore.io/docs/advanced/pairing-file))
- **Signing in to Apple fails:** it goes through a helper server, and those are down now and then. In iloader or SideStore choose another "Anisette" server in the settings and try once more, or wait an hour. Many tries in a row make it worse. ([A longer guide for SideStore](https://github.com/SideStore/SideStore/issues/1790))
- **"omp app" cannot be installed, as there are 3 apps already:** a free Apple ID signs 3. Delete one in SideStore.

## How do I remove it?

Delete omp app from the Home Screen, and remove the device in Settings → App → Devices on the server, which ends its
key. iloader's revoke frees the Apple ID's slots; App IDs cannot be deleted and run out on their own after 7 days.

## What the free signature cannot do

A free Apple ID gives the app no push notifications and no iCloud
([Apple's capabilities by membership](https://developer.apple.com/help/account/reference/supported-capabilities-ios/)):
notifications come through Bark or the app's own looks (above), and the app catches up whenever it is opened. TestFlight
(Apple Developer Program, $99 a year) would remove
the 7-day refresh; it is not needed.
