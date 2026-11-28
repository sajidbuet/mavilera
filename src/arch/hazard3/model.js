// model.js -- the three-stage view's cycle model (HDL Design Studio DS-7 step 3; decisions F2, G1 of 2026-11-26): Hazard3 in h3_soc on
// the evaluator (soc.js H3Run), clock cycle by clock cycle, with step back, the signals of the view's signal map (signals.js) in each
// cycle, and the export model's protocol the waveform panel and the VCD export use (step() returns 'step' while it runs, evaluate().signals).
// Step back restores the newest checkpoint at or before the cycle wanted and runs forwards to it: a checkpoint (the evaluator's snapshot,
// which copies the 32 KiB SRAM) every CHECKPOINT cycles keeps the memory small; the replay of at most CHECKPOINT - 1 cycles is
// deterministic, as the system has no input but the reset. No DOM.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { H3Run, CAUSES } from './soc.js';
import { H3_SIGNALS } from './signals.js';

const C = 'cpu.core.';
const BUBBLE = Object.freeze({ instr: 0, pc: 0, valid: 0 });

export const CHECKPOINT = 128;
/** The most cycles one run of the view goes (the Imported RTL panel's limit, src/hdl/imported.js). */
export const CYCLE_LIMIT = 100000;

export class H3Model {
  /**
   * @param {object} netlist the pack's netlist (h3_soc, the nets of signals.js kept)
   * @param {{name: string, rtl: string}[]} [signals] the nets read every cycle (default: the view's map)
   */
  constructor(netlist, signals = H3_SIGNALS) {
    this.run = new H3Run(netlist);
    this.signals = signals;
    for (const s of signals) this.run.ev.read(s.rtl); // every net of the map exists (else: thrown here, naming it)
    this.program = null;
    this.clear();
  }

  clear() {
    this.checkpoints = [];
    // per cycle, as prefix counts before cycle k: X stall cycles, jumps taken, empty X cycles
    this.stallsAt = [0]; this.jumpsAt = [0]; this.bubblesAt = [0];
    this.at = []; // per cycle: {x: {pc, instr} | null, m: {pc, instr, valid}, fetch: address | null}, for the stage-by-cycle table
    this.events = []; // per cycle: the H3Run event of that cycle (register write, store, console byte)
    this.retiredAt = [0]; // instructions retired before each cycle (retiredAt[k]: before cycle k)
    this.error = null;
    this.m = BUBBLE; // the instruction in M, as the view derives it (signals.js)
  }

  /** Writes the program into the SRAM and resets; null clears the model. */
  load(program) {
    this.program = program;
    this.clear();
    if (program) this.run.load(program); else this.run.reset();
    this.checkpoint();
  }

  reset() { this.load(this.program); }

  checkpoint() {
    const r = this.run;
    this.checkpoints.push({ cycle: r.cycle, ev: r.ev.snapshot(), output: r.output.slice(), stop: r.stop, pending: r.pendingStop, m: this.m });
  }

  get cycle() { return this.run.cycle; }

  get halted() { return Boolean(this.run.stop); }

  get stop() { return this.run.stop; }

  get x() { return this.run.x; }

  get output() { return this.run.output; }

  get retired() { return this.retiredAt[this.cycle] ?? 0; }

  /** The event of the cycle that ended last (null at the reset). */
  get last() { return this.cycle ? this.events[this.cycle - 1] ?? null : null; }

  /** One clock cycle: 'step', 'halt' (the cycle that ended the run), or 'error' (the cycle limit). */
  step() {
    const r = this.run;
    if (r.stop) return 'halt';
    if (r.cycle >= CYCLE_LIMIT) { this.error = `cycle limit ${CYCLE_LIMIT}`; return 'error'; }
    const rd = (n) => r.ev.read(C + n);
    const retire = rd('x_instr_ret') ? 1 : 0;
    // M after the edge, by the rule of Hazard3's formal monitor (hazard3_rvfi_monitor.vh rvfm_m_valid; signals.js)
    const m = !rd('x_stall') ? { instr: rd('fd_cir'), pc: rd('d_pc'), valid: rd('df_cir_use') && !(rd('m_trap_enter_vld') && rd('m_trap_enter_rdy')) ? 1 : 0 }
      : !rd('m_stall') ? BUBBLE : this.m;
    const k = r.cycle;
    const starved = rd('d_starved');
    this.at[k] = { x: starved ? null : { pc: rd('d_pc'), instr: rd('fd_cir') }, m: this.m, fetch: rd('bus_aph_req_i') ? rd('bus_haddr_i') : null };
    this.stallsAt[k + 1] = this.stallsAt[k] + (rd('x_stall') && !starved ? 1 : 0);
    this.jumpsAt[k + 1] = this.jumpsAt[k] + (rd('f_jump_now') ? 1 : 0);
    this.bubblesAt[k + 1] = this.bubblesAt[k] + (starved ? 1 : 0);
    const e = r.step();
    this.m = m;
    this.events[r.cycle - 1] = e;
    this.retiredAt[r.cycle] = this.retiredAt[r.cycle - 1] + retire;
    if (r.cycle % CHECKPOINT === 0 && this.checkpoints.at(-1).cycle < r.cycle) this.checkpoint();
    return r.stop ? 'halt' : 'step';
  }

  /** Back to cycle `k` (0 .. the present cycle): the newest checkpoint at or before it, then forwards. */
  goTo(k) {
    if (k < 0 || k > this.cycle) return false;
    if (k === this.cycle) return true;
    while (this.checkpoints.length > 1 && this.checkpoints.at(-1).cycle > k) this.checkpoints.pop();
    const c = this.checkpoints.at(-1);
    const r = this.run;
    r.ev.restore(structuredClone(c.ev)); r.ev.settle(); // a copy: the evaluator keeps what it restores
    r.cycle = c.cycle; r.output = c.output.slice(); r.stop = c.stop; r.pendingStop = c.pending; this.m = c.m;
    this.error = null;
    while (r.cycle < k) this.step();
    return true;
  }

  /** One cycle back; false at the reset. */
  back() { return this.cycle > 0 && this.goTo(this.cycle - 1); }

  /** The values of the signal map in the present cycle (settled before the next edge): {signals: {name: value}}. */
  evaluate() {
    const ev = this.run.ev;
    const signals = {};
    for (const s of this.signals) signals[s.name] = ev.read(s.rtl);
    signals['view.m_instr'] = this.m.instr; signals['view.m_pc'] = this.m.pc; signals['view.m_valid'] = this.m.valid;
    return { signals };
  }

  /** The stop in words: null while running. */
  stopText() {
    const s = this.run.stop;
    if (!s) return null;
    return s.kind === 'trap' ? `${CAUSES[s.cause] ?? `cause ${s.cause}`}` : s.kind;
  }

  /** As the RISC-V export models: run to a stop or `limit` cycles; returns 'halt' or 'step' (cut) or 'error'. */
  runTo(limit = CYCLE_LIMIT) {
    let r = 'step';
    while (r === 'step' && this.cycle < limit) r = this.step();
    return r;
  }
}
