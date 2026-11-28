// design-fields.js -- which instruction bits each table column of a design reads (DS-3 step 4b; contract v16 DRAFT, DesignKit.fields): the
// layouts of the six formats from the encoding table (src/isa/encoding.js; the B and J immediates split into their pieces), and, for every
// input of every `table_decoder`, a trace back through the design's wiring: slices and concatenations of the instruction word, gates,
// comparators, multiplexers and pipeline registers, as far as a table, the ALU or another unit gives the signal (that is a derived signal,
// named, never drawn as bits). The instruction word is the net the immediate generator reads (the later one where a pipeline has two). A
// column whose source cannot be traced gets no mark. The shell draws the result generically and reads no design (src/ui/design-fields.js).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { FORMAT_FIELDS, INSTRUCTIONS } from '../../isa/encoding.js';
import { LIBRARY } from '../../hdl/library.js';
import { RISCV_STRINGS } from './strings.js';

const S = RISCV_STRINGS.design;
const FORMATS = Object.keys(FORMAT_FIELDS);

/** The fields of a format, the pieces of a split immediate (`imm[12|10:5]`) apart: [{name, hi, lo, role}]. */
function pieces([name, hi, lo]) {
  const m = /^imm\[(.+)\]$/.exec(name);
  const parts = m ? m[1].split('|') : [];
  if (parts.length < 2) return [{ name, hi, lo, role: m ? 'imm' : name }];
  const out = [];
  let top = hi;
  for (const p of parts) {
    const [a, b = a] = p.split(':').map(Number);
    out.push({ name: `imm[${p}]`, hi: top, lo: top - (a - b), role: 'imm' });
    top -= a - b + 1;
  }
  return top === lo - 1 ? out : [{ name, hi, lo, role: 'imm' }];
}

/** The format of an opcode, from the encoding table (null when two formats share it). */
const FORMAT_OF_OP = new Map();
for (const d of Object.values(INSTRUCTIONS)) FORMAT_OF_OP.set(d.op, FORMAT_OF_OP.has(d.op) && FORMAT_OF_OP.get(d.op) !== d.fmt ? null : d.fmt);

const R_FIELDS = FORMAT_FIELDS.R.map(([name, hi, lo]) => ({ name, hi, lo }));
const STAGES = S.fieldTags.stages;

const key = (a) => (a.t === 'b' ? `b${a.n}@${a.d}` : `s${a.c}.${a.p}@${a.d}`);
const union = (...ms) => new Map(ms.flatMap((m) => [...m]));
const bump = (arr) => arr.map((m) => new Map([...m.values()].map((a) => { const b = { ...a, d: a.d + 1 }; return [key(b), b]; })));

/** Trace the nets of a design: net -> one Map of atoms (instruction bits and derived signals) per bit. Null when no instruction word is found. */
function tracer(hw) {
  const drv = new Map();
  const width = new Map();
  const gens = [];
  for (const c of hw.components) {
    const ports = LIBRARY[c.type]?.ports(c.params ?? {}) ?? [];
    for (const p of ports) {
      const net = c.connect?.[p.name];
      if (net === undefined) continue;
      width.set(net, p.width);
      if (p.dir === 'out') drv.set(net, { c, port: p.name, ins: ports.filter((q) => q.dir === 'in').map((q) => c.connect[q.name]) });
    }
    if (c.type === 'immediate_generator' && c.connect?.instr !== undefined) gens.push(c.connect.instr);
  }
  const later = new Set(hw.components.filter((c) => c.type === 'register' && gens.includes(c.connect?.q)).map((c) => c.connect.d));
  const root = new Map([...gens.filter((n) => !later.has(n)).map((n) => [n, 0]), ...gens.filter((n) => later.has(n)).map((n) => [n, -1])]); // the net in the instruction register's stage: 0; before it: -1
  if (![...root.values()].includes(0)) return null;
  const memo = new Map();
  const busy = new Set();
  const trace = (net) => {
    const w = width.get(net) ?? 1;
    const empty = () => Array.from({ length: w }, () => new Map());
    if (net === undefined || busy.has(net)) return empty();
    if (memo.has(net)) return memo.get(net);
    let out;
    if (root.has(net)) out = Array.from({ length: w }, (_, n) => new Map([[`b${n}@${root.get(net)}`, { t: 'b', n, d: root.get(net) }]]));
    else {
      busy.add(net);
      const d = drv.get(net);
      const c = d?.c;
      const p = c?.params ?? {};
      const inp = (n) => trace(c.connect[n]);
      const ins = (n) => Array.from({ length: n }, (_, k) => inp(`in${k}`));
      const per = (arrs, n) => Array.from({ length: n }, (_, i) => union(...arrs.map((a) => a[i] ?? new Map())));
      if (!c) out = empty();
      else if (c.type === 'register') out = bump(inp('d'));
      else if (c.type === 'slice') out = inp('in').slice(p.lsb, p.lsb + p.width);
      else if (c.type === 'concat') out = p.widths.flatMap((_, k) => inp(`in${k}`));
      else if (c.type === 'extend') { const a = inp('in'); out = [...a, ...Array(Math.max(0, w - a.length)).fill(p.signed ? a[a.length - 1] : new Map())]; }
      else if (c.type === 'mux') { const sel = union(...inp('sel')); out = per(ins(p.inputs), w).map((m) => union(m, sel)); }
      else if (c.type === 'gate') { // a constant input that fixes the output (and/nand with 0, or/nor with 1) leaves nothing to depend on
        const fixed = { and: 0, nand: 0, or: 1, nor: 1 }[p.op];
        const k = (n) => { const x = drv.get(n)?.c; return x?.type === 'constant' ? x.params.value : null; };
        const nets = Array.from({ length: p.inputs ?? 2 }, (_, j) => c.connect[`in${j}`]);
        const arrs = ins(nets.length);
        out = Array.from({ length: w }, (_, i) => (nets.some((n) => k(n) !== null && ((k(n) >>> i) & 1) === fixed) ? new Map() : union(...arrs.map((a) => a[i] ?? new Map()))));
      }
      else if (c.type === 'comparator' || c.type === 'adder') { const u = union(...inp('a'), ...inp('b')); out = Array.from({ length: w }, () => u); }
      else if (c.type === 'constant') out = empty();
      else { // a derived signal, in the stage of the instruction its unit works on (the earliest of its inputs: a value forwarded from an older instruction is later)
        const ds = d.ins.flatMap((n) => trace(n).flatMap((m) => [...m.values()].map((a) => a.d)));
        const ud = ds.length ? Math.min(...ds) : 0;
        out = Array.from({ length: w }, () => new Map([[`s${c.id}.${d.port}@${ud}`, { t: 's', c: c.id, p: d.port, d: ud }]]));
      }
      busy.delete(net);
    }
    memo.set(net, out);
    return out;
  };
  return trace;
}

/** The mark of a set of atoms: {bits: [{hi, lo, name, role, stage?}], derived: [{names, unit, stage?}]} or null for none. */
function markOf(atoms, hw, pipe) {
  const list = [...atoms.values()];
  if (!list.length) return null;
  const depths = new Set(list.map((a) => a.d));
  const staged = pipe && (Math.max(...depths) > 0 || depths.size > 1);
  const stage = (d) => (staged ? STAGES[d + 1] : undefined);
  const bits = [];
  for (const d of [...depths].sort((a, b) => a - b)) {
    const set = new Set(list.filter((a) => a.t === 'b' && a.d === d).map((a) => a.n));
    for (const f of R_FIELDS) {
      for (let k = f.hi; k >= f.lo; k--) {
        if (!set.has(k)) continue;
        let lo = k;
        while (lo > f.lo && set.has(lo - 1)) lo--;
        const whole = k === f.hi && lo === f.lo;
        bits.push({ hi: k, lo, name: whole ? f.name : `${f.name}[${k - f.lo}${k === lo ? '' : `:${lo - f.lo}`}]`, role: f.name, ...(stage(d) ? { stage: stage(d) } : {}) });
        k = lo;
      }
    }
  }
  const derived = [];
  for (const a of list.filter((x) => x.t === 's')) {
    const c = hw.components.find((x) => x.id === a.c);
    const unit = c?.type === 'table_decoder' ? (S.tables[c.params.table]?.title ?? c.params.table) : (S.fieldTags.units[c?.type] ?? a.c);
    const e = derived.find((x) => x.unit === unit && x.stage === stage(a.d));
    if (e) { if (!e.names.includes(a.p)) e.names.push(a.p); } else derived.push({ names: [a.p], unit, ...(stage(a.d) ? { stage: stage(a.d) } : {}) });
  }
  return { bits, derived };
}

/**
 * The instruction fields of a design (DesignKit.fields): {width, base, formats: [{id, fields: [{name, hi, lo, role}]}],
 * columns: {tableId: {fieldKey: mark}}, row(tableId, item) -> {format, bits: {bit: '0' | '1' | 'x'}} | null}, or null where the design has no
 * instruction word to trace. `tables` is DesignKit.tables(design) (the table ids, fields and cells the editor shows).
 */
export function designFields(design, tables) {
  const hw = design?.hardware;
  if (!hw || !Array.isArray(hw.components)) return null;
  const trace = tracer(hw);
  if (!trace) return null;
  const pipe = design.profile === 'ch08';
  const acc = new Map(); // `table\0field` -> {atoms, wire}
  const add = (table, field, net, w = trace(net)) => {
    const k = `${table}\0${field}`;
    const e = acc.get(k) ?? { atoms: new Map(), wires: [] };
    acc.set(k, e);
    for (const m of w) for (const [x, a] of m) e.atoms.set(x, a);
    // a net that is plain wiring of instruction bits (one bit each, none derived): the bit of the word of each net bit, to put a row's pattern there
    e.wires.push(w.every((m) => m.size === 1 && [...m.values()][0].t === 'b' && [...m.values()][0].d === 0) ? w.map((m) => [...m.values()][0].n) : null);
  };
  for (const c of hw.components) {
    const p = c.params;
    if (c.type !== 'table_decoder' || !Array.isArray(p?.inputs)) continue;
    const net = (i) => c.connect[i.name];
    if (p.form === 'opcode-columns') add(p.table, 'op', net(p.inputs[0]));
    else if (p.form === 'pattern-rows') for (const i of p.inputs) add(p.table, i.name, net(i));
    else if (p.form === 'flag-rows') {
      for (const i of p.inputs) add(p.table, i.name === p.select ? i.name : p.outputs[0].name, net(i));
    } else if (p.form === 'state-columns') add(p.table, 'code', net(p.inputs[0]));
    else if (p.form === 'next-state' && p.inputs.length === 2) {
      add(p.table, 'from', net(p.inputs[0]));
      add(p.table, 'on', net(p.inputs[1]));
      add(`${p.table}.classes`, 'op', net(p.inputs[1]));
    }
  }
  const columns = {};
  const wires = new Map();
  for (const [k, e] of acc) {
    const [t, f] = k.split('\0');
    const m = markOf(e.atoms, hw, pipe);
    if (m) (columns[t] ??= {})[f] = m;
    if (e.wires.length === 1 && e.wires[0]) wires.set(k, e.wires[0]);
  }
  const classOp = (t, name) => Number(tables.find((x) => x.id === `${t}.classes`)?.items.find((r) => r.cells.class === name)?.cells.op);
  return {
    width: 32,
    base: 'R',
    formats: FORMATS.map((id) => ({ id, fields: FORMAT_FIELDS[id].flatMap(pieces) })),
    columns,
    row(tableId, item) {
      const t = tables.find((x) => x.id === tableId);
      const cells = t?.items[item]?.cells;
      if (!cells) return null;
      const bits = {};
      for (const f of t.fields) {
        const w = wires.get(`${tableId}\0${f.key}`);
        let v = cells[f.key];
        if (w && f.kind === 'number' && /^\d+$/.test(v)) v = Number(v).toString(2).padStart(w.length, '0');
        if (w && /^[01x]+$/.test(v) && v.length === w.length) [...v].forEach((ch, j) => { bits[w[w.length - 1 - j]] = ch; });
      }
      let ops = [];
      if (cells.op !== undefined) ops = [Number(cells.op)];
      else if (cells.on !== undefined && cells.from !== undefined) ops = cells.on.split(',').map((n) => classOp(tableId, n.trim()));
      const fmts = new Set(ops.map((o) => FORMAT_OF_OP.get(o) ?? null));
      let format = fmts.size === 1 ? [...fmts][0] : null;
      if (cells.instr !== undefined && INSTRUCTIONS[cells.instr.trim()]) format = INSTRUCTIONS[cells.instr.trim()].fmt;
      return { format, bits };
    },
  };
}
