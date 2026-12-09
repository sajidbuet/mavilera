// sap-1/strings.js -- the SAP-1 interface strings, in British English (WS-N-007): the architecture's part of the
// interface text (spec W-D29; docs/architecture/arch-contract.md phase 5), merged over the shell's when the descriptor
// is loaded. The SAP-1 modules that run without the shell (Node.js, the Worker) read them from here. The control
// signal and timing-state names are Malvino and Brown's (Digital Computer Electronics, 3rd ed., ch. 10; author,
// 2026-10-29).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

const hex = (v) => `0x${v.toString(16).toUpperCase()}`;

export const SAP1_STRINGS = Object.freeze({
  appFull: 'SAP-1 Laboratory',
  aboutText: 'MAVILERA is an educational platform for exploring microprocessor architecture. This module, the SAP-1 Laboratory, '
    + 'shows the simple-as-possible computer: sixteen bytes of memory, an accumulator, one adder-subtracter and a controller '
    + 'that steps every instruction through six timing states on a single bus.',
  viewIsa: 'Instructions',
  viewBus: 'Bus',
  profileNames: Object.freeze({ sap1: 'SAP-1' }),
  registerGroup: 'Registers',
  // the assembler's messages (language.js)
  asm: Object.freeze({
    unknown: (m) => `'${m}' is not an SAP-1 instruction or directive.`,
    unknownNote: 'SAP-1 has five instructions: LDA, ADD, SUB, OUT and HLT; data with DB, placement with ORG.',
    needsAddress: (m) => `${m} needs a memory address (0 to 15, or a label).`,
    noOperand: (m) => `${m} takes no operand.`,
    badNumber: (t) => `'${t}' is not a number or a label.`,
    undefinedLabel: (t) => `The label '${t}' is not defined.`,
    duplicateLabel: (t) => `The label '${t}' is defined twice.`,
    badLabel: (t) => `'${t}' cannot be a label: it is a number or a mnemonic.`,
    addressRange: (v) => `The address ${v} is outside the memory (0 to 15).`,
    byteRange: (v) => `The value ${v} does not fit in a byte (-128 to 255).`,
    full: 'The memory has sixteen bytes (0 to 15); this item would go past the end.',
    overlap: (a) => `Address ${hex(a)} is already used by another item.`,
    needsValue: (d) => `${d} needs a value.`,
    badImageByte: (t) => `'${t}' is not a byte in hexadecimal (one byte per line, 00 to FF).`,
    imageTooLong: (n) => `The image has ${n} bytes; the memory has sixteen.`,
  }),
  // the engine's messages
  engine: Object.freeze({
    badOpcode: (op, pc) => `The byte at ${hex(pc)} has opcode ${op.toString(2).padStart(4, '0')}, which is not an SAP-1 instruction.`,
    out: (v) => `OUT = ${v} (${v.toString(2).padStart(8, '0')})\n`, // the console line of one OUT
  }),
  // the scratch line (language.js scratch), over the shell's
  scratchOne: 'One instruction only: no label, DB or ORG.',
  scratch: Object.freeze({
    title: 'Type one instruction (LDA 9) to see its byte, or a byte (29, 0x1D, 1DH or 0b00011101) to see its instruction. '
      + 'Nothing is assembled into the program.',
    word: (hex, bin) => `0x${hex.slice(-2)} = ${bin}`,
  }),
  // the golden dump (exports.js golden), over the shell's
  exportedGolden: (what, n) => `Golden dump saved for ${what}: the ${n} values loaded into OUT, one byte per line in hexadecimal.`,
  // the exercise files (exercise.js): the shell's format with "arch": "sap-1" (WS-F-148)
  exercise: Object.freeze({
    about: (n) => `${n} test(s), each running your program from its start with the test's bytes in memory.`,
    notSap1: 'This exercise is not for SAP-1: its file has no "arch": "sap-1".',
    noRegisterInputs: (where) => `${where}: SAP-1 has no way to set a register before a run; set memory bytes instead.`,
    notRegister: (where, k) => `${where}: "${k}" is not an SAP-1 register (A, B, OUT or PC).`,
    bytesOnly: (where) => `${where}: each memory block needs "at" and "bytes" (SAP-1 memory holds bytes).`,
    notHere: (where, k) => `${where}: "${k}" is a RISC-V exercise field; SAP-1 tests check registers, memory and outputs.`,
    noLabel: (t) => `the program has no label "${t}"`,
    outside: (a) => `address ${a} is outside the memory (0 to 15)`,
    noHalt: (n) => `no HLT within ${n.toLocaleString('en-GB')} instructions`,
    outputs: 'values written to OUT',
  }),
  counterNames: Object.freeze({ instructions: 'Instructions' }),
  // the bus view (ui/bus-view.js): signal names, polarities and microprogram as in Malvino and Brown, Digital Computer
  // Electronics, 3rd ed., ch. 10 (author, 2026-10-29)
  bus: Object.freeze({
    title: 'SAP-1: one bus, six timing states',
    infoTitle: 'Timing state',
    tabControl: 'Control word',
    tabSequence: 'Sequence',
    figureLabel: (t, what) => `SAP-1 architecture, timing state T${t}: ${what}`,
    busName: 'W bus · 8 bits',
    idle: 'nothing drives the bus',
    busIdle: 'not driven (all outputs three-state off)',
    busValue: (hex, bin, unit) => `${hex} = ${bin} from ${unit}`,
    drives: (unit, v) => `${unit} drives ${v} onto the bus`,
    units: Object.freeze({
      PC: 'Program counter', MAR: 'MAR', RAM: '16 × 8 RAM', IR: 'Instruction register', CTRL: 'Controller-sequencer', A: 'Accumulator A',
      ALU: 'Adder-subtracter', B: 'B register', OUT: 'Output register', DISP: 'Binary display', CLKG: 'Clock',
    }),
    unitNames: Object.freeze({
      PC: 'program counter (4 bits)', MAR: 'memory address register (4 bits)', RAM: 'memory, sixteen bytes', IR: 'instruction register (8 bits)',
      CTRL: 'controller-sequencer: instruction decoder, ring counter and control matrix', A: 'accumulator (8 bits)', ALU: 'adder-subtracter (8 bits)',
      B: 'B register (8 bits)', OUT: 'output register (8 bits)', DISP: 'binary display of the output register', CLKG: 'clock generator and clear-start switch',
    }),
    clockSub: 'generator',
    phase: (t) => (t <= 3 ? ['address state', 'increment state', 'memory state'][t - 1] : 'execution state'),
    status: (t, phase, m, pc) => `T${t} · ${phase} · ${m} at ${pc}`,
    fetching: 'fetch',
    // the symbols: main letters and subscript; the overbar comes from the signal's polarity (bus-model.js)
    symbols: Object.freeze({
      Cp: ['C', 'P'], Ep: ['E', 'P'], Lm: ['L', 'M'], CE: ['CE', ''], Li: ['L', 'I'], Ei: ['E', 'I'], La: ['L', 'A'], Ea: ['E', 'A'],
      Su: ['S', 'U'], Eu: ['E', 'U'], Lb: ['L', 'B'], Lo: ['L', 'O'], CLK: ['CLK', ''], nCLK: ['CLK', ''], CLR: ['CLR', ''], nCLR: ['CLR', ''],
      nHLT: ['HLT', ''],
    }),
    // a symbol in plain text (tooltips, names for assistive technology)
    plain: (main, sub, bar) => `${main}${sub ? ` ${sub}` : ''}${bar ? ' bar' : ''}`,
    signals: Object.freeze({
      Cp: 'increment the program counter', Ep: 'program counter onto W bus bits 3–0', Lm: 'load MAR from W bus bits 3–0',
      CE: 'RAM word at MAR onto the W bus', Li: 'load IR from the W bus', Ei: 'lower nibble of IR onto W bus bits 3–0',
      La: 'load A from the W bus', Ea: 'A onto the W bus', Su: 'subtract (A − B) instead of add (A + B)',
      Eu: 'adder-subtracter result onto the W bus', Lb: 'load B from the W bus', Lo: 'load the output register from the W bus',
    }),
    clockLines: Object.freeze({
      CLK: 'clock: MAR, IR, A, B and the output register load at its positive edge, half-way through each T state; the ring counter advances at its negative edge',
      nCLK: 'complemented clock, to the program counter: its negative edge (the positive edge of CLK) increments the count',
      CLR: 'clear (active high), from the clear-start switch: wipes the instruction register',
      nCLR: 'clear (active low), from the clear-start switch: resets the program counter to 0000 and the ring counter to T1',
      nHLT: 'halt (active low), decoded from opcode 1111 in IR: stops the clock',
    }),
    // the consequence of a selected signal in the present state (the explanation under the drawing and in the inspector)
    explain: Object.freeze({
      level: (level, on, low) => ` = ${level}: ${on ? 'asserted' : 'inactive'} (active ${low ? 'low' : 'high'}).`,
      load: (reg, v, from) => `At the next positive CLK edge ${reg} loads ${v} from the W bus, driven by ${from}.`,
      keep: (reg, v) => `${reg} keeps ${v} at the next clock edge.`,
      drive: (unit, v) => `${unit} drives ${v} onto the W bus now.`,
      off: (unit) => `${unit}: its three-state output is off; it does not drive the W bus.`,
      count: (a, b) => `The program counter goes from ${a} to ${b} at the next clock edge.`,
      hold: (a) => `The program counter holds ${a}.`,
      sub: (v) => `The adder-subtracter forms A − B = ${v}.`,
      add: (v) => `The adder-subtracter forms A + B = ${v}.`,
      clock: (cycle) => `${cycle} clock cycles so far; one T state per cycle.`,
      stopped: 'The clock is stopped.',
      clearIdle: 'Inactive: the clear-start switch acts only on Reset.',
      halt: (on) => (on ? 'Asserted: IR holds HLT, so the clock stops.' : 'Inactive: IR does not hold HLT.'),
      notCon: 'Not part of the control word CON.',
    }),
    hint: 'Select a control signal, in the controller or on its wire, to trace it.',
    legendData: 'data (bits)',
    legendControl: 'control word CON (12 lines)',
    legendClock: 'clock, clear and halt',
    conLabel: 'CON',
    conBits: '12 bits',
    ringLabel: 'Ring counter',
    decoderLabel: 'Instruction decoder',
    opcode: (bits, m) => `opcode ${bits} · ${m}`,
    cycleLabel: 'cycle',
    clockNext: 'next: ↑ edge',
    clockStopped: 'stopped',
    selectSignal: (name) => `Trace ${name}`,
    // a cell of CON for assistive technology: its visible text (letters, subscript, level) first
    cellName: (main, sub, bit, low) => `${main}${sub}${bit}: ${low ? 'active low, ' : ''}level ${bit}, trace`,
    colSignal: 'Signal', colOn: 'Asserted', colLevel: 'Level', colMeaning: 'What it does', colState: 'State', colTransfer: 'Transfer',
    colBit: 'Bit', colActive: 'Active', colTo: 'Goes to', colCon: 'CON', colLine: 'Line', colFrom: 'From',
    high: 'high', low: 'low', yes: 'yes', no: 'no',
    activeLow: 'active low',
    word: (bin, hex) => `= ${bin} = ${hex}`,
    clockTitle: 'Clock, clear and halt lines (not part of CON)',
    source: 'CON and the microprogram as in Malvino and Brown, Digital Computer Electronics, 3rd ed., ch. 10 (Table 10-5).',
    nop: 'no operation',
    now: 'next clock',
    done: 'done',
    stepInstr: 'Step instruction',
    stepInstrTitle: 'Run the clock to the T1 of the next instruction',
    backInstr: 'Back instruction',
    backInstrTitle: 'Go back to the T1 of this instruction, or of the one before',
    halted: (pc, cycle, retired) => `HLT at ${pc} stopped the clock after its fetch, with T3 the last state, after ${cycle} timing states and ${retired} instructions.`,
    haltedPhase: 'halted after the fetch',
    notEntered: 'not entered: HLT halts after T3',
  }),
  // why an item of the shell is disabled for SAP-1 (contract capabilities; the shell's generic reason covers the rest)
  capability: Object.freeze({
    cRiscvOnly: 'The C compiler targets RISC-V only; SAP-1 is programmed in its assembly language.',
    noCalls: 'SAP-1 has no jump or call instructions.',
    noMemorySystem: 'SAP-1 has sixteen bytes of memory on its bus: no timing model, caches or devices.',
    oneProcessor: 'SAP-1 has one processor; there is nothing to compare.',
  }),
  // the editor's help (Language.editor): operand syntax and operation in register-transfer notation
  editorHelp: Object.freeze({
    LDA: { usage: 'LDA addr', operation: 'A ← M[addr]' },
    ADD: { usage: 'ADD addr', operation: 'B ← M[addr]; A ← A + B' },
    SUB: { usage: 'SUB addr', operation: 'B ← M[addr]; A ← A − B' },
    OUT: { usage: 'OUT', operation: 'OUT ← A' },
    HLT: { usage: 'HLT', operation: 'stop the clock' },
  }),
  format: 'opcode (4 bits) · address (4 bits)',
  registerHelp: Object.freeze({
    A: 'A: the accumulator',
    B: 'B: the second operand of the adder-subtracter',
    OUT: 'OUT: the output register, shown on the display',
  }),
  fieldMeaning: Object.freeze({
    opcode: (m) => (m ? `opcode of ${m}` : 'not an opcode of SAP-1'),
    address: 'memory address',
    unused: 'not used',
  }),
  // the design of SAP-1 built from components (HDL Design Studio DS-4 steps 5 and 6): the design workspace, Run from, Check design
  design: Object.freeze({
    title: 'SAP-1 design',
    addsub: 'Adder-subtracter',
    runFrom: 'Run from',
    sources: Object.freeze({ model: 'Bus model', design: 'Generated design' }),
    runFromTitle: 'Run the bus model of the view, or SAP-1 generated from its design (components, nets and the control table)',
    designNote: 'Running the generated design: SAP-1 built from library components, its W bus as AND-OR logic.',
    editedNote: 'Running the edited design of the design workspace.',
    designFailed: (m) => `The design could not be run, so the bus model runs instead: ${m}`,
    designErrors: 'The edited design has an error (see the workspace\'s checks), so the bus model runs until it is mended.',
    statusSuffix: (edited) => (edited ? ' · edited design' : ' · generated design'),
    tables: Object.freeze({
      control: Object.freeze({ title: 'Control matrix', note: 'One row per timing state, or per timing state and opcode: T is the ring counter (one bit for each of T1 to T6), op the opcode in IR, and each control signal is 1 where it is asserted. The first row that matches gives the signals; a combination no row matches gives 0. known marks the rows of the five instructions, so that an opcode with no row stops the run in T4.' }),
    }),
    fields: Object.freeze({ usedBy: 'Used by' }),
    format: (f) => `This is not a SAP-1 design file: its format is ${f}.`,
    otherProcessor: (p) => `This design is for another processor (profile ${p}), not SAP-1.`,
    missingNet: (n) => `The design has no net ${n}, which the SAP-1 view reads: name the net that carries it ${n}.`,
    badOverlay: 'The design in the link or exercise is not an object.',
    badOp: (t) => `There is no change ${t}.`,
    noTable: (t) => `The design has no table ${t}.`,
    noRow: (k) => `The table has no row ${k}.`,
    noField: (f) => `The table has no field ${f}.`,
    badBits: (f, w) => `${f} takes ${w} character${w === 1 ? '' : 's'} of 0, 1 and x.`,
    lastRow: 'The last row of a table cannot be removed.',
    check: Object.freeze({
      what: 'Each program runs one instruction at a time on the design and on the bus model of the view; after each instruction the registers A, B, OUT and PC, the output and whether the run stopped are compared.',
      columns: Object.freeze({ what: 'What', expected: 'Bus model', actual: 'Design' }),
      output: 'Output',
      stop: 'Stopped',
      noAssemble: (m) => `The program does not assemble: ${m}`,
      noRun: (m) => `The design could not run it: ${m}`,
      differs: (k, pc) => `${k} instruction${k === 1 ? '' : 's'} agreed; the instruction at ${pc} gives a different result.`,
      agree: (n, how) => `All ${n} instruction${n === 1 ? '' : 's'} agree, to the ${how === 'halt' ? 'HLT' : 'error'}.`,
      noStop: (n) => `No stop within ${n} instructions; nothing differed until then.`,
      notCheckable: (n) => `The design has ${n} error${n === 1 ? '' : 's'}, so it cannot run: mend ${n === 1 ? 'it' : 'them'} first (see the checks).`,
    }),
  }),
});
