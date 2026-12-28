# Lantern Bay desktop

A desktop window for Lantern Bay. It opens the app in a window on the app's own server: on the one that already runs, or, when none runs, on one it starts itself (inside the package, nothing else to install). The window opens at once on a starting page, and shows the app when the server answers. A second launch brings the open window forward.

Closing the window leaves the server running, so chats keep going; stop it with `systemctl --user stop omp-app` when the user service runs it, else `kill $(jq .pid ~/.local/state/omp-app/instance.json)`.

The app can have several windows. Ctrl+Shift+N, or "New app window" in the command palette, opens another one on the same server (a window on a server on another computer opens its server again); so does "New Window" in the launcher's right-click menu, or `omp-app-desktop --new-window` while the app is open. The first window keeps its tabs and panes for the next start; the others start with one empty tab and keep theirs only until they close. Closing a window that is not the last closes it alone; closing the last one ends the app. A second launch brings forward the window that had the focus last.

The server the window starts uses port 4317, the port of the `omp-app` command and the user service, when it is free, so the web app keeps its stored settings (theme, sidebar, last chat) whichever of them started the server. When the port is busy, the server takes a free port instead.

A file the web app downloads (an attachment from a chat, a file from the Files panel, or the debug log from **Save debug log**, for example) is saved into your Downloads folder: the one set in `~/.config/user-dirs.dirs`, or `~/Downloads` when that setting is missing (the folder is created if it does not exist). It does not save into the folder the window was started from. In a terminal, `omp-app logs` and `omp-app debug-report` read the debug log too (see the main README).

A window showing a server on another computer can bring this computer's browser to that server's chats: Browser panel → Your own browser → **Use this computer's browser**. The window then runs its server program's `relay` command (`omp-app relay <the server's address>`, `src/relay.rs`), paired as the device "Browser relay on <computer>", which carries omp's relay extension's connection (127.0.0.1:9224 here) to the server over its own address. It starts again with the window while that stays chosen (`~/.config/omp-app/browser-relay` names the server), and stops with the app.

The window bundles the omp coding agent: every chat and every omp command runs omp's own command line, which the app builds from the omp package it pins and the package holds compiled (`/usr/lib/omp-app-desktop/chat-host`), never an omp installed on this computer. There is nothing to install.

The package is `omp-app-desktop` and its menu entry is "Lantern Bay". It does not replace or touch the `omp-app` command package.

## Prerequisites (Ubuntu 24.04 or newer)

The window needs glibc 2.39, which Ubuntu 24.04 has. The package declares that dependency.

1. The Linux libraries that Tauri 2 needs:

   ```
   sudo apt-get update
   sudo apt-get install -y libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
   ```

2. Rust (stable), with rustfmt and clippy:

   ```
   curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal -c rustfmt -c clippy
   . "$HOME/.cargo/env"
   ```

3. Bun 1.3.14, the version `release.yml` uses, and Bun 1.5.0 for the chat host: the Bun omp's release is built with (`packages/server/scripts/build-chat-host.ts` names it and refuses another). Unpack Bun 1.5.0 anywhere, for example from `https://github.com/oven-sh/bun/releases/download/bun-v1.5.0/bun-linux-x64.zip`, and name it in `CHAT_HOST_BUN`.

## Build the package

From the repository root:

```
bun install --frozen-lockfile
CHAT_HOST_BUN=/path/to/bun-1.5.0/bun bash packaging/build-desktop-deb.sh 0.1.451
```

The package lands in `dist/desktop/omp-app-desktop_0.1.451_amd64.deb`, with `SHA256SUMS` next to it.

The Rust build needs inputs that the build script creates and git ignores, all in `src-tauri/resources/`: the server (`omp-app-desktop-server`), the web app (`ui`), the chat host (`chat-host`) and omp's native addon files beside them. So on a fresh checkout, run the build script once before the Rust checks:

```
cd apps/desktop/src-tauri
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
```

## Install and remove

The window's package is `omp-app-desktop`. Each release lists it beside the terminal command's package (`omp-app`); the two do not depend on each other. To install the package built here:

```
sudo apt install ./dist/desktop/omp-app-desktop_<version>_amd64.deb
sudo apt remove omp-app-desktop
```

Removing the package removes its bundled omp too, and leaves the `omp-app` command package alone.

## macOS and Windows

The window also builds for macOS (Apple silicon, a `.dmg`) and Windows (x64, an installer, `omp-app-desktop_<version>_x64-setup.exe`, which installs for you without administrator rights), on that system, with Rust and the two Bun versions above (the Bun downloads named `bun-darwin-aarch64.zip` and `bun-windows-x64.zip`); on Windows, run the script in Git Bash. From the repository root:

```
bun install --frozen-lockfile
CHAT_HOST_BUN=/path/to/bun-1.5.0/bun bash packaging/build-desktop-bundle.sh 0.1.451
```

The bundle lands in `dist/desktop/`, with `SHA256SUMS` next to it. The platforms workflow builds both on GitHub's runners, starts each window with `packaging/smoke-desktop.ts` (the window must start its server, whose page then loads), and keeps the bundles with the run for a week.

The bundles are not signed yet, so the first start needs a confirmation: on macOS, right-click the app and choose Open; on Windows, choose "More info" and then "Run anyway" in SmartScreen's dialog.

On these systems some parts are Linux's for now: agent access (its panel says so), "Update this app" (it names the release to download instead), a remote server's own error page when its page does not open (the webview shows its own), and pasting files a file manager copied (pictures paste as the page receives them).

## Checks by hand

These three need a person at a real desktop: the automated runs use a virtual display, where the input method and the window manager differ.

1. Open "Lantern Bay" from the applications menu. Click New chat, click the message box, press Ctrl+K, and type `deb`. Expected: `deb` appears in the palette's search box (the one that reads "Search commands, files, chats and models" while it is empty). Press Escape. Expected: the palette closes. Write down what you see for each.
2. In a terminal, run this line. Expected: the input-method and display settings of the window, one per line (for example `XMODIFIERS=...`). If nothing prints, open "Lantern Bay" first, then run it again.

   ```
   tr '\0' '\n' < /proc/$(pgrep -n omp-app-desktop)/environ | grep -E 'XMODIFIERS|GTK_IM|QT_IM|GDK_BACKEND'
   ```

3. Copy a picture (a screenshot, for example), click New chat, click the message box, and press Ctrl+V. Expected: a chip named `Image 1` appears above the box, and the box reads `[Image #1, <width>x<height>]`. The automated runs use X11, so on GNOME's Wayland session this is the check that counts.
