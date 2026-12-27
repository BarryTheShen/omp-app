#!/usr/bin/env bash
# Installs the packages `bun.lock` names. A runner now and then fails to download one of them, and with it the whole job:
# it is asked for again, and what came is kept. What is given goes on to `bun install`.
for try in 1 2 3; do
  bun install --frozen-lockfile "$@" && exit
  [ "$try" = 3 ] || sleep $((try * 10))
done
exit 1
