#!/usr/bin/env bash
# The desktop app from its .deb on a clean Ubuntu 26.04, against a throwaway server (its fake model): the pairing
# screen, pairing with a one-time code, the chat list, a message in a new chat and its reply followed live, the chat
# opened again from the list, and after a restart the list without pairing again (the key is in the keyring).
# Screenshots go to <out>.
#
#   docker run --rm --network host -v <deb dir>:/deb -v <this dir>:/t -v <out>:/out ubuntu:26.04 \
#     bash /t/pair-and-list.sh <deb file name> <server address> <one-time code>
set -euo pipefail
deb=$1 origin=$2 code=$3
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends "/deb/$deb" xvfb xdotool imagemagick dbus dbus-x11 gnome-keyring \
  fonts-dejavu-core >/dev/null 2>&1
mkdir -p /out
export DISPLAY=:99 QT_QPA_PLATFORM=xcb QT_QUICK_CONTROLS_STYLE=Basic
Xvfb :99 -screen 0 1280x860x24 >/dev/null 2>&1 &
sleep 1

shot() { import -window root "/out/$1.png"; echo "shot $1"; }
run_app() {
  omp-desktop >>/out/app.log 2>&1 &
  app=$!
  for _ in $(seq 1 50); do xdotool search --name "omp app" >/dev/null 2>&1 && break; sleep 0.2; done
  sleep "${1:-2}"
}

dbus-run-session -- bash -c '
  set -euo pipefail
  printf "test\n" | gnome-keyring-daemon --unlock --components=secrets >/dev/null
  '"$(declare -f shot run_app)"'
  origin='"'$origin'"' code='"'$code'"'

  run_app 2
  shot 1-pairing
  # The window takes the keys (no window manager here gives it focus); the address field has focus already.
  xdotool search --name "omp app" windowfocus --sync
  xdotool type --delay 20 "$origin"; xdotool key Tab; xdotool type --delay 20 "$code"; xdotool key Return
  sleep 5
  shot 2-paired-list
  # A new chat: its box has the keys; Enter sends, and the fake model answers.
  xdotool search --name "omp app" windowfocus --sync
  xdotool key ctrl+n
  sleep 1
  xdotool type --delay 20 "hello from the desktop"
  xdotool key Return
  sleep 6
  shot 4-new-chat-reply
  # Edit the message (under it, while the pointer is on it): omp goes back to before it, its text is in the box;
  # sent again, omp answers anew.
  xdotool mousemove 983 47
  sleep 0.5
  xdotool mousemove 1064 83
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
  # The model menu, from the chip under the text (Alt+P opens it too): the fake server has several models.
  xdotool mousemove 380 762 click 1
  sleep 3
  shot 4d-model-menu
  # Found by its name and picked with Enter: the chip names Claude Fable 5 once omp took it.
  xdotool type --delay 30 "fable"
  sleep 1
  shot 4d2-model-search
  xdotool key Return
  sleep 3
  shot 4e-model-chosen
  # The thinking levels omp offers for it.
  xdotool mousemove 500 752 click 1
  sleep 2
  shot 4f-thinking-levels
  xdotool key Escape
  sleep 0.5
  # Plan mode on with Alt+Shift+P (its chip shows while it is on), then off again.
  xdotool mousemove 700 400 click 1
  xdotool key alt+shift+p
  sleep 2
  shot 4g-plan-on
  xdotool key alt+shift+p
  sleep 2
  # The first row of the chat list, the chat just made: opened again from its file.
  xdotool key ctrl+n
  sleep 1
  xdotool mousemove 120 121 click 1
  sleep 4
  shot 5-opened-from-list
  # The long chat (long-chat.py <folder> "Older test", put on the server before the run; listed by its first
  # question): found by search, opened at its end; scrolled to the top, its older messages are read in front.
  xdotool key ctrl+k
  xdotool type --delay 20 "Older test 1:"
  sleep 1
  xdotool mousemove 120 121 click 1
  sleep 6
  shot 6-long-chat-end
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
  xdotool key ctrl+k ctrl+a
  xdotool type --delay 20 "Question 1:"
  sleep 1
  xdotool mousemove 120 121 click 1
  sleep 6
  shot 8-could-not-open
  # omp asks (the fake model asks on cue): its card above the message box. One question, then two (a tab each).
  xdotool key ctrl+n
  sleep 1
  xdotool type --delay 20 "ask_user"
  xdotool key Return
  sleep 8
  shot 9-ask-one
  # Answered on the card (omp sends its form): SQLite, then Submit; omp goes on with the answer.
  xdotool mousemove 380 634 click 1
  sleep 0.5
  xdotool mousemove 367 699 click 1
  sleep 6
  shot 9b-ask-one-answered
  xdotool key ctrl+n
  sleep 1
  xdotool type --delay 20 "checkbox_ask_two"
  xdotool key Return
  sleep 8
  shot 10-ask-two
  # A round mark and two tick boxes, then Submit.
  xdotool mousemove 380 461 click 1
  sleep 0.3
  xdotool mousemove 375 578 click 1
  sleep 0.3
  xdotool mousemove 375 634 click 1
  sleep 0.5
  shot 10a-ask-two-picked
  xdotool mousemove 367 699 click 1
  sleep 6
  shot 10b-ask-two-answered
  # A long tool call: the button is Stop while omp works; Esc in the message box stops it.
  xdotool key ctrl+n
  sleep 1
  xdotool type --delay 20 "slow_tool"
  xdotool key Return
  sleep 4
  shot 11-working
  xdotool key Escape
  sleep 4
  shot 12-stopped
  # Workbench (Ctrl+Alt+B): this chat has no threads yet. What is typed in its message box opens a thread of its own,
  # which shows with its reply box ready; a reply goes into it; Escape with the box empty goes back to the list.
  xdotool key ctrl+alt+b
  sleep 2
  shot 13-workbench
  xdotool mousemove 960 744 click 1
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
  xdotool mousemove 870 697 click 1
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
  # Search by meaning (the throwaway server indexes with a stand-in embedder, fake-embed.ts): under the title matches,
  # "By meaning" lists the chats whose talk has the words, each with its passage and folder (the web app lists two
  # chats for these words).
  xdotool key ctrl+k ctrl+a
  xdotool type --delay 20 "hello desktop"
  sleep 4
  shot 18-by-meaning
  kill $app; wait $app 2>/dev/null || true

  run_app 5
  shot 3-after-restart
  kill $app; wait $app 2>/dev/null || true
'
echo "app log:"; tail -20 /out/app.log
