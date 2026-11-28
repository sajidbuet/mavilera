// exercise.js -- the exercise mode (spec WS-F-148): a task text and tests supplied by an
// instructor in a file opened from the user's computer, run on the user's program in the
// browser, with expected against actual for each test. The public site ships the mode, never
// test files or answers (C5). Pure JavaScript, no DOM: the same code runs under Node.js.
//
// The file (JSON, "format": "risc-vista-exercise", "version": 1):
//   arch                        optional: "riscv" (default); another architecture's file is refused (SAP-1's:
//                               src/arch/sap-1/exercise.js)
//   title, task                 strings shown to the student
//   lang                        "asm" (default) or "c": the language the program is written in
//   profile                     optional: "iss" (default) or "ch11", the laboratory profile with the platform
//                               devices (GPIO, timer, UART, NPU at 0x5000_0000), RAM of 1024 words from 0, one cycle
//                               per instruction (NPU-4); the program is assembled and run on it
//   starter                     optional: a program to start from
//   entry                       optional: a label to call as a procedure in each test (ra returns
//                               to a stop address); without it the program runs from its start
//   tests: [{ name,
//     registers: {a0: 5, a1: "arr"}   values set after reset (numbers, or labels of the program)
//     memory: [{at: "arr" | 4096, words | halves | bytes: [...]}]   data written after reset
//     expect: { registers: {...}, memory: [{at, words | halves | bytes}], output: "text", exit: n,
//               maxCycles: n (the run takes at most n cycles),
//               abi: true (no calling-convention report) }
//     limit }]                   instructions at most (default 1 000 000)
// A design exercise (Design Studio DS-2 step 5, WS-F-156; contract v16 draft; the same version 1) adds two optional members, and may
// then have no `tests`:
//   design: {base, ops?, tables?, isa?}   the design the student starts from, in the form of a share link: the id of a design file of the
//                               architecture (Descriptor.designs) and what differs from it (the tables, the instruction set); since DS-4,
//                               `ops`: datapath operations (src/hdl/graph-edit.js) applied to the base first (a component taken out), and
//                               `incomplete: true`: the starting design has errors by intent (parts to be built); it is opened all the same
//   checks: [{name, source, limit?}]   assembly programs written for the exercise, in the design's instruction set; "Check design"
//                               runs each on the working design and on the instruction-level simulator and compares them at every
//                               retired instruction (limit: instructions at most, default 20 000). Needs `design`; the architecture's
//                               `exercises.checkDesign` does the check (src/arch/riscv/design-check.js)
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { Hart, SimError } from './iss.js';
import { Platform } from '../mem/platform.js';
import { ABI_NAMES } from '../isa/encoding.js';
import { parseDesignPart } from '../shell/design-exercise.js';

export const EXERCISE_FORMAT = 'risc-vista-exercise';
const RETURN_STOP = 0xfffffff0; // where the procedure of an `entry` test returns to
const SIZES = { words: 4, halves: 2, bytes: 1 };
export const EXERCISE_PROFILES = Object.freeze(['iss', 'ch11']);

/** Register number of `x7`, `a0`, `s0`/`fp`; null if none. */
export function registerNumber(name) {
  const n = String(name).trim().toLowerCase();
  if (/^x([12]?\d|3[01])$/.test(n)) return Number(n.slice(1));
  if (n === 'fp') return 8;
  const i = ABI_NAMES.indexOf(n);
  return i >= 0 ? i : null;
}

/** Whether a parsed JSON value is an exercise file. */
export const isExercise = (o) => Boolean(o && typeof o === 'object' && o.format === EXERCISE_FORMAT);

/** Check an exercise file; returns it normalised, or throws an Error naming the first problem. */
export function parseExercise(o) {
  const fail = (m) => { throw new Error(m); };
  if (!isExercise(o)) fail(`not an exercise file (no "format": "${EXERCISE_FORMAT}")`);
  if (o.version !== 1) fail(`version ${o.version} of the exercise format is not known to this version of MAVILERA`);
  if (o.arch !== undefined && o.arch !== 'riscv') fail(`this exercise is for ${o.arch}, not RISC-V (its file has "arch": "${o.arch}")`);
  if (typeof o.title !== 'string' || !o.title.trim()) fail('the exercise has no title');
  const design = parseDesignPart(o, fail);
  if (!design.design && (!Array.isArray(o.tests) || !o.tests.length)) fail('the exercise has no tests');
  if (design.design && o.tests !== undefined && !Array.isArray(o.tests)) fail('the tests of the exercise must be a list');
  if (design.design && !(o.tests?.length || design.checks.length)) fail('the exercise has neither tests nor checks');
  const lang = o.lang ?? 'asm';
  if (!['asm', 'c'].includes(lang)) fail(`unknown language "${lang}"`);
  const profile = o.profile ?? 'iss';
  if (!EXERCISE_PROFILES.includes(profile)) fail(`unknown profile "${profile}" (${EXERCISE_PROFILES.join(' or ')})`);
  if (profile === 'ch11' && lang !== 'asm') fail('the laboratory profile takes assembly only');
  const regs = (r, where) => {
    if (r === undefined) return {};
    if (typeof r !== 'object' || Array.isArray(r)) fail(`${where}: registers must be an object`);
    for (const [k, v] of Object.entries(r)) {
      if (registerNumber(k) === null) fail(`${where}: "${k}" is not a register`);
      if (typeof v !== 'number' && typeof v !== 'string') fail(`${where}: the value of ${k} must be a number or a label`);
    }
    return r;
  };
  const mem = (m, where) => {
    if (m === undefined) return [];
    if (!Array.isArray(m)) fail(`${where}: memory must be a list`);
    for (const b of m) {
      const kinds = Object.keys(SIZES).filter((k) => Array.isArray(b?.[k]));
      if (b?.at === undefined || kinds.length !== 1) fail(`${where}: each memory block needs "at" and one of words, halves or bytes`);
    }
    return m;
  };
  const tests = (o.tests ?? []).map((t, i) => {
    const where = `test ${i + 1}${t?.name ? ` (${t.name})` : ''}`;
    if (!t || typeof t !== 'object') fail(`${where} is not an object`);
    const e = t.expect ?? {};
    if (!Object.keys(e).length) fail(`${where} expects nothing`);
    return {
      name: String(t.name ?? `Test ${i + 1}`), registers: regs(t.registers, where), memory: mem(t.memory, where),
      expect: { registers: regs(e.registers, `${where}, expect`), memory: mem(e.memory, `${where}, expect`),
        output: e.output === undefined ? null : String(e.output), exit: e.exit === undefined ? null : Number(e.exit), abi: e.abi === true,
        maxCycles: e.maxCycles === undefined ? null : Number(e.maxCycles) },
      limit: Number(t.limit ?? 1_000_000),
    };
  });
  return { title: o.title, task: String(o.task ?? ''), lang, profile, starter: o.starter === undefined ? null : String(o.starter),
    entry: o.entry === undefined ? null : String(o.entry), tests, ...design };
}


const h8 = (v) => `0x${(v >>> 0).toString(16).padStart(8, '0')}`;

/** A number, or the address of a label of the program. */
function valueOf(v, program) {
  if (typeof v === 'number') return v >>> 0;
  const s = v.trim();
  if (/^-?(0x[0-9a-f]+|0b[01]+|\d+)$/i.test(s)) return Number(s.startsWith('-') ? -Number(s.slice(1)) : Number(s)) >>> 0;
  if (!program.symbols.has(s)) throw new Error(`the program has no label "${s}"`);
  return program.symbols.get(s) >>> 0;
}

/**
 * Run every test of `ex` on an assembled program (its profile: iss, or ch11 with a fresh platform per test). Returns, per test,
 * {name, pass, error, checks: [{what, expected, actual, ok}], instructions}.
 */
export function runExercise(program, ex) {
  return ex.tests.map((t) => {
    const checks = [];
    let error = null;
    let h = null;
    try {
      h = ex.profile === 'ch11' ? new Hart(program, { profile: 'ch11', platform: new Platform(), abiCheck: true }) : new Hart(program, { profile: 'iss', abiCheck: true });
      if (ex.entry) {
        h.pc = valueOf(ex.entry, program);
        h.x[1] = RETURN_STOP;
      }
      for (const [k, v] of Object.entries(t.registers)) { const r = registerNumber(k); if (r) h.x[r] = valueOf(v, program); }
      // the procedure is entered as if called from just before the stop address, so that the
      // calling-convention check follows it to its return
      if (ex.entry) h.abiTrack((RETURN_STOP - 4) >>> 0, 0b1101111, 1, h.pc);
      for (const b of t.memory) {
        const [kind] = Object.keys(SIZES).filter((k) => Array.isArray(b[k]));
        const size = SIZES[kind];
        const at = valueOf(b.at, program);
        b[kind].forEach((v, i) => h.mem.write((at + i * size) >>> 0, size, Number(v) >>> 0));
      }
      while (!h.halted && h.pc !== RETURN_STOP && h.instret < t.limit) h.stepFast();
      if (!h.halted && h.pc !== RETURN_STOP) error = `no halt within ${t.limit.toLocaleString('en-GB')} instructions`;
    } catch (e) {
      if (!(e instanceof SimError) && !/label/.test(e.message)) throw e;
      error = e.message;
    }
    if (h && !(error && /label/.test(error))) {
      const x = t.expect;
      for (const [k, v] of Object.entries(x.registers)) {
        const r = registerNumber(k);
        const want = valueOf(v, program);
        checks.push({ what: `${k}`, expected: show(want), actual: show(h.x[r]), ok: h.x[r] === want });
      }
      for (const b of x.memory) {
        const [kind] = Object.keys(SIZES).filter((k) => Array.isArray(b[k]));
        const size = SIZES[kind];
        const at = valueOf(b.at, program);
        b[kind].forEach((v, i) => {
          const addr = (at + i * size) >>> 0;
          const mask = size === 4 ? 0xffffffff : (1 << (8 * size)) - 1;
          const want = (Number(v) & mask) >>> 0;
          const got = h.mem.read(addr, size) >>> 0;
          checks.push({ what: `${typeof b.at === 'string' ? b.at : h8(at)}[${i}] (${h8(addr)})`, expected: show(want), actual: show(got), ok: got === want });
        });
      }
      if (x.output !== null) {
        const got = String.fromCharCode(...h.output);
        checks.push({ what: 'output', expected: JSON.stringify(x.output), actual: JSON.stringify(got), ok: got === x.output });
      }
      if (x.exit !== null) checks.push({ what: 'exit code', expected: String(x.exit), actual: h.exitCode === null ? '—' : String(h.exitCode | 0), ok: h.exitCode !== null && (h.exitCode | 0) === x.exit });
      if (x.maxCycles !== null) checks.push({ what: 'cycles', expected: `at most ${x.maxCycles}`, actual: String(h.cycle || h.instret), ok: !error && (h.cycle || h.instret) <= x.maxCycles });
      if (x.abi) checks.push({ what: 'calling convention', expected: 'kept', actual: h.abiViolations.length ? h.abiViolations[0] : 'kept', ok: !h.abiViolations.length });
    }
    return { name: t.name, pass: !error && checks.every((c) => c.ok), error, checks, instructions: h?.instret ?? 0 };
  });
}

const show = (v) => `${v | 0} (${h8(v)})`;
