// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { el, hex8, download, store, menu } from '../../../ui/dom.js';
import { STRINGS } from '../../../ui/strings.js';
import { DatapathView, flowControl, flowOrder } from '../../../ui/datapath.js';
import { Pipeline, HAZARD_MODES, PREDICTORS } from '../../../uarch/pipe.js';
import { pipePaths } from '../../../uarch/pipe-paths.js';
import { PIPE_SIGNALS, PIPE_EXT_SIGNALS, SIGNAL_INFO, binary, meaning } from '../../../uarch/signals.js';
import { HALT_WORD, decodeMnemonic } from '../../../isa/encoding.js';
import { disassemble } from '../../../asm/disassembler.js';
import { STAGES, STOP_EVENTS, pipeEvents, hazardSummary, predictionStats, cpiParts, diagramRows, foldRows, foldColumns } from '../../../uarch/pipe-summary.js';
import { designUnavailable } from '../design-source.js';
import { RunSource } from './run-source.js';
import { archUrl } from '../../../shell/platform-archs.js';
const S = STRINGS.pipe;
const WINDOW = 20;
const ENTRIES = [2, 4, 8, 16, 32, 64];
const VALUE_AT = {
 pc_if: { wire: 'pc_r1' }, instr_if: { wire: 'imem_r1' }, pc_plus4_if: { wire: 'pc4_pcm' },
 instr_id: { wire: 'ins_c' }, rs1_val_id: { wire: 'rd1_r2' }, rs2_val_id: { wire: 'rd2_r2' }, imm_id: { wire: 'imm_r2' },
 src_a_ex: { wire: 'fa_alu' }, fwd_b_ex: { wire: 'store_r3' }, src_b_ex: { wire: 'bm_alu' }, exres_ex: { wire: 'xm_r3' },
 pc_target_ex: { wire: 'tgt_pcm' }, exres_mem: { wire: 'exres_r4' }, rdata_mem: { wire: 'dm_r4' }, result_wb: { wire: 'result_rf' },
};
const REGISTERS = [
 ['IF/ID', ['instr_id', 'pc_id', 'pc_plus4_id', 'pred_id']],
 ['ID/EX', ['instr_ex', 'pc_ex', 'pc_plus4_ex', 'rs1_val_ex', 'rs2_val_ex', 'imm_ex', 'rs1_ex', 'rs2_ex', 'rd_ex', 'funct3_ex',
 'pred_ex', 'RegWrite_ex', 'ALUSrc_ex', 'MemWrite_ex', 'Branch_ex', 'Jump_ex', 'TargetSrc_ex', 'ResultSel_ex', 'ALUCtrl_ex']],
 ['EX/MEM', ['instr_mem', 'exres_mem', 'store_data_mem', 'rd_mem', 'RegWrite_mem', 'MemWrite_mem', 'ResultSel_mem']],
 ['MEM/WB', ['instr_wb', 'exres_wb', 'rdata_wb', 'rd_wb', 'RegWrite_wb', 'ResultSel_wb']],
];
export const CH08 = Object.freeze({
 runView: 'pipe',
 key: 'pips.pipe',
 file: 'ch08',
 S,
 info: SIGNAL_INFO,
 signals: Object.freeze([...PIPE_SIGNALS, ...PIPE_EXT_SIGNALS]),
 registers: REGISTERS,
 valueAt: () => VALUE_AT,
 targets: (T) => {
 const sig = { tab: T.tabSignals };
 const regs = { tab: T.tabRegisters };
 const hz = { tab: T.tabHazards };
 const pred = { tab: T.tabPredictor };
 return {
 pc: { panel: 'regs' }, rf: { panel: 'regs' }, imem: { tab: STRINGS.listing }, dm: { tab: STRINGS.single.tabMemory },
 r1: regs, r2: regs, r3: regs, r4: regs, fa: hz, fb: hz, bc: hz, immb: pred, padd: pred, pm: pred,
 dec: sig, alu: sig, bm: sig, tm: sig, tadd: sig, xm: sig, rm: sig, imm: sig, add4: sig, pcm: sig,
 };
 },
 control: (d) => d.kind === 'control',
 paths: (s, view) => pipePaths(s, { predictor: view.options.predictor !== 'none', early: view.early }),
 options: true,
 ids: null,
});
export async function loadPipeContent(base) {
 const get = async (p) => {
 const r = await fetch(new URL(p, base));
 if (!r.ok) throw new Error(`${p}: ${r.status}`);
 return r.json();
 };
 const [geom, tables] = await Promise.all([get('content/geometry/ch08.json'), get('content/data/ch06-tables.json')]);
 return { geom, tables };
}
const signed = (v) => String(v | 0).replace('-', '−');
const short = (v) => (v >>> 0 < 0x10000 ? `0x${v.toString(16).padStart(4, '0')}` : hex8(v));
const put = (box, ...kids) => box.replaceChildren(...kids.filter((k) => k !== null && k !== undefined && k !== false));
const fix = (v, d = 3) => (Number.isFinite(v) ? v.toFixed(d) : '—');
function stageBands(geom) {
 const x = (id) => geom.elements.find((e) => e.id === id)?.at[0];
 return [['r1', 'r2'], ['r3', 'r4']].map(([a, b]) => ({ left: x(a), right: x(b) })).filter((b) => b.left !== undefined && b.right !== undefined);
}
function hazard3Url() {
 const where = { protocol: location.protocol, href: location.href, release: !!document.querySelector('meta[name="risc-vista-edition"][content="release"]') };
 return archUrl('hazard3', where);
}
export class PipeView {
 constructor({ geom, tables }, { onGoTo = () => {}, designSource = false, onSource = null, onEntry = null, message = null, variant = CH08, design = null } = {}) {
 Object.assign(this, { geom, tables, onGoTo });
 const V = variant;
 const S = V.S;
 this.V = V;
 this.S = S;
 const saved = (k, list, d) => { const v = store.get(k); return list.includes(v) ? v : d; };
 this.options = V.options ? {
 hazard: saved(`${V.key}.hazard`, HAZARD_MODES, 'full'),
 predictor: saved(`${V.key}.predictor`, PREDICTORS, 'none'),
 entries: Number(saved(`${V.key}.entries`, ENTRIES.map(String), '8')),
 resolution: saved(`${V.key}.resolution`, ['ex', 'id'], 'ex'),
 } : { hazard: 'full', predictor: 'none', entries: 8, resolution: 'ex' };
 this.rs = designSource ? new RunSource({ view: V.runView, onSource, onEntry, message, design,
 unavailable: () => (V.unavailable ? V.unavailable(this) : designUnavailable({ view: 'pipe', memsys: this.memsys, predictor: this.options.predictor !== 'none',
 early: this.early, hazard: this.options.hazard !== 'full' })),
 apply: () => { this.model = this.makeModel(); this.syncControls(); this.load(this.program); } }) : null;
 this.model = this.makeModel();
 this.flow = flowControl();
 this.flowCycle = -1;
 this.program = null;
 this.loaded = false;
 this.decimal = false;
 this.diagStart = null;
 this.fold = store.get(`${V.key}.fold`) === '1';
 this.stopOn = new Set((store.get(`${V.key}.stop`) ?? '').split(',').filter((k) => STOP_EVENTS.includes(k)));
 this.summary = null;
 this.dp = new DatapathView(geom, { title: S.diagramTitle, description: geom.alt, valueAt: V.valueAt(geom), labelBounds: true, nearColours: true,
 info: V.info, bands: stageBands(geom), ...(V.ids ? { ids: V.ids } : {}) });
 const check = (label, on) => el('label.toggle', {}, el('input', { type: 'checkbox', onchange: (e) => on(e.target.checked) }), ` ${label}`);
 this.selects = {};
 const select = (label, key, values, names, title = null) => el('label.toggle', { title }, `${label} `, this.selects[key] = el('select', {
 'aria-label': label,
 onchange: (e) => this.setOption(key, key === 'entries' ? Number(e.target.value) : e.target.value),
 }, values.map((v) => el('option', { value: v, text: names ? names[v] : String(v), selected: String(this.options[key]) === String(v) }))));
 if (V.options) {
 this.entriesSel = select(S.entries, 'entries', ENTRIES);
 this.hazardSel = select(S.hazard, 'hazard', ['full', 'stall', 'memwb', 'mem', 'none'], S.hazards, S.hazardTitle);
 this.extBanner = el('p.pp-ext', { text: S.extBanner, title: S.extBanner, role: 'note' });
 }
 this.syncControls();
 this.status = el('span.dp-status.mono', { role: 'status', 'aria-live': 'polite' });
 this.headerTools = menu(S.display,
 V.paths ? this.flow.root : null,
 V.paths ? this.dp.marchToggle : null,
 this.dp.colourToggle,
 check(STRINGS.single.showAll, (on) => this.dp.setShowAll(on)),
 check(STRINGS.single.decimal, (on) => { this.decimal = on; this.render(); }),
 el('button', { type: 'button', text: S.exportSvg, onclick: () => this.exportSvg() }),
 el('button', { type: 'button', text: S.exportPng, onclick: () => this.exportPng() }),
 this.rs ? el('button', { type: 'button', text: STRINGS.single.exportSv, onclick: () => this.rs.exportSv() }) : null);
 this.strip = el('div.pp-strip', { role: 'group', 'aria-label': S.stripLabel });
 const stopBox = (k) => el('label.toggle', {}, el('input', { type: 'checkbox', checked: this.stopOn.has(k), onchange: (e) => {
 if (e.target.checked) this.stopOn.add(k); else this.stopOn.delete(k);
 store.set(`${V.key}.stop`, [...this.stopOn].join(','));
 this.showStopCount();
 } }), ` ${S.stopEvents[k]}`);
 this.stopMenu = menu(S.stopOn, el('p.note', { text: S.stopOnTitle }), ...STOP_EVENTS.map(stopBox));
 this.stopMenu.title = S.stopOnTitle;
 this.showStopCount();
 this.root = el('div.col', {},
 el('div.panel-tools.pp-tools', {},
 ...(V.options ? [this.hazardSel,
 select(S.resolution, 'resolution', ['ex', 'id'], S.resolutions, S.resolutionTitle),
 select(S.predictor, 'predictor', PREDICTORS, S.predictors),
 this.entriesSel] : []),
 this.stopMenu,
 this.rs?.field ?? null,
 ...(V.options ? [] : [this.aboutButton()])),
 this.rs?.note ?? null,
 this.extBanner ?? null,
 this.strip,
 this.dp.root,
 V.options ? el('p.note.pp-note', { title: S.drawingNote }, S.note, S.noteLink ? ' ' : null, S.noteLink ? el('a', { text: S.noteLink, href: hazard3Url() }) : null) : null);
 this.targets = V.targets(S);
 this.diagramBox = el('div.scroll.pp-diagram');
 this.registersBox = el('div.scroll.pp-registers');
 this.hazardsBox = el('div.scroll.pp-hazards');
 this.predictorBox = el('div.scroll.pp-predictor');
 this.cpiBox = el('div.scroll.pp-cpi');
 this.signalsBox = el('div.scroll.pp-signals');
 this.summaryBox = el('div.scroll.pp-summary');
 if (this.rs) this.rs.start();
 }
 aboutButton() { return null; }
 showStopCount() {
 const S = this.S;
 this.stopMenu.querySelector('summary').textContent = this.stopOn.size ? `${S.stopOn} (${this.stopOn.size})` : S.stopOn;
 }
 stopReason() {
 const S = this.S;
 if (!this.stopOn.size || !this.loaded || this.model.halted || this.model.error) return null;
 const c = this.model.evaluate();
 const e = pipeEvents(c);
 const kind = STOP_EVENTS.find((k) => e[k] && this.stopOn.has(k));
 if (!kind) return null;
 const s = c.signals;
 const at = kind === 'stall' ? c.seq.ID : (s.PCSel_id ? c.seq.ID : c.seq.EX);
 return S.stoppedOn(S.stopWhat[kind], this.model.cycle, this.name(at));
 }
 makeModel(historyLimit = undefined, exportMemsys = null) {
 const o = this.options;
 const early = o.resolution === 'id';
 const exporting = historyLimit === 0;
 if (!exporting) this.rs?.refresh();
 if (this.rs?.using && !(exporting && exportMemsys)) return this.rs.design.create(this.tables, historyLimit === undefined ? {} : { historyLimit });
 return new Pipeline(this.tables, { hazard: early ? 'full' : o.hazard, predictor: o.predictor, entries: o.entries, early, historyLimit,
 memsys: exporting ? exportMemsys : this.memsys ?? null });
 }
 get usingDesign() { return Boolean(this.rs?.using); }
 get working() { return this.rs?.working ?? null; }
 get designRev() { return this.rs?.rev ?? 0; }
 setMemsys(memsys) {
 this.memsys = memsys;
 this.model = this.makeModel();
 this.syncControls();
 this.load(this.program);
 }
 exportModel(memsys = null) {
 const m = this.makeModel(0, memsys);
 m.load(this.program ?? { segments: [] });
 const o = this.options;
 if (this.rs?.using && !memsys) {
 return { model: m, signals: [...PIPE_SIGNALS, ...PIPE_EXT_SIGNALS.filter((s) => !s.extension)], module: this.rs.design.name, retired: (x) => x.stats.retired,
 label: `ch08, ${this.working ? 'edited design' : this.rs.pref === 'design-m' ? 'generated design with M' : 'generated design'}` };
 }
 const label = `ch08, ${this.early ? 'early resolution (extension)' : `hazard ${o.hazard}`}, predictor ${o.predictor}${o.predictor === 'none' ? '' : `/${o.entries}`}`;
 return { model: m, signals: [...PIPE_SIGNALS, ...PIPE_EXT_SIGNALS.filter((s) => this.early || !s.extension)],
 module: 'rv32i_pipe', label, retired: (x) => x.stats.retired };
 }
 get early() { return this.options.resolution === 'id'; }
 get hazard() { return this.model.hazard; }
 syncControls() {
 if (this.V.options) {
 const S = this.S;
 this.entriesSel.hidden = this.options.predictor === 'none';
 const hs = this.hazardSel.querySelector('select');
 hs.disabled = this.early;
 hs.title = this.early ? S.hazardFixed : '';
 if (this.early) hs.value = 'full'; else hs.value = this.options.hazard;
 this.extBanner.hidden = !this.early;
 this.dp.setVariant('predictor', this.options.predictor !== 'none');
 }
 this.rs?.sync();
 }
 setOption(key, value) {
 this.options[key] = value;
 store.set(`${this.V.key}.${key}`, String(value));
 this.model = this.makeModel();
 this.syncControls();
 this.load(this.program);
 this.onGoTo();
 }
 applyOptions(o) {
 for (const k of ['hazard', 'predictor', 'entries', 'resolution']) {
 if (o[k] === null || o[k] === undefined) continue;
 this.options[k] = o[k];
 store.set(`${this.V.key}.${k}`, String(o[k]));
 if (this.selects[k]) this.selects[k].value = String(o[k]);
 }
 this.model = this.makeModel();
 this.syncControls();
 this.load(this.program);
 }
 load(program) {
 this.program = program;
 this.model.load(program ?? { segments: [] });
 this.loaded = Boolean(program);
 this.diagStart = null;
 this.flowCycle = -1;
 this.summary = null;
 this.rs?.sync();
 this.render();
 }
 reset() { this.model.reset(); this.diagStart = null; this.flowCycle = -1; this.summary = null; this.render(); }
 step() { this.diagStart = null; return this.model.step(); }
 back() { this.diagStart = null; return this.model.back(); }
 goTo(k) {
 const m = this.model;
 while (m.cycle > k && m.back());
 if (m.halted && m.cycle > k) m.back();
 while (m.cycle < k && m.step() === 'step');
 this.onGoTo();
 }
 fmt(name, v) {
 const s = this.V.info[name];
 if (s.width === 32) return this.decimal ? `${hex8(v)} (${signed(v)})` : hex8(v);
 if (s.kind === 'control' || /^(op|funct3)_/.test(name)) return binary(v, s.width);
 return String(v);
 }
 meaning(name, v) { return meaning(name, v, this.V.info); }
 tip(name, v) {
 const s = this.V.info[name];
 const m = this.meaning(name, v);
 const text = this.signalText(name);
 const what = text ? ` · ${text}` : '';
 if (s.width === 32) return `${name} = ${hex8(v)} = ${signed(v)}${what}`;
 return `${name} = ${binary(v, s.width)}${s.width > 1 ? ` (${v})` : ''}${m ? ` → ${m}` : ''}${what}`;
 }
 text(w, pc) {
 if (w === HALT_WORD) return 'jal x0, 0';
 return decodeMnemonic(w) ? disassemble(w, pc, 'x') : hex8(w);
 }
 describe(seq) {
 const S = this.S;
 const i = seq ? this.model.instance(seq) : null;
 if (!i) return { label: S.bubble, pc: null, bubble: true, wrong: false };
 if (i.kind === 'bubble') return { label: S.bubble, pc: null, bubble: true, wrong: false, loadUse: true };
 if (i.instr === 0) return { label: S.bubble, pc: i.pc, bubble: true, wrong: i.wrongPath };
 return { label: this.text(i.instr, i.pc), pc: i.pc, bubble: false, wrong: i.wrongPath };
 }
 name(seq) {
 const d = this.describe(seq);
 return d.bubble ? this.S.bubble : `${d.label} (${hex8(d.pc)})`;
 }
 render() {
 const S = this.S;
 const m = this.model;
 const c = m.evaluate();
 const s = c.signals;
 const sigs = new Map();
 const ctls = new Map();
 for (const d of this.V.signals) {
 const v = s[d.name];
 const tag = d.width === 32 ? (this.decimal ? signed(v) : (v >>> 0).toString(16).padStart(8, '0')) : null;
 const rec = { text: this.fmt(d.name, v), tag, tip: this.tip(d.name, v) };
 sigs.set(d.name, rec);
 if (this.V.control(d)) ctls.set(d.name, rec);
 }
 this.dp.setValues(sigs, ctls);
 const paths = this.V.paths ? this.V.paths(s, this) : null;
 this.dp.setPath(this.loaded ? paths : null);
 if (paths) this.animate(paths);
 const marks = [];
 if (this.loaded) {
 if (s.stall_if) marks.push({ id: 'pc', kind: 'hold', text: S.stallMark });
 if (s.flush_id) marks.push({ id: 'r1', kind: 'clear', text: S.flushMark });
 else if (s.stall_id) marks.push({ id: 'r1', kind: 'hold', text: S.stallMark });
 if (s.flush_ex) marks.push({ id: 'r2', kind: 'clear', text: S.flushMark });
 if (s.div_stall) {
 for (const id of ['pc', 'r1', 'r2']) if (!marks.some((k) => k.id === id)) marks.push({ id, kind: 'hold', text: S.stallMark });
 if (s.clear_mem) marks.push({ id: 'r3', kind: 'clear', text: S.flushMark });
 }
 }
 this.dp.setMarks(marks);
 this.status.textContent = S.status(m.cycle, hex8(m.pc), m.halted, m.error) + (this.rs?.statusSuffix() ?? '');
 this.renderStrip(c);
 const summary = STAGES.map((st) => `${st}: ${this.name(c.seq[st])}`).join('; ');
 this.dp.setDescription(`${this.geom.alt} ${STRINGS.single.thisCycle} (${m.cycle}): ${summary}.`);
 this.renderDiagram();
 this.renderRegisters(c);
 this.renderHazards(c);
 this.renderPredictor(c);
 this.renderCpi();
 this.renderSignals(c);
 this.renderSummary();
 }
 animate(paths) {
 const ms = this.flow.get();
 if (!this.loaded || !ms) { this.dp.animate([], 0); return; }
 if (this.model.cycle === this.flowCycle) return;
 this.flowCycle = this.model.cycle;
 const x = (id) => this.geom.elements.find((e) => e.id === id);
 const east = (id) => x(id).at[0] + x(id).size[0] / 2;
 const left = this.options.predictor !== 'none' ? -1.5 : -0.16;
 const right = Math.max(...this.geom.wires.flatMap((w) => w.points.map((p) => p[0])));
 const st = paths.stages;
 const groups = [
 { wires: st.IF, x0: left, x1: x('r1').at[0] }, { wires: st.ID, x0: east('r1'), x1: x('r2').at[0] },
 { wires: st.EX, x0: east('r2'), x1: x('r3').at[0] }, { wires: st.MEM, x0: east('r3'), x1: x('r4').at[0] },
 { wires: st.WB, x0: east('r4'), x1: right }, { wires: st.fwd, x0: 0, x1: 1 },
 ];
 const order = flowOrder(this.geom, groups, new Set(['wb_up', 'mem_up']));
 for (const o of order) if (st.fwd.has(o.id) && !o.id.endsWith('_up')) o.at = 0.35;
 this.dp.animate(order, ms);
 }
 renderStrip(c) {
 const S = this.S;
 const s = c.signals;
 const held = { IF: s.stall_if || s.div_stall, ID: (s.stall_id && !s.flush_id) || s.div_stall, EX: s.div_stall };
 const gone = { IF: s.flush_id, ID: s.flush_ex && !s.stall_id };
 put(this.strip, ...STAGES.map((st) => {
 const d = this.loaded ? this.describe(c.seq[st]) : { label: S.empty, pc: null, bubble: true };
 const flags = [held[st] ? `‖ ${S.held}` : null, gone[st] && !d.bubble ? `✕ ${S.flushed}` : null, d.wrong ? `! ${S.wrongPath}` : null].filter(Boolean);
 return el(`div.pp-stage${d.bubble ? '.pp-bubble' : ''}${gone[st] && !d.bubble ? '.pp-flushed' : ''}${held[st] ? '.pp-held' : ''}`, {},
 el('span.pp-stage-head', {}, el('b', { text: S.stages[st] }), ' ',
 el('span.mono.pp-stage-pc', { text: d.pc === null || d.bubble ? '' : short(d.pc), title: d.pc === null ? null : hex8(d.pc) }), ' ',
 flags.length ? el('span.pp-stage-flags', { text: flags.join(' · ') }) : null),
 el('span.mono.pp-stage-instr', { text: d.bubble && this.loaded ? `○ ${S.bubble}` : d.label }));
 }));
 }
 renderDiagram() {
 const S = this.S;
 const m = this.model;
 if (!this.loaded) { put(this.diagramBox, el('p.note', { text: S.noProgram })); return; }
 const last = Math.max(m.cycle, m.trace.length - 1);
 let items;
 let cols;
 if (this.fold) {
 items = foldRows(diagramRows(m, 0, last));
 cols = foldColumns(items, 0, last);
 } else cols = Array.from({ length: last + 1 }, (_, k) => k);
 const at = (c) => (typeof c === 'number' ? c : c.gap[1]);
 const curIdx = Math.max(0, cols.findIndex((c) => at(c) >= m.cycle));
 let i0 = this.diagStart ?? Math.max(0, Math.min(cols.length - 1, curIdx + 4) - WINDOW + 1);
 i0 = Math.max(0, Math.min(i0, Math.max(0, cols.length - WINDOW)));
 const shown = cols.slice(i0, i0 + WINDOW);
 const lo = typeof shown[0] === 'number' ? shown[0] : shown[0].gap[0];
 const hi = at(shown[shown.length - 1]);
 if (!this.fold) items = diagramRows(m, lo, hi).map((row) => ({ kind: 'row', row }));
 const inWindow = (row) => row.cells.some(([k]) => k >= lo && k <= hi);
 const rows = items.filter((it) => (it.kind === 'row' ? inWindow(it.row) : it.from <= hi && it.to >= lo)).map((it) => {
 if (it.kind === 'fold') {
 return el('tr.pd-foldrow', {}, el('th.mono', { scope: 'row', text: S.foldRow(it.count, it.from, it.to) }),
 shown.map((c) => (typeof c === 'number' ? el('td', {}) : el('td.pd-gap.mono', { text: c.gap[0] <= it.to && c.gap[1] >= it.from ? S.foldCell(it.count) : '' }))));
 }
 const d = this.describe(it.row.seq);
 const label = d.loadUse ? S.bubbleRow : `${d.wrong ? '! ' : ''}${d.pc === null ? '' : `${hex8(d.pc).slice(-4)}  `}${d.label}`;
 const byCycle = new Map(it.row.cells);
 const cells = shown.map((c) => {
 if (typeof c !== 'number') return el('td.pd-gap', {});
 const code = byCycle.get(c);
 if (!code) return el(`td${c === m.cycle ? '.pd-cur' : ''}`, {});
 const st = code.replace(/[‖✕○]$/, '');
 const mark = code.slice(st.length);
 const [what, cls] = { '‖': [S.held, '.pd-stall'], '✕': [S.flushed, '.pd-flush'], '○': [S.bubble, '.pd-bubble'] }[mark] ?? ['', ''];
 return el(`td.pd-cell${cls}${c === m.cycle ? '.pd-cur' : ''}${c > m.cycle ? '.pd-future' : ''}`, {},
 el('button', { type: 'button', text: `${S.stages[st]}${mark}`, title: S.cellTitle(st, c, what), 'aria-label': `${S.cellTitle(st, c, what)}. ${S.goToCycle(c)}`,
 onclick: () => this.goTo(c) }));
 });
 return el(`tr${d.loadUse ? '.pd-bubblerow' : ''}${d.wrong ? '.pd-wrong' : ''}`, {}, el('th.mono', { scope: 'row', text: label }), cells);
 });
 const head = el('tr', {}, el('th', { text: S.colInstr }), shown.map((c) => (typeof c === 'number'
 ? el(`th.mono${c === m.cycle ? '.pd-cur' : ''}`, { text: String(c) })
 : el('th.mono.pd-gap', { text: S.gapHead(c.gap[0], c.gap[1]), title: S.gapTitle(c.gap[0], c.gap[1]) }))));
 const foldBox = el('label.toggle', { title: S.foldTitle }, el('input', { type: 'checkbox', checked: this.fold, onchange: (e) => {
 this.fold = e.target.checked;
 store.set(`${this.V.key}.fold`, this.fold ? '1' : '0');
 this.diagStart = null;
 this.renderDiagram();
 } }), ` ${S.fold}`);
 const nav = el('div.panel-tools', {},
 el('button', { type: 'button', text: S.earlier, disabled: i0 === 0, onclick: () => { this.diagStart = Math.max(0, i0 - WINDOW / 2); this.renderDiagram(); } }),
 el('button', { type: 'button', text: S.later, disabled: i0 + WINDOW >= cols.length, onclick: () => { this.diagStart = i0 + WINDOW / 2; this.renderDiagram(); } }),
 foldBox);
 const folded = this.fold && !items.some((it) => it.kind === 'fold');
 put(this.diagramBox, nav,
 folded ? el('p.note', { text: S.foldNone }) : null,
 el('table.listing.pd-table', {}, el('caption', { text: S.diagramCaption }), el('thead', {}, head), el('tbody', {}, rows)),
 this.note(S.legend, 'legendLabel'));
 const cur = this.diagramBox.querySelector('thead th.pd-cur');
 if (cur && this.diagStart === null) this.diagramBox.scrollLeft = Math.max(0, cur.offsetLeft - this.diagramBox.clientWidth / 2);
 }
 renderRegisters(c) {
 const S = this.S;
 const s = c.signals;
 const status = { 'IF/ID': s.flush_id ? 'clear' : s.stall_id ? 'hold' : 'none', 'ID/EX': s.flush_ex ? 'clear' : 'none' };
 const row = (name) => {
 const v = s[name];
 const d = this.V.info[name];
 const m = this.meaning(name, v);
 const extra = name.startsWith('instr_') ? `  ${v ? this.text(v, s[`pc_${name.slice(6)}`] ?? 0) : S.bubble}` : m ? `  → ${m}` : '';
 return el('tr', {}, el('td.mono', { text: name }), el('td.mono', { text: `${d.width === 32 ? hex8(v) : binary(v, d.width)}${extra}` }));
 };
 put(this.registersBox,
 el('p.mono', { text: `PC: pc_if = ${hex8(s.pc_if)}${s.stall_if ? `  (${S.regStatus.hold.replace('stall', 'stall_if')})` : ''}` }),
 ...this.V.registers.map(([name, fields]) => el('table.listing.sc-table.pp-reg', {},
 el('caption', { text: `${S.regCaption(name)}${status[name] && status[name] !== 'none' ? ` · ${S.regStatus[status[name]]}` : ''}` }),
 el('thead', {}, el('tr', {}, el('th', { text: S.colField }), el('th', { text: S.colValue }))),
 el('tbody', {}, fields.map(row)))),
 S.regNever ? el('p.note', { text: S.regNever }) : null);
 }
 renderHazards(c) {
 const S = this.S;
 const s = c.signals;
 const m = this.model;
 const x = (r) => `x${r}`;
 const lines = [];
 if (this.loaded) {
 const user = this.name(c.seq.EX);
 if (s.fwd_sel_a) lines.push(S.fwd('fwd_sel_a', binary(s.fwd_sel_a, 2), `rs1 (${x(s.rs1_ex)})`, user, s.fwd_sel_a === 2 ? 'MEM' : 'WB', this.name(s.fwd_sel_a === 2 ? c.seq.MEM : c.seq.WB)));
 if (s.fwd_sel_b) lines.push(S.fwd('fwd_sel_b', binary(s.fwd_sel_b, 2), `rs2 (${x(s.rs2_ex)})`, user, s.fwd_sel_b === 2 ? 'MEM' : 'WB', this.name(s.fwd_sel_b === 2 ? c.seq.MEM : c.seq.WB)));
 if (c.lwStall) lines.push((s.stall_if ? S.loadUse : S.loadUseMissed)(this.name(c.seq.EX), x(s.rd_ex), this.name(c.seq.ID)));
 if (c.brStall && !c.lwStall) {
 const inEx = s.RegWrite_ex && s.rd_ex !== 0 && (s.rd_ex === s.rs1_id || s.rd_ex === s.rs2_id);
 lines.push(S.branchWait(this.name(c.seq.ID), x(inEx ? s.rd_ex : s.rd_mem), this.name(inEx ? c.seq.EX : c.seq.MEM), inEx ? 'EX' : 'MEM'));
 }
 if (s.fwd_id_a || s.fwd_id_b) lines.push(S.fwdId(this.name(c.seq.ID), this.name(c.seq.MEM)));
 if (s.PCSel_id) {
 const why = s.Jump_id ? S.why.jump : s.BranchTaken_id ? S.why.taken : S.why.notTaken;
 lines.push(S.redirectId(this.name(c.seq.ID), why));
 if (!this.describe(c.seq.IF).bubble) lines.push(S.flushOne(this.name(c.seq.IF)));
 }
 if (s.PCSel_ex) {
 const why = s.Jump_ex ? S.why.jump : s.BranchTaken_ex ? S.why.taken : S.why.notTaken;
 lines.push(S.redirect(this.name(c.seq.EX), why));
 const young = [c.seq.IF, c.seq.ID].filter((q) => !this.describe(q).bubble).map((q) => this.name(q));
 if (young.length) lines.push((s.flush_id ? S.flushes : S.noFlush)(young.join(' and ')));
 }
 for (const st of c.stale) lines.push(S.stale(this.name(c.seq.EX), x(st.reg), hex8(st.got), hex8(st.want)));
 }
 const out = ['fwd_sel_a', 'fwd_sel_b', 'stall_if', 'stall_id', 'flush_id', 'flush_ex'].map((n) => {
 const mm = this.meaning(n, s[n]);
 return el('tr', {}, el('td.mono', { text: n }), el('td.mono', { text: binary(s[n], this.V.info[n].width) }), el('td.mono', { text: mm ?? '' }));
 });
 const st = m.stats;
 put(this.hazardsBox,
 el('p.note', { text: S.modeNote(S.hazardLong[this.hazard]) }),
 this.early ? el('p.pp-ext', { text: S.extBanner }) : null,
 el('h3', { text: S.reasonsCaption }),
 lines.length ? el('ul.pp-reasons', {}, lines.map((t) => el('li', { text: t }))) : el('p', { text: this.loaded ? S.nothing : S.noProgram }),
 el('table.listing.sc-table', {}, el('caption', { text: S.unitCaption }),
 el('thead', {}, el('tr', {}, [STRINGS.single.colSignal, STRINGS.single.colCode, STRINGS.single.colMeaning].map((t) => el('th', { text: t })))),
 el('tbody', {}, out)),
 this.hazard === 'full' ? null : el('p', { text: S.staleCount(st.stale, st.firstStaleCycle, hex8(st.firstStalePc)) }),
 this.hazard === 'full' || !st.wrongPath ? null : el('p', { text: S.wrongCount(st.wrongPath) }));
 }
 renderPredictor(c) {
 const S = this.S;
 const s = c.signals;
 const bp = this.model.bp;
 if (bp.kind === 'none') { put(this.predictorBox, el('p', { text: S.predNone }), el('p.note', { text: S.predHardwareNote })); return; }
 const width = bp.kind === '2bit' ? 2 : 1;
 const isBranch = (s.instr_if & 0x7f) === 0b1100011;
 const upd = this.early ? (s.Branch_id && !s.stall_id ? { st: 'ID', pc: s.pc_id, k: c.bp.indexId, taken: s.BranchTaken_id } : null)
 : s.Branch_ex ? { st: 'EX', pc: s.pc_ex, k: c.bp.indexEx, taken: s.BranchTaken_ex } : null;
 const rows = Array.from(bp.table, (v, i) => {
 const tags = [i === c.bp.indexIf ? 'IF ▶' : '', upd && i === upd.k ? `${upd.st} ◀` : ''].filter(Boolean).join(' ');
 const pred = bp.kind === '2bit' ? v >= 2 : v === 1;
 return el(`tr${tags ? '.sc-active' : ''}`, {}, el('td.mono', { text: `${tags ? `${tags} ` : ''}${i}` }),
 el('td.mono', { text: binary(v, width) }), el('td', { text: pred ? S.taken : S.notTaken }));
 });
 const lines = [S.lookup(hex8(s.pc_if), c.bp.indexIf, isBranch, s.predict_taken ? S.taken : S.notTaken)];
 if (upd) {
 lines.push(S.update(hex8(upd.pc), upd.st, upd.k, binary(bp.table[upd.k], width), binary(bp.next(upd.pc, upd.taken), width), upd.taken ? S.taken : S.notTaken));
 } else lines.push(S.noUpdate(this.early ? 'ID' : 'EX'));
 put(this.predictorBox,
 el('p', { text: this.predText() }),
 el('ul.pp-reasons', {}, lines.map((t) => el('li', { text: t }))),
 el('table.listing.sc-table', {}, el('caption', { text: S.predCaption(S.predictors[bp.kind], bp.entries) }),
 el('thead', {}, el('tr', {}, [S.colIndex, S.colCounter, S.colPredicts].map((t) => el('th', { text: t })))),
 el('tbody', {}, rows)),
 bp.kind === '1bit' ? el('p.note', { text: S.oneBitNote }) : null,
 el('p.note', { text: S.predHardwareNote }));
 }
 renderCpi() {
 const S = this.S;
 const m = this.model;
 const st = m.stats;
 const n = st.retired;
 const R = S.cpiRows;
 const p = m.penalty;
 const counts = [[R.cycles, m.cycle], [R.n, n], [R.stalls, st.loadUse], ...(this.early ? [[R.branchStalls, st.branchStall]] : []),
 [R.redirects, st.redirects], [R.flushCycles(p), p * st.redirects], [R.branches, st.branches], [R.jumps, st.jumps], [R.mispredicts, st.mispredicts]];
 const table = (caption, rows) => el('table.listing.sc-table', {}, el('caption', { text: caption }),
 el('tbody', {}, rows.map(([k, v]) => el('tr', {}, el('td', { text: k }), el('td.mono', { text: String(v) })))));
 const parts = [table(S.cpiCaption, counts), el('p', { text: this.predText() })];
 const cp = cpiParts(m);
 if (cp) {
 const { f } = cp;
 const symbols = Object.entries(S.symbols).filter(([k]) => this.early || k !== 'f_bs');
 parts.push(table(this.early ? S.modelCaptionEarly : S.modelCaption, [...symbols.map(([k, label]) => [label, k === 'p' ? String(f.p) : fix(f[k])]),
 [S.cpiModel, fix(cp.model)], [S.cpiMeasured, fix(cp.measured)]]));
 parts.push(el('p.note', { text: S.fill(fix(4 / n)) }));
 parts.push(this.cpiBar(cp));
 if (m.halted && this.hazard === 'full') {
 parts.push(el('p.mono', { text: this.early ? S.identityEarly(m.cycle, n, st.loadUse + st.branchStall, st.redirects) : S.identity(m.cycle, n, st.loadUse, st.redirects) }));
 }
 } else parts.push(el('p.note', { text: S.notYet }));
 if (this.hazard !== 'full') parts.push(el('p.note', { text: S.incomplete }));
 if (this.early) parts.push(el('p.pp-ext', { text: S.extBanner }));
 put(this.cpiBox, ...parts);
 }
 predText() {
 const S = this.S;
 const ps = predictionStats(this.model.stats);
 const o = this.options;
 const kind = `${S.predictors[o.predictor]}${o.predictor === 'none' ? '' : `, ${o.entries} entries`}`;
 return S.predStats(ps.correct, ps.branches, ps.rate === null ? '' : `${(100 * ps.rate).toFixed(1)} %`, kind);
 }
 cpiBar(cp) {
 const S = this.S;
 const parts = cp.parts.filter((x) => x.key === 'base' || x.value > 0);
 const label = parts.map((x) => `${S.cpiParts[x.key]} ${fix(x.value)}`).join(', ');
 const bar = el('div.cpi-bar', { role: 'img', 'aria-label': S.cpiBarLabel(`${label}; total ${fix(cp.model)}`) },
 parts.map((x) => el(`div.cpi-seg.cpi-${x.key}`, { style: `flex-grow: ${x.value}`, title: `${S.cpiParts[x.key]}: ${fix(x.value)}` },
 el('span', { text: `${fix(x.value, 2)}` }))));
 return el('figure.cpi-figure', {},
 el('figcaption', { text: `${S.cpiBarCaption}: ${fix(cp.model)}` }),
 bar,
 el('table.listing.sc-table.cpi-legend', {}, el('tbody', {}, parts.map((x) => el('tr', {},
 el('td', {}, el(`span.cpi-key.cpi-${x.key}`, { 'aria-hidden': 'true' }), ` ${S.cpiParts[x.key]}`), el('td.mono', { text: fix(x.value) }))))),
 el('p.note', { text: S.cpiBarNote }));
 }
 renderSummary() {
 const S = this.S;
 const m = this.model;
 if (!this.loaded) { put(this.summaryBox, el('p.note', { text: S.noProgram })); return; }
 if (this.summary?.model === m && this.summary.cycle === m.cycle) return;
 const { rows, totals } = hazardSummary(m);
 this.summary = { model: m, cycle: m.cycle };
 const instr = (x) => (x.instr ? `${this.text(x.instr, x.pc)} (${hex8(x.pc)})` : S.bubble);
 const what = (r) => {
 if (r.cause === 'loadUse' || r.cause === 'branchWait') return S.pair(instr(r.a), instr(r.b));
 const t = r.cause === 'mispredict' ? `${instr(r.a)}: ${S.outcome(r.taken)}` : instr(r.a);
 return r.flushed ? t : `${t}; ${S.notFlushedNote}`;
 };
 const links = (cycles) => {
 const first = cycles.slice(0, 6).map((k) => el('button.link-btn.mono', { type: 'button', text: String(k), title: S.goToCycle(k), onclick: () => this.goTo(k) }));
 return [...first, cycles.length > 6 ? el('span.note', { text: ` ${S.moreCycles(cycles.length - 6)}` }) : null];
 };
 const head = (...t) => el('thead', {}, el('tr', {}, t.map((x) => el('th', { text: x }))));
 const causes = Object.keys(totals).filter((k) => k !== 'branchWait' || this.early);
 const prediction = this.predText();
 put(this.summaryBox,
 this.modeLine(),
 el('table.listing.sc-table', {}, el('caption', { text: S.summaryTotals }), head(S.colCause, S.colEvents, S.colLost),
 el('tbody', {}, causes.map((k) => el('tr', {}, el('td', { text: S.causes[k] }), el('td.mono', { text: String(totals[k].events) }),
 el('td.mono', { text: String(totals[k].lost) }))))),
 prediction ? el('p', { text: prediction }) : null,
 rows.length ? el('table.listing.sc-table.pp-sumtable', {}, el('caption', { text: S.summaryCaption(m.cycle) }),
 head(S.colCause, S.colInstrs, S.colEvents, S.colLost, S.colCycles),
 el('tbody', {}, rows.map((r) => el('tr', {}, el('td', { text: S.causes[r.cause] }), el('td.mono', { text: what(r) }),
 el('td.mono', { text: String(r.count) }), el('td.mono', { text: String(r.lost) }), el('td', {}, links(r.cycles))))))
 : el('p', { text: S.summaryNone }),
 this.note(S.summaryNote, 'summaryNoteLabel'),
 this.early ? el('p.pp-ext', { text: S.extBanner }) : null);
 }
 modeLine() {
 const S = this.S;
 return el('p.note', { text: S.modeNote(S.hazardLong[this.hazard]) });
 }
 note(text) { return el('p.note', { text }); }
 renderSignals(c) {
 const S = this.S;
 const s = c.signals;
 const groups = [...STAGES, 'hazard'];
 const described = this.describesSignals;
 const rows = [];
 for (const g of groups) {
 rows.push(el('tr.pp-group', {}, el('th', { colspan: described ? 5 : 4, scope: 'rowgroup', text: g === 'hazard' ? S.hazardStage : g })));
 for (const d of this.V.signals.filter((x) => x.stage === g && (this.early || !x.extension))) {
 const v = s[d.name];
 rows.push(el('tr', {}, el('td.mono', { text: d.name }), el('td.mono', { text: d.width === 32 ? hex8(v) : binary(v, d.width) }),
 el('td.mono', { text: d.width === 32 ? signed(v) : String(v) }), el('td.mono', { text: this.meaning(d.name, v) ?? '' }),
 described ? el('td', { text: this.signalText(d.name) }) : null));
 }
 }
 put(this.signalsBox, this.note(S.drawingNote, 'drawingNoteLabel'), el('table.listing.sc-signals', {}, el('caption', { text: S.signalsCaption }),
 el('thead', {}, el('tr', {}, [STRINGS.single.colSignal, STRINGS.single.colCode, STRINGS.single.colDecimal, STRINGS.single.colMeaning,
 ...(described ? [S.colDescription] : [])].map((t) => el('th', { text: t })))),
 el('tbody', {}, rows)));
 }
 get describesSignals() { return false; }
 signalText() { return ''; }
 caption() {
 const S = this.S;
 const o = this.options;
 const bp = o.predictor === 'none' ? '' : `, ${S.predictors[o.predictor]} ${o.entries}`;
 const early = this.early ? `, ${S.resolutions.id}` : '';
 return S.caption(`ch08 (${S.hazardShort[this.hazard]}${early}${bp})`, this.model.cycle);
 }
 exportSvg() {
 download(`${this.V.file}-cycle${this.model.cycle}.svg`, this.dp.exportSvg(this.caption()), 'image/svg+xml');
 }
 exportPng() {
 const text = this.dp.exportSvg(this.caption());
 const img = new Image();
 const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
 img.onload = () => {
 const cv = document.createElement('canvas');
 cv.width = img.width;
 cv.height = img.height;
 cv.getContext('2d').drawImage(img, 0, 0);
 URL.revokeObjectURL(url);
 cv.toBlob((b) => b && download(`${this.V.file}-cycle${this.model.cycle}.png`, b, 'image/png'));
 };
 img.src = url;
 }
}
