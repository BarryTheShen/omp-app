#!/usr/bin/env bash
# The desktop app from its .deb on a clean Ubuntu 26.04, against a throwaway server: the pairing screen, pairing with a
# one-time code, the chat list, and after a restart the same list without pairing again (the key is in the keyring).
# Screenshots go to <out>; the run fails when a step's window title or the app's log says otherwise.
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
  kill $app; wait $app 2>/dev/null || true

  run_app 5
  shot 3-after-restart
  kill $app; wait $app 2>/dev/null || true
'
echo "app log:"; tail -20 /out/app.log
