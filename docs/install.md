# Install omp app

omp app is a server with your AI chats on a Linux computer, and a page (or a window) that shows them. This page brings you from nothing to a first answer in a chat, then says how to start it at login, update it and remove it. The iPhone app has [a page of its own](ios.md).

## The shortest way

For **Ubuntu 24.04 or newer, or Debian 13,** on a 64-bit Intel or AMD computer (`uname -m` prints `x86_64`): the computer you sit at, or a server you reach with `ssh`. Type the commands as your own user, not as root. You also need an account or an API key at a provider of AI models, such as Anthropic, OpenAI, Google, OpenRouter or DeepSeek.

**Step 1. Download, check and install it.** Copy the whole block into a terminal on the computer the app is to run on (on a server: in your `ssh` session):

<!-- guide-check: installed -->
```bash
sudo apt update
site=https://github.com/BarryTheShen/omp-app/releases/latest/download
wget -O SHA256SUMS $site/SHA256SUMS
file=$(grep -o 'omp-app_[0-9.]*_amd64.deb' SHA256SUMS)
wget -O $file $site/$file
sha256sum -c --ignore-missing SHA256SUMS && sudo apt install ./$file
```

When `apt` asks whether to continue, press Enter. You should see the file's name with `OK`, and at the end `Setting up omp-app`. A last line that begins with `N: Download is performed unsandboxed` does no harm.

**Step 2. Start it.**

<!-- guide-check: started -->
```bash
systemctl --user start omp-app
systemctl --user is-active omp-app
```

You should see `active`. From now on the app starts by itself each time you log in, and runs without a window. On a server it should also start when nobody logs in, so type there once:

<!-- guide-check: linger -->
```bash
sudo loginctl enable-linger "$USER"
```

**Step 3. Open it.** On the computer you sit at, type `omp-app`: your browser opens with the app. On a server, which has no browser, let it print the link instead:

<!-- guide-check: link -->
```bash
omp-app --no-open
```

You should see `omp app <version> is already running.` and a link, `http://127.0.0.1:4317/#token=…`. The link works only on the server itself, so lead it to the computer you sit at: open a second terminal there, type this with the name you log in to your server with, and leave it running (it prints nothing):

<!-- guide-check: skip, it leads from another computer -->
```bash
ssh -N -L 4317:127.0.0.1:4317 you@your-server
```

Then open the whole link in the browser of the computer you sit at.

**Step 4. Sign in to a model.** The app opens on a new chat. Press **Settings** at the foot of the chat list, then **Providers**. Under "Sign-in" choose your provider in the list "Sign in to a provider" (type a part of its name to find it) and press **Sign in**. What the provider needs shows below it: **Open the sign-in page** leads to its page, and the key or the code from there goes into the field. Press **Finish sign-in** and wait a few seconds, until your provider stands in the list with your account. (If you use omp on this computer already, its sign-ins are there, and you can skip this step.)

**Step 5. Say hello.** Press Escape to close the settings. Press **Select a model** under the message box and pick one; any will do. Type `Hello` into the message box and press Enter. After a few seconds the model's answer stands under your message: the app is set up. The chat list now has this chat, under a name that the app gives it by itself.

**Next:** [open it on your phone](devices.md#the-shortest-way-your-phone-with-tailscale). Notifications, other computers and everything else the app does are in [Using the app](using.md). When a step shows something else, look in [Troubleshooting](troubleshooting.md).

## Which file is for whom?

The [releases page](https://github.com/BarryTheShen/omp-app/releases) has all files of each version. Take the newest version. `<version>` stands for its number, such as `0.3.3065`.

| You want | Take |
|---|---|
| The app in your browser, on Linux: on this computer or on a server, started at login. It also brings the command `omp-app`. This is the one to take when you are not sure, and the one for your phone and your other computers. | `omp-app_<version>_amd64.deb` |
| The app in a window of its own, on Linux | `omp-app-desktop_<version>_amd64.deb` |
| The window on a Mac with Apple silicon | `omp-app-desktop_<version>_aarch64.dmg` |
| The window on Windows (x64) | `omp-app-desktop_<version>_x64-setup.exe` |
| The iPhone and iPad app ([its guide](ios.md)) | `omp-app_<version>.ipa`, or `omp-app-watch_<version>.ipa` with the Apple Watch app |
| The chat in the side bar of Firefox or Zen | `omp-app-zen_<version>.xpi` ([its guide](integrations.md#how-do-i-get-the-chat-into-my-browser-or-vs-code)) |
| The chat in the side panel of Chrome or Edge | `omp-app-chrome_<version>.zip` ([its guide](integrations.md#how-do-i-get-the-chat-into-my-browser-or-vs-code)) |
| The chat in VS Code | `omp-app-vscode_<version>.vsix` ([its guide](integrations.md#how-do-i-get-the-chat-into-my-browser-or-vs-code)) |
| The sums that show whether a download is whole, and their signature | `SHA256SUMS`, `SHA256SUMS.sig` |

The two Linux packages share no file, so you can have both. The window then opens the app that runs already, and your chats are the same in both.

omp, the coding agent that the chats run on, is inside each package: nothing else has to be installed. An omp that is on your computer already is not used to run chats, but its settings, sign-ins and chats (`~/.omp`) are: the app shows and uses them.

Two things need something more, and neither is needed to chat: the Browser panel's own browser needs Google Chrome or Chromium, and your other devices need an HTTPS address for the app ([Other devices](devices.md)).

## How do I install the window on Linux?

It needs Ubuntu 24.04 or newer, or Debian 13, with a desktop. Copy the whole block into a terminal:

<!-- guide-check: window -->
```bash
sudo apt update
site=https://github.com/BarryTheShen/omp-app/releases/latest/download
wget -O SHA256SUMS $site/SHA256SUMS
file=$(grep -o 'omp-app-desktop_[0-9.]*_amd64.deb' SHA256SUMS)
wget -O $file $site/$file
sha256sum -c --ignore-missing SHA256SUMS && sudo apt install ./$file
```

You should see the file's name with `OK`, and at the end `Setting up omp-app-desktop`. Then open "omp app" from the applications menu, or type `omp-app-desktop`. The window says "Starting omp app" for a few seconds, the first time for up to a minute, and then shows a new chat. Go on with steps 4 and 5 of [the shortest way](#the-shortest-way).

The window uses the app's server that runs on this computer already, or starts one on your home folder. Closing the window does not stop the server, so chats go on working. With both packages installed, the menu has two entries named "omp app": one opens the window, the other a terminal that runs `omp-app`.

## Can I use it on macOS or Windows?

The window, yes; the command `omp-app` and its service are Linux's only. The window starts a server of its own, as on Linux. Then go on with steps 4 and 5 of [the shortest way](#the-shortest-way). The files are not signed with Apple or Microsoft yet, so each system asks once whether you mean it.

**On a Mac with Apple silicon:**

1. Download `omp-app-desktop_<version>_aarch64.dmg` from the [releases page](https://github.com/BarryTheShen/omp-app/releases), open it and drag the app to Applications.
2. Open the app. macOS says that it could not check it. Press "Done", not "Move to Trash".
3. Open System Settings → Privacy & Security, scroll down to Security, and press "Open Anyway" beside the app's name. The button is there for about an hour after step 2. Enter your password. From then on it opens like any other app. ([Apple's page about it](https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unknown-developer-mh40616/mac). Since macOS 15, a right-click and Open no longer does it.)

**On Windows (x64):**

1. Download `omp-app-desktop_<version>_x64-setup.exe` from the [releases page](https://github.com/BarryTheShen/omp-app/releases) and open it.
2. When Windows says "Windows protected your PC", press "More info", then "Run anyway".
3. Follow the installer. It installs for your account and needs no administrator.

To check a download, compare what `shasum -a 256 <file>` prints on a Mac, or `Get-FileHash <file>` in PowerShell, with the file of the same name that ends in `.sha256`. Agent access and **Update this app** are Linux's for now: on these systems the window names the newer version, and you download it as above.

## How do I open it, and which link is it?

`omp-app` opens the app in your browser. When the app does not run yet, it starts the server in that terminal and says so: then Ctrl+C, or closing the terminal, stops the server and the chats in it. When it runs already, `omp-app` prints "is already running" with the version and the link, and opens the browser on it. `omp-app --no-open` prints the link and opens nothing; `omp-app <folder>` opens the app on that folder.

The link, `http://127.0.0.1:4317/#token=…`, stays the same when the app or the computer starts again, so you can keep it as a bookmark. It works on the app's own computer only. What stands after `#token=` signs your browser in, so give it to nobody; the page takes it out of the address bar. Every other device [pairs once](devices.md) instead. When port 4317 is taken, the link has another number: then use that one wherever this guide says 4317.

## How do I start the app at login?

The app starts at login by itself, as a user service.

The service is called `omp-app.service`. The `omp-app` package brings it, and it runs the app's server in the background on your home folder, with no window or browser open. It is turned on for every user of the computer, and starts again after a failure. Three commands more are good to know; type them as your own user, without `sudo` but for the last:

<!-- guide-check: service -->
```bash
systemctl --user status omp-app       # is it running, and since when?
systemctl --user restart omp-app      # stop it and start it again
sudo loginctl enable-linger "$USER"   # start it with the computer, before anybody logs in
```

- Without that last one the service starts only once you log in, and stops when you log out. A server that is restarted comes back without the app until then. `sudo loginctl disable-linger "$USER"` undoes it.
- **Stop it until the next login:** `systemctl --user stop omp-app`.
- **Keep it from starting at all:** `systemctl --user mask --now omp-app`; `systemctl --user unmask omp-app` undoes it. (`disable` does not do it, as the package turned the service on for every user.)
- **See what went wrong:** `omp-app logs` shows where the app's own log is, and its last 100 lines; `journalctl --user -u omp-app` shows what the service printed.

To give the service environment variables, see [Configuration](configuration.md#how-do-i-set-variables-for-the-user-service).

## How do I update the app and its server?

Update the server to the newer version in Settings → App, with **Update server**.

**In the app.** When a newer version is out, a card in the app says so, with **Update** when the app can do it itself, and **Later**. Settings → App → omp app says the same, and **Check for updates** looks now.

- **Update server** downloads the new version of the `omp-app` package, checks it against the signed sums, installs it and restarts the server; pages that are open load again by themselves. It needs the app to run as the user service, and `sudo` without a password (many rented servers have it so). Elsewhere the section says why it cannot, and shows the command for you to type. After an update, **Go back** installs the version before it. With chats on pi on the computer it goes no further back than the last release without pi: older ones do not know such chats.
- **Update this app**, in the window on Linux, installs the newer window and asks for your password.

**By hand.** Do [step 1](#the-shortest-way) again: the same block downloads the newest version and installs it over the old one. For the window take [its block](#how-do-i-install-the-window-on-linux). Then restart the server, as the old version runs on until you do (the first command reads the service's own file anew):

<!-- guide-check: restarted -->
```bash
systemctl --user daemon-reload
systemctl --user restart omp-app
```

- **You started the server in a terminal with `omp-app`:** press Ctrl+C there, and type `omp-app` again.
- **The window started it** (you have only the window's package): end it with `pkill -u "$USER" -f omp-app-desktop-server`, and open the window again.

`omp-app --version` prints the version that is installed, and `omp-app --no-open` the version of the server that runs: after the restart both are the new one. Settings, chats, paired devices and sign-ins stay. Each version of omp app brings the omp that it is built for, so your chats' omp is updated with it.

**Do chats that are working survive an update?** A restart stops them. A reply that was being written is cut off; its chat is told so when the server is back, and goes on by itself. Nothing already written is lost. Best restart when no chat works, or press [**Pause**](using.md#pause-a-chat) in those that do. To let chats run on through a restart, see `OMP_APP_DETACHED_HOSTS` in [Configuration](configuration.md#environment-variables).

A page that was open during the update may say "The app was updated. Reload to use the new version.": press **Reload**.

## How do I uninstall it?

If you gave the app an address for your other devices, first [stop serving it](devices.md#how-do-i-take-the-address-away) (step 1 there; step 2 is not needed).

To uninstall the app, stop its server (`systemctl --user stop omp-app`), which goes on running otherwise, and remove its package (`sudo apt remove omp-app`):

<!-- guide-check: removed -->
```bash
systemctl --user stop omp-app
sudo apt remove omp-app
```

For the window, close it and remove its package. If the window had started the server, end that one too, with `pkill -u "$USER" -f omp-app-desktop-server`.

<!-- guide-check: window_removed -->
```bash
sudo apt remove omp-app-desktop
```

If you typed `sudo loginctl enable-linger "$USER"` for the app alone, `sudo loginctl disable-linger "$USER"` undoes it.

Your chats and settings stay in your home folder: Install the app again to update, and everything is there as before. To delete what the app itself kept (Workbench's threads, the to-do list, wake-ups, the paired devices, unsent texts, the window's settings) and what you set for its service, remove its folders. Nothing brings these back. Your chats stay, as they belong to omp. Only [chats on pi](using.md#chats-on-pi) are the app's own and go with its folder: to keep them, copy `~/.omp/agent/app/chats` to another place first.

<!-- guide-check: folders -->
```bash
rm -rf ~/.local/state/omp-app ~/.omp/agent/app ~/.config/omp-app ~/.local/share/omp-app ~/.config/systemd/user/omp-app.service.d
```

What is left then is `~/.omp`, omp's own folder: its settings, its sign-ins and your chats on it. Remove it only if you want to lose those too. `pgrep -fa omp-app` shows whether anything of the app still runs: it prints nothing then.

## How do I check who made a download?

`sha256sum` says whether a file is whole. Who made it says the signature: `SHA256SUMS.sig` is made with a key that only the project's releases have. The app checks it by itself when it updates; by hand, in the folder with `SHA256SUMS`:

<!-- guide-check: skip, only a published release has a signature -->
```bash
wget -O SHA256SUMS.sig https://github.com/BarryTheShen/omp-app/releases/latest/download/SHA256SUMS.sig
printf '%s\n' '-----BEGIN PUBLIC KEY-----' \
  MCowBQYDK2VwAyEAr7iju7YdDspD6Xjic2s4JrEkNEUVsUF58jvv1C4lAYU= '-----END PUBLIC KEY-----' > omp-app-key.pem
openssl pkeyutl -verify -rawin -pubin -inkey omp-app-key.pem -sigfile SHA256SUMS.sig -in SHA256SUMS
```

You should see `Signature Verified Successfully`.

## Where does the app keep its files?

| Folder | What is in it |
|---|---|
| `/usr/bin`, `/usr/lib/omp-app`, `/usr/lib/omp-app-desktop`, `/usr/share/omp-app`, `/usr/lib/systemd/user` | What the packages install: the commands, the chat host, the web app and the service file. `apt remove` takes them away. |
| `~/.local/state/omp-app` | The app's log, the launch token and the record of the running server. |
| `~/.omp/agent/app` | The app's own data: Workbench's threads, the to-do list, drafts, the paired devices and more; also your [chats on pi](using.md#chats-on-pi), under `chats/`. |
| `~/.config/omp-app` | The server addresses the window keeps. |
| `~/.local/share/omp-app/desktop-window` | The window's own web data, such as its pairing key and its page settings. |
| `~/.omp/agent` | Not the app's: omp's own folder, with its settings file (`config.yml`) and every chat on omp. omp's terminal uses the same files. |

[Configuration](configuration.md#where-does-the-app-keep-its-data) says what each of the app's folders holds, and which variables move them.
