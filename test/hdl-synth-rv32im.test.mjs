// hdl-synth-rv32im.test.mjs -- DS-3b step 6 (HDL Design Studio roadmap §9.5): tools/hdl-synth-rv32im.mjs without running any tool. The synthesis-only copies of the
// RV32IM design (processor alone; memories cut to 128 words) emit, leave the shipped design object unchanged, expose the nets the memories use as ports of the
// top module; the harness text agrees with the ports; and the parsers of the tool read the stored reports of docs/research/hdl-design-studio/ds3b-synth/ to
// the numbers recorded in the stored summary.json. It shows that the tool's copies and parsers behave as described; it says nothing about the processor's fit.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

import { loadDesign } from '../src/arch/riscv/design-rv32im.js';
import { fileURLToPath } from 'node:url';
import { ROOT_URL, fsFetch } from './design-files-helpers.mjs';
import * as T from '../tools/hdl-synth-rv32im.mjs';

const REPORTS = join(fileURLToPath(ROOT_URL),'docs', 'research', 'hdl-design-studio', 'ds3b-synth');
const design = (await loadDesign('riscv-rv32im', ROOT_URL, fsFetch)).design;
const before = JSON.stringify(design);

test('derived copy a: no memory modules, memory read data are input ports, observation ports on the top; shipped design unchanged', () => {
  const p = T.deriveAndEmit(design, 'a');
  assert.equal(JSON.stringify(design), before, 'the design object was changed');
  assert.ok(!p.files.some((f) => /instruction_memory|data_memory/.test(f.name)));
  const top = p.files.find((f) => f.name === 'riscv_rv32im.sv').text;
  assert.match(top, /input logic \[31:0\] instr_raw_if/);
  assert.match(top, /input logic \[31:0\] rdata_mem/);
  for (const o of p.outputs) assert.match(top, new RegExp(`assign obs_${o.net} = ${o.net};`));
  assert.deepEqual(p.inputs.map((i) => i.net), ['instr_raw_if', 'rdata_mem']);
  assert.ok(p.outputs.some((o) => o.net === 'pc_if') && p.outputs.some((o) => o.net === 'dm_be_mem'));
});

test('derived copy b: both memories of 128 words, byte strobe kept; shipped design unchanged', () => {
  const p = T.deriveAndEmit(design, 'b');
  assert.equal(JSON.stringify(design), before);
  const top = p.files.find((f) => f.name === 'riscv_rv32im.sv').text;
  assert.equal([...top.matchAll(/\.WORDS\(128\)/g)].length, 2);
  assert.ok(p.files.some((f) => f.name === 'mavilera_data_memory_be.sv') && p.files.some((f) => f.name === 'mavilera_instruction_memory.sv'));
  assert.equal(design.hardware.components.find((c) => c.id === 'imem').params.words, 1024);
});

test('harness: widths agree with the ports of the copy; the hex file has the words asked for', () => {
  const p = T.deriveAndEmit(design, 'a');
  const h = T.harness(p);
  assert.equal(h.inputBits, 3 + 32 + 32);
  assert.equal(h.outputBits, p.outputs.reduce((s, o) => s + o.width, 0));
  assert.equal(h.flipFlops, h.inputBits + h.outputBits + 1);
  assert.match(h.text, new RegExp(`reg \\[${h.inputBits - 1}:0\\] sr;`));
  assert.equal(T.randomHex(128).trim().split('\n').length, 128);
  assert.equal(T.trimLog('x\n'.repeat(10)), 'x\n'.repeat(10));
});

test('parsers read the stored reports to the numbers of the stored summary.json', { skip: existsSync(join(REPORTS, 'summary.json')) ? false : 'no stored reports' }, () => {
  const S = JSON.parse(readFileSync(join(REPORTS, 'summary.json'), 'utf8'));
  for (const r of S.runs) {
    const stat = readFileSync(join(REPORTS, `run-${r.id}-yosys-stat.txt`), 'utf8');
    const pnr = readFileSync(join(REPORTS, `run-${r.id}-nextpnr.log`), 'utf8');
    const cells = T.parseYosysStat(stat);
    const util = T.parseUtilisation(pnr);
    assert.deepEqual(cells, r.yosysCells);
    assert.deepEqual(util, r.utilisation);
    assert.equal(util.LUT4.total, T.TOTALS.LUT4);
    assert.equal(r.resources.LUT4.yosys, (cells.LUT4 ?? 0));
    assert.deepEqual(T.parseFmax(pnr), r.fmax);
    if (r.fmax.length) {
      const cp = T.parseCriticalPath(pnr);
      assert.deepEqual(cp, r.criticalPath);
      assert.ok(Math.abs(1000 / cp.totalNs - r.fmax[0].mhz) < 0.1, 'Fmax is the reciprocal of the critical path delay');
      assert.ok(Math.abs(cp.logicNs + cp.routingNs - cp.totalNs) < 0.05);
    }
  }
});

test('the stored logs of the extra nextpnr seeds of run b read to the stored summary.json (DS-3b step 6b-3)', { skip: existsSync(join(REPORTS, 'run-b-nextpnr-seed-2.log')) ? false : 'no stored seed logs' }, () => {
  const S = JSON.parse(readFileSync(join(REPORTS, 'summary.json'), 'utf8'));
  const b = S.runs.find((r) => r.id === 'b');
  assert.ok(b.seedRuns.length >= 3);
  for (const s of b.seedRuns) {
    const f = T.parseFmax(readFileSync(join(REPORTS, `run-b-nextpnr-seed-${s.seed}.log`), 'utf8'));
    assert.deepEqual(f, s.fmax);
    assert.equal(Math.min(...f.map((x) => x.mhz)), s.minMhz);
  }
  assert.ok(S.runs.filter((r) => r.id === 'c' || r.id === 'd').every((r) => /before commit 9b50adf/.test(r.designNote ?? '')), 'runs c and d are marked as measurements of the design before 9b50adf');
});

test('parsers: frequency and critical path lines in the form nextpnr prints them', () => {
  const log = ["Info: Critical path report for clock 'clk' (posedge -> posedge):", 'Info:       type curr  total name', 'Info:   clk-to-q  0.46  0.46 Source u.q_DFF_Q.Q', 'Info:    routing  1.45  1.91 Net u.n[2] (3,5) -> (3,6)', 'Info:                          Sink u.l_LUT4_F.I2', 'Info:      logic  0.82  2.73 Source u.l_LUT4_F.F', 'Info:      setup  0.40  3.13 Source u.d_DFF_D.D', 'Info: 1.28 ns logic, 1.85 ns routing', 'Info: ', "Info: Max frequency for clock 'clk': 319.49 MHz (PASS at 27.00 MHz)"].join('\n');
  assert.deepEqual(T.parseFmax(log), [{ clock: 'clk', mhz: 319.49, target: 27, pass: true }]);
  const cp = T.parseCriticalPath(log);
  assert.equal(cp.source, 'u.q_DFF_Q.Q');
  assert.equal(cp.sink, 'u.d_DFF_D.D');
  assert.equal(cp.totalNs, 3.13);
  assert.equal(cp.hops, 4);
  assert.equal(cp.logicNs, 1.28);
});

test('the design divides in the sequential divider and has no combinational divider: no $div, no $mod in what it emits (DS-3b step 6b-2)', () => {
  const p = T.deriveAndEmit(design, 'b');
  assert.ok(p.files.some((f) => f.name === 'mavilera_divider.sv') && p.files.some((f) => f.name === 'mavilera_multiplier.sv'));
  assert.ok(!p.files.some((f) => f.name === 'mavilera_muldiv.sv'), 'the combinational muldiv unit is not in this design');
  for (const f of p.files) assert.ok(!/ \/ | % /.test(f.text.split('\n').filter((l) => /^\s*assign\b/.test(l) && !l.trim().startsWith('//')).join('\n')), `${f.name}: no division or remainder operator in an assign`);
});

test('derived copies c and d: the divider (c) and the M unit (d) become constants; shipped design unchanged', () => {
  const c = T.deriveAndEmit(design, 'c');
  assert.ok(!c.files.some((f) => f.name === 'mavilera_divider.sv') && c.files.some((f) => f.name === 'mavilera_multiplier.sv'));
  const top = c.files.find((f) => f.name === 'riscv_rv32im.sv').text;
  assert.match(top, /\) u_md_div \(/);
  assert.match(top, /\.VALUE\(32'h0\)\s*\n\s*\) u_md_div \(/);
  const d = T.deriveAndEmit(design, 'd');
  assert.ok(!d.files.some((f) => ['mavilera_multiplier.sv', 'mavilera_divider.sv', 'mavilera_muldiv.sv'].includes(f.name)));
  const dtop = d.files.find((f) => f.name === 'riscv_rv32im.sv').text;
  assert.match(dtop, /\.VALUE\(32'h0\)\s*\n\s*\) u_md_mul \(/);
  assert.match(dtop, /\.VALUE\(32'h0\)\s*\n\s*\) u_md_div \(/);
  assert.equal(JSON.stringify(design), before);
});