#!/usr/bin/env bash
# Builds the Qt desktop client and its .deb inside a clean Ubuntu 26.04 container (the distribution it targets):
#   docker run --rm -v <apps/qt>:/src -v <cargo cache>:/cargo -v <out>:/out ubuntu:26.04 bash /src/packaging/build-deb.sh <version>
# The package links against the system's Qt 6 (6.10 on 26.04): dpkg-shlibdeps names the libraries the binary links;
# the QML modules, the Wayland platform plugin and the fcitx5 input-method plugin are loaded at run time, so they are named
# here.
set -euo pipefail
version=${1:-0.0.1}
export DEBIAN_FRONTEND=noninteractive CARGO_HOME=/cargo CARGO_TARGET_DIR=/cargo/target
apt-get update -qq
apt-get install -y -qq --no-install-recommends \
  ca-certificates build-essential pkg-config cargo rustc dpkg-dev \
  qt6-base-dev qt6-declarative-dev qt6-base-private-dev qt6-declarative-private-dev \
  qml6-module-qtquick qml6-module-qtquick-controls qml6-module-qtquick-layouts \
  qml6-module-qtquick-templates qml6-module-qtquick-window qml6-module-qtqml-workerscript qml6-module-qt-labs-platform \
  qml6-module-qtquick-dialogs qml6-module-org-kde-syntaxhighlighting qml6-module-qtquick-pdf qml6-module-qtmultimedia qml6-module-qtquick-shapes \
  qt6-multimedia-dev qt6-webengine-dev qml6-module-qtwebengine \
  >/dev/null
export QMAKE=/usr/lib/qt6/bin/qmake
cd /src
# The app's own build-script output is made again each build: cxx-qt-build compiles each QML file ahead of time only
# when that file changed, so a file calling a type that changed kept calling its methods by their old numbers (a crash
# at start). The app and the core are compiled again too: rsync keeps each file's time, and a file written while an
# earlier build ran is older than that build's record, so Cargo took the core as current without it. The dependencies'
# builds stay cached.
rm -rf "$CARGO_TARGET_DIR"/release/build/omp-desktop-* "$CARGO_TARGET_DIR"/release/.fingerprint/omp-core-* \
  "$CARGO_TARGET_DIR"/release/.fingerprint/omp-desktop-*
# The package's version is the app's own (it compares it with a newer release's to update itself).
OMP_DESKTOP_VERSION=$version cargo build --release

root=$(mktemp -d)
# The functions' names go beside the package, not in it: a halt the app logs by address (`stall`, `freeze`) is named with
# them (`addr2line -Cfe`, or `nm`).
mkdir -p /out
cp "$CARGO_TARGET_DIR/release/omp-desktop" "/out/omp-desktop_${version}.names"
install -Dm755 "$CARGO_TARGET_DIR/release/omp-desktop" "$root/usr/bin/omp-desktop"
strip --strip-all "$root/usr/bin/omp-desktop"
install -Dm644 packaging/omp-desktop.desktop "$root/usr/share/applications/omp-desktop.desktop"
# The app's icon, as the launcher entry names it (`Icon=omp-desktop`): without it the app grid and the dock show a gear.
install -Dm644 packaging/icons/omp-desktop.svg "$root/usr/share/icons/hicolor/scalable/apps/omp-desktop.svg"
for size in 128 256 512; do
  install -Dm644 "packaging/icons/omp-desktop-$size.png" \
    "$root/usr/share/icons/hicolor/${size}x${size}/apps/omp-desktop.png"
done
# The bundled faces (`qml/fonts`, in the binary) are under the SIL Open Font License: their notices go with the package.
install -Dm644 qml/fonts/LICENSES.txt "$root/usr/share/doc/omp-desktop/fonts-LICENSES.txt"
mkdir -p "$root/DEBIAN" debian
printf 'Source: omp-desktop\nPackage: omp-desktop\n' > debian/control
libs=$(dpkg-shlibdeps -O -e "$root/usr/bin/omp-desktop" 2>/dev/null | sed 's/^shlibs:Depends=//')
rm -rf debian
cat > "$root/DEBIAN/control" <<EOF
Package: omp-desktop
Version: $version
Architecture: amd64
Maintainer: omp-app
Depends: $libs, ca-certificates, qml6-module-qtquick, qml6-module-qtquick-controls, qml6-module-qtquick-layouts, qml6-module-qtquick-templates, qml6-module-qtquick-window, qml6-module-qtqml-workerscript, qml6-module-qt-labs-platform, qml6-module-qtquick-dialogs, qml6-module-org-kde-syntaxhighlighting, qml6-module-qtquick-pdf, qml6-module-qtmultimedia, qml6-module-qtquick-shapes, qml6-module-qtwebengine, qt6-image-formats-plugins, kimageformat6-plugins, qt6-svg-plugins, qt6-wayland
Recommends: fcitx5-frontend-qt6, gnome-keyring | kwalletmanager, omp-app
Description: Lantern Bay on Qt Quick
 Lantern Bay's desktop client drawn by Qt Quick; Qt's web view runs only a reply's interactive widgets and shows HTML files.
EOF
dpkg-deb --root-owner-group --build "$root" "/out/omp-desktop_${version}_amd64.deb" >/dev/null
ls -la "/out/omp-desktop_${version}_amd64.deb"
grep '^Depends' "$root/DEBIAN/control"
