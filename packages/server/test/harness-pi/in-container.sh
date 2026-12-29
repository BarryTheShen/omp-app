#!/bin/sh
# Runs what is given (`bun test test/harness-pi/…`) where pi and its plugins may run: a container with no network, no home
# folder, no login and no key, that can write nowhere but in its own memory. Its first process takes in what a job leaves
# behind (`--init`), as a computer's does. BUN: the Bun to run it with. COMPILED: the folder of the compiled chat
# (`compile.ts`), to try that one.
set -eu
here=$(cd "$(dirname "$0")/../../../.." && pwd)
if [ -n "${COMPILED:-}" ]; then
  MORE="--volume $COMPILED:/pi-chat:ro --env TRY_PI_COMPILED=/pi-chat/pi-chat ${MORE:-}"
fi
exec docker run --rm --init --network none --cpus 3 --memory 6g --user "$(id -u):$(id -g)" \
  --tmpfs /tmp:exec,mode=1777,size=3g --tmpfs /home/chat:exec,mode=1777 \
  --env HOME=/home/chat --env PI_TRY=container \
  --volume "$here:/w:ro" --volume "${BUN:-$(command -v bun)}:/usr/local/bin/bun:ro" ${MORE:-} \
  --workdir /w/packages/server ubuntu:26.04 "$@"
