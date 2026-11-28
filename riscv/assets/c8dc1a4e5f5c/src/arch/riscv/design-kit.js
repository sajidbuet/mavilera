// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { migrateDesign, serialiseDesign } from '../../hdl/design.js';
import { PROFILES, RV32I_ISA } from '../../core/profiles.js';
import { designProblems, loadDesign } from './design-single.js';
import { RISCV_STRINGS } from './strings.js';
import { designFields } from './design-fields.js';
import { applyGraphEdit, isGraphOp, graphStructure } from '../../hdl/graph-edit.js';
import { designGeometry } from '../../hdl/design-geometry.js';
import { PALETTE } from '../../hdl/palette.js';
import { LIBRARY } from '../../hdl/library.js';
import { emitSystemVerilog } from '../../hdl/emit-sv.js';
import { sourceProblems, lockedTables } from '../../hdl/sources.js';
import { applySourceEdit, isSourceOp, canStartSource, guardGraphOp, pruneSources } from '../../hdl/source-edit.js';
import { sourceCompiler } from '../../hdl/pack/compile.js';
const BASE = new URL('../../../', import.meta.url);
const copy = (v) => JSON.parse(JSON.stringify(v));
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
function structure(design) {
 const { hardware: { tables: _t, isa: _i, ...hw } = {}, ...rest } = design;
 return serialiseDesign({ ...rest, hardware: hw });
}
const T = RISCV_STRINGS.design;
const E = T.edit;
const word = (s) => (typeof s === 'string' ? s : s === undefined || s === null ? '' : String(s));
const onText = (on) => (on === null ? RISCV_STRINGS.design.fsm.always : on === 'other' ? 'other' : Array.isArray(on) ? on.join(', ') : word(on));
const onValue = (text) => {
 const s = text.trim();
 if (s === RISCV_STRINGS.design.fsm.always) return null;
 if (s === 'other') return 'other';
 return s.split(',').map((x) => x.trim()).filter(Boolean);
};
const stateNamesOf = (moore) => (Array.isArray(moore?.columns) ? moore.columns.map((c) => c?.state).filter((s) => typeof s === 'string' && s !== '') : []);
function tableSpecs(design) {
 const hw = design?.hardware;
 const out = [];
 if (!isPlain(hw) || !Array.isArray(hw.components) || !isPlain(hw.tables)) return out;
 const add = (spec) => { if (!out.some((s) => s.id === spec.id)) out.push({ canAdd: true, canRemove: true, canMove: true, ...spec }); };
 for (const c of hw.components) {
 const p = c?.params;
 if (c?.type !== 'table_decoder' || !isPlain(p) || typeof p.table !== 'string' || !Object.hasOwn(hw.tables, p.table)) continue;
 if (!Array.isArray(p.inputs) || !Array.isArray(p.outputs) || !p.inputs.length || !p.outputs.length) continue;
 const t = hw.tables[p.table];
 const field = (key, kind, extra = {}) => ({ key, label: Object.hasOwn(T.fields, key) ? T.fields[key] : key, kind, ...(Object.hasOwn(T.fieldNotes, key) ? { note: T.fieldNotes[key] } : {}), ...extra });
 const bits = (x, allowX = true) => field(x.name, 'bits', { width: x.width, allowX });
 const row = (f) => ({ at: 'row', ...f });
 if (p.form === 'opcode-columns' && isPlain(t) && Array.isArray(t.columns)) {
 add({ id: p.table, form: p.form, orientation: 'columns', fields: [{ ...field('class', 'text'), at: 'row' }, { ...field('op', 'number', { width: p.inputs[0].width }), at: 'row' },
 ...p.outputs.map((o) => ({ ...bits(o), at: 'values' }))], items: t.columns, label: (c) => word(c?.class) });
 } else if (p.form === 'pattern-rows' && Array.isArray(t)) {
 add({ id: p.table, form: p.form, orientation: 'rows', fields: [...p.inputs.map((x) => bits(x)), ...p.outputs.map((x) => bits(x)), field('used_by', 'text')].map(row), items: t, label: (r) => word(r?.used_by) });
 } else if (p.form === 'flag-rows' && Array.isArray(t)) {
 const sel = p.inputs.find((i) => i.name === p.select);
 if (!sel) continue;
 add({ id: p.table, form: p.form, orientation: 'rows', fields: [bits(sel, false), field(p.outputs[0].name, 'text'), field('instr', 'text')].map(row), items: t, label: (r) => word(r?.instr) });
 } else if (p.form === 'state-columns' && isPlain(t) && Array.isArray(t.columns)) {
 const width = p.inputs[0].width;
 add({ id: p.table, form: p.form, orientation: 'columns', fields: [row(field('state', 'text')), row(field('code', 'number', { width })), ...p.outputs.map((o) => ({ ...bits(o), at: 'values' }))],
 items: t.columns, label: (col) => word(col?.state),
 newItem: () => {
 const codes = new Set(t.columns.map((col) => col?.code));
 const names = new Set(stateNamesOf(t));
 let code = 0;
 while (codes.has(code) && code < 2 ** width - 1) code += 1;
 let n = code;
 while (names.has(`S${n}`)) n += 1;
 return { code, state: `S${n}`, values: Object.fromEntries(p.outputs.map((o) => [o.name, 'x'.repeat(o.width)])) };
 },
 afterSet: (f, old, value) => {
 if (f.key !== 'state' || old === value || !old) return;
 for (const d of hw.components) {
 const q = d?.params;
 const n = d?.type === 'table_decoder' && q?.form === 'next-state' && q.states === p.table ? hw.tables[q.table] : null;
 if (!isPlain(n)) continue;
 if (n.default === old) n.default = value;
 for (const r of Array.isArray(n.transitions) ? n.transitions : []) { if (r?.from === old) r.from = value; if (r?.to === old) r.to = value; }
 }
 } });
 } else if (p.form === 'next-state' && isPlain(t) && Array.isArray(t.transitions) && Array.isArray(t.classes) && p.inputs.length === 2 && isPlain(hw.tables[p.states]) && Array.isArray(hw.tables[p.states].columns)) {
 const choices = stateNamesOf(hw.tables[p.states]);
 const pick = (key) => row(field(key, 'choice', { choices }));
 add({ id: p.table, form: p.form, orientation: 'rows',
 fields: [pick('from'), row({ ...field('on', 'text'), get: (r) => onText(r?.on), put: (r, v) => { r.on = onValue(v); } }), pick('to')],
 items: t.transitions, label: (r) => word(r?.from), newItem: () => ({ from: choices[0] ?? '', on: [], to: choices[0] ?? '' }) });
 add({ id: `${p.table}.classes`, form: 'next-state-classes', orientation: 'rows',
 fields: [row(field('class', 'text')), row(field('op', 'number', { width: p.inputs[1].width }))], items: t.classes, label: (r) => word(r?.class) });
 add({ id: `${p.table}.default`, form: 'next-state-default', orientation: 'rows', fields: [pick('default')], canAdd: false, canRemove: false, canMove: false,
 items: [{ get default() { return t.default; }, set default(v) { t.default = v; } }], label: () => '' });
 }
 }
 return out;
}
const cellOf = (spec, item, f) => (f.get ? word(f.get(item)) : word(f.at === 'values' ? item?.values?.[f.key] : item?.[f.key]));
function checkedValue(f, value) {
 if (typeof value !== 'string') throw new Error(E.notText);
 if (f.kind === 'choice') {
 const s = value.trim();
 if (!f.choices.includes(s)) throw new Error(f.choices.length ? E.choice(f.label, f.choices) : E.noChoices(f.label));
 return s;
 }
 if (f.kind === 'bits') {
 if (!(f.allowX ? /^[01x]*$/ : /^[01]*$/).test(value)) throw new Error(E.bitsChars(f.label, f.allowX));
 if (value.length !== f.width) throw new Error(E.bitsWidth(f.label, f.width, value.length));
 return value;
 }
 if (f.kind === 'number') {
 const s = value.trim();
 const n = /^\d+$/.test(s) ? Number(s) : /^0x[0-9a-f]+$/i.test(s) ? parseInt(s.slice(2), 16) : /^0b[01]+$/i.test(s) ? parseInt(s.slice(2), 2) : NaN;
 if (!Number.isSafeInteger(n)) throw new Error(E.number(f.label));
 if (n >= 2 ** f.width) throw new Error(E.numberRange(f.label, f.width));
 return n;
 }
 if (/[\r\n]/.test(value)) throw new Error(E.oneLine(f.label));
 return value.trim();
}
function newItem(spec) {
 const item = spec.orientation === 'columns' ? { values: {} } : {};
 for (const f of spec.fields) {
 const v = f.kind === 'bits' ? (f.allowX ? 'x' : '0').repeat(f.width) : f.kind === 'number' ? 0 : f.kind === 'choice' ? (f.choices[0] ?? '') : '';
 if (f.at === 'values') item.values[f.key] = v; else item[f.key] = v;
 }
 return item;
}
const ISA_CHOICES = Object.freeze([...RV32I_ISA].sort());
function placeProblems(design, problems) {
 const next = new Set();
 for (const c of design?.hardware?.components ?? []) if (c?.type === 'table_decoder' && c.params?.form === 'next-state' && typeof c.params.table === 'string') next.add(c.params.table);
 if (!next.size) return problems;
 return problems.map((p) => {
 if (!next.has(p.table)) return p;
 if (p.field === 'class' || p.field === 'op') return { ...p, table: `${p.table}.classes` };
 if (p.field === 'default' && p.row === undefined) return { ...p, table: `${p.table}.default`, row: 0 };
 return p;
 });
}
const ENTRIES = Object.freeze({
 'riscv-single': { profile: 'ch06', geometry: 'content/geometry/ch06.json' },
 'riscv-multi': { profile: 'ch07', module: () => import('./design-multi.js') },
 'riscv-multi-m': { profile: 'ch07', module: () => import('./design-multi.js') },
 'riscv-pipe': { profile: 'ch08', module: () => import('./design-pipe.js') },
 'riscv-pipe-m': { profile: 'ch08', module: () => import('./design-pipe.js') },
 'riscv-rv32im': { profile: 'rv32im', module: () => import('./design-rv32im.js') },
});
function processorProblems(design, expected) {
 const found = design?.profile ?? 'ch06';
 if (found === expected) return [];
 const P = RISCV_STRINGS.design.processors;
 return [{ severity: 'error', code: 'other-processor', field: 'profile',
 message: RISCV_STRINGS.design.otherProcessor(Object.hasOwn(P, found) ? P[found] : String(found), P[expected]) }];
}
const tablesOf = (design) => tableSpecs(design).map((s) => ({
 id: s.id,
 title: Object.hasOwn(T.tables, s.id) ? T.tables[s.id].title : s.id,
 ...(Object.hasOwn(T.tables, s.id) ? { note: T.tables[s.id].note } : {}),
 orientation: s.orientation,
 fields: s.fields.map(({ at: _at, get: _get, put: _put, ...f }) => f),
 items: s.items.map((it, i) => ({ key: String(i), label: s.label(it), cells: Object.fromEntries(s.fields.map((f) => [f.key, cellOf(s, it, f)])) })),
 canAdd: s.canAdd, canRemove: s.canRemove, canMove: s.canMove,
}));
export async function createKit(base = BASE, entry = 'riscv-single') {
 const ENTRY = ENTRIES[entry];
 if (!ENTRY) throw new Error(`${entry}: not a design of the RISC-V module`);
 const r = await fetch(new URL('content/data/ch06-tables.json', base));
 if (!r.ok) throw new Error(`content/data/ch06-tables.json: ${r.status}`);
 const tables = await r.json();
 const shipped = ENTRY.module ? await (await ENTRY.module()).loadDesign(entry, base) : await loadDesign(tables, base);
 let baseGeometry = null;
 if (ENTRY.geometry) {
 const g = await fetch(new URL(ENTRY.geometry, base));
 if (!g.ok) throw new Error(`${ENTRY.geometry}: ${g.status}`);
 baseGeometry = await g.json();
 }
 const compiler = sourceCompiler(new URL('yosys-wasm/', globalThis.document?.baseURI ?? base));
 const sourceProblemsOf = (design) => { try { return sourceProblems(design, LIBRARY); } catch { return []; } };
 return {
 name: (design) => String(design?.hardware?.name ?? design?.name ?? 'design'),
 shipped: async () => copy(shipped.design),
 migrate: (json) => migrateDesign(json, tables, { isa: PROFILES.ch06.isa }),
 validate: (design) => placeProblems(design, [...designProblems(design), ...processorProblems(design, ENTRY.profile), ...sourceProblemsOf(design)]),
 serialise: (design) => serialiseDesign(design),
 rtl: (design) => emitSystemVerilog(design, LIBRARY),
 tables: (design) => { const lock = lockedTables(design, LIBRARY); return tablesOf(design).map((t) => (lock.has(t.id.split('.')[0]) ? { ...t, locked: lock.get(t.id.split('.')[0]) } : t)); },
 fields: (design) => { try { return designFields(design, tablesOf(design)); } catch { return null; } },
 sources: { can: (design, id) => canStartSource(design, LIBRARY, id), ...compiler },
 edit(design, op) {
 if (!isPlain(op)) throw new Error(E.op(String(op)));
 if (isSourceOp(op)) return applySourceEdit(design, op, LIBRARY);
 if (isGraphOp(op)) { guardGraphOp(design, op); return pruneSources(applyGraphEdit(design, op)); }
 const out = copy(design);
 if (!isPlain(out?.hardware)) throw new Error(E.noTable(String(op.table)));
 if (op.type === 'isa') {
 if (!Array.isArray(op.isa)) throw new Error(E.isaList);
 const allowed = new Set([...ISA_CHOICES, ...(Array.isArray(out.hardware.isa) ? out.hardware.isa : [])]);
 for (const m of op.isa) if (typeof m !== 'string' || !allowed.has(m)) throw new Error(E.isaUnknown(String(m)));
 out.hardware.isa = [...new Set(op.isa)].sort();
 return out;
 }
 const spec = tableSpecs(out).find((s) => s.id === op.table);
 if (!spec) throw new Error(E.noTable(String(op.table)));
 const n = spec.items.length;
 const at = (v, max) => { if (!Number.isInteger(v) || v < 0 || v > max) throw new Error(E.noItem(spec.id, String(v))); return v; };
 if (op.type !== 'set' && !(spec.canAdd && spec.canRemove && spec.canMove)) throw new Error(E.fixedTable(spec.id));
 if (op.type === 'set') {
 const item = spec.items[at(op.item, n - 1)];
 const f = spec.fields.find((x) => x.key === op.field);
 if (!f) throw new Error(E.noField(spec.id, String(op.field)));
 const v = checkedValue(f, op.value);
 const old = cellOf(spec, item, f);
 if (f.put) f.put(item, v);
 else if (f.at === 'values') { if (!isPlain(item.values)) item.values = {}; item.values[f.key] = v; } else item[f.key] = v;
 spec.afterSet?.(f, old, v);
 } else if (op.type === 'add') {
 const to = op.at === undefined ? n : op.at;
 if (!Number.isInteger(to) || to < 0 || to > n) throw new Error(E.atRange(spec.id, String(to)));
 spec.items.splice(to, 0, spec.newItem ? spec.newItem() : newItem(spec));
 } else if (op.type === 'remove') {
 const k = at(op.item, n - 1);
 if (n === 1) throw new Error(E.lastItem(spec.id));
 spec.items.splice(k, 1);
 } else if (op.type === 'move') {
 const from = at(op.item, n - 1);
 const to = at(op.to, n - 1);
 spec.items.splice(to, 0, ...spec.items.splice(from, 1));
 } else throw new Error(E.op(String(op.type)));
 return out;
 },
 isaChoices: () => [...ISA_CHOICES],
 ...(baseGeometry ? {
 graph(design) {
 const drawing = designGeometry(design, LIBRARY, { base: baseGeometry });
 const locked = Object.keys(design.layout?.blocks ?? {}).filter((id) => drawing.elementOf[id] === design.layout.blocks[id]);
 return { drawing, structure: graphStructure(design, LIBRARY), palette: PALETTE.filter((p) => LIBRARY[p.type] && p.type !== 'bus'), locked,
 undrawn: [...(design.layout?.undrawn ?? [])] };
 },
 } : {}),
 overlay(design, from) {
 if (structure(design) !== structure(from)) return null;
 const a = design.hardware.tables ?? {};
 const b = from.hardware.tables ?? {};
 if (serialiseDesign(Object.keys(a).sort()) !== serialiseDesign(Object.keys(b).sort())) return null;
 const changed = {};
 for (const k of Object.keys(a)) if (serialiseDesign(a[k]) !== serialiseDesign(b[k])) changed[k] = copy(a[k]);
 const isa = design.hardware.isa;
 return { tables: changed, ...(serialiseDesign(isa) !== serialiseDesign(from.hardware.isa) && Array.isArray(isa) ? { isa: [...isa] } : {}) };
 },
 rebuild(from, overlay) {
 if (!isPlain(overlay)) throw new Error('the design in the link is not an object');
 let out = copy(from);
 if (overlay.ops !== undefined) {
 if (!Array.isArray(overlay.ops)) throw new Error('the operations of the design are not a list');
 for (const op of overlay.ops) {
 if (!isGraphOp(op)) throw new Error(`the design names an operation that is not a datapath operation: ${JSON.stringify(op?.type)}`);
 out = applyGraphEdit(out, op);
 }
 }
 const t = overlay.tables ?? {};
 if (!isPlain(t)) throw new Error('the tables in the link are not an object');
 for (const [k, v] of Object.entries(t)) {
 if (!Object.hasOwn(out.hardware.tables ?? {}, k)) throw new Error(`the link changes the table "${k}", which the design does not have`);
 out.hardware.tables[k] = copy(v);
 }
 if (overlay.isa !== undefined) {
 if (!Array.isArray(overlay.isa)) throw new Error('the instruction set in the link is not a list');
 out.hardware.isa = [...overlay.isa];
 }
 if (overlay.sources !== undefined) {
 if (!isPlain(overlay.sources)) throw new Error('the RTL of the design is not an object');
 for (const [id, s] of Object.entries(overlay.sources)) {
 if (!out.hardware.components.some((c) => c.id === id)) throw new Error(`the design gives RTL for "${id}", which it does not have`);
 if (!isPlain(s) || typeof s.text !== 'string') throw new Error(`the RTL of "${id}" is not text`);
 out.hardware.sources = { ...(out.hardware.sources ?? {}), [id]: { text: s.text } };
 }
 }
 return out;
 },
 };
}
