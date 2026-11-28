// hdl-graph-edit.test.mjs -- the datapath edit operations (src/hdl/graph-edit.js; HDL Design Studio roadmap §9.6 step 1, spec
// WS-F-156 tier 2, draft): every operation, every refusal, the input never modified, and the jalr path of the single-cycle design
// taken out and built again by operations alone (the edited design equals the shipped one, and lowers).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { LIBRARY } from '../src/hdl/library.js';
import { validateDesign, serialiseDesign, migrateDesign, DESIGN_FORMAT } from '../src/hdl/design.js';
import { applyGraphEdit, GraphEditError, GRAPH_OPS, isGraphOp } from '../src/hdl/graph-edit.js';
import { lower } from '../src/hdl/lower.js';
import { emitSystemVerilog } from '../src/hdl/emit-sv.js';
import { PROFILES } from '../src/core/profiles.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const text = (...p) => readFileSync(join(ROOT, ...p), 'utf8');
const TABLES = JSON.parse(text('content', 'data', 'ch06-tables.json'));
const SINGLE = migrateDesign(JSON.parse(text('content', 'designs', 'riscv-single.json')), TABLES, { isa: PROFILES.ch06.isa });
const clone = (o) => JSON.parse(JSON.stringify(o));
const errors = (d) => validateDesign(d, LIBRARY).filter((p) => p.severity === 'error');
const codes = (d) => [...new Set(validateDesign(d, LIBRARY).map((p) => p.code))].sort();

/** Apply operations in order. */
const run = (d, ...ops) => ops.reduce((x, op) => applyGraphEdit(x, op), d);

/** Refused with this code, and the design passed in unchanged. */
function refused(d, op, code) {
  const before = serialiseDesign(d);
  assert.throws(() => applyGraphEdit(d, op), (e) => e instanceof GraphEditError && e.code === code, `${JSON.stringify(op)} should be refused with ${code}`);
  assert.equal(serialiseDesign(d), before);
}

/** A small design: s = a + b (8 bits), r = register(s), a pattern-rows decoder over r[0] (one output). */
function tiny() {
  return {
    format: DESIGN_FORMAT,
    hardware: {
      clock: 'clk', reset: 'rst',
      nets: [{ name: 'clk', width: 1, input: true }, { name: 'rst', width: 1, input: true }, { name: 'a', width: 8, input: true },
        { name: 'b', width: 8, input: true }, { name: 's', width: 8 }, { name: 'r', width: 8 }, { name: 'r0', width: 1 }, { name: 'go', width: 1 }],
      components: [
        { id: 'add', type: 'adder', params: { width: 8 }, connect: { a: 'a', b: 'b', y: 's' } },
        { id: 'reg', type: 'register', params: { width: 8 }, connect: { d: 's', q: 'r' } },
        { id: 'bit', type: 'slice', params: { inWidth: 8, width: 1, lsb: 0 }, connect: { in: 'r', out: 'r0' } },
        { id: 'dec', type: 'table_decoder', params: { form: 'pattern-rows', table: 'ctl', inputs: [{ name: 'x', width: 1 }], outputs: [{ name: 'go', width: 1 }] }, connect: { x: 'r0', go: 'go' } },
      ],
      tables: { ctl: [{ x: '0', go: '0', used_by: 'idle' }, { x: '1', go: '1', used_by: 'run' }] },
    },
    teaching: { signals: { s: 'sum' } },
    layout: { blocks: { add: 'adder', reg: 'register' } },
  };
}

test('the tiny design is valid, and every operation name is routed', () => {
  const d = tiny();
  assert.deepEqual(errors(d), []);
  for (const t of GRAPH_OPS) assert.ok(isGraphOp({ type: t }));
  assert.equal(isGraphOp({ type: 'set', table: 'x' }), false);
  refused(d, { type: 'nope' }, 'unknown-op');
  refused({ ...d, format: 'mavilera-design/1' }, { type: 'add-net', name: 'q', width: 1 }, 'bad-format');
});

test('add-component, rename-component and remove-component', () => {
  const d = tiny();
  const e = applyGraphEdit(d, { type: 'add-component', id: 'm', componentType: 'mux', params: { width: 8, inputs: 2 } });
  assert.equal(serialiseDesign(d), serialiseDesign(tiny()), 'input not modified');
  assert.deepEqual(e.hardware.components.at(-1), { id: 'm', type: 'mux', params: { width: 8, inputs: 2 }, connect: {} });
  assert.ok(codes(e).includes('unconnected-input'));
  refused(d, { type: 'add-component', id: 'add', componentType: 'adder', params: { width: 8 } }, 'duplicate-id');
  refused(d, { type: 'add-component', id: '9x', componentType: 'adder', params: { width: 8 } }, 'bad-name');
  refused(d, { type: 'add-component', id: 'u_add', componentType: 'adder', params: { width: 8 } }, 'bad-name');
  refused(d, { type: 'add-component', id: 'z', componentType: 'flux', params: {} }, 'unknown-type');
  refused(d, { type: 'add-component', id: 'z', componentType: 'mux', params: [] }, 'bad-param');
  refused(d, { type: 'add-component', id: 'z', componentType: 'table_decoder', params: { form: 'pattern-rows', table: 'ctl', inputs: [], outputs: [] }, tables: { other: [] } }, 'bad-table');
  refused(d, { type: 'add-component', id: 'z', componentType: 'table_decoder', params: { form: 'pattern-rows', table: 'ctl', inputs: [], outputs: [] }, tables: { ctl: [] } }, 'duplicate-table');
  const withTable = applyGraphEdit(d, { type: 'add-component', id: 'z', componentType: 'table_decoder', params: { form: 'pattern-rows', table: 'ctl2', inputs: [{ name: 'x', width: 1 }], outputs: [{ name: 'y', width: 1 }] }, tables: { ctl2: [{ x: '1', y: '1' }] } });
  assert.deepEqual(withTable.hardware.tables.ctl2, [{ x: '1', y: '1' }]);

  const r = applyGraphEdit(d, { type: 'rename-component', id: 'add', to: 'sum' });
  assert.equal(r.hardware.components[0].id, 'sum');
  assert.deepEqual(r.layout.blocks, { sum: 'adder', reg: 'register' });
  refused(d, { type: 'rename-component', id: 'add', to: 'reg' }, 'duplicate-id');
  refused(d, { type: 'rename-component', id: 'nobody', to: 'x' }, 'unknown-component');
  assert.equal(serialiseDesign(applyGraphEdit(d, { type: 'rename-component', id: 'add', to: 'add' })), serialiseDesign(d));

  // removing the decoder takes its table and the net only it touched (go); r0 still has the slice as its driver
  const x = applyGraphEdit(d, { type: 'remove-component', id: 'dec' });
  assert.equal(x.hardware.tables.ctl, undefined);
  assert.deepEqual(x.hardware.nets.map((n) => n.name), ['clk', 'rst', 'a', 'b', 's', 'r', 'r0']);
  // removing the adder keeps s (the register reads it: no driver now) and its layout entry goes
  const y = applyGraphEdit(d, { type: 'remove-component', id: 'add' });
  assert.ok(y.hardware.nets.some((n) => n.name === 's'));
  assert.equal(y.layout.blocks.add, undefined);
  assert.ok(codes(y).includes('no-driver'));
  // removing the adder and then the register drops s with its teaching entry; module inputs a and b stay
  const z = run(d, { type: 'remove-component', id: 'add' }, { type: 'remove-component', id: 'reg' });
  assert.equal(z.hardware.nets.some((n) => n.name === 's'), false);
  assert.deepEqual(z.teaching.signals, {});
  assert.ok(z.hardware.nets.some((n) => n.name === 'a'));
});

test('set-param: a multiplexer widened and narrowed keeps the inputs it still has', () => {
  const d = run(tiny(),
    { type: 'add-net', name: 'm', width: 8 }, { type: 'add-net', name: 'sel', width: 1, input: true },
    { type: 'add-component', id: 'mx', componentType: 'mux', params: { width: 8, inputs: 2 } },
    { type: 'connect', id: 'mx', port: 'in0', net: 's' }, { type: 'connect', id: 'mx', port: 'in1', net: 'r' },
    { type: 'connect', id: 'mx', port: 'sel', net: 'sel' }, { type: 'connect', id: 'mx', port: 'y', net: 'm' });
  const wide = applyGraphEdit(d, { type: 'set-param', id: 'mx', param: 'inputs', value: 3 });
  const mx = (x) => x.hardware.components.find((c) => c.id === 'mx');
  assert.deepEqual(mx(wide).connect, { in0: 's', in1: 'r', sel: 'sel', y: 'm' });
  // sel is now 2 bits on a 1-bit net, in2 is open: the validation says so
  const c = codes(wide);
  assert.ok(c.includes('width-mismatch') && c.includes('unconnected-input'), c.join());
  const fixed = run(wide, { type: 'set-net-width', name: 'sel', width: 2 }, { type: 'connect', id: 'mx', port: 'in2', net: 'a' });
  assert.ok(!codes(fixed).includes('width-mismatch'));
  const narrow = applyGraphEdit(fixed, { type: 'set-param', id: 'mx', param: 'inputs', value: 2 });
  assert.deepEqual(Object.keys(mx(narrow).connect).sort(), ['in0', 'in1', 'sel', 'y']);
  const unset = applyGraphEdit(d, { type: 'set-param', id: 'mx', param: 'note', value: 'x' });
  assert.equal(mx(applyGraphEdit(unset, { type: 'set-param', id: 'mx', param: 'note' })).params.note, undefined);
  refused(d, { type: 'set-param', id: 'mx', param: 'inputs', value: 'many' }, 'bad-param');
  refused(d, { type: 'set-param', id: 'mx', param: '', value: 1 }, 'bad-param');
  refused(d, { type: 'set-param', id: 'nobody', param: 'width', value: 1 }, 'unknown-component');
});

test('nets: add, rename, resize, remove', () => {
  const d = tiny();
  refused(d, { type: 'add-net', name: 's', width: 8 }, 'duplicate-net');
  refused(d, { type: 'add-net', name: 'q', width: 0 }, 'bad-width');
  refused(d, { type: 'add-net', name: 'q', width: 2.5 }, 'bad-width');
  refused(d, { type: 'add-net', name: 'u_q', width: 1 }, 'bad-name');
  assert.deepEqual(applyGraphEdit(d, { type: 'add-net', name: 'q', width: 3, input: true }).hardware.nets.at(-1), { name: 'q', width: 3, input: true });

  const r = applyGraphEdit(d, { type: 'rename-net', name: 's', to: 'sum' });
  assert.equal(r.hardware.components[0].connect.y, 'sum');
  assert.equal(r.hardware.components[1].connect.d, 'sum');
  assert.deepEqual(r.teaching.signals, { sum: 'sum' });
  const rc = applyGraphEdit(d, { type: 'rename-net', name: 'clk', to: 'clock' });
  assert.equal(rc.hardware.clock, 'clock');
  assert.deepEqual(errors(rc), []);
  refused(d, { type: 'rename-net', name: 's', to: 'r' }, 'duplicate-net');
  refused(d, { type: 'rename-net', name: 'nothing', to: 'q' }, 'unknown-net');

  assert.ok(codes(applyGraphEdit(d, { type: 'set-net-width', name: 's', width: 9 })).includes('width-mismatch'));
  refused(d, { type: 'set-net-width', name: 'clk', width: 2 }, 'clock-or-reset');

  refused(d, { type: 'remove-net', name: 's' }, 'net-in-use');
  refused(d, { type: 'remove-net', name: 'rst', force: true }, 'clock-or-reset');
  const f = applyGraphEdit(d, { type: 'remove-net', name: 's', force: true });
  assert.equal(f.hardware.components[0].connect.y, undefined);
  assert.equal(f.hardware.components[1].connect.d, undefined);
  assert.deepEqual(f.teaching.signals, {});
});

test('connect and disconnect', () => {
  const d = tiny();
  refused(d, { type: 'connect', id: 'add', port: 'a', net: 'r0' }, 'width-mismatch');
  refused(d, { type: 'connect', id: 'add', port: 'q', net: 's' }, 'unknown-port');
  refused(d, { type: 'connect', id: 'add', port: 'a', net: 'nothing' }, 'unknown-net');
  refused(d, { type: 'connect', id: 'reg', port: 'q', net: 's' }, 'already-driven'); // the adder drives s
  refused(d, { type: 'connect', id: 'add', port: 'y', net: 'a' }, 'already-driven'); // a module input
  // reconnecting the output that already drives the net is allowed (the same driver)
  assert.equal(serialiseDesign(applyGraphEdit(d, { type: 'connect', id: 'add', port: 'y', net: 's' })), serialiseDesign(d));
  // an input moves from one net to another; create adds the net with the port's width
  const m = applyGraphEdit(d, { type: 'connect', id: 'add', port: 'b', net: 'r' });
  assert.equal(m.hardware.components[0].connect.b, 'r');
  const c = applyGraphEdit(d, { type: 'connect', id: 'add', port: 'y', net: 'fresh', create: true });
  assert.deepEqual(c.hardware.nets.at(-1), { name: 'fresh', width: 8 });
  assert.ok(codes(c).includes('no-driver')); // s lost its driver

  const x = applyGraphEdit(d, { type: 'disconnect', id: 'add', port: 'a' });
  assert.equal(x.hardware.components[0].connect.a, undefined);
  assert.ok(codes(x).includes('unconnected-input'));
  refused(x, { type: 'disconnect', id: 'add', port: 'a' }, 'not-connected');
  // a loop made by connections is the validation's: s = r + b, r = s through the register is not a loop; s = s + b is
  const loop = applyGraphEdit(d, { type: 'connect', id: 'add', port: 'a', net: 's' });
  assert.ok(codes(loop).includes('combinational-loop'));
});

test('control signals: add, resize and remove a column of a decoder', () => {
  const d = tiny();
  const e = applyGraphEdit(d, { type: 'add-control', id: 'dec', name: 'sel', width: 2, net: 'sel' });
  assert.deepEqual(e.hardware.tables.ctl, [{ x: '0', go: '0', sel: '00', used_by: 'idle' }, { x: '1', go: '1', sel: '00', used_by: 'run' }]);
  assert.deepEqual(e.hardware.components[3].params.outputs.at(-1), { name: 'sel', width: 2 });
  assert.equal(e.hardware.components[3].connect.sel, 'sel');
  assert.deepEqual(e.hardware.nets.at(-1), { name: 'sel', width: 2 });
  assert.deepEqual(errors(e), []);
  assert.deepEqual(applyGraphEdit(d, { type: 'add-control', id: 'dec', name: 'k', width: 1, value: 'x' }).hardware.tables.ctl.map((r) => r.k), ['x', 'x']);
  refused(d, { type: 'add-control', id: 'dec', name: 'go', width: 1 }, 'duplicate-control');
  refused(d, { type: 'add-control', id: 'dec', name: 'x', width: 1 }, 'duplicate-control');
  refused(d, { type: 'add-control', id: 'dec', name: 'used_by', width: 1 }, 'bad-name');
  refused(d, { type: 'add-control', id: 'dec', name: 'k', width: 2, value: '1' }, 'bad-value');
  refused(d, { type: 'add-control', id: 'dec', name: 'k', width: 1, value: '2' }, 'bad-value');
  refused(d, { type: 'add-control', id: 'add', name: 'k', width: 1 }, 'not-a-decoder');
  refused(d, { type: 'add-control', id: 'dec', name: 'k', width: 1, net: 's' }, 'width-mismatch');
  const flag = clone(d);
  flag.hardware.components[3].params.form = 'flag-rows';
  refused(flag, { type: 'add-control', id: 'dec', name: 'k', width: 1 }, 'fixed-outputs');

  const w = run(e, { type: 'set-control-width', id: 'dec', name: 'sel', width: 3 });
  assert.deepEqual(w.hardware.tables.ctl.map((r) => r.sel), ['000', '000']);
  assert.ok(codes(w).includes('width-mismatch')); // the net is still 2 bits
  const one = run(e, { type: 'remove-control', id: 'dec', name: 'sel' }, { type: 'add-control', id: 'dec', name: 'k', width: 2, value: '1x' });
  refused(one, { type: 'set-control-width', id: 'dec', name: 'k', width: 1 }, 'would-lose-bits');
  const xs = run(d, { type: 'add-control', id: 'dec', name: 'k', width: 2, value: 'x1' }, { type: 'set-control-width', id: 'dec', name: 'k', width: 1 });
  assert.deepEqual(xs.hardware.tables.ctl.map((r) => r.k), ['1', '1']);

  const r = applyGraphEdit(e, { type: 'remove-control', id: 'dec', name: 'sel' });
  assert.equal(r.hardware.tables.ctl[0].sel, undefined);
  assert.equal(r.hardware.components[3].connect.sel, undefined);
  refused(d, { type: 'remove-control', id: 'dec', name: 'go' }, 'last-control');
  refused(d, { type: 'remove-control', id: 'dec', name: 'nope' }, 'unknown-control');
});

test('opcode-columns: the jalr path of the single-cycle design, taken out and built again by operations alone', () => {
  assert.deepEqual(errors(SINGLE), []);
  const tm = SINGLE.hardware.components.find((c) => c.id === 'tm');
  const target = SINGLE.hardware.tables.main_decoder.columns.map((c) => c.values.TargetSrc);
  // the exercise's starting design: no mux tm, no TargetSrc column (the net target_base keeps its reader, the target adder)
  const start = run(SINGLE, { type: 'remove-component', id: 'tm' }, { type: 'remove-control', id: 'main_decoder', name: 'TargetSrc' }, { type: 'remove-net', name: 'TargetSrc' });
  assert.ok(codes(start).includes('no-driver'));
  assert.equal(start.hardware.tables.main_decoder.columns.some((c) => 'TargetSrc' in c.values), false);
  // the student's work: the multiplexer, its connections, the column and its values
  let built = run(start,
    { type: 'add-component', id: 'tm', componentType: 'mux', params: { width: 32, inputs: 2 } },
    { type: 'connect', id: 'tm', port: 'in0', net: 'pc' },
    { type: 'connect', id: 'tm', port: 'in1', net: 'rs1_val' },
    { type: 'connect', id: 'tm', port: 'y', net: 'target_base' },
    { type: 'add-control', id: 'main_decoder', name: 'TargetSrc', width: 1, value: 'x', net: 'TargetSrc' },
    { type: 'connect', id: 'tm', port: 'sel', net: 'TargetSrc' });
  built.hardware.tables.main_decoder.columns.forEach((c, k) => { c.values.TargetSrc = target[k]; }); // the table editor's cells
  assert.deepEqual(errors(built), []);
  // the hardware record equals the shipped one but for the order of the components and nets (the removal took the teaching entry of
  // the net TargetSrc and the drawn block of tm with it; the layout is step 2's); the netlist lowers and the same modules are emitted
  const norm = (d) => { const x = clone(d.hardware); x.components.sort((a, b) => (a.id < b.id ? -1 : 1)); x.nets.sort((a, b) => (a.name < b.name ? -1 : 1)); return serialiseDesign(x); };
  assert.equal(norm(built), norm(SINGLE));
  assert.equal(start.teaching.signals.TargetSrc, undefined);
  assert.equal(start.layout.blocks.tm, undefined);
  assert.ok(Object.keys(lower(built, LIBRARY).modules).length > 0);
  const files = (d) => emitSystemVerilog(d, LIBRARY).files.map((f) => f.name).sort();
  assert.deepEqual(files(built), files(SINGLE));
  assert.deepEqual(tm.connect, built.hardware.components.find((c) => c.id === 'tm').connect);
});
