#!/usr/bin/env bash
# Follows the install guide to the letter on a clean Ubuntu: takes the commands out of docs/install.md itself, runs them
# in the page's order as the user who calls it, and looks after each at what the page promises there. A command that no
# longer works, or a promise that no longer holds, fails with the page's line.
#
#   packaging/guide-check.sh <folder with omp-app_*_amd64.deb and omp-app-desktop_*_amd64.deb>
#
# It installs and removes packages and, at the page's end, the app's folders: for a machine that is thrown away after,
# GitHub's runner or a container with systemd, never a computer somebody uses. It needs `sudo` without a password.
#
# What is changed in the page's commands: the address of the newest release is a small web server here, which has the
# folder's files, and apt does not ask. A comment in the line before a block names what is looked at after it (the
# functions `after_…` below), or is `<!-- guide-check: skip, <why> -->`.
set -euo pipefail

folder=$(realpath "${1:?usage: packaging/guide-check.sh <folder with the packages>}")
page=$(realpath "$(dirname "$0")/../docs/install.md")
name=docs/install.md
release=https://github.com/BarryTheShen/omp-app/releases/latest/download
state=${XDG_STATE_HOME:-$HOME/.local/state}/omp-app

if [[ -z ${CI-} && ${OMP_APP_GUIDE_CHECK-} != throwaway ]]; then
  echo "This installs the app and deletes its folders in $HOME. On a machine that is thrown away after, run it with OMP_APP_GUIDE_CHECK=throwaway." >&2
  exit 2
fi
[[ $EUID != 0 ]] || { echo "Run it as an ordinary user: the guide says so too." >&2; exit 2; }
if [[ -e $state || -e $HOME/.omp/agent/app ]] || command -v omp-app >/dev/null; then
  echo "omp app was on this machine before: the guide is for one that never had it." >&2
  exit 2
fi

work=$(mktemp -d)
web=""
cleanup() {
  [[ -z $web ]] || kill "$web" 2>/dev/null || true
  sudo rm -f /etc/apt/apt.conf.d/99guide-check
  rm -rf "$work"
}
trap cleanup EXIT

# The release's files as they lie on GitHub, with the sums of just these.
mkdir "$work/release" "$work/reader"
for kind in omp-app omp-app-desktop; do
  files=("$folder/${kind}"_[0-9]*_amd64.deb)
  [[ ${#files[@]} == 1 && -e ${files[0]} ]] || { echo "$folder has to hold one ${kind}_<version>_amd64.deb" >&2; exit 2; }
  ln -s "${files[0]}" "$work/release/"
done
(cd "$work/release" && sha256sum ./*.deb | sed 's| \./| |' >SHA256SUMS)
python3 -u -m http.server 0 --bind 127.0.0.1 --directory "$work/release" >"$work/web.log" 2>&1 &
web=$!
for _ in $(seq 50); do
  port=$(grep -o -E 'port [0-9]+' "$work/web.log" | grep -o -E '[0-9]+' || true)
  [[ -n $port ]] && break
  sleep 0.1
done
[[ -n $port ]] || { echo "no web server for the files" >&2; exit 1; }
echo 'APT::Get::Assume-Yes "true";' | sudo tee /etc/apt/apt.conf.d/99guide-check >/dev/null
sudo apt-get update -qq

# A login that systemd knows, as somebody at the machine has one: a job on GitHub's runner does not.
sudo loginctl enable-linger "$USER"
export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$UID} DBUS_SESSION_BUS_ADDRESS=${DBUS_SESSION_BUS_ADDRESS:-unix:path=/run/user/$UID/bus}
for _ in $(seq 50); do systemctl --user show-environment >/dev/null 2>&1 && break; sleep 0.2; done

line=0    # the block's first line in the page
fail() {
  echo "FAIL: $name:${2:-$line}: $1" >&2
  echo "--- what the block printed:" >&2
  tail -n 30 "$work/out" >&2 || true
  exit 1
}
installed() { [[ $(dpkg-query -W -f '${db:Status-Status}' "$1" 2>/dev/null) == installed ]]; }
# The link that the running app keeps, without its secret.
answers() {
  local address
  address=$(grep -o -E 'http://127\.0\.0\.1:[0-9]+' "$state/instance.json" 2>/dev/null) && curl -sf -o /dev/null "$address/"
}
within() { # seconds, then what has to become true
  local until=$((SECONDS + $1))
  shift
  until "$@"; do ((SECONDS < until)) || return 1; sleep 0.5; done
}

after_installed() {
  grep -q -E '^omp-app_[0-9.]+_amd64\.deb: OK$' "$work/out" || fail "the page promises the file's name with OK"
  grep -q '^Setting up omp-app ' "$work/out" || fail "the page promises “Setting up omp-app”"
  installed omp-app || fail "omp-app is not installed"
  command -v omp-app >/dev/null || fail "there is no command omp-app"
}
after_started() {
  grep -q -x active "$work/out" || fail "the page promises “active”"
  within 60 answers || fail "the service runs, but the app does not answer"
}
after_linger() { [[ -e /var/lib/systemd/linger/$USER ]] || fail "the user's services do not start with the computer"; }
after_link() {
  grep -q -E '^omp app [0-9.]+ is already running\.$' "$work/out" || fail "the page promises “omp app <version> is already running.”"
  local link
  link=$(grep -o -E 'http://127\.0\.0\.1:4317/#token=[^ ]+' "$work/out") || fail "the page promises the link http://127.0.0.1:4317/#token=…"
  curl -sf "${link%%#*}" | grep -q '<div id="root"' || fail "the link shows no page of the app"
}
after_window() {
  grep -q '^Setting up omp-app-desktop ' "$work/out" || fail "the page promises “Setting up omp-app-desktop”"
  installed omp-app-desktop && installed omp-app || fail "the two packages do not stand beside each other"
  grep -q -x 'Name=omp app' /usr/share/applications/omp-app-desktop.desktop || fail "the applications menu has no “omp app”"
}
after_service() {
  grep -q 'Active: active (running)' "$work/out" || fail "the service does not run"
  within 60 answers || fail "the app does not come back after a restart"
}
after_restarted() { within 60 answers || fail "the app does not come back after a restart"; }
after_removed() {
  ! installed omp-app || fail "omp-app is installed still"
  [[ ! -e /usr/bin/omp-app && ! -e /usr/lib/omp-app && ! -e /usr/share/omp-app && ! -e /usr/lib/systemd/user/omp-app.service ]] || fail "files of the package are left"
  ! curl -s -o /dev/null http://127.0.0.1:4317/ || fail "the app answers still"
  [[ -d $state ]] || fail "the page says that the settings stay, and they are gone"
}
after_window_removed() {
  ! installed omp-app-desktop || fail "omp-app-desktop is installed still"
  [[ ! -e /usr/bin/omp-app-desktop && ! -e /usr/lib/omp-app-desktop ]] || fail "files of the package are left"
}
after_folders() {
  local each
  for each in "$state" ~/.omp/agent/app ~/.config/omp-app ~/.local/share/omp-app ~/.config/systemd/user/omp-app.service.d; do [[ ! -e $each ]] || fail "$each is left"; done
  [[ -d ~/.omp/agent ]] || fail "the page says that omp's folder with the chats stays, and it is gone"
}

run() { # what is looked at after it
  local after=$1 wrong=0
  sed -i -e "s|$release|http://127.0.0.1:$port|g" "$work/block"
  echo "== $name:$line"
  sed 's/^/   /' "$work/block"
  # Each block in a shell of its own, as the page promises no more of a terminal than that one block is pasted whole.
  (cd "$work/reader" && first=$line bash -c '
    set -eo pipefail
    trap "echo \"at line \$((first + LINENO - 1)) of the page\" >&2" ERR
    source "$1"' guide "$work/block") </dev/null >"$work/out" 2>&1 || wrong=$?
  ((wrong == 0)) || fail "a command of the page fails (exit $wrong)" "$(grep -o -E '^at line [0-9]+' "$work/out" | tail -1 | grep -o -E '[0-9]+' || echo "$line")"
  [[ -z $after ]] || "after_$after"
}

ran=0 at=0 inside="" after=""
while IFS= read -r text || [[ -n $text ]]; do
  at=$((at + 1))
  if [[ -n $inside ]]; then
    if [[ $text =~ ^[[:space:]]*\`\`\` ]]; then
      if [[ $inside == bash && $after != skip* ]]; then run "$after"; ran=$((ran + 1)); fi
      inside="" after=""
    else
      printf '%s\n' "$text" >>"$work/block"
    fi
  elif [[ $text =~ ^[[:space:]]*\`\`\`([a-z]*) ]]; then
    inside=${BASH_REMATCH[1]:-text} line=$((at + 1))
    : >"$work/block"
  elif [[ $text =~ ^\<!--\ guide-check:\ (.*)\ --\>$ ]]; then
    after=${BASH_REMATCH[1]}
    [[ $after == skip,* ]] || declare -F "after_$after" >/dev/null || { line=$at; : >"$work/out"; fail "guide-check knows nothing called “$after”"; }
  elif [[ -n $text ]]; then
    after=""
  fi
done <"$page"
((ran > 0)) || { echo "FAIL: $name has no commands" >&2; exit 1; }
echo "OK: $ran blocks of $name do what the page says"
