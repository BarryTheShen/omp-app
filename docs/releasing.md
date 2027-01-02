# Releasing

How releases are made, how to build and check the packages yourself, and what an installed app does when a new version comes out. For installing a release, see the [README](../README.md). For the tests a release runs, see [testing.md](testing.md).

A release holds:

| File | What it is |
|---|---|
| `omp-app_<version>_amd64.deb` | The terminal command, `omp-app`, with its user service |
| `omp-app-desktop_<version>_amd64.deb` | The "omp app" window with its bundled server, for Linux |
| `omp-app-desktop_<version>_aarch64.dmg`, `omp-app-desktop_<version>_x64-setup.exe` | The window for macOS (Apple silicon) and Windows (x64), each with a `.sha256` file; added after the release is published |
| `omp-app-chrome_<version>.zip` | The Chrome and Edge side panel, to load unpacked |
| `omp-app-zen_<version>_unsigned.zip`, `omp-app-zen_<version>.xpi` | The Firefox and Zen sidebar; the `.xpi` only when Mozilla signed it ([apps/zen](../apps/zen/README.md)) |
| `omp-app-vscode_<version>.vsix` | The VS Code panel |
| `omp-app_<version>.ipa`, `omp-app-watch_<version>.ipa` | The iPhone and iPad app, and the same with the Apple Watch app, unsigned ([the iPhone app](ios.md)), each with a `.sha256` file; added after the release is published |
| `SHA256SUMS` | The SHA-256 of the Linux packages and the extensions, in the format `sha256sum -c` reads |
| `SHA256SUMS.sig` | Its signature ([below](#the-key-that-signs-a-release)) |

Every package and bundle holds its own chat host, built from the omp release the app pins, so none depends on an omp installed on the computer.

## The release workflow

`.github/workflows/release.yml` builds and publishes the release.

**When it runs.** On a schedule, at 01:23 and 13:23 UTC every day (off the hour, because GitHub delays scheduled runs at the start of an hour, its busiest time, and may drop them; a run can still start late), and by hand:

```bash
gh workflow run release.yml                  # the same checks as the schedule: builds only if the product changed
gh workflow run release.yml -f force=true    # builds even if nothing changed since the last release
```

It only ever builds `main` and never starts from a pull request. Only one run goes at a time. The job that builds runs on GitHub's hosted Ubuntu 24.04 runner and gives up after 60 minutes. Only GitHub-owned actions are allowed in the repository, so Bun and Rust are installed by steps that download a pinned version and check it against a checksum kept in the repository (Bun's in `packaging/get-bun.sh`).

**Who may write.** A build runs code of many hands: packages, compilers, the tools that pack the extensions. So the jobs that build (`build`, `desktop-other`, `iphone-app`) have a token that only reads, and pass their files on as the run's artifacts. Two small jobs run nothing but `gh` and may write releases and tags: `release` publishes what `build` made, and `add` puts the macOS, Windows and iPhone files beside it.

**Whether it builds.** The first step reads the version (below) and decides:

- if the release `v<version>` already exists, nothing is built;
- if there is no release yet, or `force` is set, it builds;
- otherwise it builds only when something in `apps/`, `packages/` or `packaging/`, or `bun.lock`, `package.json` or `tsconfig.base.json`, differs from the commit of the latest release. A change to the docs alone does not make a release.

**What it builds and checks**, in order:

1. Installs Bun 1.3.14 and, for the chat host, Bun 1.5.0, and runs `bun install --frozen-lockfile`.
2. Builds the terminal-command package with `packaging/build-deb.sh`, and smoke-tests it with `packaging/smoke-test.sh`.
3. Installs the libraries the window needs, Rust (stable) and a cache of Cargo's registry and build.
4. Builds the desktop package with `packaging/build-desktop-deb.sh`, and smoke-tests it under a virtual display with `packaging/desktop-smoke-test.sh`.
5. Copies the desktop package next to the other and adds its line to `SHA256SUMS`.
6. Builds the extensions: the Chrome and Edge panel (`bun run --cwd apps/zen build <version> --chrome`, zipped), the Firefox and Zen sidebar with Mozilla's checks (and Mozilla's signature when the repository has its key), and the VS Code panel (`vsce package`, at the versions `packaging/vsce/bun.lock` holds), each added to `SHA256SUMS`.
7. Writes the release notes, and hands everything over to `release`, which publishes it with checksums of exactly what goes out. The server's package it takes as it was right after its own check (step 2), before anything else was built.

Nothing is published until every step before it has passed: when a smoke test fails, the run fails and the release does not exist. `release` creates the GitHub release `v<version>`, titled `omp app <version>`, with the files above attached, tagged on the commit that was built.

**The install guide.** `guide` follows `docs/install.md` with the new packages on a clean Ubuntu (`packaging/guide-check.sh`, [what it does](testing.md#what-ci-runs)). It does not hold the release back: when it fails, the page and the packages no longer fit each other.

**macOS, Windows and the iPhone.** Once the release is published, `desktop-other` builds the window's bundle on GitHub's macOS and Windows runners from the released commit (`packaging/build-desktop-bundle.sh`) and checks that each window starts its server and that a chat on pi opens there (`packaging/smoke-desktop.ts`), and `iphone-app` builds the iPhone app's `.ipa` files. When all are done, `add` puts them on the release, each with its `.sha256` file. One that fails is missing there, and the others still come. Between releases, `native.yml` keeps the newest build of the iPhone app from `main` on the pre-release "iPhone app (latest)".

### The key that signs a release

`release` signs `SHA256SUMS` with an Ed25519 key, before anything is published. The key is the secret `RELEASE_KEY` of the repository's environment `release`, which only `main` may use. Its public half is in the server (`RELEASE_KEY` in `packages/server/src/ports/A0/app-updates.ts`) and in the desktop app (`apps/desktop/src-tauri/src/update.rs`): neither installs a release this key did not sign, so a package changed on the releases page is refused. Releases from before that have no signature, and go in by hand; only **Go back** installs one, from the package the server kept when it ran that release.

A fork that releases makes a key of its own, puts the second line of the public half in those two files, and keeps a copy of the key: without it no server that runs its releases takes another one by itself.

```bash
openssl genpkey -algorithm ed25519 -out release-key.pem
openssl pkey -in release-key.pem -pubout
gh secret set RELEASE_KEY --env release < release-key.pem   # after making the environment, open to main alone
```

### The version scheme

The version is `0.3.<number of commits on main>` (`git rev-list --count HEAD`). It only goes up, and it names exactly one commit. The packaging scripts take any version of the form `X.Y.Z` as their argument.

### The release notes

`packaging/release-notes.sh <version> <last release tag, or empty> <notes file>` writes them. They hold an Install section with the command for each package, then the list of what changed: the subject line of every commit since the last release that touched `apps/`, `packages/` or `packaging/` (the latest 80), or the latest 40 such commits for the first release. The notes are the commit subjects as written, which is why [CONTRIBUTING.md](../CONTRIBUTING.md#commit-messages) asks for subjects a user can read.

## The desktop workflow

`.github/workflows/desktop.yml` checks the window without making a release. It runs on pull requests that change `apps/desktop/**`, `packaging/build-desktop-deb.sh` or `packaging/desktop-smoke-test.sh`, and by hand, with read-only permissions; a newer run on the same ref cancels an older one. It installs the Linux libraries Tauri 2 needs, Rust (stable with `rustfmt` and `clippy`) and the two Bun versions, then:

1. checks the Rust formatting (`cargo fmt --check`);
2. builds the desktop package, version `0.3.<commits>`;
3. runs `cargo clippy --all-targets -- -D warnings` and `cargo test` in `apps/desktop/src-tauri`;
4. smoke-tests the package under a virtual display;
5. uploads `dist/desktop/` (the package and the smoke test's screenshots) as the build artifact `omp-app-desktop`, kept 14 days.

## Building packages locally

You need a checkout with `bun install --frozen-lockfile` done, `dpkg-deb`, and Bun 1.5.0 for the chat host: set `CHAT_HOST_BUN` to its path (without it, the script uses the `bun` on the path, and refuses it unless it is 1.5.0).

**The terminal command:**

```bash
CHAT_HOST_BUN=/path/to/bun-1.5.0/bun bash packaging/build-deb.sh 0.3.1
```

It builds the UI (`bun run build`), compiles `packages/server/scripts/omp-app.ts` into one program with Bun's runtime, and the version (`packages/server/scripts/build-server.ts`), with omp's native addon beside it (one file per CPU variant, `packages/server/scripts/native-addon.ts`; omp's browser relay, which the command runs, loads the addon), compiles the chat host (`packages/server/scripts/build-chat-host.ts`; pi is inside it, and what pi reads from the disk lies beside it, `packages/server/scripts/pi-program.ts`), and stages the package: `/usr/lib/omp-app/omp-app` (run as `/usr/bin/omp-app`, a link), `/usr/lib/omp-app/chat-host`, the native addon files and the folder `pi` beside them, `/usr/share/omp-app/ui`, an applications-menu entry (`packaging/omp-app.desktop`), the icon, and the user service (`packaging/omp-app.service`, installed at `/usr/lib/systemd/user/omp-app.service`). Its post-install script enables the service for every user (`systemctl --global enable omp-app.service`) and its pre-removal script turns that off again on removal. The result is `dist/release/omp-app_<version>_amd64.deb` and `dist/release/SHA256SUMS`.

**The window:**

```bash
CHAT_HOST_BUN=/path/to/bun-1.5.0/bun bash packaging/build-desktop-deb.sh 0.3.1
```

It needs Rust and the Linux libraries listed in [apps/desktop/README.md](../apps/desktop/README.md). It builds the UI, puts the UI, the compiled server (`omp-app-desktop-server`), the chat host with the folder `pi`, and omp's native addon files into `apps/desktop/src-tauri/resources/` (git-ignored), and has Tauri build the package (`bun run tauri build --bundles deb`), which it recompresses with xz. It then checks the package's name, version and contents, that it shares no file with the terminal command's package (so both can be installed), and that its menu entry is named "omp app" with a New Window action. The result is `dist/desktop/omp-app-desktop_<version>_amd64.deb` and `dist/desktop/SHA256SUMS`. If you set `CARGO_TARGET_DIR`, it must be an absolute path.

**Agent access alone,** for a server without the window (the window's package carries the same files): `bash packaging/build-device-deb.sh 0.3.1` makes `dist/device/omp-app-device_<version>_amd64.deb` ([apps/device](../apps/device/README.md)).

## Checking a package

```bash
bash packaging/smoke-test.sh dist/release/omp-app_<version>_amd64.deb

xvfb-run -a -s "-screen 0 1280x800x24" dbus-run-session -- \
  bash packaging/desktop-smoke-test.sh dist/desktop/omp-app-desktop_<version>_amd64.deb
```

- `packaging/smoke-test.sh` unpacks the package into a temporary folder and runs the installed command there, with its own home, state, agent and data folders; nothing outside the temporary folder is touched. It needs `bun` on the path and the repository's packages installed (one check asks the server for a chat on pi). What it checks is listed in [testing.md](testing.md#the-desktop-checks).
- `packaging/desktop-smoke-test.sh` runs the window under a virtual display and a private session bus, and refuses to run when `WAYLAND_DISPLAY` is set or `DISPLAY` is not a virtual display. It needs `xvfb`, `xdotool`, ImageMagick, `dbus-x11`, Python 3, and `bun` on the path (one check runs the fake model). Its screenshots go into a `screenshots` folder beside the package.

## How an installed app gets an update

**From inside the app** (Settings → App → About and updates, `packages/server/src/ports/A0/app-updates.ts`): the server looks for the newest release on GitHub. **Update** in the Server row downloads the release's `omp-app` package into the app data folder (`updates/`), checks it against the release's `SHA256SUMS` and those against the release's signature, and runs the install and the restart in a unit of its own outside the service (`systemd-run --user`), since restarting the service ends every process in it. It needs the installed package running as the `omp-app` user service and `sudo` without a password; elsewhere the section gives the reason and the command to run. While omp's own update job has an omp waiting to be switched to, nothing installs. **Go back** installs the release before the one an update brought, from its package kept in `updates/`; one no longer there is downloaded and checked as an update is. In the desktop window, **Update this app** downloads the newer desktop package, checks it and installs it with `pkexec` (your password), then restarts the window and the agent-access program (`apps/desktop/src-tauri/src/update.rs`).

**Go back, with chats on pi.** An update can pass releases by, so what ran before it can be older than the last release without pi, which is the first that knows what a chat on pi is and leaves it be. While such a chat is on the computer, Go back stops at that release and says so, and the server installs none from before it. The release is `RELEASE_BEFORE_PI` in `app-updates.ts`; for the release that brings pi, write the one published just before it there. While it is `null`, the server goes back to nothing at all over chats on pi.

**By hand,** an update is a new release's packages, installed over the old ones (`sudo apt install ./<file>.deb`). What the code does around either:

- **The service.** The package's post-install script enables the user service, and the build script's comments say an upgrade keeps it enabled. No script restarts a running server. A server that is running when the package is replaced goes on running the old build until it is stopped and started again: at the next login, or with `systemctl --user restart omp-app`.
- **Open pages.** A page asks the server whether it still serves the build the page is running: when its connection opens again (as after a restart), when the page is shown or focused, and every 10 minutes (`apps/ui/src/update.ts`). When the served page names another build, a banner says "The app was updated. Reload to use the new version." with a **Reload** button (`apps/ui/src/ConnectionBanner.tsx`).
- **The window.** It attaches to a server that is already running instead of starting its own, so what it shows is the running server's version ([apps/desktop/README.md](../apps/desktop/README.md)).
- **The iPhone app.** Its JavaScript is not in a release's update of the server: it is published on the server's own computer with `bun apps/native/scripts/publish-update.ts --ipa <the .ipa installed on the phone>`, and the server then offers it to the paired phones ([apps/native](../apps/native/README.md#updates-over-the-air)). The script makes a patch from each update a phone may still run, and lays the new bundle out after the newest of them, whose patch is then the smallest. For a phone that is still on an older one, `OMP_PUBLISH_LAYOUT_BASE=<that update's folder>` lays it out after that one instead. A change of the native part needs the release's new `.ipa`.
- **Which version is running.** `omp-app --version` prints the installed command's version, the `start` line of the debug log names the server's, and `omp-app` run while the app is already running prints the running server's.
