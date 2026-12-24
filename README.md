# MAVILERA

![MAVILERA](content/branding/mavilera/mavilera-full.svg)

**Interactive Microprocessor Architecture Laboratory** — *Visualize. Execute. Understand.*

MAVILERA (**M**icroprocessor **A**rchitecture **V**isualization, **I**nteractive
**L**earning, **E**xecution, and **R**untime **A**nalysis) is an open-source,
architecture-neutral educational platform for interactive exploration of
computer and microprocessor architecture. Every simulator runs entirely in the
browser; no program or data is uploaded.

MAVILERA is not a registered trademark; its name status was resolved on 2026-11-15
(see [`TRADEMARKS.md`](TRADEMARKS.md)).

| Module | Status | Address |
|---|---|---|
| **RISC-V Laboratory** | available | `https://sajidlab.org/mavilera/riscv/` |
| **SAP-1 Laboratory** | available | `https://sajidlab.org/mavilera/sap-1/` |
| **SAP-2 Laboratory** | available | `https://sajidlab.org/mavilera/sap-2/` |
| **Armv7 Laboratory** | available (from 1.1.0) | `https://sajidlab.org/mavilera/armv7/` |
| **NPU** (a tool of the RISC-V Laboratory) | available (from 1.2.0) | `https://sajidlab.org/mavilera/riscv/?tool=npu` |
| **GPU Laboratory** | available (from 1.3.0; a preview in 1.2.0) | `https://sajidlab.org/mavilera/gpu/` |
| **8086 Laboratory** | available (from 1.4.0) | `https://sajidlab.org/mavilera/i8086/` |
| **Pico 2 Laboratory** (the RP2350's two Hazard3 RISC-V cores; Pico Lite; Board view and user circuits from 1.6.0; Pico Full and loading onto a real Pico 2 from 1.7.0) | available (from 1.5.0) | `https://sajidlab.org/mavilera/pico2/` |
| **Hazard3 Laboratory** (Hazard3 v1.1.1 imported as RTL) | available (from 1.7.0) | `https://sajidlab.org/mavilera/hazard3/` |
| MOS 6502, MIPS | planned, not built | — |

The landing page is `https://sajidlab.org/mavilera/`. Each simulator is
independent: its own execution engine, tests, build and address. See
[`docs/ADDING-SIMULATORS.md`](docs/ADDING-SIMULATORS.md) and
[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

MAVILERA is independent of RISC-V International, Arm, Intel and any other owner
of an architecture name, and is not endorsed by them. It needs no textbook,
course or account; the RISC-V processors and their drawings follow the author's
book *Microprocessor Architecture and Embedded Systems*.

## What the laboratories run, and how they are checked

- **Pico 2 Laboratory.** A model of the Raspberry Pi Pico 2's RP2350 with its two
  **Hazard3** RISC-V cores (the RP2350's Arm Cortex-M33 cores are not modelled):
  every instruction timed by Hazard3's documented cycle counts, a view of its
  three-stage pipeline, and the chip's GPIO, UART, timers, PWM, DMA, ADC, SPI, I2C
  and PIO. Both editions use the same model. **Pico Lite** (released) runs programs
  written in Hazard3 assembly language or in MAVILERA C, a teaching subset of C.
  **Pico Full** (from 1.7.0) has projects of several files, compiles Pico SDK C in
  the browser, imports UF2/ELF images built with the Pico SDK, and loads programs
  onto a real Pico 2 over USB (the Hardware tab, Chrome or Edge: probe, load and
  verify, restarting a running board by itself, debugging without a probe, a UART
  monitor). Loading imported and Pico SDK programs was tried on a Pico 2 W in Chrome
  and Edge on Windows 11 (2026-11-22 to 2026-11-25); programs written in assembly or
  MAVILERA C were tried on the same board on 2026-11-28, as a RAM image and as a flash
  image (also after a power cycle), at 1, 4 and 12 MHz.
  MicroPython and the Pico 2 W's wireless chip are not modelled. The model is checked against other emulators, the Hazard3 RTL and
  the RP2350 datasheet, not yet against a physical Pico 2.
- **Hazard3 Laboratory** (from 1.7.0). Hazard3 v1.1.1, Luke Wren's open-source RISC-V processor, imported as RTL into
  the application's own system: write RV32IM programs, run them on the instruction-level simulator, and step Hazard3's
  three stages (fetch, execute, memory) clock by clock with its own signals, the operand bypass, stalls, jumps and traps,
  and the waveform. Its RTL is a download of about 0.2 MB beside the laboratory, kept after the first visit; the
  single-file offline version runs the instruction-level simulator only.
- **GPU Laboratory.** Among its models, a RISC-V SIMT core with the profiles `lab`
  (2 warps of 4 lanes) and `lab-l8` (1 warp of 8 lanes), the warp-control
  instructions `tmc`, `wspawn`, `split`, `join` and `bar` (custom-0) and the
  thread-identity CSRs `0xCC0`-`0xCC5`. It simulates behaviour; it is not an HDL
  simulator.
- **Validation record.** Every release ships `web-sim-validation.json`, written by
  `tools/verify.mjs`: the checks run (1,833 of 1,833 passed for 1.6.0), the
  simulator commit, and the commit and SHA-256 of the book material compared
  against. For 1.6.0 that material is: the example programs of the book's chapters
  3 and 4 (assembled and run to their halt; no values compared); the chapter 6, 7
  and 8 processors' programs (memory dumps against the book's golden results, and
  signal by signal against its reference RTL); the chapter 11 NPU programs (golden
  results, and the NPU against its RTL); the chapter 11A SIMT programs (golden
  results and the trace of the book's golden model); and the book's RISC-V
  simulator tests. **The record covers no Pico 2 program of the book:** the Pico 2
  Laboratory's checks compare it with emulators, the Hazard3 RTL and the datasheet,
  as above. A program is described as running in MAVILERA only when a validation
  record covers it.

# The RISC-V Laboratory
## Features

- **Assembler and disassembler** for RV32I + M: pseudo-instructions,
  several source files, diagnostics with fix hints, a listing with the
  machine word in hexadecimal and in binary grouped by field.
- **Instruction-level simulator** with step, step back, step over, step out,
  run to cursor, breakpoints, watchpoints, a run budget, a calling-convention
  check and per-class counters; `write` and `exit` system calls.
- **C compiler** for a teaching subset of C, in a plain (variables in memory)
  and a register translation, for RV32I or RV32IM; each C line linked to its
  assembly.
- **Processor views:** a single-cycle, a multicycle and a five-stage
  pipelined RV32I processor, each animated at signal level on its datapath
  drawing, with control tables, the multicycle controller's state diagram,
  pipeline registers, hazard handling (forwarding, stalls, flushes, from none
  to complete), branch predictors, the pipeline diagram and the CPI.
- **Comparison** of one program on the three processors: instructions,
  cycles, CPI, clock period, execution time and speed-up, with illustrative
  delays.
- **Templates:** 21 short teaching programs, grouped by view, from a toolbar
  menu; each opens in its view with its settings and says what to try.
- **Waveforms** of chosen signals in each processor view, over the cycles run
  so far; an **uninitialised-value check** (registers and stack words read
  before anything wrote them); an **exercise mode** with 14 practice exercises
  written for the tool (and a teacher's own exercise files) that runs the
  tests on your program and shows expected against actual.
- **Your work is kept** in the browser across a refresh or a closed tab:
  program, file name, cursor, breakpoints, watchpoints, data loads and the
  step reached.
- **Exports:** `$readmemh` and binary images, listings, golden dumps for
  RTL testbenches, traces (JSON lines, CSV) and VCD waveforms of the
  processor signals; diagrams as SVG and PNG. A headless runner
  (`tools/risc-vista-run.mjs`) runs the same code under Node.js.

## Interface

![The ISA view: editor, listing, instruction inspector, registers, counters, memory and console](site/screens/workspace-light.jpg)

The page is a workspace of panes, in the manner of a code editor:

- **Header.** The MAVILERA logo (the symbol alone below 700 px); the views
  *ISA*, *Single-cycle*, *Multicycle*, *Pipelined* and *Compare*; the *View*
  menu, the theme (system, dark, light), projector mode, full screen, the
  keyboard shortcuts and *Help* (topics, a link to the full documentation,
  and *About*).
- **Toolbar.** *Assemble* (*Compile* for C), *Run* / *Pause*, *Step back*,
  *Step*, *Step over*, *Step out*, *Run to cursor*, *Reset*, the speed, the
  profile and the *File* menu (open, save, exports). Each control has a
  tooltip with its name and shortcut. When the window is narrow, some
  controls show only their icon; on touch screens every label is shown.
- **Editor.** The file as a tab, the language (assembly or C), line numbers
  and a breakpoint gutter (click a line number), error marks, and a status
  line: cursor, profile, and whether the text is newer than the program.
- **Listing** with breakpoints and the current instruction; **Instruction
  inspector** with the word split into its fields (shaded by role and
  named), the decoded fields and the operation; **Registers** with the PC,
  the value in the chosen format and in decimal, the last change marked ◆,
  and every format of a selected register; **Counters** as cards (cycles and
  CPI in the processor views, hazard counts in the pipelined view);
  **Memory** with address search, *sp* and *Go to register…* to jump to
  where a register points, and watches; **Console** with a *Clear* button.

| Key | Action |
|---|---|
| Ctrl+Enter | Assemble or compile |
| F5 | Run / pause |
| F10, Shift+F10 | Step, step back |
| F11, Shift+F11 | Step over, step out |
| Ctrl+F10 | Run to cursor |

### Resizable panes

Every boundary between panes is a divider: editor | listing | registers,
listing over inspector, registers over counters, the workspace over the
memory and console dock, and memory | console. Drag a divider with the mouse,
a finger or a pen; or focus it with Tab and use the arrow keys (Shift for
larger steps). A double click or Enter returns it to its default. Each pane
has a minimum size. The inspector, counters, editor, memory, console and the
whole dock fold with the chevron in their heading (or from *View*); a folded
pane keeps its heading, and its share returns when it opens.

Sizes are kept in this browser, for each view separately (the processor
views lay out a drawing and its details instead of the listing and
inspector). *View ▸ Reset layout* forgets them. The saved layouts carry a
version, so a later change of the panes discards them rather than
misapplying them. Below 900 px the panes stack and the page scrolls.

![The pipelined view in the same workspace](site/screens/view-ch08.jpg)

### Themes

View ▸ Theme: as the system, Light, Dark, Dim, Black, Sepia, Green, BUET maroon,
High contrast light and High contrast dark; the choice is kept in the browser for
every module. Every theme shares every rule; only the colour tokens in
`src/ui/theme.css` change, and the logo takes the theme's colours.

![Dark theme](site/screens/workspace-dark.jpg)


## Roadmap

**Released (stable, `https://sajidlab.org/mavilera/`):** 1.7.0 — the RISC-V, SAP-1, SAP-2, Armv7, GPU, 8086,
Pico 2 and Hazard3 laboratories, and the NPU tool. New in 1.7.0:
- **The Hazard3 Laboratory:** Hazard3, a three-stage RV32IM processor, run from its own RTL, cycle by cycle.
- **Pico Full** in the Pico 2 Laboratory: projects of several files, Pico SDK C built in the browser by the SDK's own
  compiler (a download of about 25 MB at the first build, then kept), import of SDK-built UF2/ELF files, and a
  read-only list of the SDK headers a project includes. Not in the offline file, since its compiler is a download.
- **Loading onto a real Pico 2** (the Hardware tab; Chrome or Edge, WebUSB): probe a board in BOOTSEL mode, load with a
  confirmation naming the board and the build, per-sector verify, Check, Download .uf2; a running board (a Pico SDK
  program with USB output, or MicroPython) is restarted into BOOTSEL mode by the page itself; debugging without a probe
  (restart, save the flash); a UART monitor (Web Serial) with hex view and a comparison with the simulator. Tried on a
  Pico 2 W in Chrome and Edge on Windows 11; other boards and operating systems not yet.
- **Programs written in assembly or MAVILERA C on a board**, as a RAM image or a flash image ("Keep after a reset"),
  with a short board start-up that gives them the simulator's starting state. Tried on a Pico 2 W on 2026-11-28 (RAM
  and flash images, also after a power cycle, at 1, 4 and 12 MHz).
- **Board test reports:** tried it on a real Pico 2? Open a *Board test report* issue on GitHub and paste the Hardware
  tab's *Copy report* (Log tab); nothing is sent anywhere.
- **Design Studio** in the RISC-V Laboratory (off by default: *Design workspace*): the processors as hardware designs
  whose control tables and datapath can be edited without HDL, their generated SystemVerilog, and a component's
  own RTL compiled in the browser by Yosys (an optional download) and run in place of the generated module.
- **Sample projects** (formerly Templates) in every laboratory, with C | Assembly tabs where a list has both; the
  Pico 2 list in topic groups, with 16 samples in Pico SDK C, among them a complete project (SOS in Morse code on the
  LED and a beeper, meters on the lab kit's LCD, a button).
- Themes Green and BUET maroon; sound can be turned off and on during a run.

**To be tested:** other boards and operating systems (macOS, Linux).

**Planned:** stepping and breakpoints on the board through a Raspberry Pi Debug Probe; MicroPython samples (a preview on
the development page); FPGA boards for the Design Studio (Tang Nano 9K, Nexys A7). The MOS 6502 and MIPS laboratories
are planned, not built.

## Development
Requires Node.js 20 or later for the development server, the tools and the
tests only; the site has no runtime dependencies.

```powershell
npm run dev                  # the RISC-V Laboratory at http://127.0.0.1:8000/
npm test
npm run smoke                # interface smoke tests in the installed Chrome and Edge
node tools/make-mavilera-brand.mjs   # the logo files and icons (content/branding/mavilera/)
```

### Release build

```powershell
# the validation record web-sim-validation.json is made by the maintainer's private verification (it needs the author's
# private reference material); a release is built only from a passing record that matches the files
npm run release                 # dist/: refuses unless the record passes and matches the files
npm run preview                 # the same build without the gates, served on http://127.0.0.1:8001/
```

`dist/` is the whole site: the MAVILERA landing page at its root (built from
`site/index.html` and the registry `site/architectures.json`), the RISC-V
Laboratory in `riscv/` (shell, documentation, service worker, single-file
offline build, files under a folder named by their hash). Every path in it is
relative, so it works under `/mavilera/` or any other base. `BASE_PATH`
(default `/mavilera/`) only sets the address printed on the landing page.

## Citing

Cite MAVILERA by its version and release tag on `https://github.com/sajidbuet/mavilera`,
with the release date, or by its DOI. Every GitHub release from 1.6.1 is archived on Zenodo with a DOI of its
own; the DOI for all versions is [10.5281/zenodo.24237544](https://doi.org/10.5281/zenodo.24237544) (1.6.1:
[10.5281/zenodo.24237545](https://doi.org/10.5281/zenodo.24237545); the beta 1.7.0-beta.1:
[10.5281/zenodo.24271504](https://doi.org/10.5281/zenodo.24271504); the beta 1.7.0-beta.2:
[10.5281/zenodo.24283477](https://doi.org/10.5281/zenodo.24283477); 1.7.0:
[10.5281/zenodo.24627332](https://doi.org/10.5281/zenodo.24627332); 1.7.1:
[10.5281/zenodo.25026449](https://doi.org/10.5281/zenodo.25026449)).
[`CITATION.cff`](CITATION.cff) holds the citation metadata.

## Licence

Copyright (c) 2026 Sajid Muhaimin Choudhury. The repository is licensed under
the Apache License, Version 2.0 ([`LICENSE`](LICENSE), [`NOTICE`](NOTICE)),
code and `content/` alike. The names and the logo are not licensed as
trademarks ([`TRADEMARKS.md`](TRADEMARKS.md)). Third-party components:
[`THIRD_PARTY.md`](THIRD_PARTY.md).