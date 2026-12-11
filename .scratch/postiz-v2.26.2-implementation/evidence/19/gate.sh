#!/usr/bin/env bash
set -u
out=$(cd "$(dirname "$0")" && pwd)
name=$1; shift
if [[ -e "$out/$name.log" ]]; then echo "Log already exists: $name"; exit 2; fi
printf '%s %q ' "$(date -u +%FT%TZ)" "$1" > "$out/$name.command"
printf '%q ' "${@:2}" >> "$out/$name.command"
printf '\n' >> "$out/$name.command"
"$@" > "$out/$name.log" 2>&1
rc=$?
printf 'exit=%d\nfinished=%s\n' "$rc" "$(date -u +%FT%TZ)" >> "$out/$name.command"
echo "$name $rc"
exit "$rc"
