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
export const RETIREMENT_FIELDS = Object.freeze(['pc', 'insn', 'pcNext', 'rd', 'rdWdata', 'memAddr', 'memRmask', 'memRdata', 'memWmask', 'memWdata']);
export const REFERENCE_PROFILE = profileWithIsa('ch06', RV32I_ISA);
const M_MNEMONICS = ['mul', 'mulh', 'mulhsu', 'mulhu', 'div', 'divu', 'rem', 'remu'];
export const STALL_CYCLES = 64;
const referenceProfiles = new Map();
export function referenceProfile(profileId) {
 if (profileId === 'ch06') return REFERENCE_PROFILE;
 if (!referenceProfiles.has(profileId)) referenceProfiles.set(profileId, profileWithIsa(profileId, [...RV32I_ISA, ...M_MNEMONICS]));
 return referenceProfiles.get(profileId);
}
export function createCheckProcessor(design) {
 const id = designProfileId(design);
 if (id === 'ch07') return multicycleFrom(design).create(null, { historyLimit: 0 });
 if (id === 'ch08') return pipelineFrom(design).create(null, { historyLimit: 0 });
 if (id === 'rv32im') return rv32imFrom(design).create({ historyLimit: 0 });
 return createDesignProcessor(design, { historyLimit: 0 });
}
export function designProfileId(design) {
 const id = design?.profile;
 if (id === undefined || id === null) return 'ch06';
 if (typeof id !== 'string' || !Object.hasOwn(PROFILES, id)) throw new Error(`The design names the profile ${JSON.stringify(id)}, which is not a profile of this application.`);
 return id;
}
export function assembleForDesign(design, sources, options = {}) {
 const isa = design?.hardware?.isa;
 if (!Array.isArray(isa) || !isa.length) throw new Error('The design declares no instruction set (hardware.isa), so a program cannot be assembled for it.');
 return assemble(sources, { ...options, profile: profileWithIsa(designProfileId(design), isa) });
}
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
function issStep(hart, order) {
 let rec;
 const pc = hart.pc;
 try { rec = hart.step(); } catch (e) { return { kind: 'error', pc, message: e.message }; }
 if (!rec || rec.halt) return { kind: 'halt', pc };
 return { kind: 'retire', record: issRecord(hart, rec, order) };
}
function designStep(proc) {
 const pc = proc.pc;
 const r = proc.step();
 if (r === 'halt') return { kind: 'halt', pc };
 if (r === 'error') return { kind: 'error', pc, message: proc.error };
 return { kind: 'retire', record: proc.lastRetirement };
}
function cycleStep(proc) {
 const before = proc.lastRetirement;
 for (let n = 0; n < STALL_CYCLES; n++) {
 const r = proc.step();
 if (r === 'halt') return { kind: 'halt', pc: proc.haltPc ?? proc.pc };
 if (r === 'error') return { kind: 'error', pc: proc instanceof DesignMulticycle ? proc.instr_pc : proc instanceof DesignRv32im ? proc.errorPc : null, message: proc.error };
 if (proc.lastRetirement !== before) return { kind: 'retire', record: proc.lastRetirement };
 }
 return { kind: 'hang' };
}
export function compareWithIss(subject, program, { maxRetired = 20_000 } = {}) {
 const isProc = subject instanceof DesignSingleCycle || subject instanceof DesignMulticycle || subject instanceof DesignPipeline || subject instanceof DesignRv32im;
 const proc = isProc ? subject : createCheckProcessor(subject);
 const cycles = proc instanceof DesignMulticycle || proc instanceof DesignPipeline || proc instanceof DesignRv32im;
 proc.load(program);
 const hart = new Hart(program, { profile: referenceProfile(proc instanceof DesignMulticycle ? 'ch07' : proc instanceof DesignPipeline ? 'ch08' : proc instanceof DesignRv32im ? 'rv32im' : 'ch06') });
 let retired = 0;
 const miss = (order, pc, insn, field, expected, actual, detail) => ({
 ok: false, retired, stop: 'mismatch', mismatch: { order, pc, insn, mnemonic: insn === null ? null : decodeMnemonic(insn), field, expected, actual, ...(detail ? { detail } : {}) },
 });
 while (retired < maxRetired) {
 const pcBefore = cycles ? hart.pc : proc.pc;
 const insnBefore = cycles ? hart.imem.read(hart.pc & ~3, 4) >>> 0 : proc.evaluate().signals.instr;
 const a = issStep(hart, retired);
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
const C = RISCV_STRINGS.design.check;
const h8 = (v) => `0x${(v >>> 0).toString(16).padStart(8, '0')}`;
const word = (v) => `${v | 0} (${h8(v)})`;
const mask = (v) => `0b${(v >>> 0).toString(2).padStart(4, '0')}`;
const SHOW = { pc: h8, insn: h8, pcNext: h8, rd: (v) => `x${v}`, rdWdata: word, memAddr: h8, memRmask: mask, memRdata: word, memWmask: mask, memWdata: word };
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
export function standardPrograms(design) {
 const isa = new Set(design?.hardware?.isa ?? []);
 return [...CHECK_PROGRAMS, ...ADDED_CHECK_PROGRAMS].filter((p) => [p.needs ?? []].flat().every((m) => isa.has(m))).map((p) => ({ name: C.programs[p.id], source: p.source, limit: 5_000 }));
}
export function checkExerciseDesign(design, exercise = null) {
 const cycles = designProfileId(design) !== 'ch06';
 const out = { checkable: true, ok: false, what: cycles ? `${C.what} ${C.whatCycles}` : C.what, columns: { what: C.colWhat, expected: C.colExpected, actual: C.colActual }, compared: 0, programs: [] };
 let errors = designProblems(design).filter((p) => p.severity === 'error');
 if (!errors.length) errors = sourceProblems(design, LIBRARY).filter((p) => p.severity === 'error');
 if (errors.length) return { ...out, checkable: false, reason: C.notCheckable(errors.length, errors[0].message) };
 const programs = exercise?.checks?.length ? exercise.checks : standardPrograms(design);
 const proc = createCheckProcessor(design);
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
