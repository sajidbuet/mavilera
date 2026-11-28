// hdl-ds3b-library.test.mjs -- DS-3b step 1 (HDL Design Studio roadmap §9.5): the library parts of the application's own RV32IM
// pipelined processor, each lowered alone and run by the netlist evaluator against references that do not come from the library:
// the byte strobe of `data_memory` (`byteEnable: true`, a model of byte, halfword and word writes, and WordMemory), `store_align`
// (the byte lanes and the strobe of sb, sh and sw), `load_extend` (lb, lh, lw, lbu, lhu) and `align_check` (the rule `addr % size`),
// each exhaustive over the address low bits, the size or funct3 and the enable, with data words that include the sign boundaries,
// against references written here from the RISC-V rules, and, for a representative subset, against the instruction-level
// simulator (src/core/iss.js, profile `rv32im`) running the same loads and stores. Also: `data_memory` without the option is
// unchanged (its ports, its lowering and the SystemVerilog of the five shipped processor designs, SHA-256 recorded from the files
// emitted at commit 87ec14c, before this step), and the profile `rv32im` (assembled and run, and not offered by the application).
// The comparisons with the emitted SystemVerilog (Icarus, Yosys) are in hdl-emit-icarus-tiny.test.mjs and hdl-emit-yosys.test.mjs,
// which take the same one-component designs from hdl-emit-helpers.mjs. Simulation only: nothing here is evidence about hardware.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import { LIBRARY } from '../src/hdl/library.js';
import { lower } from '../src/hdl/lower.js';
import { validateDesign } from '../src/hdl/design.js';
import { validate, CELL_TYPES, SEQUENTIAL_TYPES } from '../src/hdl/netlist.js';
import { Evaluator } from '../src/hdl/evaluator.js';
import { emitSystemVerilog } from '../src/hdl/emit-sv.js';
import { assemble } from '../src/asm/assembler.js';
import { WordMemory } from '../src/core/memory.js';
import { Hart } from '../src/core/iss.js';
import { PROFILES } from '../src/core/profiles.js';
import { descriptor } from '../src/arch/riscv/index.js';
import { DESIGN, tinyDesign, xorshift, LANE_POOL } from './hdl-emit-helpers.mjs';
import { shippedDesign } from './design-files-helpers.mjs';

/** One component alone, lowered and run by the evaluator (as test/hdl-ds3-library.test.mjs). */
function alone(type, params = {}, label = type) {
  const { design } = tinyDesign(type, params, label);
  assert.deepEqual(validateDesign(design, LIBRARY).filter((p) => p.severity === 'error'), [], `${type} alone is a valid design`);
  const netlist = lower(design, LIBRARY);
  assert.deepEqual(validate(netlist), [], `${type} alone lowers to a valid netlist`);
  const allowed = new Set([...CELL_TYPES, ...SEQUENTIAL_TYPES]);
  const mod = Object.values(netlist.modules)[0];
  for (const c of Object.values(mod.cells)) assert.ok(allowed.has(c.type), `${type}: cell type ${c.type}`);
  const ev = new Evaluator(netlist);
  const set = (o) => { for (const [k, v] of Object.entries(o)) ev.poke(k === 'reset' ? 'reset' : `i_${k}`, v); ev.settle(); };
  return { ev, set, edge: () => ev.clock(), read: (n) => ev.read(`o_${n}`), design, netlist, cells: mod.cells };
}

// ---- references, written from the RISC-V rules (little-endian; a store writes the bytes of its size; lb and lh sign-extend) ------------------

/** Bytes of an access by its size code (store_align, align_check: 00 byte, 01 halfword, 10 word; the code 11 is no access size and is a word here). */
const bytesOfSize = (size) => (size === 0 ? 1 : size === 1 ? 2 : 4);
/** The lanes and the datum of a store of `bytesOfSize(size)` bytes at the byte offset `off` of a word (an unaligned one takes the aligned address below it). */
function refStore(data, off, size, en) {
  const n = bytesOfSize(size);
  const at = off - (off % n);
  let be = 0; let wdata = 0;
  for (let k = 0; k < n; k++) { be |= 1 << (at + k); wdata |= ((data >>> (8 * k)) & 0xff) << (8 * (at + k)); }
  return { wdata: wdata >>> 0, be: en ? be : 0 };
}
/** What lb, lh, lw, lbu or lhu (funct3) gives for the word `word` at the byte offset `off`; funct3 011, 110 and 111 are no load and give the word. */
function refLoad(word, off, f3) {
  const n = f3 & 2 ? 4 : f3 & 1 ? 2 : 1;
  if (n === 4) return word >>> 0;
  const at = off - (off % n);
  const raw = (word >>> (8 * at)) & (n === 1 ? 0xff : 0xffff);
  return ((f3 & 4 ? raw : (raw << (32 - 8 * n)) >> (32 - 8 * n)) >>> 0);
}
const refMisaligned = (off, size, en) => (en && off % bytesOfSize(size) !== 0 ? 1 : 0);
/** The word after a store whose lanes `be` take the bytes of `wdata`. */
const merge = (old, wdata, be) => { let w = old; for (let l = 0; l < 4; l++) if ((be >> l) & 1) w = (w & ~(0xff << (8 * l))) | (wdata & (0xff << (8 * l))); return w >>> 0; };

const hex = (v) => (v >>> 0).toString(16).padStart(8, '0');

// ---- store_align ------------------------------------------------------------------------------------------------------------------------

test('store_align: wdata and be equal the RISC-V store rule for every datum, offset (0-3), size code (0-3) and enable', () => {
  const a = alone('store_align');
  let n = 0;
  for (const data of LANE_POOL) for (let off = 0; off < 4; off++) for (let size = 0; size < 4; size++) for (let en = 0; en < 2; en++) {
    a.set({ data, offset: off, size, en });
    const want = refStore(data, off, size, en);
    assert.equal(a.read('be'), want.be, `be: data ${hex(data)} offset ${off} size ${size} en ${en}`);
    assert.equal(a.read('wdata'), want.wdata, `wdata: data ${hex(data)} offset ${off} size ${size} en ${en}`);
    n++;
  }
  assert.equal(n, LANE_POOL.length * 32);
});

test('store_align by hand: sb at 0-3, sh at 0 and 2, sw; the strobe is all 0 while en is 0; wdata does not depend on en; lanes not written are 0', () => {
  const a = alone('store_align');
  const go = (data, offset, size, en = 1) => { a.set({ data, offset, size, en }); return [a.read('wdata'), a.read('be')]; };
  assert.deepEqual(go(0xaabbccdd, 0, 0), [0x000000dd, 0b0001]);
  assert.deepEqual(go(0xaabbccdd, 1, 0), [0x0000dd00, 0b0010]);
  assert.deepEqual(go(0xaabbccdd, 2, 0), [0x00dd0000, 0b0100]);
  assert.deepEqual(go(0xaabbccdd, 3, 0), [0xdd000000, 0b1000]);
  assert.deepEqual(go(0xaabbccdd, 0, 1), [0x0000ccdd, 0b0011]);
  assert.deepEqual(go(0xaabbccdd, 2, 1), [0xccdd0000, 0b1100]);
  assert.deepEqual(go(0xaabbccdd, 0, 2), [0xaabbccdd, 0b1111]);
  assert.deepEqual(go(0xaabbccdd, 2, 1, 0), [0xccdd0000, 0b0000], 'not enabled: no lane');
  assert.deepEqual(go(0xaabbccdd, 0, 0, 0), [0x000000dd, 0b0000], 'wdata is the same with en = 0');
});

// ---- load_extend --------------------------------------------------------------------------------------------------------------------------

test('load_extend: y equals the RISC-V load rule for every word, offset (0-3) and funct3 (0-7)', () => {
  const a = alone('load_extend');
  let n = 0;
  for (const rdata of LANE_POOL) for (let offset = 0; offset < 4; offset++) for (let funct3 = 0; funct3 < 8; funct3++) {
    a.set({ rdata, offset, funct3 });
    assert.equal(a.read('y'), refLoad(rdata, offset, funct3), `rdata ${hex(rdata)} offset ${offset} funct3 ${funct3}`);
    n++;
  }
  assert.equal(n, LANE_POOL.length * 32);
});

test('load_extend by hand: the sign boundaries of lb and lh against lbu and lhu, and lw', () => {
  const a = alone('load_extend');
  const go = (rdata, offset, funct3) => { a.set({ rdata, offset, funct3 }); return a.read('y'); };
  assert.equal(go(0x0000007f, 0, 0b000), 0x0000007f, 'lb 0x7f');
  assert.equal(go(0x00000080, 0, 0b000), 0xffffff80, 'lb 0x80 is negative');
  assert.equal(go(0x00000080, 0, 0b100), 0x00000080, 'lbu 0x80');
  assert.equal(go(0x80000000, 3, 0b000), 0xffffff80, 'lb byte 3');
  assert.equal(go(0x80000000, 3, 0b100), 0x00000080, 'lbu byte 3');
  assert.equal(go(0x00007fff, 0, 0b001), 0x00007fff, 'lh 0x7fff');
  assert.equal(go(0x00008000, 0, 0b001), 0xffff8000, 'lh 0x8000 is negative');
  assert.equal(go(0x00008000, 0, 0b101), 0x00008000, 'lhu 0x8000');
  assert.equal(go(0x80000000, 2, 0b001), 0xffff8000, 'lh upper half');
  assert.equal(go(0x80000000, 2, 0b101), 0x00008000, 'lhu upper half');
  assert.equal(go(0xdeadbeef, 0, 0b010), 0xdeadbeef, 'lw');
  assert.equal(go(0xdeadbeef, 1, 0b000), 0xffffffbe, 'lb byte 1 of 0xdeadbeef');
  assert.equal(go(0xdeadbeef, 2, 0b101), 0x0000dead, 'lhu upper half of 0xdeadbeef');
});

// ---- align_check ---------------------------------------------------------------------------------------------------------------------------

test('align_check: misaligned equals "enabled and the offset is not a multiple of the size" for every offset, size code and enable', () => {
  const a = alone('align_check');
  for (let offset = 0; offset < 4; offset++) for (let size = 0; size < 4; size++) for (let en = 0; en < 2; en++) {
    a.set({ offset, size, en });
    assert.equal(a.read('misaligned'), refMisaligned(offset, size, en), `offset ${offset} size ${size} en ${en}`);
  }
  // by hand
  const go = (offset, size, en = 1) => { a.set({ offset, size, en }); return a.read('misaligned'); };
  assert.deepEqual([0, 1, 2, 3].map((o) => go(o, 0)), [0, 0, 0, 0], 'a byte is never misaligned');
  assert.deepEqual([0, 1, 2, 3].map((o) => go(o, 1)), [0, 1, 0, 1], 'a halfword at an odd offset');
  assert.deepEqual([0, 1, 2, 3].map((o) => go(o, 2)), [0, 1, 1, 1], 'a word at any nonzero offset');
  assert.deepEqual([0, 1, 2, 3].map((o) => go(o, 1, 0)), [0, 0, 0, 0], 'not enabled');
});

// ---- the instruction-level simulator -------------------------------------------------------------------------------------------------------

const BASE = 0x20; // byte address of the word the programs use (word 8 of both memories)
const WORD = BASE >>> 2;

function issHart(text) {
  const prog = assemble([{ name: 't.s', text: `${text}\nhalt: jal x0, halt\n` }], { profile: 'rv32im' });
  assert.ok(prog.ok && prog.profileErrors.length === 0, text);
  const h = new Hart(prog, { profile: 'rv32im' });
  h.x[1] = BASE;
  return { h, entry: prog.entry };
}

const LOADS = [['lb', 0b000, 1], ['lh', 0b001, 2], ['lw', 0b010, 4], ['lbu', 0b100, 1], ['lhu', 0b101, 2]];
const STORES = [['sb', 0, 1], ['sh', 1, 2], ['sw', 2, 4]];

test('load_extend and align_check equal the simulator (profile rv32im) for lb, lh, lw, lbu and lhu at every offset on every data word; a misaligned load stops the simulator and is flagged', () => {
  const ext = alone('load_extend'); const chk = alone('align_check');
  let steps = 0; let faults = 0;
  for (const [mn, funct3, size] of LOADS) for (let off = 0; off < 4; off++) {
    const { h, entry } = issHart(`${mn} x3, ${off}(x1)`);
    for (const word of LANE_POOL) {
      h.mem.words[WORD] = word; h.pc = entry; h.x[3] = 0;
      ext.set({ rdata: word, offset: off, funct3 }); chk.set({ offset: off, size: funct3 & 3, en: 1 });
      if (off % size) {
        assert.throws(() => h.stepFast(), new RegExp(`misaligned ${size}-byte access`), `${mn} at ${off}`);
        assert.equal(chk.read('misaligned'), 1, `${mn} at offset ${off}: flagged`);
        faults++;
      } else {
        h.stepFast();
        assert.equal(chk.read('misaligned'), 0, `${mn} at offset ${off}: not flagged`);
        assert.equal(ext.read('y'), h.x[3] >>> 0, `${mn} at offset ${off}, word ${hex(word)}: component ${hex(ext.read('y'))}, simulator ${hex(h.x[3])}`);
        steps++;
      }
    }
  }
  assert.ok(steps >= 5 * 2 * LANE_POOL.length && faults > 0, `${steps} loads compared, ${faults} misaligned`);
});

test('store_align with data_memory (byte strobe) leaves the memory word the simulator (profile rv32im) leaves after sb, sh and sw at every offset on every datum; a misaligned store stops the simulator and is flagged', () => {
  const sa = alone('store_align'); const chk = alone('align_check');
  const dm = alone('data_memory', { addrWidth: 10, width: 32, words: 16, byteEnable: true });
  const mem = dm.ev.memories.get('c');
  let steps = 0; let faults = 0;
  const rnd = xorshift(0x5eed3b);
  for (const [mn, size] of STORES) for (let off = 0; off < 4; off++) {
    const bytes = bytesOfSize(size);
    const { h, entry } = issHart(`${mn} x2, ${off}(x1)`);
    for (const data of LANE_POOL) {
      const old = rnd();
      h.mem.words[WORD] = old; h.pc = entry; h.x[2] = data;
      chk.set({ offset: off, size, en: 1 });
      if (off % bytes) {
        assert.throws(() => h.stepFast(), new RegExp(`misaligned ${bytes}-byte access`), `${mn} at ${off}`);
        assert.equal(chk.read('misaligned'), 1, `${mn} at offset ${off}: flagged`);
        assert.equal(h.mem.words[WORD], old, 'a store that stops writes nothing');
        faults++;
        continue;
      }
      h.stepFast();
      // the component path: placement, then the memory with its strobe, written at the address of the store
      sa.set({ data, offset: off, size, en: 1 });
      mem.set(WORD & 15, old);
      dm.set({ addr: BASE + off, wdata: sa.read('wdata'), we: 1, be: sa.read('be') }); dm.edge();
      assert.equal(chk.read('misaligned'), 0);
      assert.equal(mem.get(WORD & 15), h.mem.words[WORD], `${mn} at offset ${off}, datum ${hex(data)}, old word ${hex(old)}: memory ${hex(mem.get(WORD & 15))}, simulator ${hex(h.mem.words[WORD])}`);
      steps++;
    }
  }
  assert.ok(steps >= 3 * 2 * LANE_POOL.length && faults > 0, `${steps} stores compared, ${faults} misaligned`);
});

// ---- data_memory with a byte strobe ----------------------------------------------------------------------------------------------------------

test('data_memory with byteEnable: byte, halfword and word writes by the strobe, whole-word reads, no write without we; hand cases', () => {
  const a = alone('data_memory', { addrWidth: 10, width: 32, words: 16, byteEnable: true });
  const mem = a.ev.memories.get('c');
  mem.set(3, 0x11223344);
  a.set({ addr: 12, we: 0, be: 0xf, wdata: 0xffffffff }); a.edge();
  assert.equal(a.read('rdata'), 0x11223344, 'we = 0: nothing written');
  a.set({ addr: 13, we: 1, be: 0b0010, wdata: 0xaabbccdd }); a.edge();
  assert.equal(a.read('rdata'), 0x1122cc44, 'a byte store: only lane 1');
  a.set({ be: 0b1100, wdata: 0x99887766 }); a.edge();
  assert.equal(a.read('rdata'), 0x9988cc44, 'a halfword store: the upper two lanes');
  a.set({ be: 0b1111, wdata: 0x01020304 }); a.edge();
  assert.equal(a.read('rdata'), 0x01020304, 'a word store');
  a.set({ be: 0b0000, wdata: 0xffffffff }); a.edge();
  assert.equal(a.read('rdata'), 0x01020304, 'an all-zero strobe writes nothing');
});

test('data_memory against a model (byte lanes, wrap of the word address) on 4,000 random steps; without the strobe a write is a whole word; WordMemory agrees on 3,000 sb, sh and sw', () => {
  for (const [width, be] of [[32, true], [16, true], [32, false]]) {
    const words = 16;
    const a = alone('data_memory', { addrWidth: 10, width, words, byteEnable: be });
    const mem = a.ev.memories.get('c');
    const rnd = xorshift(0xd47a + width + (be ? 1 : 0));
    const mask = width === 32 ? 0xffffffff : 2 ** width - 1;
    const model = Array.from({ length: words }, () => (rnd() & mask) >>> 0);
    model.forEach((w, i) => mem.set(i, w));
    const lanes = width / 8;
    for (let k = 0; k < 2000; k++) {
      const addr = rnd() & 0x3ff; const we = rnd() % 4 ? 1 : 0; const wdata = (rnd() & mask) >>> 0; const strobe = rnd() % (2 ** lanes);
      a.set({ addr, we, wdata, ...(be ? { be: strobe } : {}) });
      const idx = (addr >>> 2) % words;
      assert.equal(a.read('rdata'), model[idx], `step ${k}: read at ${addr}`);
      a.edge();
      if (we) {
        let w = model[idx];
        for (let l = 0; l < lanes; l++) if (!be || (strobe >> l) & 1) w = ((w & ~(0xff << (8 * l))) | (wdata & (0xff << (8 * l)))) >>> 0;
        model[idx] = w;
      }
    }
    for (let i = 0; i < words; i++) assert.equal(mem.get(i), model[i], `word ${i} at the end`);
  }
  const a = alone('data_memory', { addrWidth: 10, width: 32, words: 16, byteEnable: true });
  const mem = a.ev.memories.get('c');
  const wm = new WordMemory(16);
  const rnd = xorshift(0x77aa);
  for (let k = 0; k < 3000; k++) {
    const size = [1, 2, 4][rnd() % 3];
    const addr = (rnd() & 0x3ff) & ~(size - 1);
    const value = rnd() >>> 0;
    const { wdata, be } = refStore(value, addr & 3, size === 1 ? 0 : size === 2 ? 1 : 2, 1);
    a.set({ addr, we: 1, be, wdata }); a.edge();
    wm.write(addr, size, size === 4 ? value : value & (size === 1 ? 0xff : 0xffff));
    for (const w of [addr >>> 2, rnd() % 16]) assert.equal(mem.get(w & 15), wm.words[w & 15], `step ${k}: word ${w & 15}`);
  }
});

test('data_memory without the option is as before: the same ports, no strobe, a write enable that is the we bit repeated, no extra cell; the option adds the port be and four AND cells', () => {
  const plain = alone('data_memory', { addrWidth: 10, width: 16, words: 16 });
  const strobed = alone('data_memory', { addrWidth: 10, width: 16, words: 16, byteEnable: true });
  assert.deepEqual(LIBRARY.data_memory.ports({ addrWidth: 10, width: 32, words: 16 }).map((p) => `${p.name}:${p.width}`), ['addr:10', 'wdata:32', 'we:1', 'rdata:32']);
  assert.deepEqual(LIBRARY.data_memory.ports({ addrWidth: 10, width: 32, words: 16, byteEnable: true }).map((p) => `${p.name}:${p.width}`), ['addr:10', 'wdata:32', 'we:1', 'be:4', 'rdata:32']);
  assert.deepEqual(LIBRARY.data_memory.ports({ addrWidth: 10, width: 32, words: 16, byteEnable: false }).map((p) => p.name), ['addr', 'wdata', 'we', 'rdata']);
  const types = (cells) => Object.values(cells).map((c) => c.type).sort();
  assert.deepEqual(types(plain.cells), ['$mem_v2']);
  assert.deepEqual(types(strobed.cells), ['$and', '$and', '$mem_v2']);
  const wrEn = (cells) => Object.values(cells).find((c) => c.type === '$mem_v2').connections.WR_EN;
  assert.equal(new Set(wrEn(plain.cells)).size, 1, 'one enable net for every bit');
  assert.equal(new Set(wrEn(strobed.cells)).size, 2, 'one enable net per byte lane');
  assert.deepEqual(LIBRARY.data_memory.check({ addrWidth: 10, width: 12, words: 16, byteEnable: true }), ['parameter width must be a multiple of 8 with a byte enable']);
  assert.deepEqual(LIBRARY.data_memory.check({ addrWidth: 10, width: 12, words: 16 }), []);
  assert.equal(LIBRARY.data_memory.emit({ addrWidth: 10, width: 32, words: 16 }).name, 'mavilera_data_memory');
  assert.equal(LIBRARY.data_memory.emit({ addrWidth: 10, width: 32, words: 16, byteEnable: true }).name, 'mavilera_data_memory_be');
  const bodyOf = (p) => LIBRARY.data_memory.emit(p).body.join('\n');
  assert.match(bodyOf({ addrWidth: 10, width: 32, words: 16 }), /if \(we\) ram\[index\] <= wdata;/);
  assert.doesNotMatch(bodyOf({ addrWidth: 10, width: 32, words: 16 }), /\bbe\b/);
  const be = bodyOf({ addrWidth: 10, width: 32, words: 16, byteEnable: true });
  for (let k = 0; k < 4; k++) assert.ok(be.includes(`if (we && be[${k}]) ram[index][${8 * k} +: 8] <= wdata[${8 * k} +: 8];`), `lane ${k}`);
  assert.doesNotMatch(be, /if \(we\) ram/);
});

// ---- ports, checks, cells ---------------------------------------------------------------------------------------------------------------------

test('ports of the new types, their cells (word-level cells of the netlist only), and the emitted module of each', () => {
  const line = (t) => LIBRARY[t].ports({}).map((p) => `${p.dir === 'in' ? '>' : '<'}${p.name}:${p.width}`).join(' ');
  assert.equal(line('store_align'), '>data:32 >offset:2 >size:2 >en:1 <wdata:32 <be:4');
  assert.equal(line('load_extend'), '>rdata:32 >offset:2 >funct3:3 <y:32');
  assert.equal(line('align_check'), '>offset:2 >size:2 >en:1 <misaligned:1');
  for (const t of ['store_align', 'load_extend', 'align_check']) {
    const a = alone(t);
    assert.ok(!Object.values(a.cells).some((c) => c.type === '$dff' || c.type === '$mem_v2'), `${t}: combinational`);
    const e = LIBRARY[t].emit({});
    assert.equal(e.name, `mavilera_${t}`);
    assert.deepEqual(e.parameters, []);
    const text = emitSystemVerilog(a.design, LIBRARY).files.find((f) => f.name === `mavilera_${t}.sv`).text;
    assert.match(text, /Copyright \(c\) 2026 Sajid Muhaimin Choudhury\. Licensed under the Apache License, Version 2\.0\./);
    assert.match(text, new RegExp(`module mavilera_${t} \\(`));
  }
});

test('the new types are not deferred: the design check treats every input as reaching every output (a loop through one is a combinational loop)', () => {
  for (const t of ['store_align', 'load_extend', 'align_check']) assert.equal(LIBRARY[t].deferred, undefined, `${t} is not deferred`);
});

// ---- the shipped designs: the SystemVerilog is unchanged ----------------------------------------------------------------------------------------

const sha = (s) => createHash('sha256').update(s).digest('hex');
/** Every file of the emitter in its order, each after a "// ---- file: <name> ----" line (as test/design-overlay.test.mjs). */
const emitted = (design) => emitSystemVerilog(design, LIBRARY).files.map((f) => `// ---- file: ${f.name} ----\n${f.text}`).join('');
// Recorded at commit 87ec14c (before DS-3b step 1) from the shipped designs, with src/hdl/library.js of that commit.
const RECORDED = {
  'riscv-single': { length: 25061, sha: 'fa8586a1b85cab621b016776130073f22503f0d8f98a268401b6f76bdc6889b2' },
  'riscv-multi': { length: 32463, sha: '394f5a697f20450bc5cac358d308cac49a5ad18daec6bb39035976558908326f' },
  'riscv-multi-m': { length: 36161, sha: 'fe929898a65afe5bcf13829e4843b0022430cf4c063c2876f7468e03b972c4c7' },
  'riscv-pipe': { length: 53699, sha: '7e7053fc55bd4ac5af40087eac6754c3c5b07e1457bbc1ee71b89191a611f886' },
  'riscv-pipe-m': { length: 57017, sha: '69bfc210d93fda61078ae6809f254445f5898afaa90f3f3172ef37b3ee03a429' },
};
for (const id of Object.keys(RECORDED)) {
  test(`${id}: the emitted SystemVerilog is byte for byte that of commit 87ec14c (SHA-256 and length)`, async () => {
    const d = id === 'riscv-single' ? DESIGN : await shippedDesign(id);
    const sv = emitted(d);
    assert.equal(sv.length, RECORDED[id].length);
    assert.equal(sha(sv), RECORDED[id].sha);
  });
}

// ---- the profile rv32im ----------------------------------------------------------------------------------------------------------------------

const PROGRAM = `
.text
  la   x1, buf
  lb   x3, 0(x1)       # 0x7f
  lb   x4, 1(x1)       # 0xff: -1
  lbu  x5, 1(x1)       # 0xff
  lh   x6, 2(x1)       # 0x8001: negative
  lhu  x7, 2(x1)       # 0x8001
  li   x8, 0x1234
  sh   x8, 2(x1)       # 0x1234ff7f
  li   x9, 0xaa
  sb   x9, 1(x1)       # 0x1234aa7f
  lw   x10, 0(x1)
  li   x11, -7
  li   x12, 2
  mul  x13, x11, x12   # -14
  div  x14, x11, x12   # -3
  rem  x15, x11, x12   # -1
  mulh x16, x11, x12   # high word of -14: -1
  ebreak
.data
buf: .word 0x8001ff7f
`;

test('profile rv32im: RV32I + M, Harvard memories of 1024 words, text and data at 0, no stack pointer, no devices, no traps', () => {
  const p = PROFILES.rv32im;
  assert.equal(p.id, 'rv32im'); assert.equal(p.chapter, null); assert.equal(p.processor, 'RV32IM pipelined processor');
  assert.equal(p.memory, 'harvard'); assert.equal(p.words, 1024);
  assert.equal(p.textBase, 0); assert.equal(p.dataBase, 0); assert.equal(p.stackTop, null);
  assert.ok(!('devices' in p) && !('priv' in p) && !('subsets' in p));
  assert.equal(p.isa.size, 41 + 8, 'the 41 base instructions and the 8 of M');
  for (const mn of ['mul', 'mulh', 'mulhsu', 'mulhu', 'div', 'divu', 'rem', 'remu', 'lb', 'lh', 'lbu', 'lhu', 'sb', 'sh', 'ebreak', 'ecall', 'fence']) assert.ok(p.isa.has(mn), mn);
  for (const mn of ['csrrw', 'mret', 'wfi']) assert.ok(!p.isa.has(mn), `${mn} is not in the set`);
  assert.ok(Object.isFrozen(p));
});

test('profile rv32im: a program with lb, lh, lbu, lhu, sb, sh, mul, div, rem and ebreak assembles and runs to its stop with the values of the RISC-V rules', () => {
  const prog = assemble([{ name: 'p.s', text: PROGRAM }], { profile: 'rv32im' });
  assert.ok(prog.ok, JSON.stringify(prog.errors ?? prog.diagnostics));
  assert.deepEqual(prog.profileErrors, []);
  const h = new Hart(prog, { profile: 'rv32im' });
  let rec; let n = 0;
  do { rec = h.step(); n++; } while (!rec.halt && n < 100);
  assert.ok(rec.halt && h.halted, 'ebreak stops the run');
  assert.equal(h.x[2], 0, 'no stack pointer is set');
  const want = { 3: 0x7f, 4: 0xffffffff, 5: 0xff, 6: 0xffff8001, 7: 0x8001, 10: 0x1234aa7f, 13: 0xfffffff2, 14: 0xfffffffd, 15: 0xffffffff, 16: 0xffffffff };
  for (const [r, v] of Object.entries(want)) assert.equal(h.x[r] >>> 0, v, `x${r}: ${hex(h.x[r])}, want ${hex(v)}`);
  assert.equal(h.mem.words.length, 1024); assert.equal(h.imem.words.length, 1024);
  assert.notEqual(h.imem, h.mem, 'Harvard: two memories');
  // the data is in the data memory at 0 (the text is also at 0, in the other memory)
  assert.equal(h.mem.words[0], 0x1234aa7f);
});

test('profile rv32im: an instruction of the privileged set is a profile error, a misaligned access and a misaligned fetch stop the run', () => {
  const bad = assemble([{ name: 'p.s', text: 'csrrw x1, 0x305, x2\n' }], { profile: 'rv32im' });
  assert.ok(bad.profileErrors.length > 0 || !bad.ok);
  const { h, entry } = issHart('lw x3, 1(x1)');
  assert.throws(() => h.stepFast(), /misaligned 4-byte access/);
  h.pc = entry + 2;
  assert.throws(() => h.stepFast(), /misaligned instruction fetch/);
});

test('profile rv32im belongs to the RV32IM view only (DS-3b step 5b): engine.profiles lists it with menu false, so the profile menu is that of before; the view and the design entry name it', () => {
  assert.ok(Object.hasOwn(PROFILES, 'rv32im'));
  assert.deepEqual(descriptor.engine.profiles.map((p) => p.id), ['iss', 'iss-priv', 'ch06', 'ch07', 'ch08', 'ch11', 'rv32im']);
  assert.deepEqual(descriptor.engine.profiles.filter((p) => p.menu !== false).map((p) => p.id), ['iss', 'iss-priv', 'ch06', 'ch07', 'ch08', 'ch11'], 'the profile menu is unchanged');
  assert.ok(descriptor.engine.profiles.every((p) => typeof p.label === 'string' && p.label.length > 0));
  const rv = descriptor.engine.profiles.find((p) => p.id === 'rv32im');
  assert.equal(rv.menu, false);
  assert.equal(rv.memory, 'harvard', 'the memory panel keeps code out of the data memory');
  assert.equal(descriptor.strings.profileNames.rv32im, 'RV32IM pipelined processor');
  assert.deepEqual(descriptor.views.filter((v) => v.profile === 'rv32im').map((v) => v.id), ['rv32i']);
  assert.deepEqual(descriptor.designs.files.filter((f) => f.profile === 'rv32im').map((f) => f.id), ['riscv-rv32im']);
});
