# The iPhone app

The omp app for iPhone and iPad shows the chats from your server in a separate app. The app keeps the chats on your phone, so they appear at once, as you left them. This includes your last message and a reply that was still being written.

You can install the app from a Linux or Windows computer with a free Apple ID. You do not need a Mac or a paid Apple account.

The app is not in the App Store. Apple lets you install an app like this on your phone with your Apple ID. The installation lasts 7 days at a time. SideStore, a small app on your phone, [renews it](#how-do-i-renew-its-signature-every-7-days) with one tap.

If this is too much effort, [put the web app on the Home Screen](devices.md#how-do-i-put-the-app-on-an-iphone-or-ipad-home-screen) instead. That needs nothing from this page.

## What do I need?

- omp app running on your computer or server, and an HTTPS address for it that your phone can reach ([Other devices](devices.md#the-shortest-way-your-phone-with-tailscale), steps 1 to 3).
- An iPhone or iPad with iOS 16.4 or newer and a passcode, connected to Wi-Fi.
- A computer with Linux or Windows (64-bit), and a USB cable. You need these only the first time.
- An Apple ID. You can use the one you have, but a separate ID for this is safer. Use the same ID in every step. A free ID can sign at most 3 apps on a phone, including SideStore.

## How do I install it the first time?

Allow half an hour. Complete steps 1 to 3 on the computer. Complete the remaining steps on the phone.

iOS runs one VPN at a time. You need two of them, at different times:

| When you | Turn on |
|---|---|
| install or renew with SideStore (steps 6 to 9, and once a week) | WireGuard |
| use omp app with a Tailscale address | Tailscale |

**Step 1. Get iloader onto the computer.** iloader installs SideStore on the phone. On Ubuntu or Debian:

```bash
wget -O iloader.deb https://github.com/nab138/iloader/releases/latest/download/iloader-linux-amd64.deb
sudo apt install usbmuxd ./iloader.deb
```

On Windows, first install [iTunes from Apple](https://www.apple.com/itunes/download/win64). Then install [iloader's installer](https://github.com/nab138/iloader/releases/latest/download/iloader-windows-x64.msi). For other systems, see [SideStore's page](https://docs.sidestore.io/docs/installation/prerequisites).

**Step 2. Connect the phone.** Connect the phone with the cable and unlock it. Tap **Trust** when prompted, then enter the passcode. If no prompt appears, disconnect and reconnect the cable while the phone is unlocked. Some cables only charge the phone, so try another cable if needed.

**Step 3. Install SideStore.** Open iloader. Sign in with your Apple ID. Apple sends a code to your other devices or as a message. Choose your phone under "iDevice", then select **SideStore (Stable)** under "Installers". Wait for "SideStore Installed!". You can disconnect the cable after this step.

**Step 4. Trust your Apple ID on the phone.** Go to Settings → General → VPN & Device Management → your Apple ID → Trust. From iOS 18 onward, the button says "Allow & Restart", and the phone restarts.

**Step 5. Turn on Developer Mode.** Go to Settings → Privacy & Security → **Developer Mode**, at the very bottom. The phone restarts. Then tap **Turn On** and enter the passcode. The switch appears only after step 3. ([Apple's page about it](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device))

**Step 6. Set up WireGuard.** SideStore needs a VPN connection from the phone back to itself. No traffic goes out through this connection.

1. Install [WireGuard](https://apps.apple.com/app/wireguard/id1441195209) from the App Store.
2. Open [this file](https://github.com/SideStore/SideStore/releases/download/0.3.1/SideStore.conf) in Safari on the phone, then tap Download.
3. In WireGuard, tap +, then "Create from file or archive", and choose `SideStore.conf`. Safari downloads files to Browse → Downloads, in iCloud Drive or On My iPhone. Allow the VPN configuration.
4. Turn on the switch beside SideStore, and leave it on until you finish step 9. Tailscale turns off automatically in the meantime.

The file is the one listed in [SideStore's own guide](https://docs.sidestore.io/docs/installation/prerequisites). The number in its address does not need to match your SideStore version.

LocalDevVPN, which older guides name, is no longer available in the App Store. If you still have it, turn it on instead and skip this step and the next.

**Step 7. Let SideStore use it.** Open SideStore and allow local network access when prompted. Tap Settings at the bottom of SideStore. Scroll to User Customizations, turn on "EMProxy (WireGuard) Server", tap "Restart Now", and open SideStore again.

**Step 8. Sign in to SideStore.** In SideStore's Settings, sign in with the same Apple ID as in step 3. Its email address then appears there. Next, open My Apps at the bottom and tap the button beside SideStore that shows how many days remain ("7 DAYS"). If prompted about a certificate, tap "Yes" or "Refresh Now". The phone returns to the Home Screen when this has worked. Do this before you install anything else.

**Step 9. Install omp app.** In Safari on the phone, open the [newest version](https://github.com/BarryTheShen/omp-app-iphone/releases/latest). Tap `omp-app_<version>.ipa`, not the file with `watch` in its name. Then tap Download. In SideStore, open My Apps, tap +, and select the file in Downloads. After a minute, **omp app** appears on the Home Screen.

**Step 10. Turn WireGuard off,** and turn Tailscale on again when you use it. Then [pair the app](#how-do-i-pair-it-with-my-server).

If a step fails, see [what to do](#what-if-a-step-fails-or-the-app-expired).

## How do I pair it with my server?

1. Use a browser or a phone where the app is already open, such as the browser you set it up in. Go to Settings → App → Devices → **Pair a new device**. A QR code appears.
2. Open omp app on the iPhone, tap **Scan a code**, and point the iPhone at the QR code. The first time, iOS asks whether the app may use the camera.
3. The iPhone names the server it is about to pair with. Tap **Pair**. Both screens show the same 6 digits. On the other device, select **Allow**.

**Without the camera:** On the iPhone, enter your server's address, such as `https://your-computer.your-tailnet.ts.net`. Then tap **Enter a code instead** and enter the code shown by **Enter a code instead** on the other screen. Or tap **Use a paired device** and allow the iPhone on a device that is already paired and shows the same 6 digits.

The app stores the address and its key in the iPhone's Keychain. The app reopens without pairing again, including after a refresh or update. If you remove the iPhone in Settings → App → Devices on the server, the iPhone must pair again.

**Another server:** The app opens one server. **Remove server** in Settings → App ends the pairing on the phone and the server. The app then asks for an address again. The chats kept on the phone, the widget's list, and everything you typed but did not send are deleted. If the server cannot be reached, the app says so. Then also remove the iPhone in the server's Settings → App → Devices.

## What works differently in the app?

- **Chats are kept on the phone:** the app keeps the newest messages in your chats and the older parts that you have read. A chat opens immediately from this saved content and catches up in the background, even with a poor connection.
- **The chat list and the details** slide in from the sides. Swipe from the left to open the list. Swipe from the screen's right edge to open the details, which are the web app's side panel. The first four sections of the details are in the bar at the bottom. **More** has the others, and **Edit** changes their order.
- **A chat's subagents** are below the chat in the list. Tap the arrow at the end of its row to show them. Tap a subagent to open it on a screen of its own, with its log, **Stop**, and a box for messages to it ([Using it](using.md#subagents)).
- **The actions of a row:** Swipe a chat to the right for Pin and Delete. Swipe a Workbench thread to the left for Pin and Close.
- **On an iPad, or in any window that is wide enough,** the chat list, one to three chats, and the details of the chat in front are side by side. Touch and hold a chat, then select **Open beside** in its menu to place it next to the others. Drag the lines between them to change their width. What no longer fits after you turn the iPad is hidden, not closed. In Settings, the sections are on the left and the selected one is on the right. A section that needs more room covers the details, and then the chat list, until you go back.
- **The keyboard** closes when you tap the text above it or pull that text down onto the message box. You can also swipe down over the keyboard's own keys, or tap the small key above the box on the right. Forms and sheets have the same key, and close the keyboard as you scroll. The text you typed stays.
- **After you leave the app,** it stays connected for 10 minutes, so your chats are current when you return. Settings → App → **Stay connected** has Off, 10 min, 30 min and Always. iOS stops an app a few seconds after it leaves the screen unless the app plays sound. The app plays silence during that time.
- **Notifications:** The app checks the server when iOS lets it, at most once every 15 minutes. It shows a notification for each chat that waits for you or has ended its turn. To receive notifications immediately, use [Bark](devices.md#notifications-through-bark). If notifications already reach this iPhone through Bark or through the web app on its Home Screen, the app shows none of its own.
- **A file** that you take out of the app goes to the iPhone's share sheet, with Save to Files, AirDrop, and your other apps.
- **A chat's request for one of your computers** can be allowed here with Face ID. Add the iPhone to that computer first ([Agent access](agent-access.md#how-do-i-allow-a-request-on-my-iphone-or-ipad)).
- **Links** to other sites open in your browser.
- **The microphone, the camera and your photos:** iOS asks for your permission the first time the app uses each.

## The widget

The widget shows what needs your attention in Workbench. It has the number of waiting questions, then your open threads with their progress. Threads with questions come first, then the newest. To add it, touch and hold the Home Screen, then select **Edit** → **Add Widget** → **omp app**:

- **Small:** the count and the newest thread.
- **Medium:** the count and three threads.
- **Large:** the count, the first waiting question, and six threads.
- **Lock Screen:** a round widget with the count, or a line with the count and the first question.

Tap the widget to open the app at that thread in its chat's Workbench. The widget shows what the app read from the server last. The app reads it when it opens, and when Workbench changes while the app is open. iOS redraws the widget about every 15 to 60 minutes. The line at the bottom says how old the data is, such as "as of 5 min ago". It turns orange after 6 hours.

"Open omp app once" means that the widget has no data yet. Open the paired app once, and the widget shows its list. If the message stays, install the newest `.ipa` again (step 9 above).

## The Apple Watch app

The app on the watch shows the questions that wait for you. You can answer with a button, by speaking, or by scribbling. If a chat asked several questions together, it gets the answers after you answered all of them. **Ask the main chat** starts a new question thread for the main chat, as Workbench's message box does. The app also shows your open threads, with their latest text and their progress. In a thread, you can select **Write in it**, **Close thread**, or **Reopen**.

The watch has no key of its own. It sends each request to the iPhone app, which passes it on to your server and sends the result back. The iPhone must be nearby, connected by Bluetooth or the same Wi-Fi network. The iPhone app must be paired, but it does not need to be open. Without the iPhone, the watch shows what it received last and says "iPhone not reachable".

SideStore cannot install watch apps. [WatchBridge](https://github.com/AdminZachary/WatchBridge), a version of iloader, can. This has not been tested on a real watch:

1. On the watch, go to Settings → Privacy & Security → **Developer Mode** → on. This setting appears after the iPhone has connected to a computer for development, as in the install steps above. The watch restarts. Confirm.
2. On the computer, install WatchBridge from its releases. On Linux, use a `.deb`. Connect the iPhone by USB and sign in with the same Apple ID.
3. Install `omp-app-watch_<version>.ipa` from the [newest version](https://github.com/BarryTheShen/omp-app-iphone/releases/latest). This replaces the omp app on the iPhone, keeps its pairing, and installs omp on the watch.

Renew the app from the computer with WatchBridge every 7 days, because SideStore cannot renew it. The watch app, the iPhone app, and the widget use 3 of the 10 App IDs that a free Apple ID may create in 7 days.

## How does it stay current with my server?

The app gets its updates from your server, without a new installation. This covers new features and fixes, once someone has published an update there. You need a new `.ipa` only when the part of the app that iOS itself runs changes.

- **Publishing,** from a code checkout on the server:
  `bun apps/native/scripts/publish-update.ts --ipa <the .ipa installed on the phone>`. The script stops if the update does not fit that build. In that case, install the newer `.ipa`. Each update is signed, and the app rejects one without the right signature ([apps/native](../apps/native/README.md#updates-over-the-air)). If nobody publishes updates, install the `.ipa` of each release that you update the server to.
- **On the phone:** The app checks for updates when it starts and when it returns to the foreground, at most once every ten minutes. A banner offers any update it finds. Select **Download** or **Later**. The app then shows a progress bar and offers **Restart** or **Later**. If you select **Later**, the app runs the update at the next start. Settings → App → About and updates shows which update is running. It also has **Check for updates** (for this app, the server, and omp), **Restart**, and **Download updates automatically**, which is off initially.
- **A download is small:** The phone downloads only what changed since the update it runs. This is a few hundred KB when the server has those differences.
- **An update that does not start** is taken back. The server then offers that phone the previous update.
- **A check or download that fails,** for example because the phone was locked or the connection was slow, is tried again when you return to the app after a minute.

## How do I update it to a new build?

Repeat step 9 of [the install](#how-do-i-install-it-the-first-time) with the newest `.ipa`, WireGuard on, and the same Apple ID. This replaces the app and keeps its pairing and unsent texts. With another Apple ID, you get a second, empty app instead. The new build then gets the newest update that your server has for it, as described above.

## How do I renew its signature every 7 days?

On the phone, while connected to Wi-Fi:

1. Turn WireGuard on.
2. Open SideStore → My Apps → **Refresh All**. Wait until each app shows 7 days again.
3. Turn WireGuard off, then turn Tailscale on again when you use it.

Renew the signature before the 7 days are over, preferably with a weekly reminder. My Apps shows how many days remain. If you forget, the app no longer opens. Renew it the same way, and nothing in it is lost. SideStore can also renew it in the background, but do not rely on that.

SideStore renews the apps installed with SideStore in step 9. If the omp app is missing from My Apps, repeat step 9. This replaces the installed app and keeps its pairing.

## What if a step fails, or the app expired?

- **The app does not open any more, but SideStore does:** The 7 days are over. Renew as described above.
- **SideStore does not open either:** Connect the phone to the computer and repeat step 3 with the same Apple ID. Do not delete anything first. Then renew. The apps keep their data.
- **iloader does not see the phone:** Unlock the phone, unplug and reconnect the cable, then tap **Trust**. On Linux, `sudo systemctl restart usbmuxd` may help.
- **Developer Mode is not in the settings:** Unplug and reconnect the cable, or open SideStore once. Then check again.
- **SideStore says error 1414, or that it cannot reach the device:** Check that Wi-Fi, WireGuard, and "EMProxy (WireGuard) Server" are on (step 7). If they are, connect the phone to the computer. In iloader, select "Manage Pairing File", then select "Place" beside SideStore. ([SideStore's error codes](https://docs.sidestore.io/docs/troubleshooting/error-codes), [replacing the pairing file](https://docs.sidestore.io/docs/advanced/pairing-file))
- **Signing in to Apple fails:** Sign-in requests go through an "Anisette" server, which is sometimes unavailable. In the settings of iloader or SideStore, select another one and try again, or wait an hour. Many tries in a row make the problem worse. ([A longer guide for SideStore](https://github.com/SideStore/SideStore/issues/1790))
- **"omp app" cannot be installed, as there are 3 apps already:** A free Apple ID can sign 3 apps. Delete one in SideStore.

## How do I remove it?

Delete the omp app from the Home Screen. Then remove the device in the server's Settings → App → Devices, which ends its key. Revoking in iloader frees the Apple ID's places for apps. App IDs cannot be deleted, but they expire after 7 days.

## What the free signature cannot do

An app signed with a free Apple ID has no push notifications and no iCloud ([Apple's capabilities by membership](https://developer.apple.com/help/account/reference/supported-capabilities-ios/)). Notifications come through Bark or the app's own checks (above), and the app catches up whenever you open it. TestFlight (Apple Developer Program, $99 a year) would end the weekly renewal. You do not need it.
