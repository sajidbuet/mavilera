#!/bin/bash
# fetch-licences.sh -- the licence texts of the wasi-sdk runtime linked into yosys.wasm (wasi-libc; libc++, libc++abi, libunwind,
# compiler-rt), which the wasi-sdk tarball does not carry: read at the submodule commits of wasi-sdk 34 (pins.json
# wasiSdk.sources) into $YOSYS_WASM_WORK/licences/ (DS-5 step 2; tools/yosys-wasm/licences.json lists what is published).
# Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
# Rights class: code.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
work="${YOSYS_WASM_WORK:-$HOME/mavilera-build/yosys-wasm}"
pin() { python3 -I -c "import json,sys; d=json.load(open(sys.argv[1])); print(eval('d'+sys.argv[2]))" "$here/pins.json" "$1"; }
libc="$(pin "['wasiSdk']['sources']['wasi-libc']")"
llvm="$(pin "['wasiSdk']['sources']['llvm-project']")"
mkdir -p "$work/licences"
cd "$work/licences"
for f in LICENSE LICENSE-APACHE LICENSE-APACHE-LLVM LICENSE-MIT; do
  curl -sSfL -o "wasi-libc-$f" "https://raw.githubusercontent.com/WebAssembly/wasi-libc/$libc/$f"
done
for d in libcxx libcxxabi libunwind compiler-rt; do
  curl -sSfL -o "llvm-$d.txt" "https://raw.githubusercontent.com/llvm/llvm-project/$llvm/$d/LICENSE.TXT"
done
sha256sum ./*
