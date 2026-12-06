#!/usr/bin/env bash
# The desktop app from its .deb on a clean Ubuntu 26.04, against a throwaway server (its fake model): the pairing
# screen, pairing with a one-time code, the chat list, a message in a new chat and its reply followed live, the chat
# opened again from the list, and after a restart the list without pairing again (the key is in the keyring).
# Screenshots go to <out>.
#
#   docker run --rm --network host -v <deb dir>:/deb -v <this dir>:/t -v <out>:/out ubuntu:26.04 \
#     bash /t/pair-and-list.sh <deb file name> <server address> <one-time code> [<a chat id for the link step>]
set -euo pipefail
deb=$1 origin=$2 code=$3 chat=${4:-}
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends "/deb/$deb" xvfb xdotool imagemagick dbus dbus-x11 gnome-keyring \
  fonts-dejavu-core dunst x11-utils curl xclip >/dev/null 2>&1
mkdir -p /out
display=${QT_DISPLAY:-:120}
export DISPLAY=$display QT_QPA_PLATFORM=xcb QT_QUICK_CONTROLS_STYLE=Basic
Xvfb "$display" -screen 0 1280x860x24 >/dev/null 2>&1 &
sleep 1

# The update step's releases (needs the server's Bun in this folder, as the look step): this .deb served as this app's
# package of the newest few omp-app releases, slowly, from 127.0.0.1, so the update card offers this app's update and
# its bar fills; the server's own update is offered from what the server read on GitHub.
if [ -x /t/bun ]; then
  for v in $(curl -s "https://api.github.com/repos/BarryTheShen/omp-app/releases?per_page=6" \
    | grep -o '"tag_name": *"v[0-9.]*"' | grep -o '[0-9][0-9.]*'); do
    mkdir -p "/tmp/mirror/download/v$v"
    cp "/deb/$deb" "/tmp/mirror/download/v$v/omp-desktop_${v}_amd64.deb"
    (cd "/tmp/mirror/download/v$v" && sha256sum "omp-desktop_${v}_amd64.deb" > SHA256SUMS)
  done
  /t/bun /t/slow-mirror.ts /tmp/mirror 8765 400000 >/out/mirror.log 2>&1 &
  export OMP_DESKTOP_RELEASES=http://127.0.0.1:8765
  echo "mirror: $(ls /tmp/mirror/download 2>/dev/null | tr "\n" " ")"
fi

# Each screenshot is also marked in the app's log, so what the app logged lines up with the steps.
shot() { import -window root "/out/$1.png"; echo "shot $1"; echo "== shot $1" >> /out/app.log; }
open_palette_command() {
  xdotool key ctrl+k
  sleep 0.5
  xdotool type --delay 10 "$1"
  sleep 0.5
  xdotool key Return
  sleep 2
}
open_chat_by_search() {
  xdotool key ctrl+k
  sleep 0.5
  xdotool type --delay 10 "$1"
  sleep 4
  xdotool key Return
  sleep 4
}
run_app() {
  omp-desktop >>/out/app.log 2>&1 &
  for _ in $(seq 1 50); do xdotool search --name "omp app" >/dev/null 2>&1 && break; sleep 0.2; done
  sleep "${1:-2}"
}

export origin code chat
export -f shot run_app open_palette_command open_chat_by_search
dbus-run-session -- bash -s <<'INNER'
  set -euo pipefail
  eval "$(printf "test\n" | gnome-keyring-daemon --unlock --components=secrets)"
  # The desktop notifications: dunst shows them on the screen, and each Notify call is logged.
  dunst >/dev/null 2>&1 &
  dbus-monitor --session "interface=org.freedesktop.Notifications,member=Notify" >/out/notify.log 2>&1 &

  run_app 2
  shot 1-pairing
  # The window takes the keys (no window manager here gives it focus); the address field has focus already.
  xdotool search --name "omp app" windowfocus --sync
  xdotool type --delay 20 "$origin"; xdotool key Tab; xdotool type --delay 20 "$code"; xdotool key Return
  sleep 5
  shot 2-paired-list
  # A new chat: its box has the keys; Enter sends, and the fake model answers.
  xdotool search --name "omp app" windowfocus --sync
  xdotool key ctrl+o
  sleep 1
  xdotool type --delay 20 "hello from the desktop"
  xdotool key Return
  sleep 6
  shot 4-new-chat-reply
  # Edit the message (under it, while the pointer is on it): omp goes back to before it, its text is in the box;
  # sent again, omp answers anew.
  xdotool mousemove 950 80
  sleep 0.5
  xdotool mousemove 1037 112
  sleep 0.3
  shot 4a-message-actions
  xdotool click 1
  sleep 4
  shot 4b-edited
  xdotool key End
  xdotool type --delay 20 " again"
  xdotool key Return
  sleep 6
  shot 4c-sent-again
  # Up in the empty box brings back the last message sent, Down the box as it was (as in the web box).
  xdotool key Up
  sleep 0.5
  shot 4c2-history-up
  xdotool key Down
  sleep 0.3
  # The / menu: the commands of omp that match what is typed; Esc puts it away. The @ menu: the files of the folder.
  xdotool type --delay 30 "/mo"
  sleep 2
  shot 4c3-command-menu
  xdotool key Escape ctrl+a BackSpace
  xdotool type --delay 30 "see @"
  sleep 3
  shot 4c4-file-menu
  xdotool key Escape ctrl+a BackSpace
  sleep 0.3
  # The model menu is available by Alt+P; no chip coordinate is needed.
  xdotool key alt+p
  sleep 3
  shot 4d-model-menu
  # Found by its name and picked with Enter: the chip names Claude Fable 5 once omp took it.
  xdotool type --delay 30 "fable"
  sleep 1
  shot 4d2-model-search
  xdotool key Return
  sleep 3
  shot 4e-model-chosen
  # Alt+P reopens the model menu; its thinking levels are shown alongside the available models.
  xdotool key alt+p
  sleep 2
  shot 4f-thinking-levels
  xdotool key Escape
  sleep 0.5
  # Shift+Tab in the box cycles to the next thinking level.
  xdotool key shift+Tab
  sleep 2
  shot 4f2-thinking-cycled
  # Plan mode on with Alt+Shift+P (its chip shows while it is on), then off again.
  xdotool mousemove 700 400 click 1
  xdotool key alt+shift+p
  sleep 2
  shot 4g-plan-on
  xdotool key alt+shift+p
  sleep 2
  # A tool that prints for six seconds (the fake model runs the command given): while it runs, what it printed so far
  # shows under its card; done, the card shows its state; Alt+O opens it (the command, its output), and folds it again.
  xdotool mousemove 700 717 click 1
  xdotool type --delay 10 "call_tool bash {\"command\": \"for n in 1 2 3 4 5 6; do date +%S; sleep 1; done\", \"i\": \"Counting slowly: six lines\"}"
  xdotool key Return
  sleep 4
  shot 4h-tool-printing
  sleep 6
  shot 4i-tool-done
  xdotool mousemove 700 400
  xdotool key alt+o
  sleep 1
  shot 4j-tool-open
  xdotool key alt+o
  sleep 1
  # The chat just made is reopened through palette chat search rather than a fixed list-row coordinate.
  open_chat_by_search "hello from the desktop"
  shot 5-opened-from-list
  # The long chat (long-chat.py <folder> "Older test", put on the server before the run; listed by its first
  # question): found by search, opened at its end; scrolled to the top, its older messages are read in front.
  open_chat_by_search "Older test 1:"
  shot 6-long-chat-end
  # The look every device shares, changed on the server as Settings on another device would (set-look.js, with the
  # Bun and instance record of the server put in this folder; skipped without them): the window follows it live,
  # light with tool calls one by one, another dark theme with groups, then each style, then back to the defaults for
  # the steps below. (No single quotes here: these steps run inside one.)
  look() { /t/bun /t/set-look.js /t/instance.json "$1"; sleep 2; }
  if [ -x /t/bun ] && [ -f /t/set-look.js ] && [ -f /t/instance.json ]; then
    look "{\"themeMode\":\"light\",\"groupTools\":false}"
    shot 6-look-light-ungrouped
    look "{\"themeMode\":\"dark\",\"themeDark\":\"github-dark\",\"groupTools\":true}"
    shot 6-look-other-dark
    for style in paper console blocks glass roomy; do
      look "{\"style\":\"$style\"}"
      shot "6-style-$style"
    done
    look "{}"
  fi
  # Alt+O opens every tool card of the chat (the tools turn above the side panel question): each shows its intent and
  # its body (a command, a diff, a todo board, matches, a failed read); a few wheel steps up show them all. Alt+O
  # again folds them, so the chat is as it was for the steps below.
  xdotool mousemove 700 400
  xdotool key alt+o
  sleep 2
  # Up past the newest reply (step 30 reads it), to the tools turn.
  for _ in $(seq 1 8); do xdotool click 4; done
  sleep 2
  shot 6b-tool-cards-open
  for _ in $(seq 1 6); do xdotool click 4; done
  sleep 2
  shot 6c-tool-cards-above
  for _ in $(seq 1 30); do xdotool click 5; done
  xdotool key alt+o
  sleep 2
  # Up past the first window (the newest 1 MB, about 470 of its 800 turns): the handle of the scroll bar, at the
  # bottom while the chat shows its end, dragged near the top and let go (a held handle keeps the view where it
  # points, as a browser does); then the wheel the last bit up. There the next older window is read in front and the
  # rows on screen stay; further up by wheel shows turns only the older window holds.
  xdotool mousemove 1166 729
  sleep 0.5
  xdotool mousedown 1 mousemove 1166 400 mousemove 1166 24
  sleep 0.3
  xdotool mouseup 1
  sleep 1
  xdotool mousemove 700 400
  for _ in $(seq 1 40); do xdotool click 4; done
  sleep 5
  shot 7a-long-chat-top-of-window
  for _ in $(seq 1 200); do xdotool click 4; done
  sleep 2
  shot 7-long-chat-older
  # A chat omp cannot resume (a file whose header it refuses, put there before the run, listed as "Question 1: …"):
  # its messages, then why it could not open, with what to do.
  # Search the refused session in the palette by its first question, then open its result.
  open_chat_by_search "Question 1:"
  sleep 2
  shot 8-could-not-open
  # omp asks (the fake model asks on cue): its card above the message box. One question, then two (a tab each).
  xdotool key ctrl+o
  sleep 1
  xdotool type --delay 20 "ask_user"
  xdotool key Return
  sleep 8
  shot 9-ask-one
  # Alt+H folds the questions to one line until you are ready, and shows them again.
  xdotool key alt+h
  sleep 1
  shot 9a-ask-hidden
  xdotool key alt+h
  sleep 1
  # Answered on the card (omp sends its form): SQLite, then Submit; omp goes on with the answer.
  xdotool mousemove 380 564 click 1
  sleep 0.5
  xdotool mousemove 380 630 click 1
  sleep 6
  shot 9b-ask-one-answered
  xdotool key ctrl+o
  sleep 1
  xdotool type --delay 20 "checkbox_ask_two"
  xdotool key Return
  sleep 8
  shot 10-ask-two
  # A round mark and two tick boxes, then Submit.
  xdotool mousemove 356 415 click 1
  sleep 0.3
  xdotool mousemove 356 505 click 1
  sleep 0.3
  xdotool mousemove 356 535 click 1
  sleep 0.5
  shot 10a-ask-two-picked
  xdotool mousemove 380 630 click 1
  sleep 6
  shot 10b-ask-two-answered
  # A long tool call: the button is Stop while omp works. Esc in the message box does not stop it (a stray Esc stopped
  # chats); the Stop button does.
  xdotool key ctrl+o
  sleep 1
  xdotool type --delay 10 "call_tool bash {\"command\": \"sleep 20; echo done\", \"i\": \"Waiting twenty seconds\"}"
  xdotool key Return
  sleep 4
  shot 11-working
  # Ctrl+Enter while omp works queues the message behind the reply: the queued list shows it as a Follow-up, and Alt+Up
  # takes it back into the box.
  xdotool type --delay 20 "for later"
  xdotool key ctrl+Return
  sleep 2
  shot 11c-queued-follow-up
  xdotool key alt+Up
  sleep 2
  shot 11d-queued-taken-back
  xdotool key ctrl+a BackSpace
  sleep 0.5
  xdotool key Escape
  sleep 2
  shot 11b-esc-keeps-working
  xdotool mousemove 1026 752 click 1
  sleep 4
  shot 12-stopped
  # Workbench (Alt+W): this chat has no threads yet. What is typed in its message box opens a thread of its own,
  # which shows with its reply box ready; a reply goes into it; Escape with the box empty goes back to the list.
  xdotool key alt+w
  sleep 2
  shot 13-workbench
  # Alt+N focuses the Workbench new-thread composer without relying on the resized pane's coordinates.
  xdotool key alt+n
  sleep 0.5
  xdotool type --delay 20 "Fix the scroll bar in the Qt app"
  xdotool key Return
  sleep 4
  shot 14-thread-opened
  xdotool type --delay 20 "It jumps when a reply streams"
  xdotool key Return
  sleep 4
  shot 15-thread-reply
  # The chat asks in the thread (the fake model on cue): a card with its questions, the recommended choice picked.
  xdotool type --delay 20 "thread_ask_probe"
  xdotool key Return
  sleep 10
  shot 16-thread-ask
  # Answered on the card: SQLite stays picked (recommended), the written answer typed, then Send answers; the card
  # folds to what went to the chat, and nothing waits on you any more.
  xdotool mousemove 980 614 click 1
  sleep 0.3
  xdotool type --delay 20 "Nothing else"
  sleep 0.5
  shot 16a-thread-ask-filled
  xdotool key ctrl+Return
  sleep 6
  shot 16b-thread-answered
  xdotool mousemove 1000 400 click 1
  xdotool key Escape
  sleep 1
  shot 17-workbench-row
  # The row with the pointer on it shows its actions: pin, rename, kind, close.
  xdotool mousemove 960 125
  sleep 0.6
  shot 17b-row-hover
  # Workbench keys (the web ones): Alt+W puts the keys on the first thread, Enter opens it, Alt+C closes it and opens
  # it again, R goes to the reply box (the R itself not typed), Esc goes back to the list; / goes to the search; Alt+N
  # opens the new thread form and Esc leaves it.
  xdotool key alt+w
  sleep 1
  shot 17c-wb-keyed
  xdotool key Return
  sleep 2
  xdotool key alt+c
  sleep 3
  shot 17d-wb-closed
  xdotool key alt+c
  sleep 3
  xdotool key r
  xdotool type --delay 20 "typed after R"
  sleep 0.5
  shot 17e-wb-reply
  xdotool key ctrl+a BackSpace
  xdotool key Escape
  sleep 1
  xdotool key slash
  xdotool type --delay 20 "nothing like this"
  sleep 2
  shot 17f-wb-search
  xdotool key Escape
  xdotool key alt+n
  sleep 1
  shot 17g-wb-new
  xdotool key Escape
  sleep 1
  # Search by meaning (the throwaway server indexes with a stand-in embedder, fake-embed.ts): under the title matches,
  # "By meaning" lists the chats whose talk has the words, each with its passage and folder (the web app lists two
  # chats for these words).
  xdotool mousemove 120 60 click 1
  xdotool key ctrl+a
  xdotool type --delay 20 "hello desktop"
  sleep 4
  shot 18-by-meaning
  # A link another app opens (omp-app://chat/<id>?server=<address>): the second launch hands it to the window already
  # running and ends at once; the window comes forward and opens that chat.
  if [ -n "$chat" ]; then
    timeout 10 omp-desktop "omp-app://chat/$chat?server=$origin" >>/out/app.log 2>&1 && echo "second launch ended"
    sleep 6
    shot 19-link-opened
  fi
  # omp notifications while the window is in the background: another window takes the keys, and the window raises
  # a notification when a turn ends (Complete), when the chat starts waiting (Waiting for you), and when a device asks
  # to pair (the prompt shows too).
  xmessage -geometry 300x60+60+760 elsewhere &
  sleep 1
  xdotool search --name "omp app" windowfocus --sync
  xdotool key ctrl+o
  sleep 1
  xdotool type --delay 20 "slow_tool 4"
  xdotool key Return
  sleep 1
  # The pointer goes there too: with no window manager, X gives the keys back to the window under the pointer.
  xdotool mousemove 200 790
  xdotool search --name "^xmessage$" windowfocus --sync
  sleep 10
  shot 20-complete-notified
  # The chat starts waiting while the window is in the background: the fake model runs a slow step, then asks (a
  # steered message would not do: omp moves the running step to the background and answers at once).
  xdotool search --name "omp app" windowfocus --sync
  xdotool key ctrl+o
  sleep 1
  xdotool type --delay 20 "slow_then_ask 5"
  xdotool key Return
  sleep 1
  xdotool mousemove 200 790
  xdotool search --name "^xmessage$" windowfocus --sync
  sleep 10
  shot 21-waiting-notified
  curl -s -X POST -H "content-type: application/json" -H "Origin: $origin" \
    -d "{\"name\":\"Test tablet\",\"kind\":\"browser\"}" "$origin/pair/ask" >/out/ask.json || true
  sleep 3
  shot 22-pair-asked
  # Esc puts the prompt away (the request waits in the list, and ends by itself).
  xdotool search --name "omp app" windowfocus --sync
  xdotool key Escape
  sleep 1
  shot 23-pair-put-away
  # Attachments, as the web box takes them: a picture pasted from the clipboard goes in as its marker, a file a file
  # manager copied (its address) uploads into the chat folder; both show as chips over the text and go with the message.
  convert -size 64x48 xc:skyblue /tmp/sky.png
  printf "the attached notes\n" > "/tmp/notes one.txt"
  xdotool mousemove 640 400
  xdotool search --name "omp app" windowfocus --sync
  xdotool key ctrl+o
  sleep 1
  xdotool type --delay 20 "compare "
  xclip -selection clipboard -t image/png -i /tmp/sky.png
  xdotool key ctrl+v
  sleep 1
  printf "file:///tmp/notes%%20one.txt\n" | xclip -selection clipboard -t text/uri-list
  xdotool key ctrl+v
  sleep 4
  shot 25-attached
  xdotool key Return
  sleep 6
  shot 26-sent-with-attachments
  xdotool mousemove 700 270
  sleep 0.6
  shot 26b-message-hover
  # Edit gives the message back with what went with it: its text with the marker in the box, its picture and its file
  # as chips again (the file stays in the chat folder; nothing uploads again). Edit is under the message, at its end.
  xdotool mousemove 803 393
  sleep 0.3
  xdotool click 1
  sleep 3
  shot 27-edit-gave-back
  xdotool key ctrl+a BackSpace
  # A steer with a picture: typed and pasted while a slow step runs, sent with Enter; omp takes it at once.
  xdotool key ctrl+o
  sleep 1
  xdotool type --delay 20 "slow_tool 8"
  xdotool key Return
  sleep 2
  xdotool type --delay 20 "again with "
  xclip -selection clipboard -t image/png -i /tmp/sky.png
  xdotool key ctrl+v
  sleep 1
  xdotool key Return
  sleep 4
  shot 27b-steered-with-picture
  # The box is chat-specific: switch between the first two filtered sidebar matches from step 18.
  xdotool mousemove 120 240 click 1
  sleep 3
  # The server keeps the draft between runs: the box starts empty.
  xdotool key ctrl+a BackSpace
  sleep 0.5
  xdotool type --delay 20 "kept draft words"
  sleep 1.5
  xdotool mousemove 120 305 click 1
  sleep 3
  shot 28a-other-chat-box
  xdotool mousemove 120 240 click 1
  sleep 3
  shot 28b-draft-back
  # A thread the fake model opens: its reply names the new thread by id, which the transcript links (Workbench lists it).
  xdotool key ctrl+a BackSpace
  xdotool key ctrl+o
  sleep 2
  xdotool type --delay 10 "call_tool thread_open {\"title\":\"Linked thread\",\"kind\":\"task\",\"text\":\"Start\"}"
  xdotool key Return
  sleep 8
  shot 28c-thread-id-linked
  # A click on the id opens that thread in Workbench.
  xdotool mousemove 520 180 click 1
  sleep 3
  shot 28d-thread-opened-from-link
  # Fold Needs you so the newest chat row under Chats is visible for its pin, rename and delete actions.
  xdotool key ctrl+o
  xdotool type --delay 20 "A chat for the list menu"
  xdotool key Return
  sleep 6
  xdotool mousemove 120 60 click 1
  xdotool key ctrl+a BackSpace
  sleep 1
  xdotool mousemove 60 171 click 1
  sleep 1
  shot 29a-needs-you-folded
  xdotool mousemove 120 236 click 3
  sleep 1
  shot 29b-row-menu
  xdotool key Escape
  xdotool mousemove 175 236 click 1
  sleep 2
  shot 29c-pinned
  xdotool mousemove 120 236 click 3
  sleep 1
  xdotool key Home Return
  sleep 1
  xdotool key ctrl+a
  xdotool type --delay 20 "Renamed by the list"
  xdotool key Return
  sleep 3
  shot 29d-renamed
  xdotool mousemove 120 236 click 3
  sleep 1
  shot 29e-menu-of-pinned
  xdotool key End Return
  sleep 1
  shot 29f-delete-asks
  xdotool key Return
  sleep 3
  shot 29g-deleted
  xdotool mousemove 60 171 click 1
  sleep 1
  # A reply as the web shows it (the long chat ends with it): your words as Markdown, its code in the code colours
  # with Copy over a block under the pointer; a file link opens the file beside the chat (Markdown as Markdown, a
  # picture as itself); a link out of the chat folder says why it does not open; the link at its foot goes back up to
  # its heading.
  timeout 10 omp-desktop "omp-app://chat/$chat?server=$origin" >>/out/app.log 2>&1
  sleep 6
  shot 30a-links-reply
  xdotool mousemove 500 400
  sleep 1
  shot 30b-code-hover
  xdotool mousemove 290 537 click 1
  sleep 3
  shot 30c-file-markdown
  xdotool mousemove 290 566 click 1
  sleep 3
  shot 30d-file-picture
  xdotool mousemove 1130 30 click 1
  sleep 1
  xdotool mousemove 290 594 click 1
  sleep 1
  shot 30e-outside-said
  xdotool mousemove 290 622 click 1
  sleep 2
  shot 30f-anchor-up
  # Away from the end, Jump to latest (the pill at the foot of the transcript) takes the reader back and follows again.
  xdotool mousemove 517 633 click 1
  sleep 2
  shot 30g-jumped
  # What omp is doing (#9): a slow tool shows its step and the time on it above the box, with Pause; paused, the line
  # says so with Resume, and Esc in the empty box goes on; a failed request is a strip with Retry, Copy error and
  # Switch model.
  xdotool key ctrl+o
  sleep 2
  xdotool type --delay 10 "slow_tool 20"
  xdotool key Return
  sleep 4
  shot 31a-working-line
  xdotool mousemove 1008 677 click 1
  sleep 2
  shot 31b-paused
  xdotool key Escape
  sleep 2
  shot 31c-resumed
  sleep 22
  xdotool type --delay 10 "auth_probe"
  xdotool key Return
  sleep 8
  shot 31d-failure
  # A typed /pause pauses the chat (not sent to omp as a message): the line and the list show it; Enter resumes.
  xdotool type --delay 10 "/pause"
  sleep 1
  xdotool key Escape
  xdotool key Return
  sleep 3
  shot 31e-typed-pause
  xdotool key Return
  sleep 3
  shot 31f-enter-resumed
  # Progress and goal are opened through palette commands; this avoids the old rail and dialog coordinates.
  xdotool key ctrl+o
  sleep 2
  xdotool type --delay 10 "make_todos"
  xdotool key Return
  sleep 6
  open_palette_command "Side panel: Progress"
  sleep 2
  shot 32a-progress-todos
  open_palette_command "Set a goal for this chat"
  sleep 1
  xdotool type --delay 10 "Make the shelf tests pass"
  xdotool key Tab
  xdotool type --delay 10 "50000"
  xdotool key Return
  sleep 3
  shot 32b-goal-set
  xdotool mousemove 500 717 click 1
  xdotool type --delay 10 "spawn_subagent"
  xdotool key Return
  sleep 10
  open_palette_command "Side panel: Agents"
  sleep 2
  shot 32c-agents
  xdotool mousemove 500 717 click 1
  xdotool type --delay 10 "run_background_job"
  xdotool key Return
  sleep 6
  open_palette_command "Side panel: Jobs"
  sleep 3
  shot 32d-jobs
  xdotool mousemove 900 106 click 1
  sleep 3
  shot 32e-job-open
  # Select each panel by its palette row; rail width and vertical offsets changed.
  open_palette_command "Side panel: Usage"
  sleep 4
  shot 33a-usage
  # Marked to pause at 95 percent, and given its own budget of 40: both switches show what the server keeps.
  xdotool mousemove 1132 588 click 1
  sleep 3
  xdotool mousemove 980 400
  for _ in $(seq 1 12); do xdotool click 5; done
  xdotool mousemove 1132 539 click 1
  sleep 3
  shot 33c-usage-switches-on
  xdotool mousemove 980 400
  for _ in $(seq 1 12); do xdotool click 5; done
  sleep 2
  shot 33b-usage-accounts
  # A side question (#10c): /btw in the message box opens the Questions panel on its answer; a click on its row, then F,
  # Enter sends a follow-up.
  xdotool mousemove 500 717 click 1
  xdotool type --delay 10 "/btw what is the shelf test"
  sleep 1
  xdotool key Return
  sleep 8
  shot 34a-questions
  xdotool mousemove 980 40 click 1
  sleep 1
  xdotool key f
  sleep 1
  xdotool type --delay 10 "and then"
  xdotool key Return
  sleep 8
  shot 34b-follow-up
  # Ports is selected from the palette instead of the old fixed rail coordinate.
  open_palette_command "Side panel: Ports"
  sleep 4
  shot 35a-ports
  # No service is shared after the prior scenario; expand the collapsed list of other local services.
  # The Share action remains out because it changes the server for the next run.
  xdotool mousemove 930 192 click 1
  sleep 3
  shot 35b-ports-others
  # Files is selected from the palette instead of the old fixed rail coordinate.
  open_palette_command "Side panel: Files"
  sleep 4
  shot 36a-files
  xdotool mousemove 870 87 click 1
  sleep 2
  shot 36b-files-folder
  xdotool key Left
  sleep 1
  xdotool type --delay 30 "qt"
  xdotool key Return
  sleep 4
  shot 36c-files-preview
  # The fake model writes a file into the folder (outside-the-plan.txt, deleted before each run): the watched tree lists
  # it by itself.
  xdotool key ctrl+o
  sleep 1
  xdotool mousemove 500 717 click 1
  xdotool type --delay 20 "plan_write_outside"
  xdotool key Return
  sleep 8
  shot 36d-files-watched
  # Changing files (#10d2): + File makes one (it opens), F2 renames it, Delete puts it in the trash with Undo, and Undo
  # puts it back. The rows then: src, long.txt, outside-the-plan.txt, pixel.png, qt-picture.png, README.md, renamed.txt.
  xdotool mousemove 1064 55 click 1
  sleep 1
  xdotool type --delay 20 "made-here.txt"
  xdotool key Return
  sleep 3
  shot 37a-files-new-file
  xdotool key F2
  sleep 1
  xdotool key ctrl+a
  xdotool type --delay 20 "renamed.txt"
  xdotool key Return
  sleep 3
  shot 37b-files-renamed
  xdotool key Delete
  sleep 3
  shot 37c-files-deleted
  xdotool mousemove 1095 776 click 1
  sleep 3
  shot 37d-files-undone
  # The row menu of qt-picture.png (its row, then the dots at its end): Mention in chat puts @qt-picture.png into the box.
  xdotool mousemove 900 229 click 1
  sleep 2
  xdotool mousemove 1131 229 click 1
  sleep 1
  shot 37e-files-row-menu
  for _ in 1 2 3 4 5 6; do xdotool key Down; done
  xdotool key Return
  sleep 1
  shot 37f-files-mentioned
  # Upload opens the system file dialog (here the dialog of Qt itself) in the home folder: its only file uploads into the
  # folder. Uploaded again, the name is there already: Keep both makes "upload me (1).txt".
  printf "uploaded\n" > "$HOME/upload me.txt"
  xdotool mousemove 1132 55 click 1
  sleep 2
  shot 37g-files-upload-dialog
  xdotool mousemove 490 298 click 1
  xdotool mousemove 717 636 click 1
  sleep 3
  shot 37h-files-uploaded
  xdotool mousemove 1132 55 click 1
  sleep 2
  xdotool mousemove 490 298 click 1
  xdotool mousemove 717 636 click 1
  sleep 2
  shot 37i-files-already-there
  xdotool mousemove 659 426 click 1
  sleep 3
  shot 37j-files-kept-both
  # Download (#110): the row menu of qt-picture.png (its row, its dots), Download, then the save dialog (the dialog of
  # Qt itself) in the home folder with the name filled in: Save writes it there, and the panel says where.
  xdotool mousemove 900 229 click 1
  sleep 1
  xdotool mousemove 1131 229 click 1
  sleep 1
  xdotool mousemove 1050 444 click 1
  sleep 2
  shot 37k-files-download-dialog
  xdotool mousemove 718 681 click 1
  sleep 4
  shot 37l-files-downloaded
  echo "downloaded: $(wc -c < "$HOME/qt-picture.png" 2>/dev/null || echo none) bytes"
  # Resizing (#112): the side panel dragged wider at its left edge, and the chat list at its right edge; both are kept in
  # the window state file. A double click on each gives the layout its own widths back (the steps below count on them),
  # and the file forgets them.
  xdotool mousemove 833 300 mousedown 1 mousemove 780 300 mousemove 740 300 mousemove 700 300
  sleep 0.3
  xdotool mouseup 1
  xdotool mousemove 224 300 mousedown 1 mousemove 260 300 mousemove 290 300 mousemove 300 300
  sleep 0.3
  xdotool mouseup 1
  sleep 1
  shot 37m-resized
  echo "kept widths: $(cat "$HOME/.local/state/omp-desktop/window.json" 2>/dev/null)"
  xdotool mousemove 699 300 click --repeat 2 --delay 80 1
  xdotool mousemove 300 300 click --repeat 2 --delay 80 1
  sleep 1
  shot 37n-resize-undone
  echo "after double clicks: $(cat "$HOME/.local/state/omp-desktop/window.json" 2>/dev/null)"
  # Editing (10d3): notes.txt (one, two, three; written fresh by the runner) opened, Edit, typed, Ctrl+S saves.
  xdotool mousemove 900 144 click 1
  sleep 3
  shot 38a-edit-opened
  xdotool mousemove 912 518 click 1
  sleep 1
  xdotool key ctrl+End
  xdotool type --delay 40 "four"
  sleep 1
  shot 38b-edit-typed
  xdotool key ctrl+s
  sleep 3
  shot 38c-edit-saved
  # Typed again, closed and opened again: the unsaved edits come back (kept every 2 seconds).
  xdotool key ctrl+End
  xdotool type --delay 40 " five"
  sleep 3
  xdotool mousemove 1014 518 click 1
  sleep 1
  xdotool mousemove 900 144 click 1
  sleep 3
  shot 38d-edit-restored
  # The file replaced on disk meanwhile (an upload with Replace): the banner says so; Save meets the conflict.
  printf "one\nTWO\nthree\n" > "$HOME/notes.txt"
  xdotool mousemove 1132 55 click 1
  sleep 2
  xdotool mousemove 490 298 click 1
  xdotool mousemove 717 636 click 1
  sleep 2
  xdotool mousemove 737 426 click 1
  sleep 3
  shot 38e-edit-changed-on-disk
  xdotool key ctrl+s
  sleep 2
  shot 38f-edit-conflict
  # Compare: the disk on the left, mine on the right to merge; Save merged writes the right side.
  xdotool mousemove 785 438 click 1
  sleep 2
  shot 38g-edit-compare
  xdotool mousemove 837 250 click 1
  xdotool key ctrl+End
  xdotool type --delay 40 " merged"
  sleep 1
  xdotool mousemove 1025 674 click 1
  sleep 3
  shot 38h-edit-merged-saved
  # HTML and PDF (10d4): web-page.html shows its source with Share as a page; shared, Open in browser takes its place.
  # sample.pdf is drawn by Qt PDF. Both are put in the folder by the runner.
  xdotool mousemove 870 396 click 1
  sleep 3
  shot 39a-html-source
  xdotool mousemove 865 537 click 1
  sleep 3
  shot 39b-html-shared
  xdotool mousemove 870 312 click 1
  sleep 4
  shot 39c-pdf
  # The window keys from the web table: Ctrl+B hides the chat list and shows it again; Ctrl+Alt+B hides the side panel
  # and brings back the one shown last (Files).
  xdotool key ctrl+b
  sleep 1
  shot 40a-list-hidden
  xdotool key ctrl+b
  sleep 1
  xdotool key ctrl+alt+b
  sleep 1
  shot 40b-panel-hidden
  xdotool key ctrl+alt+b
  sleep 1
  shot 40c-panel-back
  # Alt+T opens the thinking of every reply (the fake model thinks before its pong) and folds it again; Alt+A shows
  # the Agents panel and puts it away. Alt+Enter is a new line in the box, as Shift+Enter.
  xdotool mousemove 500 717 click 1
  xdotool key ctrl+a
  xdotool type --delay 10 "hello"
  xdotool key alt+Return
  xdotool type --delay 10 "again"
  sleep 0.5
  shot 40d-two-lines
  xdotool key Return
  sleep 5
  xdotool key alt+t
  sleep 1
  shot 40e-thinking-open
  xdotool key alt+t
  xdotool key alt+a
  sleep 2
  shot 40f-agents-panel
  xdotool key alt+a
  sleep 1
  # The palette (Ctrl+K, the web one): its commands before anything is typed; typed words find a side panel row
  # and Enter runs it; "fake" finds the chats and the model by name; Esc closes it.
  xdotool key ctrl+k
  sleep 1
  shot 42a-palette
  xdotool type --delay 20 "side panel: usage"
  sleep 1
  shot 42b-palette-found
  xdotool key Return
  sleep 2
  shot 42c-palette-ran
  xdotool key ctrl+k
  sleep 1
  xdotool type --delay 20 "fake"
  sleep 2
  shot 42d-palette-chats-models
  xdotool key Escape
  sleep 1
  # The log of the app (113): every Qt message lands in app.log too; a QML error line added to it reaches the log of
  # the server within seconds by itself; the palette row Send the app log hands the log to the server, which names the file.
  echo "app.log lines: $(wc -l < "$HOME/.local/state/omp-desktop/app.log" 2>/dev/null)"
  echo "$(date +%Y-%m-%dT%H:%M:%S.000) warning [qml] qrc:/scenario/Probe.qml:1:1: scenario probe error 113" >> "$HOME/.local/state/omp-desktop/app.log"
  sleep 7
  xdotool key ctrl+k
  sleep 1
  xdotool type --delay 20 "send the app"
  sleep 1
  xdotool key Return
  sleep 3
  shot 42e-app-log-sent
  # The keys sheet (Ctrl+/): every key this app has, by group; Esc closes it.
  xdotool key ctrl+slash
  sleep 1
  shot 42e-keys-sheet
  xdotool key Escape
  sleep 1
  # Zoom (Ctrl+= twice: 125%): the whole window larger, the palette over it too; Ctrl+0 back to 100%.
  xdotool key ctrl+equal
  sleep 0.5
  xdotool key ctrl+equal
  sleep 1
  xdotool key ctrl+k
  sleep 1
  shot 42f-zoomed
  xdotool key Escape
  xdotool key ctrl+0
  sleep 1
  shot 42g-zoom-reset
  # Settings (Ctrl+,): omp settings by tab, the first tab open; a search over every tab; Esc clears it. Color-Blind
  # Mode switched on writes every folder file: its dot and Reset show. The Model tab, then This folder and back to
  # Every folder; Esc closes.
  xdotool key ctrl+comma
  sleep 3
  # Settings opens at App (12e), a tab of the app itself: its version, Sharing and the debug log. Then Appearance, and the
  # search field takes the keys again.
  shot 43-app-tab
  xdotool mousemove 700 450
  xdotool click --repeat 8 --delay 60 5
  sleep 1
  shot 43-app-tab-2
  xdotool click --repeat 8 --delay 60 5
  sleep 1
  shot 43-app-tab-3
  xdotool click --repeat 12 --delay 60 5
  sleep 1
  shot 43-app-tab-4
  xdotool click --repeat 500 --delay 20 5
  sleep 1
  shot 43-app-tab-end
  # Focus the App page list, jump to its end, then move up to the Sharing section.
  xdotool mousemove 600 400 click 1
  xdotool key End
  xdotool key Page_Up
  xdotool key Page_Up
  sleep 1
  shot 43-app-tab-foot
  xdotool mousemove 1104 170 click 1
  sleep 2
  shot 43b-sharing-off
  xdotool mousemove 1104 170 click 1
  sleep 2
  # Save the debug log from the palette instead of the old Settings-row coordinate.
  xdotool key Escape
  sleep 1
  open_palette_command "Save debug log"
  sleep 3
  shot 43c-debug-log-saved
  echo "debug logs: $(ls $HOME/Downloads 2>/dev/null | grep -c omp-app)"
  # Reopen App settings, focus its page, jump to the end, then page up to Pair a new device.
  xdotool key ctrl+comma
  sleep 3
  xdotool mousemove 600 400 click 1
  xdotool key End
  xdotool key Page_Up
  xdotool key Page_Up
  xdotool key Page_Up
  xdotool key Page_Up
  sleep 1
  xdotool mousemove 400 740 click 1
  sleep 3
  shot 43d-pair-new-device
  xdotool mousemove 110 180 click 1
  sleep 1
  xdotool mousemove 140 76 click 1
  sleep 0.5
  shot 43a-settings
  xdotool type --delay 20 "retry"
  sleep 1
  shot 43b-settings-search
  xdotool key Escape
  sleep 1
  xdotool mousemove 749 472 click 1
  sleep 2
  shot 43c-settings-changed
  xdotool mousemove 978 472 click 1
  sleep 2
  shot 43c2-settings-reset
  xdotool mousemove 110 213 click 1
  sleep 1
  shot 43d-settings-model
  xdotool mousemove 110 213 click 1
  sleep 1
  xdotool mousemove 833 291 click 1
  sleep 1
  shot 43f-settings-picker
  xdotool key Escape
  sleep 0.5
  xdotool mousemove 440 46 click 1
  sleep 2
  shot 43e-settings-this-folder
  xdotool mousemove 350 46 click 1
  sleep 1
  # The Providers tab: sign-in first (through the open chat), with the providers signed in and the menu to sign in.
  xdotool mousemove 110 469 click 1
  sleep 3
  shot 43g-settings-providers
  # Saved secrets under sign-in (12b2): Add a secret opens its dialog (the name field focused); a name, Tab, a value,
  # Enter saves it, and the list shows it with the placeholder a chat sees.
  xdotool mousemove 1005 287 click 1
  sleep 1
  shot 43h-secret-adding
  xdotool type --delay 20 "SCENARIO_KEY"
  xdotool key Tab
  xdotool type --delay 20 "scenario-secret-value-12b2"
  xdotool key Return
  sleep 3
  shot 43i-secret-added
  # MCP servers at the top of the Tools tab (12c): Add a server opens its editor, the name field focused; a name, Tab,
  # the command, Enter adds it, and the list shows it, kept for every folder, with its command.
  xdotool mousemove 110 405 click 1
  sleep 3
  shot 43j-settings-tools
  xdotool mousemove 1005 190 click 1
  sleep 1
  shot 43k-mcp-adding
  xdotool type --delay 20 "scenario-time"
  xdotool key Tab
  xdotool type --delay 20 "uvx"
  xdotool key Return
  sleep 4
  shot 43l-mcp-added
  xdotool key Escape
  sleep 1
  # The Models dialog (Alt+M, 12d): each role with its model, the picked role its models. Down picks the next role,
  # Right goes to its models and Enter gives it the first; Left goes back and X clears it again (omp picks again);
  # Esc closes.
  xdotool key alt+m
  sleep 3
  shot 44a-models
  xdotool key Down
  sleep 1
  xdotool key Right
  xdotool key Return
  sleep 3
  shot 44b-models-assigned
  xdotool key Left
  xdotool key x
  sleep 3
  shot 44c-models-cleared
  # Presets: Save as… with a name saves the roles as they are (the picker shows it, with Delete), then Delete.
  xdotool mousemove 416 129 click 1
  sleep 1
  xdotool type --delay 40 probe
  xdotool key Return
  sleep 3
  shot 44d-preset-saved
  xdotool mousemove 500 129 click 1
  sleep 3
  shot 44e-preset-deleted
  # New role…: a name of your own, picked at once with the chat models (a model would create it).
  xdotool mousemove 180 668 click 1
  sleep 1
  xdotool type --delay 40 probe-role
  xdotool key Return
  sleep 2
  shot 44f-new-role
  # The compaction limit (K on a role): its field with the line for what is typed, saved, then emptied (omp reads an
  # empty limit as none, so the test server ends as it began).
  xdotool mousemove 200 200 click 1
  sleep 1
  xdotool key k
  sleep 1
  xdotool type --delay 40 90k
  sleep 2
  shot 44g-compaction-typed
  xdotool key Return
  sleep 3
  shot 44h-compaction-saved
  xdotool key k
  sleep 1
  xdotool key ctrl+a BackSpace Return
  sleep 3
  shot 44i-compaction-reset
  # Fallbacks: Add a fallback picks the first model the role takes, then its row is removed again.
  xdotool mousemove 745 331 click 1
  sleep 1
  xdotool key Down Return
  sleep 3
  shot 44j-fallback-added
  xdotool mousemove 1045 332 click 1
  sleep 3
  shot 44k-fallback-removed
  # The Models view (the header toggle): the lists, the models of All models, and a picked model with its role chips.
  xdotool mousemove 1035 82 click 1
  sleep 2
  shot 45a-models-view
  xdotool mousemove 600 254 click 1
  sleep 1
  shot 45b-model-picked
  xdotool mousemove 980 82 click 1
  sleep 1
  xdotool key Escape
  sleep 1
  # Settings, Model tab: its first part sends to the Models dialog; the model menu ends with the same link.
  xdotool key ctrl+comma
  sleep 2
  xdotool mousemove 110 213 click 1
  sleep 2
  shot 46a-model-tab
  xdotool key Escape
  sleep 1
  xdotool key alt+p
  sleep 2
  shot 46b-model-menu
  xdotool key Escape
  sleep 1
  # Search engines (12b2b): the Providers tab line under sign-in opens the Models dialog at Web search, its engines.
  xdotool key ctrl+comma
  sleep 2
  xdotool mousemove 110 469 click 1
  sleep 2
  shot 47a-search-keys-line
  xdotool mousemove 1000 321 click 1
  sleep 4
  shot 47b-search-engines
  xdotool mousemove 600 470 click 1
  sleep 1
  shot 47c-engine-open
  xdotool mousemove 815 493 click 1
  sleep 6
  shot 47d-engine-tested
  xdotool key Escape
  sleep 1
  xdotool key Escape
  sleep 1
  # The inbox is opened through its palette command, not the relocated sidebar button.
  open_palette_command "Inbox"
  sleep 1
  shot 48a-inbox
  xdotool key Escape
  sleep 1
  # Add a secret in the box (#17): the key button right of the paperclip opens the dialog; Escape closes it.
  xdotool mousemove 385 752 click 1
  sleep 1
  shot 48b-add-secret
  xdotool key Escape
  sleep 1
  # The folder menu (#22): the folder at the top of the sidebar opens Folders with chats; its last row opens the
  # Open a folder dialog; Escape closes each.
  xdotool mousemove 24 22 click 1
  sleep 2
  shot 48c-folder-menu
  xdotool key End Return
  sleep 1
  shot 48d-open-folder
  xdotool key Escape
  sleep 1
  # The Dashboard (#15): Ctrl+Shift+D opens it over the window; Escape closes it.
  xdotool key ctrl+shift+d
  sleep 4
  shot 48e-dashboard
  xdotool key Escape
  sleep 1
  # The updates view is opened through its palette command, not the relocated sidebar button.
  open_palette_command "What"
  sleep 2
  shot 48f-whats-new
  xdotool key Escape
  sleep 1
  # Panes (#14): split right, then down, each new pane blank and focused; then both closed again.
  xdotool key ctrl+shift+o
  sleep 5
  shot 48h-two-panes
  # Swap from the palette (Ctrl+Shift+F8 does not reach the app under Xvfb): the blank pane and the chat change
  # places, then back.
  xdotool key ctrl+k
  sleep 1
  xdotool type --delay 30 "Swap with"
  sleep 1
  xdotool key Return
  sleep 4
  shot 48h3-panes-swapped-by-palette
  xdotool key ctrl+k
  sleep 1
  xdotool type --delay 30 "Swap with"
  sleep 1
  xdotool key Return
  sleep 3
  xdotool key ctrl+shift+e
  sleep 5
  shot 48i-three-panes
  xdotool key ctrl+shift+w
  sleep 2
  xdotool key ctrl+shift+w
  sleep 2
  shot 48j-panes-closed
  # Workspaces (#14 P5): Ctrl+T opens a new one (the strip shows both), Ctrl+W closes it again.
  xdotool key ctrl+t
  sleep 4
  shot 48l-two-workspaces
  xdotool key ctrl+w
  sleep 3
  shot 48m-workspace-closed
  # The Agent access and Browser panels are selected by palette commands, not old fixed rail coordinates.
  open_palette_command "Side panel: Browser"
  sleep 3
  shot 48g-browser-panel
  open_palette_command "Side panel: Agent access"
  sleep 3
  shot 23b-access-panel
  # The update card at the foot of the chat list: the newer omp-app the server read (this server cannot install it
  # itself, so it says why), and the package of this app from the mirror. Update this app (the card button) downloads
  # with the bar filling; it then ends at the password step, which this container has not, with why and the command to
  # run by hand.
  shot 25-update-card
  pkill -x xmessage || true
  sleep 0.5
  xdotool mousemove 160 729 click 1
  sleep 4
  shot 25a-app-downloading
  sleep 20
  shot 25b-app-update-ended
  # A launch with --new-window: the app running makes a window of its own (with its own link to the server), and the
  # launch ends at once.
  timeout 10 omp-desktop --new-window >>/out/app.log 2>&1 && echo "new-window launch ended"
  sleep 6
  echo "windows named omp app: $(xdotool search --onlyvisible --name "^omp app$" | wc -l)"
  shot 24-new-window
  # Shut down every app instance from the new-window step before checking persistence across a fresh launch.
  pkill -x omp-desktop 2>/dev/null || true
  sleep 0.5

  run_app 5
  shot 3-after-restart
  pkill -x omp-desktop 2>/dev/null || true
INNER
echo "app log:"; tail -20 /out/app.log
echo "notifications (summary, body):"; grep -E "^ *string \"" /out/notify.log | grep -v -E "string \"(omp app|omp-desktop|desktop-entry)\"" || true
