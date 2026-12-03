# The iPhone app (React Native)

The omp app as a native iPhone app, built with Expo and React Native. It talks to an omp app server over the same
WebSocket ports as the web app (`@omp-app/client`, `@omp-app/contracts`); it has no server of its own.

## Building and installing

`.github/workflows/native.yml` builds it on GitHub's macOS runners, with no Apple account and no signing key: an
unsigned device `.ipa`, and the same app for the iOS simulator, driven through the checks of
[`scripts/sim-check.ts`](scripts/sim-check.ts) against a throwaway server. The `.ipa` is signed when it is installed,
with iloader or SideStore on your own computer and phone.

The app pairs with a server as any device does: open it, give the server's address and a one-time code from
`omp-app pair` (or from a device already paired). Its key is kept in the Keychain.

## Updates over the air

A new `.ipa` is needed only when the app's native side changes. Its JavaScript is updated over the air from the
server it is paired with:

```sh
bun apps/native/scripts/publish-update.ts --ipa <the installed build's .ipa> [--data <server data folder>]
```

- Run it on the server's computer. It writes the update into `app-updates/<runtime version>/<published at>/` in the
  server's data folder (`--data`, else `OMP_APP_DATA_DIR`, else `~/.omp/agent/app`), keeps the newest five per
  runtime version, and logs each publish in `app-updates/publish.log`.
- The runtime version is a fingerprint of the native side. It must equal the installed `.ipa`'s, or the phone never
  takes the update; the script checks and stops when they differ.
- The server signs each manifest when it serves it, with `app-updates/signing/private-key.pem`, and sends the bundle
  and assets gzipped to a phone that accepts it.
- The phone looks at launch, and again when it comes back to the front (at most every ten minutes). An update found
  at launch runs at once; one found while the app is open shows a banner under the top bar with the download's bar,
  then **Restart** (or **Later**: it runs from the next start). Settings → App → This app has the same
  (**Restart to update**). A look that fails (iOS froze a download when the phone locked, a slow connection) is tried
  again on the next return after a minute.

## What is different from the web app

- **The right panel's modules:** Progress, Workbench, Agents, Files, Jobs, Usage, Questions, Ports, Browser and
  Agent access. The first four in your order sit in the tab bar at the panel's foot; **More** holds the rest and
  **Edit**, one list of every module with handles to drag and Move up/Move down. Holding a tab in the bar also opens
  Edit. The order is kept on the phone.
- **Side swipes:** the chats list comes from the left and the details panel from the right, each shut the way it
  came. A swipe flatter than about 42° is a swipe, steeper is the list's scroll.
- **The background check:** now and then (iOS decides when; at the earliest every 15 minutes) iOS wakes the app. It
  asks the server which chats run and shows a notification for each chat that started waiting for you or ended its
  turn since the last check; a tap opens the chat. A server that sends notifications through Bark already reaches the
  phone, so the check then shows nothing. The same wake downloads a waiting update.
- **Errors in the server's log:** JavaScript errors, unhandled rejections, `console.error`/`console.warn` and failed
  update looks go to the server's debug log as `client.error` lines (page `ios-app`). A native crash ends the app
  before it can say anything, so a flight recorder on the phone keeps the app's last actions; a launch that finds the
  app ended while in front reports it with the recording. Reports wait on the phone until it reaches the server.

## Checks

From `apps/native`:

```sh
bun run typecheck
bun test test
```
