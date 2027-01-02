# Agent access

Agent access lets the app's chats run commands on another computer of yours, such as a laptop, while you allow it. It
uses the app's own connection. This page explains how to set it up and use it. How it works, and its command line, are
described in [apps/device/README.md](../apps/device/README.md).

## What does it allow, and what keeps it safe?

- **Off until you allow it.** You allow access at the computer itself with your password, or on an iPhone or iPad that
  you added there. It lasts for eight hours at most. You can turn it off from any page of the app, with the computer's
  tray icon or with `omp-app-device off`. It also ends when the screen is locked or the computer goes to sleep. The app's
  server cannot turn it on itself.
- **Only the chats you allow.** A chat asks for what its work needs, and you allow it for a set time. When the time is
  over, or when you or the chat end the access, everything is taken away.
- **A separate account.** Agents work as the `omp-agent` account, which cannot read your files. They can use a folder of
  yours only after you share it.
- **Nothing listens on a port.** Each session is started for that session only, over the app's connection.
- **You can see it.** While access is on, the computer shows a red tray icon. Each command is written to your open
  terminals and shown live in the panel. Every request, session and password dialog names the chat it comes from and the
  chat's server.
- **Sudo only when you allow it,** at the computer, for 30 minutes at most. Before the next access, you confirm that you
  have reviewed what changed on the computer.

## How do I set it up?

The computer that agents work on needs Linux and [the desktop window](install.md#how-do-i-install-the-window-on-linux). On
macOS and Windows, the panel says that agent access is available only on Linux.

1. **On the computer where the app's server runs,** [give the app its HTTPS address](devices.md#how-do-i-tell-the-app-its-address),
   if it has none yet. Then enable agent access there in a terminal. The second setting runs each chat separately from
   the server. Access is given to one chat, and the server tells the chats apart by this setting.

   ```bash
   mkdir -p ~/.config/systemd/user/omp-app.service.d
   printf '[Service]\nEnvironment=OMP_APP_DEVICE_ACCESS=1 OMP_APP_DETACHED_HOSTS=1\n' > ~/.config/systemd/user/omp-app.service.d/agent-access.conf
   systemctl --user daemon-reload
   systemctl --user restart omp-app
   ```

   To undo this, delete `agent-access.conf` and run the last two lines again.
2. **On the computer that agents work on,** open the window for that server. Then open the **Agent access** panel in the
   right side bar.
3. Select **Set up agent access** and enter an administrator password. The computer is linked to the server that the
   window shows.

For a computer without the desktop window, and for the `ssh` setting on the app's server, see
[apps/device/README.md](../apps/device/README.md#install).

## How do I allow what a chat asks for?

A chat asks once for everything its work needs: the time, your folders and sudo. The computer shows a notification. If
the desktop window is closed, the notification appears only while access is on or an iPhone or iPad is added.

1. **On the computer,** select "Review" in the notification, or open the **Agent access** panel. "Deny" in the
   notification denies the request.
2. The chat's card says why it asks. Clear what you do not want to allow, select a shorter time, or change a folder from
   "Change" to "Read".
3. Select **Allow…** and enter your password. The password dialog lists everything that is allowed, and until when.

The chat receives your answer and continues. You can also select **Deny** on any other device. A chat never waits for
you, and a request without an answer expires after a day.

All chats use the same account on the computer. For this reason, the card and the password dialog also say what is already
shared with agents there, as this chat can use it too.

## How do I allow a request on my iPhone or iPad?

Add the iPhone or iPad at the computer first. This is needed once:

1. **On the computer,** select **Allow access…** in the Agent access panel, then **Add iPhone or iPad…**. Enter your
   password. The computer shows a code, which works once and for five minutes.
2. **On the iPhone or iPad,** open the details of any chat in the app and tap **Agent access**. Tap "Add iPhone…" or
   "Add iPad…" below the computer's name and scan the code.

A chat's request on that device then has a button that allows it with Face ID, or with Touch ID on an iPad that has it.
You find the request in **Agent access**. If the chat asked in a Workbench thread, it is also there and among the
questions that wait for you. Before you allow it, you can leave out a folder, change it to "Read" or select a shorter
time. The request also shows the folders that this chat was given before and the ones that agents already use there,
because the chat can use them too.

The device can allow less than your password at the computer can:

- It can never allow sudo. If a chat asks for it, you can allow the rest of the request.
- The computer must be on, connected and unlocked, and sudo must not be allowed there at that time. Only the computer's
  own screen counts, not a remote desktop.
- A folder that is a link to another place can be allowed only at the computer.

The app on the iPhone or iPad gets its updates from the app's server. Someone who has control of that server could
therefore give you a changed app. If this is a concern for a computer, do not add an iPhone or iPad there: then only your
password at the computer allows access.

To take this away again, select **Remove** next to the device in the computer's panel, or "Remove iPhone" in the app on the
iPhone itself.

## How do I see or end a chat's access?

Each chat with access has a card in the panel. It shows what the chat can do, how much time is left and which commands it
runs.

| To | Do |
|---|---|
| End it | Select **End access** on any device. What was allowed for this chat is taken away immediately |
| Give it more time | Select **Extend…** at the computer and enter your password |
| Turn all access off | Select **Turn off** on any device, or use the tray icon at the computer |
| See what ran | Select **History** |

## How do I allow a chat before it asks?

At the computer, select **Allow access…** in the panel. Select the chat, the time, folders and sudo, then **Allow…**.

What you allow below that stays allowed until you remove it. It applies whenever agent access is on:

| To | Do |
|---|---|
| Allow a chat each time | Select **Always allow a chat**, or "Always allow this chat…" in the menu of its card |
| Share a folder with all chats that have access | Enter the path under **Share a folder** (`~/projects/app` or a full path), then select **Share, reading only** or **Share, reading and changes** |
| Turn access on for them | Select 30 min, 1 h, 2 h, 4 h or 8 h next to **Turn on for** |
| Take it away | Select **Remove** next to the chat or the folder |

A computer with an earlier version of the desktop app also shows a chat's request, but you allow each part separately.
Turn access on there, then allow the chat, a folder and sudo. To allow everything at once, install the new version there.

## What does a chat do?

On the app's server, a chat runs `omp-app access ask <computer>` with the time, folders, sudo and one line that says why.
The command ends immediately. Your answer comes into the chat as a notice with the heading **Agent access**. The chat then
connects to the computer with `ssh <computer>`. When its work is finished, it ends its access with
`omp-app access done <computer>`. When the time is over, no new turn starts: the chat reads this in its next turn.

## What is kept?

Each command line is kept with its times and its exit code, signed by the computer. The panel's history lists them, and
the computer's own log keeps them for two years (`/var/log/omp-app-device`). What a session prints is shown live on the
computer only.

Recording shows what was done, but it does not limit what a session can do. The separate account, the time limit and the
off switch protect the computer ([apps/device/README.md](../apps/device/README.md)).
