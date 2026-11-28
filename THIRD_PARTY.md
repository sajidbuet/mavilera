# Third-party components

Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.

## Shipped code

The shipped site contained no third-party code (spec §5.4) until pico2 P1-F3, which vendors one library with the author's
approval (research D20, ADR-0010 option A: "vendor picoflash `pkg/` (MIT, pinned, licence kept, THIRD_PARTY.md)"; P1-F3 Q11 A):

| Component | Version | Licence | Where | Purpose | Approved |
|---|---|---|---|---|---|
| [picoflash](https://github.com/piersfinlayson/picoflash) `pkg/` (5 of its files), Copyright (c) 2025-2026 Piers Finlayson | 0.1.5, commit `9f647ee9c46a21f4d1efc2d272f19be6cd309d1d` (upstream HEAD re-checked 2026-11-15), unchanged | MIT (`src/arch/pico2/vendor/picoflash/LICENSE`) | `src/arch/pico2/vendor/picoflash/` (loaded only by Pico Full's Load to Pico, `src/arch/pico2/hw/transport.js`) | The PICOBOOT command layer over WebUSB (command packets, stalls, timeouts), behind MAVILERA's own validator, command allow-list and per-sector verify | Author, 2026-11-07 (research D20) |

The files are byte-identical to the pinned commit (SHA-256 in `src/arch/pico2/vendor/picoflash/VENDOR.json`, checked by
`test/layout.test.mjs`).

## Development dependencies

The components below are development dependencies only: they are installed by `npm install`
into `node_modules/`, used by the tests and tools, and never copied into the
site or the offline build. Each needs the author's approval before it is added.

| Component | Version | Licence | Used by | Purpose | Approved |
|---|---|---|---|---|---|
| [axe-core](https://github.com/dequelabs/axe-core) | 4.14.0 (exact) | MPL-2.0 | `tools/browser-smoke.mjs` | Accessibility scan of the interface in a headless browser (WS-V-031, WS-U-034) | Author, 2026-10-27 (spec W-D18) |

Browsers used by the smoke tests (`tools/browser.mjs`) are the ones installed
on the developer's machine; they are driven over their own remote protocol and
are not dependencies of the repository.

## Data

| Component | Version | Licence | Used in | How | Approved |
|---|---|---|---|---|---|
| RP2350 CMSIS-SVD register description (`src/rp2350/hardware_regs/RP2350.svd` of [pico-sdk](https://github.com/raspberrypi/pico-sdk)), Copyright (c) 2024 Raspberry Pi Ltd. | pico-sdk 2.3.1 (`079c6f3`) | BSD-3-Clause | `src/arch/pico2/soc/regs.generated.js` | Block base addresses, and register offsets, reset values and field-access masks of the blocks the pico2 module models, written by `tools/gen-pico2-regs.mjs` | Author, 2026-11-06 (research decision D13, Q1) |

The BSD-3-Clause licence of the SVD data: Redistribution and use in source and binary forms, with or without modification, are
permitted provided that the following conditions are met: (1) Redistributions of source code must retain the above copyright
notice, this list of conditions and the following disclaimer. (2) Redistributions in binary form must reproduce the above copyright
notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the
distribution. (3) Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote
products derived from this software without specific prior written permission. THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS
AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE
LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF
THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

## Pico Full download (pico2 P1-F2)

The Pico 2 module's Pico SDK C (research ADR-0012, decisions D28 and D33) uses a compiler and SDK files that are **not part of
the site's files**: an optional download, fetched only when a student builds with Pico SDK C and agrees to the notice, and
kept in that browser. They are made by `tools/pico-full/` from the pinned sources below and published, with these licence
texts (`pico-full/<version>/licences/`), next to the site. Nothing of them is in this repository. The licence summary is in
the research repository (`research/licensing/pico-full-compiler-licences.md`); **publishing them waits for the licence
review recorded there** (picolibc's "Other-N" notices; D9).

| Component | Version | Licence | In | How | Approved |
|---|---|---|---|---|---|
| [LLVM](https://github.com/llvm/llvm-project) clang and lld, with an own WASI patch (`tools/pico-full/llvm-23.1.5-wasi.patch`, ported from YoWASP's) | 23.1.5 (`392dfff`) | Apache-2.0 WITH LLVM-exception (with BSD-2/BSD-3/ISC/CC0 parts in LLVM Support) | the compiler (`llvm-*.wasm`) | built to WebAssembly (RISC-V target only), run in a Worker | Author, 2026-11-07/08 (D27, D28) |
| [wasi-sdk](https://github.com/WebAssembly/wasi-sdk): wasi-libc, libc++, libc++abi, compiler-rt (wasm32) | 34 | Apache-2.0 WITH LLVM-exception / Apache-2.0 / MIT; musl MIT, cloudlibc BSD-2, musl-fts BSD-3, dlmalloc CC0 | the compiler | linked into it statically | Author, 2026-11-07 (D27) |
| [picolibc](https://github.com/picolibc/picolibc) | 1.8.12 (`2ae376c`) | BSD-3-Clause and other permissive notices (`COPYING.picolibc`) | the SDK pack | the C library of built programs | Author, 2026-11-07 (D27) |
| compiler-rt builtins (RV32) and clang's C headers | 23.1.5 | Apache-2.0 WITH LLVM-exception | the SDK pack | runtime and headers of built programs | Author, 2026-11-07 (D27) |
| [Raspberry Pi Pico SDK](https://github.com/raspberrypi/pico-sdk), with pico_printf (Marco Paland, MIT) | 2.3.1 (`079c6f3`) | BSD-3-Clause; pico_printf MIT | the SDK pack | headers, prebuilt objects, linker scripts | Author, 2026-11-09 (D33) |

## Yosys download (HDL Design Studio DS-5)

The Design Studio's RTL (compiling a component's RTL, importing RTL; decision E1 of 2026-11-22) uses an own WebAssembly build of
Yosys that is **not part of the site's files**: an optional download (about 5.2 MB), fetched only when a student compiles RTL and
agrees to the notice, checked against its manifest and kept in that browser. It is built by `tools/yosys-wasm/` (`fetch.sh`, `build.sh`,
pinned in `pins.json`; reproducible: two builds from fresh folders gave the same bytes) and published by `tools/release.mjs --yosys-wasm`
with these licence texts (`yosys-wasm/<version>/licences/`, listed in `tools/yosys-wasm/licences.json`). Nothing of it is in this
repository. The licences were read from the source trees on 2026-11-23 (roadmap §9.7).

| Component | Version | Licence | In | How | Approved |
|---|---|---|---|---|---|
| [Yosys](https://github.com/YosysHQ/yosys), with its own `libs/` ezsat and subcircuit | 0.71 (`b4c586f`) | ISC | the core (`yosys-*.wasm.gz`) | built to WebAssembly (no ABC, slang, Tcl, readline, Python, plugins, zlib, threads), run in a Worker | Author, 2026-11-25 (the build: E1, 2026-11-22) |
| cxxopts, fmt, toml++ (Yosys submodules) | at Yosys `b4c586f` | MIT | the core | linked in statically | Author, 2026-11-25 (the build: E1, 2026-11-22) |
| symfpu (Yosys submodule) | at Yosys `b4c586f` | GPL-3.0 or BSD-3-Clause, **used under BSD-3-Clause** | the core | linked in statically | Author, 2026-11-25 (BSD-3-Clause chosen 2026-11-23) |
| fst (with LZ4 and FastLZ), json11, MiniSat (Yosys `libs/`) | at Yosys `b4c586f` | MIT; LZ4 BSD-2-Clause | the core | linked in statically | Author, 2026-11-25 (the build: E1, 2026-11-22) |
| Big Integer Library, SHA-1 in C++ (Yosys `libs/`) | at Yosys `b4c586f` | public domain | the core | linked in statically | Author, 2026-11-25 (the build: E1, 2026-11-22) |
| [wasi-sdk](https://github.com/WebAssembly/wasi-sdk): wasi-libc, libc++, libc++abi, libunwind, compiler-rt builtins (wasm32) | 34 (wasi-libc `2e6fb9d`, llvm-project `895aa2c`) | Apache-2.0 WITH LLVM-exception / Apache-2.0 / MIT; musl MIT, cloudlibc BSD-2-Clause, musl-fts BSD-3-Clause, dlmalloc CC0 | the core | linked in statically | Author, 2026-11-25 (the build: E1, 2026-11-22) |

The Verilog parser and lexer in the core are generated by Bison (its skeleton's special exception) and Flex (its generated scanners carry
no restriction); neither tool is in the core.

## Hazard3 pack (HDL Design Studio DS-7)

Approved by the author on 2026-11-26. The Hazard3 module (decisions F3 and F11 of 2026-11-26) runs the Hazard3 processor core
as imported RTL. Its files are **not part of the site's files**: they are hosted beside the module (`hazard3-rtl/<version>/`), loaded
when the module needs them, checked against their manifest (SHA-256), kept in that browser, and counted apart from the size limit. They
are staged by `tools/hazard3/stage.mjs` from the files pinned in `tools/hazard3/pins.json` (fetched by `tools/hazard3/fetch.mjs`) and
published by `tools/release.mjs --hazard3` with the licence text and a notice (`hazard3-rtl/<version>/licences/`). Nothing of Hazard3 is
in this repository.

| Component | Version | Licence | In | How | Approved |
|---|---|---|---|---|---|
| [Hazard3](https://github.com/Wren6991/Hazard3), Copyright Luke Wren: the core's 21 Verilog files and 8 headers (`hdl/`) | v1.1.1 (`8af9929`) | Apache-2.0 (its `LICENSE`; no `NOTICE` file) | the sources bundle (`sources-*.json.gz`), unchanged | shown and compiled in the browser; the module runs it in MAVILERA's own system (`src/arch/hazard3/rtl/h3_soc.v`) | Author, 2026-11-26 (F3; this row approved the same day) |
| Netlist derived from Hazard3 v1.1.1 and `h3_soc.v` | per pack (`h3_soc-*.json.gz`) | Apache-2.0 (Hazard3's and this repository's) | the netlist | elaborated by the own Yosys build (above) with the importer's script; run by the module's evaluator; its notice says how it was derived | Author, 2026-11-26 (F11; this row approved the same day) |

## Artwork

| Component | Version | Licence | Used in | How | Approved |
|---|---|---|---|---|---|
| [Oswald](https://ctan.org/pkg/oswald) (Copyright 2016 The Oswald Project Authors) | 4.100, `oswald` package of 2021-10-17 in MiKTeX | SIL Open Font License 1.1 | `content/branding/*.svg` (from `content/branding/source/risc-vista-logo.tex`) | Outlines of its glyphs in the logo, made by `tools/make-logo.mjs`; no font file is shipped or loaded | Author, 2026-10-27 (logo design A) |
| [Montserrat](https://github.com/JulietaUla/Montserrat) (Copyright 2024 The Montserrat.Git Project Authors) | 9.000, Medium | SIL Open Font License 1.1 | `logo/mavilera-full.svg` | Outlines of its glyphs in the subtitle; no font file is shipped or loaded | Author, 2026-10-28 (OFL font for the logo labels) |
| [Inter](https://github.com/rsms/inter) (Copyright 2020 The Inter Project Authors) | 4.001, instance wght 700, opsz 14 | SIL Open Font License 1.1 | `logo/mavilera-full.svg` | Outlines of its glyphs in the instruction and pipeline labels; no font file is shipped or loaded | Author, 2026-10-28 (OFL font for the logo labels) |