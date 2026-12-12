#!/usr/bin/env bash
set -euo pipefail

project="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
binary="$(realpath "$1")"
output="$(realpath -m "${2:-$project/CS2-Tactical-Setup.exe}")"
nsis="${MAKENSIS:-makensis}"

command -v "$nsis" >/dev/null
test -s "$binary"
mkdir -p "$(dirname -- "$output")"
payload="$(mktemp -d)"
trap 'rm -rf -- "$payload"' EXIT
cp -- "$binary" "$payload/cs2viewer.exe"
cp -- "$project/LICENSE" "$payload/"
printf 'CS2 Tactical\n' > "$payload/installed.flag"
mkdir -p "$payload/tools" "$payload/extension"
find "$project/tools" -maxdepth 1 -type f \( -name '*.sh' -o -name '*.mjs' -o -name 'package*.json' -o -name '.npmrc' \) -exec cp -t "$payload/tools" -- {} +
cp -R -- "$project/tools/lib" "$payload/tools/"
cp -R -- "$project/extension/." "$payload/extension/"
"$nsis" -V3 "-Dpayload_dir=$payload" "-Doutput_file=$output" "$project/installer/windows.nsi"
