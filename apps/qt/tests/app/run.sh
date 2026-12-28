#!/usr/bin/env bash
# Uses the installed desktop app as a person does, on a screen of its own, and checks what it shows:
#   tests/app/run.sh [file.test.ts …] [-t <name>]        without a file, all of them
# Each file runs with a screen, a keyring and a server of its own, OMP_TEST_JOBS (4) at a time.
# Needs omp-desktop installed, Xvfb, openbox, xdotool, ImageMagick, dbus, gnome-keyring and bun, and
#   OMP_TEST_SERVER    an extracted omp-app package (its usr/bin/omp-app is the server)
#   OMP_TEST_PROVIDER  the web tests' fake model, packages/server/test/fake-provider/fake-openai-server.ts
#   OMP_TEST_OFFICE    the web tests' stand-ins for LibreOffice, packages/server/test/fixtures/office (`previews.test.ts`)
#   OMP_TEST_DATA      `made`: made-up data of months of use, for the tests that want it (`own.ts`)
#   OMP_TEST_CHROME    a Chrome for the server's own browser (`sign-in.test.ts`)
#   OMP_TEST_BRAND     what the app is called, packages/contracts/src/brand.ts (`called.ts`)
# OMP_TEST_OUT keeps the pictures of failed checks; OMP_TEST_SCREEN is the screen's size.
set -uo pipefail
cd "$(dirname "$0")"
files=() rest=()
while [ $# -gt 0 ]; do
  case $1 in
    *.test.ts) files+=("./${1#./}") ;;
    *) rest+=("$1") ;;
  esac
  shift
done
[ ${#files[@]} -gt 0 ] || files=(./*.test.ts)
all=$(mktemp -d)
trap 'rm -rf "$all"' EXIT

# A real address for the server, https under a name (`front.ts`): this machine must know the name and trust its certificate,
# so only in a container of its own.
if [ -f /.dockerenv ]; then
  export OMP_TEST_TLS=$all/tls
  mkdir "$OMP_TEST_TLS"
  (
    cd "$OMP_TEST_TLS" || exit
    openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj "/CN=desk tests" -keyout ca.key -out ca.pem
    openssl req -newkey rsa:2048 -nodes -subj "/CN=desk.test" -keyout key.pem -out leaf.csr
    openssl x509 -req -in leaf.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 30 -out cert.pem \
      -extfile <(echo "subjectAltName=DNS:desk.test")
    cp ca.pem /usr/local/share/ca-certificates/desk-tests.crt
    update-ca-certificates
  ) >/dev/null 2>&1
  grep -q desk.test /etc/hosts || echo "127.0.0.2 desk.test" >> /etc/hosts
fi

one() {
  local work=$all/$1 display=:$((80 + $1)) file=$2
  shift 2
  mkdir -p "$work/data"
  # A keyring of its own too: two daemons over one file lose each other's keys.
  export DISPLAY=$display XDG_RUNTIME_DIR=$work XDG_DATA_HOME=$work/data
  Xvfb "$display" -screen 0 "${OMP_TEST_SCREEN:-2560x1440}x24" -nolisten tcp >/dev/null 2>&1 &
  local screen=$!
  for _ in $(seq 1 50); do xdpyinfo >/dev/null 2>&1 && break; sleep 0.1; done
  # Windows without a frame, so a place in the window is a place on the screen; Alt+F4 closes one, as on GNOME.
  cat > "$work/rc.xml" <<'XML'
<openbox_config xmlns="http://openbox.org/3.4/rc"><keyboard><keybind key="A-F4"><action name="Close"/></keybind></keyboard><applications><application class="*"><decor>no</decor><focus>yes</focus></application></applications><mouse><context name="Client"><mousebind button="Left" action="Press"><action name="Focus"/></mousebind></context></mouse></openbox_config>
XML
  openbox --config-file "$work/rc.xml" >/dev/null 2>&1 &
  local manager=$!
  # The keyring is open before the app asks it for its key: one that is not asks the person, and nobody is there.
  dbus-run-session -- bash -c '
    open() { gdbus call --session --dest org.freedesktop.secrets --object-path /org/freedesktop/secrets/aliases/default \
      --method org.freedesktop.DBus.Properties.Get org.freedesktop.Secret.Collection Locked 2>/dev/null | grep -q false; }
    who() { gdbus call --session --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus \
      --method org.freedesktop.DBus.GetConnectionUnixProcessID org.freedesktop.secrets 2>/dev/null; }
    # The same daemon has it a second later: one that had just ended left the next to ask for a password.
    for _ in 1 2 3 4 5; do
      printf "test\n" | gnome-keyring-daemon --replace --unlock --components=secrets >/dev/null 2>&1
      for _ in $(seq 1 20); do
        if open; then was=$(who); sleep 1; open && [ "$(who)" = "$was" ] && break 2; fi
        sleep 0.25
      done
    done
    exec bun test --timeout 60000 "$@"' _ "$file" "$@"
  local code=$?
  kill "$manager" "$screen" 2>/dev/null
  return $code
}

failed=0 n=0 jobs=()
for file in "${files[@]}"; do
  while [ "$(jobs -rp | wc -l)" -ge "${OMP_TEST_JOBS:-4}" ]; do sleep 0.2; done
  n=$((n + 1))
  # What each file says as it goes is in OMP_TEST_OUT, for a run that is cut off.
  log=$all/$n.out
  [ -z "${OMP_TEST_OUT:-}" ] || log=$OMP_TEST_OUT/$(basename "$file" .test.ts).log
  ln -sf "$log" "$all/$n.shown"
  one "$n" "$file" "${rest[@]}" >"$log" 2>&1 &
  jobs+=($!)
done
for at in "${!jobs[@]}"; do
  wait "${jobs[$at]}" || failed=1
  cat "$all/$((at + 1)).shown"
done
exit $failed
