// hdl-netlist.test.mjs -- the accepted netlist form and its validator (HDL Design Studio roadmap §9.2 step 1): every
// problem validate() reports, on small hand-written netlists in the form Yosys `write_json` writes.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CELL_TYPES, SEQUENTIAL_TYPES, IGNORED_TYPES, validate, findTop, levelise, outputPortsOf } from '../src/hdl/netlist.js';

/** A netlist under construction: wires get consecutive net ids from 2, as Yosys numbers them. */
function build() {
  let next = 2;
  const mod = { attributes: {}, ports: {}, cells: {}, netnames: {} };
  const api = {
    mod,
    wire(name, width, dir) {
      const bits = Array.from({ length: width }, () => next++);
      mod.netnames[name] = { hide_name: 0, bits, attributes: {} };
      if (dir) mod.ports[name] = { direction: dir, bits };
      return bits;
    },
    cell(name, type, parameters, connections) {
      const port_directions = {};
      for (const p of Object.keys(connections)) port_directions[p] = outputPortsOf(type).includes(p) ? 'output' : 'input';
      mod.cells[name] = { hide_name: 0, type, parameters, attributes: {}, port_directions, connections };
      return mod.cells[name];
    },
    json: (name = 'top') => ({ creator: 'test', modules: { [name]: mod } }),
  };
  return api;
}
const codes = (problems) => problems.map((p) => `${p.severity}:${p.code}`);
const bin = (n, w = 32) => n.toString(2).padStart(w, '0');
const dffParams = (w, pol = 1) => ({ WIDTH: w, CLK_POLARITY: pol });
const addParams = (aw, bw, yw) => ({ A_SIGNED: bin(0), B_SIGNED: bin(0), A_WIDTH: bin(aw), B_WIDTH: bin(bw), Y_WIDTH: bin(yw) });

/** a 4-bit register that counts: valid, one clock */
function counter() {
  const b = build();
  const clk = b.wire('clk', 1, 'input');
  const q = b.wire('q', 4, 'output');
  const d = b.wire('d', 4);
  b.cell('inc', '$add', addParams(4, 4, 4), { A: q, B: ['1', '0', '0', '0'], Y: d });
  b.cell('reg', '$dff', dffParams(4), { CLK: clk, D: d, Q: q });
  return { b, clk, q, d };
}

function memCell(b, extra = {}, conns = {}) {
  const p = {
    MEMID: '\\mem', SIZE: 4, OFFSET: 0, ABITS: 2, WIDTH: 8, INIT: 'x', RD_PORTS: 1, WR_PORTS: 1,
    RD_CLK_ENABLE: '0', RD_CLK_POLARITY: '0', RD_TRANSPARENCY_MASK: '0', RD_COLLISION_X_MASK: '0', RD_WIDE_CONTINUATION: '0',
    RD_CE_OVER_SRST: '0', RD_ARST_VALUE: '0', RD_SRST_VALUE: '0', RD_INIT_VALUE: '0',
    WR_CLK_ENABLE: '1', WR_CLK_POLARITY: '1', WR_PRIORITY_MASK: '0', WR_WIDE_CONTINUATION: '0', ...extra,
  };
  const raddr = b.wire('raddr', 2, 'input'); const rdata = b.wire('rdata', 8, 'output');
  const waddr = b.wire('waddr', 2, 'input'); const wdata = b.wire('wdata', 8, 'input'); const wen = b.wire('wen', 8, 'input');
  const clk = b.mod.netnames.clk ? b.mod.netnames.clk.bits : b.wire('clk', 1, 'input');
  return b.cell('m', '$mem_v2', p, {
    RD_CLK: ['x'], RD_EN: ['1'], RD_ARST: ['0'], RD_SRST: ['0'], RD_ADDR: raddr, RD_DATA: rdata,
    WR_CLK: clk, WR_EN: wen, WR_ADDR: waddr, WR_DATA: wdata, ...conns,
  });
}

test('the accepted cell lists are as documented', () => {
  for (const t of ['$not', '$pos', '$neg', '$and', '$or', '$xor', '$xnor', '$add', '$sub', '$mul', '$eq', '$ne', '$lt', '$le', '$gt', '$ge',
    '$logic_not', '$logic_and', '$logic_or', '$reduce_and', '$reduce_or', '$reduce_xor', '$reduce_xnor', '$reduce_bool',
    '$shl', '$shr', '$sshl', '$sshr', '$mux', '$pmux']) assert.ok(CELL_TYPES.includes(t), t);
  assert.deepEqual([...SEQUENTIAL_TYPES], ['$dff', '$mem_v2']);
  assert.deepEqual([...IGNORED_TYPES], ['$scopeinfo']);
  assert.ok(Object.isFrozen(CELL_TYPES));
});

test('a counter and a memory with an asynchronous read port validate without a problem', () => {
  assert.deepEqual(validate(counter().b.json()), []);
  const b = build();
  memCell(b);
  assert.deepEqual(validate(b.json()), []);
});

test('$scopeinfo cells are ignored', () => {
  const { b } = counter();
  b.cell('scope', '$scopeinfo', { TYPE: 'module' }, {});
  assert.deepEqual(validate(b.json()), []);
});

test('unknown cell type is an error naming the cell and the type', () => {
  const { b, clk, d } = counter();
  b.cell('areg', '$adff', { WIDTH: 4 }, { CLK: clk, ARST: ['1'], D: d, Q: b.wire('q2', 4) });
  const p = validate(b.json());
  assert.deepEqual(codes(p), ['error:unknown-cell']);
  assert.equal(p[0].cell, 'areg');
  assert.match(p[0].message, /\$adff/);
  assert.match(p[0].message, /areg/);
});

test('a falling-edge flip-flop is an error (number or binary-string parameter)', () => {
  for (const pol of [0, '0', bin(0)]) {
    const { b, clk, d } = counter();
    b.cell('neg', '$dff', dffParams(4, pol), { CLK: clk, D: d, Q: b.wire('q2', 4) });
    const p = validate(b.json());
    assert.deepEqual(codes(p), ['error:falling-edge'], String(pol));
    assert.equal(p[0].cell, 'neg');
    assert.match(p[0].message, /falling-edge/);
  }
});

test('more than one clock net is an error, for two flip-flops and for a flip-flop and a memory write port', () => {
  let { b, d } = counter();
  b.cell('r2', '$dff', dffParams(4), { CLK: b.wire('clk2', 1, 'input'), D: d, Q: b.wire('q2', 4) });
  let p = validate(b.json());
  assert.deepEqual(codes(p), ['error:multiple-clocks']);
  assert.match(p[0].message, /more than one clock/);
  assert.match(p[0].message, /clk2/);

  b = counter().b;
  memCell(b, {}, { WR_CLK: b.wire('wclk', 1, 'input') });
  p = validate(b.json());
  assert.deepEqual(codes(p), ['error:multiple-clocks']);
});

test('a flip-flop and a write port on the same clock are one clock net', () => {
  const { b } = counter();
  memCell(b); // takes the existing net `clk`
  assert.deepEqual(validate(b.json()), []);
});

test('a constant clock is an error', () => {
  const { b, d } = counter();
  b.cell('r2', '$dff', dffParams(4), { CLK: ['1'], D: d, Q: b.wire('q2', 4) });
  assert.ok(codes(validate(b.json())).includes('error:bad-clock'));
});

test('a synchronous memory read port is an error', () => {
  const b = build();
  memCell(b, { RD_CLK_ENABLE: '1' });
  const p = validate(b.json());
  assert.ok(codes(p).includes('error:synchronous-read-port'));
  assert.match(p.find((q) => q.code === 'synchronous-read-port').message, /asynchronous read ports/);
});

test('an asynchronous write port and a falling-edge write port are errors', () => {
  let b = build();
  memCell(b, { WR_CLK_ENABLE: '0' });
  assert.ok(codes(validate(b.json())).includes('error:asynchronous-write-port'));
  b = build();
  memCell(b, { WR_CLK_POLARITY: '0' });
  const p = validate(b.json());
  assert.ok(codes(p).includes('error:falling-edge'));
  assert.equal(p.find((q) => q.code === 'falling-edge').cell, 'm');
});

test('a bit driven by two cell outputs is an error naming the signal', () => {
  const { b, clk } = counter();
  const q = b.mod.netnames.q.bits;
  b.cell('rival', '$dff', dffParams(4), { CLK: clk, D: b.mod.netnames.d.bits, Q: q });
  const p = validate(b.json());
  assert.ok(p.some((x) => x.severity === 'error' && x.code === 'multiple-drivers' && x.signal.startsWith('q')), JSON.stringify(p));
  assert.match(p.find((x) => x.code === 'multiple-drivers').message, /more than one/);
});

test('a module input driven by a cell is a multiple-driver error', () => {
  const b = build();
  const a = b.wire('a', 4, 'input');
  b.cell('n', '$not', { A_SIGNED: 0, A_WIDTH: 4, Y_WIDTH: 4 }, { A: a, Y: a });
  assert.ok(codes(validate(b.json())).includes('error:multiple-drivers'));
});

test('a cell input that nothing drives is a warning, once per port; module inputs and constants are fine', () => {
  const b = build();
  const a = b.wire('a', 4, 'input');
  const floating = b.wire('floating', 4);
  const y = b.wire('y', 4, 'output');
  b.cell('add', '$add', addParams(4, 4, 4), { A: a, B: floating, Y: y });
  const y2 = b.wire('y2', 4, 'output');
  b.cell('sub', '$sub', addParams(4, 4, 4), { A: a, B: ['1', '0', 'x', 'z'], Y: y2 });
  const p = validate(b.json());
  assert.deepEqual(codes(p), ['warning:undriven-input']);
  assert.equal(p[0].cell, 'add');
  assert.match(p[0].signal, /floating/);
  assert.match(p[0].message, /nothing drives/);
});

test('a combinational loop is an error naming a cell on it (two cells, one cell)', () => {
  let b = build();
  const x = b.wire('x', 1); const y = b.wire('y', 1);
  const p1 = { A_SIGNED: 0, A_WIDTH: 1, Y_WIDTH: 1 };
  b.cell('inv1', '$not', p1, { A: x, Y: y });
  b.cell('inv2', '$not', p1, { A: y, Y: x });
  let p = validate(b.json());
  assert.deepEqual(codes(p), ['error:combinational-loop']);
  assert.ok(['inv1', 'inv2'].includes(p[0].cell));
  assert.match(p[0].message, /Combinational loop/);

  b = build();
  const z = b.wire('z', 1);
  b.cell('self', '$not', p1, { A: z, Y: z });
  p = validate(b.json());
  assert.deepEqual(codes(p), ['error:combinational-loop']);
  assert.equal(p[0].cell, 'self');
});

test('a loop through a register is not a loop; a loop through a memory read is', () => {
  assert.deepEqual(validate(counter().b.json()), []);
  const b = build();
  const raddr = b.wire('raddr', 2);
  const rdata = b.wire('rdata', 8);
  const ro = b.wire('ro', 8, 'output');
  const waddr = b.wire('waddr', 2, 'input'); const wdata = b.wire('wdata', 8, 'input'); const wen = b.wire('wen', 8, 'input'); const clk = b.wire('clk', 1, 'input');
  b.cell('m', '$mem_v2', {
    MEMID: '\\mem', SIZE: 4, OFFSET: 0, ABITS: 2, WIDTH: 8, INIT: 'x', RD_PORTS: 1, WR_PORTS: 1, RD_CLK_ENABLE: '0', RD_CLK_POLARITY: '0',
    WR_CLK_ENABLE: '1', WR_CLK_POLARITY: '1',
  }, { RD_CLK: ['x'], RD_EN: ['1'], RD_ARST: ['0'], RD_SRST: ['0'], RD_ADDR: raddr, RD_DATA: rdata, WR_CLK: clk, WR_EN: wen, WR_ADDR: waddr, WR_DATA: wdata });
  b.cell('fold', '$pos', { A_SIGNED: 0, A_WIDTH: 8, Y_WIDTH: 2 }, { A: rdata, Y: raddr }); // data back to the address
  b.cell('copy', '$pos', { A_SIGNED: 0, A_WIDTH: 8, Y_WIDTH: 8 }, { A: rdata, Y: ro });
  const p = validate(b.json());
  assert.deepEqual(codes(p), ['error:combinational-loop']);
  assert.ok(['m', 'fold'].includes(p[0].cell));
});

test('levelise orders a chain of 50 000 cells without recursion and finds a loop in a long chain', () => {
  const n = 50000;
  const nodes = Array.from({ length: n }, (_, i) => ({ ins: [[i + 2]], outs: [[i + 3]] })); // node i reads net i+2, drives net i+3
  const rev = nodes.slice().reverse();
  const r = levelise(rev);
  assert.equal(r.order.length, n);
  // the node that drives net k comes before the one that reads it
  const pos = new Map(r.order.map((idx, k) => [idx, k]));
  for (let i = 0; i + 1 < n; i += 997) assert.ok(pos.get(n - 1 - i) < pos.get(n - 2 - i));
  nodes[0].ins = [[n + 2]]; // close the chain
  assert.equal(typeof levelise(nodes).loop, 'number');
});

test('malformed netlists, missing ports and bad widths are errors, not exceptions', () => {
  assert.deepEqual(codes(validate(null)), ['error:malformed']);
  assert.deepEqual(codes(validate({})), ['error:malformed']);
  assert.deepEqual(codes(validate({ modules: {} })), ['error:malformed']);
  let b = build();
  b.cell('bad', '$add', addParams(4, 4, 4), { A: b.wire('a', 4, 'input'), Y: b.wire('y', 4, 'output') }); // no B
  assert.deepEqual(codes(validate(b.json())), ['error:bad-cell']);
  b = build();
  b.cell('mx', '$mux', { WIDTH: 4 }, { A: b.wire('a', 4, 'input'), B: b.wire('b', 3, 'input'), S: b.wire('s', 1, 'input'), Y: b.wire('y', 4, 'output') });
  assert.deepEqual(codes(validate(b.json())), ['error:bad-cell']);
  b = build();
  b.cell('pm', '$pmux', { WIDTH: 4, S_WIDTH: 2 }, { A: b.wire('a', 4, 'input'), B: b.wire('b', 4, 'input'), S: b.wire('s', 2, 'input'), Y: b.wire('y', 4, 'output') });
  assert.deepEqual(codes(validate(b.json())), ['error:bad-cell']);
  b = build();
  memCell(b, {}, { WR_DATA: [2, 3] });
  assert.ok(codes(validate(b.json())).includes('error:bad-cell'));
});

test('the top module: named, with or without a backslash, marked, or only', () => {
  const { b } = counter();
  const m = b.mod;
  assert.equal(findTop({ modules: { '\\cpu': m } }, 'cpu').name, '\\cpu');
  assert.equal(findTop({ modules: { cpu: m } }, '\\cpu').name, 'cpu');
  assert.equal(findTop({ modules: { cpu: m } }).name, 'cpu');
  const other = { ...m, attributes: {} };
  const marked = { ...m, attributes: { top: bin(1) } };
  assert.equal(findTop({ modules: { a: other, b: marked } }).name, 'b');
  assert.ok(findTop({ modules: { a: other, b: other } }).error.includes('none is marked'));
  assert.ok(findTop({ modules: { a: other } }, 'zz').error.includes('no module named "zz"'));
  assert.deepEqual(codes(validate({ modules: { a: other, b: other } })), ['error:no-top']);
  assert.deepEqual(validate({ modules: { a: other, b: other } }, 'a'), []);
});

test('messages are in British English (no -ize or "synchroniz" spellings)', () => {
  const b = build();
  memCell(b, { RD_CLK_ENABLE: '1', WR_CLK_ENABLE: '0' });
  for (const p of validate(b.json())) assert.doesNotMatch(p.message, /ize\b|ized\b|izing|synchroniz|color/i, p.message);
});
