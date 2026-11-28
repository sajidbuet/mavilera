// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { el } from '../../../ui/dom.js';
import { STRINGS } from '../../../ui/strings.js';
import { infoButton } from '../../../ui/info-button.js';
import { RV32IM_SIGNALS, RV32IM_INFO, binary, meaning } from '../../../uarch/signals.js';
import { PipeView } from './pipe-view.js';
const ENTRY = 'riscv-rv32im';
const REGISTERS = [
 ['IF/ID', ['instr_id', 'pc_id', 'pc_plus4_id']],
 ['ID/EX', ['instr_ex', 'pc_ex', 'pc_plus4_ex', 'rs1_val_ex', 'rs2_val_ex', 'imm_ex', 'rs1_ex', 'rs2_ex', 'rd_ex', 'funct3_ex', 'RegWrite_ex', 'ALUSrc_ex',
 'MemWrite_ex', 'Branch_ex', 'Jump_ex', 'TargetSrc_ex', 'ResultSel_ex', 'ALUCtrl_ex', 'event_ex']],
 ['EX/MEM', ['exres_mem', 'store_data_mem', 'rd_mem', 'RegWrite_mem', 'MemWrite_mem', 'ResultSel_mem', 'event_mem']],
 ['MEM/WB', ['exres_wb', 'rdata_wb', 'rd_wb', 'RegWrite_wb', 'event_wb']],
];
const VALUE_NETS = ['pc_if', 'instr_if', 'pc_plus4_if', 'instr_id', 'rs1_val_id', 'rs2_val_id', 'imm_id', 'src_a_ex', 'fwd_b_ex', 'src_b_ex', 'exres_ex',
 'pc_target_ex', 'exres_mem', 'rdata_mem', 'result_wb'];
export function valueAt(geom) {
 const length = (w) => w.points.reduce((t, p, i) => (i ? t + Math.hypot(p[0] - w.points[i - 1][0], p[1] - w.points[i - 1][1]) : 0), 0);
 const out = {};
 for (const name of VALUE_NETS) {
 const best = geom.wires.filter((w) => w.signal === name).sort((a, b) => length(b) - length(a))[0];
 if (best) out[name] = { wire: best.id };
 }
 return out;
}
export function stagesOf(geom, wires) {
 const xs = ['r1', 'r2', 'r3', 'r4'].map((id) => geom.elements.find((e) => e.id === id)?.at[0] ?? Infinity);
 const names = ['IF', 'ID', 'EX', 'MEM', 'WB'];
 const out = { IF: new Set(), ID: new Set(), EX: new Set(), MEM: new Set(), WB: new Set(), fwd: new Set() };
 for (const w of geom.wires) {
 if (!wires.has(w.id)) continue;
 const [x0] = w.points[0]; const [x1] = w.points.at(-1);
 if (x1 < x0 - 0.5) { out.fwd.add(w.id); continue; }
 out[names[xs.filter((x) => x0 >= x).length]].add(w.id);
 }
 return out;
}
const targets = (T) => {
 const sig = { tab: T.tabSignals };
 const regs = { tab: T.tabRegisters };
 const hz = { tab: T.tabHazards };
 return {
 pc: { panel: 'regs' }, rf: { panel: 'regs' }, imem: { tab: STRINGS.listing }, dm: { tab: STRINGS.single.tabMemory },
 r1: regs, r2: regs, r2_c: regs, r3: regs, r3_c: regs, r4: regs, r4_c: regs,
 fa: hz, fb: hz, hz, stl: hz, rdr: hz, evt: hz, evm: hz, stp: hz, ecx: hz,
 pcm: sig, add4: sig, im: sig, fck: sig, leg: sig, alu_dec: sig, dec: sig, rsel: sig, imm: sig, rca: sig, rcb: sig, gmw: sig, bm: sig, alu: sig, md: sig,
 exm: sig, mdc: sig, bc: sig, xm: sig, tm: sig, tadd: sig, tclr: sig, rdm: sig, ac: sig, sa: sig, mwe: sig, le: sig, rm: sig, rwe: sig,
 };
};
export function rv32imVariant(geom, base) {
 const stubs = new Set(geom.control.map((c) => c.signal));
 return Object.freeze({
 runView: 'rv32i',
 key: 'pips.rv32i',
 file: 'rv32im',
 S: Object.freeze({ ...STRINGS.pipe, ...STRINGS.rv32i, regNever: null }),
 info: RV32IM_INFO,
 signals: RV32IM_SIGNALS,
 names: Object.freeze(RV32IM_SIGNALS.map((s) => s.name)),
 registers: REGISTERS,
 valueAt,
 targets,
 control: (d) => d.kind === 'control' || stubs.has(d.name),
 paths: (s, view) => {
 const d = view.rs?.using ? view.rs.design : base;
 if (!view.model?.ev || typeof d?.activePaths !== 'function') return null;
 const r = d.activePaths(view.model, geom);
 return { wires: r.wires, elements: r.elements, stages: stagesOf(geom, r.wires) };
 },
 options: false,
 ids: 'rvim',
 unavailable: () => null,
 base,
 });
}
export async function loadRv32imContent(base) {
 const [r, mod] = await Promise.all([fetch(new URL('content/geometry/rv32i.json', base)), import('../design-rv32im.js')]);
 if (!r.ok) throw new Error(`content/geometry/rv32i.json: ${r.status}`);
 const [geom, design] = await Promise.all([r.json(), mod.loadDesign(ENTRY, base)]);
 return { geom, tables: null, design };
}
const put = (box, ...kids) => box.replaceChildren(...kids.filter((k) => k !== null && k !== undefined && k !== false));
export class Rv32imView extends PipeView {
 constructor({ geom, design }, opts = {}) {
 super({ geom, tables: null }, { ...opts, designSource: true, design, variant: rv32imVariant(geom, design) });
 }
 makeModel(historyLimit = undefined) {
 if (historyLimit !== 0) this.rs.refresh();
 const design = this.rs.using ? this.rs.design : this.V.base;
 return design.create({ ...(historyLimit === undefined ? {} : { historyLimit }), signals: [...this.V.names] });
 }
 setMemsys() { this.memsys = null; }
 exportModel() {
 const m = this.makeModel(0);
 m.load(this.program ?? { segments: [] });
 const design = this.rs.using ? this.rs.design : this.V.base;
 return { model: m, signals: RV32IM_SIGNALS, module: design.name, retired: (x) => x.stats.retired,
 label: `rv32im, ${this.working ? 'edited design' : 'generated design'}` };
 }
 aboutButton() { return infoButton(this.S.about, this.S.aboutLabel, { glyph: '?' }); }
 note(text, label) { return infoButton([text], this.S[label] ?? this.S.aboutLabel, { glyph: '?' }); }
 modeLine() { return null; }
 predText() { return ''; }
 renderPredictor() { }
 meaning(name, v) {
 const s = this.V.info[name];
 if (s?.codes) return this.S.codes[s.codes][binary(v, s.width)] ?? null;
 return meaning(name, v, this.V.info);
 }
 get describesSignals() { return true; }
 signalText(name) { return this.S.signals[name] ?? ''; }
 caption() { return this.S.caption(`rv32im (${this.working ? 'edited design' : 'generated design'})`, this.model.cycle); }
 renderHazards(c) {
 const S = this.S;
 const s = c.signals;
 const rec = this.model.record();
 const x = (r) => `x${r}`;
 const lines = [];
 if (this.loaded) {
 const user = this.name(c.seq.EX);
 for (const [sel, reg] of [['fwd_sel_a', `rs1 (${x(s.rs1_ex)})`], ['fwd_sel_b', `rs2 (${x(s.rs2_ex)})`]]) {
 if (s[sel]) lines.push(S.fwd(sel, binary(s[sel], 2), reg, user, s[sel] === 2 ? 'MEM' : 'WB', this.name(s[sel] === 2 ? c.seq.MEM : c.seq.WB)));
 }
 if (rec.lwStall) lines.push((s.stall_if ? S.loadUse : S.loadUseMissed)(this.name(c.seq.EX), x(s.rd_ex), this.name(c.seq.ID)));
 if (rec.divStall) lines.push(S.divWait(this.name(c.seq.EX)));
 if (s.PCSel_ex) {
 lines.push(S.redirect(this.name(c.seq.EX), s.Jump_ex ? S.why.jump : S.why.taken));
 const young = [c.seq.IF, c.seq.ID].filter((q) => !this.describe(q).bubble).map((q) => this.name(q));
 if (young.length) lines.push((s.flush_id ? S.flushes : S.noFlush)(young.join(' and ')));
 }
 if (s.valid_wb && s.event_wb === 2) lines.push(S.eventWrite(this.name(c.seq.WB)));
 else if (s.valid_wb && s.event_wb) lines.push(S.eventStop(this.name(c.seq.WB), this.meaning('event_wb', s.event_wb)));
 }
 const out = ['fwd_sel_a', 'fwd_sel_b', 'stall_if', 'stall_id', 'flush_id', 'flush_ex', 'div_stall', 'event_wb'].map((n) => {
 const mm = this.meaning(n, s[n]);
 return el('tr', {}, el('td.mono', { text: n }), el('td.mono', { text: binary(s[n], this.V.info[n].width) }), el('td.mono', { text: mm ?? '' }));
 });
 put(this.hazardsBox,
 el('h3', { text: S.reasonsCaption }),
 lines.length ? el('ul.pp-reasons', {}, lines.map((t) => el('li', { text: t }))) : el('p', { text: this.loaded ? S.nothing : S.noProgram }),
 el('table.listing.sc-table', {}, el('caption', { text: S.unitCaption }),
 el('thead', {}, el('tr', {}, [STRINGS.single.colSignal, STRINGS.single.colCode, STRINGS.single.colMeaning].map((t) => el('th', { text: t })))),
 el('tbody', {}, out)));
 }
 renderCpi() {
 const S = this.S;
 const m = this.model;
 const st = m.stats;
 const n = st.retired;
 const R = S.cpiRows;
 const p = m.penalty;
 const rows = [[R.cycles, m.cycle], [R.n, n], [R.stalls, st.loadUse], [S.cpiDivide, st.divStall], [R.redirects, st.redirects], [R.flushCycles(p), p * st.redirects],
 ...(n ? [[S.cpiMeasured, (m.cycle / n).toFixed(3)]] : [])];
 put(this.cpiBox,
 el('table.listing.sc-table', {}, el('caption', { text: S.cpiCaption }),
 el('tbody', {}, rows.map(([k, v]) => el('tr', {}, el('td', { text: k }), el('td.mono', { text: String(v) }))))),
 n ? null : el('p.note', { text: S.notYet }));
 }
}
