# Install omp app

omp app is a server on a Linux computer that keeps your AI chats, and a page or window that shows them. This page takes you to a first answer in a chat. It then explains how to start the app at login, update it, and remove it. The iPhone app has [a page of its own](ios.md).

## The shortest way

Use these steps on Ubuntu 24.04 or newer, or Debian 13, on a 64-bit Intel or AMD computer where `uname -m` prints `x86_64`. The computer can be the one you use directly or a server you access with `ssh`. Type the commands as your own user, not as root. You also need an account or API key with an AI model provider, such as Anthropic, OpenAI, Google, OpenRouter, or DeepSeek.

**Step 1. Download, check and install it.** Copy the whole block into a terminal on the computer where the app will run. On a server, use your `ssh` session:

<!-- guide-check: installed -->
```bash
sudo apt update
site=https://github.com/BarryTheShen/omp-app/releases/latest/download
wget -O SHA256SUMS $site/SHA256SUMS
file=$(grep -o 'omp-app_[0-9.]*_amd64.deb' SHA256SUMS)
wget -O $file $site/$file
sha256sum -c --ignore-missing SHA256SUMS && sudo apt install ./$file
```

When `apt` asks whether to continue, press Enter. You should see the file name followed by `OK`. At the end, you should see `Setting up omp-app`. A final line that begins with `N: Download is performed unsandboxed` is harmless.

**Step 2. Start it.**

<!-- guide-check: started -->
```bash
systemctl --user start omp-app
systemctl --user is-active omp-app
```

You should see `active`. From then on, the app starts automatically each time you log in and runs without a window. On a server, the app should also start when nobody logs in. Type this command on the server once:

<!-- guide-check: linger -->
```bash
sudo loginctl enable-linger "$USER"
```

**Step 3. Open it.** On the computer you use directly, type `omp-app`. Your browser opens with the app. On a server without a browser, use this command to print the link:

<!-- guide-check: link -->
```bash
omp-app --no-open
```

You should see `omp app <version> is already running.` and a link like `http://127.0.0.1:4317/#token=…`. The link works only on the server. To access it from the computer you use directly, open a second terminal there. Type this command with the name you use to log in to your server, and leave the command running. It prints nothing:

<!-- guide-check: skip, it leads from another computer -->
```bash
ssh -N -L 4317:127.0.0.1:4317 you@your-server
```

Then open the whole link in the browser on the computer you use directly.

**Step 4. Sign in to a model.** The app opens to a new chat. Select **Settings** at the foot of the chat list, then **Providers**. Under "Sign-in", choose your provider from the list "Sign in to a provider". Type part of its name to find it, then select **Sign in**. What the provider needs appears below it. **Open the sign-in page** opens the provider's page. Enter the key or code from that page in the field. Select **Finish sign-in** and wait a few seconds until your provider appears in the list with your account. If you already use omp on this computer, your sign-ins are available, and you can skip this step.

**Step 5. Say hello.** Press Escape to close the settings. Open **Select a model** under the message box and choose any model. Type `Hello` in the message box and press Enter. After a few seconds, the model's answer appears under your message. The app is set up. The chat list now contains this chat under a name that the app assigns automatically.

**Next:** [open it on your phone](devices.md#the-shortest-way-your-phone-with-tailscale). [Using the app](using.md) explains notifications, other computers, and everything else the app does. If a step shows something else, see [Troubleshooting](troubleshooting.md).

## Which file is for whom?

The [releases page](https://github.com/BarryTheShen/omp-app/releases) lists all files for each version. Use the newest version. `<version>` represents its number, such as `0.3.3065`.

| You want | Take |
|---|---|
| The app in your browser on Linux, either on this computer or on a server. The app starts at login. The package also includes the `omp-app` command. Choose this file if you are unsure, or if you want to use the app on your phone or other computers. | `omp-app_<version>_amd64.deb` |
| The app in its own window on Linux | `omp-app-desktop_<version>_amd64.deb` |
| The app in its own window on a Mac with Apple silicon | `omp-app-desktop_<version>_aarch64.dmg` |
| The app in its own window on Windows (x64) | `omp-app-desktop_<version>_x64-setup.exe` |
| The iPhone and iPad app ([its guide](ios.md)) | `omp-app_<version>.ipa`, or `omp-app-watch_<version>.ipa` with the Apple Watch app |
| The chat in the sidebar of Firefox or Zen | `omp-app-zen_<version>.xpi` ([its guide](integrations.md#how-do-i-get-the-chat-into-my-browser-or-vs-code)) |
| The chat in the side panel of Chrome or Edge | `omp-app-chrome_<version>.zip` ([its guide](integrations.md#how-do-i-get-the-chat-into-my-browser-or-vs-code)) |
| The chat in VS Code | `omp-app-vscode_<version>.vsix` ([its guide](integrations.md#how-do-i-get-the-chat-into-my-browser-or-vs-code)) |
| The checksums that show whether a download is complete, and their signature | `SHA256SUMS`, `SHA256SUMS.sig` |

The two Linux packages share no files, so you can install both. The window then opens the app that is already running. Your chats are the same in both.

Each package includes omp, the coding agent that runs the chats. You do not need to install anything else. If omp is already on your computer, the app does not run it. It does use that omp's settings, sign-ins, and chats (`~/.omp`).

Two features need more than the package. You can chat without them. The Browser panel's browser needs Google Chrome or Chromium. Your other devices need an HTTPS address for the app ([Other devices](devices.md)).

## How do I install the window on Linux?

The window requires Ubuntu 24.04 or newer, or Debian 13, with a desktop. Copy the entire block into a terminal:

<!-- guide-check: window -->
```bash
sudo apt update
site=https://github.com/BarryTheShen/omp-app/releases/latest/download
wget -O SHA256SUMS $site/SHA256SUMS
file=$(grep -o 'omp-app-desktop_[0-9.]*_amd64.deb' SHA256SUMS)
wget -O $file $site/$file
sha256sum -c --ignore-missing SHA256SUMS && sudo apt install ./$file
```

You should see the file name followed by `OK`, and `Setting up omp-app-desktop` at the end. Then open "omp app" from the applications menu or type `omp-app-desktop`. The window shows "Starting omp app" for a few seconds, or for up to a minute the first time. It then shows a new chat. Continue with steps 4 and 5 of [the shortest way](#the-shortest-way).

The window uses the app's server if it already runs on this computer, or starts one in your home folder. Closing the window does not stop the server, so chats continue working. If both packages are installed, the menu has two entries named "omp app". One opens the window. The other opens a terminal that runs `omp-app`.

## Can I use it on macOS or Windows?

You can use the window, but the command `omp-app` and its service are available only on Linux. The window starts its own server, as it does on Linux. After you open it, continue with steps 4 and 5 of [the shortest way](#the-shortest-way). The files are not yet signed by Apple or Microsoft, so each system asks once whether you intend to open them.

**On a Mac with Apple silicon:**

1. Download `omp-app-desktop_<version>_aarch64.dmg` from the [releases page](https://github.com/BarryTheShen/omp-app/releases), open it, and drag the app to Applications.
2. Open the app. macOS says that it could not check it. Select "Done", not "Move to Trash".
3. Open System Settings → Privacy & Security, scroll down to Security, and select "Open Anyway" beside the app's name. The button is available for about an hour after step 2. Enter your password. After that, the app opens like any other app. ([Apple's page about it](https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unknown-developer-mh40616/mac). Since macOS 15, a right-click and selecting Open no longer works.)

**On Windows (x64):**

1. Download `omp-app-desktop_<version>_x64-setup.exe` from the [releases page](https://github.com/BarryTheShen/omp-app/releases) and open it.
2. When Windows says "Windows protected your PC", select "More info", then "Run anyway".
3. Follow the installer. It installs the app for your account and does not need administrator access.

To check a download, compare the output of `shasum -a 256 <file>` on a Mac with the same-named `.sha256` file. In PowerShell, compare the output of `Get-FileHash <file>` with that file. Agent access and **Update this app** are available only on Linux for now. On these systems, the window names the newer version, and you download it as described above.

## How do I open it, and which link is it?

`omp-app` opens the app in your browser. If the app is not running, `omp-app` starts the server in that terminal and says so. Press Ctrl+C or close the terminal to stop the server and the chats in it. If the app is already running, `omp-app` prints "is already running" with the version and link, then opens the link in your browser. `omp-app --no-open` prints the link without opening it. `omp-app <folder>` opens the app on that folder.

The link, `http://127.0.0.1:4317/#token=…`, stays the same when the app or computer starts again, so you can keep it as a bookmark. The link works only on the server's computer. The text after `#token=` signs your browser in, so do not share it with anyone. The page removes the token from the address bar. Every other device [pairs once](devices.md) instead. If port 4317 is taken, the link uses another number. Use that number wherever this guide says 4317.

## How do I start the app at login?

The app already starts at login. The `omp-app` package includes a user service for this, `omp-app.service`.

The service runs the app's server in the background in your home folder, without a window or a browser. It is enabled for every user of the computer and starts again after a failure. These three commands control it. Run them as your own user, and use `sudo` only for the last one:

<!-- guide-check: service -->
```bash
systemctl --user status omp-app       # is it running, and since when?
systemctl --user restart omp-app      # stop it and start it again
sudo loginctl enable-linger "$USER"   # start it with the computer, before anybody logs in
```

- Without the last command, the service starts only after you log in and stops when you log out. If the computer restarts, the app does not return until you log in again. Run `sudo loginctl disable-linger "$USER"` to undo this.
- **Stop it until the next login:** Run `systemctl --user stop omp-app`.
- **Keep it from starting at all:** Run `systemctl --user mask --now omp-app`. Run `systemctl --user unmask omp-app` to undo this. (`disable` does not prevent this because the package enabled the service for every user.)
- **See what went wrong:** `omp-app logs` shows the location of the app's own log and its last 100 lines. `journalctl --user -u omp-app` shows what the service printed.

To set environment variables for the service, see [Configuration](configuration.md#how-do-i-set-variables-for-the-user-service).

## How do I update the app and its server?

In Settings → App → **About and updates**, select **Update** in the Server row.

**In the app.** When a newer version is available, the app shows a card with **Later**, and with **Update** if the app can update itself. Settings → App → About and updates shows the same. Select **Check for updates** to check now.

- **The server:** **Update** downloads the new version of the `omp-app` package, checks it against the signed sums, installs it, and restarts the server. Open pages load again automatically. The app must run as the user service, and `sudo` must not require a password. Many rented servers meet this condition. Elsewhere, Settings says why the app cannot update the server and shows the command to enter. After an update, **Restore** with the number of the previous version installs that version again. While there are [chats on pi](using.md#chats-on-pi) on the computer, it does not install a version older than the last one without pi, because older versions do not know these chats.
- **The window on Linux:** **Update** in the Desktop app row installs the newer window and asks for your password.

**By hand.** Repeat [step 1](#the-shortest-way). The same block downloads the newest version and installs it over the old one. For the window, use [its block](#how-do-i-install-the-window-on-linux). Then restart the server. The old version continues to run until you restart it. The first command reads the service's own file again:

<!-- guide-check: restarted -->
```bash
systemctl --user daemon-reload
systemctl --user restart omp-app
```

- **You started the server in a terminal with `omp-app`:** press Ctrl+C there, then enter `omp-app` again.
- **The window started it** (you have only the window's package): end it with `pkill -u "$USER" -f omp-app-desktop-server`, then open the window again.

`omp-app --version` prints the installed version. `omp-app --no-open` prints the version of the running server. After the restart, both versions are the new one. Settings, chats, paired devices, and sign-ins stay. Each version of the app includes the version of omp that it was built for, so an update of the app also updates omp in your chats.

**What happens to chats that are working?** A restart stops them, and a reply that is being written is cut off. When the server is back, the chat is told about the interruption and continues automatically. Nothing already written is lost. Restart when no chat is working, or select [**Pause**](using.md#pause-a-chat) in chats that are working. To let chats run through a restart, see `OMP_APP_DETACHED_HOSTS` in [Configuration](configuration.md#environment-variables).

A page that was open during the update may say "The app was updated. Reload to use the new version." Select **Reload**.

## How do I uninstall it?

If you gave the app an address for your other devices, first [stop serving it](devices.md#how-do-i-take-the-address-away). Follow step 1 there. You do not need step 2.

First stop the app's server, because it would keep running. Then remove the package:

<!-- guide-check: removed -->
```bash
systemctl --user stop omp-app
sudo apt remove omp-app
```

To uninstall the window, close it and remove its package. If the window started the server, stop that server too with `pkill -u "$USER" -f omp-app-desktop-server`.

<!-- guide-check: window_removed -->
```bash
sudo apt remove omp-app-desktop
```

If you ran `sudo loginctl enable-linger "$USER"` only for the app, run `sudo loginctl disable-linger "$USER"` to undo it.

Your chats and settings stay in your home folder. If you install the app again, everything is as before. To delete what the app kept, remove its folders. This permanently deletes your Workbench threads, to-do list, wake-ups, paired devices, and unsent texts. It also deletes the settings of the window and the service. Your chats on omp stay, because they belong to omp. Only [chats on pi](using.md#chats-on-pi) belong to the app and are deleted with its folder. To keep them, copy `~/.omp/agent/app/chats` to another place first:

<!-- guide-check: folders -->
```bash
rm -rf ~/.local/state/omp-app ~/.omp/agent/app ~/.config/omp-app ~/.local/share/omp-app ~/.config/systemd/user/omp-app.service.d
```

The folder `~/.omp` remains. It is omp's own folder, with its settings, its sign-ins, and all your chats on omp. Remove it only if you want to delete those too. Run `pgrep -fa omp-app` to check whether any part of the app still runs. The command prints nothing if nothing runs.

## How do I check who made a download?

`sha256sum` shows that a file is intact. The signature in `SHA256SUMS.sig` shows who made it, because only the project's releases have the key that signs it. The app checks the signature itself when it updates. To check it by hand, run these commands in the folder with `SHA256SUMS`:

<!-- guide-check: skip, only a published release has a signature -->
```bash
wget -O SHA256SUMS.sig https://github.com/BarryTheShen/omp-app/releases/latest/download/SHA256SUMS.sig
printf '%s\n' '-----BEGIN PUBLIC KEY-----' \
  MCowBQYDK2VwAyEAr7iju7YdDspD6Xjic2s4JrEkNEUVsUF58jvv1C4lAYU= '-----END PUBLIC KEY-----' > omp-app-key.pem
openssl pkeyutl -verify -rawin -pubin -inkey omp-app-key.pem -sigfile SHA256SUMS.sig -in SHA256SUMS
```

The command should display `Signature Verified Successfully`.

## Where does the app keep its files?

| Folder | What is in it |
|---|---|
| `/usr/bin`, `/usr/lib/omp-app`, `/usr/lib/omp-app-desktop`, `/usr/share/omp-app`, `/usr/lib/systemd/user` | What the packages install: the commands, the program that runs the chats, the web app, and the service. `apt remove` removes it. |
| `~/.local/state/omp-app` | The app's log, launch token, and record of the running server. |
| `~/.omp/agent/app` | The app's data, including Workbench threads, the to-do list, drafts, paired devices, and more. |
| `~/.config/omp-app` | The server addresses that the window keeps. |
| `~/.local/share/omp-app/desktop-window` | The window's web data, such as its pairing key and page settings. |
| `~/.omp/agent` | omp's own folder, with its settings (`config.yml`) and every chat on omp. omp in a terminal uses the same files. |

[Configuration](configuration.md#where-does-the-app-keep-its-data) describes what each app folder contains and which variables move the folders.
