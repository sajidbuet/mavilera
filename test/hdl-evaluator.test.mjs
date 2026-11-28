// hdl-evaluator.test.mjs -- the netlist evaluator (HDL Design Studio roadmap §9.2 step 1) on hand-written netlists in
// the form Yosys `write_json` writes. The expected values of the CASES table are not the evaluator's own output: they
// were produced by running the cells of Yosys's own simulation library (share/yosys/simlib.v, OSS CAD Suite 2026-10-07)
// under Icarus Verilog 12.0 on constant inputs, one instance per row; the other expectations are worked out by hand from
// simlib.v and noted where they are not obvious. Every row runs twice: on the 32-bit Number path (rows whose ports are
// all 32 bits or fewer) and on the BigInt path (every row, `wide: true`).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { Evaluator, compile } from '../src/hdl/evaluator.js';
import { outputPortsOf } from '../src/hdl/netlist.js';

function build() {
  let next = 2;
  const mod = { attributes: {}, ports: {}, cells: {}, netnames: {} };
  const api = {
    mod,
    wire(name, width, dir, attributes = {}) {
      const bits = Array.from({ length: width }, () => next++);
      mod.netnames[name] = { hide_name: 0, bits, attributes };
      if (dir) mod.ports[name] = { direction: dir, bits };
      return bits;
    },
    cell(name, type, parameters, connections) {
      const port_directions = {};
      for (const p of Object.keys(connections)) port_directions[p] = outputPortsOf(type).includes(p) ? 'output' : 'input';
      mod.cells[name] = { hide_name: 0, type, parameters, attributes: {}, port_directions, connections };
    },
    json: () => ({ creator: 'test', modules: { top: mod } }),
  };
  return api;
}
const bin = (n, w = 32) => n.toString(2).padStart(w, '0');
const big = (v) => BigInt(v);
const hex = (h) => BigInt(`0x${h}`);

// ---- the simlib.v table ------------------------------------------------------------------------------------------
// type A_SIGNED B_SIGNED A_WIDTH B_WIDTH Y_WIDTH A(hex) B(hex) Y(hex), Y from simlib.v under Icarus
const CASES = `
and 0 0 4 8 6 d 07 5
and 1 1 4 8 12 d 87 f85
and 1 0 4 8 10 d f0 0
and 0 1 4 8 10 d f0 0
and 1 1 8 8 4 81 7f 1
and 0 0 8 8 1 81 7f 1
and 1 1 8 8 1 81 7f 1
and 1 1 8 8 1 7f 81 1
and 0 0 8 4 8 ff f f
and 1 1 8 4 8 ff f ff
and 1 1 8 8 8 00 00 0
and 0 0 8 8 4 00 ff 0
and 1 1 32 32 33 ffffffff 00000001 1
and 0 0 32 32 33 ffffffff 00000001 1
and 1 1 32 32 64 80000000 7fffffff 0
and 0 0 32 32 64 80000000 ffffffff 80000000
and 1 1 40 40 40 80000000ab 7fffffff01 1
and 0 0 40 40 40 80000000ab 7fffffff01 1
and 1 0 40 36 45 80000000ab fffffff01 1
and 1 1 36 8 40 800000001 f0 f800000000
and 0 0 3 5 2 5 1d 1
or 0 0 4 8 6 d 07 f
or 1 1 4 8 12 d 87 fff
or 1 0 4 8 10 d f0 fd
or 0 1 4 8 10 d f0 fd
or 1 1 8 8 4 81 7f f
or 0 0 8 8 1 81 7f 1
or 1 1 8 8 1 81 7f 1
or 1 1 8 8 1 7f 81 1
or 0 0 8 4 8 ff f ff
or 1 1 8 4 8 ff f ff
or 1 1 8 8 8 00 00 0
or 0 0 8 8 4 00 ff f
or 1 1 32 32 33 ffffffff 00000001 1ffffffff
or 0 0 32 32 33 ffffffff 00000001 ffffffff
or 1 1 32 32 64 80000000 7fffffff ffffffffffffffff
or 0 0 32 32 64 80000000 ffffffff ffffffff
or 1 1 40 40 40 80000000ab 7fffffff01 ffffffffab
or 0 0 40 40 40 80000000ab 7fffffff01 ffffffffab
or 1 0 40 36 45 80000000ab fffffff01 8fffffffab
or 1 1 36 8 40 800000001 f0 fffffffff1
or 0 0 3 5 2 5 1d 1
xor 0 0 4 8 6 d 07 a
xor 1 1 4 8 12 d 87 7a
xor 1 0 4 8 10 d f0 fd
xor 0 1 4 8 10 d f0 fd
xor 1 1 8 8 4 81 7f e
xor 0 0 8 8 1 81 7f 0
xor 1 1 8 8 1 81 7f 0
xor 1 1 8 8 1 7f 81 0
xor 0 0 8 4 8 ff f f0
xor 1 1 8 4 8 ff f 0
xor 1 1 8 8 8 00 00 0
xor 0 0 8 8 4 00 ff f
xor 1 1 32 32 33 ffffffff 00000001 1fffffffe
xor 0 0 32 32 33 ffffffff 00000001 fffffffe
xor 1 1 32 32 64 80000000 7fffffff ffffffffffffffff
xor 0 0 32 32 64 80000000 ffffffff 7fffffff
xor 1 1 40 40 40 80000000ab 7fffffff01 ffffffffaa
xor 0 0 40 40 40 80000000ab 7fffffff01 ffffffffaa
xor 1 0 40 36 45 80000000ab fffffff01 8fffffffaa
xor 1 1 36 8 40 800000001 f0 7fffffff1
xor 0 0 3 5 2 5 1d 0
xnor 0 0 4 8 6 d 07 35
xnor 1 1 4 8 12 d 87 f85
xnor 1 0 4 8 10 d f0 302
xnor 0 1 4 8 10 d f0 302
xnor 1 1 8 8 4 81 7f 1
xnor 0 0 8 8 1 81 7f 1
xnor 1 1 8 8 1 81 7f 1
xnor 1 1 8 8 1 7f 81 1
xnor 0 0 8 4 8 ff f f
xnor 1 1 8 4 8 ff f ff
xnor 1 1 8 8 8 00 00 ff
xnor 0 0 8 8 4 00 ff 0
xnor 1 1 32 32 33 ffffffff 00000001 1
xnor 0 0 32 32 33 ffffffff 00000001 100000001
xnor 1 1 32 32 64 80000000 7fffffff 0
xnor 0 0 32 32 64 80000000 ffffffff ffffffff80000000
xnor 1 1 40 40 40 80000000ab 7fffffff01 55
xnor 0 0 40 40 40 80000000ab 7fffffff01 55
xnor 1 0 40 36 45 80000000ab fffffff01 1f7000000055
xnor 1 1 36 8 40 800000001 f0 f80000000e
xnor 0 0 3 5 2 5 1d 3
add 0 0 4 8 6 d 07 14
add 1 1 4 8 12 d 87 f84
add 1 0 4 8 10 d f0 fd
add 0 1 4 8 10 d f0 fd
add 1 1 8 8 4 81 7f 0
add 0 0 8 8 1 81 7f 0
add 1 1 8 8 1 81 7f 0
add 1 1 8 8 1 7f 81 0
add 0 0 8 4 8 ff f e
add 1 1 8 4 8 ff f fe
add 1 1 8 8 8 00 00 0
add 0 0 8 8 4 00 ff f
add 1 1 32 32 33 ffffffff 00000001 0
add 0 0 32 32 33 ffffffff 00000001 100000000
add 1 1 32 32 64 80000000 7fffffff ffffffffffffffff
add 0 0 32 32 64 80000000 ffffffff 17fffffff
add 1 1 40 40 40 80000000ab 7fffffff01 ffffffffac
add 0 0 40 40 40 80000000ab 7fffffff01 ffffffffac
add 1 0 40 36 45 80000000ab fffffff01 8fffffffac
add 1 1 36 8 40 800000001 f0 f7fffffff1
add 0 0 3 5 2 5 1d 2
sub 0 0 4 8 6 d 07 6
sub 1 1 4 8 12 d 87 76
sub 1 0 4 8 10 d f0 31d
sub 0 1 4 8 10 d f0 31d
sub 1 1 8 8 4 81 7f 2
sub 0 0 8 8 1 81 7f 0
sub 1 1 8 8 1 81 7f 0
sub 1 1 8 8 1 7f 81 0
sub 0 0 8 4 8 ff f f0
sub 1 1 8 4 8 ff f 0
sub 1 1 8 8 8 00 00 0
sub 0 0 8 8 4 00 ff 1
sub 1 1 32 32 33 ffffffff 00000001 1fffffffe
sub 0 0 32 32 33 ffffffff 00000001 fffffffe
sub 1 1 32 32 64 80000000 7fffffff ffffffff00000001
sub 0 0 32 32 64 80000000 ffffffff ffffffff80000001
sub 1 1 40 40 40 80000000ab 7fffffff01 1aa
sub 0 0 40 40 40 80000000ab 7fffffff01 1aa
sub 1 0 40 36 45 80000000ab fffffff01 70000001aa
sub 1 1 36 8 40 800000001 f0 f800000011
sub 0 0 3 5 2 5 1d 0
mul 0 0 4 8 6 d 07 1b
mul 1 1 4 8 12 d 87 16b
mul 1 0 4 8 10 d f0 30
mul 0 1 4 8 10 d f0 30
mul 1 1 8 8 4 81 7f f
mul 0 0 8 8 1 81 7f 1
mul 1 1 8 8 1 81 7f 1
mul 1 1 8 8 1 7f 81 1
mul 0 0 8 4 8 ff f f1
mul 1 1 8 4 8 ff f 1
mul 1 1 8 8 8 00 00 0
mul 0 0 8 8 4 00 ff 0
mul 1 1 32 32 33 ffffffff 00000001 1ffffffff
mul 0 0 32 32 33 ffffffff 00000001 ffffffff
mul 1 1 32 32 64 80000000 7fffffff c000000080000000
mul 0 0 32 32 64 80000000 ffffffff 7fffffff80000000
mul 1 1 40 40 40 80000000ab 7fffffff01 ffffff55ab
mul 0 0 40 40 40 80000000ab 7fffffff01 ffffff55ab
mul 1 0 40 36 45 80000000ab fffffff01 b2fffff55ab
mul 1 1 36 8 40 800000001 f0 7ffffffff0
mul 0 0 3 5 2 5 1d 1
eq 0 0 4 8 6 d 07 0
eq 1 1 4 8 12 d 87 0
eq 1 0 4 8 10 d f0 0
eq 0 1 4 8 10 d f0 0
eq 1 1 8 8 4 81 7f 0
eq 0 0 8 8 1 81 7f 0
eq 1 1 8 8 1 81 7f 0
eq 1 1 8 8 1 7f 81 0
eq 0 0 8 4 8 ff f 0
eq 1 1 8 4 8 ff f 1
eq 1 1 8 8 8 00 00 1
eq 0 0 8 8 4 00 ff 0
eq 1 1 32 32 33 ffffffff 00000001 0
eq 0 0 32 32 33 ffffffff 00000001 0
eq 1 1 32 32 64 80000000 7fffffff 0
eq 0 0 32 32 64 80000000 ffffffff 0
eq 1 1 40 40 40 80000000ab 7fffffff01 0
eq 0 0 40 40 40 80000000ab 7fffffff01 0
eq 1 0 40 36 45 80000000ab fffffff01 0
eq 1 1 36 8 40 800000001 f0 0
eq 0 0 3 5 2 5 1d 0
ne 0 0 4 8 6 d 07 1
ne 1 1 4 8 12 d 87 1
ne 1 0 4 8 10 d f0 1
ne 0 1 4 8 10 d f0 1
ne 1 1 8 8 4 81 7f 1
ne 0 0 8 8 1 81 7f 1
ne 1 1 8 8 1 81 7f 1
ne 1 1 8 8 1 7f 81 1
ne 0 0 8 4 8 ff f 1
ne 1 1 8 4 8 ff f 0
ne 1 1 8 8 8 00 00 0
ne 0 0 8 8 4 00 ff 1
ne 1 1 32 32 33 ffffffff 00000001 1
ne 0 0 32 32 33 ffffffff 00000001 1
ne 1 1 32 32 64 80000000 7fffffff 1
ne 0 0 32 32 64 80000000 ffffffff 1
ne 1 1 40 40 40 80000000ab 7fffffff01 1
ne 0 0 40 40 40 80000000ab 7fffffff01 1
ne 1 0 40 36 45 80000000ab fffffff01 1
ne 1 1 36 8 40 800000001 f0 1
ne 0 0 3 5 2 5 1d 1
lt 0 0 4 8 6 d 07 0
lt 1 1 4 8 12 d 87 0
lt 1 0 4 8 10 d f0 1
lt 0 1 4 8 10 d f0 1
lt 1 1 8 8 4 81 7f 1
lt 0 0 8 8 1 81 7f 0
lt 1 1 8 8 1 81 7f 1
lt 1 1 8 8 1 7f 81 0
lt 0 0 8 4 8 ff f 0
lt 1 1 8 4 8 ff f 0
lt 1 1 8 8 8 00 00 0
lt 0 0 8 8 4 00 ff 1
lt 1 1 32 32 33 ffffffff 00000001 1
lt 0 0 32 32 33 ffffffff 00000001 0
lt 1 1 32 32 64 80000000 7fffffff 1
lt 0 0 32 32 64 80000000 ffffffff 1
lt 1 1 40 40 40 80000000ab 7fffffff01 1
lt 0 0 40 40 40 80000000ab 7fffffff01 0
lt 1 0 40 36 45 80000000ab fffffff01 0
lt 1 1 36 8 40 800000001 f0 1
lt 0 0 3 5 2 5 1d 1
le 0 0 4 8 6 d 07 0
le 1 1 4 8 12 d 87 0
le 1 0 4 8 10 d f0 1
le 0 1 4 8 10 d f0 1
le 1 1 8 8 4 81 7f 1
le 0 0 8 8 1 81 7f 0
le 1 1 8 8 1 81 7f 1
le 1 1 8 8 1 7f 81 0
le 0 0 8 4 8 ff f 0
le 1 1 8 4 8 ff f 1
le 1 1 8 8 8 00 00 1
le 0 0 8 8 4 00 ff 1
le 1 1 32 32 33 ffffffff 00000001 1
le 0 0 32 32 33 ffffffff 00000001 0
le 1 1 32 32 64 80000000 7fffffff 1
le 0 0 32 32 64 80000000 ffffffff 1
le 1 1 40 40 40 80000000ab 7fffffff01 1
le 0 0 40 40 40 80000000ab 7fffffff01 0
le 1 0 40 36 45 80000000ab fffffff01 0
le 1 1 36 8 40 800000001 f0 1
le 0 0 3 5 2 5 1d 1
gt 0 0 4 8 6 d 07 1
gt 1 1 4 8 12 d 87 1
gt 1 0 4 8 10 d f0 0
gt 0 1 4 8 10 d f0 0
gt 1 1 8 8 4 81 7f 0
gt 0 0 8 8 1 81 7f 1
gt 1 1 8 8 1 81 7f 0
gt 1 1 8 8 1 7f 81 1
gt 0 0 8 4 8 ff f 1
gt 1 1 8 4 8 ff f 0
gt 1 1 8 8 8 00 00 0
gt 0 0 8 8 4 00 ff 0
gt 1 1 32 32 33 ffffffff 00000001 0
gt 0 0 32 32 33 ffffffff 00000001 1
gt 1 1 32 32 64 80000000 7fffffff 0
gt 0 0 32 32 64 80000000 ffffffff 0
gt 1 1 40 40 40 80000000ab 7fffffff01 0
gt 0 0 40 40 40 80000000ab 7fffffff01 1
gt 1 0 40 36 45 80000000ab fffffff01 1
gt 1 1 36 8 40 800000001 f0 0
gt 0 0 3 5 2 5 1d 0
ge 0 0 4 8 6 d 07 1
ge 1 1 4 8 12 d 87 1
ge 1 0 4 8 10 d f0 0
ge 0 1 4 8 10 d f0 0
ge 1 1 8 8 4 81 7f 0
ge 0 0 8 8 1 81 7f 1
ge 1 1 8 8 1 81 7f 0
ge 1 1 8 8 1 7f 81 1
ge 0 0 8 4 8 ff f 1
ge 1 1 8 4 8 ff f 1
ge 1 1 8 8 8 00 00 1
ge 0 0 8 8 4 00 ff 0
ge 1 1 32 32 33 ffffffff 00000001 0
ge 0 0 32 32 33 ffffffff 00000001 1
ge 1 1 32 32 64 80000000 7fffffff 0
ge 0 0 32 32 64 80000000 ffffffff 0
ge 1 1 40 40 40 80000000ab 7fffffff01 0
ge 0 0 40 40 40 80000000ab 7fffffff01 1
ge 1 0 40 36 45 80000000ab fffffff01 1
ge 1 1 36 8 40 800000001 f0 0
ge 0 0 3 5 2 5 1d 0
logic_and 0 0 4 8 6 d 07 1
logic_and 1 1 4 8 12 d 87 1
logic_and 1 0 4 8 10 d f0 1
logic_and 0 1 4 8 10 d f0 1
logic_and 1 1 8 8 4 81 7f 1
logic_and 0 0 8 8 1 81 7f 1
logic_and 1 1 8 8 1 81 7f 1
logic_and 1 1 8 8 1 7f 81 1
logic_and 0 0 8 4 8 ff f 1
logic_and 1 1 8 4 8 ff f 1
logic_and 1 1 8 8 8 00 00 0
logic_and 0 0 8 8 4 00 ff 0
logic_and 1 1 32 32 33 ffffffff 00000001 1
logic_and 0 0 32 32 33 ffffffff 00000001 1
logic_and 1 1 32 32 64 80000000 7fffffff 1
logic_and 0 0 32 32 64 80000000 ffffffff 1
logic_and 1 1 40 40 40 80000000ab 7fffffff01 1
logic_and 0 0 40 40 40 80000000ab 7fffffff01 1
logic_and 1 0 40 36 45 80000000ab fffffff01 1
logic_and 1 1 36 8 40 800000001 f0 1
logic_and 0 0 3 5 2 5 1d 1
logic_or 0 0 4 8 6 d 07 1
logic_or 1 1 4 8 12 d 87 1
logic_or 1 0 4 8 10 d f0 1
logic_or 0 1 4 8 10 d f0 1
logic_or 1 1 8 8 4 81 7f 1
logic_or 0 0 8 8 1 81 7f 1
logic_or 1 1 8 8 1 81 7f 1
logic_or 1 1 8 8 1 7f 81 1
logic_or 0 0 8 4 8 ff f 1
logic_or 1 1 8 4 8 ff f 1
logic_or 1 1 8 8 8 00 00 0
logic_or 0 0 8 8 4 00 ff 1
logic_or 1 1 32 32 33 ffffffff 00000001 1
logic_or 0 0 32 32 33 ffffffff 00000001 1
logic_or 1 1 32 32 64 80000000 7fffffff 1
logic_or 0 0 32 32 64 80000000 ffffffff 1
logic_or 1 1 40 40 40 80000000ab 7fffffff01 1
logic_or 0 0 40 40 40 80000000ab 7fffffff01 1
logic_or 1 0 40 36 45 80000000ab fffffff01 1
logic_or 1 1 36 8 40 800000001 f0 1
logic_or 0 0 3 5 2 5 1d 1
shl 0 0 8 8 8 96 0 96
shl 0 0 8 8 8 96 1 2c
shl 0 0 8 8 8 96 7 0
shl 0 0 8 8 8 96 8 0
shl 0 0 8 8 8 96 9 0
shl 0 0 8 8 8 96 b 0
shl 0 0 8 8 8 96 c 0
shl 0 0 8 8 8 96 1f 0
shl 0 0 8 8 8 96 20 0
shl 0 0 8 8 8 96 21 0
shl 0 0 8 8 8 96 23 0
shl 0 0 8 8 8 96 24 0
shl 0 0 8 8 8 96 c8 0
shl 0 0 8 8 12 96 0 96
shl 0 0 8 8 12 96 1 12c
shl 0 0 8 8 12 96 7 b00
shl 0 0 8 8 12 96 8 600
shl 0 0 8 8 12 96 9 c00
shl 0 0 8 8 12 96 b 0
shl 0 0 8 8 12 96 c 0
shl 0 0 8 8 12 96 1f 0
shl 0 0 8 8 12 96 20 0
shl 0 0 8 8 12 96 21 0
shl 0 0 8 8 12 96 23 0
shl 0 0 8 8 12 96 24 0
shl 0 0 8 8 12 96 c8 0
shl 0 0 8 8 36 96 0 96
shl 0 0 8 8 36 96 1 12c
shl 0 0 8 8 36 96 7 4b00
shl 0 0 8 8 36 96 8 9600
shl 0 0 8 8 36 96 9 12c00
shl 0 0 8 8 36 96 b 4b000
shl 0 0 8 8 36 96 c 96000
shl 0 0 8 8 36 96 1f b00000000
shl 0 0 8 8 36 96 20 600000000
shl 0 0 8 8 36 96 21 c00000000
shl 0 0 8 8 36 96 23 0
shl 0 0 8 8 36 96 24 0
shl 0 0 8 8 36 96 c8 0
shl 1 0 8 8 8 96 0 96
shl 1 0 8 8 8 96 1 2c
shl 1 0 8 8 8 96 7 0
shl 1 0 8 8 8 96 8 0
shl 1 0 8 8 8 96 9 0
shl 1 0 8 8 8 96 b 0
shl 1 0 8 8 8 96 c 0
shl 1 0 8 8 8 96 1f 0
shl 1 0 8 8 8 96 20 0
shl 1 0 8 8 8 96 21 0
shl 1 0 8 8 8 96 23 0
shl 1 0 8 8 8 96 24 0
shl 1 0 8 8 8 96 c8 0
shl 1 0 8 8 12 96 0 f96
shl 1 0 8 8 12 96 1 f2c
shl 1 0 8 8 12 96 7 b00
shl 1 0 8 8 12 96 8 600
shl 1 0 8 8 12 96 9 c00
shl 1 0 8 8 12 96 b 0
shl 1 0 8 8 12 96 c 0
shl 1 0 8 8 12 96 1f 0
shl 1 0 8 8 12 96 20 0
shl 1 0 8 8 12 96 21 0
shl 1 0 8 8 12 96 23 0
shl 1 0 8 8 12 96 24 0
shl 1 0 8 8 12 96 c8 0
shl 1 0 8 8 36 96 0 fffffff96
shl 1 0 8 8 36 96 1 fffffff2c
shl 1 0 8 8 36 96 7 fffffcb00
shl 1 0 8 8 36 96 8 fffff9600
shl 1 0 8 8 36 96 9 fffff2c00
shl 1 0 8 8 36 96 b ffffcb000
shl 1 0 8 8 36 96 c ffff96000
shl 1 0 8 8 36 96 1f b00000000
shl 1 0 8 8 36 96 20 600000000
shl 1 0 8 8 36 96 21 c00000000
shl 1 0 8 8 36 96 23 0
shl 1 0 8 8 36 96 24 0
shl 1 0 8 8 36 96 c8 0
shr 0 0 8 8 8 96 0 96
shr 0 0 8 8 8 96 1 4b
shr 0 0 8 8 8 96 7 1
shr 0 0 8 8 8 96 8 0
shr 0 0 8 8 8 96 9 0
shr 0 0 8 8 8 96 b 0
shr 0 0 8 8 8 96 c 0
shr 0 0 8 8 8 96 1f 0
shr 0 0 8 8 8 96 20 0
shr 0 0 8 8 8 96 21 0
shr 0 0 8 8 8 96 23 0
shr 0 0 8 8 8 96 24 0
shr 0 0 8 8 8 96 c8 0
shr 0 0 8 8 12 96 0 96
shr 0 0 8 8 12 96 1 4b
shr 0 0 8 8 12 96 7 1
shr 0 0 8 8 12 96 8 0
shr 0 0 8 8 12 96 9 0
shr 0 0 8 8 12 96 b 0
shr 0 0 8 8 12 96 c 0
shr 0 0 8 8 12 96 1f 0
shr 0 0 8 8 12 96 20 0
shr 0 0 8 8 12 96 21 0
shr 0 0 8 8 12 96 23 0
shr 0 0 8 8 12 96 24 0
shr 0 0 8 8 12 96 c8 0
shr 0 0 8 8 36 96 0 96
shr 0 0 8 8 36 96 1 4b
shr 0 0 8 8 36 96 7 1
shr 0 0 8 8 36 96 8 0
shr 0 0 8 8 36 96 9 0
shr 0 0 8 8 36 96 b 0
shr 0 0 8 8 36 96 c 0
shr 0 0 8 8 36 96 1f 0
shr 0 0 8 8 36 96 20 0
shr 0 0 8 8 36 96 21 0
shr 0 0 8 8 36 96 23 0
shr 0 0 8 8 36 96 24 0
shr 0 0 8 8 36 96 c8 0
shr 1 0 8 8 8 96 0 96
shr 1 0 8 8 8 96 1 4b
shr 1 0 8 8 8 96 7 1
shr 1 0 8 8 8 96 8 0
shr 1 0 8 8 8 96 9 0
shr 1 0 8 8 8 96 b 0
shr 1 0 8 8 8 96 c 0
shr 1 0 8 8 8 96 1f 0
shr 1 0 8 8 8 96 20 0
shr 1 0 8 8 8 96 21 0
shr 1 0 8 8 8 96 23 0
shr 1 0 8 8 8 96 24 0
shr 1 0 8 8 8 96 c8 0
shr 1 0 8 8 12 96 0 f96
shr 1 0 8 8 12 96 1 7cb
shr 1 0 8 8 12 96 7 1f
shr 1 0 8 8 12 96 8 f
shr 1 0 8 8 12 96 9 7
shr 1 0 8 8 12 96 b 1
shr 1 0 8 8 12 96 c 0
shr 1 0 8 8 12 96 1f 0
shr 1 0 8 8 12 96 20 0
shr 1 0 8 8 12 96 21 0
shr 1 0 8 8 12 96 23 0
shr 1 0 8 8 12 96 24 0
shr 1 0 8 8 12 96 c8 0
shr 1 0 8 8 36 96 0 fffffff96
shr 1 0 8 8 36 96 1 7ffffffcb
shr 1 0 8 8 36 96 7 1fffffff
shr 1 0 8 8 36 96 8 fffffff
shr 1 0 8 8 36 96 9 7ffffff
shr 1 0 8 8 36 96 b 1ffffff
shr 1 0 8 8 36 96 c ffffff
shr 1 0 8 8 36 96 1f 1f
shr 1 0 8 8 36 96 20 f
shr 1 0 8 8 36 96 21 7
shr 1 0 8 8 36 96 23 1
shr 1 0 8 8 36 96 24 0
shr 1 0 8 8 36 96 c8 0
sshl 0 0 8 8 8 96 0 96
sshl 0 0 8 8 8 96 1 2c
sshl 0 0 8 8 8 96 7 0
sshl 0 0 8 8 8 96 8 0
sshl 0 0 8 8 8 96 9 0
sshl 0 0 8 8 8 96 b 0
sshl 0 0 8 8 8 96 c 0
sshl 0 0 8 8 8 96 1f 0
sshl 0 0 8 8 8 96 20 0
sshl 0 0 8 8 8 96 21 0
sshl 0 0 8 8 8 96 23 0
sshl 0 0 8 8 8 96 24 0
sshl 0 0 8 8 8 96 c8 0
sshl 0 0 8 8 12 96 0 96
sshl 0 0 8 8 12 96 1 12c
sshl 0 0 8 8 12 96 7 b00
sshl 0 0 8 8 12 96 8 600
sshl 0 0 8 8 12 96 9 c00
sshl 0 0 8 8 12 96 b 0
sshl 0 0 8 8 12 96 c 0
sshl 0 0 8 8 12 96 1f 0
sshl 0 0 8 8 12 96 20 0
sshl 0 0 8 8 12 96 21 0
sshl 0 0 8 8 12 96 23 0
sshl 0 0 8 8 12 96 24 0
sshl 0 0 8 8 12 96 c8 0
sshl 0 0 8 8 36 96 0 96
sshl 0 0 8 8 36 96 1 12c
sshl 0 0 8 8 36 96 7 4b00
sshl 0 0 8 8 36 96 8 9600
sshl 0 0 8 8 36 96 9 12c00
sshl 0 0 8 8 36 96 b 4b000
sshl 0 0 8 8 36 96 c 96000
sshl 0 0 8 8 36 96 1f b00000000
sshl 0 0 8 8 36 96 20 600000000
sshl 0 0 8 8 36 96 21 c00000000
sshl 0 0 8 8 36 96 23 0
sshl 0 0 8 8 36 96 24 0
sshl 0 0 8 8 36 96 c8 0
sshl 1 0 8 8 8 96 0 96
sshl 1 0 8 8 8 96 1 2c
sshl 1 0 8 8 8 96 7 0
sshl 1 0 8 8 8 96 8 0
sshl 1 0 8 8 8 96 9 0
sshl 1 0 8 8 8 96 b 0
sshl 1 0 8 8 8 96 c 0
sshl 1 0 8 8 8 96 1f 0
sshl 1 0 8 8 8 96 20 0
sshl 1 0 8 8 8 96 21 0
sshl 1 0 8 8 8 96 23 0
sshl 1 0 8 8 8 96 24 0
sshl 1 0 8 8 8 96 c8 0
sshl 1 0 8 8 12 96 0 f96
sshl 1 0 8 8 12 96 1 f2c
sshl 1 0 8 8 12 96 7 b00
sshl 1 0 8 8 12 96 8 600
sshl 1 0 8 8 12 96 9 c00
sshl 1 0 8 8 12 96 b 0
sshl 1 0 8 8 12 96 c 0
sshl 1 0 8 8 12 96 1f 0
sshl 1 0 8 8 12 96 20 0
sshl 1 0 8 8 12 96 21 0
sshl 1 0 8 8 12 96 23 0
sshl 1 0 8 8 12 96 24 0
sshl 1 0 8 8 12 96 c8 0
sshl 1 0 8 8 36 96 0 fffffff96
sshl 1 0 8 8 36 96 1 fffffff2c
sshl 1 0 8 8 36 96 7 fffffcb00
sshl 1 0 8 8 36 96 8 fffff9600
sshl 1 0 8 8 36 96 9 fffff2c00
sshl 1 0 8 8 36 96 b ffffcb000
sshl 1 0 8 8 36 96 c ffff96000
sshl 1 0 8 8 36 96 1f b00000000
sshl 1 0 8 8 36 96 20 600000000
sshl 1 0 8 8 36 96 21 c00000000
sshl 1 0 8 8 36 96 23 0
sshl 1 0 8 8 36 96 24 0
sshl 1 0 8 8 36 96 c8 0
sshr 0 0 8 8 8 96 0 96
sshr 0 0 8 8 8 96 1 4b
sshr 0 0 8 8 8 96 7 1
sshr 0 0 8 8 8 96 8 0
sshr 0 0 8 8 8 96 9 0
sshr 0 0 8 8 8 96 b 0
sshr 0 0 8 8 8 96 c 0
sshr 0 0 8 8 8 96 1f 0
sshr 0 0 8 8 8 96 20 0
sshr 0 0 8 8 8 96 21 0
sshr 0 0 8 8 8 96 23 0
sshr 0 0 8 8 8 96 24 0
sshr 0 0 8 8 8 96 c8 0
sshr 0 0 8 8 12 96 0 96
sshr 0 0 8 8 12 96 1 4b
sshr 0 0 8 8 12 96 7 1
sshr 0 0 8 8 12 96 8 0
sshr 0 0 8 8 12 96 9 0
sshr 0 0 8 8 12 96 b 0
sshr 0 0 8 8 12 96 c 0
sshr 0 0 8 8 12 96 1f 0
sshr 0 0 8 8 12 96 20 0
sshr 0 0 8 8 12 96 21 0
sshr 0 0 8 8 12 96 23 0
sshr 0 0 8 8 12 96 24 0
sshr 0 0 8 8 12 96 c8 0
sshr 0 0 8 8 36 96 0 96
sshr 0 0 8 8 36 96 1 4b
sshr 0 0 8 8 36 96 7 1
sshr 0 0 8 8 36 96 8 0
sshr 0 0 8 8 36 96 9 0
sshr 0 0 8 8 36 96 b 0
sshr 0 0 8 8 36 96 c 0
sshr 0 0 8 8 36 96 1f 0
sshr 0 0 8 8 36 96 20 0
sshr 0 0 8 8 36 96 21 0
sshr 0 0 8 8 36 96 23 0
sshr 0 0 8 8 36 96 24 0
sshr 0 0 8 8 36 96 c8 0
sshr 1 0 8 8 8 96 0 96
sshr 1 0 8 8 8 96 1 cb
sshr 1 0 8 8 8 96 7 ff
sshr 1 0 8 8 8 96 8 ff
sshr 1 0 8 8 8 96 9 ff
sshr 1 0 8 8 8 96 b ff
sshr 1 0 8 8 8 96 c ff
sshr 1 0 8 8 8 96 1f ff
sshr 1 0 8 8 8 96 20 ff
sshr 1 0 8 8 8 96 21 ff
sshr 1 0 8 8 8 96 23 ff
sshr 1 0 8 8 8 96 24 ff
sshr 1 0 8 8 8 96 c8 ff
sshr 1 0 8 8 12 96 0 f96
sshr 1 0 8 8 12 96 1 fcb
sshr 1 0 8 8 12 96 7 fff
sshr 1 0 8 8 12 96 8 fff
sshr 1 0 8 8 12 96 9 fff
sshr 1 0 8 8 12 96 b fff
sshr 1 0 8 8 12 96 c fff
sshr 1 0 8 8 12 96 1f fff
sshr 1 0 8 8 12 96 20 fff
sshr 1 0 8 8 12 96 21 fff
sshr 1 0 8 8 12 96 23 fff
sshr 1 0 8 8 12 96 24 fff
sshr 1 0 8 8 12 96 c8 fff
sshr 1 0 8 8 36 96 0 fffffff96
sshr 1 0 8 8 36 96 1 fffffffcb
sshr 1 0 8 8 36 96 7 fffffffff
sshr 1 0 8 8 36 96 8 fffffffff
sshr 1 0 8 8 36 96 9 fffffffff
sshr 1 0 8 8 36 96 b fffffffff
sshr 1 0 8 8 36 96 c fffffffff
sshr 1 0 8 8 36 96 1f fffffffff
sshr 1 0 8 8 36 96 20 fffffffff
sshr 1 0 8 8 36 96 21 fffffffff
sshr 1 0 8 8 36 96 23 fffffffff
sshr 1 0 8 8 36 96 24 fffffffff
sshr 1 0 8 8 36 96 c8 fffffffff
shl 0 0 36 8 8 996655aa5 03 28
shl 0 0 8 40 8 96 0100000001 0
shl 0 1 8 4 8 96 f 0
shl 0 0 36 8 40 996655aa5 03 4cb32ad528
shl 0 0 8 40 40 96 0100000001 0
shl 0 1 8 4 40 96 f 4b0000
shl 1 0 36 8 8 996655aa5 03 28
shl 1 0 8 40 8 96 0100000001 0
shl 1 1 8 4 8 96 f 0
shl 1 0 36 8 40 996655aa5 03 ccb32ad528
shl 1 0 8 40 40 96 0100000001 0
shl 1 1 8 4 40 96 f ffffcb0000
shr 0 0 36 8 8 996655aa5 03 54
shr 0 0 8 40 8 96 0100000001 0
shr 0 1 8 4 8 96 f 0
shr 0 0 36 8 40 996655aa5 03 132ccab54
shr 0 0 8 40 40 96 0100000001 0
shr 0 1 8 4 40 96 f 0
shr 1 0 36 8 8 996655aa5 03 54
shr 1 0 8 40 8 96 0100000001 0
shr 1 1 8 4 8 96 f 0
shr 1 0 36 8 40 996655aa5 03 1f32ccab54
shr 1 0 8 40 40 96 0100000001 0
shr 1 1 8 4 40 96 f 1ffffff
sshl 0 0 36 8 8 996655aa5 03 28
sshl 0 0 8 40 8 96 0100000001 0
sshl 0 1 8 4 8 96 f 0
sshl 0 0 36 8 40 996655aa5 03 4cb32ad528
sshl 0 0 8 40 40 96 0100000001 0
sshl 0 1 8 4 40 96 f 4b0000
sshl 1 0 36 8 8 996655aa5 03 28
sshl 1 0 8 40 8 96 0100000001 0
sshl 1 1 8 4 8 96 f 0
sshl 1 0 36 8 40 996655aa5 03 ccb32ad528
sshl 1 0 8 40 40 96 0100000001 0
sshl 1 1 8 4 40 96 f ffffcb0000
sshr 0 0 36 8 8 996655aa5 03 54
sshr 0 0 8 40 8 96 0100000001 0
sshr 0 1 8 4 8 96 f 0
sshr 0 0 36 8 40 996655aa5 03 132ccab54
sshr 0 0 8 40 40 96 0100000001 0
sshr 0 1 8 4 40 96 f 0
sshr 1 0 36 8 8 996655aa5 03 54
sshr 1 0 8 40 8 96 0100000001 ff
sshr 1 1 8 4 8 96 f ff
sshr 1 0 36 8 40 996655aa5 03 ff32ccab54
sshr 1 0 8 40 40 96 0100000001 ffffffffff
sshr 1 1 8 4 40 96 f ffffffffff
not 0 0 4 0 8 a 0 f5
not 1 0 4 0 8 a 0 5
not 1 0 8 0 4 85 0 a
not 0 0 8 0 4 85 0 a
not 1 0 36 0 40 800000001 0 7fffffffe
not 0 0 36 0 36 800000001 0 7fffffffe
not 1 0 8 0 8 80 0 7f
not 0 0 8 0 8 00 0 ff
not 1 0 1 0 4 1 0 0
not 0 0 36 0 40 fffffffff 0 f000000000
pos 0 0 4 0 8 a 0 a
pos 1 0 4 0 8 a 0 fa
pos 1 0 8 0 4 85 0 5
pos 0 0 8 0 4 85 0 5
pos 1 0 36 0 40 800000001 0 f800000001
pos 0 0 36 0 36 800000001 0 800000001
pos 1 0 8 0 8 80 0 80
pos 0 0 8 0 8 00 0 0
pos 1 0 1 0 4 1 0 f
pos 0 0 36 0 40 fffffffff 0 fffffffff
neg 0 0 4 0 8 a 0 f6
neg 1 0 4 0 8 a 0 6
neg 1 0 8 0 4 85 0 b
neg 0 0 8 0 4 85 0 b
neg 1 0 36 0 40 800000001 0 7ffffffff
neg 0 0 36 0 36 800000001 0 7ffffffff
neg 1 0 8 0 8 80 0 80
neg 0 0 8 0 8 00 0 0
neg 1 0 1 0 4 1 0 1
neg 0 0 36 0 40 fffffffff 0 f000000001
reduce_and 0 0 4 0 1 0 0 0
reduce_and 0 0 4 0 1 f 0 1
reduce_and 0 0 4 0 1 5 0 0
reduce_and 0 0 4 0 1 7 0 0
reduce_and 0 0 36 0 1 fffffffff 0 1
reduce_and 0 0 36 0 1 800000000 0 0
reduce_and 0 0 36 0 1 0 0 0
reduce_and 0 0 36 0 1 1 0 0
reduce_and 0 0 4 0 3 0 0 0
reduce_and 0 0 4 0 3 f 0 1
reduce_and 0 0 4 0 3 5 0 0
reduce_and 0 0 4 0 3 7 0 0
reduce_and 0 0 36 0 3 fffffffff 0 1
reduce_and 0 0 36 0 3 800000000 0 0
reduce_and 0 0 36 0 3 0 0 0
reduce_and 0 0 36 0 3 1 0 0
reduce_or 0 0 4 0 1 0 0 0
reduce_or 0 0 4 0 1 f 0 1
reduce_or 0 0 4 0 1 5 0 1
reduce_or 0 0 4 0 1 7 0 1
reduce_or 0 0 36 0 1 fffffffff 0 1
reduce_or 0 0 36 0 1 800000000 0 1
reduce_or 0 0 36 0 1 0 0 0
reduce_or 0 0 36 0 1 1 0 1
reduce_or 0 0 4 0 3 0 0 0
reduce_or 0 0 4 0 3 f 0 1
reduce_or 0 0 4 0 3 5 0 1
reduce_or 0 0 4 0 3 7 0 1
reduce_or 0 0 36 0 3 fffffffff 0 1
reduce_or 0 0 36 0 3 800000000 0 1
reduce_or 0 0 36 0 3 0 0 0
reduce_or 0 0 36 0 3 1 0 1
reduce_xor 0 0 4 0 1 0 0 0
reduce_xor 0 0 4 0 1 f 0 0
reduce_xor 0 0 4 0 1 5 0 0
reduce_xor 0 0 4 0 1 7 0 1
reduce_xor 0 0 36 0 1 fffffffff 0 0
reduce_xor 0 0 36 0 1 800000000 0 1
reduce_xor 0 0 36 0 1 0 0 0
reduce_xor 0 0 36 0 1 1 0 1
reduce_xor 0 0 4 0 3 0 0 0
reduce_xor 0 0 4 0 3 f 0 0
reduce_xor 0 0 4 0 3 5 0 0
reduce_xor 0 0 4 0 3 7 0 1
reduce_xor 0 0 36 0 3 fffffffff 0 0
reduce_xor 0 0 36 0 3 800000000 0 1
reduce_xor 0 0 36 0 3 0 0 0
reduce_xor 0 0 36 0 3 1 0 1
reduce_xnor 0 0 4 0 1 0 0 1
reduce_xnor 0 0 4 0 1 f 0 1
reduce_xnor 0 0 4 0 1 5 0 1
reduce_xnor 0 0 4 0 1 7 0 0
reduce_xnor 0 0 36 0 1 fffffffff 0 1
reduce_xnor 0 0 36 0 1 800000000 0 0
reduce_xnor 0 0 36 0 1 0 0 1
reduce_xnor 0 0 36 0 1 1 0 0
reduce_xnor 0 0 4 0 3 0 0 1
reduce_xnor 0 0 4 0 3 f 0 1
reduce_xnor 0 0 4 0 3 5 0 1
reduce_xnor 0 0 4 0 3 7 0 0
reduce_xnor 0 0 36 0 3 fffffffff 0 1
reduce_xnor 0 0 36 0 3 800000000 0 0
reduce_xnor 0 0 36 0 3 0 0 1
reduce_xnor 0 0 36 0 3 1 0 0
reduce_bool 0 0 4 0 1 0 0 0
reduce_bool 0 0 4 0 1 f 0 1
reduce_bool 0 0 4 0 1 5 0 1
reduce_bool 0 0 4 0 1 7 0 1
reduce_bool 0 0 36 0 1 fffffffff 0 1
reduce_bool 0 0 36 0 1 800000000 0 1
reduce_bool 0 0 36 0 1 0 0 0
reduce_bool 0 0 36 0 1 1 0 1
reduce_bool 0 0 4 0 3 0 0 0
reduce_bool 0 0 4 0 3 f 0 1
reduce_bool 0 0 4 0 3 5 0 1
reduce_bool 0 0 4 0 3 7 0 1
reduce_bool 0 0 36 0 3 fffffffff 0 1
reduce_bool 0 0 36 0 3 800000000 0 1
reduce_bool 0 0 36 0 3 0 0 0
reduce_bool 0 0 36 0 3 1 0 1
logic_not 0 0 4 0 1 0 0 1
logic_not 0 0 4 0 1 f 0 0
logic_not 0 0 4 0 1 5 0 0
logic_not 0 0 4 0 1 7 0 0
logic_not 0 0 36 0 1 fffffffff 0 0
logic_not 0 0 36 0 1 800000000 0 0
logic_not 0 0 36 0 1 0 0 1
logic_not 0 0 36 0 1 1 0 0
logic_not 0 0 4 0 3 0 0 1
logic_not 0 0 4 0 3 f 0 0
logic_not 0 0 4 0 3 5 0 0
logic_not 0 0 4 0 3 7 0 0
logic_not 0 0 36 0 3 fffffffff 0 0
logic_not 0 0 36 0 3 800000000 0 0
logic_not 0 0 36 0 3 0 0 1
logic_not 0 0 36 0 3 1 0 0
`.trim().split('\n').map((l) => {
  const [type, as, bs, aw, bw, yw, a, b, y] = l.split(' ');
  return { type: `$${type}`, as: +as, bs: +bs, aw: +aw, bw: +bw, yw: +yw, a, b, y };
});
const UNARY = new Set(['$not', '$pos', '$neg', '$reduce_and', '$reduce_or', '$reduce_xor', '$reduce_xnor', '$reduce_bool', '$logic_not']);

function oneCell(row) {
  const b = build();
  const A = b.wire('a', row.aw, 'input');
  const conns = { A };
  const params = { A_SIGNED: bin(row.as), A_WIDTH: bin(row.aw), Y_WIDTH: bin(row.yw) };
  if (!UNARY.has(row.type)) {
    conns.B = b.wire('b', row.bw, 'input');
    params.B_SIGNED = bin(row.bs); params.B_WIDTH = bin(row.bw);
  }
  conns.Y = b.wire('y', row.yw, 'output');
  b.cell('dut', row.type, params, conns);
  return b.json();
}
const asBig = (v) => BigInt(v);

for (const wide of [false, true]) {
  test(`${CASES.length} cells of the simlib.v table give the values of simlib.v (${wide ? 'BigInt path' : 'Number path where all ports are 32 bits or fewer'})`, () => {
    const bad = [];
    for (const row of CASES) {
      const ev = new Evaluator(oneCell(row), 'top', { wide });
      ev.poke('a', row.aw > 32 ? hex(row.a) : Number(hex(row.a)));
      if (!UNARY.has(row.type)) ev.poke('b', row.bw > 32 ? hex(row.b) : Number(hex(row.b)));
      ev.settle();
      const got = asBig(ev.read('y'));
      const want = hex(row.y);
      if (got !== want) bad.push(`${row.type} as=${row.as} bs=${row.bs} A[${row.aw}]=${row.a} B[${row.bw}]=${row.b} Y[${row.yw}]: want ${row.y}, got ${got.toString(16)}`);
      if (row.yw <= 32 !== (typeof ev.read('y') === 'number')) bad.push(`${row.type}: y of ${row.yw} bits read back as ${typeof ev.read('y')}`);
    }
    assert.deepEqual(bad.slice(0, 10), [], `${bad.length} of ${CASES.length} differ`);
  });
}

test('the table covers every combinational cell type except $mux and $pmux', () => {
  const seen = new Set(CASES.map((c) => c.type));
  for (const t of ['$not', '$pos', '$neg', '$and', '$or', '$xor', '$xnor', '$add', '$sub', '$mul', '$eq', '$ne', '$lt', '$le', '$gt', '$ge',
    '$logic_not', '$logic_and', '$logic_or', '$reduce_and', '$reduce_or', '$reduce_xor', '$reduce_xnor', '$reduce_bool', '$shl', '$shr', '$sshl', '$sshr']) {
    assert.ok(seen.has(t), t);
  }
});

// ---- $mux, $pmux, constants and bit routing ----------------------------------------------------------------------

test('$mux selects B when S is 1 and A otherwise, on 8 and on 40 bits', () => {
  for (const w of [8, 40]) {
    const b = build();
    b.cell('mx', '$mux', { WIDTH: w }, { A: b.wire('a', w, 'input'), B: b.wire('b', w, 'input'), S: b.wire('s', 1, 'input'), Y: b.wire('y', w, 'output') });
    const ev = new Evaluator(b.json());
    const a = w > 32 ? 0x1234567890n : 0x12; const bb = w > 32 ? 0xfedcba9876n : 0xfe;
    ev.poke('a', a); ev.poke('b', bb);
    ev.poke('s', 0); ev.settle(); assert.equal(ev.read('y'), a);
    ev.poke('s', 1); ev.settle(); assert.equal(ev.read('y'), bb);
  }
});

test('$pmux: no select bit gives A, one gives its slice of B, several give all-x (simlib.v), read as 0', () => {
  // simlib.v under Icarus, WIDTH 4, S_WIDTH 3, A = 1, B = {d, 9, 5}: S=000 -> 1, 010 -> 9, 100 -> d, 110 -> x, 111 -> x
  for (const wide of [false, true]) {
    const b = build();
    b.cell('pm', '$pmux', { WIDTH: 4, S_WIDTH: 3 }, { A: b.wire('a', 4, 'input'), B: b.wire('b', 12, 'input'), S: b.wire('s', 3, 'input'), Y: b.wire('y', 4, 'output') });
    const ev = new Evaluator(b.json(), 'top', { wide });
    ev.poke('a', 1); ev.poke('b', 0xd95);
    const y = (s) => { ev.poke('s', s); ev.settle(); return ev.read('y'); };
    assert.equal(y(0b000), 0x1);
    assert.equal(y(0b001), 0x5);
    assert.equal(y(0b010), 0x9);
    assert.equal(y(0b100), 0xd);
    assert.equal(y(0b110), 0x0, 'several select bits: all-x in simlib.v');
    assert.equal(y(0b011), 0x0);
    assert.equal(y(0b111), 0x0);
  }
});

test('operands may mix constants, repeat bits and take them out of order; a slice crosses a 32-bit word of the net store', () => {
  const b = build();
  b.wire('pad', 29); // puts `a` across a word boundary of the packed store
  const a = b.wire('a', 8, 'input');
  const y = b.wire('y', 12, 'output');
  // Y = {a[0], '1', a[7], a[7], 'x', a[3:0], 'z', 1'b1, 1'b0}: bits written LSB first
  b.cell('buf', '$pos', { A_SIGNED: 0, A_WIDTH: 12, Y_WIDTH: 12 }, { A: ['0', '1', 'x', a[0], a[1], a[2], a[3], 'z', a[7], a[7], '1', a[0]], Y: y });
  const ev = new Evaluator(b.json());
  ev.poke('a', 0b1000_1011);
  ev.settle();
  // worked by hand, LSB first: 0, 1, x->0, a[0..3] = 1,1,0,1, z->0, a[7] = 1, a[7] = 1, 1, a[0] = 1 -> 0b1111_0101_1010
  assert.equal(ev.read('y'), 0xf5a);
});

// ---- registers ---------------------------------------------------------------------------------------------------

test('a register with feedback counts and wraps; reset is synchronous logic in front of D', () => {
  const b = build();
  const clk = b.wire('clk', 1, 'input'); const rst = b.wire('rst', 1, 'input');
  const q = b.wire('q', 4, 'output'); const inc = b.wire('inc', 4); const d = b.wire('d', 4);
  b.cell('add', '$add', { A_SIGNED: 0, B_SIGNED: 0, A_WIDTH: 4, B_WIDTH: 4, Y_WIDTH: 4 }, { A: q, B: ['1', '0', '0', '0'], Y: inc });
  b.cell('rmux', '$mux', { WIDTH: 4 }, { A: inc, B: ['0', '0', '0', '0'], S: rst, Y: d });
  b.cell('reg', '$dff', { WIDTH: 4, CLK_POLARITY: 1 }, { CLK: clk, D: d, Q: q });
  const ev = compile(b.json());
  assert.equal(ev.clockSignal, 'clk');
  assert.equal(ev.read('q'), 0);
  for (let i = 1; i <= 20; i++) { ev.clock(); assert.equal(ev.read('q'), i % 16, `after ${i} edges`); }
  ev.poke('rst', 1); ev.clock();
  assert.equal(ev.read('q'), 0);
  assert.equal(ev.read('inc'), 1, 'logic settles after the edge');
  ev.poke('rst', 0); ev.clock(); ev.clock();
  assert.equal(ev.read('q'), 2);
});

test('two flip-flops that swap values update simultaneously; a net `init` attribute sets the starting value', () => {
  const b = build();
  const clk = b.wire('clk', 1, 'input');
  const x = b.wire('x', 8, 'output', { init: bin(0x12, 8) });
  const y = b.wire('y', 8, 'output', { init: bin(0x34, 8) });
  b.cell('rx', '$dff', { WIDTH: 8, CLK_POLARITY: 1 }, { CLK: clk, D: y, Q: x });
  b.cell('ry', '$dff', { WIDTH: 8, CLK_POLARITY: 1 }, { CLK: clk, D: x, Q: y });
  const ev = new Evaluator(b.json());
  assert.deepEqual([ev.read('x'), ev.read('y')], [0x12, 0x34]);
  ev.clock();
  assert.deepEqual([ev.read('x'), ev.read('y')], [0x34, 0x12]);
  ev.clock();
  assert.deepEqual([ev.read('x'), ev.read('y')], [0x12, 0x34]);
});

test('a 40-bit register reads as a BigInt, a 32-bit one as a Number', () => {
  const b = build();
  const clk = b.wire('clk', 1, 'input');
  const d = b.wire('d', 40, 'input'); const q = b.wire('q', 40, 'output');
  const d2 = b.wire('d2', 32, 'input'); const q2 = b.wire('q2', 32, 'output');
  b.cell('r40', '$dff', { WIDTH: 40, CLK_POLARITY: 1 }, { CLK: clk, D: d, Q: q });
  b.cell('r32', '$dff', { WIDTH: 32, CLK_POLARITY: 1 }, { CLK: clk, D: d2, Q: q2 });
  const ev = new Evaluator(b.json());
  ev.poke('d', 0xfedcba9876n); ev.poke('d2', 0xfedcba98);
  ev.clock();
  assert.equal(ev.read('q'), 0xfedcba9876n);
  assert.equal(ev.read('q2'), 0xfedcba98);
  assert.equal(typeof ev.read('q2'), 'number');
  assert.deepEqual(ev.signals().filter((s) => /^q/.test(s.name)), [{ name: 'q', width: 40 }, { name: 'q2', width: 32 }]);
  ev.poke('d', 2n ** 45n + 5n); // cut to the width of the port
  ev.settle();
  ev.clock();
  assert.equal(ev.read('q'), 5n);
});

// ---- memories ----------------------------------------------------------------------------------------------------

function memNetlist({ init = 0x44332211, wrPorts = 1 } = {}) {
  const b = build();
  const clk = b.wire('clk', 1, 'input');
  const raddr = b.wire('raddr', 4, 'input'); const rdata = b.wire('rdata', 8, 'output');
  const waddr = b.wire('waddr', 4 * wrPorts, 'input'); const wdata = b.wire('wdata', 8 * wrPorts, 'input'); const wen = b.wire('wen', 8 * wrPorts, 'input');
  b.cell('m', '$mem_v2', {
    MEMID: '\\ram', SIZE: 4, OFFSET: 8, ABITS: 4, WIDTH: 8, INIT: init, RD_PORTS: 1, WR_PORTS: wrPorts,
    RD_CLK_ENABLE: '0', RD_CLK_POLARITY: '0', RD_TRANSPARENCY_MASK: '0', RD_COLLISION_X_MASK: '0',
    WR_CLK_ENABLE: bin((1 << wrPorts) - 1, wrPorts), WR_CLK_POLARITY: bin((1 << wrPorts) - 1, wrPorts), WR_PRIORITY_MASK: '0',
  }, {
    RD_CLK: ['x'], RD_EN: ['1'], RD_ARST: ['0'], RD_SRST: ['0'], RD_ADDR: raddr, RD_DATA: rdata,
    WR_CLK: wrPorts === 1 ? clk : [clk[0], clk[0]], WR_EN: wen, WR_ADDR: waddr, WR_DATA: wdata,
  });
  return b.json();
}

test('a memory with OFFSET 8: asynchronous read, out-of-range reads 0, partial write enable, INIT as number or bit string', () => {
  // simlib.v under Icarus, SIZE 4, OFFSET 8, INIT 32'h44332211: address 8 -> 11, 9 -> 22, 11 -> 44, 4 and 12 -> x (read as 0);
  // writing 3c to address 9 with enable 0f gives 2c
  for (const init of [0x44332211, bin(0x44332211)]) {
    const ev = new Evaluator(memNetlist({ init }));
    const rd = (a) => { ev.poke('raddr', a); ev.settle(); return ev.read('rdata'); };
    assert.deepEqual([8, 9, 10, 11].map(rd), [0x11, 0x22, 0x33, 0x44]);
    assert.equal(rd(4), 0); assert.equal(rd(12), 0); assert.equal(rd(7), 0);
    ev.poke('raddr', 9); ev.poke('waddr', 9); ev.poke('wdata', 0x3c); ev.poke('wen', 0x0f);
    ev.settle();
    assert.equal(ev.read('rdata'), 0x22, 'a write takes effect at the edge, not before');
    ev.clock();
    assert.equal(ev.read('rdata'), 0x2c, 'the asynchronous read sees the new word after the edge');
    ev.poke('wen', 0xf0); ev.poke('wdata', 0xa5); ev.clock();
    assert.equal(ev.read('rdata'), 0xac);
    ev.poke('wen', 0); ev.poke('wdata', 0xff); ev.clock();
    assert.equal(ev.read('rdata'), 0xac, 'enable 0: no write');
    ev.poke('waddr', 12); ev.poke('wen', 0xff); ev.clock(); // outside the memory: ignored
    ev.poke('waddr', 4); ev.clock();
    assert.deepEqual([8, 9, 10, 11].map(rd), [0x11, 0xac, 0x33, 0x44]);
  }
});

test('an INIT with x bits reads as 0 in those bits', () => {
  const ev = new Evaluator(memNetlist({ init: '01000100' + '00110011' + 'xxxx0010' + '00010001' }));
  ev.poke('raddr', 9); ev.settle();
  assert.equal(ev.read('rdata'), 0x02);
  assert.equal(ev.memories.get('ram').get(3), 0x44);
});

test('memories: handles, word index versus address, set, fill, errors', () => {
  const ev = new Evaluator(memNetlist());
  const m = ev.memories.get('ram');
  assert.deepEqual({ name: m.name, width: m.width, size: m.size, offset: m.offset }, { name: 'ram', width: 8, size: 4, offset: 8 });
  assert.equal(m.get(0), 0x11); assert.equal(m.get(3), 0x44);
  m.set(2, 0x1ff); // cut to the width
  assert.equal(m.get(2), 0xff);
  ev.poke('raddr', 10); ev.settle();
  assert.equal(ev.read('rdata'), 0xff, 'index 2 is address 10 (offset 8)');
  m.fill(0x5a); ev.settle();
  assert.deepEqual([0, 1, 2, 3].map((i) => m.get(i)), [0x5a, 0x5a, 0x5a, 0x5a]);
  assert.equal(ev.read('rdata'), 0x5a);
  assert.throws(() => m.get(4), RangeError);
  assert.throws(() => m.set(-1, 0), RangeError);
  assert.equal(ev.memories.size, 1);
  assert.equal(ev.info.memories[0].name, 'ram');
});

test('two write ports: the later port wins on the same word, per bit', () => {
  const ev = new Evaluator(memNetlist({ wrPorts: 2 }));
  // port 0 writes ff, port 1 writes 00 with enable 0f, both to address 10: simlib.v applies ports in order -> f0
  ev.poke('waddr', 0xaa); ev.poke('wdata', 0x00ff); ev.poke('wen', 0x0fff);
  ev.clock();
  assert.equal(ev.memories.get('ram').get(2), 0xf0);
});

// ---- snapshot, restore, API --------------------------------------------------------------------------------------

function machine() {
  const b = build();
  const clk = b.wire('clk', 1, 'input'); const step = b.wire('step', 8, 'input');
  const q = b.wire('q', 8, 'output'); const d = b.wire('d', 8);
  const waddr = b.wire('waddr', 4, 'input');
  b.cell('add', '$add', { A_SIGNED: 0, B_SIGNED: 0, A_WIDTH: 8, B_WIDTH: 8, Y_WIDTH: 8 }, { A: q, B: step, Y: d });
  b.cell('reg', '$dff', { WIDTH: 8, CLK_POLARITY: 1 }, { CLK: clk, D: d, Q: q });
  const rdata = b.wire('rdata', 8, 'output');
  b.cell('m', '$mem_v2', {
    MEMID: '\\log', SIZE: 4, OFFSET: 0, ABITS: 4, WIDTH: 8, INIT: 'x', RD_PORTS: 1, WR_PORTS: 1, RD_CLK_ENABLE: '0', RD_CLK_POLARITY: '0',
    WR_CLK_ENABLE: '1', WR_CLK_POLARITY: '1',
  }, { RD_CLK: ['x'], RD_EN: ['1'], RD_ARST: ['0'], RD_SRST: ['0'], RD_ADDR: waddr, RD_DATA: rdata, WR_CLK: clk, WR_EN: ['1', '1', '1', '1', '1', '1', '1', '1'], WR_ADDR: waddr, WR_DATA: q });
  return b.json();
}
const everything = (ev) => Object.fromEntries(ev.signals().map((s) => [s.name, ev.read(s.name)]));

test('snapshot is plain data a structured clone carries; restore then settle reproduces every signal and the memory', () => {
  const ev = new Evaluator(machine());
  ev.poke('step', 3);
  for (let i = 0; i < 4; i++) { ev.poke('waddr', i); ev.settle(); ev.clock(); }
  const at = everything(ev); const mem = [0, 1, 2, 3].map((i) => ev.memories.get('log').get(i));
  const snap = ev.snapshot();
  const clone = structuredClone(snap);
  ev.poke('step', 7); ev.poke('waddr', 2);
  for (let i = 0; i < 5; i++) ev.clock();
  assert.notDeepEqual(everything(ev), at);
  ev.restore(clone);
  ev.settle();
  assert.deepEqual(everything(ev), at);
  assert.deepEqual([0, 1, 2, 3].map((i) => ev.memories.get('log').get(i)), mem);
  // and the run continues as it would have
  const other = new Evaluator(machine());
  other.restore(snap); other.settle();
  ev.clock(); other.clock();
  assert.deepEqual(everything(ev), everything(other));
  // a snapshot is a copy, not a view
  const snap2 = ev.snapshot(); ev.clock(); ev.clock();
  assert.notDeepEqual(ev.snapshot(), snap2);
});

test('restore refuses a snapshot of another netlist', () => {
  const ev = new Evaluator(machine());
  const b = build();
  const clk = b.wire('clk', 1, 'input');
  b.cell('reg', '$dff', { WIDTH: 1, CLK_POLARITY: 1 }, { CLK: clk, D: b.wire('d', 1, 'input'), Q: b.wire('q', 1, 'output') });
  const small = new Evaluator(b.json());
  assert.throws(() => ev.restore(small.snapshot()), /does not belong/);
  assert.throws(() => ev.restore({}), /does not belong/);
});

test('the same netlist and inputs always give the same state (deterministic)', () => {
  const run = () => { const ev = new Evaluator(machine()); ev.poke('step', 5); for (let i = 0; i < 50; i++) { ev.poke('waddr', i & 3); ev.clock(); } return ev.snapshot(); };
  assert.deepEqual(run(), run());
});

test('poke accepts only inputs; read only known names; signals and inputs list the named nets', () => {
  const ev = new Evaluator(machine());
  assert.throws(() => ev.poke('q', 1), /not an input/);
  assert.throws(() => ev.poke('step', 1.5), TypeError);
  assert.throws(() => ev.read('nope'), /No signal named "nope"/);
  assert.deepEqual(ev.inputs().map((i) => `${i.name}:${i.width}`), ['clk:1', 'step:8', 'waddr:4']);
  assert.deepEqual(ev.signals().map((s) => s.name).sort(), ['clk', 'd', 'q', 'rdata', 'step', 'waddr']);
  ev.poke('step', 0x1ff); // cut to 8 bits
  assert.equal(ev.read('step'), 0xff);
  ev.poke('step', -1);
  assert.equal(ev.read('step'), 0xff);
  ev.poke('step', 0x105n);
  assert.equal(ev.read('step'), 0x05);
});

test('clock() settles first when an input changed since the last settle', () => {
  const ev = new Evaluator(machine());
  ev.poke('step', 2);
  ev.clock(); // no settle() in between: D = q + step must already use step = 2
  assert.equal(ev.read('q'), 2);
});

test('an error-level problem stops construction with the validation message; warnings are kept', () => {
  const b = build();
  b.cell('bad', '$adff', { WIDTH: 1 }, { Q: b.wire('q', 1) });
  assert.throws(() => new Evaluator(b.json()), (e) => /\$adff/.test(e.message) && e.problems[0].code === 'unknown-cell');
  const w = build();
  w.cell('add', '$add', { A_SIGNED: 0, B_SIGNED: 0, A_WIDTH: 1, B_WIDTH: 1, Y_WIDTH: 1 }, { A: w.wire('a', 1, 'input'), B: w.wire('float', 1), Y: w.wire('y', 1, 'output') });
  const ev = new Evaluator(w.json());
  assert.equal(ev.warnings.length, 1);
  assert.equal(ev.warnings[0].code, 'undriven-input');
  ev.poke('a', 1); ev.settle();
  assert.equal(ev.read('y'), 1, 'an undriven bit reads as 0');
});
