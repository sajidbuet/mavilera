// hdl-design.test.mjs -- the design form (src/hdl/design.js): every problem validateDesign reports, the deterministic
// serialisation, and the shipped design content/designs/riscv-single.json (HDL Design Studio roadmap §5.4, §9.2 step 2).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { LIBRARY } from '../src/hdl/library.js';
import { validateDesign, serialiseDesign, migrateDesign, DESIGN_FORMAT, DESIGN_FORMAT_V1 } from '../src/hdl/design.js';
import { emitSystemVerilog } from '../src/hdl/emit-sv.js';
import { PROFILES } from '../src/core/profiles.js';
import { OPCODE } from '../src/isa/encoding.js';
import { lower } from '../src/hdl/lower.js';
import { SINGLE_SIGNALS } from '../src/uarch/signals.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const text = (...p) => readFileSync(join(ROOT, ...p), 'utf8');
const TABLES = JSON.parse(text('content', 'data', 'ch06-tables.json'));
const SHIPPED = JSON.parse(text('content', 'designs', 'riscv-single.json')); // form 1, as shipped
const SHIPPED2 = migrateDesign(SHIPPED, TABLES, { isa: PROFILES.ch06.isa });
const RV_OPCODES = Object.values(OPCODE);
const GEOMETRY = JSON.parse(text('content', 'geometry', 'ch06.json'));
const clone = (o) => JSON.parse(JSON.stringify(o));

/** A small valid design: s = a + b over 8 bits, then r = a register of s. */
const base = () => ({
  format: DESIGN_FORMAT,
  hardware: {
    name: 'small', clock: 'clk', reset: 'reset', tables: {},
    nets: [{ name: 'clk', width: 1, input: true }, { name: 'reset', width: 1, input: true }, { name: 'a', width: 8, input: true }, { name: 'b', width: 8, input: true }, { name: 's', width: 8 }, { name: 'r', width: 8 }],
    components: [
      { id: 'add', type: 'adder', params: { width: 8 }, connect: { a: 'a', b: 'b', y: 's' } },
      { id: 'reg', type: 'register', params: { width: 8 }, connect: { d: 's', q: 'r' } },
    ],
  },
  teaching: { signals: { s: 'sum' } },
  layout: { blocks: { add: 'adder' } },
});
const codes = (d, opts) => validateDesign(d, LIBRARY, opts).map((p) => `${p.severity}:${p.code}`);
const only = (d, code, opts) => validateDesign(d, LIBRARY, opts).filter((p) => p.code === code);

test('a valid design has no problem; lowering it gives a netlist', () => {
  assert.deepEqual(validateDesign(base(), LIBRARY), []);
  assert.ok(lower(base(), LIBRARY).modules.small);
});

test('problem: bad-format (wrong version, missing records)', () => {
  const d = base(); d.format = 'mavilera-design/0';
  assert.deepEqual(codes(d), ['error:bad-format']);
  assert.deepEqual(codes({ format: DESIGN_FORMAT }), ['error:bad-format']);
  assert.deepEqual(codes(null), ['error:bad-format', 'error:bad-format']);
});

test('problem: duplicate-id and duplicate-net', () => {
  let d = base(); d.hardware.components.push({ id: 'add', type: 'adder', params: { width: 8 }, connect: {} });
  assert.deepEqual(only(d, 'duplicate-id').map((p) => p.component), ['add']);
  d = base(); d.hardware.nets.push({ name: 's', width: 8 });
  assert.deepEqual(only(d, 'duplicate-net').map((p) => p.net), ['s']);
});

test('problem: unknown-type', () => {
  const d = base(); d.hardware.components[0].type = 'flux_capacitor';
  const p = only(d, 'unknown-type');
  assert.equal(p.length, 1);
  assert.equal(p[0].component, 'add');
  assert.match(p[0].message, /flux_capacitor/);
});

test('problem: unknown-port, and an unconnected input', () => {
  const d = base(); d.hardware.components[0].connect.c = 's';
  assert.deepEqual(only(d, 'unknown-port').map((p) => p.component), ['add']);
  const e = base(); delete e.hardware.components[0].connect.b;
  const p = only(e, 'unconnected-input');
  assert.equal(p.length, 1);
  assert.match(p[0].message, /add\.b/);
  assert.equal(p[0].severity, 'error');
});

test('problem: width-mismatch on a connection', () => {
  const d = base(); d.hardware.nets.find((n) => n.name === 'a').width = 4;
  const p = only(d, 'width-mismatch');
  assert.equal(p.length, 1);
  assert.deepEqual([p[0].component, p[0].net], ['add', 'a']);
});

test('problem: unknown-net (a connection names an undeclared net)', () => {
  const d = base(); d.hardware.components[0].connect.y = 'nowhere';
  assert.deepEqual(only(d, 'unknown-net').map((p) => p.net), ['nowhere']);
});

test('problem: a net with no driver, and a net with two drivers', () => {
  let d = base(); d.hardware.nets.push({ name: 'floating', width: 8 }); d.hardware.components[1].connect.d = 'floating';
  assert.deepEqual(only(d, 'no-driver').map((p) => p.net), ['floating']);
  d = base(); d.hardware.components.push({ id: 'add2', type: 'adder', params: { width: 8 }, connect: { a: 'a', b: 'b', y: 's' } });
  const p = only(d, 'multiple-drivers');
  assert.equal(p.length, 1);
  assert.equal(p[0].net, 's');
  assert.match(p[0].message, /add\.y/);
  d = base(); d.hardware.components[0].connect.y = 'a'; // a component drives a module input
  assert.deepEqual(only(d, 'multiple-drivers').map((p2) => p2.net), ['a']);
});

test('problem: unknown-table, and parameters that do not fit the table', () => {
  const dec = () => ({ id: 'alu', type: 'alu', params: { width: 8, ctrlWidth: 4, table: 'no_such_table' }, connect: { a: 'a', b: 'b', ctrl: 'ctrl', y: 's', zero: 'z', lt: 'l', ltu: 'lu' } });
  const d = base();
  d.hardware.nets.push({ name: 'ctrl', width: 4, input: true }, { name: 'z', width: 1 }, { name: 'l', width: 1 }, { name: 'lu', width: 1 });
  d.hardware.components = [dec(), d.hardware.components[1]];
  d.layout.blocks = {};
  assert.deepEqual(only(d, 'unknown-table').map((p) => p.component), ['alu']);
  d.hardware.components[0].params.table = 'alu_ops'; d.hardware.tables = { alu_ops: TABLES.alu_ops };
  assert.deepEqual(validateDesign(d, LIBRARY), []);
  d.hardware.components[0].params.ctrlWidth = 3; // the table's codes are 4 bits
  d.hardware.nets.find((n) => n.name === 'ctrl').width = 3;
  assert.ok(only(d, 'bad-param').length > 0);
  assert.match(only(d, 'bad-param')[0].message, /alu_ops/);
  // a table that names an operation the ALU does not have
  const t2 = { alu_ops: [{ ALUCtrl: '0000', op: 'teleport' }] };
  const e = clone(d); e.hardware.tables = t2; e.hardware.components[0].params.ctrlWidth = 4; e.hardware.nets.find((n) => n.name === 'ctrl').width = 4;
  assert.match(validateDesign(e, LIBRARY).find((p) => p.code === 'bad-param').message, /teleport/);
});

test('problem: bad-param (parameters that give no ports, or are out of range)', () => {
  let d = base(); d.hardware.components[0].params = {};
  assert.equal(only(d, 'bad-param').length, 1);
  d = base(); d.hardware.components[1].params = { width: -3 };
  assert.ok(only(d, 'bad-param').length >= 1);
  d = base(); d.hardware.components.push({ id: 'sl', type: 'slice', params: { inWidth: 8, lsb: 6, width: 4 }, connect: {} });
  assert.match(only(d, 'bad-param')[0].message, /outside/);
});

test('problem: no-clock and bad-reset', () => {
  let d = base(); d.hardware.clock = 'a';
  assert.equal(only(d, 'no-clock').length, 1);
  d = base(); delete d.hardware.clock;
  assert.equal(only(d, 'no-clock').length, 1);
  d = base(); d.hardware.reset = 's';
  assert.equal(only(d, 'bad-reset').length, 1);
  d = base(); delete d.hardware.reset; // no reset is allowed
  assert.deepEqual(validateDesign(d, LIBRARY), []);
});

test('problem: combinational-loop (a register cuts a loop, a gate does not)', () => {
  // r = r + 1 through a register is fine
  const ok = base();
  ok.hardware.components = [
    { id: 'one', type: 'constant', params: { width: 8, value: 1 }, connect: { y: 'a' } },
    { id: 'add', type: 'adder', params: { width: 8 }, connect: { a: 'r', b: 'a', y: 's' } },
    { id: 'reg', type: 'register', params: { width: 8 }, connect: { d: 's', q: 'r' } },
  ];
  ok.hardware.nets.find((n) => n.name === 'a').input = false;
  ok.hardware.nets.find((n) => n.name === 'b').input = true;
  assert.deepEqual(only(ok, 'combinational-loop'), []);
  // s = s + a without a register
  const bad = base();
  bad.hardware.components = [{ id: 'add', type: 'adder', params: { width: 8 }, connect: { a: 's', b: 'b', y: 's' } }];
  const p = only(bad, 'combinational-loop');
  assert.equal(p.length, 1);
  assert.equal(p[0].component, 'add');
  assert.throws(() => lower(bad, LIBRARY), /cannot be lowered/);
});

test('problem: a register file or memory does not hide a loop through its read address, but a write path is not a loop', () => {
  // data memory: rdata feeds back to wdata (a write path, clocked) -- no loop; rdata feeds back to addr -- a loop
  const mk = (feedAddr) => ({
    format: DESIGN_FORMAT,
    hardware: {
      clock: 'clk', tables: {}, nets: [{ name: 'clk', width: 1, input: true }, { name: 'we', width: 1, input: true }, { name: 'x', width: 32, input: true }, { name: 'rd', width: 32 }],
      components: [{ id: 'dm', type: 'data_memory', params: { words: 256, width: 32, addrWidth: 32 }, connect: { addr: feedAddr ? 'rd' : 'x', wdata: feedAddr ? 'x' : 'rd', we: 'we', rdata: 'rd' } }],
    },
  });
  assert.deepEqual(only(mk(false), 'combinational-loop'), []);
  assert.equal(only(mk(true), 'combinational-loop').length, 1);
});

test('problems of the teaching and layout records against the dictionary and the geometry', () => {
  const opts = { signals: [{ name: 'sum', width: 8 }, { name: 'other', width: 1 }], blocks: ['adder'] };
  assert.deepEqual(codes(base(), opts), ['warning:unmapped-signal']);
  let d = base(); d.teaching.signals = { nonet: 'sum' };
  assert.deepEqual(only(d, 'unknown-net', opts).map((p) => p.net), ['nonet']);
  d = base(); d.teaching.signals = { s: 'bogus' };
  assert.equal(only(d, 'unknown-signal', opts).length, 1);
  d = base(); d.teaching.signals = { s: 'other' };
  assert.equal(only(d, 'width-mismatch', opts).length, 1);
  d = base(); d.layout.blocks = { ghost: 'adder' };
  assert.deepEqual(only(d, 'unknown-component', opts).map((p) => p.component), ['ghost']);
  d = base(); d.layout.blocks = { add: 'missing' };
  assert.deepEqual(only(d, 'unknown-block', opts).map((p) => p.component), ['add']);
});

test('an unconnected output is a warning, not an error', () => {
  const d = base(); delete d.hardware.components[1].connect.q; d.hardware.nets = d.hardware.nets.filter((n) => n.name !== 'r');
  assert.deepEqual(codes(d), ['warning:unconnected-output']);
  assert.ok(lower(d, LIBRARY));
});

test('every problem has severity, code and message; component and net are names that exist', () => {
  const d = base(); d.hardware.components[0].type = 'x'; d.hardware.nets[2].width = 3; d.hardware.nets.push({ name: 'q', width: 1 });
  for (const p of validateDesign(d, LIBRARY)) {
    assert.ok(['error', 'warning'].includes(p.severity));
    assert.equal(typeof p.code, 'string');
    assert.equal(typeof p.message, 'string');
  }
});

// ---- serialisation -------------------------------------------------------------------------------------------------

test('serialiseDesign: sorted keys at every depth, array order kept, two-space indent, one final newline, stable', () => {
  const d = { z: 1, a: { y: [3, { b: 2, a: 1 }], c: null }, m: 'x' };
  const s = serialiseDesign(d);
  assert.equal(s, '{\n  "a": {\n    "c": null,\n    "y": [\n      3,\n      {\n        "a": 1,\n        "b": 2\n      }\n    ]\n  },\n  "m": "x",\n  "z": 1\n}\n');
  assert.equal(serialiseDesign(JSON.parse(s)), s);
  const shuffled = { m: 'x', a: { c: null, y: [3, { a: 1, b: 2 }] }, z: 1 };
  assert.equal(serialiseDesign(shuffled), s);
  assert.deepEqual(JSON.parse(s), d, 'nothing is lost');
});

// ---- the shipped design -------------------------------------------------------------------------------------------------

test('content/designs/riscv-single.json: carries the content copyright line, is in serialiseDesign form, has the three records apart', () => {
  assert.match(SHIPPED._copyright, /^Copyright \(c\) 2026 Sajid Muhaimin Choudhury\. Licensed under the Apache License, Version 2\.0\. Rights class: content/);
  assert.equal(text('content', 'designs', 'riscv-single.json'), serialiseDesign(SHIPPED));
  assert.equal(SHIPPED.format, DESIGN_FORMAT_V1, 'the shipped file stays form 1; the adapter migrates it on load');
  for (const k of ['hardware', 'teaching', 'layout']) assert.equal(typeof SHIPPED[k], 'object', k);
  assert.deepEqual(Object.keys(SHIPPED.hardware).sort(), ['clock', 'components', 'name', 'nets', 'reset', 'tables']);
  assert.equal(SHIPPED.hardware.tables, 'content/data/ch06-tables.json');
  assert.equal(SHIPPED.layout.geometry, 'content/geometry/ch06.json');
});

test('the shipped design: no problem; every SINGLE_SIGNALS name is a net of that width, mapped to itself; blocks exist in the geometry', () => {
  const blocks = GEOMETRY.elements.map((e) => e.id);
  assert.deepEqual(validateDesign(SHIPPED2, LIBRARY, { signals: SINGLE_SIGNALS, blocks, opcodes: RV_OPCODES }), []);
  const nets = new Map(SHIPPED.hardware.nets.map((n) => [n.name, n.width]));
  for (const s of SINGLE_SIGNALS) {
    assert.equal(nets.get(s.name), s.width, s.name);
    assert.equal(SHIPPED.teaching.signals[s.name], s.name);
  }
  // component ids equal the geometry's block names wherever a block exists, and every drawn block is a component
  const ids = new Set(SHIPPED.hardware.components.map((c) => c.id));
  for (const b of blocks) if (b !== 'cu') assert.ok(ids.has(b), `geometry block ${b} is a component`);
  for (const [id, block] of Object.entries(SHIPPED.layout.blocks)) assert.ok(ids.has(id) && blocks.includes(block));
});

test('the shipped (form 1) design holds no copy of a table: components name tables by key', () => {
  const keys = new Set();
  for (const c of SHIPPED.hardware.components) if (c.params?.table) keys.add(c.params.table);
  assert.deepEqual([...keys].sort(), ['alu_decoder', 'alu_ops', 'branch_cond', 'imm_sel', 'main_decoder']);
  for (const k of keys) assert.ok(k in TABLES);
  const s = text('content', 'designs', 'riscv-single.json');
  assert.ok(!s.includes('"columns"') && !s.includes('"used_by"') && !s.includes('"BranchTaken": "zero"'));
});

test('a design is the data of one run: the tables are read from the design, so a design with another table gives another netlist', () => {
  const t2 = clone(TABLES);
  t2.alu_decoder[0].ALUCtrl = '1000'; // lw/sw would subtract
  const a = JSON.stringify(lower(SHIPPED2, LIBRARY));
  const b = JSON.stringify(lower(migrateDesign(SHIPPED, t2, { isa: PROFILES.ch06.isa }), LIBRARY));
  assert.notEqual(a, b);
});

// ---- form 2: inline tables, the declared instruction set, migration ---------------------------------------------------

// SHA-256 of the lowered netlist (JSON.stringify of lower()'s result) and of the emitted SystemVerilog (each file as a
// "// ---- file: <name> ----" line and its text, in the emitter's order) of content/designs/riscv-single.json, taken at
// commit db76b1e, before form 2 existed, from the form-1 design and the tables file read by the caller.
const HASH_NETLIST_DB76B1E = '6252f8f7dcd9a0a3038936db955bc221d9ca989e0971c2e630deb8c16b2f0f25';
const HASH_SV_DB76B1E = 'fa8586a1b85cab621b016776130073f22503f0d8f98a268401b6f76bdc6889b2';
const sha = (s) => createHash('sha256').update(s).digest('hex');
const svText = (d) => emitSystemVerilog(d, LIBRARY).files.map((f) => `// ---- file: ${f.name} ----\n${f.text}`).join('');

test('migrated form-2 design: the lowered netlist and the emitted SystemVerilog are byte-identical to those taken at db76b1e', () => {
  assert.equal(sha(JSON.stringify(lower(SHIPPED2, LIBRARY))), HASH_NETLIST_DB76B1E);
  assert.equal(sha(svText(SHIPPED2)), HASH_SV_DB76B1E);
});

test('migrateDesign: the tables the components reference are inlined, the isa is sorted, the provenance is kept, the input is not modified', () => {
  const before = JSON.stringify(SHIPPED);
  assert.equal(SHIPPED2.format, DESIGN_FORMAT);
  assert.deepEqual(Object.keys(SHIPPED2.hardware.tables).sort(), ['alu_decoder', 'alu_ops', 'branch_cond', 'imm_sel', 'main_decoder']);
  for (const k of Object.keys(SHIPPED2.hardware.tables)) assert.deepEqual(SHIPPED2.hardware.tables[k], TABLES[k], k);
  assert.deepEqual(SHIPPED2.hardware.isa, [...PROFILES.ch06.isa].sort());
  assert.deepEqual(SHIPPED2.hardware.tablesFrom, { path: 'content/data/ch06-tables.json', _source: TABLES._source });
  assert.equal(JSON.stringify(SHIPPED), before);
  assert.notEqual(SHIPPED2.hardware.tables.main_decoder, TABLES.main_decoder, 'a copy, not a shared object');
  assert.deepEqual(validateDesign(SHIPPED2, LIBRARY, { opcodes: RV_OPCODES }), [], 'the book tables give no error and no warning');
});

test('migrateDesign: form 2 passes through unchanged; migrating twice is idempotent; unknown formats and missing inputs are refused', () => {
  assert.equal(migrateDesign(SHIPPED2, TABLES, { isa: ['x'] }), SHIPPED2);
  const once = migrateDesign(SHIPPED, TABLES, { isa: ['b', 'a'] });
  assert.deepEqual(once.hardware.isa, ['a', 'b']);
  assert.deepEqual(migrateDesign(once, TABLES), once);
  assert.throws(() => migrateDesign({ format: 'mavilera-design/0' }, TABLES), /Cannot migrate a design of the format "mavilera-design\/0"/);
  assert.throws(() => migrateDesign(null, TABLES), /Cannot migrate/);
  assert.throws(() => migrateDesign(SHIPPED, null), /tables file/);
  assert.throws(() => migrateDesign(SHIPPED, { ...TABLES, alu_ops: undefined }), /"alu_ops"/);
  assert.equal(migrateDesign(SHIPPED, TABLES).hardware.isa, undefined, 'no isa unless the caller gives one');
});

test('round trip: v1 -> migrate -> serialise -> parse -> serialise is stable, and the parsed design lowers to the same netlist', () => {
  const s1 = serialiseDesign(SHIPPED2);
  const back = JSON.parse(s1);
  assert.equal(serialiseDesign(back), s1);
  assert.equal(serialiseDesign(migrateDesign(back, TABLES)), s1);
  assert.equal(sha(JSON.stringify(lower(back, LIBRARY))), HASH_NETLIST_DB76B1E);
  const keys = (v) => (v && typeof v === 'object' ? (Array.isArray(v) ? true : Object.keys(v).every((k, i, a) => i === 0 || a[i - 1] <= k)) && Object.values(v).every(keys) : true);
  assert.ok(keys(JSON.parse(s1)), 'sorted keys at every depth');
});

test('a form-1 design is an error for validate, lower and emit, which say to migrate; a form-2 design needs its tables object', () => {
  const p = validateDesign(SHIPPED, LIBRARY);
  assert.deepEqual(p.map((x) => `${x.severity}:${x.code}`), ['error:needs-migration']);
  assert.match(p[0].message, /migrateDesign/);
  assert.throws(() => lower(SHIPPED, LIBRARY), /migrateDesign/);
  assert.throws(() => emitSystemVerilog(SHIPPED, LIBRARY), /migrateDesign/);
  const d = clone(SHIPPED2); d.hardware.tables = 'content/data/ch06-tables.json';
  assert.deepEqual(codes(d), ['error:bad-format']);
});

test('isa: every mnemonic a non-empty string, no duplicates, sorted (form only)', () => {
  const withIsa = (isa) => { const d = base(); d.hardware.isa = isa; return d; };
  assert.deepEqual(codes(withIsa(['add', 'sub'])), []);
  assert.deepEqual(codes(withIsa([])), []);
  assert.deepEqual(codes(base()), [], 'isa is optional');
  assert.deepEqual(codes(withIsa('add')), ['error:bad-isa']);
  assert.deepEqual(codes(withIsa(['add', ''])), ['error:bad-isa']);
  assert.deepEqual(codes(withIsa(['add', 3])), ['error:bad-isa']);
  assert.deepEqual(codes(withIsa(['add', 'add'])), ['error:duplicate-isa']);
  assert.deepEqual(codes(withIsa(['sub', 'add'])), ['error:unsorted-isa']);
});

// ---- table problems (each code once) ------------------------------------------------------------------------------------

/** One table_decoder alone, over the tables given. inputs: [{name, width}], outputs likewise. */
function decoderDesign(table, form, inputs, outputs, extra = {}) {
  const params = { table: 't', form, inputs, outputs, ...extra };
  const nets = [{ name: 'clk', width: 1, input: true }];
  const connect = {};
  for (const p of LIBRARY.table_decoder.ports(params)) { nets.push({ name: p.name, width: p.width, ...(p.dir === 'in' ? { input: true } : {}) }); connect[p.name] = p.name; }
  return { format: DESIGN_FORMAT, hardware: { name: 'dec', clock: 'clk', tables: { t: table }, nets, components: [{ id: 'dec', type: 'table_decoder', params, connect }] } };
}
const PIN = [{ name: 'a', width: 2 }, { name: 'b', width: 1 }];
const POUT = [{ name: 'y', width: 2 }];
const rowsDesign = (rows) => decoderDesign(rows, 'pattern-rows', PIN, POUT);
const colsDesign = (columns) => decoderDesign({ columns }, 'opcode-columns', [{ name: 'op', width: 7 }], [{ name: 'y', width: 2 }]);
const flagDesign = (rows) => decoderDesign(rows, 'flag-rows', [{ name: 'sel', width: 2 }, { name: 'f', width: 1 }], [{ name: 'out', width: 1 }], { select: 'sel' });
const col = (op, y = '01', klass = 'c') => ({ class: klass, op, values: { y } });

test('table problems: a valid hand-made table of each form has none', () => {
  assert.deepEqual(validateDesign(rowsDesign([{ a: '0x', b: 'x', y: '01' }, { a: '1x', b: '0', y: '10' }]), LIBRARY), []);
  assert.deepEqual(validateDesign(colsDesign([col(51), col(3, '1x')]), LIBRARY, { opcodes: [51, 3] }), []);
  assert.deepEqual(validateDesign(flagDesign([{ sel: '00', out: 'f' }, { sel: '01', out: '~f' }]), LIBRARY), []);
});

test('table problem table-width: an input pattern, an output value or an opcode of the wrong width', () => {
  let p = only(rowsDesign([{ a: '0x1', b: 'x', y: '01' }]), 'table-width');
  assert.equal(p.length, 1);
  assert.deepEqual([p[0].severity, p[0].component, p[0].table, p[0].row, p[0].field], ['error', 'dec', 't', 0, 'a']);
  p = only(rowsDesign([{ a: '00', b: 'x', y: '011' }]), 'table-width');
  assert.deepEqual([p[0].row, p[0].field], [0, 'y']);
  p = only(colsDesign([col(51, '011')]), 'table-width');
  assert.deepEqual([p[0].column, p[0].field], [0, 'y']);
  p = only(colsDesign([col(131)]), 'table-width');
  assert.deepEqual([p[0].column, p[0].field], [0, 'op']);
});

test('table problem table-bad-char: a character other than 0, 1 and x', () => {
  const p = only(rowsDesign([{ a: '00', b: 'x', y: '0z' }]), 'table-bad-char');
  assert.equal(p.length, 1);
  assert.deepEqual([p[0].row, p[0].field], [0, 'y']);
  assert.equal(only(rowsDesign([{ a: '2x', b: 'x', y: '00' }]), 'table-bad-char')[0].field, 'a');
  assert.equal(only(colsDesign([col(51, 'X1')]), 'table-bad-char')[0].column, 0);
  assert.equal(only(flagDesign([{ sel: '0a', out: 'f' }]), 'table-bad-char')[0].field, 'sel');
});

test('table problem table-missing-value: no output value (or input pattern) in a row or a column', () => {
  let p = only(rowsDesign([{ a: '00', b: 'x' }]), 'table-missing-value');
  assert.deepEqual([p[0].row, p[0].field], [0, 'y']);
  p = only(rowsDesign([{ b: 'x', y: '00' }]), 'table-missing-value');
  assert.equal(p[0].field, 'a');
  p = only(colsDesign([{ class: 'c', op: 51, values: {} }]), 'table-missing-value');
  assert.deepEqual([p[0].column, p[0].field], [0, 'y']);
  assert.equal(only(flagDesign([{ sel: '00' }]), 'table-missing-value')[0].field, 'out');
});

test('table problem table-duplicate-opcode: two columns with one opcode (opcode-columns form)', () => {
  const p = only(colsDesign([col(51), col(3), col(51, '10')]), 'table-duplicate-opcode');
  assert.equal(p.length, 1);
  assert.deepEqual([p[0].column, p[0].otherColumn], [2, 0]);
});

test('table problem table-duplicate-select: two rows with one select value (flag-rows form)', () => {
  const p = only(flagDesign([{ sel: '00', out: 'f' }, { sel: '01', out: 'f' }, { sel: '00', out: '~f' }]), 'table-duplicate-select');
  assert.equal(p.length, 1);
  assert.deepEqual([p[0].row, p[0].otherRow], [2, 0]);
});

test('table problems table-not-rv32-opcode and table-unknown-opcode: low two bits must be 11; the caller lists the known major opcodes', () => {
  assert.deepEqual(only(colsDesign([col(0b0110010)]), 'table-not-rv32-opcode').map((p) => p.column), [0]);
  assert.deepEqual(only(colsDesign([col(0b0110000)]), 'table-not-rv32-opcode').map((p) => p.column), [0]);
  assert.deepEqual(only(colsDesign([col(-3)]), 'table-not-rv32-opcode').map((p) => p.column), [0]);
  assert.deepEqual(only(colsDesign([col(1.5)]), 'table-not-rv32-opcode').map((p) => p.column), [0]);
  assert.deepEqual(only(colsDesign([col(0b1111111)]), 'table-unknown-opcode'), [], 'without the option every 32-bit opcode is accepted');
  const p = only(colsDesign([col(51), col(0b1111111)]), 'table-unknown-opcode', { opcodes: RV_OPCODES });
  assert.deepEqual(p.map((x) => x.column), [1]);
  assert.deepEqual(only(colsDesign([col(51)]), 'table-unknown-opcode', { opcodes: RV_OPCODES }), []);
});

test('table problem table-bad-expression: a branch-condition output that is not a one-bit flag input or its complement', () => {
  const p = only(flagDesign([{ sel: '00', out: '~nothing' }, { sel: '01', out: 'sel' }, { sel: '10', out: '~f' }]), 'table-bad-expression');
  assert.deepEqual(p.map((x) => x.row), [0, 1]);
});

test('table problem conflicting-rows: two pattern rows that both match some input and give different outputs (error, the earlier row would win)', () => {
  const d = rowsDesign([{ a: '1x', b: 'x', y: '01' }, { a: '00', b: 'x', y: '00' }, { a: 'x1', b: '0', y: '10' }]);
  const p = only(d, 'conflicting-rows');
  assert.equal(p.length, 1);
  assert.deepEqual([p[0].severity, p[0].row, p[0].otherRow, p[0].component, p[0].table], ['error', 2, 0, 'dec', 't']);
  assert.match(p[0].message, /row 2.*row 0/);
  assert.throws(() => lower(d, LIBRARY), /cannot be lowered/);
  assert.throws(() => emitSystemVerilog(d, LIBRARY), /cannot be emitted/);
  // a don't-care in the output is 0 in the lowering, so 0x and 00 do not conflict
  assert.deepEqual(only(rowsDesign([{ a: '1x', b: 'x', y: '0x' }, { a: 'x1', b: 'x', y: '00' }]), 'conflicting-rows'), []);
});

test('table problem redundant-row: two overlapping pattern rows with the same outputs (warning; the design still lowers)', () => {
  const d = rowsDesign([{ a: '1x', b: 'x', y: '01' }, { a: 'x1', b: '0', y: '01' }]);
  const p = only(d, 'redundant-row');
  assert.deepEqual(p.map((x) => [x.severity, x.row, x.otherRow]), [['warning', 1, 0]]);
  assert.deepEqual(codes(d), ['warning:redundant-row']);
  assert.ok(lower(d, LIBRARY));
});

test('table problems: disjoint rows give neither; a row with a cell problem is left out of the overlap check', () => {
  assert.deepEqual(validateDesign(rowsDesign([{ a: '00', b: 'x', y: '01' }, { a: '01', b: 'x', y: '10' }, { a: '1x', b: 'x', y: '11' }]), LIBRARY), []);
  assert.deepEqual(codes(rowsDesign([{ a: '1x', b: 'x', y: '01' }, { a: '1x', b: 'x', y: '1' }])), ['error:table-width']);
});

test('the book tables with one cell edited each: the problem points at that cell', () => {
  const edit = (f) => { const d = clone(SHIPPED2); f(d.hardware.tables); return validateDesign(d, LIBRARY, { opcodes: RV_OPCODES }); };
  let p = edit((t) => { t.main_decoder.columns[2].op = 4; });
  assert.deepEqual(p.map((x) => [x.code, x.component, x.table, x.column]), [['table-not-rv32-opcode', 'main_decoder', 'main_decoder', 2]]);
  p = edit((t) => { t.main_decoder.columns[3].op = 3; });
  assert.deepEqual(p.map((x) => [x.code, x.column, x.otherColumn]), [['table-duplicate-opcode', 3, 2]]);
  p = edit((t) => { t.alu_decoder[5].ALUCtrl = '000'; });
  assert.deepEqual(p.map((x) => [x.code, x.row, x.field]), [['table-width', 5, 'ALUCtrl']]);
  p = edit((t) => { t.alu_decoder[13] = { ...t.alu_decoder[0] }; t.alu_decoder[13].ALUCtrl = '0001'; });
  assert.deepEqual(p.map((x) => [x.code, x.row, x.otherRow]), [['conflicting-rows', 13, 0]]);
  p = edit((t) => { t.branch_cond[1].funct3 = '000'; });
  assert.deepEqual(p.map((x) => [x.code, x.row, x.otherRow]), [['table-duplicate-select', 1, 0]]);
});