// hdl-emit-sv.test.mjs -- the SystemVerilog emitter (src/hdl/emit-sv.js) needs no tool for these checks (HDL Design Studio
// roadmap §9.2 step 3): the output is deterministic; every component of the design is an instance with its id; every net of
// the design is declared with its width; the text uses only the documented subset (no delay, no `initial` outside memory
// initialisation, no `always @`); every file carries the header lines; a one-component design of every library type emits.
// What the text DOES is checked in test/hdl-emit-yosys.test.mjs and test/hdl-emit-icarus.test.mjs.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LIBRARY } from '../src/hdl/library.js';
import { emitSystemVerilog } from '../src/hdl/emit-sv.js';
import { DESIGN, withTables, tinyDesigns } from './hdl-emit-helpers.mjs';

const EMITTED = emitSystemVerilog(DESIGN, LIBRARY);
const COPYRIGHT = '// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.';
const stripComments = (s) => s.split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n');
const topText = EMITTED.files.find((f) => f.name === `${EMITTED.top}.sv`).text;
const rangeOf = (w) => (w === 1 ? '' : `\\[${w - 1}:0\\] `);

test('the top module is named after the design and is the last file', () => {
  assert.equal(EMITTED.top, 'riscv_single');
  assert.equal(EMITTED.files.at(-1).name, 'riscv_single.sv');
  assert.match(topText, /^module riscv_single #\($/m);
});

test('the output is deterministic: same bytes on every run, and for a design whose keys are written in another order', () => {
  const a = JSON.stringify(EMITTED);
  assert.equal(JSON.stringify(emitSystemVerilog(JSON.parse(JSON.stringify(DESIGN)), LIBRARY)), a);
  const shuffle = (v) => (Array.isArray(v) ? v.map(shuffle) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).reverse().map((k) => [k, shuffle(v[k])])) : v);
  assert.equal(JSON.stringify(emitSystemVerilog(shuffle(DESIGN), LIBRARY)), a);
  assert.ok(!/\d{4}-\d\d-\d\d|\d\d:\d\d:\d\d/.test(EMITTED.files.map((f) => f.text).join('\n')), 'no date or time in the text');
});

test('every component of the design is an instance named u_<id>, with a `// component: <id>` line above it', (t) => {
  for (const c of DESIGN.hardware.components) {
    const re = new RegExp(`^  // component: ${c.id}\\n  mavilera_\\w+ (?:#\\(\\n(?:    \\.\\w+\\([^\\n]*\\),?\\n)+  \\) )?u_${c.id} \\(\\n`, 'm');
    assert.ok(re.test(topText), `component ${c.id}`);
  }
  const n = (topText.match(/^  \/\/ component: /gm) ?? []).length;
  assert.equal(n, DESIGN.hardware.components.length);
  t.diagnostic(`${n} instances in ${topText.split('\n').length - 1} lines`);
});

test('every net of the design is declared with its width: inputs as ports, the others inside the top module', () => {
  assert.equal(DESIGN.hardware.nets.length, 45);
  for (const n of DESIGN.hardware.nets) {
    const re = n.input
      ? new RegExp(`^  input logic ${rangeOf(n.width)}?${n.name}[,\\n]`, 'm')
      : new RegExp(`^  logic +${n.width === 1 ? '' : `\\[${n.width - 1}:0\\] +`}${n.name};$`, 'm');
    assert.ok(re.test(topText), `net ${n.name} (${n.width} bits)`);
  }
  // each port of an instance names a design net, with the net's own name
  const names = new Set(DESIGN.hardware.nets.map((n) => n.name));
  for (const m of topText.matchAll(/^    \.(\w+)\((\w*)\),?$/gm)) {
    if (m[2] && !m[1].match(/^[A-Z_0-9]+$/)) assert.ok(names.has(m[2]) || m[2].endsWith('_INIT_FILE') || m[2].startsWith("1'"), `${m[1]}(${m[2]})`);
  }
});

test('one module per component type used, each in its own file, and every module that the top module instantiates exists', () => {
  const files = new Map(EMITTED.files.map((f) => [f.name, f.text]));
  for (const f of EMITTED.files) assert.match(f.text, new RegExp(`^module ${f.name.replace(/\.sv$/, '')} `, 'm'));
  const used = new Set([...topText.matchAll(/^  (mavilera_\w+) (?:#\(|u_)/gm)].map((m) => m[1]));
  for (const m of used) assert.ok(files.has(`${m}.sv`), m);
  assert.equal(used.size, EMITTED.files.length - 1, 'every library module is instantiated');
  assert.deepEqual(EMITTED.files.slice(0, -1).map((f) => f.name), EMITTED.files.slice(0, -1).map((f) => f.name).sort(), 'modules sorted by name');
});

test('only the documented subset: no delay, no `always @`, no `initial` outside memory initialisation, no mixed assignment styles', () => {
  for (const f of EMITTED.files) {
    const code = stripComments(f.text);
    assert.ok(!/#\s*\d/.test(code) && !/#\s*\(\s*\d/.test(code), `${f.name}: a delay`);
    assert.ok(!/always\s*@/.test(code), `${f.name}: always @`);
    assert.ok(!/\balways_latch\b|\bwire\b|\breg\b|\bgenerate\b|\bunique\b|\bpriority\b/.test(code), `${f.name}: a construct outside the subset`);
    const memory = /^mavilera_(register_file|instruction_memory|data_memory)\.sv$/.test(f.name);
    const initials = code.match(/\binitial\b/g) ?? [];
    if (!memory) assert.equal(initials.length, 0, `${f.name}: initial`);
    else for (const m of code.matchAll(/\binitial\b([^\n]*)\n([^\n]*)/g)) assert.match(`${m[1]}\n${m[2]}`, /\$readmemh|begin\s*\n\s*for \(int i = 0; i < WORDS; i\+\+\) \w+\[i\] = '0;/, `${f.name}: an initial that does not initialise a memory`);
    // always_comb blocks assign with =, always_ff blocks with <=
    for (const b of code.matchAll(/always_comb begin([\s\S]*?)\n  end\n/g)) assert.ok(!/<=/.test(b[1]), `${f.name}: <= in always_comb`);
    for (const b of code.matchAll(/always_ff @\(posedge clock\)([\s\S]*?)\n  end\n/g)) assert.ok(!/[^<>=!]=[^=]/.test(b[1]), `${f.name}: blocking assignment in always_ff`);
    assert.equal((code.match(/always_ff/g) ?? []).length, (code.match(/always_ff @\(posedge clock\)/g) ?? []).length, `${f.name}: one clock, rising edge`);
  }
});

test('every file starts with a description and carries the generated-by line and the copyright line', () => {
  for (const f of EMITTED.files) {
    const lines = f.text.split('\n');
    assert.match(lines[0], /^\/\/ \w+: .+\.$/, `${f.name}: what it is`);
    assert.equal(lines[1], '// This file was generated by MAVILERA from design riscv_single; do not edit by hand: edit the design.');
    assert.equal(lines[2], COPYRIGHT);
    assert.ok(f.text.endsWith('endmodule\n'));
    assert.ok(!f.text.includes('\r') && !/[ \t]+\n/.test(f.text), `${f.name}: no carriage returns, no trailing spaces`);
  }
});

test('a table\'s don\'t-care is written as 0 with a comment, once per module that has one; every table-driven module names its table key', () => {
  const t = new Map(EMITTED.files.map((f) => [f.name, f.text]));
  for (const [file, key, dontCare] of [['mavilera_table_decoder_main_decoder.sv', 'main_decoder', true], ['mavilera_table_decoder_alu_decoder.sv', 'alu_decoder', false], ['mavilera_table_decoder_branch_cond.sv', 'branch_cond', false], ['mavilera_alu_alu_ops.sv', 'alu_ops', false], ['mavilera_immediate_generator_imm_sel.sv', 'imm_sel', false]]) {
    const text = t.get(file);
    assert.ok(text.includes(`table "${key}"`), `${file} names ${key}`);
    assert.equal((text.match(/don't-care/g) ?? []).length, dontCare ? 1 : 0, file);
  }
  assert.ok(!/\bx\b|'b[01]*[xX]/.test(stripComments([...t.values()].join('\n'))), 'no x in any literal');
  assert.match(t.get('mavilera_table_decoder_alu_decoder.sv'), /casez/);
  assert.match(t.get('mavilera_table_decoder_main_decoder.sv'), /\bcase \(op\)/);
});

test('the instruction memory takes its contents from $readmemh through a file-name parameter of the top module', () => {
  assert.match(topText, /^  parameter IMEM_INIT_FILE = "program\.hex"$/m);
  assert.match(topText, /\.INIT_FILE\(IMEM_INIT_FILE\)/);
  assert.equal(emitSystemVerilog(DESIGN, LIBRARY, { initFile: 'x/y.hex' }).files.at(-1).text.includes('IMEM_INIT_FILE = "x/y.hex"'), true);
  const imem = EMITTED.files.find((f) => f.name === 'mavilera_instruction_memory.sv').text;
  assert.match(imem, /initial \$readmemh\(INIT_FILE, rom\);/);
});

test('a one-component design of every library type (and its variants) emits, and the module of its type is in the output', () => {
  const types = new Set();
  for (const { label, design } of tinyDesigns()) {
    const r = emitSystemVerilog(design, LIBRARY);
    const top = r.files.at(-1).text;
    assert.match(top, /\/\/ component: c\n/, label);
    assert.match(top, /\bu_c\b/, label);
    assert.ok(r.files.length >= 2, label);
    types.add(design.hardware.components[0].type);
    assert.deepEqual(JSON.parse(JSON.stringify(r)), emitSystemVerilog(design, LIBRARY), `${label}: deterministic`);
  }
  assert.deepEqual([...types].sort(), Object.keys(LIBRARY).sort(), 'every library type has a one-component design');
});

test('refusals: an invalid design, a net named like a keyword, a type with no emitter, an unknown table', () => {
  const bad = JSON.parse(JSON.stringify(DESIGN));
  bad.hardware.components[1].connect.y = 'nowhere';
  assert.throws(() => emitSystemVerilog(bad, LIBRARY), /cannot be emitted/);
  const kw = JSON.parse(JSON.stringify(DESIGN));
  kw.hardware.nets.find((n) => n.name === 'zero1').name = 'wire';
  kw.hardware.components.find((c) => c.id === 'zero1').connect.y = 'wire';
  kw.hardware.components.find((c) => c.id === 'tclr').connect.in0 = 'wire';
  assert.throws(() => emitSystemVerilog(kw, LIBRARY), /keyword/);
  const lib = { ...LIBRARY, adder: { ...LIBRARY.adder, emit: undefined } };
  assert.throws(() => emitSystemVerilog(DESIGN, lib), /no SystemVerilog emitter/);
  assert.throws(() => emitSystemVerilog(withTables(DESIGN, { ...DESIGN.hardware.tables, main_decoder: undefined }), LIBRARY), /cannot be emitted/);
});
