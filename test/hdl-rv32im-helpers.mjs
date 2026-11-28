// hdl-rv32im-helpers.mjs -- shared by test/hdl-rv32im*.test.mjs (DS-3b step 2, HDL Design Studio roadmap §9.5): the design file of the application's
// own RV32IM processor (content/designs/riscv-rv32im.json) and its lowered netlist, the comparison of the processor (src/arch/riscv/design-rv32im.js)
// with the instruction-level simulator (src/core/iss.js, profile `rv32im`) at every retirement, with the stop, the final registers, the whole data
// memory and the console output, ready schedules, and the programs: those that exist (shipped examples and templates, the book's programs read at
// test time), programs written for MAVILERA for each of the ten instructions the Chapter 8 processor lacks, for M, for every stop and fault, and a
// seeded generator of random RV32IM programs of our own (no third-party suite). It holds no test. Nothing from the book's RTL is read here.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

import { assemble } from '../src/asm/assembler.js';
import { Hart, run } from '../src/core/iss.js';
import { PROFILES } from '../src/core/profiles.js';
import { stopKind } from '../src/isa/encoding.js';
import { loadDesign, DesignRv32im } from '../src/arch/riscv/design-rv32im.js';
import { issRecord, RETIREMENT_FIELDS } from '../src/arch/riscv/design-check.js';
import { ROOT, BOOK, xorshift } from './hdl-emit-helpers.mjs';
import { ROOT_URL, fsFetch } from './design-files-helpers.mjs';

export { ROOT, BOOK, xorshift };
export const SIM_DIR = process.env.MES_BOOK_SIM ?? join(BOOK, 'code', 'sim');
export const RV = await loadDesign('riscv-rv32im', ROOT_URL, fsFetch);
export const DESIGN = RV.design;
export const NETLIST = RV.netlist;
export const WORDS = PROFILES.rv32im.words;
/** A new processor (the netlist is lowered once). No history unless asked for (historyLimit): these tests do not step back, and a history costs time. */
export const newProcessor = (options) => new DesignRv32im(NETLIST, DESIGN, { historyLimit: 0, ...options });

const json = (...p) => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));

/** Assembles `text` for the profile rv32im; throws if it does not assemble (a test's own program must). */
export function asm(text, name = 'test.s') {
  const prog = assemble([{ name, text }], { profile: 'rv32im' });
  if (!prog.ok || (prog.profileErrors?.length ?? 0) > 0) throw new Error(`${name} does not assemble for rv32im: ${JSON.stringify(prog.errors ?? prog.profileErrors).slice(0, 400)}`);
  return prog;
}

/** A program that is one executable segment at address 0 (the words of a hex file). */
export const wordsProgram = (words, data = []) => ({
  ok: true, entry: 0,
  segments: [{ address: 0, executable: true, bytes: new Uint8Array(new Uint32Array(words.map((w) => w >>> 0)).buffer) },
    ...(data.length ? [{ address: 0, executable: false, bytes: new Uint8Array(new Uint32Array(data.map((w) => w >>> 0)).buffer) }] : [])],
});

// ---- the comparison with the simulator -----------------------------------------------------------------------------------------------

const h8 = (v) => `0x${(v >>> 0).toString(16).padStart(8, '0')}`;
/** What the simulator says for an unsupported ecall; the processor's text names the processor, so the two are compared by the a7 they name. */
const ecallA7 = (text) => /^unsupported ecall a7=(\d+)$/.exec(text)?.[1] ?? /^ecall with a7 = (\d+) is not implemented by the RV32IM pipelined processor/.exec(text)?.[1] ?? null;

/**
 * Properties of the design's own nets that no retirement shows (the adapter never applies the clock edge of a stop): no byte strobe while dmem_ready is 0
 * or for a misaligned access, and no register write or store in the clock edge in which an instruction in WB carries a stop. A description, or null.
 */
export function invariantViolation(p, s) {
  const be = p.ev.read('dm_be_mem');
  if (!s.dmem_ready && be) return 'a byte strobe while dmem_ready is 0';
  if (p.ev.read('misal_mem') && be) return 'a byte strobe for a misaligned access';
  if (s.stop_wb && p.ev.read('reg_we')) return 'a register write at the clock edge of a stop';
  if (s.stop_wb && p.ev.read('mem_we')) return 'a store at the clock edge of a stop';
  return null;
}

/** Whether an instruction word is div, divu, rem or remu (opcode OP, funct7 0000001, funct3 100 to 111). */
export const isDivideWord = (w) => (w & 0x7f) === 0x33 && ((w >>> 25) & 0x7f) === 1 && ((w >>> 12) & 7) >= 4;

/** The cycles an instruction held in EX for a division spends there when nothing else holds EX: the divider's start cycle and its 32 iterations, the `done` cycle (DS-3b step 6b). */
export const DIVIDE_CYCLES = 34;

/**
 * A probe of the division control (DS-3b step 6b-2), called once per cycle before the edge, with the processor and the cycle's signals. It follows each
 * occupant of EX and returns a description of a violation, or null: a second division started for the same instruction (the restart hazard: the divider
 * accepts a start whenever it is idle and not done); an instruction that left EX before its division was complete, or after a number of starts other than
 * one; a divide that held EX for other than DIVIDE_CYCLES cycles in a run in which the data memory never held it; an EX/MEM register that kept an instruction
 * in the cycle after the bubble was asked for (clear_mem); an encoding that is illegal but looks like a divide that started a division; the operands of a
 * divide in EX (src_a_ex, src_b_ex) that change while it waits; a stall, flush or redirect asked for by the hazard unit in a cycle in which a divide waits in EX (a
 * divide in EX is neither a load nor a branch, so none can be). It counts what it
 * saw in `seen` (starts, hold cycles, completions that waited, ...), for the coverage assertions.
 */
export function divideProbe() {
  let prev = null; let starts = 0; let cycles = 0; let memSeen = false; let ops = [0, 0];
  const seen = { starts: 0, holdCycles: 0, finCycles: 0, doneWhileMemStall: 0, leftAfterWait: 0, backToBack: 0, bubbles: 0, bothHolds: 0, leaves: 0, leavesUnheld: 0 };
  const probe = (p, s) => {
    const r = (n) => p.ev.read(n);
    const exDiv = r('div_ex'); const stall = s.div_stall; const busy = r('div_busy'); const done = r('div_done'); const fin = r('div_fin');
    if (prev && prev.clearMem && s.valid_mem) return 'EX/MEM kept an instruction while a divide waited in EX (no bubble)';
    if (prev && prev.clearMem) seen.bubbles += 1;
    if (stall && !isDivideWord(s.instr_ex)) return 'EX waited for a division, but its instruction is not a divide or remainder';
    // a divide in EX is neither a load nor a branch or jump, so while it waits the hazard unit asks for no stall, no flush and no redirect: a flush is of younger instructions only
    if (stall && (s.stall_if || s.stall_id || s.flush_id || s.flush_ex || s.PCSel_ex || s.load_use)) return 'the hazard unit asked for a stall, a flush or a redirect while a divide waited in EX';
    if (stall && r('is_md_ex') && r('funct3_ex') >= 4 && s.valid_ex && r('event_ex') !== 0) return 'an illegal word that looks like a divide started a division';
    const fresh = prev === null || prev.adv === 1; // EX took a new occupant at the last edge
    if (fresh) { if (prev && prev.div && prev.adv === 1 && exDiv) seen.backToBack += 1; starts = 0; cycles = 0; memSeen = false; }
    if (exDiv) { // the operands of a divide in EX stay what they were in its first cycle (EX re-latches the forwarded values while it is held, so the drawing shows them steady)
      const a = r('src_a_ex'); const b = r('src_b_ex');
      if (fresh) { ops = [a, b]; } else if (a !== ops[0] || b !== ops[1]) return 'the operands of a divide waiting in EX changed';
    }
    if (stall && !busy && !done) { starts += 1; seen.starts += 1; }
    if (starts > 1) return 'a second division was started for the same instruction in EX';
    if (exDiv) { cycles += 1; seen.holdCycles += 1; if (s.mem_stall) memSeen = true; }
    if (fin) seen.finCycles += 1;
    if (done && s.mem_stall) seen.doneWhileMemStall += 1;
    if (stall && s.mem_stall) seen.bothHolds += 1;
    if (exDiv && s.adv_en) {
      seen.leaves += 1;
      if (!(done || fin)) return 'a divide left EX before its division was complete';
      if (starts !== 1) return `a divide left EX after ${starts} division starts`;
      if (!memSeen) { seen.leavesUnheld += 1; if (cycles !== DIVIDE_CYCLES) return `a divide held EX for ${cycles} cycles, not ${DIVIDE_CYCLES}`; } else seen.leftAfterWait += 1;
    }
    prev = { adv: s.adv_en, clearMem: s.clear_mem, div: exDiv };
    return null;
  };
  probe.seen = seen;
  return probe;
}

/**
 * Runs the program on the processor and on the simulator and compares them at every retirement (the fields of RETIREMENT_FIELDS, `order` and
 * `cycle` aside), then at the stop: the stop kind (halt, ebreak, exit) or the error text (the ecall text by its a7), the instruction's address,
 * the registers, the whole data memory and the console output. Returns {ok, retired, cycles, stop, error?, what?, kinds: Set (stop kind)}.
 * @param {DesignRv32im} proc a processor (loaded here)
 * @param {{ready?: Function | null, limit?: number, profile?: string, onRetire?: Function}} [options]
 */
export function compare(proc, prog, { ready = null, limit = 200_000, onRetire = null, onCycle = null, beforeIss = null } = {}) {
  proc.load(prog);
  proc.setReady(ready);
  const hart = new Hart(prog, { profile: 'rv32im' });
  const probe = divideProbe();
  const res = { ok: true, retired: 0, cycles: 0, stop: null, divide: probe.seen };
  const fail = (what) => { res.ok = false; res.what = `${what} (after ${res.retired} instructions, cycle ${proc.cycle})`; res.cycles = proc.cycle; return res; };
  for (;;) {
    if (proc.cycle >= limit) return fail('no stop within the cycle limit');
    const viol = invariantViolation(proc, proc.signals()) ?? probe(proc, proc.signals());
    if (viol) return fail('invariant: ' + viol);
    if (onCycle) onCycle(proc.signals(), proc);
    const before = proc.lastRetirement;
    const r = proc.step();
    if (proc.lastRetirement !== before) {
      const b = proc.lastRetirement;
      let rec; let err = null;
      if (beforeIss) beforeIss(b, hart, proc);
      try { rec = hart.step(); } catch (e) { err = e.message; }
      if (err !== null || !rec || rec.halt) return fail(`the processor retired ${h8(b.pc)} (${h8(b.insn)}), the simulator ${err !== null ? `stopped with "${err}"` : 'halted'}`);
      const a = issRecord(hart, rec, res.retired);
      for (const f of RETIREMENT_FIELDS) if (a[f] !== b[f]) return fail(`${h8(b.pc)} (${h8(b.insn)}): field ${f}: simulator ${h8(a[f])}, processor ${h8(b[f])}`);
      res.retired += 1;
      if (onRetire) onRetire(b, a, hart);
    }
    if (r === 'step') continue;
    res.stop = r;
    res.cycles = proc.cycle;
    let rec = null; let err = null;
    try { rec = hart.step(); } catch (e) { err = e.message; }
    if (r === 'halt') {
      if (err !== null) return fail(`the processor halted at ${h8(proc.haltPc)}, the simulator stopped with "${err}"`);
      if (!rec || !rec.halt) return fail(`the processor halted at ${h8(proc.haltPc)}, the simulator did not halt`);
      const kind = stopKind(rec.word, hart.x[17]);
      if (kind !== proc.stop) return fail(`stop kind: simulator ${kind}, processor ${proc.stop}`);
      if (rec.pc !== proc.haltPc) return fail(`halt address: simulator ${h8(rec.pc)}, processor ${h8(proc.haltPc)}`);
      res.kind = kind;
    } else {
      if (err === null) return fail(`the processor stopped with "${proc.error}", the simulator did not (it ${rec?.halt ? 'halted' : 'retired an instruction'})`);
      const a7p = ecallA7(proc.error); const a7s = ecallA7(err);
      if (a7p !== null || a7s !== null) { if (a7p !== a7s) return fail(`unsupported ecall: simulator "${err}", processor "${proc.error}"`); } else if (err !== proc.error) return fail(`error text: simulator "${err}", processor "${proc.error}"`);
      if (hart.pc !== proc.errorPc) return fail(`error address: simulator ${h8(hart.pc)}, processor ${h8(proc.errorPc)}`);
      res.error = err;
      res.kind = 'error';
    }
    for (let i = 0; i < 32; i++) if (hart.x[i] !== proc.x[i]) return fail(`x${i} at the stop: simulator ${h8(hart.x[i])}, processor ${h8(proc.x[i])}`);
    const words = proc.dataWords;
    for (let i = 0; i < WORDS; i++) if (hart.mem.words[i] !== words[i]) return fail(`data word ${i} at the stop: simulator ${h8(hart.mem.words[i])}, processor ${h8(words[i])}`);
    if (hart.output.length !== proc.output.length || hart.output.some((v, i) => v !== proc.output[i])) return fail(`console output: simulator ${JSON.stringify(String.fromCharCode(...hart.output))}, processor ${JSON.stringify(proc.outputText)}`);
    return res;
  }
}

/** A ready schedule from a seed: each cycle the two inputs are 0 with the given probabilities (percent). Deterministic in (seed, cycle). */
export function randomReady(seed, { imem = 30, dmem = 30 } = {}) {
  const memo = [];
  const rnd = xorshift(seed >>> 0 || 1);
  return (cycle) => {
    while (memo.length <= cycle) memo.push({ imem: rnd() % 100 < imem ? 0 : 1, dmem: rnd() % 100 < dmem ? 0 : 1 });
    return memo[cycle];
  };
}

/**
 * A ready schedule with long stretches: the data memory is not ready for a stretch of 1 to `maxStretch` cycles, then ready for a stretch of 1 to `maxStretch`
 * cycles, and so on; the instruction memory is not ready at random with `imem` percent. A store or a load that meets a stretch waits in MEM for as long as it lasts, so
 * that the data memory holds EX for longer than a division takes. Deterministic in (seed, cycle).
 */
export function burstyReady(seed, { imem = 15, maxStretch = 45 } = {}) {
  const memo = [];
  const rnd = xorshift(seed >>> 0 || 1);
  let left = 0; let low = rnd() % 2 === 0;
  return (cycle) => {
    while (memo.length <= cycle) {
      if (left === 0) { low = !low; left = 1 + (rnd() % maxStretch); }
      left -= 1;
      memo.push({ imem: rnd() % 100 < imem ? 0 : 1, dmem: low ? 0 : 1 });
    }
    return memo[cycle];
  };
}

// ---- the programs that exist -------------------------------------------------------------------------------------------------------------

/** Whether the simulator stops on the program within limit instructions, and not on a word 0 (the one rule the processor does not share: it takes a fetched word 0 as a bubble). */
export function stopsCleanly(prog, limit = 60_000) {
  const hart = new Hart(prog, { profile: 'rv32im' });
  try { run(hart, limit); return true; } catch (e) { return !/^no halt within/.test(e.message) && !/^unsupported instruction 0x00000000 /.test(e.message); }
}

/** [{label, prog, kind}]: shipped examples and templates (asm) that assemble for rv32im, and the book's programs (Chapter 6 sources, Chapter 8 hex files, the simulator's test sources) when present. */
export function existingPrograms() {
  const out = [];
  const tryAsm = (label, name, text, kind) => {
    const prog = assemble([{ name, text }], { profile: 'rv32im' });
    if (prog.ok && (prog.profileErrors?.length ?? 0) === 0 && stopsCleanly(prog)) out.push({ label, prog, kind });
  };
  for (const dir of ['examples', 'templates']) {
    for (const e of json('content', dir, 'index.json')[dir]) {
      if ((e.lang ?? 'asm') !== 'asm') continue;
      tryAsm(`${dir}/${e.file}`, e.file, readFileSync(join(ROOT, 'content', dir, e.file), 'utf8'), 'shipped');
    }
  }
  const c6 = join(BOOK, 'code', 'chapter06', 'programs');
  if (existsSync(c6)) {
    for (const name of readdirSync(c6).filter((p) => p !== 'ext' && existsSync(join(c6, p, 'prog.s')))) tryAsm(`book:chapter06/${name}`, join(c6, name, 'prog.s'), readFileSync(join(c6, name, 'prog.s'), 'utf8'), 'book');
  }
  const c8 = join(BOOK, 'code', 'chapter08', 'programs');
  if (existsSync(c8)) {
    for (const name of readdirSync(c8).filter((n) => existsSync(join(c8, n, 'prog.hex')))) {
      const words = readFileSync(join(c8, name, 'prog.hex'), 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l) => parseInt(l, 16) >>> 0);
      const prog = wordsProgram(words);
      if (stopsCleanly(prog)) out.push({ label: `book:chapter08/${name}`, prog, kind: 'book' });
    }
  }
  const sim = join(SIM_DIR, 'tests', 'asm');
  for (const name of ['arraysum.s', 'bytes.s', 'divcases.s', 'fact.s', 'isa_all.s']) {
    if (existsSync(join(sim, name))) tryAsm(`book:sim/${name}`, name, readFileSync(join(sim, name), 'utf8'), 'book');
  }
  return out;
}

