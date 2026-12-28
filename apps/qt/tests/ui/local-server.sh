#!/usr/bin/env bash
# The desktop app with this computer's own server, on a clean Ubuntu 26.04 with the omp-app package beside it: the
# pairing screen offers "Use this computer's server"; a click starts the server (none runs yet), pairs with it by
# itself (the launch token makes the one-time code) and shows its chat list; after a restart the app connects to it
# again without pairing, on the port the server's record names. Screenshots go to <out>.
#
#   docker run --rm -v <deb dir>:/deb -v <this dir>:/t -v <out>:/out ubuntu:26.04 \
#     bash /t/local-server.sh <desktop deb> <omp-app deb>
set -euo pipefail
deb=$1 server_deb=$2
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends "/deb/$deb" "/deb/$server_deb" xvfb xdotool imagemagick dbus dbus-x11 \
  gnome-keyring fonts-dejavu-core >/dev/null 2>&1
mkdir -p /out
export DISPLAY=:99 QT_QPA_PLATFORM=xcb QT_QUICK_CONTROLS_STYLE=Basic
Xvfb :99 -screen 0 1280x860x24 >/dev/null 2>&1 &
sleep 1

shot() { import -window root "/out/$1.png"; echo "shot $1"; }
run_app() {
  omp-desktop >>/out/app.log 2>&1 &
  app=$!
  for _ in $(seq 1 50); do xdotool search --name "Lantern Bay" >/dev/null 2>&1 && break; sleep 0.2; done
  sleep "${1:-2}"
}

dbus-run-session -- bash -c '
  set -euo pipefail
  printf "test\n" | gnome-keyring-daemon --unlock --components=secrets >/dev/null
  '"$(declare -f shot run_app)"'

  run_app 3
  shot L1-pairing-local
  # The button under Pair: the card grew by one button, so it sits about 519 px down, in the middle.
  xdotool search --name "Lantern Bay" windowfocus --sync
  xdotool mousemove 600 519 click 1
  sleep 25
  shot L2-local-paired
  echo "server record: $(sed -E "s/token=[^\"]+/token=…/" "$HOME/.local/state/omp-app/instance.json" 2>/dev/null)"
  pgrep -a -f "omp-app" | grep -v local-server | sed -E "s/token=[^ ]+/token=…/" | head -3 || true
  kill $app; wait $app 2>/dev/null || true

  # Again: the key is in the keyring and the server still runs; the app connects with no pairing.
  run_app 6
  shot L3-local-after-restart
  kill $app; wait $app 2>/dev/null || true
'
echo "app log:"; tail -20 /out/app.log
