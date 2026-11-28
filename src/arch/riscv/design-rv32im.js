// design-rv32im.js -- the runner of the application's own RV32IM processor (HDL Design Studio DS-3b steps 2 and 5a, roadmap §9.5): the netlist
// lowered from content/designs/riscv-rv32im.json (made by tools/make-design-rv32im.mjs; src/hdl/lower.js) and run by src/hdl/evaluator.js, with
// the adapter that judges the processor's stops and produces its retirement records. It holds no strings and no DOM. Step 5b: the datapath view
// (ui/rv32im-view.js, a variant of ui/pipe-view.js) reads from it the signal record of a cycle, the stage contents of every cycle, the
// statistics, the step back and (for the golden export) `golden()`; src/uarch/signals.js RV32IM_SIGNALS is the dictionary of its signals.
// What the design says and what the adapter does:
//  - The design (profile `rv32im`: RV32I and M, Harvard instruction and data memories of 1,024 words) carries, with each instruction to WB, a 3-bit
//    event (event_wb; EVENT below) and has two inputs, imem_ready and dmem_ready, that stall it (the file header of the generator says how).
//    The adapter drives the two inputs from a schedule (setReady: a function of the cycle number; both 1 when there is none).
//  - Stops are judged in WB, before the clock edge, where every older instruction has written (as design-pipe.js does): `valid_wb` with an event
//    that is a stop (stop_wb): halt (`jal x0, 0`, ebreak, ecall with a7 = 93: stopKind, as the instruction-level simulator), the unsupported
//    ecall (text of unsupportedEcall, with the calls this processor serves: RV32IM_SERVES), an illegal instruction, a misaligned fetch, a
//    misaligned load or store (the texts of the simulator, src/core/iss.js). The stopping instruction is not retired, and no clock edge is
//    applied after the stop.
//  - ecall with a7 = 64 (write) is not a stop: the instruction retires with rd = x10 and the value n = a2, and the adapter, in the cycle the
//    ecall is in WB (every older instruction has written the registers and the data memory, no younger one has), reads fd (x10 before the write
//    lands), the buffer address (x11) and n (x12) from the register file, checks fd as the simulator does (1 or 2, else the simulator's text,
//    a stop) and appends the n bytes of the data memory at a1 to the console output.
//  - Retirement records have the RVFI fields of design-check.js (order, pc, insn, pcNext, rd, rdWdata, memAddr, memRmask, memRdata, memWmask, memWdata, as
//    `issRecord` gives them for the simulator) and `cycle`. The address of the next instruction (the net pc_redirect_ex of the EX cycle)
//    and the memory access (made in the MEM cycle that completes it, not held by dmem_ready) travel beside the pipeline as `shadow`, moved with the
//    pipeline registers (mem_stall holds them as it holds the stages).
// What a view reads (the interface of design-pipe.js DesignPipeline, as far as this processor has it):
//  - evaluate(): the signals of the current cycle, each net read by name (`signals`: the nets the drawing shows, content/geometry/rv32i.json, by
//    default the nets of the design's teaching record, which cover them; the view may pass the exact list: drawnSignals(geometry), option
//    `signals`), the sequence number of the instruction in each stage (`seq`) and what each stage holds (`stages`).
//  - record(), recordAt(k), trace, instance(seq), instances: the pipeline diagram. A sequence number names one instruction through its stay in
//    the pipeline (the numbers move with the pipeline registers, as the enables and clears of the design move the words); 0 is a bubble, and a
//    load-use bubble has a number of its own (kind 'bubble'), as in DesignPipeline. The record of a cycle also gives the hold and flush outputs,
//    mem_stall (the data memory is not ready: IF, ID, EX and MEM hold), divStall (a divide or remainder waits in EX for the sequential divider: IF, ID
//    and EX hold, EX/MEM takes a bubble, MEM and WB go on) and imem_wait (the instruction memory is not ready), the event and stop of the instruction
//    in WB. The trace is kept when stepping back, as in the model (stepping forward again repeats the same cycles); reset clears it.
//  - stats: retired, imemWait, dmemWait, loadUse, redirects, flushed, divStall (cycles in which EX waited for the divider). stop, haltPc, error, errorPc,
//    halted, outputText, retiredCount.
//  - step back (WS-F-090): each step keeps, within `historyLimit` steps (default 100,000; 0 keeps none, as the check wants), the flip-flops before
//    the edge (every one of the netlist's, so the divider's registers, its busy and done flags and the design's div_fin flag too), the register and the data-memory word that the edge wrote (byte-strobed stores included: the word is restored whole), the console
//    output when the step was a console write, the statistics, the sequence numbers, the shadow, the retired count and the last retirement
//    record. back() undoes the last edge; from a stop it first clears the stop (halted or error: the stopping instruction is still in WB).
//    (The console output of a write is undone by removing the bytes the write appended and putting back those it dropped from the front.)
// Loaded on demand with src/hdl/ and the design file (WS-N-011).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { Evaluator } from '../../hdl/evaluator.js';
import { LIBRARY } from '../../hdl/library.js';
import { lower } from '../../hdl/lower.js';
import { emitSystemVerilog } from '../../hdl/emit-sv.js';
import { fetchDesignFile } from '../../hdl/design-overlay.js';
import { designPaths, valuesAhead } from '../../hdl/design-paths.js';
import { WordMemory } from '../../core/memory.js';
import { PROFILES } from '../../core/profiles.js';
import { stopKind, unsupportedEcall, RV32IM_SERVES } from '../../isa/encoding.js';
import { OUTPUT_KEEP } from '../contract.js';
import { DESIGN_OPTIONS, DesignMemory, h8 } from './design-single.js';

/** The design file of the processor, by the id of its entry. */
export const RV32IM_DESIGN_FILES = Object.freeze({ 'riscv-rv32im': 'content/designs/riscv-rv32im.json' });
const BASE = new URL('../../../', import.meta.url);

/** The values of the 3-bit event nets (event_id ... event_wb); the generator writes the same codes. */
export const EVENT = Object.freeze({ none: 0, halt: 1, write: 2, ecall: 3, illegal: 4, ifault: 5, misal: 6 });
/** The processor's name in the text of an unsupported ecall. */
export const PROCESSOR_NAME = 'RV32IM pipelined';
/** The stages, in pipeline order. */
export const STAGES = Object.freeze(['IF', 'ID', 'EX', 'MEM', 'WB']);

const NO_ACCESS = Object.freeze({ memAddr: 0, memRmask: 0, memRdata: 0, memWmask: 0, memWdata: 0 });
/** Every net the adapter reads. */
const NETS = ['pc_if', 'valid_wb', 'pc_wb', 'instr_wb', 'event_wb', 'stop_wb', 'RegWrite_wb', 'rd_wb', 'result_wb', 'exres_wb', 'valid_ex', 'pc_redirect_ex',
  'mem_stall', 'MemWrite_mem', 'MemRead_mem', 'exres_mem', 'store_data_mem', 'instr_mem', 'rdata_mem', 'instr_ex', 'pc_ex', 'stall_if', 'load_use', 'PCSel_ex', 'valid_mem',
  'imem_ready', 'dmem_ready', 'fwd_sel_a', 'fwd_sel_b', 'flush_id', 'flush_ex',
  // step back and the stage contents
  'reg_we', 'mem_we', 'pc_en', 'id_en', 'adv_en', 'clear_id', 'clear_ex', 'stall_id', 'valid_if', 'valid_id', 'pc_id', 'instr_id', 'pc_mem', 'Jump_ex', 'BranchTaken_ex',
  // the divide wait (DS-3b step 6b-2)
  'div_stall', 'clear_mem'];
const STATS = { retired: 0, imemWait: 0, dmemWait: 0, loadUse: 0, redirects: 0, flushed: 0, divStall: 0 };
const sizeOf = (insn) => { const f3 = (insn >>> 12) & 7; return f3 === 2 ? 4 : (f3 & 3) === 1 ? 2 : 1; };

/**
 * The nets a drawing shows: every `signal` of its wires (a bundle is a comma-separated list) and of its control stubs, each once.
 * @param {{wires: {signal: string}[], control: {signal: string}[]}} geometry content/geometry/rv32i.json
 * @returns {string[]}
 */
export function drawnSignals(geometry) {
  return [...new Set([...geometry.wires.flatMap((w) => w.signal.split(',')), ...geometry.control.map((c) => c.signal)])];
}

export class DesignRv32im {
  /**
   * @param {object} netlist the lowered netlist of the design (lower.js)
   * @param {object} design the lowered form-2 design (`hardware.isa` is the instruction set the assembler accepts)
   * @param {{ready?: ((cycle: number) => {imem?: number, dmem?: number}) | null, historyLimit?: number, signals?: string[]}} [options]
   *   ready: the schedule of the two ready inputs; historyLimit: steps that can be undone (as DesignPipeline's); signals: the nets
   *   `evaluate()` reads (default: the nets of the teaching record of the design)
   */
  constructor(netlist, design, { ready = null, historyLimit = 100_000, signals = null } = {}) {
    this.design = design;
    this.isa = new Set(design?.hardware?.isa ?? []);
    this.words = PROFILES.rv32im.words;
    this.historyLimit = historyLimit;
    this.ev = new Evaluator(netlist);
    for (const net of NETS) {
      try { this.ev.read(net); } catch { throw new Error(`The design has no net ${net}, which the RV32IM adapter reads: it is not a design of this processor.`); }
    }
    const readable = (net) => { try { this.ev.read(net); return true; } catch { return false; } };
    if (signals) {
      for (const net of signals) if (!readable(net)) throw new Error(`The design has no net ${net}, which the view asked to read.`);
      this.signalNames = [...new Set(signals)];
    } else {
      const t = design?.teaching;
      this.signalNames = [...new Set(Object.keys(t?.signals ?? {}))].filter(readable);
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
    this.ready = ready;
    this.ev.poke('reset', 0);
    this.ev.poke('clk', 0);
    this.ev.poke('imem_ready', 1);
    this.ev.poke('dmem_ready', 1);
    this.ev.settle();
    this.blank = this.ev.snapshot();
    this.load({ segments: [] });
  }

  /** The schedule of the ready inputs: a function of the cycle number (0 is the first cycle after reset) to {imem, dmem} (1 ready, 0 not; a field left out is 1), or null. */
  setReady(fn) { this.ready = fn; this.invalidate(); }

  invalidate() { this.cache = null; this.evCache = null; this.xCache = null; }

  /** Load an assembled program (or {segments}) and reset: the code goes into the instruction memory, the data into the data memory, then the reset sequence runs. */
  load(program) {
    this.program = program;
    this.ev.restore(this.blank);
    for (const [h, exec] of [[this.imemH, true], [this.dmemH, false]]) {
      const wm = new WordMemory(h.size);
      for (const seg of program.segments) if (Boolean(seg.executable) === exec) wm.loadBytes(seg.address, seg.bytes);
      for (let i = 0; i < h.size; i++) h.set(i, wm.words[i]);
    }
    this.ev.poke('imem_ready', 1); this.ev.poke('dmem_ready', 1);
    this.ev.poke('reset', 1); this.ev.settle(); this.ev.clock(); this.ev.clock(); this.ev.poke('reset', 0); this.ev.settle(); // reset held for two edges, then released
    this.initial = this.ev.snapshot();
    this.reset();
  }

  /** Back to the state after the program was loaded and the reset sequence ran. */
  reset() {
    this.ev.restore(this.initial);
    this.ev.settle();
    this.cycle = 0;
    this.halted = false;
    this.stop = null; // the stop kind: 'halt' | 'ebreak' | 'exit'
    this.haltPc = null;
    this.error = null;
    this.errorPc = null;
    this.stats = { ...STATS };
    this.output = []; // console bytes (ecall write)
    this.outputDropped = 0;
    this.writeUndo = null;
    this.shadow = { mem: null, wb: null }; // what the instructions in MEM and WB carry for the retirement record: {pcNext, acc}
    this.retiredCount = 0;
    this.lastRet = null;
    this.history = []; // state before each edge, newest last
    this.dropped = 0;
    // For the pipeline diagram: the sequence number held in each pipeline register (0 is a bubble), the instruction being fetched, what each cycle
    // held (kept when stepping back; cleared by reset) and what each sequence number is.
    this.seqs = { id: 0, ex: 0, mem: 0, wb: 0 };
    this.ifSeq = 1;
    this.nextSeq = 2;
    this.trace = [];
    this.instances = new Map(); // seq -> {kind: 'instr'|'bubble', pc, instr}
    this.instances.set(1, { kind: 'instr', ...this.fetched(this.ev.read('pc_if')) });
    this.invalidate();
  }

  /** The instruction at a fetch address, as the instance of a sequence number: {pc, instr} (a misaligned address fetches nothing: the word 0). */
  fetched(pc) { return { pc: pc >>> 0, instr: pc & 3 ? 0 : this.imem.read(pc, 4) }; }

  /** The PC register (the fetch address). */
  get pc() { return this.ev.read('pc_if'); }

  /** The cycles a redirect (a taken branch or a jump, resolved in EX) costs: the two instructions behind it are flushed. */
  get penalty() { return 2; }

  /** The state in the layout of the chapters' golden dump (the registers, the halt PC, the cycles, data words 0-63) for the golden export; a dump of this run, not a reference. */
  golden() {
    const d = Array.from(this.x);
    d.push(this.haltPc ?? 0, this.cycle);
    for (let i = 0; i < 64; i++) d.push(this.dmemH.get(i));
    return d;
  }

  /** The registers (x0 is always 0). */
  get x() {
    if (!this.xCache) this.xCache = Uint32Array.from({ length: 32 }, (_, i) => this.rfH.get(i));
    return this.xCache;
  }

  /** The words of the data memory. */
  get dataWords() { return this.dmem.words; }

  /** The console output as text (the bytes as Latin-1 characters). */
  get outputText() { return String.fromCharCode(...this.output); }

  /** The retirement record of the last instruction retired (null before the first, or after a step back to the start). */
  get lastRetirement() { return this.lastRet; }

  /** What the last edge changed (the record of the step: the flip-flops before it, the register and data-memory word it wrote), or null. */
  get last() { return this.history.length ? this.history[this.history.length - 1] : null; }

  /** Applies the ready schedule to the inputs for the current cycle and reads the nets of the cycle (cached until the next edge or schedule change). */
  signals() {
    if (this.cache) return this.cache;
    const r = this.ready ? this.ready(this.cycle) ?? {} : {};
    this.ev.poke('imem_ready', r.imem === 0 ? 0 : 1);
    this.ev.poke('dmem_ready', r.dmem === 0 ? 0 : 1);
    this.ev.settle();
    const s = {};
    for (const n of NETS) s[n] = this.ev.read(n);
    this.cache = s;
    return s;
  }

  /** What each stage holds in the current cycle: {valid, pc, instr}. IF holds the word at the fetch address (valid is the net valid_if: 0 while the memory is not ready). */
  stagesOf(s) {
    return {
      IF: { valid: s.valid_if, ...this.fetched(s.pc_if) },
      ID: { valid: s.valid_id, pc: s.pc_id, instr: s.instr_id },
      EX: { valid: s.valid_ex, pc: s.pc_ex, instr: s.instr_ex },
      MEM: { valid: s.valid_mem, pc: s.pc_mem, instr: s.instr_mem },
      WB: { valid: s.valid_wb, pc: s.pc_wb, instr: s.instr_wb },
    };
  }

  /** The sequence number of the instruction in each stage: {IF, ID, EX, MEM, WB}. */
  get seq() { return { IF: this.ifSeq, ID: this.seqs.id, EX: this.seqs.ex, MEM: this.seqs.mem, WB: this.seqs.wb }; }

  /** The current cycle for a view: {signals: {name: value} (the drawn nets), seq, stages}. */
  evaluate() {
    if (this.evCache) return this.evCache;
    const s = this.signals();
    const sig = {};
    for (const n of this.signalNames) sig[n] = this.ev.read(n);
    this.evCache = { signals: sig, seq: this.seq, stages: this.stagesOf(s) };
    return this.evCache;
  }

  /** What each stage holds in the current cycle, with the hazard outputs (the pipeline-diagram record; the fields of DesignPipeline's, and the stalls and stops of this processor). */
  record() {
    const s = this.signals();
    return {
      ...this.seq, stages: this.stagesOf(s), stall_if: s.stall_if, stall_id: s.stall_id, flush_id: s.flush_id, flush_ex: s.flush_ex,
      PCSel_ex: s.PCSel_ex, fwd_sel_a: s.fwd_sel_a, fwd_sel_b: s.fwd_sel_b, lwStall: s.load_use,
      mem_stall: s.mem_stall, divStall: s.div_stall, imem_wait: s.imem_ready === 0 ? 1 : 0, event: s.event_wb, stop: s.stop_wb,
      jump: s.Jump_ex, taken: s.BranchTaken_ex,
    };
  }

  /** The instance of a sequence number: {kind, pc, instr}, or null. */
  instance(seq) { return this.instances.get(seq) ?? null; }

  /** The diagram record of cycle k: recorded, or the current cycle. */
  recordAt(k) { return k === this.cycle ? this.record() : this.trace[k] ?? null; }

  /** The text the adapter gives for a stop event of the instruction in WB (the simulator's, src/core/iss.js; the ecall's is named for this processor). */
  stopMessage(event, s) {
    const pc = s.pc_wb; const insn = s.instr_wb;
    switch (event) {
      case EVENT.ecall: return unsupportedEcall(PROCESSOR_NAME, this.rfH.get(17), RV32IM_SERVES);
      case EVENT.illegal: return `unsupported instruction ${h8(insn)} at ${h8(pc)}`;
      case EVENT.ifault: return `misaligned instruction fetch at ${h8(pc)}`;
      default: return `misaligned ${sizeOf(insn)}-byte access at ${h8(s.exres_wb)} (instruction ${h8(insn)} at ${h8(pc)})`; // EVENT.misal
    }
  }

  /** The byte at a byte address of the data memory (the address wraps, as the memory does). */
  dataByte(addr) { return this.dmem.readByte(addr >>> 0); }

  /** ecall with a7 = 64 in WB: the console write. Returns the simulator's error text, or null. */
  consoleWrite() {
    const fd = this.rfH.get(10); const buf = this.rfH.get(11); const n = this.rfH.get(12);
    if (fd !== 1 && fd !== 2) return `write to unsupported file descriptor ${fd}`;
    for (let k = 0; k < n; k++) this.output.push(this.dataByte((buf + k) >>> 0));
    let cut = null;
    if (this.output.length > 2 * OUTPUT_KEEP) { // keep the newest, as the simulator does
      const drop = this.output.length - OUTPUT_KEEP;
      cut = this.output.splice(0, drop);
      this.outputDropped += drop;
    }
    this.writeUndo = { n, cut }; // what back() needs: the count appended and the bytes dropped from the front
    return null;
  }

  /**
   * Apply one clock edge. Returns 'halt' when the stopping instruction is in WB (no edge), 'error' (this.error set) when the instruction in WB
   * carries an error event or the console write has a bad file descriptor (no edge), otherwise 'step'.
   */
  step() {
    if (this.halted) return 'halt';
    if (this.error) return 'error';
    const s = this.signals();
    const valid = s.valid_wb === 1;
    const event = s.event_wb;
    if (valid && event !== EVENT.none && event !== EVENT.write) {
      this.errorPc = s.pc_wb;
      if (event === EVENT.halt) {
        this.halted = true;
        this.stop = stopKind(s.instr_wb, 93) ?? 'halt';
        this.haltPc = s.pc_wb;
        return 'halt';
      }
      this.error = this.stopMessage(event, s);
      return 'error';
    }

    // what a step back needs, taken before anything of this step changes (a step that stops has no edge and keeps nothing)
    const keep = this.historyLimit > 0;
    const rec = keep ? {
      ff: this.ev.snapshot().flipFlops, seqs: this.seqs, ifSeq: this.ifSeq, nextSeq: this.nextSeq, stats: { ...this.stats }, shadow: this.shadow,
      retiredCount: this.retiredCount, lastRet: this.lastRet, rd: -1, old: 0, mem: -1, memOld: 0, write: null, outDropped: this.outputDropped,
    } : null;

    if (valid && event === EVENT.write) {
      const bad = this.consoleWrite();
      if (bad) { this.error = bad; this.errorPc = s.pc_wb; return 'error'; }
      if (keep) rec.write = this.writeUndo;
    }
    this.trace[this.cycle] = this.record();

    // the retirement record: the instruction in WB, with the memory access it made and the address that followed it
    const sh = this.shadow;
    let retire = null;
    if (valid) {
      const we = s.RegWrite_wb === 1 && s.rd_wb !== 0;
      retire = { order: this.retiredCount, pc: s.pc_wb >>> 0, insn: s.instr_wb >>> 0, pcNext: (sh.wb?.pcNext ?? 0) >>> 0, rd: we ? s.rd_wb : 0, rdWdata: we ? s.result_wb >>> 0 : 0,
        ...(sh.wb?.acc ?? NO_ACCESS), cycle: this.cycle };
    }
    // what moves with the pipeline registers at this edge (the stages hold while mem_stall is 1; while a divide waits in EX, EX/MEM takes a bubble and MEM goes on to WB)
    let nextShadow;
    if (s.mem_stall) nextShadow = { mem: sh.mem, wb: null };
    else {
      let acc = NO_ACCESS;
      if (s.MemWrite_mem || s.MemRead_mem) {
        const size = sizeOf(s.instr_mem); const addr = s.exres_mem >>> 0;
        const mask = ((1 << size) - 1) << (addr & 3);
        acc = s.MemWrite_mem
          ? { memAddr: addr, memRmask: 0, memRdata: 0, memWmask: mask, memWdata: (size === 4 ? s.store_data_mem : s.store_data_mem & ((1 << (8 * size)) - 1)) >>> 0 }
          : { memAddr: addr, memRmask: mask, memRdata: s.rdata_mem >>> 0, memWmask: 0, memWdata: 0 };
      }
      nextShadow = { mem: s.valid_ex === 1 && !s.clear_mem ? { pcNext: s.pc_redirect_ex } : null, wb: sh.mem ? { pcNext: sh.mem.pcNext, acc } : null };
    }

    const st = this.stats;
    if (retire) st.retired += 1;
    if (s.imem_ready === 0) st.imemWait += 1;
    if (s.mem_stall) st.dmemWait += 1;
    if (s.div_stall) st.divStall += 1;
    if (s.stall_if && s.load_use) st.loadUse += 1;
    if (s.PCSel_ex && s.valid_ex && s.adv_en) st.redirects += 1; // a redirect takes effect when EX is not held (by the data memory or a divide)
    if (s.adv_en) st.flushed += s.flush_id + s.flush_ex;

    // the words the edge writes (undone by back())
    if (keep) {
      if (s.reg_we) { rec.rd = s.rd_wb; rec.old = this.rfH.get(s.rd_wb); }
      if (s.mem_we) { rec.mem = this.dmem.index(s.exres_mem); rec.memOld = this.dmemH.get(rec.mem); }
    }

    // the sequence numbers travel with the registers, as the enables and clears of the design move the words
    const q = this.seqs;
    const seqs = { wb: s.mem_stall ? 0 : q.mem, mem: s.clear_mem ? 0 : s.adv_en ? q.ex : q.mem, ex: q.ex, id: q.id };
    if (s.clear_ex) { // a load-use bubble gets a row in the pipeline diagram; a flushed instruction keeps its own
      let seq = 0;
      if (s.stall_id) {
        seq = this.nextSeq++;
        this.instances.set(seq, { kind: 'bubble', pc: s.pc_id >>> 0, instr: 0 });
      }
      seqs.ex = seq;
    } else if (s.adv_en) seqs.ex = q.id;
    if (s.clear_id) seqs.id = 0;
    else if (s.id_en) seqs.id = s.valid_if ? this.ifSeq : 0;
    const fetchedNow = Boolean(s.pc_en) || (s.id_en && s.valid_if && !s.clear_id); // the instruction in IF has gone on or the PC has moved: the next fetch is a new one

    this.ev.clock();
    this.shadow = nextShadow;
    if (retire) { this.retiredCount += 1; this.lastRet = retire; }
    this.seqs = seqs;
    if (fetchedNow) {
      this.ifSeq = this.nextSeq++;
      if (!this.instances.has(this.ifSeq)) this.instances.set(this.ifSeq, { kind: 'instr', ...this.fetched(this.ev.read('pc_if')) });
    }
    this.cycle += 1;
    if (keep) {
      this.history.push(rec);
      if (this.history.length > this.historyLimit) {
        this.history.splice(0, this.history.length - this.historyLimit);
        this.dropped += 1;
      }
    } else this.dropped += 1;
    this.invalidate();
    return 'step';
  }

  /** Undo the last clock edge (WS-F-090). Returns false if nothing is left. From a stop, only the stop is cleared. */
  back() {
    if (this.error || this.halted) {
      this.error = null; this.halted = false; this.stop = null; this.haltPc = null; this.errorPc = null;
      this.invalidate();
      return true;
    }
    const r = this.history.pop();
    if (!r) return false;
    if (r.mem >= 0) this.dmemH.set(r.mem, r.memOld);
    if (r.rd >= 0) this.rfH.set(r.rd, r.old);
    const state = this.ev.snapshot();
    state.flipFlops = r.ff;
    this.ev.restore(state);
    this.ev.settle();
    Object.assign(this, { seqs: r.seqs, ifSeq: r.ifSeq, nextSeq: r.nextSeq, stats: r.stats, shadow: r.shadow, retiredCount: r.retiredCount, lastRet: r.lastRet });
    if (r.write) { // undo the console write: the bytes dropped from the front come back, then the bytes it appended leave (the dropped ones may include some of them)
      const full = r.write.cut ? r.write.cut.concat(this.output) : this.output;
      full.length -= r.write.n;
      this.output = full;
    }
    this.outputDropped = r.outDropped;
    this.cycle -= 1;
    this.invalidate();
    return true;
  }

  /** Run to a stop; throws after `limit` cycles. Returns the stop reason ('halt' or 'error'). `onRetire(record)` is called for each instruction retired. */
  run(limit = 100_000, onRetire = null) {
    for (;;) {
      if (this.cycle >= limit) throw new Error(`no stop within ${limit} cycles`);
      const before = this.lastRet;
      const r = this.step();
      if (onRetire && this.lastRet !== before) onRetire(this.lastRet);
      if (r !== 'step') return r;
    }
  }
}

/**
 * What a view needs of the design: {design, netlist, name, create, emit}. The design is lowered here (an error-level problem is thrown, as lower() does).
 * @param {object} design a form-2 design of this processor (`hardware.isa`)
 */
export function designFrom(design) {
  const netlist = lower(design, LIBRARY, DESIGN_OPTIONS);
  const netNames = design.hardware.nets.map((n) => n.name);
  let pathGeom = null; let pathModel = null;
  return {
    design,
    netlist,
    name: design.hardware?.name ?? 'design',
    create: (options) => new DesignRv32im(netlist, design, options),
    emit: () => emitSystemVerilog(design, LIBRARY),
    // DS-4 step 3: the connections of the drawing the current cycle uses, derived from the design (src/hdl/design-paths.js) with a
    // look-ahead of six cycles (a pipeline register's field counts when the instruction goes on to use it)
    activePaths(model, geom) {
      if (pathGeom !== geom) { pathGeom = geom; pathModel = designPaths(design, LIBRARY, geom); }
      return pathModel.activeAhead(valuesAhead(model.ev, netNames, 6));
    },
  };
}

const loading = new Map();

/**
 * Fetches the shipped design file and lowers it, once per page and file; resolves to designFrom's.
 * @param {string} [entry] the id of the design: a key of RV32IM_DESIGN_FILES
 * @param {URL | string} [base] the application root (default: found from this module)
 * @param {Function} [fetchFn] the `fetch` to use (default the global one; the tests pass one over the file system)
 */
export function loadDesign(entry = 'riscv-rv32im', base = BASE, fetchFn = undefined) {
  const file = RV32IM_DESIGN_FILES[entry];
  if (!file) return Promise.reject(new Error(`${entry}: not the RV32IM design`));
  const key = fetchFn ? null : entry;
  if (key === null || !loading.has(key)) {
    const p = (async () => designFrom(await fetchDesignFile(file, base, fetchFn)))();
    if (key === null) return p;
    loading.set(key, p.catch((e) => { loading.delete(key); throw e; }));
  }
  return loading.get(key);
}
