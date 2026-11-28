#!/bin/bash
# fetch.sh -- sources of the own WebAssembly build of Yosys at the pins of pins.json (DS-5 step 0, decision E1).
# Runs in WSL (or Linux). Work folder: $YOSYS_WASM_WORK (default ~/mavilera-build/yosys-wasm), never under OneDrive.
# Needs git, curl, tar, sha256sum and node or python3 to read pins.json.
# Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
# Rights class: code.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
work="${YOSYS_WASM_WORK:-$HOME/mavilera-build/yosys-wasm}"
mkdir -p "$work/dl" "$work/src"
pin() { python3 -I -c "import json,sys; d=json.load(open(sys.argv[1])); print(eval('d'+sys.argv[2]))" "$here/pins.json" "$1"; }

# wasi-sdk, checked by SHA-256
sdk_url="$(pin "['wasiSdk']['url']")"; sdk_sha="$(pin "['wasiSdk']['sha256']")"; sdk_dir="$(pin "['wasiSdk']['folder']")"
tarball="$work/dl/$(basename "$sdk_url")"
if [ ! -f "$tarball" ]; then
  curl -fL --retry 3 -o "$tarball.part" "$sdk_url"
  mv "$tarball.part" "$tarball"
fi
echo "$sdk_sha  $tarball" | sha256sum -c -
[ -d "$work/$sdk_dir" ] || tar -xzf "$tarball" -C "$work"

# Yosys at the pinned commit (no submodules: abc is not built)
y_url="$(pin "['yosys']['url']")"; y_tag="$(pin "['yosys']['tag']")"; y_commit="$(pin "['yosys']['commit']")"
if [ ! -d "$work/src/yosys/.git" ]; then
  git clone --depth 1 --branch "$y_tag" "$y_url" "$work/src/yosys"
fi
got="$(git -C "$work/src/yosys" rev-parse HEAD)"
[ "$got" = "$y_commit" ] || { echo "yosys: commit $got, expected $y_commit" >&2; exit 1; }
for sm in $(pin "['yosys']['submodules']" | tr -d "[],'"); do
  git -C "$work/src/yosys" submodule update --init --depth 1 -- "$sm"
done
echo "fetched: wasi-sdk $sdk_dir, yosys $y_tag ($got) in $work"
