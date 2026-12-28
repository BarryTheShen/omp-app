#!/usr/bin/env bash
# Writes a release's notes: how to install each of its two packages, then what changed since the last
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
  echo "Two packages of the same version. Take the one you want. Each brings the omp release the app runs, so omp needs no separate install. If omp has no model set up yet, open a chat, then sign in to a provider (or set an API key) under Settings → Providers → Sign-in and choose a model in the message box."
  echo
  echo "**The window** (\"Lantern Bay\" in the applications menu): \`omp-app-desktop_${version}_amd64.deb\`"
  echo
  echo '```'
  echo "sudo apt install ./omp-app-desktop_${version}_amd64.deb"
  echo '```'
  echo
  echo 'Then open "Lantern Bay" from the applications menu. Remove it with `sudo apt remove omp-app-desktop`.'
  echo
  echo "**The terminal command** (\`omp-app\`, which opens the app in your browser): \`omp-app_${version}_amd64.deb\`"
  echo
  echo '```'
  echo "sudo apt install ./omp-app_${version}_amd64.deb"
  echo '```'
  echo
  echo 'Then run `omp-app`. Remove it with `sudo apt remove omp-app`.'
  echo
  echo 'SHA256SUMS lists the checksum of both packages. More in the [installation guide](https://github.com/BarryTheShen/lantern-bay/blob/main/docs/install.md).'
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
