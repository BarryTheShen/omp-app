#!/usr/bin/env bash
# Builds and runs the tests here (`*.cpp`) of what the window does in C++, without a screen and without Rust: tests/cpp/run.sh
# Needs g++, pkg-config and Qt's own headers (`qt6-declarative-dev`).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
qt=$(pkg-config --cflags --libs Qt6Quick)
# shellcheck disable=SC2086 # several flags
g++ -std=c++20 -fPIC -Wall -Wextra -o "$work/misfits" -I "$here/stand-ins" -I "$here/../../cpp" \
  "$here/misfits.cpp" "$here/../../cpp/misfits.cpp" "$here/../../cpp/items.cpp" $qt
QT_QPA_PLATFORM=${QT_QPA_PLATFORM:-offscreen} "$work/misfits"
