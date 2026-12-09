// sap-1/design-sap1.js -- SAP-1 run from its generated design (HDL Design Studio DS-4 step 4, roadmap §9.6): the design
// content/sap-1/designs/sap1.json (tools/make-design-sap1.mjs), lowered to a netlist (src/hdl/lower.js) and run by the evaluator
// (src/hdl/evaluator.js), behind the interface of the bus view's model (bus-model.js BusModel): one clock is one timing state;
// `regs` {A, B, OUT, PC, IR, MAR}, `t` (1 to 6), `cycle`, `retired`, `halted`, `error`, `output`, `last` {t, signals, bus, driver,
// loads, word} and `evaluate()`, `step()`, `back()`, `stepInstruction()`, `backInstruction()`, `reset()`.
//   - The registers, the timing state and the control signals are read from the netlist's nets (A, B, OUT, PC, IR, MAR, the one-hot
//     ring counter T, the CON signals Cp … Lo). `signals` lists the asserted ones in CON order (bus-model.js SIGNALS); the bus model
//     lists them in the order of its microprogram, so a comparison is of the sets.
//   - `bus` is the W bus's value and `driver` the unit whose enable is on (Ep PC, CE RAM, Ei IR, Ea A, Eu ALU), both null while no
//     enable is on (the netlist's bus then reads 0). `conflict` (two enables at once) is read from the bus part and kept in `last`.
//   - `loads`: the registers the clock writes and the values they take, in the bus model's order (MAR, IR, A, B, OUT, PC).
//   - HLT: the control table asserts HLT in T4 of HLT (the design itself is unchanged). The runner halts as the bus model does,
//     after the T3 clock that loads HLT into IR: T3 is the last counted state and no T4 clock is run or counted, so `t` reads 3
//     while halted although the netlist's ring counter holds T4 (6n + 3 clocks for n instructions before HLT). An opcode that is no instruction reaches T4 with `error` = 1: the run stops before that clock, with the bus model's
//     message, and nothing changes (back() then clears the error).
//   - Step back: a snapshot of the evaluator's state (flip-flops, inputs, memories) before each clock, as the bus model's journal.
// The program's memory image is the 16 bytes of language.js `memoryImage`; the PC starts at 0 (the assembler's entry is always 0; a
// program with another entry is refused). The simulator's own code (C4). No DOM.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { Evaluator } from '../../hdl/evaluator.js';
import { LIBRARY } from '../../hdl/library.js';
import { lower } from '../../hdl/lower.js';
import { emitSystemVerilog } from '../../hdl/emit-sv.js';
import { fetchDesignFile } from '../../hdl/design-overlay.js';
import { OUTPUT_KEEP } from '../contract.js';
import { SIGNALS, controlWord } from './bus-model.js';
import { memoryImage, MEMORY_BYTES } from './language.js';
import { SAP1_STRINGS as S } from './strings.js';

export const SAP1_DESIGN_FILES = Object.freeze({ sap1: 'content/sap-1/designs/sap1.json' });
const BASE = new URL('../../../', import.meta.url);

/** The bus drivers: enable signal -> unit, in the bus model's order of precedence. */
const DRIVERS = Object.freeze([['Ep', 'PC'], ['CE', 'RAM'], ['Ei', 'IR'], ['Ea', 'A'], ['Eu', 'ALU']]);
const REGS = Object.freeze(['A', 'B', 'OUT', 'PC', 'IR', 'MAR']);
const NETS = Object.freeze([...REGS, 'T', 'bus', 'conflict', 'HLT', 'error', 'op', ...SIGNALS.map((s) => s.name)]);
/** The nets the runner reads by name (DS-4 step 5: the design kit reports a missing one as a problem of the design). */
export const SAP1_NETS = NETS;
const JOURNAL_KEEP = 1_000_000;

export class DesignSap1 {
  /**
   * @param {object} netlist the lowered netlist of the design (lower.js)
   * @param {object} design the form-2 design
   * @param {object} [program] an assembled program (language.js), or null for an empty memory
   */
  constructor(netlist, design, program = null) {
    this.design = design;
    this.ev = new Evaluator(netlist);
    for (const net of NETS) {
      try { this.ev.read(net); } catch { throw new Error(`The design has no net ${net}, which the SAP-1 runner reads: it is not a design of this computer.`); }
    }
    const ram = this.ev.memories.get('ram');
    if (!ram || ram.size !== MEMORY_BYTES || ram.width !== 8) throw new Error(`The design has no memory ram of ${MEMORY_BYTES} bytes.`);
    this.ram = ram;
    this.ev.poke('reset', 0);
    this.ev.poke('clk', 0);
    this.ev.settle();
    this.blank = this.ev.snapshot();
    this.load(program);
  }

  /** Load a program (or none) and reset: the memory takes the image, then one clock with reset held. */
  load(program) {
    if (program && (program.entry ?? 0) !== 0) throw new Error('A SAP-1 program starts at address 0.');
    this.program = program;
    this.ev.restore(this.blank);
    const image = program ? memoryImage(program) : new Uint8Array(MEMORY_BYTES);
    for (let i = 0; i < MEMORY_BYTES; i++) this.ram.set(i, image[i]);
    this.ev.poke('reset', 1); this.ev.settle(); this.ev.clock(); this.ev.poke('reset', 0); this.ev.settle();
    this.initial = this.ev.snapshot();
    this.reset();
  }

  reset() {
    this.ev.restore(this.initial);
    this.ev.settle();
    this.cycle = 0;
    this.retired = 0;
    this.halted = false;
    this.haltT = 0;
    this.error = null;
    this.instrPc = 0;
    this.last = null;
    this.output = '';
    this.outBase = 0;
    this.journal = [];
  }

  /** The registers now. */
  get regs() { return Object.fromEntries(REGS.map((r) => [r, this.ev.read(r)])); }

  /** The timing state the next clock performs (1 to 6), from the one-hot ring counter; 0 if the counter holds no single 1. */
  get t() {
    if (this.halted && this.haltT) return this.haltT; // halted by HLT: T3, the last counted state (see the header)
    const v = this.ev.read('T');
    for (let k = 0; k < 6; k++) if (v === 1 << k) return k + 1;
    return 0;
  }

  /** The memory now (16 bytes). */
  get mem() { return Uint8Array.from({ length: MEMORY_BYTES }, (_, i) => this.ram.get(i)); }

  /** What timing state `t` does now, without doing it: the signals, the bus value and its driver, the loads, the control word. */
  evaluate() {
    const ev = this.ev;
    const on = (n) => ev.read(n) === 1;
    const signals = SIGNALS.map((s) => s.name).filter(on);
    const d = DRIVERS.find(([e]) => on(e));
    const bus = d ? ev.read('bus') : null;
    const driver = d ? d[1] : null;
    const value = ev.read('bus');
    const loads = [];
    if (on('Lm')) loads.push(['MAR', value & 0xf]);
    if (on('Li')) loads.push(['IR', value]);
    if (on('La')) loads.push(['A', value]);
    if (on('Lb')) loads.push(['B', value]);
    if (on('Lo')) loads.push(['OUT', value]);
    if (on('Cp')) loads.push(['PC', (ev.read('PC') + 1) & 0xf]);
    return { t: this.t, signals, bus, driver, loads, word: controlWord(signals), conflict: ev.read('conflict') === 1 };
  }

  /** One clock. Returns 'step', 'halt' or 'error'. */
  step() {
    if (this.halted) return this.error ? 'error' : 'halt';
    const ev = this.ev;
    if (ev.read('error') === 1) {
      this.error = S.engine.badOpcode(ev.read('op'), this.instrPc);
      this.halted = true;
      return 'error';
    }
    this.journal.push({ state: ev.snapshot(), cycle: this.cycle, retired: this.retired, instrPc: this.instrPc, last: this.last, output: this.outBase + this.output.length });
    if (this.journal.length > 2 * JOURNAL_KEEP) this.journal.splice(0, JOURNAL_KEEP);
    const e = this.evaluate();
    ev.clock();
    const halt = e.t === 3 && ev.read('HLT') === 1; // the T3 clock loaded HLT into IR: the run halts with T3 its last state
    this.cycle += 1;
    this.last = e;
    if (e.loads.some(([id]) => id === 'OUT')) {
      this.output += S.engine.out(ev.read('OUT'));
      if (this.output.length > 2 * OUTPUT_KEEP) { const drop = this.output.length - OUTPUT_KEEP; this.output = this.output.slice(drop); this.outBase += drop; }
    }
    if (halt) { this.halted = true; this.haltT = 3; this.retired += 1; return 'halt'; } // the run counts no T4
    if (e.t === 6) { this.retired += 1; this.instrPc = ev.read('PC'); }
    return 'step';
  }

  /** Undo the newest clock; false at the start. */
  back() {
    if (this.error) { this.error = null; this.halted = false; return true; }
    const j = this.journal.pop();
    if (!j) return false;
    this.ev.restore(j.state);
    this.ev.settle();
    Object.assign(this, { cycle: j.cycle, retired: j.retired, instrPc: j.instrPc, last: j.last });
    if (j.output >= this.outBase) this.output = this.output.slice(0, j.output - this.outBase);
    else { this.output = ''; this.outBase = j.output; }
    this.halted = false;
    this.haltT = 0;
    return true;
  }

  /** The rest of the instruction: clocks up to the next T1 (or the stop). */
  stepInstruction() {
    let r = this.step();
    while (r === 'step' && this.t !== 1) r = this.step();
    return r;
  }

  /** Back to the T1 of the instruction (or of the previous one when already there). */
  backInstruction() {
    if (!this.back()) return false;
    while (this.t !== 1 && this.back());
    return true;
  }
}

/**
 * What a view needs of the design: {design, netlist, name, create, emit}. The design is lowered here (an error-level problem is thrown,
 * as lower() does).
 * @param {object} design a form-2 design of SAP-1
 */
export function designFrom(design) {
  const netlist = lower(design, LIBRARY);
  return {
    design,
    netlist,
    name: design.hardware?.name ?? 'design',
    create: (program = null) => new DesignSap1(netlist, design, program),
    emit: () => emitSystemVerilog(design, LIBRARY),
  };
}

const loading = new Map();

/**
 * Fetches the shipped design file and lowers it, once per page; resolves to designFrom's.
 * @param {string} [entry] a key of SAP1_DESIGN_FILES
 * @param {URL | string} [base] the application root (default: found from this module)
 * @param {Function} [fetchFn] the `fetch` to use (default the global one; the tests pass one over the file system)
 */
export function loadDesign(entry = 'sap1', base = BASE, fetchFn = undefined) {
  const file = SAP1_DESIGN_FILES[entry];
  if (!file) return Promise.reject(new Error(`${entry}: not a SAP-1 design`));
  const key = fetchFn ? null : entry;
  if (key === null || !loading.has(key)) {
    const p = (async () => designFrom(await fetchDesignFile(file, base, fetchFn)))();
    if (key === null) return p;
    loading.set(key, p.catch((e) => { loading.delete(key); throw e; }));
  }
  return loading.get(key);
}
