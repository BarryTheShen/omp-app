#!/usr/bin/env bash
# Writes a release's notes: how to install its two Linux packages, with the guide first, then what changed since the last
# release (or what is in it, for the first release). The release workflow calls it.
#
#   packaging/release-notes.sh <version> <last release tag, or empty> <notes file>
set -euo pipefail

version=${1:?usage: packaging/release-notes.sh <version> <last tag, or empty> <notes file>}
last=${2-}
notes=${3:?usage: packaging/release-notes.sh <version> <last tag, or empty> <notes file>}

{
  echo "## Install"
  echo
  echo "**The [installation guide](https://github.com/BarryTheShen/omp-app/blob/main/docs/install.md#the-shortest-way) goes step by step from nothing to a first answer.** In short, on Ubuntu 24.04 or newer, or Debian 13 (Intel or AMD, 64-bit), in the folder with the file you downloaded below:"
  echo
  echo "- **The app in your browser,** on this computer or on a server, started at login, also for your phone. Take this one when you are not sure:"
  echo
  echo '  ```'
  echo "  sudo apt install ./omp-app_${version}_amd64.deb"
  echo "  systemctl --user start omp-app"
  echo '  ```'
  echo
  echo '  Then type `omp-app`: your browser opens with it.'
  echo
  echo "- **The app in a window of its own:**"
  echo
  echo '  ```'
  echo "  sudo apt install ./omp-app-desktop_${version}_amd64.deb"
  echo '  ```'
  echo
  echo '  Then open "omp app" from the applications menu.'
  echo
  echo "Everything the app runs is inside each package. The first time, sign in to a model under Settings → Providers. The Mac (\`.dmg\`), Windows (\`.exe\`) and iPhone (\`.ipa\`) files appear here about half an hour after the release."
  echo
  echo "[Which file is for whom](https://github.com/BarryTheShen/omp-app/blob/main/docs/install.md#which-file-is-for-whom) · [Update](https://github.com/BarryTheShen/omp-app/blob/main/docs/install.md#how-do-i-update-the-app-and-its-server) · [Remove](https://github.com/BarryTheShen/omp-app/blob/main/docs/install.md#how-do-i-uninstall-it)"
  echo
  if [[ -n $last ]]; then
    echo "## What changed since $last"
    echo
    # git stops at 80 itself: piped into `head`, it died of SIGPIPE once more than 80 commits came since the last
    # release, and with pipefail the release failed (0.3.1991, 2026-12-03).
    git log --pretty='- %s' -n 80 "$last^{commit}..HEAD" -- apps packages packaging
  else
    echo "## What is in it"
    echo
    git log --pretty='- %s' -40 -- apps packages packaging
  fi
} >"$notes"
