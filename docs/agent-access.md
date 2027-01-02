# Agent access

Agent access lets the app's chats run commands on another computer of yours (a laptop, a second machine) while you
allow it, over the app's own connection. This page says how to set it up and use it. How it works inside, and the
command line, are in [apps/device/README.md](../apps/device/README.md).

## What does it allow, and what keeps it safe?

- **Off by default, allowed only at the computer itself,** with your password, for up to eight hours. Any page of the
  app, the computer's tray icon or `omp-app-device off` turns it off; so does locking the screen or the computer going
  to sleep. The app's server can never turn it on.
- **Only the chats you allow.** A chat asks for what its work needs, and you allow it for that time. When the time is
  over, or the chat or you end it, all of it is taken away.
- **A separate account.** Agents work as the `omp-agent` account, which cannot read your files. A folder of yours is
  reachable only once you share it.
- **Nothing listens on a port.** Each session is started for that session only, over the app's connection.
- **You can see it.** While access is on, the computer shows a red tray icon; each command is written to your open
  terminals and shown live in the panel. Every request, session and password dialog names the chat it comes from, and
  the server it is on.
- **Sudo only when you allow it,** for at most 30 minutes. After it, you review what changed on the computer before
  access can be turned on again.

## How do I set it up?

It needs Linux on the computer the agents are to reach, with [the desktop window](install.md#how-do-i-install-the-window-on-linux) installed there. On macOS and Windows the panel says that agent access is Linux's for now.

1. **On the computer where the app's server runs,** [give the app its HTTPS address](devices.md#how-do-i-tell-the-app-its-address), if it has none yet. Then turn agent access on there, in a terminal. The second setting runs each chat by itself, beside the server: access is given to one chat, and the server tells the chats apart by it.

   ```bash
   mkdir -p ~/.config/systemd/user/omp-app.service.d
   printf '[Service]\nEnvironment=OMP_APP_DEVICE_ACCESS=1 OMP_APP_DETACHED_HOSTS=1\n' > ~/.config/systemd/user/omp-app.service.d/agent-access.conf
   systemctl --user daemon-reload
   systemctl --user restart omp-app
   ```

   To undo it, delete `agent-access.conf` and type the last two lines again.
2. **On the computer the agents are to reach,** open the window on that server, then the **Agent access** panel in the right side bar.
3. Press **Set up agent access** and give an administrator's password. The computer is linked to the server the window shows.

A computer without the desktop window, and the `ssh` setting on the app's server, are in
[apps/device/README.md](../apps/device/README.md#install).

## How do I allow what a chat asks for?

A chat asks once for all its work needs: the time, folders of yours, and sudo. The computer shows a notification.

1. **On the computer,** select "Review" in the notification, or open the **Agent access** panel. "Deny" in the
   notification turns the request down.
2. The chat's card says why it asks. Clear what you do not want to allow, shorten a time, or change a folder from
   "Change" to "Read".
3. Select **Allow…** and give your password. The password dialog lists everything that is allowed, and until when.

The chat is told and goes on. **Deny** tells it that too, and can be used from any device. A chat never waits for you,
and a request that nobody answers is gone after a day.

Every chat works on the computer as the same account. The card and the password dialog therefore say what else is
already shared with agents there: this chat can use that too.

## How do I see or end a chat's access?

Each chat with access has a card in the panel: what it may do, how long still, and the commands it runs.

| To | Do |
|---|---|
| End it | **End access**, from any device. What was allowed for this chat is taken away at once |
| Give it more time | **Extend…**, at the computer, with your password |
| Turn all access off | **Turn off**, from any device, or the tray icon at the computer |
| See what ran | **History** |

## How do I allow a chat before it asks?

At the computer, select **Allow access…** in the panel. Choose the chat, the time, folders and sudo, then **Allow…**.

Below it is what stays until you remove it. It works whenever agent access is on:

| To | Do |
|---|---|
| Let a chat in each time | **Always allow a chat**, or "Always allow this chat…" in the menu of its card |
| Share a folder with all chats that have access | **Share a folder**: enter its path (`~/projects/app` or a full path), then **Share, reading only** or **Share, reading and changes** |
| Turn access on for them | **Turn on for** 30 min, 1 h, 2 h, 4 h or 8 h |
| Take it back | **Remove** beside the chat or the folder |

A computer with an earlier version of the desktop app shows the request of a chat, but each part is allowed by itself:
turn access on, then allow the chat, a folder and sudo. Install the new version there to allow all of it at once.

## What does a chat do?

On the app's server, a chat runs `omp-app access ask <computer>` with the time, folders, sudo and one line that says
why. The command ends at once, and your answer comes into the chat as a notice headed **Agent access**. The chat then
reaches the computer with `ssh <computer>`, and ends its access with `omp-app access done <computer>` when its work is
finished. That its time is over begins no new turn: the chat reads it with its next one.

## What is kept?

Each command line, its times and exit code, signed by the computer, listed in the panel's history and kept in the
computer's own log (`/var/log/omp-app-device`, two years). What a session prints is shown live on the computer only.
Recording is a view, not a cage; the protection is the separate account, the time limit and the off switch
([apps/device/README.md](../apps/device/README.md)).
