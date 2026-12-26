#!/usr/bin/env bash
# Fetches a Bun the builds use, and unpacks it to <folder>/<asset>/bun (bun.exe on Windows). Its runtime is part of the
# server's program, so its checksum stands here, taken as the version was chosen, and not beside the download, where
# whoever changes the one can change the other.
#
#   bash packaging/get-bun.sh <version> <asset, such as bun-linux-x64> <folder>
#
# It needs `gh` (with GH_TOKEN in a workflow). For a new version, add its lines from the release's SHASUMS256.txt.
set -euo pipefail

version=$1 asset=$2 folder=$3
case "$version $asset" in
  "1.3.14 bun-linux-x64") sum=951ee2aee855f08595aeec6225226a298d3fea83a3dcd6465c09cbccdf7e848f ;;
  "1.3.14 bun-darwin-aarch64") sum=d8b96221828ad6f97ac7ac0ab7e95872341af763001e8803e8267652c2652620 ;;
  "1.3.14 bun-windows-x64") sum=0a0620930b6675d7ba440e81f4e0e00d3cfbe096c4b140d3fff02205e9e18922 ;;
  "1.5.0 bun-linux-x64") sum=a88270d43012c3dd0bf41f1977af753851c383b179c889ae1dba822c43533b8e ;;
  "1.5.0 bun-darwin-aarch64") sum=f194c2c97c18cf3b1e55b5be86bcc6f31d8fb614e196da266986df44027e6e67 ;;
  "1.5.0 bun-windows-x64") sum=a0d14cdac6a3b97cb232fa0786fd371f2634241067e3e6b7f0ed73dcb3054511 ;;
  *)
    echo "packaging/get-bun.sh holds no checksum of $asset of Bun $version." >&2
    exit 1
    ;;
esac

mkdir -p "$folder"
cd "$folder"
gh release download "bun-v$version" --repo oven-sh/bun --pattern "$asset.zip" --clobber
if command -v sha256sum >/dev/null; then check=(sha256sum -c -); else check=(shasum -a 256 -c -); fi
echo "$sum  $asset.zip" | "${check[@]}"
# windows-latest dropped unzip (2026-12-11).
unzip -qo "$asset.zip" 2>/dev/null || 7z x -y -bd "$asset.zip" >/dev/null
