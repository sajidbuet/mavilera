// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { H3Run, CAUSES } from './soc.js';
import { H3_SIGNALS } from './signals.js';
const C = 'cpu.core.';
const BUBBLE = Object.freeze({ instr: 0, pc: 0, valid: 0 });
export const CHECKPOINT = 128;
export const CYCLE_LIMIT = 100000;
export class H3Model {
 constructor(netlist, signals = H3_SIGNALS) {
 this.run = new H3Run(netlist);
 this.signals = signals;
 for (const s of signals) this.run.ev.read(s.rtl);
 this.program = null;
 this.clear();
 }
 clear() {
 this.checkpoints = [];
 this.stallsAt = [0]; this.jumpsAt = [0]; this.bubblesAt = [0];
 this.at = [];
 this.events = [];
 this.retiredAt = [0];
 this.error = null;
 this.m = BUBBLE;
 }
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
 get last() { return this.cycle ? this.events[this.cycle - 1] ?? null : null; }
 step() {
 const r = this.run;
 if (r.stop) return 'halt';
 if (r.cycle >= CYCLE_LIMIT) { this.error = `cycle limit ${CYCLE_LIMIT}`; return 'error'; }
 const rd = (n) => r.ev.read(C + n);
 const retire = rd('x_instr_ret') ? 1 : 0;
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
 goTo(k) {
 if (k < 0 || k > this.cycle) return false;
 if (k === this.cycle) return true;
 while (this.checkpoints.length > 1 && this.checkpoints.at(-1).cycle > k) this.checkpoints.pop();
 const c = this.checkpoints.at(-1);
 const r = this.run;
 r.ev.restore(structuredClone(c.ev)); r.ev.settle();
 r.cycle = c.cycle; r.output = c.output.slice(); r.stop = c.stop; r.pendingStop = c.pending; this.m = c.m;
 this.error = null;
 while (r.cycle < k) this.step();
 return true;
 }
 back() { return this.cycle > 0 && this.goTo(this.cycle - 1); }
 evaluate() {
 const ev = this.run.ev;
 const signals = {};
 for (const s of this.signals) signals[s.name] = ev.read(s.rtl);
 signals['view.m_instr'] = this.m.instr; signals['view.m_pc'] = this.m.pc; signals['view.m_valid'] = this.m.valid;
 return { signals };
 }
 stopText() {
 const s = this.run.stop;
 if (!s) return null;
 return s.kind === 'trap' ? `${CAUSES[s.cause] ?? `cause ${s.cause}`}` : s.kind;
 }
 runTo(limit = CYCLE_LIMIT) {
 let r = 'step';
 while (r === 'step' && this.cycle < limit) r = this.step();
 return r;
 }
}
