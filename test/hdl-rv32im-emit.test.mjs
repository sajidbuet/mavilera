// hdl-rv32im-emit.test.mjs -- optional, DS-3b step 2 (HDL Design Studio roadmap §9.5): the emitted SystemVerilog (src/hdl/emit-sv.js) of the RV32IM
// processor (content/designs/riscv-rv32im.json), compiled and simulated by Icarus Verilog, and elaborated by native Yosys
//   read_verilog -sv <files>; hierarchy -check -top <top>; proc; flatten; memory_collect; async2sync; dffunmap; write_json
// and run by the netlist evaluator, each compared net by net and cycle by cycle with the netlist that lower.js makes from the same design (as
// test/hdl-pipe-emit-icarus.test.mjs and hdl-pipe-emit-yosys.test.mjs do for riscv-pipe). The programs are the directed ones that matter most (the ten
// added instructions, the ecall write, a misaligned access and fetch, an illegal word, the wrong path), M, some random programs and two of the
// Chapter 8 programs, each run to its stop and four cycles beyond it (the processor has no freeze: the netlists keep running and must agree). Every
// program runs with both ready inputs at 1 and again under a random ready schedule: the testbench drives imem_ready and dmem_ready from a file of
// one value per cycle, and the evaluator is poked with the same values. The Icarus files are compiled with `iverilog -g2012 -Wall` (any message is
// a failure); Yosys elaborates without a warning; `synth -noabc` (as for riscv-pipe-m, which has the same unit) runs on the emitted files with no latch
// and no multiple driver. Skipped, saying why, without the tools. The temporary directory is under os.tmpdir() and is deleted at the end. It shows
// that the emitted RTL, as Icarus simulates it and Yosys elaborates it, behaves as the lowered netlist on those stimuli; nothing about hardware.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

import { Evaluator } from '../src/hdl/evaluator.js';
import { emitSystemVerilog } from '../src/hdl/emit-sv.js';
import { LIBRARY } from '../src/hdl/library.js';
import { WordMemory } from '../src/core/memory.js';
import { findTool } from './hdl-emit-helpers.mjs';
import { DESIGN, NETLIST, WORDS, newProcessor, randomReady, existingPrograms } from './hdl-rv32im-helpers.mjs';
import { assembledDirected, randomProgram } from './hdl-rv32im-programs.mjs';

const iverilog = findTool('iverilog');
const vvp = findTool('vvp');
const yosys = findTool('yosys');
const skipI = !iverilog ? 'Icarus Verilog (iverilog) not found (PATH or %LOCALAPPDATA%\\Programs\\oss-cad-suite)' : !vvp ? 'vvp not found' : false;
const skipY = yosys ? false : 'native Yosys not found (PATH or %LOCALAPPDATA%\\Programs\\oss-cad-suite)';
const WORK = skipI && skipY ? null : mkdtempSync(join(tmpdir(), 'mavilera-rv32im-'));
after(() => { if (WORK) rmSync(WORK, { recursive: true, force: true }); });
const SCHED = 4096;
const NETS = DESIGN.hardware.nets.map((n) => n.name);
const emitted = emitSystemVerilog(DESIGN, LIBRARY);
const proc = newProcessor();

/** The programs: [{label, prog}] and, for each, the cycles to run (to its stop and four beyond; at most 3,000 of a program that does not stop). */
const wanted = (re) => assembledDirected().filter((d) => re.test(d.label));
const picks = [
  ...wanted(/lb lh lbu lhu lw at every offset|sb sh sw at every lane|fence, fence.i|ecall write, fd 1|ecall write, fd 2|ecall write: a store just before|ecall write: a7 loaded|ecall write with fd 3|unsupported a7|misaligned lw at offset 1$|misaligned sh at offset 3|jalr to an address with bit 1|illegal: load funct3 011|illegal: slli with funct7|wrong path: all ones|wrong path: jumps to a misaligned|M matrix: mul, mulh|M results forwarded/),
  ...existingPrograms().filter((p) => ['book:chapter08/dep', 'book:chapter08/loaduse', 'examples/ch06-full.s'].includes(p.label)),
  ...[3, 8, 15, 22].map((seed) => ({ label: `random seed ${seed}`, prog: randomProgram(seed) })),
  ...[5, 9].map((seed) => ({ label: `random misaligned seed ${seed}`, prog: randomProgram(seed, { misaligned: true, units: 30 }) })),
  // DS-3b step 6b-2: the divide programs (back to back, forwarded operands, results used at once, wrong path, an ecall count from a quotient, a stop behind a divide), random programs
  // that are mostly divides, and a store followed by a divide with the data memory held for 36 cycles (the divide completes while MEM waits: the completed flag; third schedule)
  ...wanted(/^div: (back to back|operands forwarded|the result used at once|a divide on the wrong path|ecall write whose count|ebreak, a nop|an illegal word right after)/),
  ...[2, 6].map((seed) => ({ label: `random divide-dense seed ${seed}`, prog: randomProgram(seed + 500, { divide: true, units: 24 }) })),
  ...wanted(/^div: a store, then a divide, then a consumer/).map((p) => ({ ...p, hold: 36 })),
];
const hex = (words) => `${words.map((w) => (w >>> 0).toString(16).padStart(8, '0')).join('\n')}\n`;
const image = (prog) => {
  const out = {};
  for (const [name, exec] of [['imem', true], ['dm', false]]) {
    const wm = new WordMemory(WORDS);
    for (const seg of prog.segments) if (Boolean(seg.executable) === exec) wm.loadBytes(seg.address, seg.bytes);
    out[name] = Array.from({ length: WORDS }, (_, i) => wm.words[i] >>> 0);
  }
  return out;
};
/** The cycle in which the first store or load is in MEM, with ready 1 (for the schedule that holds the data memory over a divide). */
const accessCycle = (prog) => { proc.load(prog); proc.setReady(null); for (let c = 0; c < 200; c++) { if (proc.signals().MemWrite_mem || proc.signals().MemRead_mem) return c; if (proc.step() !== 'step') break; } throw new Error('no access'); };
const runs = picks.map((p) => {
  proc.load(p.prog); proc.setReady(null);
  let stopped = true;
  try { proc.run(3000); } catch { stopped = false; }
  const extra = p.hold ? [['data memory held over the divide', ((at) => (c) => ({ dmem: c >= at && c < at + p.hold ? 0 : 1 }))(accessCycle(p.prog))]] : [];
  return { ...p, cycles: Math.min(proc.cycle, 3000) + 4 + (p.hold ? p.hold : 0), stopped, extra };
});
/** The ready schedule of a run: sched[0] is for the sample after the first reset edge (both ready), sched[c + 1] for cycle c; bit 0 imem, bit 1 dmem. */
const scheduleOf = (cycles, ready) => Array.from({ length: cycles + 1 }, (_, k) => (k === 0 || !ready ? 3 : (() => { const r = ready(k - 1); return (r.imem === 0 ? 0 : 1) | (r.dmem === 0 ? 0 : 2); })()));
const variants = (cycles, extra = []) => [['ready 1', null], ['random ready schedule', randomReady(77, { imem: 35, dmem: 35 })], ...extra].map(([name, ready]) => ({ name, sched: scheduleOf(cycles, ready) }));

/** Loads an evaluator (lowered or elaborated) with a program image. */
const loadImage = (ev, img, memOf) => { for (const [mem, words] of [[memOf('imem'), img.imem], [memOf('dm'), img.dm]]) words.forEach((w, i) => mem.set(i, w)); };

/** Pokes the ready inputs of sample k (0 = after the first reset edge). */
const pokeReady = (ev, v) => { ev.poke('imem_ready', v & 1); ev.poke('dmem_ready', (v >> 1) & 1); ev.settle(); };

// ---- Icarus --------------------------------------------------------------------------------------------------------------------------------

const testbench = `// testbench written by test/hdl-rv32im-emit.test.mjs
module tb;
  logic clk = 1'b0;
  logic reset = 1'b1;
  logic imem_ready = 1'b1;
  logic dmem_ready = 1'b1;
  logic [1:0] sched [0:${SCHED}];
  integer n;
  integer cnt = 0;
  integer i;

  ${emitted.top} dut (.clk(clk), .reset(reset), .imem_ready(imem_ready), .dmem_ready(dmem_ready));

  always #5 clk = ~clk;

  initial begin
    if (!$value$plusargs("n=%d", n)) n = 1;
    for (i = 0; i <= ${SCHED}; i = i + 1) sched[i] = 2'b11;
    $readmemh("ready.hex", sched);
    #1 $readmemh("data.hex", dut.u_dm.ram);
    @(posedge clk);
    @(posedge clk);
    #1 reset = 1'b0;
  end

  // one line one time unit before each rising edge: the state after the previous edge, with the ready inputs of that cycle
  always @(negedge clk) begin
    imem_ready = sched[cnt][0];
    dmem_ready = sched[cnt][1];
    #4;
    cnt = cnt + 1;
    $display("S ${NETS.map(() => '%h').join(' ')}", ${NETS.map((n) => `dut.${n}`).join(', ')});
    if (cnt == n + 1) $finish;
  end
endmodule
`;
let build = null;
if (!skipI) {
  const dir = join(WORK, 'icarus');
  mkdirSync(dir, { recursive: true });
  for (const f of emitted.files) writeFileSync(join(dir, f.name), f.text);
  writeFileSync(join(dir, 'tb.sv'), testbench);
  const files = [...emitted.files.map((f) => f.name), 'tb.sv'];
  const r = spawnSync(iverilog.exe, ['-g2012', '-Wall', '-s', 'tb', '-o', 'sim.vvp', ...files], { cwd: dir, env: iverilog.env, encoding: 'utf8' });
  build = { dir, status: r.status, messages: `${r.stdout}${r.stderr}`.split(/\r?\n/).filter(Boolean) };
}
let icarus = { programs: 0, cycles: 0, values: 0 };

test('RV32IM: iverilog -g2012 -Wall compiles the emitted files and the testbench without a message', { skip: skipI }, (t) => {
  assert.equal(build.status, 0, build.messages.join('\n'));
  assert.deepEqual(build.messages, [], '-Wall warnings in the emitted files are a failure');
  t.diagnostic(`${emitted.files.length} emitted files (top ${emitted.top}, ${emitted.files.find((f) => f.name.startsWith(emitted.top))?.text.split('\n').length ?? '?'} lines)`);
});

for (const run of runs) {
  for (const v of variants(run.cycles, run.extra)) {
    test(`RV32IM: emitted RTL (Icarus) and lowered netlist: all ${NETS.length} nets equal in every cycle, ${run.label}, ${v.name}`, { skip: skipI }, (t) => {
      assert.equal(build.status, 0);
      const dir = join(WORK, `icarus-run-${icarus.programs}`);
      mkdirSync(dir, { recursive: true });
      const img = image(run.prog);
      writeFileSync(join(dir, 'program.hex'), hex(img.imem));
      writeFileSync(join(dir, 'data.hex'), hex(img.dm));
      writeFileSync(join(dir, 'ready.hex'), `${v.sched.map((x) => x.toString(16)).join('\n')}\n`);
      const r = spawnSync(vvp.exe, [join(build.dir, 'sim.vvp'), `+n=${run.cycles}`], { cwd: dir, env: vvp.env, encoding: 'utf8', maxBuffer: 1 << 28 });
      assert.equal(r.status, 0, `vvp: ${(r.stderr || r.stdout).slice(0, 500)}`);
      const rows = r.stdout.split(/\r?\n/).filter((l) => l.startsWith('S ')).map((l) => l.slice(2).split(' '));
      assert.equal(rows.length, run.cycles + 1, `${run.cycles + 1} sample lines expected, ${rows.length} found`);
      const ev = new Evaluator(NETLIST);
      loadImage(ev, img, (m) => ev.memories.get(m));
      ev.poke('reset', 1); ev.poke('clk', 0); pokeReady(ev, 3);
      ev.clock();
      let values = 0;
      const same = (row, where) => NETS.forEach((name, k) => {
        if (/[xz]/i.test(row[k])) assert.fail(`${run.label}, ${where}: net ${name} is ${row[k]} in the Icarus simulation`);
        values++;
        const got = BigInt(`0x${row[k]}`); const want = BigInt(ev.read(name));
        if (got !== want) assert.fail(`${run.label}, ${v.name}, ${where}: net ${name}: emitted RTL ${got.toString(16)}, lowered netlist ${want.toString(16)}`);
      });
      same(rows[0], 'after the first reset edge');
      ev.clock(); ev.poke('reset', 0); ev.settle();
      for (let c = 0; c < run.cycles; c++) {
        pokeReady(ev, v.sched[c + 1]);
        same(rows[c + 1], `cycle ${c} (pc_if ${ev.read('pc_if').toString(16)})`);
        ev.clock();
      }
      icarus = { programs: icarus.programs + 1, cycles: icarus.cycles + run.cycles, values: icarus.values + values };
      t.diagnostic(`${run.cycles} cycles${run.stopped ? '' : ' (the program does not stop)'}, ${values} net values compared`);
    });
  }
}
test('RV32IM: summary of the Icarus comparison', { skip: skipI }, (t) => {
  assert.ok(icarus.programs >= 2 * picks.length, `${icarus.programs} runs compared`);
  const v = spawnSync(iverilog.exe, ['-V'], { env: iverilog.env, encoding: 'utf8' }).stdout.split(/\r?\n/)[0];
  t.diagnostic(`${icarus.programs} runs (${picks.length} programs, each with ready 1 and a random schedule), ${icarus.cycles} cycles, ${icarus.values} net values compared (emitted RTL through Icarus vs lowered netlist); ${v}`);
});

// ---- Yosys ---------------------------------------------------------------------------------------------------------------------------------

const runY = (args, cwd, timeout = 180000) => spawnSync(yosys.exe, args, { cwd, env: yosys.env, encoding: 'utf8', timeout, maxBuffer: 1 << 28 });
let full = null;
if (!skipY) {
  const dir = join(WORK, 'yosys');
  mkdirSync(dir, { recursive: true });
  for (const f of emitted.files) writeFileSync(join(dir, f.name), f.text);
  writeFileSync(join(dir, 'program.hex'), '00000013\n'.repeat(WORDS));
  const names = emitted.files.map((f) => f.name);
  writeFileSync(join(dir, 'elab.ys'), `read_verilog -sv ${names.join(' ')}\nhierarchy -check -top ${emitted.top}\nproc\nflatten\nmemory_collect\nasync2sync\ndffunmap\nwrite_json n.json\n`);
  const r = runY(['-q', '-s', 'elab.ys'], dir);
  full = r.status !== 0 ? { error: `yosys exited with ${r.status}: ${(r.stderr || r.stdout || r.error?.message || '').slice(0, 1500)}`, dir, names }
    : { json: JSON.parse(readFileSync(join(dir, 'n.json'), 'utf8')), top: emitted.top, dir, names, stderr: r.stderr };
}
const memoryOf = (ev, re) => {
  const hits = [...ev.memories.entries()].filter(([name]) => re.test(name));
  assert.equal(hits.length, 1, `exactly one memory matches ${re}: ${[...ev.memories.keys()].join(', ')}`);
  return hits[0][1];
};
let yo = { programs: 0, cycles: 0, values: 0 };

test('RV32IM: Yosys elaborates the emitted design (hierarchy -check) with no warning and the evaluator accepts the netlist', { skip: skipY }, (t) => {
  assert.equal(full.error, undefined, full.error);
  assert.equal(full.stderr, '', 'no warning from Yosys');
  const ev = new Evaluator(full.json, full.top);
  assert.deepEqual(ev.warnings, [], JSON.stringify(ev.warnings));
  const have = new Set(ev.signals().map((s) => s.name));
  for (const n of NETS) assert.ok(have.has(n), `net ${n} is a named net of the elaborated netlist`);
  const keys = [...ev.memories.keys()];
  for (const k of ['u_imem.rom', 'u_dm.ram', 'u_rf.regs']) assert.ok(keys.includes(k), `${k} in ${keys.join(', ')}`);
  assert.deepEqual(keys.filter((k) => !['u_imem.rom', 'u_dm.ram', 'u_rf.regs'].includes(k) && !/proc_rom/.test(k)), []);
  t.diagnostic(`${full.names.length} files; ${ev.info.combinationalCells} combinational cells, ${ev.info.flipFlopCells} flip-flop cells (${ev.info.flipFlopBits} bits); memories ${ev.info.memories.map((m) => `${m.name}[${m.size}x${m.width}]`).join(' ')}`);
});

for (const run of runs) {
  for (const v of variants(run.cycles, run.extra)) {
    test(`RV32IM: emitted RTL (Yosys) and lowered netlist: all ${NETS.length} nets equal in every cycle, ${run.label}, ${v.name}`, { skip: skipY }, (t) => {
      assert.equal(full.error, undefined, full.error);
      const evY = new Evaluator(full.json, full.top);
      const evL = new Evaluator(NETLIST);
      const img = image(run.prog);
      loadImage(evY, img, (m) => memoryOf(evY, new RegExp(`u_${m}`)));
      loadImage(evL, img, (m) => evL.memories.get(m));
      for (const ev of [evY, evL]) { ev.poke('reset', 1); ev.poke('clk', 0); pokeReady(ev, 3); }
      for (const ev of [evY, evL]) ev.clock();
      const sameNets = (where) => { for (const n of NETS) { const a = evY.read(n); const b = evL.read(n); if (a !== b) assert.fail(`${run.label}, ${v.name}, ${where}: net ${n}: emitted RTL ${a.toString(16)}, lowered netlist ${b.toString(16)}`); } };
      sameNets('after the first reset edge');
      for (const ev of [evY, evL]) { ev.clock(); ev.poke('reset', 0); ev.settle(); }
      let compared = NETS.length;
      for (let c = 0; c < run.cycles; c++) {
        for (const ev of [evY, evL]) pokeReady(ev, v.sched[c + 1]);
        sameNets(`cycle ${c} (pc_if ${evL.read('pc_if').toString(16)})`);
        compared += NETS.length;
        evY.clock(); evL.clock();
      }
      const rfY = memoryOf(evY, /u_rf/); const rfL = evL.memories.get('rf');
      for (let i = 0; i < 32; i++) assert.equal(rfY.get(i), rfL.get(i), `register ${i} at the end`);
      const dY = memoryOf(evY, /u_dm/); const dL = evL.memories.get('dm');
      for (let i = 0; i < dL.size; i++) assert.equal(dY.get(i), dL.get(i), `data word ${i} at the end`);
      yo = { programs: yo.programs + 1, cycles: yo.cycles + run.cycles, values: yo.values + compared };
      t.diagnostic(`${run.cycles} cycles, ${compared} net values compared`);
    });
  }
}
test('RV32IM: summary of the Yosys comparison', { skip: skipY }, (t) => {
  assert.ok(yo.programs >= 2 * picks.length, `${yo.programs} runs compared`);
  t.diagnostic(`${yo.programs} runs (${picks.length} programs, each with ready 1 and a random schedule), ${yo.cycles} cycles, ${yo.values} net values compared (emitted RTL through Yosys vs lowered netlist)`);
});

// without abc, as riscv-pipe-m (the same muldiv unit): `synth -noabc` runs the whole flow but the gate-level optimisation of abc
test('RV32IM: synth -top (generic, without abc) on the emitted design: exit status 0, no latch, no multiple driver; cell statistics', { skip: skipY }, (t) => {
  assert.equal(full.error, undefined, full.error);
  // the top module has only the clock, the reset and the two ready inputs as ports: its nets are marked `keep` so that synth does not remove all logic as unobservable
  const script = `read_verilog -sv ${full.names.join(' ')}; hierarchy -check -top ${full.top}; setattr -set keep 1 ${full.top}/w:*; synth -top ${full.top} -noabc; check -assert; stat`;
  const t0 = performance.now();
  const r = runY(['-p', script], full.dir, 580000);
  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  const log = `${r.stdout}\n${r.stderr}`;
  assert.equal(r.status, 0, log.slice(-1500));
  const warnings = log.split('\n').filter((l) => /^Warning:/i.test(l));
  assert.deepEqual(warnings.filter((l) => /latch|multiple (conflicting )?drivers?|driver.*conflict/i.test(l)), [], 'no latch and no multiple-driver warning');
  assert.ok(!/(?<!No )latch inferred|\$_?dlatch/i.test(log), 'no latch inferred, no latch cell');
  assert.ok(!/multiple (conflicting )?drivers?|driver.*conflict/i.test(log), 'no multiple driver');
  const lines = log.split(/\r?\n/);
  const i = lines.findLastIndex((l) => l.trim() === '=== design hierarchy ===');
  assert.ok(i >= 0, 'the statistics were printed');
  const stat = lines.slice(i).filter((l) => /^\s+\d+\s+\S/.test(l)).slice(0, 160).map((l) => l.replace(/\$paramod\$?[0-9a-f]*\\?/g, '').replace(/WIDTH=s32'0*([01]+)/g, (m, b) => `WIDTH=${parseInt(b, 2)}`));
  assert.ok(stat.some((l) => /\$_S?DFFE?_/.test(l)), 'flip-flops in the statistics');
  t.diagnostic(`synth took ${secs} s; all Yosys warnings: ${warnings.length ? warnings.join(' | ') : 'none'}`);
  t.diagnostic(`cell statistics (design hierarchy, generic gate library):\n${stat.join('\n')}`);
});
test('Yosys version used', { skip: skipY }, (t) => { t.diagnostic(runY(['-V'], WORK).stdout.trim()); });
