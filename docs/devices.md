# Other devices

This page explains how to open the app on your phone, your tablet, or another computer. The first section gives the shortest method. The sections after it explain the other methods, how to pair and remove devices, and how to get notifications. They also explain how to put the app on the Home Screen of an iPhone or iPad. The last two explain how the desktop window opens the server on another computer, and how to share a port.

In this page, "the server" is the computer where you installed `omp-app`, whether it is on your desk or rented.

## The shortest way: your phone, with Tailscale

Follow these five steps to connect your phone to the app. Use the same steps for a tablet or another computer.

[Tailscale](https://tailscale.com) connects your devices to a private network called your tailnet. It is free for one person. Only you can reach the app through it. You need the app to be running, as described in [Install](install.md#the-shortest-way), and you need a Tailscale account. Signing in for the first time creates an account.

**Step 1. Put the server into your tailnet.** Open a terminal on the server, or use your `ssh` session if it is rented. The first command is for Ubuntu and Debian systems that may not have `curl`:

```bash
sudo apt update && sudo apt install curl
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
```

The terminal prints a link that begins with `https://login.tailscale.com/`. Open the link in any browser, sign in, and confirm. The terminal then continues automatically. Skip this step if Tailscale already runs on the server.

**Step 2. Give the app an address in your tailnet.** In the same terminal, run:

```bash
sudo tailscale serve --bg 4317
```

The first time, the command may print a link and pause. Open the link and turn on HTTPS. The command then continues. If it does not continue, run the command again. You should see "Available within your tailnet:" followed by an address such as `https://my-computer.tail1234.ts.net/`. This is the app's address on all your devices. The address stays the same after a restart.

**Step 3. Tell the app this address.** Replace the address in the first line with your address from step 2. Leave off the final `/`. Copy the block into the same terminal:

```bash
address=https://my-computer.tail1234.ts.net
mkdir -p ~/.config/systemd/user/omp-app.service.d
printf '[Service]\nEnvironment=OMP_APP_REMOTE_ORIGIN=%s\n' "$address" > ~/.config/systemd/user/omp-app.service.d/address.conf
systemctl --user daemon-reload
systemctl --user restart omp-app
```

The command prints nothing if everything works. The restart stops chats that are active at that time.

**Step 4. Open it on the phone.** Install the Tailscale app from the App Store or Google Play. Open it and sign in with the same account. Then open the address from step 2 in the phone's browser. You should see "Pair this device".

**Step 5. Pair the phone.** On the server, run:

```bash
omp-app pair
```

The command prints an 8-character pairing code with letters and digits, such as `ABCD-2345`. On the phone, select **Enter a code instead**. Type the code and select **Pair**. The app opens in a new chat. Select **Chats** at the top to see the same chats as on your computer, under the names the app assigned to them. The phone remains paired until you remove it.

**Next:** On an iPhone or iPad, [add the app to the Home Screen](#how-do-i-put-the-app-on-an-iphone-or-ipad-home-screen), or install [the iPhone app](ios.md).

## How do I open the app from another computer or device?

To open the app from another computer, give it an HTTPS address.

A program on the server answers at that address and passes each request on to the app's port. The port is 4317 unless `omp-app` prints another. You do three things: set up the address, tell the app about it, and pair each device once. With Tailscale, all three are in [the shortest way](#the-shortest-way-your-phone-with-tailscale) above. The other methods differ only in the address.

**With a name of your own and Caddy.** You need a domain name that leads to the server (here `omp.example.com`), and the internet must reach the server at ports 80 and 443. [Caddy](https://caddyserver.com/docs/quick-starts/reverse-proxy) gets the certificate for the name automatically. Put your own name into the first line:

```bash
name=omp.example.com
sudo apt update && sudo apt install caddy
printf '%s {\n\treverse_proxy 127.0.0.1:4317\n}\n' "$name" | sudo tee /etc/caddy/Caddyfile
sudo systemctl restart caddy
```

This replaces the `/etc/caddy/Caddyfile` that Caddy came with. If you already use Caddy for something else, add the three lines to your own file instead and restart Caddy. The address is then `https://` followed by the name. Continue with [telling the app](#how-do-i-tell-the-app-its-address).

**With nginx.** You need a certificate for the name. Add this to the `server` block for the name:

```nginx
location / {
    proxy_pass http://127.0.0.1:4317;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

**With something else,** such as a tunnel. The program that serves the address must do three things:

- Use HTTPS, because the pairing key and your chats cross the network. The app accepts a plain `http://` address only on the server itself.
- Pass on WebSocket connections, because the app's pages keep one open.
- Pass on the browser's `Host`, or add `X-Forwarded-For`. They tell the app that a request comes from another computer, where only a paired device may use the app.

Anyone who can reach an address on the open internet can ask to pair. They can use the app only with a one-time code from you, or after you allow them on a paired device. If possible, use an address that only you can reach, such as one in your tailnet.

### How do I tell the app its address?

Enter your address on the first line. Include `https://` and nothing after the name. You can include a port. Copy the block into a terminal on the server:

```bash
address=https://omp.example.com
mkdir -p ~/.config/systemd/user/omp-app.service.d
printf '[Service]\nEnvironment=OMP_APP_REMOTE_ORIGIN=%s\n' "$address" > ~/.config/systemd/user/omp-app.service.d/address.conf
systemctl --user daemon-reload
systemctl --user restart omp-app
```

Then open the address on the other device. The app shows "Pair this device" and [pairs](#how-do-i-pair-a-device). For best results, use a code printed by `omp-app pair`.

These steps are for an app that runs as a user service, as described in [Install](install.md#the-shortest-way). If you start the server in a terminal, set the variable in that command: `OMP_APP_REMOTE_ORIGIN=https://omp.example.com omp-app`. This has no effect on a server that is already running. If you have only the window's package, install the `omp-app` package too. If the app cannot use the address, it does not start. Run `systemctl --user status omp-app` to see the reason.

### How do I take the address away?

**1. Stop serving it.** The command depends on the program that serves the address:

- Tailscale: `sudo tailscale serve --https=443 off`
- Caddy, installed only for the app (`cat /etc/caddy/Caddyfile` shows no other name): `sudo apt remove caddy`
- Caddy, if it also serves other sites: Delete the lines for the app's name from `/etc/caddy/Caddyfile`, then run `sudo systemctl restart caddy`.
- nginx: Delete the `location` block you added, then run `sudo systemctl reload nginx`.

**2. Let the app forget it:**

```bash
rm ~/.config/systemd/user/omp-app.service.d/address.conf
systemctl --user daemon-reload
systemctl --user restart omp-app
```

Paired devices stay in the list until you [remove them](#how-do-i-manage-the-paired-devices). Nothing outside this computer can reach the app after that.

## Why does the server listen on this computer only?

omp runs commands and changes files as your account. Anyone who can use the app can do anything your account can do on the computer where the app runs. For this reason, the app is designed to be reachable only by you. The server listens on 127.0.0.1 (port 4317 by default) and no other address. Another computer cannot connect to it directly. It can reach the app only through the address you set up above.

Two methods let you access the app:

- **On this computer,** use the link `omp-app` prints, with its secret after `#token=`. The link works only for a page on this computer. It does not work through a proxy or at the address your other devices use.
- **From another device,** open the app's HTTPS address and pair the device once. Tailscale Serve, a reverse proxy, or a tunnel on this computer serves that address.

[SECURITY.md](../SECURITY.md) lists what the app guards and what it assumes.

## How do I pair a device?

Each phone, computer, or browser that opens the app's address pairs once. It stays paired until you remove it. The browser that you open with the launch link on this computer needs no pairing. You use it to allow the first other device.

Open the address on the new device. The page shows **Pair this device** and a field, "This device's name", which you can change. The field starts with a suggested name that identifies the device and the computer it is on: "Zen sidebar on my-laptop", "VS Code on my-laptop", "Firefox on my-laptop", "Desktop app on my-laptop", or "Home Screen app on my-phone". The computer's name comes from the `tailscale` command on the server, or from this computer itself when the page is open here. Without a name, the suggestion uses the system instead, as in "Firefox on Linux" or "Safari on iPhone". This happens when `tailscale` is not installed on the server, or when the page reached the app another way. Pair the device in one of these ways.

**Ask to pair.** On the new device, select **Request pairing**. The page shows 6 digits and "Waiting…". Each paired device then shows the prompt "A device wants to pair", with the new device's name and kind. It also says where the request comes from. This is a device in your tailnet with its name, the server itself, or a place outside your tailnet. A paired device can use the app as you, including your chats, files, and settings. The prompt shows the 6 digits under "It should show the same digits". Check that they match and that you just asked on that device, then select **Allow**. If you select **Deny**, the new device says so and offers **Request again**. If several devices ask at once, the prompt shows them side by side, each with its own digits. Allow only the one you are pairing. Esc closes the prompt. The request then waits in Settings → App → Devices, where it also has **Allow** and **Deny**. In the desktop window, a notification also says that a device is asking. A request ends after 5 minutes. Up to three requests can wait from one address at once. An address denied twice asks again after 5 minutes.

**Scan a code.** On a paired device, open **Settings → App → Devices** and select **Pair a new device**. The page shows a QR code. In the iPhone app on the new device, select **Scan a code** and point the camera at the QR code. In a browser, point the device's camera at the code, and the app's address opens there. The new device names the server it is about to pair with. Select **Pair**. Both screens then show the same 6 digits. The paired device shows them in place of the QR code, along with the new device's name and kind. Select **Allow** on that device, and the new device opens the app.

- A scan only requests pairing. Nobody gets in without **Allow** on the same screen that shows the code, so a photo of the code is of no use later.
- A code works for one device, for two minutes. The next code takes its place automatically and works for ten minutes. After that, **New code** creates one. Closing the code or settings ends it at once.
- When two devices scan the same code, neither is paired, and all three screens say so. If only one of them was yours, someone else saw the code.
- The new device removes the code from its address at once and never sends it. It proves to the server that it has the code, and continues only with a server that proves it has the same code.

**Type a one-time code.** For a device without a camera, select **Enter a code instead** under the QR code. This replaces the QR code. You can also run `omp-app pair` on this computer. Either method shows a code of 8 letters and digits. The command also prints a QR code. A device whose camera scans it is paired at once. On the new device, open the address, select **Enter a code instead**, type the code in "One-time code", and select **Pair**. A device that enters the code is paired without another question.

- A code works once for 10 minutes.
- Five wrong entries disable the code for the device that submits them. That device sees "That code is not right" with the number of tries left, followed by "That code no longer works".
- **New code** or running `omp-app pair` again creates a new code and makes the old code stop working.
- The address shown with the code is the address named by `OMP_APP_REMOTE_ORIGIN`. If that variable is not set, the address is this computer's own address, `http://127.0.0.1:<port>`, which no other device can open.
- A code in an address (`#pair=` or `#scan=`, which a QR code opens) works only on a page of its own. A page inside another app's frame ignores the code, so no frame can use up a code with wrong tries.

A paired device keeps its key in a cookie that only the app's own pages send. The app keeps only a hash of each key. A panel inside another app, such as an extension or an editor, does not get the app's cookie. That app keeps the key and sends it back at each start. See [Integrations](integrations.md#how-does-a-panel-sign-in). Browser extensions and VS Code can show the app in a panel without a setting. Each of them pairs once, like any other device, and a panel that is not paired shows nothing of yours.

**Undo:** Remove the device as described below. The device must pair again to return.

## How do I manage the paired devices?

**Settings → App → Devices** lists paired devices, their type (Home Screen app, desktop window, or browser), when each device was paired, and when it last connected. The list shows "Last seen" and the time, or "Not connected yet". The device you are using is marked "This device". Under each device, the list shows which version of omp app it runs. If a newer version is available, the list also says how to update that device.

- **Rename** changes a device's name, up to 60 characters. **Save** keeps the name.
- **Remove** asks "Remove <name>?" After you confirm with **Remove**, the app closes the device's open windows and ends its sessions, including sessions on every shared port. The device must pair again to return. Removing the device you are using closes this page in the same way. A browser keeps the newest parts of up to 40 chats to open them faster. The next time a removed device's page reaches the app, the page deletes them.
- **Pair a new device** shows a code to scan or creates a code to type, as described above.

Removing a device also ends everything that could let it return. This covers the one-time codes it created, the codes to scan, and the requests it allowed that are not finished. Its download links and the Bark address it set end too. If you remove a device because someone else has it, check two more things. Check the devices still in the list, because the removed device could have allowed others while it was paired. Also check the server itself, because a paired device can run commands there.

Give the app its own host name. A browser sends a paired device's key to every service on the same host name, regardless of port. A service belonging to someone else should not use that host name.

On this computer, `omp-app devices` lists the same devices and the start of each ID. `omp-app devices remove <device>` removes one device, identified by its ID, the start of its ID, or its name. Both commands require the app to be running.

**Undo:** Pair a removed device again the same way you paired it the first time.

### Whose words count as yours

Chats can pass on your words, and the app confirms that they are yours ([Your own words, quoted](using.md#workbench)). It does so for words from your own devices. These are every device paired before this version, the first device paired with a new server, and each device that one of those devices allowed. A device allowed by `omp-app pair`, or on a page opened with the app's own link on the server, does not count as yours at first. Any program on the server could do the same. **Settings → App → Devices** says so under that device. To make it count, select **Confirm as mine** beside it, on a device that already counts.

Once devices are paired, words written on a page opened with the app's own link reach a chat with a note. The note says that the words did not come from one of your devices. Such a page cannot change what an [agent](using.md#agents) may do or the [list of the actions that need approval](#actions-that-need-approval).

"What tells your own words from others' was replaced on the app's computer" means that the key the app checks your words with is not the one this device saw before. This happens after you set up the app again on the server or remove every device. In that case, select **Confirm new setup**. If you did neither, a program on the server replaced the key. Do not trust words quoted as yours, and inspect the server.

### Actions that need approval

**Settings → App → Actions that need approval** lists the actions that chats and agents must ask you about first, one on each line. The default list has:

- money, accounts, and passwords
- anything sent or published outside
- deleting your data
- an agent's rights, budget, and rules
- changing or shutting down a computer
- a project's direction

You can remove lines and add your own, up to 20 lines of 200 characters each. **Use default list** restores the default list.

Each chat and each agent's job receives the list when it starts. Before an action on the list, the chat or agent asks you a question in Workbench that says exactly what it is about to do. Your approval covers only that action. An action that you told it to take yourself needs no other approval. What another chat, an agent, a web page, or a program says that you want does not count as your instruction. A chat that is already running keeps the list it received until its omp starts again, after a period without work.

The list is an instruction to chats, not a lock. If a program on the server changes the list, Settings says so, and the default list applies until you save your own again.

## How do I put the app on an iPhone or iPad Home Screen?

On the device, open the app's address in Safari. Tap **Share**, which may be behind the ⋯ button. Scroll down and tap **Add to Home Screen**. Leave "Open as Web App" on, then tap Add. The icon is named "omp" and opens the app full screen, separate from Safari. The first time it opens, pair it. Allow it on a device that is already paired, or enter a one-time code. The Devices list shows the device as a Home Screen app. With an iPad's keyboard, you can use ⌘ with every Ctrl key.

On a screen narrower than 640 pixels, the app uses the phone layout. A wider touch screen gets larger controls. See [Using the app](using.md#the-phone-and-tablet-layout).

**Undo:** Remove the icon from the Home Screen, then remove the device in Settings → App → Devices.

**An app instead:** Each release also has an iPhone app, `omp-app_<version>.ipa`, which you can install with a free Apple ID from a computer. The app keeps the server's address and key in the iPhone's Keychain and gets its updates from the server. See [The iPhone app](ios.md).

## How do I get notifications on a device?

Open Settings → App → Notifications on the device and turn on **Notifications on this device**. The system asks you to allow notifications. The device gets a notification when a chat waits for your answer or approval, asks for access to one of your computers, or ends its reply. It gets none while a page of the app shows that chat. An [agent made with a form](using.md#agents-made-with-a-form) works through many turns on its own. Its job notifies you only when it asks you something, when it fails, or when a job you gave it is done. Select a notification to open the app at that chat. The same section sends a test notification and lists the other devices that get notifications, each with Remove.

- **iPhone and iPad:** only the Home Screen app can get notifications. See above. In Safari, the section explains how.
- **The desktop window** shows its own notifications and does not need this setting.
- Notifications travel through the browser's push service, encrypted for the device. The server keeps its keys and the devices' subscriptions in `push.json` in the app data folder ([Configuration](configuration.md#the-app-data-folder)).

**Undo:** Turn off notifications on the device, or select Remove in the list.

### Notifications through Bark

The iPhone app cannot receive push notifications when it is signed with a free Apple ID. [Bark](https://github.com/Finb/Bark), another iPhone app, can receive them instead.

In Settings → App → Notifications → **Bark**, enter the Bark server (`https://api.day.app` or your own bark-server) and the device key shown in the Bark app. If you turn on encryption in the Bark app, enter its key too. Bark uses AES-CBC, with a key of 16, 24, or 32 characters. The notifications' text is then encrypted end to end.

Every notification that the app sends also goes to Bark. A newer notification about a chat replaces the older one. Tapping a notification opens that chat in [the iPhone app](ios.md). **Send test** sends a notification to every device and to Bark. The keys stay on the server in `push.json`. The page does not show them again.

**Undo:** Select **Remove** in the same place.

## How do I open another computer's server in the desktop window?

The window normally opens the app on this computer's server. To open the server on another computer, use the address where that computer serves the app, as described above:

```bash
omp-app-desktop --remote 'https://omp.example.com'   # keeps the address and opens that server
omp-app-desktop --local                              # back to this computer's own server
```

You can also connect from the window. In **Settings → App → Server**, enter the address in "Connect to another server" and select **Connect**. The list above shows "This computer" and each server that the window opened before, each with an **Open** button. The palette (Ctrl+K) has "Add server…", "Use this computer's server", and "Open the server on <computer>".

The window stores the address in `~/.config/omp-app/desktop-server`, or under `$XDG_CONFIG_HOME` when that variable holds an absolute path. Only your account can read the file. The window then opens that server at every launch and starts no server on this computer. The first time, the window pairs with that server like any other device. The address must use `https://`.

If the other computer does not respond, the window shows "omp app could not reach" with the computer's name. The computer may be off or out of reach, or it may not serve the app at that address. If the computer responds but the app does not open, the window says "Could not open omp app on" that computer, followed by the reason.

**Undo:** Run `omp-app-desktop --local`, or choose "Use this computer's server". Remove the window from the other computer's Devices list if you no longer want it paired.

## How do I share a port with my devices?

The side panel's **Ports** panel lists the services that run on the server, such as a web page that a chat started. To open one on a paired device, select **Share**, then **Open**. The service opens in the browser on the device you are using, on a port of its own. Its address is the server's Tailscale address, if it has one, or the address in `OMP_APP_SHARE_ADDRESS` (see [Configuration](configuration.md#environment-variables)). A share uses plain HTTP at that address, so use an address on a network you trust. **Copy link** copies a link that works once, within a minute.

- Only devices paired with the app can open a share. A one-time ticket from the app signs the device in to that share.
- A chat can start a service on a port that someone chose, such as a dev server's 3000, 5173, or 8080. The app shares it automatically after 5 seconds. The chat then shows a line with **Open**, or with a link to each service if there are several. The line disappears when the last service stops. At most three services of a chat are shared this way at once. If a chat's services keep stopping within 10 minutes, as in tests, a new one is shared only after it has run that long. To turn automatic sharing off, use **Share services that chats start** at the bottom of the panel.
- A service on a port that the system assigned at random is listed but not shared automatically. This is usual for a test server or an editor's own port. On Linux, these ports come from `net.ipv4.ip_local_port_range`, which is 32768–60999 unless changed. The debugger ports 2345, 5005, 5678, 9222, and 9229 are not shared automatically either. Select **Share** to share such a service.
- The panel lists the chats' services first, under "Started by your chats, or shared". All other ports are folded under "Other services on this machine".
- You can share an HTML file written in a chat's folder as a page. Select **Share as page**, then **Open in browser**, from the write's card in the chat or from the Files panel. Shared pages appear under "Pages". The iPhone app has the same option for the file it shows, with **Copy link** and **Stop sharing** beside it.
- A share ends when its service stops, when you select **Stop sharing**, or after 12 hours without use. When the service stops, the panel says "This share ended because the service stopped." The app, remote login, sync and network tools, databases, browsers and omp's browser relay are never shared. The panel says "Never shared, because it is on the never-share list."
- If no address for shares is available, the panel says "The server has no address for shares, so nothing can be shared." Set `OMP_APP_SHARE_ADDRESS` to an address of the server that your devices can reach (see [Configuration](configuration.md#environment-variables)).

**Undo:** Select **Stop sharing**, or stop the service itself.
