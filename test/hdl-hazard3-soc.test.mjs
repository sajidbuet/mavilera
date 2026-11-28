// hdl-hazard3-soc.test.mjs -- optional: Hazard3 v1.1.1 (tools/hazard3/pins.json, fetched into HAZARD3_DIR by tools/hazard3/fetch.mjs) in the
// application's own system src/arch/hazard3/rtl/h3_soc.v, elaborated by the own WebAssembly Yosys build (YOSYS_WASM) as the module will
// (opt, the run's keep list) and run on the evaluator by src/arch/hazard3/soc.js (HDL Design Studio DS-7, roadmap §9.9 step 1).
//
// Lock-step with the instruction-level simulator (src/core/iss.js, profile H3_PROFILE: one memory for code and data): for every program,
// the register file's writes in order (Hazard3 has no trace port; its write port is read), the SRAM's stores in order (address and bytes),
// the stop (the halt's address; ebreak, the exit ecall, a misaligned load or store and an illegal instruction as Hazard3's trap with its
// mcause and mepc), and at the stop every register and every word of the memory. Programs: the RV32IM processor's directed programs (M,
// ALU, divide, loads and stores; their data addresses moved from x0 to x31 = 0x4000) and seeded random programs of its generator
// (test/hdl-rv32im-programs.mjs, base 0x4000). A program is left out, and counted by its reason, where the two machines are known to
// differ or the system is not the simulator's machine (the simulator decides, before the run): a store into the code (Hazard3 fetches
// ahead), an ecall other than exit (Hazard3 traps; the module has no handler), a privileged instruction (csrr*, mret, wfi: Hazard3
// executes them, profile iss takes them as illegal), a MISC-MEM word with a reserved funct3 (a no-operation in the simulator, as in
// rvsim.py; illegal on Hazard3), a jump to a misaligned address (Hazard3 traps at the jump, the simulator at the fetch), an
// access outside the SRAM (the simulator's memory wraps; the system answers with an error).
// Also the system's own parts, with no simulator: CONSOLE and EXIT, access faults, the STOP region, a trap handler of the program's own.
// Skipped, saying why, unless both variables name their files. It shows that this system runs these programs as the simulator does on
// the evaluator; it is not the verification record of spec §15, and nothing here was run on a board.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { assemble } from '../src/asm/assembler.js';
import { Hart } from '../src/core/iss.js';
import { stopKind } from '../src/isa/encoding.js';
import { H3Run, H3_KEEP, H3_PROFILE, H3_BINDINGS, MEM_WORDS, NETS } from '../src/arch/hazard3/soc.js';
import { checkBindings, ImportedRun } from '../src/hdl/imported.js';
import { mPrograms, aluPrograms, divPrograms, directedPrograms, randomProgramText } from './hdl-rv32im-programs.mjs';

const H3 = process.env.HAZARD3_DIR; const WASM = process.env.YOSYS_WASM;
const skip = H3 && WASM && existsSync(join(H3, 'hdl', 'hazard3_core.v')) && existsSync(WASM) ? false
  : 'HAZARD3_DIR (tools/hazard3/fetch.mjs) and YOSYS_WASM (tools/yosys-wasm/build.sh) do not both name their files';

const h8 = (v) => `0x${(v >>> 0).toString(16).padStart(8, '0')}`;
const BASE = 0x4000;
let NETLIST = null;
async function netlist() {
  if (!NETLIST) {
    const { elaborateSoc } = await import('../tools/hazard3/elaborate.mjs');
    NETLIST = (await elaborateSoc(WASM, H3, [...H3_KEEP])).netlist;
  }
  return NETLIST;
}

function asmH3(text, name, profile = H3_PROFILE) {
  const prog = assemble([{ name, text }], { profile });
  if (!prog.ok || (prog.profileErrors?.length ?? 0) > 0) throw new Error(`${name}: ${JSON.stringify(prog.errors ?? prog.profileErrors).slice(0, 400)}`);
  return prog;
}

/** The byte writes of a store: [[address, byte], ...]. */
const bytesOfIss = (m) => Array.from({ length: m.size }, (_, k) => [m.addr + k, (m.value >>> (8 * k)) & 0xff]);
const bytesOfH3 = (s) => [0, 1, 2, 3].filter((k) => (s.mask >>> k) & 1).map((k) => [s.addr + k, (s.data >>> (8 * k)) & 0xff]);

/**
 * The simulator's run of a program: {regs, stores, stop, instret} or {skip: reason}. stop: {kind: 'halt'|'trap', pc, cause?, a7?}.
 */
function issRun(prog, limit = 200000) {
  const hart = new Hart(prog, { profile: H3_PROFILE });
  const textEnd = Math.max(...prog.segments.filter((s) => s.executable).map((s) => s.address + s.bytes.length));
  const out = { regs: [], stores: [], stop: null, instret: 0, hart };
  for (let k = 0; k < limit; k++) {
    const pc = hart.pc;
    const w = hart.imem.read(pc, 4) >>> 0;
    if (w === 0x00000073 && hart.x[17] !== 93) return { skip: 'an ecall other than exit' };
    if ((w & 0x7f) === 0x0f && ((w >>> 12) & 7) > 1) return { skip: 'a reserved MISC-MEM encoding (the simulator: a no-operation; Hazard3: illegal)' };
    if ((w & 0x7f) === 0x73 && w !== 0x00000073 && w !== 0x00100073) return { skip: 'a privileged instruction (Zicsr, mret, wfi: Hazard3 has them, profile iss not)' };
    let rec;
    try { rec = hart.step(); } catch (e) {
      const m = e.message;
      if (/^misaligned instruction fetch/.test(m)) return { skip: 'a jump to a misaligned address' };
      if (/^misaligned \d-byte access/.test(m)) out.stop = { kind: 'trap', cause: (w & 0x7f) === 0x23 ? 6 : 4, pc };
      else if (/^unsupported instruction/.test(m)) out.stop = { kind: 'trap', cause: 2, pc };
      else return { skip: `simulator error: ${m}` };
      return out;
    }
    if (hart.d_ldSize && hart.d_ldAddr + hart.d_ldSize > MEM_WORDS * 4) return { skip: 'an access outside the SRAM' };
    if (rec.halt) {
      const kind = stopKind(rec.word, hart.x[17]);
      out.stop = kind === 'halt' ? { kind: 'halt', pc: rec.pc } : kind === 'ebreak' ? { kind: 'trap', cause: 3, pc: rec.pc } : { kind: 'trap', cause: 11, a7: 93, pc: rec.pc };
      return out;
    }
    out.instret += 1;
    if (rec.mem) {
      if (rec.mem.addr + rec.mem.size > MEM_WORDS * 4) return { skip: 'an access outside the SRAM' };
      if (rec.mem.addr < textEnd + 16) return { skip: 'a store into the code' };
      out.stores.push(...bytesOfIss(rec.mem));
    }
    if (rec.reg) out.regs.push([rec.reg.rd, rec.reg.value >>> 0]);
  }
  return { skip: 'no stop within the limit' };
}

/** Runs the program on Hazard3 and compares it with the simulator's run `ref`; returns null or what differs. */
function lockstep(run, prog, ref) {
  run.load(prog);
  const regs = []; const stores = [];
  const limit = 80 * ref.instret + 2000;
  while (!run.stop && run.cycle < limit) {
    const e = run.step();
    if (e?.reg) regs.push([e.reg.rd, e.reg.value >>> 0]);
    if (e?.store) stores.push(...bytesOfH3(e.store));
  }
  for (let i = 0; i < Math.max(regs.length, ref.regs.length); i++) {
    const a = ref.regs[i]; const b = regs[i];
    if (!a || !b || a[0] !== b[0] || a[1] !== b[1]) return `register write ${i}: simulator ${a ? `x${a[0]} = ${h8(a[1])}` : 'none'}, Hazard3 ${b ? `x${b[0]} = ${h8(b[1])}` : 'none'}`;
  }
  for (let i = 0; i < Math.max(stores.length, ref.stores.length); i++) {
    const a = ref.stores[i]; const b = stores[i];
    if (!a || !b || a[0] !== b[0] || a[1] !== b[1]) return `stored byte ${i}: simulator ${a ? `${h8(a[0])} <- ${a[1]}` : 'none'}, Hazard3 ${b ? `${h8(b[0])} <- ${b[1]}` : 'none'}`;
  }
  const s = run.stop;
  if (!s || s.kind === 'limit') return `Hazard3 did not stop within ${limit} cycles`;
  const r = ref.stop;
  if (s.kind !== r.kind || s.pc !== r.pc || (r.kind === 'trap' && (s.cause !== r.cause || s.irq !== 0 || (r.a7 !== undefined && s.a7 !== r.a7)))) {
    return `stop: simulator ${JSON.stringify(r)}, Hazard3 ${JSON.stringify(s)}`;
  }
  const x = run.x;
  for (let i = 1; i < 32; i++) if (x[i] !== ref.hart.x[i]) return `x${i} at the stop: simulator ${h8(ref.hart.x[i])}, Hazard3 ${h8(x[i])}`;
  for (let i = 0; i < MEM_WORDS; i++) if (run.sram.get(i) !== ref.hart.mem.words[i]) return `memory word ${h8(4 * i)} at the stop: simulator ${h8(ref.hart.mem.words[i])}, Hazard3 ${h8(run.sram.get(i))}`;
  return null;
}

/** The RV32IM processor's directed programs, their absolute data addresses moved from x0 to x31 = BASE. */
const moved = (p) => ({ label: p.label, text: `        li   x31, ${BASE}\n${p.text.replace(/\(x0\)/g, '(x31)')}` });

function programs() {
  const out = [];
  for (const p of [...directedPrograms(), ...mPrograms(), ...aluPrograms(), ...divPrograms()].map(moved)) out.push(p);
  const opt = { base: BASE, ecallWrite: false }; // fence.i included: Zifencei is on (F9)
  for (let s = 1; s <= 300; s++) out.push({ label: `random ${s}`, text: randomProgramText(s, opt) });
  for (let s = 1; s <= 60; s++) out.push({ label: `random divide ${s}`, text: randomProgramText(1000 + s, { ...opt, divide: true }) });
  for (let s = 1; s <= 60; s++) out.push({ label: `random misaligned ${s}`, text: randomProgramText(2000 + s, { ...opt, misaligned: true }) });
  // back-to-back store and load of one word (the SRAM's write-to-read bypass), every lane and size
  out.push({ label: 'store then load of the same word, back to back, every size and lane', text: `        li   x8, ${BASE}
        li   x1, 0x8899aabb
        li   x2, -1
        sw   x2, 0(x8)
        lw   x3, 0(x8)
        sb   x1, 0(x8)
        lw   x4, 0(x8)
        sb   x1, 1(x8)
        lw   x5, 0(x8)
        sb   x1, 2(x8)
        lbu  x6, 2(x8)
        sb   x1, 3(x8)
        lh   x9, 2(x8)
        sh   x0, 0(x8)
        lw   x10, 0(x8)
        sh   x1, 2(x8)
        lw   x11, 0(x8)
        sw   x1, 4(x8)
        sw   x2, 8(x8)
        lw   x12, 4(x8)
        lw   x13, 8(x8)
        sw   x12, 12(x8)
        lw   x14, 12(x8)
        add  x15, x14, x13
halt:   jal  x0, halt` });
  return out;
}

test('h3_soc elaborates with the run\'s nets kept; the bindings manifest names nets of the netlist; the register file and SRAM are found', { skip, timeout: 600000 }, async () => {
  const net = await netlist();
  assert.deepEqual(checkBindings(H3_BINDINGS, net), []);
  const run = new H3Run(net);
  assert.equal(run.sram.size, MEM_WORDS);
  for (const n of Object.values(NETS)) assert.doesNotThrow(() => run.ev.read(n), n);
  const frames = new ImportedRun(net, H3_BINDINGS).frames(8); // reset then 8 frames: the first fetches from 0
  assert.equal(frames.length, 8);
});

test('Hazard3 in h3_soc and the simulator: the same register writes, stores and stop on every program not left out', { skip, timeout: 1800000 }, async (t) => {
  const run = new H3Run(await netlist());
  const skipped = {}; let compared = 0; let instret = 0; let cycles = 0;
  const kinds = {};
  const fails = [];
  for (const p of programs()) {
    const prog = asmH3(p.text, `${p.label}.s`);
    const ref = issRun(prog);
    if (ref.skip) { skipped[ref.skip] = (skipped[ref.skip] ?? 0) + 1; continue; }
    const why = lockstep(run, prog, ref);
    if (why) fails.push(`${p.label}: ${why}`);
    compared += 1; instret += ref.instret; cycles += run.cycle;
    const k = ref.stop.kind === 'halt' ? 'halt' : `trap ${ref.stop.cause}`;
    kinds[k] = (kinds[k] ?? 0) + 1;
  }
  t.diagnostic(`compared ${compared} programs (${instret} instructions, ${cycles} cycles); stops ${JSON.stringify(kinds)}; left out ${JSON.stringify(skipped)}`);
  assert.deepEqual(fails, []);
  assert.ok(compared >= 150, `only ${compared} programs compared`);
  for (const k of ['halt', 'trap 3', 'trap 11', 'trap 4', 'trap 6']) assert.ok(kinds[k] > 0, `no program stopped by ${k}`);
});

test('h3_soc\'s own parts: CONSOLE and EXIT, access faults, a write to STOP, a read of CONSOLE, a trap handler of the program\'s own', { skip, timeout: 600000 }, async () => {
  const run = new H3Run(await netlist());
  const go = (text, profile) => { run.load(asmH3(text, 'soc.s', profile)); return run.run(20000); };

  assert.deepEqual(go(`        li   x5, 0x80000000
        li   x1, 72
        sb   x1, 0(x5)
        li   x1, 105
        sw   x1, 0(x5)
        li   x1, 10
        sb   x1, 0(x5)
        lw   x2, 0(x5)
        li   x1, 42
        sw   x1, 4(x5)
        addi x3, x0, 1`), { kind: 'exit', code: 42 });
  assert.equal(String.fromCharCode(...run.output), 'Hi\n');
  assert.equal(run.x[2], 0, 'CONSOLE reads 0');
  assert.equal(run.x[3], 0, 'nothing after the EXIT store retires');

  assert.deepEqual(go('        li   x5, 0x10000000\n        lw   x1, 0(x5)\nhalt:   jal  x0, halt'), { kind: 'trap', cause: 5, irq: 0, pc: 4, a7: 0 });
  assert.deepEqual(go('        li   x5, 0x8000\n        sw   x1, 0(x5)\nhalt:   jal  x0, halt'), { kind: 'trap', cause: 7, irq: 0, pc: 4, a7: 0 }); // one past the SRAM
  assert.deepEqual(go('        li   x5, 0xffff0000\n        sw   x1, 0(x5)\nhalt:   jal  x0, halt'), { kind: 'trap', cause: 7, irq: 0, pc: 4, a7: 0 });
  assert.deepEqual(go('        li   x5, 0xffff0000\n        lw   x1, 0(x5)\nhalt:   jal  x0, halt'), { kind: 'halt', pc: 8 }); // STOP reads jal x0, 0
  assert.equal(run.x[1], 0x0000006f);

  // a handler of the program's own: mtvec written, ecall and ebreak taken by it, mepc stepped over, mret; then the halt
  const priv = { ...H3_PROFILE, isa: new Set([...H3_PROFILE.isa, 'csrrw', 'csrrs', 'csrrc', 'mret']) };
  const s = go(`        la   x1, handler
        csrw mtvec, x1
        li   x10, 5
        ecall
        addi x10, x10, 1
        ebreak
        addi x10, x10, 1
halt:   jal  x0, halt
handler:
        csrr x20, mcause
        add  x21, x21, x20
        csrr x22, mepc
        addi x22, x22, 4
        csrw mepc, x22
        mret`, priv);
  assert.equal(s.kind, 'halt');
  assert.equal(run.x[10], 7);
  assert.equal(run.x[21], 11 + 3, 'mcause 11 then 3, summed by the handler');
});
