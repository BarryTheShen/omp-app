# Security

## Reporting a problem

Report a vulnerability privately through GitHub: the repository's **Security** tab, then **Report a vulnerability**.
Please do not open a public issue for it. Only the latest release gets fixes.

## What the app guards

Lantern Bay runs omp, a coding agent that reads and changes files and runs commands as your account. Whoever can use the
app can do what your account can do on the computer it runs on, so the app is built to be reachable by you alone:

- **The server listens on this computer only** (127.0.0.1, port 4317 by default).
- **On this computer,** a browser signs in with the link `omp-app` prints (its secret follows `#token=`). The token is
  kept in a file only your account can read, and it counts only for a page of this computer: a request that came
  through a proxy, or that asks for the address other devices open, cannot use it.
- **From another device,** the app is reached only at the HTTPS address set in `OMP_APP_REMOTE_ORIGIN`, through
  what serves it on this computer (Tailscale Serve, a reverse proxy, a tunnel); the app takes no plain `http://`
  address for another computer. Each device pairs once: by matching the six digits the new device shows
  with those on a paired device, or with a one-time code that works once, for 10 minutes. A paired device's key is a
  cookie that only the app's own pages send; the app keeps only a hash of each key, and removing a device ends its
  sessions. A panel inside another app (a browser extension's sidebar, an editor's panel) gets no cookie of the app:
  its host keeps the key, out of any web page's reach, and the panel sends it in its connection's WebSocket protocols,
  never in an address.
- **Shared ports and pages** (the Ports panel) open only at this computer's address for shares (its Tailscale address,
  or `OMP_APP_SHARE_ADDRESS`), over plain HTTP, for paired devices, through a link the app hands out, which signs in that
  device at its address. A page elsewhere (another share, or another site) can neither read a share nor show it in a
  frame. Over plain HTTP a browser does not say where a mere address in a page comes from, so such a page can still cause
  a read whose answer it never sees. A shared page serves no hidden files; its own program can read the others beside it,
  so none is shared from the home folder or Downloads itself.
- **What a chat shows** is written by a model, and by whatever it has read. Showing it asks no other address for
  anything: the app's pages take pictures, styles, fonts and frames from the app itself only. A widget, a card's program
  and an HTML file run in frames of their own, with nothing of the app's in reach. An HTML file you open is a page as in
  any browser, so what it names on the network it loads.
- **The desktop window** gives its commands (clipboard, servers, windows, notifications) only to the pages of the
  server it opened, by exact address, and the four that choose its server (the servers it opened, another address,
  this computer's server) to its own page for a server that did not open; any other page opens in your browser. A
  server gets the browser of that computer only once you allow it in a question the system shows, not the page.

## What it assumes

- **One person per computer.** Another account on the same computer can reach the server's port: the token and
  pairing keep it out of the app, and the app refuses a chat-host folder that is not yours alone, but a service you
  share is only as private as the service itself. The same goes for the app's own browser while it runs: it takes
  DevTools connections on this computer's loopback address only (port 9333), without a password. The relay to your
  own browser (port 9224) takes the extension only with its token, kept in the app's data folder; from another
  computer the extension's connection comes through a paired device (`omp-app relay`, or the desktop app), never a
  tunnel to this computer. While your browser is linked, any program on this computer can drive its tabs through that
  port.
- **omp's own rules apply in chats.** What a chat may do (its tools, approvals and modes) is omp's, with your
  account's permissions.
- **A chat trusts the folder it starts in.** omp loads what the project brings (its settings, extensions, tool servers
  and `.env`), and that can run programs, or name another address for a model's provider. Start a chat in a project from
  elsewhere only where you would run its code. The app's own command reads nothing of the folder it is started in.
