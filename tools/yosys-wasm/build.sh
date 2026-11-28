#!/bin/bash
# build.sh -- the own WebAssembly build of Yosys (DS-5 step 0, decision E1): `yosys.wasm`, one wasm32-wasip1 module,
# for elaboration only (no ABC, slang, Tcl, readline, editline, libffi, zlib, Python; no threads). Run fetch.sh first.
# Runs in WSL (or Linux) with Nix; the build tools come from the pinned nixpkgs of pins.json.
# Output: $YOSYS_WASM_WORK/build/yosys.wasm (not committed).
# Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
# Rights class: code.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
work="${YOSYS_WASM_WORK:-$HOME/mavilera-build/yosys-wasm}"
pin() { python3 -I -c "import json,sys; d=json.load(open(sys.argv[1])); print(eval('d'+sys.argv[2]))" "$here/pins.json" "$1"; }
sdk="$work/$(pin "['wasiSdk']['folder']")"
flake="$(pin "['nixpkgs']['flake']")"
pkgs=""; for p in $(pin "['nixpkgs']['packages']" | tr -d "[],'"); do pkgs="$pkgs $flake#$p"; done
build="$work/build"
# Without NDEBUG: Yosys 0.71's own -Werror=unused-parameter (added after these flags) fails on code that NDEBUG removes
# (kernel/rtlil.cc check_module), and the assertions are kept.
# --max-memory (DS-5 step 2): the module's memory cannot grow beyond 1 GiB; a run that needs more fails inside Yosys (an
# allocation error, a non-zero exit) instead of taking the browser's memory. The page's own, lower limit is checked after a run.
export SOURCE_DATE_EPOCH="${SOURCE_DATE_EPOCH:-1795305600}" # 2026-11-22T00:00:00Z, for reproducible outputs

# shellcheck disable=SC2086
nix shell $pkgs --command bash -euo pipefail -c '
  cmake -S "$0/src/yosys" -B "$1" -G Ninja \
    -DCMAKE_TOOLCHAIN_FILE="$2/share/cmake/wasi-sdk-p1.cmake" -DWASI_SDK_PREFIX="$2" \
    -DCMAKE_BUILD_TYPE=MinSizeRel -DBUILD_SHARED_LIBS=OFF \
    -DYOSYS_WITHOUT_ABC=ON -DYOSYS_WITHOUT_SLANG=ON -DYOSYS_WITHOUT_TCL=ON -DYOSYS_WITHOUT_READLINE=ON \
    -DYOSYS_WITHOUT_EDITLINE=ON -DYOSYS_WITHOUT_LIBFFI=ON -DYOSYS_WITHOUT_ZLIB=ON -DYOSYS_DISABLE_THREADS=ON \
    -DYOSYS_ENABLE_UNIT_TESTS=OFF -DYOSYS_INSTALL_DRIVER=ON \
    -DCMAKE_C_FLAGS="-ffile-prefix-map=$0=/build" \
    -DCMAKE_CXX_FLAGS="-ffile-prefix-map=$0=/build -Wno-unused-template" \
    -DCMAKE_C_FLAGS_MINSIZEREL="-Os" -DCMAKE_CXX_FLAGS_MINSIZEREL="-Os" \
    -DCMAKE_EXE_LINKER_FLAGS="-Wl,--max-memory=1073741824"
  ninja -C "$1"
' "$work" "$build" "$sdk"
ls -l "$build"/yosys* 2>/dev/null || find "$build" -maxdepth 2 -name "yosys*" -type f -exec ls -l {} +
