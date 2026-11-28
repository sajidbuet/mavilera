// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { bitsOf } from './builder.js';
const clog2 = (n) => (n <= 1 ? 0 : 32 - Math.clz32(n - 1));
const isPosInt = (n) => Number.isInteger(n) && n > 0;
const inp = (name, width) => ({ name, dir: 'in', width });
const outp = (name, width) => ({ name, dir: 'out', width });
const rep = (b, n) => Array(n).fill(b);
const fromPattern = (s) => s.split('').reverse();
function widthProblems(params, ...names) {
 return names.filter((n) => !isPosInt(params[n])).map((n) => `parameter ${n} must be a positive integer`);
}
const binary = (n, width) => n.toString(2).padStart(width, '0');
function nextStateSpec(params, tables) {
 const t = tables[params.table];
 const [sIn, opIn] = params.inputs; const nOut = params.outputs[0];
 const code = new Map(tables[params.states].columns.map((c) => [c.state, c.code]));
 const opOf = new Map(t.classes.map((c) => [c.class, c.op]));
 const anyOp = 'x'.repeat(opIn.width);
 const row = (from, op, to, comment) => ({ match: { [sIn.name]: binary(code.get(from), sIn.width), [opIn.name]: op }, out: { [nOut.name]: binary(code.get(to), nOut.width) }, comment });
 const specific = []; const other = [];
 for (const r of t.transitions) {
 if (r.on === 'other') other.push(row(r.from, anyOp, r.to, `${r.from} on any other opcode -> ${r.to}`));
 else if (r.on === null) specific.push(row(r.from, anyOp, r.to, `${r.from} always -> ${r.to}`));
 else for (const c of r.on) specific.push(row(r.from, binary(opOf.get(c), opIn.width), r.to, `${r.from} on ${c} -> ${r.to}`));
 }
 const dflt = { match: { [sIn.name]: 'x'.repeat(sIn.width), [opIn.name]: anyOp }, out: { [nOut.name]: binary(code.get(t.default), nOut.width) }, comment: `default -> ${t.default}` };
 return [...specific, ...other, dflt];
}
function decoderSpec(params, tables) {
 const t = tables[params.table];
 const ins = params.inputs; const outs = params.outputs;
 const clean = (s) => s.replace(/x/g, '0');
 if (params.form === 'opcode-columns') {
 const { name, width } = ins[0];
 return t.columns.map((c) => ({ match: { [name]: c.op.toString(2).padStart(width, '0') }, out: Object.fromEntries(outs.map((o) => [o.name, clean(c.values[o.name])])) }));
 }
 if (params.form === 'pattern-rows') {
 return t.map((r) => ({ match: Object.fromEntries(ins.map((i) => [i.name, r[i.name]])), out: Object.fromEntries(outs.map((o) => [o.name, clean(r[o.name])])) }));
 }
 if (params.form === 'state-columns') {
 const { name, width } = ins[0];
 return t.columns.map((c) => ({ match: { [name]: binary(c.code, width) }, out: Object.fromEntries(outs.map((o) => [o.name, clean(c.values[o.name])])) }));
 }
 if (params.form === 'next-state') return nextStateSpec(params, tables);
 const o = outs[0].name;
 return t.map((r) => {
 const neg = r[o].startsWith('~');
 return { match: { [params.select]: r[params.select] }, out: { [o]: { flag: neg ? r[o].slice(1) : r[o], invert: neg } } };
 });
}
function decoderCheck(params, tables) {
 const msgs = [];
 const t = tables[params.table];
 if (!Array.isArray(params.inputs) || !Array.isArray(params.outputs) || !params.inputs.length || !params.outputs.length) return ['parameters inputs and outputs must be lists of {name, width}'];
 if (!['opcode-columns', 'pattern-rows', 'flag-rows', 'state-columns', 'next-state'].includes(params.form)) return [`parameter form must be opcode-columns, pattern-rows, flag-rows, state-columns or next-state, not ${params.form}`];
 const width = Object.fromEntries(params.inputs.map((i) => [i.name, i.width]));
 if (params.form === 'opcode-columns' || params.form === 'state-columns') {
 if (!t || !Array.isArray(t.columns)) return [`table ${params.table} has no columns`];
 if (params.form === 'state-columns' && params.inputs.length !== 1) msgs.push('a state-columns decoder has one input, the state');
 } else if (params.form === 'next-state') {
 if (params.inputs.length !== 2 || params.outputs.length !== 1) return ['a next-state decoder has two inputs (the state, then the opcode) and one output (the next state)'];
 if (typeof params.states !== 'string' || !Array.isArray(tables[params.states]?.columns)) return [`parameter states must name a state-columns table (the Moore output table), not ${JSON.stringify(params.states)}`];
 if (!t || !Array.isArray(t.classes) || !Array.isArray(t.transitions) || typeof t.default !== 'string') return [`table ${params.table} must have the lists classes and transitions and the state name default`];
 } else if (!Array.isArray(t)) {
 return [`table ${params.table} is not a list of rows`];
 } else if (params.form === 'flag-rows') {
 if (params.outputs[0].width !== 1) msgs.push('a flag-rows decoder has one 1-bit output');
 if (!(params.select in width)) msgs.push(`select ${params.select} is not an input`);
 }
 return msgs;
}
const BITS = /^[01x]*$/;
const compatible = (a, b) => a.split('').every((c, i) => c === 'x' || b[i] === 'x' || c === b[i]);
function decoderTableProblems(params, tables, options = {}) {
 const out = [];
 const t = tables[params.table];
 const P = (severity, code, where, message) => out.push({ severity, code, table: params.table, ...where, message });
 const cell = (v, width, where, what) => {
 if (typeof v !== 'string') { P('error', 'table-missing-value', where, `table ${params.table}: ${what} has no value`); return false; }
 if (!BITS.test(v)) { P('error', 'table-bad-char', where, `table ${params.table}: ${what} is "${v}"; only 0, 1 and x may be written`); return false; }
 if (v.length !== width) { P('error', 'table-width', where, `table ${params.table}: ${what} is ${v.length} bits ("${v}"), the component has ${width}`); return false; }
 return true;
 };
 const clean = (s) => s.replace(/x/g, '0');
 if (params.form === 'opcode-columns') {
 const { name, width } = params.inputs[0];
 const seen = new Map();
 t.columns.forEach((c, k) => {
 const lbl = `column ${k}${c?.class ? ` (${c.class})` : ''}`;
 for (const o of params.outputs) cell(c?.values?.[o.name], o.width, { column: k, field: o.name }, `${lbl}, ${o.name}`);
 if (!Number.isInteger(c?.op) || c.op < 0) { P('error', 'table-not-rv32-opcode', { column: k, field: 'op' }, `table ${params.table}: ${lbl} has the opcode ${JSON.stringify(c?.op)}, which is not a non-negative integer`); return; }
 if (c.op >= 2 ** width) P('error', 'table-width', { column: k, field: 'op' }, `table ${params.table}: ${lbl} has the opcode ${c.op}, which does not fit the ${width} bits of ${name}`);
 else if ((c.op & 3) !== 3) P('error', 'table-not-rv32-opcode', { column: k, field: 'op' }, `table ${params.table}: ${lbl} has the opcode ${c.op}, which is not a 32-bit RISC-V opcode (its low two bits must be 11)`);
 else if (options.opcodes && !options.opcodes.has(c.op)) P('error', 'table-unknown-opcode', { column: k, field: 'op' }, `table ${params.table}: ${lbl} has the opcode ${c.op}, which is not a major opcode of this architecture`);
 if (seen.has(c.op)) P('error', 'table-duplicate-opcode', { column: k, otherColumn: seen.get(c.op), field: 'op' }, `table ${params.table}: ${lbl} repeats the opcode ${c.op} of column ${seen.get(c.op)}`);
 else seen.set(c.op, k);
 });
 } else if (params.form === 'pattern-rows') {
 const clean_ = new Set();
 t.forEach((r, k) => {
 const lbl = `row ${k}${r?.used_by ?? r?.instr ? ` (${r.used_by ?? r.instr})` : ''}`;
 let ok = true;
 for (const i of params.inputs) if (!cell(r?.[i.name], i.width, { row: k, field: i.name }, `${lbl}, input pattern ${i.name}`)) ok = false;
 for (const o of params.outputs) if (!cell(r?.[o.name], o.width, { row: k, field: o.name }, `${lbl}, output ${o.name}`)) ok = false;
 if (ok) clean_.add(k);
 });
 const label = (k) => `row ${k}${t[k].used_by ?? t[k].instr ? ` (${t[k].used_by ?? t[k].instr})` : ''}`;
 for (let j = 1; j < t.length; j++) {
 for (let i = 0; i < j; i++) {
 if (!clean_.has(i) || !clean_.has(j)) continue;
 if (!params.inputs.every((n) => compatible(t[i][n.name], t[j][n.name]))) continue;
 const same = params.outputs.every((o) => clean(t[i][o.name]) === clean(t[j][o.name]));
 if (same) P('warning', 'redundant-row', { row: j, otherRow: i }, `table ${params.table}: ${label(j)} and ${label(i)} both match some input and give the same outputs`);
 else P('error', 'conflicting-rows', { row: j, otherRow: i }, `table ${params.table}: ${label(j)} and ${label(i)} both match some input and give different outputs (the earlier row would win)`);
 }
 }
 } else if (params.form === 'state-columns') {
 const { name, width } = params.inputs[0];
 const seenState = new Map(); const seenCode = new Map();
 t.columns.forEach((c, k) => {
 const lbl = `column ${k}${typeof c?.state === 'string' ? ` (${c.state})` : ''}`;
 for (const o of params.outputs) cell(c?.values?.[o.name], o.width, { column: k, field: o.name }, `${lbl}, ${o.name}`);
 if (typeof c?.state !== 'string' || c.state === '') P('error', 'table-missing-value', { column: k, field: 'state' }, `table ${params.table}: ${lbl} has no state name`);
 else if (seenState.has(c.state)) P('error', 'table-duplicate-state', { column: k, otherColumn: seenState.get(c.state), field: 'state' }, `table ${params.table}: ${lbl} repeats the state ${c.state} of column ${seenState.get(c.state)}`);
 else seenState.set(c.state, k);
 if (!Number.isInteger(c?.code) || c.code < 0) P('error', 'table-bad-code', { column: k, field: 'code' }, `table ${params.table}: ${lbl} has the state code ${JSON.stringify(c?.code)}, which is not a non-negative integer`);
 else if (c.code >= 2 ** width) P('error', 'table-width', { column: k, field: 'code' }, `table ${params.table}: ${lbl} has the state code ${c.code}, which does not fit the ${width} bits of ${name}`);
 else if (seenCode.has(c.code)) P('error', 'table-duplicate-code', { column: k, otherColumn: seenCode.get(c.code), field: 'code' }, `table ${params.table}: ${lbl} repeats the state code ${c.code} of column ${seenCode.get(c.code)}`);
 else seenCode.set(c.code, k);
 });
 } else if (params.form === 'next-state') {
 const [sIn, opIn] = params.inputs; const nOut = params.outputs[0];
 const states = new Map();
 for (const c of tables[params.states].columns) if (typeof c?.state === 'string' && Number.isInteger(c.code)) states.set(c.state, c.code);
 const classes = new Map(); const ops = new Map();
 t.classes.forEach((c, k) => {
 const lbl = `class ${k}${typeof c?.class === 'string' ? ` (${c.class})` : ''}`;
 if (typeof c?.class !== 'string' || c.class === '') P('error', 'table-missing-value', { row: k, field: 'class' }, `table ${params.table}: ${lbl} has no name`);
 else if (classes.has(c.class)) P('error', 'table-duplicate-class', { row: k, otherRow: classes.get(c.class), field: 'class' }, `table ${params.table}: ${lbl} repeats the class ${c.class} of class ${classes.get(c.class)}`);
 else classes.set(c.class, k);
 if (!Number.isInteger(c?.op) || c.op < 0) P('error', 'table-missing-value', { row: k, field: 'op' }, `table ${params.table}: ${lbl} has the opcode ${JSON.stringify(c?.op)}, which is not a non-negative integer`);
 else if (c.op >= 2 ** opIn.width) P('error', 'table-width', { row: k, field: 'op' }, `table ${params.table}: ${lbl} has the opcode ${c.op}, which does not fit the ${opIn.width} bits of ${opIn.name}`);
 else if (ops.has(c.op)) P('error', 'table-duplicate-opcode', { row: k, otherRow: ops.get(c.op), field: 'op' }, `table ${params.table}: ${lbl} repeats the opcode ${c.op} of class ${ops.get(c.op)}`);
 else ops.set(c.op, k);
 });
 const known = (name, field, where, fits) => {
 if (typeof name !== 'string' || !states.has(name)) { P('error', 'table-unknown-state', { ...where, field }, `table ${params.table}: ${where.row === undefined ? 'the default' : `row ${where.row}`} names the state "${name}" in ${field}, which ${params.states} does not have`); return false; }
 if (states.get(name) >= 2 ** fits.width) { P('error', 'table-width', { ...where, field }, `table ${params.table}: the state ${name} (code ${states.get(name)}) does not fit the ${fits.width} bits of ${fits.name}`); return false; }
 return true;
 };
 known(t.default, 'default', {}, nOut);
 const covered = new Map();
 const clash = (k, i, what) => {
 const same = t.transitions[i].to === t.transitions[k].to;
 P(same ? 'warning' : 'error', same ? 'redundant-row' : 'conflicting-rows', { row: k, otherRow: i },
 `table ${params.table}: row ${k} (${t.transitions[k].from} -> ${t.transitions[k].to}) also takes ${what}, which row ${i} takes first (${same ? 'to the same state' : `to ${t.transitions[i].to}`})`);
 };
 const usable = t.transitions.map((r, k) => {
 const fromOk = known(r?.from, 'from', { row: k }, sIn); const toOk = known(r?.to, 'to', { row: k }, nOut);
 if (!(r?.on === null || r?.on === 'other' || Array.isArray(r?.on))) P('error', 'table-bad-expression', { row: k, field: 'on' }, `table ${params.table}: row ${k}, on is ${JSON.stringify(r?.on)}; it must be null, "other" or a list of class names`);
 else if (Array.isArray(r.on)) for (const c of r.on) if (!classes.has(c)) P('error', 'table-unknown-class', { row: k, field: 'on' }, `table ${params.table}: row ${k} names the class "${c}" in on, which the table's classes do not have`);
 return fromOk && toOk && (r.on === null || r.on === 'other' || Array.isArray(r.on));
 });
 const order = [...t.transitions.keys()].filter((k) => usable[k]);
 for (const k of [...order.filter((j) => t.transitions[j].on !== 'other'), ...order.filter((j) => t.transitions[j].on === 'other')]) {
 const r = t.transitions[k];
 const keys = r.on === 'other' ? [`${r.from}|`] : r.on === null ? [...classes.keys(), ''].map((c) => `${r.from}|${c}`) : r.on.filter((c) => classes.has(c)).map((c) => `${r.from}|${c}`);
 const free = keys.filter((key) => !covered.has(key));
 if (r.on === null ? free.length === 0 : free.length < keys.length) {
 const key = keys.find((x) => covered.has(x));
 clash(k, covered.get(key), key.endsWith('|') ? 'the opcodes of no class' : `the class ${key.split('|')[1]}`);
 }
 for (const key of free) covered.set(key, k);
 }
 } else {
 const o = params.outputs[0].name;
 const sel = params.inputs.find((i) => i.name === params.select);
 const flags = new Set(params.inputs.filter((i) => i.width === 1 && i.name !== params.select).map((i) => i.name));
 const seen = new Map();
 t.forEach((r, k) => {
 const lbl = `row ${k}${r?.instr ? ` (${r.instr})` : ''}`;
 const ok = cell(r?.[params.select], sel.width, { row: k, field: params.select }, `${lbl}, select ${params.select}`);
 if (typeof r?.[o] !== 'string') P('error', 'table-missing-value', { row: k, field: o }, `table ${params.table}: ${lbl}, output ${o} has no value`);
 else if (!flags.has(r[o].replace(/^~/, ''))) P('error', 'table-bad-expression', { row: k, field: o }, `table ${params.table}: ${lbl} gives "${r[o]}", which is not a one-bit flag input, or its complement written ~flag`);
 if (ok) {
 if (seen.has(r[params.select])) P('error', 'table-duplicate-select', { row: k, otherRow: seen.get(r[params.select]), field: params.select }, `table ${params.table}: ${lbl} repeats the ${params.select} value ${r[params.select]} of row ${seen.get(r[params.select])}`);
 else seen.set(r[params.select], k);
 }
 });
 }
 return out;
}
const overlaps = (a, b) => Object.keys(a.match).every((n) => a.match[n].split('').every((c, i) => c === 'x' || b.match[n][i] === 'x' || c === b.match[n][i]));
function lowerRows(ctx, inst, spec) {
 const { inputs, outputs } = inst.params;
 const lazy = (f) => { const m = new Map(); return (i) => { if (!m.has(i)) m.set(i, f(i)); return m.get(i); }; };
 const cond = lazy((i) => {
 const row = spec[i];
 const bits = []; const want = [];
 for (const i of inputs) {
 const p = row.match[i.name];
 if (p === undefined) continue;
 for (let k = 0; k < p.length; k++) {
 if (p[k] === 'x') continue;
 bits.push(inst.in[i.name][p.length - 1 - k]);
 want.push(p[k]);
 }
 }
 return ctx.equals(bits, want);
 });
 const sel = lazy((i) => {
 let blocked = '0';
 for (let j = 0; j < i; j++) if (overlaps(spec[i], spec[j])) blocked = ctx.or1(blocked, cond(j));
 return ctx.and1(cond(i), ctx.not1(blocked));
 });
 const out = {};
 for (const o of outputs) {
 const zero = rep('0', o.width);
 const vals = []; const used = [];
 spec.forEach((row, i) => {
 const v = row.out[o.name];
 if (typeof v === 'string' && !v.includes('1')) return;
 const s = sel(i);
 if (s === '0') return;
 let bits;
 if (typeof v === 'string') bits = fromPattern(v);
 else { const f = inst.in[v.flag][0]; bits = [v.invert ? ctx.not1(f) : f]; }
 vals.push(bits); used.push(s);
 });
 out[o.name] = used.length ? ctx.pmux(zero, vals, used) : zero;
 }
 return out;
}
function muxTree(ctx, inputs, sel) {
 let layer = Array.from({ length: 1 << sel.length }, (_, i) => inputs[Math.min(i, inputs.length - 1)]);
 for (let k = 0; layer.length > 1; k++) {
 const next = [];
 for (let i = 0; i < layer.length; i += 2) next.push(layer[i].join(',') === layer[i + 1].join(',') ? layer[i] : ctx.mux(sel[k], layer[i], layer[i + 1]));
 layer = next;
 }
 return layer[0];
}
const ALU_OPS = {
 add: (c, a, b, w) => c.bin('$add', a, b, w),
 sub: (c, a, b, w) => c.bin('$sub', a, b, w),
 sll: (c, a, b, w) => c.bin('$shl', a, b.slice(0, clog2(w)), w),
 srl: (c, a, b, w) => c.bin('$shr', a, b.slice(0, clog2(w)), w),
 sra: (c, a, b, w) => c.bin('$sshr', a, b.slice(0, clog2(w)), w, { aSigned: true }),
 slt: (c, a, b, w) => [c.lt(a, b, true), ...rep('0', w - 1)],
 sltu: (c, a, b, w) => [c.lt(a, b, false), ...rep('0', w - 1)],
 xor: (c, a, b, w) => c.bin('$xor', a, b, w),
 or: (c, a, b, w) => c.bin('$or', a, b, w),
 and: (c, a, b, w) => c.bin('$and', a, b, w),
 pass: (c, a, b) => b,
};
const IMM_FORMATS = {
 I: (w) => [...w.slice(20, 31), ...rep(w[31], 21)],
 S: (w) => [...w.slice(7, 12), ...w.slice(25, 31), ...rep(w[31], 21)],
 B: (w) => ['0', ...w.slice(8, 12), ...w.slice(25, 31), w[7], ...rep(w[31], 20)],
 U: (w) => [...rep('0', 12), ...w.slice(12, 32)],
 J: (w) => ['0', ...w.slice(21, 31), w[20], ...w.slice(12, 20), ...rep(w[31], 12)],
};
const memCheck = (p) => {
 const m = widthProblems(p, 'words', 'width');
 if (isPosInt(p.words) && (p.words & (p.words - 1)) !== 0) m.push('parameter words must be a power of two');
 if (p.wordAddressed) { if (!isPosInt(p.addrWidth) || p.addrWidth < clog2(p.words)) m.push('parameter addrWidth must cover the word index'); } else if (!isPosInt(p.addrWidth) || p.addrWidth < 2 + clog2(p.words)) m.push('parameter addrWidth must cover the word index plus two byte-offset bits');
 return m;
};
const svId = (s) => String(s).replace(/[^A-Za-z0-9_]/g, '_');
const svBin = (bits) => `${bits.length}'b${bits}`;
const svHex = (value, width) => `${width}'h${BigInt.asUintN(width, BigInt(value)).toString(16)}`;
const ePort = (name, dir, width) => ({ name, dir, width });
const eParam = (name, def, type) => ({ name, default: String(def), ...(type === undefined ? {} : { type }) });
function emitDecoder(p, tables) {
 const t = tables[p.table];
 const spec = decoderSpec(p, tables);
 const byColumn = p.form === 'opcode-columns' || p.form === 'state-columns';
 const comments = p.form === 'opcode-columns' ? t.columns.map((c) => c.class) : p.form === 'state-columns' ? t.columns.map((c) => c.state)
 : p.form === 'next-state' ? spec.map((r) => r.comment) : t.map((r) => r.used_by ?? r.instr);
 const raw = byColumn ? t.columns.map((c) => c.values) : p.form === 'next-state' ? [] : t;
 const dontCare = p.outputs.some((o) => raw.some((r) => typeof r[o.name] === 'string' && r[o.name].includes('x')));
 const keys = p.form === 'flag-rows' ? [p.select] : byColumn ? [p.inputs[0].name] : p.inputs.map((i) => i.name);
 const sel = keys.length === 1 ? keys[0] : `{${keys.join(', ')}}`;
 const label = (row) => keys.map((k) => row.match[k]).join('_').replace(/x/g, '?');
 const pat = (row) => `${keys.reduce((n, k) => n + row.match[k].length, 0)}'b${label(row)}`;
 const casez = spec.some((r) => label(r).includes('?'));
 const assign = (o, v) => (typeof v === 'string' ? `${o.name} = ${svBin(v)};` : `${o.name} = ${v.invert ? '~' : ''}${v.flag};`);
 const catchAll = spec.length > 0 && /^[?_]+$/.test(label(spec[spec.length - 1]));
 const body = [`// table "${p.table}"${p.form === 'flag-rows' ? '' : ' (the first matching row wins)'}; ${catchAll ? 'the last row matches every input.' : 'an input no row matches gives 0.'}`];
 if (dontCare) body.push("// A don't-care (x) of the table is written as 0, as in the model and the lowered netlist.");
 body.push('always_comb begin', `  ${casez ? 'casez' : 'case'} (${sel})`);
 spec.forEach((row, i) => {
 body.push(`    ${pat(row)}: begin${comments[i] ? ` // ${comments[i]}` : ''}`);
 for (const o of p.outputs) body.push(`      ${assign(o, row.out[o.name])}`);
 body.push('    end');
 });
 if (!catchAll) {
 body.push('    default: begin');
 for (const o of p.outputs) body.push(`      ${o.name} = ${o.width}'b${'0'.repeat(o.width)};`);
 body.push('    end');
 }
 body.push('  endcase', 'end');
 return {
 name: `mavilera_table_decoder_${svId(p.table)}`,
 summary: `decoder driven by the table "${p.table}": the outputs are those of the first row the inputs match`,
 parameters: [], params: {},
 ports: [...p.inputs.map((i) => ePort(i.name, 'in', i.width)), ...p.outputs.map((o) => ePort(o.name, 'out', o.width))],
 body,
 };
}
const ALU_SV = {
 add: 'a + b', sub: 'a - b', sll: 'a << shamt', srl: 'a >> shamt', sra: 'a_s >>> shamt',
 slt: "{{(WIDTH-1){1'b0}}, lt}", sltu: "{{(WIDTH-1){1'b0}}, ltu}", xor: 'a ^ b', or: 'a | b', and: 'a & b', pass: 'b',
};
const IMM_SV = {
 I: '{{21{instr[31]}}, instr[30:20]}',
 S: '{{21{instr[31]}}, instr[30:25], instr[11:7]}',
 B: "{{20{instr[31]}}, instr[7], instr[30:25], instr[11:8], 1'b0}",
 U: "{instr[31:12], 12'b0}",
 J: "{{12{instr[31]}}, instr[19:12], instr[20], instr[30:21], 1'b0}",
};
const GATE_SV = { and: '&', or: '|', xor: '^', nand: '&', nor: '|', xnor: '^' };
const CMP_SV = { eq: 'a == b', ne: 'a != b', lt: '$signed(a) < $signed(b)', ltu: 'a < b', ge: '$signed(a) >= $signed(b)', geu: 'a >= b' };
const GATES = { and: '$and', or: '$or', xor: '$xor', xnor: '$xor', nand: '$and', nor: '$or' };
export const LIBRARY = Object.freeze({
 register: {
 type: 'register',
 deferred: true,
 clocked: true,
 ports: (p) => [inp('d', p.width), ...(p.enable ? [inp('en', 1)] : []), ...(p.clear ? [inp('clear', 1)] : []), outp('q', p.width)],
 check: (p) => [...widthProblems(p, 'width'), ...(p.clear && p.clearValue !== undefined && !Number.isInteger(p.clearValue) ? ['parameter clearValue must be an integer'] : [])],
 lower(ctx, { params: p, in: i, out: o }) {
 let d = i.d;
 if (p.enable) d = ctx.mux(i.en[0], o.q, d);
 if (p.clear) d = ctx.mux(i.clear[0], d, ctx.constant(p.clearValue ?? 0, p.width));
 if (ctx.reset && p.reset !== false) d = ctx.mux(ctx.reset[0], d, ctx.constant(p.resetValue ?? 0, p.width));
 ctx.dff(ctx.clk[0], d, o.q);
 },
 emit: (p) => ({
 name: `mavilera_register${p.enable ? '_en' : ''}${p.clear ? '_clr' : ''}`,
 summary: `register${p.enable ? ' with an enable' : ''}${p.enable && p.clear ? ' and' : ''}${p.clear ? ' with a synchronous clear' : ''}: q takes d on the rising edge of clock; a high reset (synchronous${p.enable || p.clear ? `, with priority over the ${p.clear && p.enable ? 'clear and the enable' : p.clear ? 'clear' : 'enable'}` : ''}) loads RESET_VALUE${p.clear ? `; clear (synchronous${p.enable ? ', with priority over the enable' : ''}) loads CLEAR_VALUE` : ''}`,
 parameters: [eParam('WIDTH', 32), eParam('RESET_VALUE', "'0", 'logic [WIDTH-1:0]'), ...(p.clear ? [eParam('CLEAR_VALUE', "'0", 'logic [WIDTH-1:0]')] : [])],
 params: { WIDTH: String(p.width), RESET_VALUE: svHex(p.resetValue ?? 0, p.width), ...(p.clear ? { CLEAR_VALUE: svHex(p.clearValue ?? 0, p.width) } : {}) },
 tieReset: p.reset === false,
 ports: [ePort('clock', 'in', 1), ePort('reset', 'in', 1), ePort('d', 'in', 'WIDTH'), ...(p.enable ? [ePort('en', 'in', 1)] : []), ...(p.clear ? [ePort('clear', 'in', 1)] : []), ePort('q', 'out', 'WIDTH')],
 body: ['always_ff @(posedge clock) begin', '  if (reset) q <= RESET_VALUE;', ...(p.clear ? ['  else if (clear) q <= CLEAR_VALUE;'] : []), p.enable ? '  else if (en) q <= d;' : '  else q <= d;', 'end'],
 }),
 },
 adder: {
 type: 'adder',
 ports: (p) => [inp('a', p.width), inp('b', p.width), outp('y', p.width)],
 check: (p) => widthProblems(p, 'width'),
 lower: (ctx, { params: p, in: i }) => ({ y: ctx.bin('$add', i.a, i.b, p.width) }),
 emit: (p) => ({
 name: 'mavilera_adder', summary: 'adder: y = a + b, modulo 2^WIDTH', parameters: [eParam('WIDTH', 32)], params: { WIDTH: String(p.width) },
 ports: [ePort('a', 'in', 'WIDTH'), ePort('b', 'in', 'WIDTH'), ePort('y', 'out', 'WIDTH')],
 body: ['assign y = a + b;'],
 }),
 },
 mux: {
 type: 'mux',
 ports: (p) => [...Array.from({ length: p.inputs }, (_, k) => inp(`in${k}`, p.width)), inp('sel', clog2(p.inputs)), outp('y', p.width)],
 check: (p) => [...widthProblems(p, 'width'), ...(Number.isInteger(p.inputs) && p.inputs >= 2 ? [] : ['parameter inputs must be an integer of at least 2'])],
 lower: (ctx, { params: p, in: i }) => ({ y: muxTree(ctx, Array.from({ length: p.inputs }, (_, k) => i[`in${k}`]), i.sel) }),
 emit(p) {
 const n = p.inputs; const sw = clog2(n);
 const body = ['always_comb begin', '  case (sel)'];
 for (let k = 0; k < n - 1; k++) body.push(`    ${sw}'d${k}: y = in${k};`);
 body.push(`    default: y = in${n - 1}; // ${sw}'d${n - 1}, and any select past the last input`, '  endcase', 'end');
 return {
 name: `mavilera_mux${n}`, summary: `${n}-input multiplexer: y is the input numbered by sel; a select past the last input picks the last one`,
 parameters: [eParam('WIDTH', 32)], params: { WIDTH: String(p.width) },
 ports: [...Array.from({ length: n }, (_, k) => ePort(`in${k}`, 'in', 'WIDTH')), ePort('sel', 'in', sw), ePort('y', 'out', 'WIDTH')],
 body,
 };
 },
 },
 constant: {
 type: 'constant',
 ports: (p) => [outp('y', p.width)],
 check: (p) => [...widthProblems(p, 'width'), ...(Number.isInteger(p.value) ? [] : ['parameter value must be an integer'])],
 lower: (ctx, { params: p }) => ({ y: ctx.constant(p.value, p.width) }),
 emit: (p) => ({
 name: 'mavilera_constant', summary: 'constant: y is always VALUE', parameters: [eParam('WIDTH', 32), eParam('VALUE', "'0", 'logic [WIDTH-1:0]')],
 params: { WIDTH: String(p.width), VALUE: svHex(p.value, p.width) },
 ports: [ePort('y', 'out', 'WIDTH')], body: ['assign y = VALUE;'],
 }),
 },
 slice: {
 type: 'slice',
 ports: (p) => [inp('in', p.inWidth), outp('out', p.width)],
 check: (p) => [...widthProblems(p, 'inWidth', 'width'), ...(Number.isInteger(p.lsb) && p.lsb >= 0 && p.lsb + p.width <= p.inWidth ? [] : ['the slice lies outside the input'])],
 lower: (ctx, { params: p, in: i }) => ({ out: i.in.slice(p.lsb, p.lsb + p.width) }),
 emit: (p) => ({
 name: 'mavilera_slice', summary: 'slice: out is WIDTH bits of in, starting at bit LSB', parameters: [eParam('IN_WIDTH', 32), eParam('WIDTH', 1), eParam('LSB', 0)],
 params: { IN_WIDTH: String(p.inWidth), WIDTH: String(p.width), LSB: String(p.lsb) },
 ports: [ePort('in', 'in', 'IN_WIDTH'), ePort('out', 'out', 'WIDTH')], body: ['assign out = in[LSB +: WIDTH];'],
 }),
 },
 concat: {
 type: 'concat',
 ports: (p) => [...p.widths.map((w, k) => inp(`in${k}`, w)), outp('out', p.widths.reduce((a, b) => a + b, 0))],
 check: (p) => (Array.isArray(p.widths) && p.widths.length >= 1 && p.widths.every(isPosInt) ? [] : ['parameter widths must be a list of positive integers']),
 lower: (ctx, { params: p, in: i }) => ({ out: p.widths.flatMap((w, k) => i[`in${k}`]) }),
 emit(p) {
 const n = p.widths.length;
 const ws = p.widths.map((_, k) => `W${k}`);
 return {
 name: `mavilera_concat${n}`, summary: `concatenation of ${n} input${n > 1 ? 's' : ''}: in0 is the least significant part`,
 parameters: ws.map((w, k) => eParam(w, p.widths[k])), params: Object.fromEntries(ws.map((w, k) => [w, String(p.widths[k])])),
 ports: [...ws.map((w, k) => ePort(`in${k}`, 'in', w)), ePort('out', 'out', `(${ws.join(' + ')})`)],
 body: [`assign out = {${ws.map((_, k) => `in${k}`).reverse().join(', ')}};`],
 };
 },
 },
 extend: {
 type: 'extend',
 ports: (p) => [inp('in', p.inWidth), outp('out', p.outWidth)],
 check: (p) => [...widthProblems(p, 'inWidth', 'outWidth'), ...(p.outWidth >= p.inWidth ? [] : ['outWidth must not be smaller than inWidth'])],
 lower: (ctx, { params: p, in: i }) => ({ out: [...i.in, ...rep(p.signed ? i.in[p.inWidth - 1] : '0', p.outWidth - p.inWidth)] }),
 emit: (p) => ({
 name: p.signed ? 'mavilera_sign_extend' : 'mavilera_zero_extend',
 summary: `${p.signed ? 'sign' : 'zero'} extension of in from IN_WIDTH to OUT_WIDTH bits`,
 parameters: [eParam('IN_WIDTH', 16), eParam('OUT_WIDTH', 32)], params: { IN_WIDTH: String(p.inWidth), OUT_WIDTH: String(p.outWidth) },
 ports: [ePort('in', 'in', 'IN_WIDTH'), ePort('out', 'out', 'OUT_WIDTH')], body: [p.signed ? 'assign out = $signed(in);' : 'assign out = in;'],
 }),
 },
 gate: {
 type: 'gate',
 ports: (p) => [...Array.from({ length: p.inputs ?? 2 }, (_, k) => inp(`in${k}`, p.width ?? 1)), outp('y', p.width ?? 1)],
 check: (p) => {
 const n = p.inputs ?? 2;
 const m = [];
 if (p.width !== undefined && !isPosInt(p.width)) m.push('parameter width must be a positive integer');
 if (p.op === 'not') { if (n !== 1) m.push('a not gate has one input'); } else if (!(p.op in GATES)) m.push(`parameter op must be and, or, xor, xnor, nand, nor or not, not ${p.op}`);
 else if (!(Number.isInteger(n) && n >= 2)) m.push('parameter inputs must be an integer of at least 2');
 return m;
 },
 lower(ctx, { params: p, in: i }) {
 const w = p.width ?? 1; const n = p.inputs ?? 2;
 if (p.op === 'not') return { y: ctx.un('$not', i.in0, w) };
 let y = i.in0;
 for (let k = 1; k < n; k++) y = ctx.bin(GATES[p.op], y, i[`in${k}`], w);
 if (p.op === 'nand' || p.op === 'nor' || p.op === 'xnor') y = ctx.un('$not', y, w);
 return { y };
 },
 emit(p) {
 const n = p.inputs ?? 2;
 const ins = Array.from({ length: n }, (_, k) => `in${k}`);
 const expr = p.op === 'not' ? '~in0' : p.op === 'and' || p.op === 'or' || p.op === 'xor' ? ins.join(` ${GATE_SV[p.op]} `) : `~(${ins.join(` ${GATE_SV[p.op]} `)})`;
 return {
 name: p.op === 'not' ? 'mavilera_not' : `mavilera_${p.op}${n}`,
 summary: p.op === 'not' ? 'bitwise inverter' : `bitwise ${p.op} of ${n} inputs`,
 parameters: [eParam('WIDTH', 1)], params: { WIDTH: String(p.width ?? 1) },
 ports: [...ins.map((k) => ePort(k, 'in', 'WIDTH')), ePort('y', 'out', 'WIDTH')], body: [`assign y = ${expr};`],
 };
 },
 },
 bus: {
 type: 'bus',
 ports: (p) => [...Array.from({ length: p.inputs }, (_, k) => inp(`d${k}`, p.width)), ...Array.from({ length: p.inputs }, (_, k) => inp(`e${k}`, 1)), outp('y', p.width), outp('conflict', 1)],
 check: (p) => [...widthProblems(p, 'width'), ...(Number.isInteger(p.inputs) && p.inputs >= 1 ? [] : ['parameter inputs must be an integer of at least 1'])],
 lower(ctx, { params: p, in: i }) {
 let y = null; let any = '0'; let conflict = '0';
 for (let k = 0; k < p.inputs; k++) {
 const e = i[`e${k}`][0];
 const gated = ctx.bin('$and', i[`d${k}`], rep(e, p.width), p.width);
 y = y === null ? gated : ctx.bin('$or', y, gated, p.width);
 conflict = ctx.or1(conflict, ctx.and1(e, any));
 any = ctx.or1(any, e);
 }
 return { y, conflict: [conflict] };
 },
 emit(p) {
 const n = p.inputs;
 const ks = Array.from({ length: n }, (_, k) => k);
 return {
 name: `mavilera_bus${n}`,
 summary: `bus of ${n} driver${n > 1 ? 's' : ''}: y is the OR of the drivers whose enable is 1 (AND-OR: an FPGA has no internal tri-state); conflict is 1 when two enables or more are 1`,
 parameters: [eParam('WIDTH', 8)], params: { WIDTH: String(p.width) },
 ports: [...ks.map((k) => ePort(`d${k}`, 'in', 'WIDTH')), ...ks.map((k) => ePort(`e${k}`, 'in', 1)), ePort('y', 'out', 'WIDTH'), ePort('conflict', 'out', 1)],
 body: [
 '// no tri-state inside an FPGA: each driver is gated by its enable and the gated drivers are ORed',
 `assign y = ${ks.map((k) => `(d${k} & {WIDTH{e${k}}})`).join(' | ')};`,
 `assign conflict = (${ks.map((k) => `32'(e${k})`).join(' + ')}) > 32'd1;`,
 ],
 };
 },
 },
 comparator: {
 type: 'comparator',
 ports: (p) => [inp('a', p.width), inp('b', p.width), outp('y', 1)],
 check: (p) => [...widthProblems(p, 'width'), ...(['eq', 'ne', 'lt', 'ltu', 'ge', 'geu'].includes(p.op) ? [] : [`parameter op must be eq, ne, lt, ltu, ge or geu, not ${p.op}`])],
 lower(ctx, { params: p, in: i }) {
 const type = { eq: '$eq', ne: '$ne', lt: '$lt', ltu: '$lt', ge: '$ge', geu: '$ge' }[p.op];
 return { y: ctx.bin(type, i.a, i.b, 1, { signed: p.op === 'lt' || p.op === 'ge' }) };
 },
 emit: (p) => ({
 name: `mavilera_cmp_${p.op}`, summary: `comparator: y is 1 when a ${p.op} b${['lt', 'ge'].includes(p.op) ? ' (signed)' : ['ltu', 'geu'].includes(p.op) ? ' (unsigned)' : ''}`,
 parameters: [eParam('WIDTH', 32)], params: { WIDTH: String(p.width) },
 ports: [ePort('a', 'in', 'WIDTH'), ePort('b', 'in', 'WIDTH'), ePort('y', 'out', 1)], body: [`assign y = ${CMP_SV[p.op]};`],
 }),
 },
 alu: {
 type: 'alu',
 ports: (p) => [inp('a', p.width), inp('b', p.width), inp('ctrl', p.ctrlWidth), outp('y', p.width), outp('zero', 1), outp('lt', 1), outp('ltu', 1)],
 tables: (p) => [p.table],
 check: (p, tables) => {
 const m = widthProblems(p, 'width', 'ctrlWidth');
 for (const r of tables[p.table] ?? []) {
 if (!(r.op in ALU_OPS)) m.push(`table ${p.table}: operation ${r.op} is not one this ALU implements`);
 if (typeof r.ALUCtrl !== 'string' || r.ALUCtrl.length !== p.ctrlWidth) m.push(`table ${p.table}: code ${r.ALUCtrl} is not ${p.ctrlWidth} bits`);
 }
 return m;
 },
 lower(ctx, { params: p, in: i }) {
 const rows = ctx.tables[p.table];
 const sels = rows.map((r) => ctx.equals(i.ctrl, fromPattern(r.ALUCtrl)));
 const vals = rows.map((r) => ALU_OPS[r.op](ctx, i.a, i.b, p.width));
 const y = ctx.pmux(rep('0', p.width), vals, sels);
 return { y, zero: [ctx.un('$logic_not', y, 1)[0]], lt: [ctx.lt(i.a, i.b, true)], ltu: [ctx.lt(i.a, i.b, false)] };
 },
 emit(p, tables) {
 const rows = tables[p.table];
 if (p.width < 2) throw new Error(`the ALU emitter needs a width of at least 2 (it is ${p.width})`);
 const body = [
 `// table "${p.table}": the operation of each ctrl code; a code of no row gives 0.`,
 'localparam SHAMT_WIDTH = $clog2(WIDTH);',
 'logic signed [WIDTH-1:0] a_s;',
 'logic [SHAMT_WIDTH-1:0] shamt;',
 'assign a_s = a;',
 'assign shamt = b[SHAMT_WIDTH-1:0]; // shifts use the low bits of b',
 '// lt and ltu compare the operands a and b, whatever the operation',
 'assign lt = $signed(a) < $signed(b);',
 'assign ltu = a < b;',
 'always_comb begin',
 '  case (ctrl)',
 ...rows.map((r) => `    ${svBin(r.ALUCtrl)}: y = ${ALU_SV[r.op]}; // ${r.op}`),
 "    default: y = '0;",
 '  endcase',
 'end',
 "assign zero = (y == '0);",
 ];
 return {
 name: `mavilera_alu_${svId(p.table)}`, summary: `ALU driven by the table "${p.table}": y, and the flags zero (y == 0), lt (a < b signed) and ltu (a < b unsigned)`,
 parameters: [eParam('WIDTH', 32)], params: { WIDTH: String(p.width) },
 ports: [ePort('a', 'in', 'WIDTH'), ePort('b', 'in', 'WIDTH'), ePort('ctrl', 'in', p.ctrlWidth), ePort('y', 'out', 'WIDTH'), ePort('zero', 'out', 1), ePort('lt', 'out', 1), ePort('ltu', 'out', 1)],
 body,
 };
 },
 },
 immediate_generator: {
 type: 'immediate_generator',
 ports: (p) => [inp('instr', 32), inp('sel', p.selWidth), outp('imm', 32)],
 tables: (p) => [p.table],
 check: (p, tables) => {
 const m = widthProblems(p, 'selWidth');
 for (const r of tables[p.table] ?? []) {
 if (!(String(r.format)[0] in IMM_FORMATS)) m.push(`table ${p.table}: format "${r.format}" is not I, S, B, U or J`);
 if (typeof r.ImmSel !== 'string' || r.ImmSel.length !== p.selWidth) m.push(`table ${p.table}: code ${r.ImmSel} is not ${p.selWidth} bits`);
 }
 return m;
 },
 lower(ctx, { params: p, in: i }) {
 const rows = ctx.tables[p.table];
 const sels = rows.map((r) => ctx.equals(i.sel, fromPattern(r.ImmSel)));
 return { imm: ctx.pmux(rep('0', 32), rows.map((r) => IMM_FORMATS[String(r.format)[0]](i.instr)), sels) };
 },
 emit(p, tables) {
 const rows = tables[p.table];
 const formats = [...new Set(rows.map((r) => String(r.format)[0]))];
 return {
 name: `mavilera_immediate_generator_${svId(p.table)}`, summary: `immediate generator driven by the table "${p.table}": the format of tab:sc-imm that sel selects, cut from instr`,
 parameters: [], params: {},
 ports: [ePort('instr', 'in', 32), ePort('sel', 'in', p.selWidth), ePort('imm', 'out', 32)],
 body: [
 '// the immediate formats of tab:sc-imm, cut from the instruction',
 ...formats.flatMap((f) => [`logic [31:0] imm_${f.toLowerCase()};`, `assign imm_${f.toLowerCase()} = ${IMM_SV[f]};`]),
 '',
 `// table "${p.table}": the format of each sel code (I, S, B, U or J); a code of no row gives 0.`,
 'always_comb begin',
 '  case (sel)',
 ...rows.map((r) => `    ${svBin(r.ImmSel)}: imm = imm_${String(r.format)[0].toLowerCase()}; // ${r.format}`),
 "    default: imm = 32'b0;",
 '  endcase',
 'end',
 ],
 };
 },
 },
 table_decoder: {
 type: 'table_decoder',
 ports: (p) => [...p.inputs.map((i) => inp(i.name, i.width)), ...p.outputs.map((o) => outp(o.name, o.width))],
 tables: (p) => (p.form === 'next-state' && typeof p.states === 'string' ? [p.table, p.states] : [p.table]),
 check: decoderCheck,
 checkTable: decoderTableProblems,
 lower: (ctx, inst) => lowerRows(ctx, inst, decoderSpec(inst.params, ctx.tables)),
 emit: emitDecoder,
 },
 register_file: {
 type: 'register_file',
 deferred: true,
 clocked: true,
 paths: (p) => [['ra1', 'rd1'], ['ra2', 'rd2'], ...(p.writeFirst ? ['wa', 'wd', 'we'].flatMap((w) => [[w, 'rd1'], [w, 'rd2']]) : [])],
 ports: (p) => [inp('ra1', clog2(p.words)), inp('ra2', clog2(p.words)), inp('wa', clog2(p.words)), inp('wd', p.width), inp('we', 1), outp('rd1', p.width), outp('rd2', p.width)],
 check: (p) => [...widthProblems(p, 'words', 'width'), ...(p.words >= 2 && (p.words & (p.words - 1)) === 0 ? [] : ['parameter words must be a power of two of at least 2'])],
 lower(ctx, { id, params: p, in: i, out: o }) {
 const ab = clog2(p.words);
 const nonzero = ctx.un('$reduce_bool', i.wa, 1)[0];
 const we = ctx.and1(i.we[0], nonzero);
 const raw = p.writeFirst ? [ctx.alloc(p.width), ctx.alloc(p.width)] : [o.rd1, o.rd2];
 ctx.memory({
 id, width: p.width, size: p.words, abits: ab,
 reads: [{ addr: i.ra1, data: raw[0] }, { addr: i.ra2, data: raw[1] }],
 writes: [{ addr: i.wa, data: i.wd, en: rep(we, p.width), clk: ctx.clk[0] }],
 });
 if (p.writeFirst) {
 [[i.ra1, o.rd1], [i.ra2, o.rd2]].forEach(([ra, rd], k) => {
 const same = ctx.and1(we, ctx.bin('$eq', ra, i.wa, 1)[0]);
 ctx.cell('$mux', { WIDTH: p.width }, { A: raw[k], B: i.wd, S: [same], Y: rd });
 });
 }
 },
 emit: (p) => ({
 name: p.writeFirst ? 'mavilera_register_file_wf' : 'mavilera_register_file',
 summary: `register file: two combinational read ports, one write port on the rising edge of clock; register 0 reads 0 and ignores writes; every register starts at 0${p.writeFirst ? '; a read of the register written in the same cycle gives the value being written (write-first)' : ''}`,
 parameters: [eParam('WIDTH', 32), eParam('WORDS', 32)], params: { WIDTH: String(p.width), WORDS: String(p.words) },
 ports: [ePort('clock', 'in', 1), ePort('ra1', 'in', '$clog2(WORDS)'), ePort('ra2', 'in', '$clog2(WORDS)'), ePort('wa', 'in', '$clog2(WORDS)'), ePort('wd', 'in', 'WIDTH'), ePort('we', 'in', 1), ePort('rd1', 'out', 'WIDTH'), ePort('rd2', 'out', 'WIDTH')],
 body: [
 'logic [WIDTH-1:0] regs [0:WORDS-1];',
 '',
 '// memory initialisation: every register starts at 0',
 'initial begin',
 "  for (int i = 0; i < WORDS; i++) regs[i] = '0;",
 'end',
 '',
 'always_ff @(posedge clock) begin',
 '  if (we && wa != 0) regs[wa] <= wd; // register 0 is never written',
 'end',
 '',
 ...(p.writeFirst
 ? ["assign rd1 = (ra1 == 0) ? '0 : (we && wa == ra1) ? wd : regs[ra1]; // write-first: the register being written reads as wd",
 "assign rd2 = (ra2 == 0) ? '0 : (we && wa == ra2) ? wd : regs[ra2];"]
 : ["assign rd1 = (ra1 == 0) ? '0 : regs[ra1];", "assign rd2 = (ra2 == 0) ? '0 : regs[ra2];"]),
 ],
 }),
 },
 instruction_memory: {
 type: 'instruction_memory',
 deferred: true,
 paths: () => [['addr', 'rdata']],
 ports: (p) => [inp('addr', p.addrWidth), outp('rdata', p.width)],
 check: memCheck,
 lower(ctx, { id, params: p, in: i, out: o }) {
 const ab = clog2(p.words);
 const lo = p.wordAddressed ? 0 : 2;
 ctx.memory({ id, width: p.width, size: p.words, abits: ab, reads: [{ addr: i.addr.slice(lo, lo + ab), data: o.rdata }], writes: [] });
 },
 emit(p) {
 if (p.words < 2) throw new Error(`the memory emitter needs at least 2 words (it is ${p.words})`);
 if (p.wordAddressed) {
 return {
 name: 'mavilera_instruction_memory_w', summary: 'read-only memory addressed by words: an array of WORDS words, read combinationally; the word is chosen by the low address bits (the address wraps); the contents come from the hexadecimal file INIT_FILE',
 parameters: [eParam('WORDS', 16), eParam('WIDTH', 8), eParam('ADDR_WIDTH', 4), eParam('INIT_FILE', '"program.hex"', '')],
 params: { WORDS: String(p.words), WIDTH: String(p.width), ADDR_WIDTH: String(p.addrWidth), INIT_FILE: { top: 'INIT_FILE', default: '"program.hex"' } },
 ports: [ePort('addr', 'in', 'ADDR_WIDTH'), ePort('rdata', 'out', 'WIDTH')],
 body: [
 'localparam INDEX_BITS = $clog2(WORDS);',
 'logic [WIDTH-1:0] rom [0:WORDS-1];',
 'logic [INDEX_BITS-1:0] index;',
 '',
 '// memory initialisation: one hexadecimal word per line',
 'initial $readmemh(INIT_FILE, rom);',
 '',
 'assign index = addr[0 +: INDEX_BITS]; // the address counts words',
 'assign rdata = rom[index];',
 ],
 };
 }
 return {
 name: 'mavilera_instruction_memory', summary: 'instruction memory: a read-only array of WORDS words, read combinationally; the word is chosen by the address bits above bit 1 (the address wraps); the contents come from the hexadecimal file INIT_FILE',
 parameters: [eParam('WORDS', 256), eParam('WIDTH', 32), eParam('ADDR_WIDTH', 32), eParam('INIT_FILE', '"program.hex"', '')],
 params: { WORDS: String(p.words), WIDTH: String(p.width), ADDR_WIDTH: String(p.addrWidth), INIT_FILE: { top: 'INIT_FILE', default: '"program.hex"' } },
 ports: [ePort('addr', 'in', 'ADDR_WIDTH'), ePort('rdata', 'out', 'WIDTH')],
 body: [
 'localparam INDEX_BITS = $clog2(WORDS);',
 'logic [WIDTH-1:0] rom [0:WORDS-1];',
 'logic [INDEX_BITS-1:0] index;',
 '',
 '// memory initialisation: one hexadecimal word per line',
 'initial $readmemh(INIT_FILE, rom);',
 '',
 'assign index = addr[2 +: INDEX_BITS]; // word address: the two byte-offset bits are dropped',
 'assign rdata = rom[index];',
 ],
 };
 },
 },
 data_memory: {
 type: 'data_memory',
 deferred: true,
 clocked: true,
 paths: () => [['addr', 'rdata']],
 ports: (p) => [inp('addr', p.addrWidth), inp('wdata', p.width), inp('we', 1), ...(p.byteEnable ? [inp('be', p.width / 8)] : []), outp('rdata', p.width)],
 check: (p) => [...memCheck(p), ...(p.byteEnable && !(Number.isInteger(p.width) && p.width % 8 === 0) ? ['parameter width must be a multiple of 8 with a byte enable'] : [])],
 lower(ctx, { id, params: p, in: i, out: o }) {
 const ab = clog2(p.words);
 const idx = i.addr.slice(2, 2 + ab);
 const en = p.byteEnable ? i.be.flatMap((b) => rep(ctx.and1(i.we[0], b), 8)) : rep(i.we[0], p.width);
 ctx.memory({
 id, width: p.width, size: p.words, abits: ab, reads: [{ addr: idx, data: o.rdata }],
 writes: [{ addr: idx, data: i.wdata, en, clk: ctx.clk[0] }],
 });
 },
 emit(p) {
 if (p.words < 2) throw new Error(`the memory emitter needs at least 2 words (it is ${p.words})`);
 const lanes = p.byteEnable ? Array.from({ length: p.width / 8 }, (_, k) => `  if (we && be[${k}]) ram[index][${8 * k} +: 8] <= wdata[${8 * k} +: 8];`) : ['  if (we) ram[index] <= wdata;'];
 return {
 name: `mavilera_data_memory${p.byteEnable ? '_be' : ''}`,
 summary: `data memory: an array of WORDS words, read combinationally, written on the rising edge of clock when we is 1${p.byteEnable ? ', only in the bytes whose bit of be is 1' : ''}; the word is chosen by the address bits above bit 1 (the address wraps); every word starts at 0`,
 parameters: [eParam('WORDS', 256), eParam('WIDTH', 32), eParam('ADDR_WIDTH', 32)],
 params: { WORDS: String(p.words), WIDTH: String(p.width), ADDR_WIDTH: String(p.addrWidth) },
 ports: [ePort('clock', 'in', 1), ePort('addr', 'in', 'ADDR_WIDTH'), ePort('wdata', 'in', 'WIDTH'), ePort('we', 'in', 1), ...(p.byteEnable ? [ePort('be', 'in', p.width / 8)] : []), ePort('rdata', 'out', 'WIDTH')],
 body: [
 'localparam INDEX_BITS = $clog2(WORDS);',
 'logic [WIDTH-1:0] ram [0:WORDS-1];',
 'logic [INDEX_BITS-1:0] index;',
 '',
 '// memory initialisation: every word starts at 0',
 'initial begin',
 "  for (int i = 0; i < WORDS; i++) ram[i] = '0;",
 'end',
 '',
 'assign index = addr[2 +: INDEX_BITS]; // word address: the two byte-offset bits are dropped',
 'assign rdata = ram[index];',
 '',
 'always_ff @(posedge clock) begin',
 ...lanes,
 'end',
 ],
 };
 },
 },
 unified_memory: {
 type: 'unified_memory',
 deferred: true,
 clocked: true,
 paths: () => [['addr', 'rdata']],
 ports: (p) => [inp('addr', p.addrWidth), inp('wdata', p.width), inp('we', 1), ...(p.byteEnable ? [inp('be', p.width / 8)] : []), outp('rdata', p.width)],
 check: (p) => [...memCheck(p), ...(p.byteEnable && !(Number.isInteger(p.width) && p.width % 8 === 0) ? ['parameter width must be a multiple of 8 with a byte enable'] : [])],
 lower(ctx, { id, params: p, in: i, out: o }) {
 const ab = clog2(p.words);
 const idx = i.addr.slice(2, 2 + ab);
 const en = p.byteEnable ? i.be.flatMap((b) => rep(ctx.and1(i.we[0], b), 8)) : rep(i.we[0], p.width);
 ctx.memory({ id, width: p.width, size: p.words, abits: ab, reads: [{ addr: idx, data: o.rdata }], writes: [{ addr: idx, data: i.wdata, en, clk: ctx.clk[0] }] });
 },
 emit(p) {
 if (p.words < 2) throw new Error(`the memory emitter needs at least 2 words (it is ${p.words})`);
 const lanes = p.byteEnable ? Array.from({ length: p.width / 8 }, (_, k) => `  if (we && be[${k}]) ram[index][${8 * k} +: 8] <= wdata[${8 * k} +: 8];`) : ['  if (we) ram[index] <= wdata;'];
 return {
 name: `mavilera_unified_memory${p.byteEnable ? '_be' : ''}`,
 summary: `unified memory for code and data: an array of WORDS words, read combinationally, written on the rising edge of clock when we is 1${p.byteEnable ? ', only in the bytes whose bit of be is 1' : ''}; the word is chosen by the address bits above bit 1 (the address wraps); the contents come from the hexadecimal file INIT_FILE`,
 parameters: [eParam('WORDS', 256), eParam('WIDTH', 32), eParam('ADDR_WIDTH', 32), eParam('INIT_FILE', '"program.hex"', '')],
 params: { WORDS: String(p.words), WIDTH: String(p.width), ADDR_WIDTH: String(p.addrWidth), INIT_FILE: { top: 'INIT_FILE', default: '"program.hex"' } },
 ports: [ePort('clock', 'in', 1), ePort('addr', 'in', 'ADDR_WIDTH'), ePort('wdata', 'in', 'WIDTH'), ePort('we', 'in', 1), ...(p.byteEnable ? [ePort('be', 'in', p.width / 8)] : []), ePort('rdata', 'out', 'WIDTH')],
 body: [
 'localparam INDEX_BITS = $clog2(WORDS);',
 'logic [WIDTH-1:0] ram [0:WORDS-1];',
 'logic [INDEX_BITS-1:0] index;',
 '',
 '// memory initialisation: the program image, one hexadecimal word per line',
 'initial $readmemh(INIT_FILE, ram);',
 '',
 'assign index = addr[2 +: INDEX_BITS]; // word address: the two byte-offset bits are dropped',
 'assign rdata = ram[index];',
 '',
 'always_ff @(posedge clock) begin',
 ...lanes,
 'end',
 ],
 };
 },
 },
 store_align: {
 type: 'store_align',
 ports: () => [inp('data', 32), inp('offset', 2), inp('size', 2), inp('en', 1), outp('wdata', 32), outp('be', 4)],
 lower(ctx, { in: i }) {
 const [o0, o1] = i.offset; const [s0, s1] = i.size;
 const n0 = ctx.not1(o0); const n1 = ctx.not1(o1);
 const byteOp = ctx.and1(ctx.not1(s1), ctx.not1(s0)); const halfOp = ctx.and1(ctx.not1(s1), s0); const wordOp = s1;
 const half = [ctx.and1(halfOp, n1), ctx.and1(halfOp, o1)];
 const byteAt = (k) => ctx.and1(byteOp, ctx.and1(k & 2 ? o1 : n1, k & 1 ? o0 : n0));
 const sel = [0, 1, 2, 3].map((k) => ctx.or1(ctx.or1(wordOp, half[k >> 1]), byteAt(k)));
 const d = i.data;
 const gate = (bits, s) => ctx.bin('$and', bits, rep(s, 8), 8);
 const lane1 = ctx.mux(byteOp, d.slice(8, 16), d.slice(0, 8));
 const wdata = [
 ...gate(d.slice(0, 8), sel[0]),
 ...gate(lane1, sel[1]),
 ...gate(ctx.mux(wordOp, d.slice(0, 8), d.slice(16, 24)), sel[2]),
 ...gate(ctx.mux(wordOp, lane1, d.slice(24, 32)), sel[3]),
 ];
 return { wdata, be: sel.map((s) => ctx.and1(i.en[0], s)) };
 },
 emit: () => ({
 name: 'mavilera_store_align',
 summary: 'store alignment: wdata is the datum placed on the byte lanes of a byte (size 0), halfword (1) or word (2 or 3) store at the address offset, be the byte strobe of the lanes written (all 0 while en is 0); a lane that is not written is 0',
 parameters: [], params: {},
 ports: [ePort('data', 'in', 32), ePort('offset', 'in', 2), ePort('size', 'in', 2), ePort('en', 'in', 1), ePort('wdata', 'out', 32), ePort('be', 'out', 4)],
 body: [
 'logic byte_op, half_op, word_op;',
 'logic [3:0] sel;',
 '',
 'assign byte_op = ~size[1] & ~size[0];',
 'assign half_op = ~size[1] & size[0];',
 "assign word_op = size[1]; // size 2'b11 is treated as a word",
 '',
 '// the lanes the store writes: the whole word, the half that offset[1] picks, or the byte that offset picks',
 "assign sel = word_op ? 4'b1111",
 "           : half_op ? (offset[1] ? 4'b1100 : 4'b0011)",
 "           : offset[1] ? (offset[0] ? 4'b1000 : 4'b0100) : (offset[0] ? 4'b0010 : 4'b0001);",
 '',
 "assign be = en ? sel : 4'b0000;",
 '',
 '// the datum on its lanes; a lane that is not written is 0',
 "assign wdata[7:0] = sel[0] ? data[7:0] : 8'h00;",
 "assign wdata[15:8] = sel[1] ? (byte_op ? data[7:0] : data[15:8]) : 8'h00;",
 "assign wdata[23:16] = sel[2] ? (word_op ? data[23:16] : data[7:0]) : 8'h00;",
 "assign wdata[31:24] = sel[3] ? (word_op ? data[31:24] : byte_op ? data[7:0] : data[15:8]) : 8'h00;",
 ],
 }),
 },
 load_extend: {
 type: 'load_extend',
 ports: () => [inp('rdata', 32), inp('offset', 2), inp('funct3', 3), outp('y', 32)],
 lower(ctx, { in: i }) {
 const [o0, o1] = i.offset; const [f0, f1, f2] = i.funct3;
 const r = i.rdata;
 const byteValue = ctx.mux(o1, ctx.mux(o0, r.slice(0, 8), r.slice(8, 16)), ctx.mux(o0, r.slice(16, 24), r.slice(24, 32)));
 const halfValue = ctx.mux(o1, r.slice(0, 16), r.slice(16, 32));
 const signed = ctx.not1(f2);
 const byteSign = ctx.and1(signed, byteValue[7]); const halfSign = ctx.and1(signed, halfValue[15]);
 const yByte = [...byteValue, ...rep(byteSign, 24)];
 const yHalf = [...halfValue, ...rep(halfSign, 16)];
 return { y: ctx.mux(f1, ctx.mux(f0, yByte, yHalf), r) };
 },
 emit: () => ({
 name: 'mavilera_load_extend',
 summary: 'load extension: y is the byte or halfword of rdata that offset picks, sign-extended (funct3[2] = 0, lb and lh) or zero-extended (funct3[2] = 1, lbu and lhu), or the whole word (lw; funct3[1] = 1)',
 parameters: [], params: {},
 ports: [ePort('rdata', 'in', 32), ePort('offset', 'in', 2), ePort('funct3', 'in', 3), ePort('y', 'out', 32)],
 body: [
 'logic [7:0] byte_value;',
 'logic [15:0] half_value;',
 'logic byte_sign, half_sign;',
 '',
 'assign byte_value = offset[1] ? (offset[0] ? rdata[31:24] : rdata[23:16]) : (offset[0] ? rdata[15:8] : rdata[7:0]);',
 'assign half_value = offset[1] ? rdata[31:16] : rdata[15:0];',
 '',
 '// the sign bit extends the value unless funct3[2] asks for zeros',
 'assign byte_sign = ~funct3[2] & byte_value[7];',
 'assign half_sign = ~funct3[2] & half_value[15];',
 '',
 '// lw (and the codes that are no load), lh and lhu, lb and lbu',
 'assign y = funct3[1] ? rdata',
 '         : funct3[0] ? {{16{half_sign}}, half_value}',
 '         : {{24{byte_sign}}, byte_value};',
 ],
 }),
 },
 align_check: {
 type: 'align_check',
 ports: () => [inp('offset', 2), inp('size', 2), inp('en', 1), outp('misaligned', 1)],
 lower(ctx, { in: i }) {
 const [o0, o1] = i.offset; const [s0, s1] = i.size;
 const word = ctx.and1(s1, ctx.or1(o1, o0));
 const half = ctx.and1(ctx.and1(ctx.not1(s1), s0), o0);
 return { misaligned: [ctx.and1(i.en[0], ctx.or1(word, half))] };
 },
 emit: () => ({
 name: 'mavilera_align_check',
 summary: 'alignment check: misaligned is 1 when en is 1 and the address offset is not a multiple of the access size (size 0 byte: never, 1 halfword: offset[0] is 1, 2 or 3 word: offset is not 0)',
 parameters: [], params: {},
 ports: [ePort('offset', 'in', 2), ePort('size', 'in', 2), ePort('en', 'in', 1), ePort('misaligned', 'out', 1)],
 body: ['assign misaligned = en & (size[1] ? (offset[1] | offset[0]) : (size[0] & offset[0]));'],
 }),
 },
 muldiv: {
 type: 'muldiv',
 ports: (p) => [inp('a', p.width), inp('b', p.width), inp('op', 3), outp('y', p.width)],
 check: (p) => (Number.isInteger(p.width) && p.width >= 2 ? [] : ['parameter width must be an integer of at least 2']),
 lower(ctx, { params: p, in: i }) {
 const w = p.width; const { a, b, op } = i;
 const aSigned = ctx.bin('$xor', [op[1]], [op[0]], 1)[0];
 const bSigned = ctx.and1(ctx.not1(op[1]), op[0]);
 const ext = (x, s) => [...x, ...rep(ctx.and1(s, x[w - 1]), w)];
 const product = ctx.bin('$mul', ext(a, aSigned), ext(b, bSigned), 2 * w);
 const lo = product.slice(0, w); const hi = product.slice(w);
 const bz = ctx.un('$logic_not', b, 1)[0];
 const ovf = ctx.and1(ctx.equals(a, ctx.constant(-(2n ** BigInt(w - 1)), w)), ctx.equals(b, rep('1', w)));
 const quotS = ctx.bin('$div', a, b, w, { signed: true });
 const remS = ctx.bin('$mod', a, b, w, { signed: true });
 const quotU = ctx.bin('$div', a, b, w);
 const remU = ctx.bin('$mod', a, b, w);
 const zero = rep('0', w); const ones = rep('1', w);
 const div = ctx.mux(bz, ctx.mux(ovf, quotS, a), ones);
 const divu = ctx.mux(bz, quotU, ones);
 const rem = ctx.mux(bz, ctx.mux(ovf, remS, zero), a);
 const remu = ctx.mux(bz, remU, a);
 return { y: muxTree(ctx, [lo, hi, hi, hi, div, divu, rem, remu], op) };
 },
 emit: (p) => ({
 name: 'mavilera_muldiv',
 summary: 'RV32M multiply and divide unit: y is mul, mulh, mulhsu, mulhu, div, divu, rem or remu of a and b as op (the funct3 of the M instructions, 0 to 7) says; division by zero gives all ones (quotient) or a (remainder), -2^(WIDTH-1) / -1 gives -2^(WIDTH-1) and remainder 0',
 parameters: [eParam('WIDTH', 32)], params: { WIDTH: String(p.width) },
 ports: [ePort('a', 'in', 'WIDTH'), ePort('b', 'in', 'WIDTH'), ePort('op', 'in', 3), ePort('y', 'out', 'WIDTH')],
 body: [
 'localparam [WIDTH-1:0] MIN_VALUE = {1\'b1, {(WIDTH-1){1\'b0}}}; // -2^(WIDTH-1)',
 'logic a_signed, b_signed, div_zero, overflow;',
 'logic [2*WIDTH-1:0] a_ext, b_ext, product;',
 'logic [WIDTH-1:0] quot_s, quot_u, rem_s, rem_u, product_lo, product_hi;',
 '',
 '// one 2*WIDTH-bit multiplier; a is signed in mulh and mulhsu, b in mulh only (the extension bits are 0 otherwise)',
 'assign a_signed = op[1] ^ op[0];',
 'assign b_signed = ~op[1] & op[0];',
 'assign a_ext = {{WIDTH{a_signed & a[WIDTH-1]}}, a};',
 'assign b_ext = {{WIDTH{b_signed & b[WIDTH-1]}}, b};',
 'assign product = a_ext * b_ext;',
 'assign product_lo = product[WIDTH-1:0];',
 'assign product_hi = product[2*WIDTH-1:WIDTH];',
 '',
 '// division and remainder cells; their results are used only when b is not 0',
 'assign quot_s = $signed(a) / $signed(b);',
 'assign rem_s = $signed(a) % $signed(b);',
 'assign quot_u = a / b;',
 'assign rem_u = a % b;',
 "assign div_zero = (b == '0);",
 "assign overflow = (a == MIN_VALUE) & (b == '1);",
 '',
 'always_comb begin',
 '  case (op)',
 '    3\'d0: y = product_lo; // mul',
 '    3\'d1, 3\'d2, 3\'d3: y = product_hi; // mulh, mulhsu, mulhu',
 "    3'd4: y = div_zero ? '1 : overflow ? a : quot_s; // div",
 "    3'd5: y = div_zero ? '1 : quot_u; // divu",
 "    3'd6: y = div_zero ? a : overflow ? '0 : rem_s; // rem",
 "    default: y = div_zero ? a : rem_u; // remu",
 '  endcase',
 'end',
 ],
 }),
 },
 multiplier: {
 type: 'multiplier',
 ports: (p) => [inp('a', p.width), inp('b', p.width), inp('op', 2), outp('y', p.width)],
 check: (p) => (Number.isInteger(p.width) && p.width >= 2 ? [] : ['parameter width must be an integer of at least 2']),
 lower(ctx, { params: p, in: i }) {
 const w = p.width; const { a, b, op } = i;
 const aSigned = ctx.bin('$xor', [op[1]], [op[0]], 1)[0];
 const bSigned = ctx.and1(ctx.not1(op[1]), op[0]);
 const ext = (x, s) => [...x, ...rep(ctx.and1(s, x[w - 1]), w)];
 const product = ctx.bin('$mul', ext(a, aSigned), ext(b, bSigned), 2 * w);
 const lo = product.slice(0, w); const hi = product.slice(w);
 return { y: muxTree(ctx, [lo, hi, hi, hi], op) };
 },
 emit: (p) => ({
 name: 'mavilera_multiplier',
 summary: 'RV32M multiplier: y is mul, mulh, mulhsu or mulhu of a and b as op (the funct3[1:0] of the M instructions, 0 to 3) says',
 parameters: [eParam('WIDTH', 32)], params: { WIDTH: String(p.width) },
 ports: [ePort('a', 'in', 'WIDTH'), ePort('b', 'in', 'WIDTH'), ePort('op', 'in', 2), ePort('y', 'out', 'WIDTH')],
 body: [
 'logic a_signed, b_signed;',
 'logic [2*WIDTH-1:0] a_ext, b_ext, product;',
 '',
 '// one 2*WIDTH-bit multiplier; a is signed in mulh and mulhsu, b in mulh only (the extension bits are 0 otherwise)',
 'assign a_signed = op[1] ^ op[0];',
 'assign b_signed = ~op[1] & op[0];',
 'assign a_ext = {{WIDTH{a_signed & a[WIDTH-1]}}, a};',
 'assign b_ext = {{WIDTH{b_signed & b[WIDTH-1]}}, b};',
 'assign product = a_ext * b_ext;',
 'assign y = (op == 2\'d0) ? product[WIDTH-1:0] : product[2*WIDTH-1:WIDTH]; // mul: the low word; mulh, mulhsu, mulhu: the high word',
 ],
 }),
 },
 divider: {
 type: 'divider',
 deferred: true,
 clocked: true,
 paths: () => [],
 ports: (p) => [inp('start', 1), inp('op', 2), inp('a', p.width ?? 32), inp('b', p.width ?? 32), outp('busy', 1), outp('done', 1), outp('y', p.width ?? 32)],
 check: (p) => (p.width === undefined || (Number.isInteger(p.width) && p.width >= 2) ? [] : ['parameter width must be an integer of at least 2']),
 lower(ctx, { params: p, in: i, out: o }) {
 const w = p.width ?? 32; const cw = Math.max(1, clog2(w));
 const zeros = rep('0', w);
 const R = ctx.alloc(w); const Q = ctx.alloc(w); const B = ctx.alloc(w); const C = ctx.alloc(cw);
 const [SG] = ctx.alloc(1); const [RM] = ctx.alloc(1); const [NG] = ctx.alloc(1);
 const [busy] = o.busy; const [done] = o.done;
 const xor1 = (x, y) => ctx.bin('$xor', [x], [y], 1)[0];
 const [op0, op1] = i.op;
 const load = ctx.and1(i.start[0], ctx.and1(ctx.not1(busy), ctx.not1(done)));
 const last = ctx.equals(C, ctx.constant(w - 1, cw));
 const signedIn = ctx.not1(op0);
 const aNeg = ctx.and1(signedIn, i.a[w - 1]);
 const aMag = ctx.mux(aNeg, i.a, ctx.un('$neg', i.a, w));
 const bNonZero = ctx.not1(ctx.un('$logic_not', i.b, 1)[0]);
 const negQ = ctx.and1(signedIn, ctx.and1(xor1(i.a[w - 1], i.b[w - 1]), bNonZero));
 const negIn = ctx.mux(op1, [negQ], [aNeg])[0];
 const shifted = [Q[w - 1], ...R, '0'];
 const addDivisor = ctx.and1(SG, B[w - 1]);
 const subDivisor = ctx.not1(addDivisor);
 const operand = ctx.bin('$xor', [...B, addDivisor, addDivisor], rep(subDivisor, w + 2), w + 2);
 const sum = ctx.bin('$add', ['1', ...shifted], [subDivisor, ...operand], w + 3);
 const trial = sum.slice(1);
 const ge = ctx.not1(trial[w + 1]);
 const rIter = ctx.mux(ge, shifted.slice(0, w), trial.slice(0, w));
 const qIter = [ge, ...Q.slice(0, w - 1)];
 const next = (d, width) => (ctx.reset ? ctx.mux(ctx.reset[0], d, rep('0', width)) : d);
 const hold = (flag, held, taken) => ctx.mux(flag, held, taken);
 ctx.dff(ctx.clk[0], next(ctx.mux(busy, hold(load, R, zeros), rIter), w), R);
 ctx.dff(ctx.clk[0], next(ctx.mux(busy, hold(load, Q, aMag), qIter), w), Q);
 ctx.dff(ctx.clk[0], next(hold(load, B, i.b), w), B);
 ctx.dff(ctx.clk[0], next(ctx.mux(busy, hold(load, C, rep('0', cw)), ctx.bin('$add', C, ctx.constant(1, cw), cw)), cw), C);
 ctx.dff(ctx.clk[0], next(ctx.mux(busy, [load], [ctx.not1(last)]), 1), [busy]);
 ctx.dff(ctx.clk[0], next([ctx.and1(busy, last)], 1), [done]);
 ctx.dff(ctx.clk[0], next(hold(load, [SG], [signedIn]), 1), [SG]);
 ctx.dff(ctx.clk[0], next(hold(load, [RM], [op1]), 1), [RM]);
 ctx.dff(ctx.clk[0], next(hold(load, [NG], [negIn]), 1), [NG]);
 const result = ctx.mux(RM, Q, R);
 ctx.cell('$mux', { WIDTH: w }, { A: result, B: ctx.un('$neg', result, w), S: [NG], Y: o.y });
 },
 emit: (p) => ({
 name: 'mavilera_divider',
 summary: 'sequential divider for div, divu, rem and remu (op = funct3[1:0], 0 to 3): radix-2 restoring shift-subtract, one quotient bit per clock; start is accepted at the edge ending a cycle in which busy and done are 0 and ignored otherwise; busy is 1 in the WIDTH cycles after it, done is 1 in the next cycle, y is the result from then on until the next start (WIDTH + 1 cycles from the start cycle to the result); division by zero gives all ones (quotient) or a (remainder), -2^(WIDTH-1) / -1 gives -2^(WIDTH-1) and remainder 0; reset clears the unit',
 parameters: [eParam('WIDTH', 32)], params: { WIDTH: String(p.width ?? 32) },
 ports: [ePort('clock', 'in', 1), ePort('reset', 'in', 1), ePort('start', 'in', 1), ePort('op', 'in', 2), ePort('a', 'in', 'WIDTH'), ePort('b', 'in', 'WIDTH'), ePort('busy', 'out', 1), ePort('done', 'out', 1), ePort('y', 'out', 'WIDTH')],
 body: [
 'localparam COUNT_WIDTH = $clog2(WIDTH);',
 'localparam [COUNT_WIDTH-1:0] LAST = WIDTH - 1; // the count of the last iteration',
 '',
 'logic [WIDTH-1:0] rem_reg;  // R: the partial remainder',
 'logic [WIDTH-1:0] quo_reg;  // Q: the dividend, shifted out at the top while the quotient is shifted in at the bottom',
 'logic [WIDTH-1:0] div_reg;  // B: the divisor as given',
 'logic [COUNT_WIDTH-1:0] count;',
 'logic signed_op, rem_op, negate;',
 '',
 '// at the start edge: the magnitude of the dividend, and the sign the result gets (a signed operation only)',
 'logic a_negative, b_zero;',
 'logic [WIDTH-1:0] a_magnitude;',
 'assign a_negative = ~op[0] & a[WIDTH-1];',
 "assign b_zero = (b == '0);",
 'assign a_magnitude = a_negative ? -a : a;',
 '',
 '// one iteration: trial = {R, Q[top]} - |B|; a negative signed divisor is added (B holds its two\'s complement), every other one subtracted.',
 '// The adder is one bit wider at the low end, {R2, 1} + {operand, carry in}, so that it takes the carry in (1 for a subtraction); trial = sum[WIDTH+2:1].',
 'logic add_divisor, quotient_bit;',
 'logic [WIDTH+1:0] shifted, divisor_ext, operand;',
 'logic [WIDTH+2:0] sum;',
 'assign add_divisor = signed_op & div_reg[WIDTH-1];',
 'assign shifted = {1\'b0, rem_reg, quo_reg[WIDTH-1]};',
 'assign divisor_ext = {{2{add_divisor}}, div_reg};',
 'assign operand = divisor_ext ^ {(WIDTH+2){~add_divisor}};',
 'assign sum = {shifted, 1\'b1} + {operand, ~add_divisor};',
 'assign quotient_bit = ~sum[WIDTH+2]; // trial >= 0',
 '',
 'always_ff @(posedge clock) begin',
 "  done <= 1'b0;",
 '  if (reset) begin',
 "    busy <= 1'b0;",
 "    rem_reg <= '0;",
 "    quo_reg <= '0;",
 "    div_reg <= '0;",
 "    count <= '0;",
 "    signed_op <= 1'b0;",
 "    rem_op <= 1'b0;",
 "    negate <= 1'b0;",
 '  end else if (busy) begin',
 '    rem_reg <= quotient_bit ? sum[WIDTH:1] : shifted[WIDTH-1:0];',
 '    quo_reg <= {quo_reg[WIDTH-2:0], quotient_bit};',
 "    count <= count + 1'b1;",
 '    if (count == LAST) begin',
 "      busy <= 1'b0;",
 "      done <= 1'b1;",
 '    end',
 '  end else if (start && !done) begin // the start edge',
 "    busy <= 1'b1;",
 "    rem_reg <= '0;",
 '    quo_reg <= a_magnitude;',
 '    div_reg <= b;',
 "    count <= '0;",
 '    signed_op <= ~op[0];',
 '    rem_op <= op[1];',
 '    negate <= op[1] ? a_negative : (~op[0] & (a[WIDTH-1] ^ b[WIDTH-1]) & ~b_zero);',
 '  end',
 'end',
 '',
 '// the result: Q or R, negated when the sign says so; a function of the registers',
 'logic [WIDTH-1:0] result;',
 'assign result = rem_op ? rem_reg : quo_reg;',
 'assign y = negate ? -result : result;',
 ],
 }),
 },
});
export { bitsOf, clog2 };
