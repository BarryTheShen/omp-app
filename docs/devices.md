# Other devices

This page covers opening the app from your phone, tablet or another computer: how to serve it to them, how a device pairs, how to manage and remove devices, how to put it on an iPhone or iPad Home Screen, how the desktop window opens another computer's server, and how to share a port. Each section that changes something ends with how to undo it.

## Why does the server listen on this computer only?

omp runs commands and changes files as your account. Whoever can use the app can do what your account can do on the computer it runs on, so the app is built to be reachable by you alone. The server listens on 127.0.0.1 (port 4317 by default) and on nothing else. Another computer cannot connect to it directly; it reaches the app only through what you set up to serve it (next section).

Two things let you in:

- **On this computer,** the link `omp-app` prints, with its secret after `#token=`. It counts only for a page of this computer: a request that came through a proxy, or for the address other devices use, cannot use it.
- **From another device,** pairing. The device opens the app's HTTPS address, served by something on this computer (Tailscale Serve, a reverse proxy, a tunnel), and pairs once.

[SECURITY.md](../SECURITY.md) lists what the app guards and what it assumes.

## How do I open the app from other devices?

Other devices reach the app at an HTTPS address that something on this computer serves and passes to the app's port: Tailscale Serve, a reverse proxy such as Caddy or nginx, or a tunnel. Tell the app that address, so that it lets its pages in:

```bash
export OMP_APP_REMOTE_ORIGIN=https://omp.example.com   # the address other devices open; then start omp-app
```

`omp-app` then prints the address to open on another device, and the port to serve:

```text
From another device, open https://omp.example.com and pair it: allow it on a device that is already paired, or enter the one-time code omp-app pair prints here.

Serve that address over HTTPS and pass it to http://127.0.0.1:4317 (with Tailscale: tailscale serve --bg localhost:4317).
```

The port in that last line is the one the app really uses. If the app took another port (because 4317 was busy), serve that port instead.

Whatever serves the address must:

- use HTTPS: the pairing key and your chats cross the network, so the app takes no plain `http://` address but this computer's own;
- pass WebSocket connections on: the app's pages keep one open;
- pass the browser's `Host` on, or add `X-Forwarded-For`. The app counts a request for that address, or one a proxy marked, as one from another computer, where only a paired device gets in.

Three ways to serve it, as each project's documentation describes them:

**Tailscale Serve.** Only your own devices on your tailnet reach it. The address is this computer's Tailscale name, `https://<computer>.<tailnet>.ts.net`:

```bash
tailscale serve --bg localhost:4317
```

**Caddy.** It passes the browser's `Host` on and adds `X-Forwarded-For` by itself, and gets a certificate for the name when the name points at this computer and the internet reaches it on ports 80 and 443. In its `Caddyfile`:

```caddyfile
omp.example.com {
	reverse_proxy 127.0.0.1:4317
}
```

**nginx,** with a certificate you set up for the name. In the `server` block for the name:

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

Anyone who reaches an address on the open internet can ask to pair. Pairing still needs a one-time code from this computer or a paired device's approval, but keep such an address behind something that lets only you in when you can, such as your tailnet or a sign-in in front of it.

The app takes any `https://` address, with a port when it has one, and nothing after it (no path, query or fragment). It refuses to start with anything else, naming the problem. The server still listens on 127.0.0.1 only.

**When the user service runs the app,** set the variable for the service instead, and restart it so the server reads it:

```bash
systemctl --user edit omp-app
```

```ini
[Service]
Environment=OMP_APP_REMOTE_ORIGIN=https://omp.example.com
```

```bash
systemctl --user restart omp-app
```

A variable exported in your own shell does not reach the service, and `omp-app` run in a shell only attaches to a server that is already running, so it changes nothing there. [Configuration](configuration.md#how-do-i-set-variables-for-the-user-service) has the details, including quoting.

To check it, open the address on another device. A device that is not paired yet shows "Pair this device".

**Undo:** stop serving the address (with Tailscale, `tailscale serve --https=443 off`; with Caddy or nginx, remove the site and reload it). Then remove the variable (delete the `Environment` line with `systemctl --user edit omp-app`, or run `systemctl --user revert omp-app`, or unset it in your shell) and restart the app. Devices you already paired stay in the list until you remove them (see [How do I manage the paired devices?](#how-do-i-manage-the-paired-devices)), but nothing can reach the app from outside this computer.

## How do I pair a device?

Each phone, computer or browser that opens the app's address is paired once, and stays paired until you remove it. The browser you open with the launch link on this computer needs no pairing; it is how you allow the first other device.

Open the address on the new device. It shows **Pair this device** and a field, "This device's name", which you can change. The field starts with a suggestion that says what the device is and which computer it is on: "Zen sidebar on my-laptop", "VS Code on my-laptop", "Firefox on my-laptop", "Desktop app on my-laptop" or "Home Screen app on my-phone". The computer's name is the one Tailscale knows it by, found by asking the `tailscale` command on the app's computer, or this computer's own name when the page is open on this computer. When the app cannot tell, for example when `tailscale` is not installed there or the page came to the app another way, the suggestion carries the system's name instead ("Firefox on Linux", "Safari on iPhone"). Pair it one of two ways.

**Ask to pair.** On the new device, press **Ask to pair**. It shows 6 digits and "Waiting…". Every paired device shows a prompt, "A device wants to pair", sized to its words: the new device's name and kind, where the app's computer sees it come from (a device in your tailnet by its name, its own computer, or outside your tailnet), that once paired it can use the app as you (your chats, files and settings), the same 6 digits under "It should show the same digits", and what each button does. Several devices that ask at once stand in it side by side, each with its own digits: allow only the one you are pairing. Check that the digits match and that you just asked on that device, then press **Allow**. **Deny** turns the request down, and the new device says so and offers **Ask again**. The prompt can be put away with Esc, and the request then waits in Settings → App → Devices, where it has **Allow** and **Deny** too. In the desktop window, a notification also says a device asks. A request ends after 5 minutes, and up to three can wait from one address at once. An address turned down twice asks again after 5 minutes.

**Scan a code.** On a paired device, open **Settings → App → Devices** and press **Pair a new device**. It shows a QR code. In the iPhone app on the new device, press **Scan a code** and point it at the QR code; for a browser, point the device's camera at it, and the app's address opens there. The new device names the server it is about to pair with: press **Pair**. Both screens then show the same 6 digits, the paired one in place of the QR code, with the new device's name and kind. Press **Allow** there, and the new device opens the app.

- A scan only asks. Nobody gets in without **Allow** on the very screen that shows the code, so a photo of it is of no use later.
- A code works for one device, for two minutes. The next one takes its place by itself, for ten minutes; after that, **New code** makes one. Closing it, or settings, ends it at once.
- When two devices scan the same code, neither is let in, and all three screens say so: if only one of them was yours, somebody else saw the code.
- The new device takes the code out of its address at once and never sends it. It proves to the server that it holds it, and goes on only with a server that proves the same.

**Type a one-time code.** For a device without a camera, press **Type a code instead** under the QR code, which it replaces, or run `omp-app pair` on this computer. Either shows a code of 8 letters and digits (the command also prints a QR code, which pairs the device whose camera scans it at once). On the new device, open the address, press **Enter a code instead**, type the code in "One-time code", and press **Pair**. Whoever enters it is paired, without another question.

- A code works once, for 10 minutes.
- Five wrong entries end it for the device they come from. That one says "That code is not right" with the tries left, and then "That code no longer works".
- **New code** (or running `omp-app pair` again) makes a new code, and the old one stops working.
- The address shown with the code is the one `OMP_APP_REMOTE_ORIGIN` names. Without that variable it is this computer's own address, `http://127.0.0.1:<port>`, which no other device can open.
- A code in an address (`#pair=` or `#scan=`, what a QR code opens) is used only by a page of its own: a page inside another app's frame ignores it, so no frame can use up a code with wrong tries.

A paired device keeps its key in a cookie that only the app's own pages send. The app keeps only a hash of each key. A panel inside another app (an extension's, an editor's) gets no cookie of the app, so its host keeps the key instead and hands it back at each start; see [Integrations](integrations.md#how-does-a-panel-sign-in). Browser extensions and VS Code may always show the app in a panel, with nothing to turn on: each pairs once like any other device, and pairing is what keeps an unpaired panel out.

**Undo:** remove the device (see below). It then pairs again to come back.

## How do I manage the paired devices?

**Settings → App → Devices** lists the paired devices with their kind (Home Screen app, desktop window or browser), when each was paired, and when it last connected ("Last seen" and the time, or "Not connected yet"). The device you are using is marked "This device". Under each stands which omp app it runs, and, when a newer one is out, what brings it there: reload the page, close and open the app, press Update in it, or install it again.

- **Rename** names a device (up to 60 characters); **Save** keeps the name.
- **Remove** asks "Remove <name>?" and, once you confirm with **Remove**, closes the device's open windows and ends its sessions, including on every shared port. It pairs again to come back. Removing the device you are using closes this page the same way. The next time a removed device's page reaches the app, it forgets the chats it kept for opening them quickly (the newest part of up to 40 chats, kept in that browser).
- **Pair a new device** shows a code to scan, or makes one to type, as above.

Removing a device also ends what it could have come back with: a one-time code it made, a code to scan on any screen, a request it allowed that was not finished, its download links, and the Bark address it set. If you remove a device because someone else has it, look at two things more: the devices still in the list, as it could have let others in while it was paired, and the computer itself, as a paired device can run commands there.

Give the app a host name of its own. A browser sends a paired device's key to every service on the same host name, whatever its port, so a service of someone else's does not belong there.

On this computer, `omp-app devices` lists the same devices, with the start of each id, and `omp-app devices remove <device>` removes one, named by its id, the start of it, or its name. Both need the app to be running.

**Undo:** a removed device is paired again the way it was the first time.

### Whose words count as yours

Chats can pass on what you said, and the app vouches for it ([Your own words, quoted](using.md#workbench)). It does so for what comes from your devices: every device paired before this version, the first one paired on a new server, and each one that such a device let in. A device let in by `omp-app pair`, or on a page opened with the app's own link on its computer, does not count by itself, as any program there could do the same. **Settings → App → Devices** says so under it, and **It is mine**, pressed on a device that counts, makes it count.

While devices are paired, what is written on a page opened with the app's own link reaches the chats with a line that says it did not come from one of your devices. Such a page can change neither what an [agent](using.md#agents) may do nor the [list of what needs your yes](#what-needs-your-yes).

"What tells your own words from others' was replaced on the app's computer" means that the key the app checks your words with is another than this device saw before. That is so after the app was set up anew there, or after every device was removed; press **I set it up anew** then. If neither happened, a program on that computer replaced it: do not trust what is quoted as yours, and look at the computer.

### What needs your yes

**Settings → App → What needs your yes** lists what chats and agents ask you about before they do it, one a line, in your words. It starts with money, accounts and passwords; anything sent or published outside; deleting your data; an agent's rights, budget and rules; changing or shutting down a computer; and a project's direction. Take lines off, add your own (up to 20, of 200 characters), or go back to the app's with **Use the app's list**.

Every chat and every agent's job is told the list as it starts, and whose word counts: yours does, and what another chat, an agent, a web page or a program says you want is only its own word. For anything on the list it asks you with a question in Workbench that says exactly what it is about to do. Your yes covers that one matter, and what you told it to do yourself needs no second one. A chat whose omp is running goes by the list it was told; it takes up a change when its omp starts again, after a while without work.

The list tells chats what to do; it does not lock anything. If a program on the app's computer changes it, Settings says so, and the app's own list holds until you save yours again.

## How do I put the app on an iPhone or iPad Home Screen?

On the device, open the app's address in Safari, tap **Share**, then **Add to Home Screen**. The icon is named "omp". It opens as an app of its own, full screen, clear of the notch and the home bar, with the message box above the keyboard. The first time it opens, pair it: allow it on a device that is already paired, or enter a one-time code. The Devices list shows it as a Home Screen app. With an iPad's keyboard, every Ctrl key works with ⌘ too.

Below 640 pixels wide the app uses the phone layout, and a touch screen wider than that gets full-size controls; see [Using the app](using.md#the-phone-and-tablet-layout).

**Undo:** remove the icon from the Home Screen, and remove the device in Settings → App → Devices.

**An app instead:** each release also has an iPhone app, `omp-app_<version>.ipa`, installed with a free Apple ID from a computer. It keeps the server's address and key in the iPhone's Keychain and takes the app's updates from the server; see [The iPhone app](ios.md).

## How do I get notifications on a device?

Open Settings → App → Notifications on that device and turn on **Notifications on this device**; the system asks you to allow them. The device then gets a notification when a chat starts waiting for you (a question, an approval) or a reply ends, while no page of the app shows that chat. The chat of an [agent made with a form](using.md#agents-made-with-a-form) takes many turns by itself, so it is told of when its job asks you something, has failed, or is done and was yours. Tapping one opens the app at that chat. The same section sends a test and lists the other devices that get them, each with Remove.

- **iPhone and iPad:** only the Home Screen app can get them (see above); in Safari the section says how.
- **The desktop window** shows its own notifications and needs nothing here.
- Notifications travel through the browser's push service, encrypted for the device; the server keeps its keys and the devices' subscriptions in `push.json` in the app data folder ([Configuration](configuration.md#the-app-data-folder)).

**Undo:** turn it off on the device, or Remove it in the list.

### Notifications through Bark

An iPhone app that cannot get notifications of its own (the omp app, when a free Apple ID signs it, which gives no push) can get them through [Bark](https://github.com/Finb/Bark), an iPhone app that takes pushes from a server. In Settings → App → Notifications → **Bark**, give the Bark server (`https://api.day.app`, or your own bark-server) and the device key the Bark app shows; if you turned on encryption in the Bark app, give its key too (AES-CBC, 16, 24 or 32 characters), and the notifications' words then travel encrypted end to end. Every notification the app sends then also goes to Bark: the same ones, at the same moments, a newer one about a chat replacing the older. Tapping one opens that chat in the omp RN app. **Send a test** sends one to every device and to Bark. The keys stay on the server, in `push.json`; the page never shows them again.

**Undo:** **Remove** in the same place.

## How do I open another computer's server in the desktop window?

The window normally opens the app on this computer's own server. It can open the server on another computer instead, at the address that computer serves the app at (as above):

```bash
omp-app-desktop --remote 'https://omp.example.com'   # keeps the address and opens that server
omp-app-desktop --local                              # back to this computer's own server
```

You can do the same inside the window. In **Settings → App → Server**, type the address in "Connect to another server" and press **Connect**; the list above it shows "This computer" and each server the window opened before, with an **Open** button. The palette (Ctrl+K) has "Connect to another server…", "Use this computer's server" and "Open the server on <computer>".

The window keeps the address in `~/.config/omp-app/desktop-server` (under `$XDG_CONFIG_HOME` when that is an absolute path), a file only your account can read, and opens that server at every launch, starting nothing on this computer. The first time, it pairs with that server like any other device. Only an `https://` address is accepted.

If the other computer does not answer, the window shows "omp app could not reach" with its name: it may be off, out of this computer's reach, or not serving the app at that address. If it answers but the app does not open there, the window says "omp app did not open on" that computer, with the reason.

**Undo:** run `omp-app-desktop --local`, or choose "Use this computer's server". Remove the window from the other computer's Devices list if you no longer want it paired.

## How do I share a port with my devices?

The side panel's **Ports** panel lists the services running on this computer, so that you can open one on a paired device: a web page a chat started, for example. **Share** a service, then press **Open**: it opens in the browser on the device you are using, at this computer's address for shares on a port of its own. That address is its Tailscale address when it has one, or the one `OMP_APP_SHARE_ADDRESS` names (see [Configuration](configuration.md#environment-variables)); a share is plain HTTP there, so give it an address on a network you trust. **Copy link** copies a link that works once, within a minute.

- Only devices paired with the app get in. A one-time ticket from the app signs a device in to that one share.
- A service that a chat starts on a port someone picked (a dev server's 3000, 5173 or 8080) is shared by itself once it has listened for 5 seconds, and the chat shows a line with **Open**. Several share that one line, with a link to each, and it goes when the last of them stops. At most three of a chat's services are shared this way at once, and in a chat whose services keep stopping within 10 minutes (one that runs tests) a new one is only once it has listened that long; the others are listed, with **Share**. A service on a port the system handed out at random (Linux hands those out from its `net.ipv4.ip_local_port_range`, 32768–60999 unless changed), such as a test server or an editor's own port, and a debugger's port (2345, 5005, 5678, 9222, 9229) are only listed: **Share** opens them. The panel lists a chat's services first, under "Started by your chats, or shared"; every other port is folded under "Other services on this machine".
- An HTML file written in a chat's folder can be shared as a page, from the write's card in the chat or from the Files panel: **Share as a page**, then **Open in browser**. Shared pages are listed under "Pages". The iPhone app has the same on the file it shows, with **Copy link** and **Stop sharing** beside it.
- A share ends when its service stops (the panel then says "This share ended: the service stopped."), when you press **Stop sharing**, or after 12 hours unused. The app, remote login, sync and network tools, databases, browsers and omp's browser relay are never shared: the panel says "Never shared: it is on the never-share list."
- With no address for shares, the panel says "This machine has no address for shares, so nothing can be shared." Set `OMP_APP_SHARE_ADDRESS` to an address of this computer that your devices reach (see [Configuration](configuration.md#environment-variables)).

**Undo:** press **Stop sharing**, or stop the service itself.
