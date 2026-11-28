// strings.js -- the Hazard3 module's interface strings (WS-N-007; British English), merged over the shell's (contract W-D29).
// HDL Design Studio DS-7 steps 2, 3 and 5 (decisions F2, F12); approved by the author, 2026-11-26 (step 5 review).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

const hex = (v) => `0x${(v >>> 0).toString(16).padStart(8, '0')}`;

export const HAZARD3_STRINGS = Object.freeze({
  appFull: 'Hazard3 Laboratory',
  aboutText: 'MAVILERA is an educational platform for exploring microprocessor architecture. This module, the Hazard3 Laboratory, '
    + 'runs RV32IM programs on Hazard3, an open-source three-stage RISC-V processor by Luke Wren, imported as RTL into the '
    + 'application\'s own system: 32 KiB of memory for code and data, a console register and an exit register. The Instructions '
    + 'view runs each program on the instruction-level simulator set up as the same system.',
  viewIsa: 'Instructions',
  profileNames: Object.freeze({ hazard3: 'Hazard3 (RV32IM)' }),
  registerGroup: 'Registers',
  startupFile: 'startup.s (read-only)',
  capability: Object.freeze({
    cRiscvOnly: 'The C subset is not offered for Hazard3 yet: programs are written in assembly.',
    noDevices: 'The system has one memory, a console and an exit register: no timing model, caches or device board.',
    oneProcessor: 'One processor: there is nothing to compare.',
    noImage: 'Programs are assembled here; images are not loaded yet.',
    noWorker: 'The system\'s registers run on the page, in slices.',
    notYet: 'Not offered for Hazard3 yet.',
  }),
  counterNames: Object.freeze({ instructions: 'Instructions', traps: 'Traps' }),
  viewStages: 'Three stages',
  // the three-stage view (DS-7 step 3): Hazard3's own RTL, cycle by cycle
  stages: Object.freeze({
    panel: 'Hazard3: three stages, cycle by cycle',
    info: 'Stages',
    tabStages: 'Stages',
    tabDiagram: 'Stage by cycle',
    tabSignals: 'Signals',
    stepInstr: 'Step instruction',
    caption: (cycle) => `Cycle ${cycle}`,
    label: 'Hazard3 v1.1.1 (RTL)',
    drawingName: 'Hazard3 three-stage pipeline',
    loading: 'Loading Hazard3 (the pack beside the application)…',
    packFailed: (why) => `Hazard3 could not be loaded: ${why}`,
    // DRAFT (P1-R4 step 12, 2026-11-28), awaiting the author's approval: the single-file offline build opened from the disk
    packOffline: 'this single-file version cannot load the Hazard3 pack. Open the Hazard3 Laboratory on the site, or from the site download, for the three-stage view.',
    packNote: 'The view runs Hazard3\'s RTL, elaborated from the pinned v1.1.1 sources, which are hosted beside the application and kept in this browser after the first visit.',
    names: Object.freeze({ F: 'F · fetch', X: 'X · execute', M: 'M · memory, write-back' }),
    cols: Object.freeze({ stage: 'Stage', instruction: 'Instruction', pc: 'PC', state: 'State', signal: 'Signal', value: 'Value', cycle: 'Cycle' }),
    state: Object.freeze({ running: 'moving on', stalled: 'stalled', bubble: 'empty', held: 'held' }),
    empty: '(empty)',
    fetching: (a) => `fetching ${a}`,
    noFetch: 'no fetch',
    fifo: (fifo, buf) => `prefetch FIFO ${fifo} · buffer ${buf} halfword(s)`,
    fifoState: Object.freeze({ empty: 'empty', partly: 'partly full', full: 'full' }),
    cir: 'fd_cir',
    xm: 'xm',
    regfile: 'register file',
    write: (rd, v) => `write x${rd} ← ${v}`,
    noWrite: 'no write',
    jump: (t) => `jump to ${t}`,
    trap: (t) => `trap to ${t}`,
    bypassXm: 'from M (xm_result)',
    bypassMw: 'from write-back (mw_result)',
    why: Object.freeze({
      raw: 'it needs the result of the load in M (load-use)',
      muldiv: 'the multiply/divide unit is busy',
      fence: 'a fence waits for the memory and the fetch',
      trap: 'a trap is being entered',
      memory: 'M waits for the data bus',
      bus: 'the data bus is busy',
    }),
    reasons: Object.freeze({
      caption: 'What happens in this cycle',
      stall: (who, why) => `X holds ${who}: ${why}.`,
      mstall: (who) => `M holds ${who}: it waits for the data bus.`,
      bypass: (operand, from, who) => `${operand} of the instruction in X comes ${from}, the result of ${who}.`,
      jump: (who, to) => `${who} jumps to ${to}: the fetch is redirected and the instruction behind it is dropped.`,
      trap: (to) => `A trap is entered: Hazard3 jumps to ${to}; the instruction in X is squashed.`,
      write: (rd, v) => `M writes x${rd} = ${v}.`,
      nothing: 'Nothing to report: the stages move on.',
      noProgram: 'No program is loaded.',
    }),
    derived: 'derived by the view',
    derivedNote: 'Hazard3 keeps no instruction or PC for its M stage. The view follows each instruction from X into M by the rule of Hazard3\'s own formal monitor: when X is not stalled, M takes X\'s instruction (squashed if a trap is entered); when only X stalls, M holds a bubble.',
    about: Object.freeze([
      'This view runs Hazard3 v1.1.1, Luke Wren\'s open-source RISC-V processor, as RTL: its Verilog, elaborated by Yosys into a netlist that the application evaluates one clock cycle at a time, in the application\'s own system (32 KiB of memory, CONSOLE and EXIT).',
      'F fetches words into a prefetch FIFO and the instruction buffer. X decodes the instruction in fd_cir, reads and bypasses its operands, computes, resolves branches and jumps, and starts a load or store. M finishes the load or store and writes the register file.',
      'The drawing is the application\'s own; it shows what the named nets of the RTL hold in this cycle. The Signals tab lists them, and the waveform records them.',
    ]),
    aboutLabel: 'About this view',
    stopped: Object.freeze({
      exit: (code, cycle, n) => `Exit code ${code} at cycle ${cycle}; ${n} instruction(s) retired.`,
      halt: (pc, cycle, n) => `Halted at ${pc} (jal x0, 0) at cycle ${cycle}; ${n} instruction(s) retired.`,
      trap: (cause, pc, cycle) => `Trap not handled: ${cause} at ${pc}; the run ended at STOP at cycle ${cycle}.`,
      limit: (n) => `Stopped at the cycle limit (${n}).`,
    }),
    counters: Object.freeze({ stalls: 'X stall cycles', jumps: 'Jumps taken', bubbles: 'Empty X cycles' }),
  }),
  engine: Object.freeze({
    trapStop: (cause, mepc) => `Trap not handled: ${cause} at ${hex(mepc)} (mcause and mepc). The run ended at STOP (0xffff0000), `
      + 'where mtvec points when no handler is installed.',
    exit: (code) => `Exit code ${code}`,
  }),
});
