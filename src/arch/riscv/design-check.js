// design-check.js -- the check of a single-cycle design against the instruction-level simulator (HDL Design Studio DS-2,
// roadmap §5.5 and §9.3): the design's processor (design-single.js DesignSingleCycle, from the netlist) and the ISS
// (src/core/iss.js, which executes all of RV32I) run the same program on the same memory organisation (the Chapter 6
// profile: Harvard, 256 words each, base 0), and the two are compared at every retired instruction, not every cycle. Each
// gives one retirement record per instruction, in the fields of the RISC-V Formal Interface (RVFI) that a single-issue
// processor without CSRs needs:
//   { order, pc, insn, pcNext, rd, rdWdata, memAddr, memRmask, memRdata, memWmask, memWdata }
// order: instructions retired before this one (0 for the first); pc, insn: its address and word; pcNext: the address of the
// next instruction; rd, rdWdata: the register written and the value (rd 0: no register write, rdWdata 0); memAddr: the byte
// address of a data memory access (0 when there is none); memRmask, memRdata: the bytes read (0b1111 for lw) and the word
// at the aligned address; memWmask, memWdata: the bytes written (0b1111 for sw) and the data (0 when nothing is written).
// The comparison stops at the first instruction whose records differ (the first field that differs, in the order above)
// or where the two stop differently: the processors agree on a stop when both halt (the halt word, ebreak, ecall with
// a7 = 93; the halting instruction is not retired) at the same pc, or both stop with an error at the same pc. Error texts are
// not compared. A design that stops on an instruction the simulator executes (for instance a removed mnemonic, or, in the
// chapter designs, ecall with a7 = 64, which the simulator performs as a write) is reported as a stop mismatch. The console
// output is not compared (the bytes it writes are in the data memory, whose stores are).
// What this shows: that the netlist agrees with the ISS, at retirement, on the programs given. It does not show that the
// design is correct on other programs, and it is not the verification record of spec §15.
// assembleForDesign assembles for a design's own instruction set (`hardware.isa`): it accepts exactly those mnemonics.
// The C subset compiler (src/cc/) stays at the Chapter 6 subset: it does not read a design's instruction set.
// DS-3 step 4: the same check for the multicycle (Chapter 7) and pipelined (Chapter 8) designs and their extensions with M. Their processors
// (design-multi.js, design-pipe.js) are run cycle by cycle and an instruction counts when it completes (its retirement record: the last cycle of a
// multicycle instruction, the write-back of a pipelined one); the simulator runs on the memory organisation of the design's profile with RV32I and
// M known. A processor that completes nothing in STALL_CYCLES cycles is a stop mismatch ('hang'). A pipelined processor finds an error in EX, before the
// instructions ahead of it have completed, so for it an error is compared as a stop only and not at an address. Without an exercise, "Check design"
// runs the standard programs of design-check-programs.js (`standardPrograms`).
// DS-3b step 5a: the same check for the RV32IM processor (profile 'rv32im', design-rv32im.js, ready inputs at 1; it judges its stops in WB,
// so an error is compared at its address); its standard programs include those of the ten instructions the chapter processors lack.
// checkExerciseDesign (DS-2 step 5, WS-F-156) is the exercise's "Check design": it runs the check programs of a design exercise on the
// working design and reports, for each, agreement or the first difference, in words (Descriptor.exercises.checkDesign, contract v16 draft).
// Loaded on demand (WS-N-011), when a student presses "Check design": src/arch/riscv/index.js imports it dynamically, nothing else does.
// Pure: no DOM; usable headless and by the exercise check.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { assemble } from '../../asm/assembler.js';
import { Hart } from '../../core/iss.js';
import { PROFILES, profileWithIsa, RV32I_ISA } from '../../core/profiles.js';
import { decodeMnemonic } from '../../isa/encoding.js';
import { disassemble } from '../../asm/disassembler.js';
import { DesignSingleCycle, createDesignProcessor, designProblems } from './design-single.js';
import { DesignMulticycle, designFrom as multicycleFrom } from './design-multi.js';
import { DesignPipeline, designFrom as pipelineFrom } from './design-pipe.js';
import { DesignRv32im, designFrom as rv32imFrom } from './design-rv32im.js';
import { CHECK_PROGRAMS, ADDED_CHECK_PROGRAMS } from './design-check-programs.js';
import { RISCV_STRINGS } from './strings.js';
import { sourceProblems } from '../../hdl/sources.js';
import { LIBRARY } from '../../hdl/library.js';

/** The fields of a retirement record, in the order in which the comparison looks at them. */
export const RETIREMENT_FIELDS = Object.freeze(['pc', 'insn', 'pcNext', 'rd', 'rdWdata', 'memAddr', 'memRmask', 'memRdata', 'memWmask', 'memWdata']);

/** The profile the simulator runs under: the Chapter 6 memory organisation, every RV32I instruction known. */
export const REFERENCE_PROFILE = profileWithIsa('ch06', RV32I_ISA);

const M_MNEMONICS = ['mul', 'mulh', 'mulhsu', 'mulhu', 'div', 'divu', 'rem', 'remu'];
/** Cycles without a retired instruction after which a multicycle or pipelined design is reported as stalled (an instruction takes at most five). */
export const STALL_CYCLES = 64;
const referenceProfiles = new Map();
/** The profile the simulator runs a design's programs under (DS-3): the memory organisation of the design's profile, RV32I and M known. */
export function referenceProfile(profileId) {
  if (profileId === 'ch06') return REFERENCE_PROFILE;
  if (!referenceProfiles.has(profileId)) referenceProfiles.set(profileId, profileWithIsa(profileId, [...RV32I_ISA, ...M_MNEMONICS]));
  return referenceProfiles.get(profileId);
}

/**
 * The processor generated from a design, by the design's profile: single-cycle (Chapter 6), multicycle (Chapter 7), pipelined (Chapter 8) or
 * the application's own RV32IM pipelined processor (profile 'rv32im', design-rv32im.js; both ready inputs stay at 1).
 * The design must be free of error-level problems (it is lowered here, as `lower` does).
 */
export function createCheckProcessor(design) {
  const id = designProfileId(design);
  if (id === 'ch07') return multicycleFrom(design).create(null, { historyLimit: 0 });
  if (id === 'ch08') return pipelineFrom(design).create(null, { historyLimit: 0 });
  if (id === 'rv32im') return rv32imFrom(design).create({ historyLimit: 0 });
  return createDesignProcessor(design, { historyLimit: 0 });
}

/**
 * The profile a design's programs are assembled and run under: the design's own `profile` (DS-3: 'ch07' for the multicycle designs,
 * 'ch08' for the pipelined ones, which differ from Chapter 6 in memory organisation and data base), else 'ch06' (the single-cycle
 * design file carries none). A `profile` that is not a shipped profile is refused.
 * @param {object} design
 * @returns {string} a key of PROFILES
 */
export function designProfileId(design) {
  const id = design?.profile;
  if (id === undefined || id === null) return 'ch06';
  if (typeof id !== 'string' || !Object.hasOwn(PROFILES, id)) throw new Error(`The design names the profile ${JSON.stringify(id)}, which is not a profile of this application.`);
  return id;
}

/**
 * Assembles for a design: exactly the mnemonics of `design.hardware.isa` are accepted (the others are profile errors of the
 * result, as in `assemble`); the memory organisation is that of the design's profile (`designProfileId`: Chapter 6 unless the design
 * names another).
 * @param {object} design a form-2 design with `hardware.isa`
 * @param {string | {name: string, text: string}[]} sources as `assemble`
 * @param {object} [options] the other options of `assemble` (not `profile`)
 */
export function assembleForDesign(design, sources, options = {}) {
  const isa = design?.hardware?.isa;
  if (!Array.isArray(isa) || !isa.length) throw new Error('The design declares no instruction set (hardware.isa), so a program cannot be assembled for it.');
  return assemble(sources, { ...options, profile: profileWithIsa(designProfileId(design), isa) });
}

/** The reference record of one instruction the simulator retired (`rec` from Hart.step(); `hart` after the step). Also read by the
 *  adapter tests of the multicycle and pipelined designs (test/hdl-adapter-multi.test.mjs, hdl-adapter-pipe.test.mjs). */
export function issRecord(hart, rec, order) {
  const r = { order, pc: rec.pc >>> 0, insn: rec.word >>> 0, pcNext: rec.nextPc >>> 0, rd: 0, rdWdata: 0, memAddr: 0, memRmask: 0, memRdata: 0, memWmask: 0, memWdata: 0 };
  if (rec.reg) { r.rd = rec.reg.rd; r.rdWdata = rec.reg.value >>> 0; }
  if (hart.d_ldSize) {
    r.memAddr = hart.d_ldAddr >>> 0;
    r.memRmask = ((1 << hart.d_ldSize) - 1) << (hart.d_ldAddr & 3);
    r.memRdata = hart.mem.read(hart.d_ldAddr & ~3, 4) >>> 0;
  }
  if (rec.mem) {
    r.memAddr = rec.mem.addr >>> 0;
    r.memWmask = ((1 << rec.mem.size) - 1) << (rec.mem.addr & 3);
    r.memWdata = rec.mem.value >>> 0;
  }
  return r;
}

/** The next event of the simulator: {kind: 'retire', record} | {kind: 'halt', pc} | {kind: 'error', pc, message}. */
function issStep(hart, order) {
  let rec;
  const pc = hart.pc;
  try { rec = hart.step(); } catch (e) { return { kind: 'error', pc, message: e.message }; }
  if (!rec || rec.halt) return { kind: 'halt', pc }; // the halt word, ebreak, ecall exit: not retired, as in the processor
  return { kind: 'retire', record: issRecord(hart, rec, order) };
}

/** The next event of the design's processor, in the same shape. */
function designStep(proc) {
  const pc = proc.pc;
  const r = proc.step();
  if (r === 'halt') return { kind: 'halt', pc };
  if (r === 'error') return { kind: 'error', pc, message: proc.error };
  return { kind: 'retire', record: proc.lastRetirement };
}

/**
 * The next event of a multicycle or pipelined processor, which is run cycle by cycle until an instruction completes: its retirement record,
 * or the halt (`haltPc`), an error (the address of the instruction in the multicycle processor; none in the pipelined one, whose error is
 * found in EX before the instructions ahead of it have completed), or `{kind: 'hang'}` when `STALL_CYCLES` cycles complete nothing.
 */
function cycleStep(proc) {
  const before = proc.lastRetirement;
  for (let n = 0; n < STALL_CYCLES; n++) {
    const r = proc.step();
    if (r === 'halt') return { kind: 'halt', pc: proc.haltPc ?? proc.pc };
    // the error is at an address in the multicycle processor and in the RV32IM one (which judges it in WB, after the older instructions)
    if (r === 'error') return { kind: 'error', pc: proc instanceof DesignMulticycle ? proc.instr_pc : proc instanceof DesignRv32im ? proc.errorPc : null, message: proc.error };
    if (proc.lastRetirement !== before) return { kind: 'retire', record: proc.lastRetirement };
  }
  return { kind: 'hang' };
}

/**
 * Compares a design's processor with the instruction-level simulator on a program, at every retired instruction.
 * @param {object | DesignSingleCycle} subject a form-2 design with `hardware.isa` (lowered here; a design that does not
 *   validate throws, as `lower` does) or a DesignSingleCycle (it is loaded with the program and run from the start)
 * @param {object} program an assembled program (or {segments}), for the Chapter 6 memory organisation
 * @param {{maxRetired?: number}} [options] maxRetired: instructions after which the comparison stops (default 20000)
 * @returns {{ok: boolean, retired: number, stop: 'halt'|'error'|'limit'|'mismatch', mismatch?: {order: number, pc: number,
 *   insn: number, mnemonic: string|null, field: string, expected: *, actual: *, detail?: string}}} `retired` is the number of
 *   instructions retired by both with equal records; `stop` how the comparison ended (both halted, both stopped with an
 *   error, the limit reached, or 'mismatch' with ok false); `mismatch` the first difference, with `expected` the simulator's
 *   value and `actual` the design's (for the field `stop`: 'retire', 'halt' or 'error'; `detail` then has both error texts)
 */
export function compareWithIss(subject, program, { maxRetired = 20_000 } = {}) {
  const isProc = subject instanceof DesignSingleCycle || subject instanceof DesignMulticycle || subject instanceof DesignPipeline || subject instanceof DesignRv32im;
  const proc = isProc ? subject : createCheckProcessor(subject);
  // DS-3: the multicycle and pipelined processors take several cycles an instruction and run on the memory organisation of their own chapter
  // (DS-3b: the RV32IM processor, on that of profile rv32im)
  const cycles = proc instanceof DesignMulticycle || proc instanceof DesignPipeline || proc instanceof DesignRv32im;
  proc.load(program);
  const hart = new Hart(program, { profile: referenceProfile(proc instanceof DesignMulticycle ? 'ch07' : proc instanceof DesignPipeline ? 'ch08' : proc instanceof DesignRv32im ? 'rv32im' : 'ch06') });
  let retired = 0;
  const miss = (order, pc, insn, field, expected, actual, detail) => ({
    ok: false, retired, stop: 'mismatch', mismatch: { order, pc, insn, mnemonic: insn === null ? null : decodeMnemonic(insn), field, expected, actual, ...(detail ? { detail } : {}) },
  });
  while (retired < maxRetired) {
    // where the simulator is and the word there (a processor that runs cycle by cycle is not at the instruction between its cycles)
    const pcBefore = cycles ? hart.pc : proc.pc;
    const insnBefore = cycles ? hart.imem.read(hart.pc & ~3, 4) >>> 0 : proc.evaluate().signals.instr;
    const a = issStep(hart, retired); // the simulator first: what is expected
    const b = cycles ? cycleStep(proc) : designStep(proc);
    if (a.kind !== 'retire' || b.kind !== 'retire') {
      if (a.kind !== b.kind) {
        return miss(retired, a.kind === 'retire' ? a.record.pc : a.pc, a.kind === 'retire' ? a.record.insn : insnBefore, 'stop', a.kind, b.kind,
          `simulator: ${a.kind === 'error' ? a.message : a.kind}; design: ${b.kind === 'error' ? b.message : b.kind}`);
      }
      if (b.pc !== null && (a.pc >>> 0) !== (b.pc >>> 0)) return miss(retired, pcBefore, insnBefore, 'pc', a.pc >>> 0, b.pc >>> 0);
      return { ok: true, retired, stop: a.kind };
    }
    for (const f of RETIREMENT_FIELDS) {
      if (a.record[f] !== b.record[f]) return miss(retired, a.record.pc, a.record.insn, f, a.record[f], b.record[f]);
    }
    retired += 1;
  }
  return { ok: true, retired, stop: 'limit' };
}

// ---- the exercise's "Check design" ------------------------------------------------------------------------------------------

const C = RISCV_STRINGS.design.check;
const h8 = (v) => `0x${(v >>> 0).toString(16).padStart(8, '0')}`;
const word = (v) => `${v | 0} (${h8(v)})`;
const mask = (v) => `0b${(v >>> 0).toString(2).padStart(4, '0')}`;
/** How each field of a retirement record is shown (a difference is shown as the simulator's value against the design's). */
const SHOW = { pc: h8, insn: h8, pcNext: h8, rd: (v) => `x${v}`, rdWdata: word, memAddr: h8, memRmask: mask, memRdata: word, memWmask: mask, memWdata: word };

/** The difference `m` (compareWithIss's mismatch), in words: {sentence, rows: [{what, expected, actual}]}. */
function describeMismatch(m) {
  if (m.field === 'stop') {
    const sim = C.stops[m.expected];
    const design = C.stops[m.actual];
    return { sentence: `${C.stopDetail(sim, design)}${m.detail ? ` (${m.detail})` : ''}`, rows: [{ what: C.fields.stop, expected: sim, actual: design }] };
  }
  const rd = (m.insn >>> 7) & 31;
  const what = m.field === 'rdWdata' ? C.fields.rdWdata(rd) : C.fields[m.field];
  const expected = SHOW[m.field](m.expected);
  const actual = SHOW[m.field](m.actual);
  return { sentence: C.detail(what, expected, actual), rows: [{ what, expected, actual }] };
}

/**
 * The standard check programs that apply to a design ({name, source, limit}): all of design-check-programs.js except those that need an
 * instruction the design does not declare (the M program for a design without the multiplier; the programs of the instructions the chapter
 * processors lack, `ADDED_CHECK_PROGRAMS`, for every design but the RV32IM one). `needs` is a mnemonic or a list of them.
 */
export function standardPrograms(design) {
  const isa = new Set(design?.hardware?.isa ?? []);
  return [...CHECK_PROGRAMS, ...ADDED_CHECK_PROGRAMS].filter((p) => [p.needs ?? []].flat().every((m) => isa.has(m))).map((p) => ({ name: C.programs[p.id], source: p.source, limit: 5_000 }));
}

/**
 * The "Check design" of a design exercise (and, with no exercise, of the workspace): every check program of `exercise` ({name, source, limit}) is assembled for the design's
 * own instruction set and compared with the instruction-level simulator at every retired instruction (compareWithIss). A design with
 * an error-level problem is not checkable (it does not run). Pure; nothing is stored.
 * @param {object} design the working design, form 2
 * @param {{checks: {name: string, source: string, limit?: number}[]}} exercise a parsed design exercise (src/core/exercise.js)
 * @returns {{checkable: boolean, ok: boolean, what: string, columns: {what: string, expected: string, actual: string}, reason?: string,
 *   compared: number, programs: {name: string, pass: boolean, summary: string, rows: {what: string, expected: string, actual: string}[],
 *   compared: number, mismatch?: object}[]}} `compared`: retired instructions compared in all (those that agreed); `programs[].mismatch`
 *   is compareWithIss's, when the design differs
 */
export function checkExerciseDesign(design, exercise = null) {
  const cycles = designProfileId(design) !== 'ch06';
  const out = { checkable: true, ok: false, what: cycles ? `${C.what} ${C.whatCycles}` : C.what, columns: { what: C.colWhat, expected: C.colExpected, actual: C.colActual }, compared: 0, programs: [] };
  // DS-5 step 3: RTL not compiled, a port conflict or a memory in a component's RTL stops the check as an error of the design does
  let errors = designProblems(design).filter((p) => p.severity === 'error');
  if (!errors.length) errors = sourceProblems(design, LIBRARY).filter((p) => p.severity === 'error');
  if (errors.length) return { ...out, checkable: false, reason: C.notCheckable(errors.length, errors[0].message) };
  // an exercise brings its own programs; without one (the workspace's own Check design) the standard programs are run, those that apply to the design's instruction set
  const programs = exercise?.checks?.length ? exercise.checks : standardPrograms(design);
  const proc = createCheckProcessor(design); // lowered once, loaded with each program in turn
  for (const c of programs) {
    const one = { name: c.name, pass: false, summary: '', rows: [], compared: 0 };
    out.programs.push(one);
    const program = assembleForDesign(design, [{ name: `${c.name}.s`, text: c.source }]);
    if (program.profileErrors?.length) { one.summary = C.notAssembled(program.profileErrors[0].mnemonic, program.profileErrors[0].line); continue; }
    if (!program.ok) { one.summary = C.asmError(program.errors?.[0]?.message ?? '?'); continue; }
    const r = compareWithIss(proc, program, { maxRetired: c.limit ?? 20_000 });
    one.compared = r.retired;
    out.compared += r.retired;
    if (r.stop === 'limit') one.summary = C.noStop(c.limit ?? 20_000);
    else if (r.ok) { one.pass = true; one.summary = C.agree(r.retired, r.stop); } else {
      const d = describeMismatch(r.mismatch);
      one.mismatch = r.mismatch;
      one.rows = d.rows;
      one.summary = C.differs(r.retired, r.mismatch.order, h8(r.mismatch.pc), disassemble(r.mismatch.insn, r.mismatch.pc, 'x'), d.sentence);
    }
  }
  out.ok = out.programs.length > 0 && out.programs.every((p) => p.pass);
  return out;
}