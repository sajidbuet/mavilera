// hdl-ds3-emit.test.mjs -- optional: the unified memory (DS-3 step 0, HDL Design Studio roadmap §9.4) filled from a program image.
// The emitted SystemVerilog of a one-component design starts from `$readmemh` of the file `program.hex` (a parameter of the top
// module); the image is a shipped example or template assembled for the chapter 7 profile and loaded as the model memory loads it (WordMemory,
// every segment, code and data in one array). Through native Yosys (read_verilog; hierarchy; proc; flatten; memory_collect; the
// netlist of that elaboration, run by src/hdl/evaluator.js) the memory holds the image the moment the evaluator is built, word by
// word (the file's initial values reach the netlist's memory); under Icarus Verilog (iverilog -g2012 -Wall, vvp) every word reads back
// as the image through the read port, then byte, halfword and word stores (the strobe form of sb, sh, sw, as WordMemory does them)
// change the words as WordMemory changes them. Skipped, saying why, without the tool. It shows the emitted RTL's initial contents and
// store behaviour on that image; it says nothing about the book's RTL and is not the verification record of spec §15.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

import { Evaluator } from '../src/hdl/evaluator.js';
import { LIBRARY } from '../src/hdl/library.js';
import { lower } from '../src/hdl/lower.js';
import { emitSystemVerilog } from '../src/hdl/emit-sv.js';
import { WordMemory } from '../src/core/memory.js';
import { ch07Images, findTool, tinyDesign, xorshift } from './hdl-emit-helpers.mjs';

const yosys = findTool('yosys');
const iverilog = findTool('iverilog');
const vvp = findTool('vvp');
const WORK = mkdtempSync(join(tmpdir(), 'mavilera-ds3-emit-'));
after(() => rmSync(WORK, { recursive: true, force: true }));

// the program image: the first shipped example or template for the Chapter 7 processor that has both code and data in its one array
const picked = ch07Images().find((p) => p.code && p.data);
const WORDS = picked.words;
const hex = `${WORDS.map((w) => w.toString(16).padStart(8, '0')).join('\n')}\n`;
const { design } = tinyDesign('unified_memory', { addrWidth: 10, width: 32, words: 256, byteEnable: true }, 'unified_image');

function emitTo(dir) {
  mkdirSync(dir, { recursive: true });
  const emitted = emitSystemVerilog(design, LIBRARY);
  for (const f of emitted.files) writeFileSync(join(dir, f.name), f.text);
  writeFileSync(join(dir, 'program.hex'), hex);
  return emitted;
}

test('the image is a program with code and data in one array (a sanity check of the fixture)', (t) => {
  assert.ok(WORDS.some((w) => w !== 0));
  assert.ok(picked.code && picked.data, 'code and data');
  t.diagnostic(`image from ${picked.label}: ${WORDS.filter((w) => w !== 0).length} non-zero words of 256`);
});

test('Yosys: the elaborated emitted memory starts from the image of program.hex, word by word', { skip: yosys ? false : 'native Yosys not found' }, (t) => {
  const dir = join(WORK, 'yosys');
  const emitted = emitTo(dir);
  const names = emitted.files.map((f) => f.name);
  writeFileSync(join(dir, 'elab.ys'), `read_verilog -sv ${names.join(' ')}\nhierarchy -check -top ${emitted.top}\nproc\nflatten\nmemory_collect\nasync2sync\ndffunmap\nwrite_json n.json\n`);
  const r = spawnSync(yosys.exe, ['-q', '-s', 'elab.ys'], { cwd: dir, env: yosys.env, encoding: 'utf8', timeout: 180000 });
  assert.equal(r.status, 0, (r.stderr || r.stdout).slice(0, 1000));
  assert.equal(r.stderr, '', 'no warning from Yosys');
  const ev = new Evaluator(JSON.parse(readFileSync(join(dir, 'n.json'), 'utf8')), emitted.top);
  const [mem] = [...ev.memories.values()];
  assert.equal(mem.size, 256);
  const bad = [];
  for (let i = 0; i < 256; i++) if (mem.get(i) !== WORDS[i]) bad.push(`word ${i}: ${mem.get(i).toString(16)} want ${WORDS[i].toString(16)}`);
  assert.deepEqual(bad.slice(0, 5), []);
  // the lowered netlist, loaded through Evaluator.memories, and the emitted RTL agree on stores and reads from that image
  const evL = new Evaluator(lower(design, LIBRARY));
  const memL = evL.memories.get('c');
  WORDS.forEach((w, i) => memL.set(i, w));
  const rnd = xorshift(0x7a11ed);
  const poke = (n, v) => { ev.poke(n, v); evL.poke(n, v); };
  poke('clk', 0); poke('reset', 0);
  let compared = 0;
  for (let k = 0; k < 600; k++) {
    poke('i_addr', rnd() & 0x3ff); poke('i_wdata', rnd()); poke('i_we', rnd() % 2); poke('i_be', rnd() % 16);
    ev.settle(); evL.settle();
    assert.equal(ev.read('o_rdata'), evL.read('o_rdata'), `step ${k}`); compared++;
    ev.clock(); evL.clock();
    assert.equal(ev.read('o_rdata'), evL.read('o_rdata'), `step ${k} after the edge`); compared++;
  }
  for (let i = 0; i < 256; i++) assert.equal(mem.get(i), memL.get(i), `word ${i} at the end`);
  t.diagnostic(`${256} image words, ${compared} read values compared after 600 random stores`);
});

test('Icarus: the emitted memory reads back the image, and sb, sh and sw stores change it as WordMemory does', { skip: !iverilog ? 'iverilog not found' : !vvp ? 'vvp not found' : false }, (t) => {
  const dir = join(WORK, 'icarus');
  const emitted = emitTo(dir);
  const model = new WordMemory(256);
  model.words.set(WORDS);
  const rnd = xorshift(0xbadc0de);
  const stores = [];
  for (let k = 0; k < 300; k++) {
    const size = [1, 2, 4][rnd() % 3];
    const addr = (rnd() & 0x3ff) & ~(size - 1);
    const value = rnd() >>> 0; const sh = 8 * (addr & 3);
    stores.push({ addr, size, value: size === 4 ? value : value & (size === 1 ? 0xff : 0xffff), be: size === 4 ? 0xf : ((1 << size) - 1) << (addr & 3), lane: size === 4 ? value : ((value & (size === 1 ? 0xff : 0xffff)) << sh) >>> 0 });
  }
  const tb = [
    'module tb;', "  logic clk = 1'b0;", "  logic reset = 1'b0;", '  logic [9:0] i_addr;', '  logic [31:0] i_wdata;', "  logic i_we = 1'b0;", '  logic [3:0] i_be = 4\'h0;',
    `  ${emitted.top} dut (.clk(clk), .reset(reset), .i_addr(i_addr), .i_wdata(i_wdata), .i_we(i_we), .i_be(i_be));`,
    '  integer i;', '  initial begin',
    '    for (i = 0; i < 256; i = i + 1) begin i_addr = 4 * i; #1 $display("R %h", dut.o_rdata); end',
    ...stores.flatMap((s) => [
      `    i_addr = 10'h${s.addr.toString(16)}; i_wdata = 32'h${s.lane.toString(16)}; i_be = 4'h${s.be.toString(16)}; i_we = 1'b1; #1 clk = 1'b1; #1 clk = 1'b0; i_we = 1'b0; #1;`,
      `    i_addr = 10'h${(s.addr & ~3).toString(16)}; #1 $display("S %h", dut.o_rdata);`,
    ]),
    '    $finish;', '  end', 'endmodule',
  ].join('\n');
  writeFileSync(join(dir, 'tb.sv'), `${tb}\n`);
  const c = spawnSync(iverilog.exe, ['-g2012', '-Wall', '-s', 'tb', '-o', 'sim.vvp', ...emitted.files.map((f) => f.name), 'tb.sv'], { cwd: dir, env: iverilog.env, encoding: 'utf8' });
  const messages = `${c.stdout}${c.stderr}`.split(/\r?\n/).filter(Boolean);
  assert.equal(c.status, 0, messages.join('\n'));
  assert.deepEqual(messages, []);
  const r = spawnSync(vvp.exe, ['sim.vvp'], { cwd: dir, env: vvp.env, encoding: 'utf8', maxBuffer: 1 << 26 });
  assert.equal(r.status, 0, (r.stderr || r.stdout).slice(0, 500));
  const lines = r.stdout.split(/\r?\n/);
  const reads = lines.filter((l) => l.startsWith('R ')).map((l) => l.slice(2));
  const after = lines.filter((l) => l.startsWith('S ')).map((l) => l.slice(2));
  assert.equal(reads.length, 256); assert.equal(after.length, stores.length);
  reads.forEach((x, i) => assert.equal(x, WORDS[i].toString(16).padStart(8, '0'), `image word ${i}`));
  stores.forEach((s, k) => {
    model.write(s.addr, s.size, s.value);
    assert.equal(after[k], model.words[(s.addr >>> 2) & 255].toString(16).padStart(8, '0'), `store ${k} (${['', 'sb', 'sh', '', 'sw'][s.size]} at ${s.addr})`);
  });
  t.diagnostic(`256 image words read back, ${stores.length} stores compared with WordMemory`);
});
