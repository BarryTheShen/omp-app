#!/usr/bin/env bash
# Runs the QML tests here (`tst_*.qml`) with Qt's qmltestrunner, without a screen: tests/qml/run.sh [runner]
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
runner=${1:-$(command -v qmltestrunner || echo /usr/lib/qt6/bin/qmltestrunner)}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# The parts under test, beside stand-ins for the app's singletons (its Theme takes its colours from the app itself).
cp "$here"/tst_*.qml "$here"/../../qml/{SteadyList,SteadyRow,SmoothScroll,AppScrollBar,Motion,KeyedRows}.qml "$here"/../../qml/{scroll,keyed}.mjs "$work/"
echo 'pragma Singleton
import QtQuick
QtObject { property color t3: "#888"; property color l3: "#444"; property color l4: "#555" }' > "$work/Theme.qml"
printf 'singleton Theme 1.0 Theme.qml\nsingleton Motion 1.0 Motion.qml\nSteadyList 1.0 SteadyList.qml\nSteadyRow 1.0 SteadyRow.qml\nSmoothScroll 1.0 SmoothScroll.qml\nAppScrollBar 1.0 AppScrollBar.qml\nKeyedRows 1.0 KeyedRows.qml\n' > "$work/qmldir"
QT_QPA_PLATFORM=${QT_QPA_PLATFORM:-offscreen} "$runner" -input "$work"
