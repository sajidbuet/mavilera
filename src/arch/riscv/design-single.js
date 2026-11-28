// design-single.js -- the single-cycle view's second source of cycles (HDL Design Studio DS-1 step 4): the netlist lowered
// from the Chapter 6 design (content/designs/riscv-single.json, src/hdl/lower.js) and run by src/hdl/evaluator.js, behind
// the interface the view and the shell use from the teaching model (src/uarch/single.js SingleCycle): load, reset,
// evaluate, step, back, cycle, halted, error, pc, x, dmem, last, dropped, golden. The signal records are the netlist's own
// nets, read by name; the table rows used and the decoded mnemonic are computed from those signals with the design's
// own tables. The design has no halt logic and no error conditions, so the adapter applies the model's rules to the netlist's
// signals: the processor stops at the instruction the model stops at (`jal x0, 0`, the ISA's stop word), and `ecall`, an
// instruction outside the single-cycle processor's set and a misaligned `lw`/`sw` end the run as they do in the model.
// Reset restores the state taken after the program was loaded; a step back restores the flip-flops (the pc) from the record
// of the step and undoes its register and memory write, within the model's history limit.
// DS-2: the adapter runs any lowered form-2 design (DesignSingleCycle(netlist, design)); its instruction set is the design's
// `hardware.isa` (required) and its table rows come from the design's own tables. Each retired instruction also gives a
// retirement record in the RVFI fields (retirementRecord), which src/arch/riscv/design-check.js compares with the
// instruction-level simulator's.
// Not carried over from the model, so the view offers this source only without them (designUnavailable): the extension
// subset (xori, lbu), a memory system (timing, caches, devices) and another memory size (design-source.js).
// The design file is form 1 of the design (content/designs/riscv-single.json keeps the path of the tables file); loadDesign
// migrates it on load (src/hdl/design.js migrateDesign, with PROFILES.ch06.isa as the declared instruction set) and the
// netlist and the SystemVerilog are made from the migrated design, whose tables are its own.
// Loaded on demand: the view imports this module, and with it src/hdl/ and the design file, only when the student chooses
// "Generated design" or the generated SystemVerilog (WS-N-011); the default page load does not fetch them.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { Evaluator } from '../../hdl/evaluator.js';
import { LIBRARY } from '../../hdl/library.js';
import { lower } from '../../hdl/lower.js';
import { migrateDesign, validateDesign } from '../../hdl/design.js';
import { emitSystemVerilog } from '../../hdl/emit-sv.js';
import { WordMemory } from '../../core/memory.js';
import { PROFILES } from '../../core/profiles.js';
import { ECALL_WORD, OPCODE, stopKind, unsupportedEcall, decodeMnemonic } from '../../isa/encoding.js';
import { buildDecoders } from '../../uarch/single.js';
import { SINGLE_SIGNALS } from '../../uarch/signals.js';
import { fsmProblems } from './design-fsm.js';

const BASE = new URL('../../../', import.meta.url);
const DESIGN_FILE = 'content/designs/riscv-single.json';
/** Options of the design check: the major opcodes of the RISC-V base ISA (src/isa/encoding.js), for the decoder table check. */
export const DESIGN_OPTIONS = Object.freeze({ opcodes: Object.freeze(Object.values(OPCODE)) });
export const h8 = (v) => `0x${(v >>> 0).toString(16).padStart(8, '0')}`;

/**
 * The problems that stop a design from running here: the design check of src/hdl/design.js with this architecture's opcodes, and
 * the rule of this view that the design declares its instruction set (`hardware.isa`). The design kit (`validate`, the design
 * workspace) and the exercise check (design-check.js) both use it. An `error` makes the design unusable.
 */
export function designProblems(design) {
  let problems;
  try { problems = validateDesign(design, LIBRARY, DESIGN_OPTIONS); } catch (e) {
    return [{ severity: 'error', code: 'invalid-design', message: `The design could not be checked: ${e.message}` }];
  }
  if (!Array.isArray(design?.hardware?.isa) || !design.hardware.isa.length) {
    problems = [...problems, { severity: 'error', code: 'no-isa', field: 'isa',
      message: 'The design declares no instruction set (hardware.isa, the sorted list of the mnemonics it implements), so it cannot be run: add the list to the design.' }];
  }
  // DS-3 step 4: the controller of a multicycle design (states FETCH and DECODE, reset state, unreachable states, classes that no row takes)
  try { problems = [...problems, ...fsmProblems(design)]; } catch { /* a malformed table is reported by the design check above */ }
  return problems;
}

/** A word memory of the evaluator, read through the interface the memory panel uses of WordMemory (read, readByte, words).
 *  Shared with the multicycle and pipelined adapters (design-multi.js, design-pipe.js, DS-3 step 3). */
export class DesignMemory {
  constructor(handle) { this.h = handle; }

  index(addr) { return (addr >>> 2) & (this.h.size - 1); }

  readByte(addr) { return (this.h.get(this.index(addr)) >>> (8 * (addr & 3))) & 0xff; }

  read(addr, size) {
    if (size === 4) return this.h.get(this.index(addr));
    if (size === 2) return this.readByte(addr) | (this.readByte(addr + 1) << 8);
    return this.readByte(addr);
  }

  get words() { return Uint32Array.from({ length: this.h.size }, (_, i) => this.h.get(i)); }
}

export class DesignSingleCycle {
  /**
   * @param {object} netlist the lowered netlist of the design (lower.js)
   * @param {object} design the lowered form-2 design (any design, not only the shipped one): its `hardware.isa` is the
   *   instruction set (required) and its `hardware.tables` are read for the table rows shown; no file and no table of the
   *   teaching model is read
   * @param {{historyLimit?: number}} [options] historyLimit as SingleCycle's
   */
  constructor(netlist, design, { historyLimit = 100_000 } = {}) {
    const isa = design?.hardware?.isa;
    if (!Array.isArray(isa) || !isa.length) {
      throw new Error('The design declares no instruction set (hardware.isa, the sorted list of the mnemonics it implements), so it cannot be run or compared: add the list to the design.');
    }
    // buildDecoders is a pure reader of table data; it is given the design's own tables, for the table rows of evaluate()
    // alone. Everything the processor does comes from the netlist.
    this.dec = buildDecoders(design.hardware.tables);
    this.isa = new Set(isa);
    this.historyLimit = historyLimit;
    this.memsys = null; // ideal memory only
    this.ext = false;
    this.ev = new Evaluator(netlist);
    const mem = (name) => {
      const h = this.ev.memories.get(name);
      if (!h || h.size !== PROFILES.ch06.words && name !== 'rf') throw new Error(`The design has no memory ${name} of ${PROFILES.ch06.words} words.`);
      return h;
    };
    this.imemH = mem('imem');
    this.dmemH = mem('dm');
    this.rfH = mem('rf');
    this.dmem = new DesignMemory(this.dmemH);
    this.imem = new DesignMemory(this.imemH);
    this.ev.poke('reset', 0);
    this.ev.poke('clk', 0);
    this.ev.settle();
    this.blank = this.ev.snapshot();
    this.load({ segments: [] });
  }

  /** Load an assembled program (or {segments}) and reset: the program is written into the instruction and data memories. */
  load(program) {
    this.program = program;
    this.ev.restore(this.blank);
    for (const [h, exec] of [[this.imemH, true], [this.dmemH, false]]) {
      const wm = new WordMemory(h.size);
      for (const seg of program.segments) if (Boolean(seg.executable) === exec) wm.loadBytes(seg.address, seg.bytes);
      for (let i = 0; i < h.size; i++) h.set(i, wm.words[i]);
    }
    this.ev.settle();
    this.initial = this.ev.snapshot(); // taken after the program is loaded
    this.reset();
  }

  reset() {
    this.ev.restore(this.initial);
    this.ev.settle();
    this.cycle = 0;
    this.halted = false;
    this.error = null;
    this.history = []; // {pc, rd, old, mem, memOld, ff}, newest last
    this.dropped = 0;
    this.cache = null;
    this.xCache = null;
    this.lastRet = null; // the retirement record of the last instruction retired
  }

  get pc() { return this.ev.read('pc'); }

  /** The registers, as the model's Uint32Array (x0 is always 0). */
  get x() {
    if (!this.xCache) this.xCache = Uint32Array.from({ length: 32 }, (_, i) => this.rfH.get(i));
    return this.xCache;
  }

  /** Every named signal of the current cycle (the netlist's nets), and the table rows used. */
  evaluate() {
    if (this.cache) return this.cache;
    const s = {};
    // a net that an edited design lacks (DS-4: the jalr exercise's design has no TargetSrc) reads 0
    for (const d of SINGLE_SIGNALS) { try { s[d.name] = this.ev.read(d.name); } catch { s[d.name] = 0; } }
    const m = this.dec.main(s.op);
    const ad = this.dec.alu(s.ALUOp, (s.op >>> 5) & 1, s.funct3, s.instr30);
    const br = this.dec.branch(s.funct3, s);
    this.cache = {
      signals: s,
      cls: m.cls,
      rows: { main: m.index, alu: ad.index, branch: s.Branch ? br.index : -1 },
      mnemonic: decodeMnemonic(s.instr),
      halt: stopKind(s.instr, this.rfH.get(17)) !== null,
    };
    return this.cache;
  }

  /** Apply one clock edge: 'halt' at the halt instruction (not executed), 'error' (this.error set), otherwise 'step'. */
  step() {
    if (this.halted) return 'halt';
    if (this.error) return 'error';
    const c = this.evaluate();
    const s = c.signals;
    if (c.halt) { this.halted = true; return 'halt'; }
    if (s.instr === ECALL_WORD) { this.error = unsupportedEcall('single-cycle', this.rfH.get(17)); return 'error'; }
    if (!c.mnemonic || !this.isa.has(c.mnemonic)) {
      this.error = `instruction ${h8(s.instr)} at ${h8(s.pc)} is not implemented by the single-cycle processor`;
      return 'error';
    }
    if ((c.mnemonic === 'lw' || c.mnemonic === 'sw') && (s.alu_y & 3)) {
      this.error = `misaligned 4-byte access at ${h8(s.alu_y)} (instruction ${h8(s.instr)} at ${h8(s.pc)})`;
      return 'error';
    }
    const rec = { pc: s.pc, rd: 0, old: 0, mem: -1, memOld: 0, ff: this.historyLimit > 0 ? this.ev.snapshot().flipFlops : null };
    if (s.RegWrite && s.rd !== 0) { rec.rd = s.rd; rec.old = this.rfH.get(s.rd); }
    if (s.MemWrite) { rec.mem = s.alu_y; rec.memOld = this.dmemH.get(this.dmem.index(s.alu_y)); }
    if (s.MemWrite || s.ResultSel === 1) rec.acc = { addr: s.alu_y >>> 0, write: Boolean(s.MemWrite), value: (s.MemWrite ? s.rs2_val : s.rdata) >>> 0 };
    rec.retire = this.retirementRecord(s);
    this.ev.clock();
    this.cycle += 1;
    this.lastRet = rec.retire; // kept apart from the history, which a history limit of 0 empties
    this.history.push(rec);
    if (this.history.length > this.historyLimit) {
      this.history.splice(0, this.history.length - this.historyLimit);
      this.dropped += 1;
    }
    this.cache = null;
    this.xCache = null;
    return 'step';
  }

  /**
   * The retirement record of the instruction about to retire, read from the design's nets (the cycle's signals `s`), in the
   * RVFI fields: {order, pc, insn, pcNext, rd, rdWdata, memAddr, memRmask, memRdata, memWmask, memWdata}. `order` is the
   * number of instructions retired before it; `pcNext` the net pc_next; `rd` and `rdWdata` the destination and the net
   * result when the register file is written (reg_we, rd not 0), else 0 and 0; `memAddr` the net alu_y when the data memory
   * is read (ResultSel selects rdata: rmask 0b1111, `memRdata` the net rdata) or written (mem_we: wmask 0b1111, `memWdata`
   * the net rs2_val), else 0 for all the memory fields. See src/arch/riscv/design-check.js for the reference record.
   */
  retirementRecord(s) {
    const we = this.ev.read('reg_we') && s.rd !== 0;
    const w = Boolean(this.ev.read('mem_we'));
    const r = !w && s.ResultSel === 1;
    return {
      order: this.cycle, pc: s.pc >>> 0, insn: s.instr >>> 0, pcNext: this.ev.read('pc_next') >>> 0,
      rd: we ? s.rd : 0, rdWdata: we ? s.result >>> 0 : 0,
      memAddr: w || r ? s.alu_y >>> 0 : 0,
      memRmask: r ? 0b1111 : 0, memRdata: r ? s.rdata >>> 0 : 0,
      memWmask: w ? 0b1111 : 0, memWdata: w ? s.rs2_val >>> 0 : 0,
    };
  }

  /** The retirement record of the last instruction retired (null before the first, or after a step back to the start). */
  get lastRetirement() {
    return this.lastRet;
  }

  /** Undo the last clock edge. Returns false if nothing is left. */
  back() {
    if (this.error) { this.error = null; this.cache = null; return true; }
    if (this.halted) { this.halted = false; return true; }
    const r = this.history.pop();
    if (!r) return false;
    if (r.mem >= 0) this.dmemH.set(this.dmem.index(r.mem), r.memOld);
    if (r.rd) this.rfH.set(r.rd, r.old);
    const state = this.ev.snapshot();
    state.flipFlops = r.ff;
    this.ev.restore(state);
    this.ev.settle();
    this.cycle -= 1;
    this.lastRet = this.history.length ? this.history[this.history.length - 1].retire : null; // null with a history limit of 0
    this.cache = null;
    this.xCache = null;
    return true;
  }

  /** What the last edge changed: {pc, rd, mem, ...} or null. */
  get last() {
    return this.history.length ? this.history[this.history.length - 1] : null;
  }

  /** Run to the halt; throws after `limit` cycles. Returns the stop reason. */
  run(limit = 100_000) {
    for (;;) {
      if (this.cycle >= limit) throw new Error(`no halt within ${limit} cycles`);
      const r = this.step();
      if (r !== 'step') return r;
    }
  }

  /** The chapter's 98-word golden dump layout (registers, pc, cycles, data words 0-63), from the design's state. */
  golden() {
    const d = Array.from(this.x);
    d.push(this.pc, this.cycle);
    for (let i = 0; i < 64; i++) d.push(this.dmemH.get(i));
    return d;
  }
}

/**
 * The processor of any form-2 design: lowers it (validation errors are thrown, as lower() does) and runs it behind the
 * single-cycle interface. The design needs `hardware.isa`.
 * @param {object} design a form-2 design (migrateDesign gives one from a form-1 design)
 * @param {{historyLimit?: number}} [options]
 */
export function createDesignProcessor(design, options) {
  return new DesignSingleCycle(lower(design, LIBRARY, DESIGN_OPTIONS), design, options);
}

let loading = null;

/**
 * Fetches the design file, migrates it to form 2 with the given tables and lowers it (once per page); resolves to
 * {design (the migrated one), netlist, create(tables, options), emit()}.
 * @param {object} tables content/data/ch06-tables.json
 * @param {URL | string} [base] the application root (default: found from this module)
 */
export function loadDesign(tables, base = BASE) {
  loading ??= (async () => {
    const r = await fetch(new URL(DESIGN_FILE, base));
    if (!r.ok) throw new Error(`${DESIGN_FILE}: ${r.status}`);
    return designFrom(migrateDesign(await r.json(), tables, { isa: PROFILES.ch06.isa }));
  })().catch((e) => { loading = null; throw e; });
  return loading;
}

/**
 * What the view needs of any form-2 design, as loadDesign gives it for the shipped one: {design, netlist, name, create, emit}.
 * The design is lowered here (an error-level problem is thrown, as lower() does). DS-2 step 3: the design workspace's working
 * design (src/shell/design-workspace.js) runs this way.
 * @param {object} design a form-2 design with `hardware.isa`
 */
export function designFrom(design) {
  const netlist = lower(design, LIBRARY, DESIGN_OPTIONS);
  return {
    design,
    netlist,
    name: design.hardware?.name ?? 'design',
    create: (_tables, options) => new DesignSingleCycle(netlist, design, options), // the design carries its tables (form 2)
    emit: () => emitSystemVerilog(design, LIBRARY),
  };
}

/**
 * The generated SystemVerilog as one text file: `header` (comment lines), then each emitted file, in the emitter's
 * order, after a `// ---- file: <name> ----` line. The same design always gives the same text. (The design workspace's
 * RTL tab, src/ui/design-rtl.js, writes the same form; tools/hdl-ds5-smoke.mjs checks the two agree.)
 * @param {{files: {name: string, text: string}[]}} emitted emitSystemVerilog's result
 * @param {string[]} header comment lines opening the file
 */
export function systemVerilogFile(emitted, header) {
  return `${header.join('\n')}\n\n${emitted.files.map((f) => `// ---- file: ${f.name} ----\n${f.text}`).join('\n')}`;
}
