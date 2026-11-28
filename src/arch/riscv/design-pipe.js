// design-pipe.js -- the pipelined view's second source of cycles (HDL Design Studio DS-3 step 3): the netlist lowered from a pipelined
// design (content/designs/riscv-pipe.json, riscv-pipe-m.overlay.json, src/hdl/lower.js) and run by src/hdl/evaluator.js, behind the interface the
// pipelined view and the shell use from the teaching model (src/uarch/pipe.js Pipeline): load, reset, evaluate, instance, record, recordAt,
// step, back, cycle, halted, haltPc, error, pc, x, imem, dmem, stats, trace, bp, hazard, early, penalty, history, last, dropped, golden.
// The signal records are the netlist's own nets, read by name (the 90 signals of PIPE_SIGNALS; the ten of the early-resolution extension,
// which the design does not have, are given as the model gives them without early resolution). What the design cannot say, the adapter
// keeps from the signals, as the model keeps it: the sequence number of the instruction in each stage (with the bubbles of a load-use stall),
// the instances of those numbers for the pipeline diagram, the record of every cycle, the statistics and the halt PC. The design has the
// complete hazard unit (mode 'full'), branches resolved in EX and no predictor, so those settings are fixed here; the table rows used and the
// decoded mnemonic come from the design's own tables.
// The model's stop rules are applied to the netlist's signals (the design has no halt logic and no error conditions): the processor stops when
// `jal x0, 0` (or ebreak, or ecall with a7 = 93) is in WB, and `ecall` with another a7, an instruction outside the design's declared set
// (`hardware.isa`) in EX and a misaligned `lw`/`sw` in EX end the run as they do in the model.
// Reset restores the state taken after the program was loaded and the design's reset sequence (two clock edges with reset held, then released);
// a step back restores the flip-flops from the record of the step and undoes its register and memory write, within the model's history limit.
// Each instruction that reaches WB with its valid bit set, except the stop words, also gives a retirement record in the RVFI fields
// (retirementRecord, as DesignSingleCycle's): the instruction's own address and word, the address of the instruction after it in program order
// (the net pc_redirect_ex of its EX cycle), the register written and the memory access it made in MEM.
// Not carried over from the model, so the view offers this source only without them (design-source.js): a memory system, a branch predictor,
// early resolution in ID and a hazard mode other than the complete one.
// Loaded on demand with src/hdl/ and the design file (WS-N-011).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { Evaluator } from '../../hdl/evaluator.js';
import { LIBRARY } from '../../hdl/library.js';
import { lower } from '../../hdl/lower.js';
import { emitSystemVerilog } from '../../hdl/emit-sv.js';
import { fetchDesignFile } from '../../hdl/design-overlay.js';
import { WordMemory } from '../../core/memory.js';
import { PROFILES } from '../../core/profiles.js';
import { HALT_WORD, ECALL_WORD, EBREAK_WORD, stopKind, unsupportedEcall, decodeMnemonic } from '../../isa/encoding.js';
import { buildDecoders } from '../../uarch/single.js';
import { Predictor, PENALTY } from '../../uarch/pipe.js';
import { PIPE_SIGNALS, PIPE_EXT_SIGNALS } from '../../uarch/signals.js';
import { DESIGN_OPTIONS, DesignMemory, h8 } from './design-single.js';

/** The pipelined designs the view runs, by the id of their `Descriptor.designs` entry: the design file, or for the design with M the overlay
 *  of the base design's file (src/hdl/design-overlay.js: the full design is derived at load, not shipped). */
export const PIPE_DESIGN_FILES = Object.freeze({ 'riscv-pipe': 'content/designs/riscv-pipe.json', 'riscv-pipe-m': 'content/designs/riscv-pipe-m.overlay.json' });
const BASE = new URL('../../../', import.meta.url);

const bit = (v) => (v ? 1 : 0);
const STOP_WORDS = new Set([HALT_WORD, ECALL_WORD, EBREAK_WORD]);
/** The nets the adapter reads besides PIPE_SIGNALS: the valid bit and address in WB, the valid bit in EX, the address the instruction in EX goes on to. */
const EXTRA_NETS = ['valid_wb', 'pc_wb', 'valid_ex', 'pc_redirect_ex'];
const EXT_ZERO = ['fwd_id_a', 'fwd_id_b', 'BranchTaken_id', 'pc_target_id', 'taken_id', 'PCSel_id', 'pc_redirect_id'];
const EXT_NETS = new Set(PIPE_EXT_SIGNALS.filter((d) => !d.extension).map((d) => d.name)); // pc_seq_if: a net of the design

const STATS = { retired: 0, branches: 0, jumps: 0, mispredicts: 0, redirects: 0, loadUse: 0, flushed: 0, stale: 0, firstStaleCycle: -1, firstStalePc: 0, wrongPath: 0, branchStall: 0 };
const NO_ACCESS = Object.freeze({ memAddr: 0, memRmask: 0, memRdata: 0, memWmask: 0, memWdata: 0 });

export class DesignPipeline {
  /**
   * @param {object} netlist the lowered netlist of the design (lower.js)
   * @param {object} design the lowered form-2 design: its `hardware.isa` is the instruction set (required) and its `hardware.tables` are read for
   *   the decoder rows shown; no file and no table of the teaching model is read
   * @param {{historyLimit?: number}} [options] historyLimit as Pipeline's
   */
  constructor(netlist, design, { historyLimit = 100_000 } = {}) {
    const isa = design?.hardware?.isa;
    if (!Array.isArray(isa) || !isa.length) {
      throw new Error('The design declares no instruction set (hardware.isa, the sorted list of the mnemonics it implements), so it cannot be run or compared: add the list to the design.');
    }
    this.dec = buildDecoders(design.hardware.tables);
    this.isa = new Set(isa);
    this.historyLimit = historyLimit;
    this.memsys = null; // ideal memory only
    this.hazard = 'full'; // the design has the complete hazard unit; reduced modes are edits of its tables
    this.early = false;
    this.checks = true;
    this.bp = new Predictor('none', 8);
    this.words = PROFILES.ch08.words;
    this.ev = new Evaluator(netlist);
    for (const net of [...PIPE_SIGNALS.map((d) => d.name), ...EXT_NETS, ...EXTRA_NETS]) {
      try { this.ev.read(net); } catch { throw new Error(`The design has no net ${net}, which the pipelined view reads: it is not a pipelined design of this processor.`); }
    }
    const mem = (name, size) => {
      const h = this.ev.memories.get(name);
      if (!h || h.size !== size) throw new Error(`The design has no memory ${name} of ${size} words.`);
      return h;
    };
    this.imemH = mem('imem', this.words);
    this.dmemH = mem('dm', this.words);
    this.rfH = mem('rf', 32);
    this.imem = new DesignMemory(this.imemH);
    this.dmem = new DesignMemory(this.dmemH);
    this.ev.poke('reset', 0);
    this.ev.poke('clk', 0);
    this.ev.settle();
    this.blank = this.ev.snapshot();
    this.load({ segments: [] });
  }

  /** The cycles lost by a redirect (resolved in EX). */
  get penalty() { return PENALTY; }

  /** Load an assembled program (or {segments}) and reset: the program is written into the instruction and data memories, then the reset sequence runs. */
  load(program) {
    this.program = program;
    this.ev.restore(this.blank);
    for (const [h, exec] of [[this.imemH, true], [this.dmemH, false]]) {
      const wm = new WordMemory(h.size);
      for (const seg of program.segments) if (Boolean(seg.executable) === exec) wm.loadBytes(seg.address, seg.bytes);
      for (let i = 0; i < h.size; i++) h.set(i, wm.words[i]);
    }
    this.ev.poke('reset', 1); this.ev.settle(); this.ev.clock(); this.ev.clock(); this.ev.poke('reset', 0); this.ev.settle(); // reset held for two edges, then released
    this.initial = this.ev.snapshot(); // taken after the program is loaded and the reset sequence has run
    this.reset();
  }

  reset() {
    this.ev.restore(this.initial);
    this.ev.settle();
    this.seqs = { ifid: 0, idex: 0, exmem: 0, memwb: 0 }; // the sequence number held in each pipeline register; 0 is anonymous (a bubble)
    this.ifSeq = 1; // the instruction being fetched
    this.nextSeq = 2;
    this.cycle = 0;
    this.haltPc = null;
    this.halted = false;
    this.error = null;
    this.stats = { ...STATS };
    this.history = []; // state before each edge, newest last
    this.dropped = 0;
    // For the pipeline diagram (WS-F-053): what each stage held in each cycle, and what each seq is. Kept when stepping back, as in the
    // model (stepping forward again repeats the same cycles); cleared by reset.
    this.trace = [];
    this.instances = new Map(); // seq -> {kind: 'instr'|'bubble', pc, instr, wrongPath}
    this.instances.set(1, { kind: 'instr', pc: 0, instr: this.imem.read(0, 4), wrongPath: false });
    this.cache = null;
    this.xCache = null;
    this.shadow = { mem: null, wb: null }; // what the instructions in MEM and WB carry for the retirement record: {pc, pcNext, acc}
    this.retiredCount = 0;
    this.lastRet = null;
  }

  /** The PC register (the fetch address). */
  get pc() { return this.ev.read('pc_if'); }

  /** The registers, as the model's Uint32Array (x0 is always 0). */
  get x() {
    if (!this.xCache) this.xCache = Uint32Array.from({ length: 32 }, (_, i) => this.rfH.get(i));
    return this.xCache;
  }

  /** Every named signal of the current cycle (the netlist's nets), the sequence numbers of the stages and the hazard reasons. */
  evaluate() {
    if (this.cache) return this.cache;
    const s = {};
    for (const d of PIPE_SIGNALS) s[d.name] = this.ev.read(d.name);
    for (const n of EXT_NETS) s[n] = this.ev.read(n);
    // the extension signals of early resolution, as the model gives them without it
    for (const n of EXT_ZERO) s[n] = 0;
    s.cmp_a_id = s.rs1_val_id;
    s.cmp_b_id = s.rs2_val_id;
    const { seqs } = this;
    const m = this.dec.main(s.op_id);
    const ad = this.dec.alu(s.ALUOp_id, (s.op_id >>> 5) & 1, s.funct3_id, s.instr30_id);
    const br = this.dec.branch(s.funct3_ex, { zero: s.zero_ex, lt: s.lt_ex, ltu: s.ltu_ex });
    const lwStall = bit(s.MemRead_ex && s.rd_ex !== 0 && (s.rd_ex === s.rs1_id || s.rd_ex === s.rs2_id)); // the load-use condition, whether or not the design stalls on it
    // what the full hazard unit would give: the value each source of the instruction in EX should have (a load in MEM supplies its data)
    const want = (r, own) => {
      if (r === 0) return own;
      if (s.RegWrite_mem && s.rd_mem === r) return s.MemRead_mem ? s.rdata_mem : s.exres_mem;
      if (s.RegWrite_wb && s.rd_wb === r) return s.result_wb;
      return own;
    };
    const stale = [];
    const wa = want(s.rs1_ex, s.rs1_val_ex);
    if (wa !== s.src_a_ex) stale.push({ reg: s.rs1_ex, got: s.src_a_ex, want: wa, operand: 'a' });
    const wb = want(s.rs2_ex, s.rs2_val_ex);
    if (s.rs2_ex !== s.rs1_ex && wb !== s.fwd_b_ex) stale.push({ reg: s.rs2_ex, got: s.fwd_b_ex, want: wb, operand: 'b' });
    this.cache = {
      signals: s,
      seq: { IF: this.ifSeq, ID: seqs.ifid, EX: seqs.idex, MEM: seqs.exmem, WB: seqs.memwb },
      lwStall,
      brStall: 0, // early resolution only
      stale,
      rows: { main: m.index, alu: ad.index, branch: s.Branch_ex ? br.index : -1, branchId: -1 },
      bp: { indexIf: this.bp.index(s.pc_if), indexEx: this.bp.index(s.pc_ex), indexId: this.bp.index(s.pc_id) },
      halt: stopKind(s.instr_wb, this.rfH.get(17)) !== null,
    };
    return this.cache;
  }

  instance(seq) { return this.instances.get(seq) ?? null; }

  /** What each stage holds in the current cycle, with the hazard outputs (the pipeline-diagram record). */
  record() {
    const c = this.evaluate();
    const s = c.signals;
    return {
      ...c.seq, stall_if: s.stall_if, stall_id: s.stall_id, flush_id: s.flush_id, flush_ex: s.flush_ex,
      PCSel_ex: s.PCSel_ex, PCSel_id: s.PCSel_id, fwd_sel_a: s.fwd_sel_a, fwd_sel_b: s.fwd_sel_b, lwStall: c.lwStall,
      brStall: c.brStall, stale: c.stale.length > 0,
      waitOn: null, // a branch waiting in ID (early resolution) does not occur
      jump: s.Jump_ex, taken: s.BranchTaken_ex,
    };
  }

  /** The diagram record of cycle k: recorded, or the current cycle. */
  recordAt(k) {
    return k === this.cycle ? this.record() : this.trace[k] ?? null;
  }

  /**
   * Apply one clock edge. Returns 'halt' when the halt instruction is in WB (no edge), 'error' (this.error set) when EX holds an instruction the
   * design does not implement or a misaligned lw/sw, otherwise 'step'.
   */
  step() {
    if (this.halted) return 'halt';
    if (this.error) return 'error';
    const c = this.evaluate();
    const s = c.signals;
    if (c.halt) { this.halted = true; return 'halt'; }
    if (s.instr_wb === ECALL_WORD) { this.error = unsupportedEcall('pipelined', this.rfH.get(17)); return 'error'; } // in WB every older instruction has written
    if (s.instr_ex !== 0) {
      const mn = decodeMnemonic(s.instr_ex);
      if ((!mn || !this.isa.has(mn)) && s.instr_ex !== ECALL_WORD && s.instr_ex !== EBREAK_WORD) { // ecall and ebreak are judged in WB
        this.error = `instruction ${h8(s.instr_ex)} at ${h8(s.pc_ex)} is not implemented by the pipelined processor`;
        return 'error';
      }
      if ((mn === 'lw' || mn === 'sw') && (s.alu_y_ex & 3)) {
        this.error = `misaligned 4-byte access at ${h8(s.alu_y_ex)} (instruction ${h8(s.instr_ex)} at ${h8(s.pc_ex)})`;
        return 'error';
      }
    }

    const rec = {
      ifSeq: this.ifSeq, nextSeq: this.nextSeq, seqs: this.seqs, haltPc: this.haltPc, stats: { ...this.stats },
      rd: 0, old: 0, mem: -1, memOld: 0, bpIndex: -1, bpOld: 0,
      ff: this.historyLimit > 0 ? this.ev.snapshot().flipFlops : null, shadow: this.shadow, retiredCount: this.retiredCount, lastRet: this.lastRet,
    };
    this.trace[this.cycle] = this.record();

    if (STOP_WORDS.has(s.instr_ex) && this.haltPc === null) this.haltPc = s.pc_ex;

    // statistics (instructions counted once each; the halt is not counted)
    const st = this.stats;
    const real = (seq, instr) => seq !== 0 && instr !== 0 && !STOP_WORDS.has(instr) && this.instances.get(seq)?.kind === 'instr';
    if (real(c.seq.WB, s.instr_wb)) st.retired += 1;
    if (real(c.seq.EX, s.instr_ex)) {
      if (s.Branch_ex) { st.branches += 1; if (s.BranchTaken_ex !== s.pred_ex) st.mispredicts += 1; }
      if (s.Jump_ex) st.jumps += 1;
      if (s.PCSel_ex) st.redirects += 1;
      if (c.stale.length) {
        if (!st.stale) { st.firstStaleCycle = this.cycle; st.firstStalePc = s.pc_ex; }
        st.stale += 1;
      }
    }
    if (s.stall_if && c.lwStall) st.loadUse += 1;
    else if (s.stall_if) st.branchStall += 1;
    if (s.flush_id && c.seq.IF) st.flushed += 1;
    if (s.flush_ex && !s.stall_id && c.seq.ID) st.flushed += 1;
    // without the flush (a design whose hazard table lost it), the instructions fetched after a redirecting jump or branch execute
    if (s.PCSel_ex && real(c.seq.EX, s.instr_ex)) {
      if (!s.flush_id) st.wrongPath += this.mark(c.seq.IF);
      if (!s.flush_ex) st.wrongPath += this.mark(c.seq.ID);
    }

    // the retirement record: the instruction in WB, with the memory access it made one cycle ago and the address that followed it
    const sh = this.shadow;
    let retire = null;
    if (this.ev.read('valid_wb') === 1 && !STOP_WORDS.has(s.instr_wb)) {
      const we = s.RegWrite_wb && s.rd_wb !== 0;
      retire = { order: this.retiredCount, pc: this.ev.read('pc_wb') >>> 0, insn: s.instr_wb >>> 0, pcNext: (sh.wb?.pcNext ?? 0) >>> 0,
        rd: we ? s.rd_wb : 0, rdWdata: we ? s.result_wb >>> 0 : 0, ...(sh.wb?.acc ?? NO_ACCESS) };
    }
    const acc = s.MemWrite_mem ? { memAddr: s.exres_mem >>> 0, memRmask: 0, memRdata: 0, memWmask: 0b1111, memWdata: s.store_data_mem >>> 0 }
      : s.MemRead_mem ? { memAddr: s.exres_mem >>> 0, memRmask: 0b1111, memRdata: s.rdata_mem >>> 0, memWmask: 0, memWdata: 0 } : NO_ACCESS;
    const nextShadow = { mem: this.ev.read('valid_ex') === 1 ? { pcNext: s.pc_redirect_ex } : null, wb: sh.mem ? { pcNext: sh.mem.pcNext, acc } : null };

    // the clock edge
    if (s.RegWrite_wb && s.rd_wb !== 0) { rec.rd = s.rd_wb; rec.old = this.rfH.get(s.rd_wb); }
    if (s.MemWrite_mem) { rec.mem = s.exres_mem; rec.memOld = this.dmemH.get(this.dmem.index(s.exres_mem)); }
    this.ev.clock();
    this.shadow = nextShadow;
    if (retire) { this.retiredCount += 1; this.lastRet = retire; }
    // the sequence numbers travel with the registers, as in the model
    const seqs = { memwb: c.seq.MEM, exmem: c.seq.EX, idex: c.seq.ID, ifid: this.seqs.ifid };
    if (s.flush_ex) {
      // a load-use bubble gets a row in the pipeline diagram; a flushed instruction keeps its own
      let seq = 0;
      if (s.stall_id) {
        seq = this.nextSeq++;
        this.instances.set(seq, { kind: 'bubble', pc: s.pc_id, instr: 0, wrongPath: false });
      }
      seqs.idex = seq;
    }
    if (s.flush_id) seqs.ifid = 0;
    else if (!s.stall_id) seqs.ifid = c.seq.IF;
    this.seqs = seqs;
    if (!s.stall_if) {
      this.ifSeq = this.nextSeq++;
      if (!this.instances.has(this.ifSeq)) {
        const pc = this.ev.read('pc_if');
        this.instances.set(this.ifSeq, { kind: 'instr', pc, instr: this.imem.read(pc, 4), wrongPath: false });
      }
    }

    this.cycle += 1;
    this.history.push(rec);
    if (this.history.length > this.historyLimit) {
      this.history.splice(0, this.history.length - this.historyLimit);
      this.dropped += 1;
    }
    this.cache = null;
    this.xCache = null;
    return 'step';
  }

  mark(seq) {
    const i = this.instances.get(seq);
    if (!i || i.kind !== 'instr' || i.instr === 0) return 0;
    i.wrongPath = true;
    return 1;
  }

  /** The retirement record of the last instruction retired (null before the first, or after a step back to the start). */
  get lastRetirement() {
    return this.lastRet;
  }

  /** Undo the last clock edge (WS-F-090). Returns false if nothing is left. */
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
    Object.assign(this, { ifSeq: r.ifSeq, nextSeq: r.nextSeq, seqs: r.seqs, haltPc: r.haltPc, stats: r.stats, shadow: r.shadow, retiredCount: r.retiredCount, lastRet: r.lastRet });
    this.cycle -= 1;
    this.cache = null;
    this.xCache = null;
    return true;
  }

  /** What the last edge changed: {rd, mem, ...} or null. */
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

  /** The chapter's 98-word golden dump layout (registers, halt PC, cycles, data words 0-63), from the design's state. */
  golden() {
    const d = Array.from(this.x);
    d.push(this.haltPc ?? 0, this.cycle);
    for (let i = 0; i < 64; i++) d.push(this.dmemH.get(i));
    return d;
  }
}

/**
 * What the view needs of any form-2 pipelined design: {design, netlist, name, create, emit}. The design is lowered here (an error-level
 * problem is thrown, as lower() does). The design workspace's working design runs this way too.
 * @param {object} design a form-2 design with `hardware.isa`
 */
export function designFrom(design) {
  const netlist = lower(design, LIBRARY, DESIGN_OPTIONS);
  return {
    design,
    netlist,
    name: design.hardware?.name ?? 'design',
    create: (_tables, options) => new DesignPipeline(netlist, design, options),
    emit: () => emitSystemVerilog(design, LIBRARY),
  };
}

const loading = new Map();

/**
 * Fetches a shipped design file (a form-2 file: nothing to migrate) and lowers it, once per page and file; resolves to designFrom's.
 * @param {string} entry the id of the design: a key of PIPE_DESIGN_FILES
 * @param {URL | string} [base] the application root (default: found from this module)
 */
export function loadDesign(entry, base = BASE) {
  const file = PIPE_DESIGN_FILES[entry];
  if (!file) return Promise.reject(new Error(`${entry}: not a pipelined design`));
  if (!loading.has(entry)) {
    loading.set(entry, (async () => {
      return designFrom(await fetchDesignFile(file, base));
    })().catch((e) => { loading.delete(entry); throw e; }));
  }
  return loading.get(entry);
}
