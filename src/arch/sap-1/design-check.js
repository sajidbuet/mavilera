// sap-1/design-check.js -- "Check design" for SAP-1 (HDL Design Studio DS-4 step 6; contract v16 draft, Descriptor.exercises.checkDesign): each
// check program (an exercise's own, or without one the SAP-1 templates) is assembled and run on the working design (design-sap1.js) and on the
// bus model (bus-model.js, the teaching model, itself checked against the instruction-level engine at every instruction boundary,
// test/sap1-bus-model.test.mjs), one instruction at a time, and compared after each: the registers A, B, OUT and PC, the output and whether
// the run stopped (halt or error). The first difference is reported with the instruction's address. It says nothing about other programs,
// about hardware or about any RTL but the design's own. Loaded on demand.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { assemble } from './language.js';
import { BusModel } from './bus-model.js';
import { designFrom } from './design-sap1.js';
import { sap1Problems } from './design-kit.js';
import { SAP1_STRINGS } from './strings.js';

const C = () => SAP1_STRINGS.design.check;
const hex2 = (v) => `${(v & 0xff).toString(16).toUpperCase().padStart(2, '0')}H`;
const REGS = ['A', 'B', 'OUT', 'PC'];

/** The SAP-1 templates as check programs: [{name, source, limit}] (the files are read with fetch, as the shell reads content). */
export async function standardChecks(base = new URL('../../../', import.meta.url)) {
  const index = await (await fetch(new URL('content/sap-1/templates/index.json', base))).json();
  const out = [];
  for (const t of index.templates) {
    const r = await fetch(new URL(`content/sap-1/templates/${t.file}`, base));
    out.push({ name: t.title, source: typeof r.text === 'function' ? await r.text() : JSON.stringify(await r.json()), limit: 200 });
  }
  return out;
}

/** Compare one program: {name, pass, summary, rows, compared}. */
export function compareProgram(design, check) {
  const p = assemble([{ name: 'check.asm', text: check.source }]);
  if (!p.ok) return { name: check.name, pass: false, summary: C().noAssemble(p.errors?.[0]?.message ?? ''), rows: [], compared: 0 };
  const ref = new BusModel(p);
  let mine;
  try { mine = designFrom(design).create(p); } catch (e) { return { name: check.name, pass: false, summary: C().noRun(e.message), rows: [], compared: 0 }; }
  const limit = check.limit ?? 200;
  for (let k = 0; k < limit; k++) {
    const pc = ref.regs.PC;
    const a = ref.stepInstruction(); const b = mine.stepInstruction();
    const rows = [];
    for (const r of REGS) if (ref.regs[r] !== mine.regs[r]) rows.push({ what: r, expected: hex2(ref.regs[r]), actual: hex2(mine.regs[r]) });
    if (ref.output !== mine.output) rows.push({ what: C().output, expected: ref.output || '—', actual: mine.output || '—' });
    if ((a === 'step') !== (b === 'step') || (a !== 'step' && a !== b)) rows.push({ what: C().stop, expected: a, actual: b });
    if (rows.length) return { name: check.name, pass: false, summary: C().differs(k, hex2(pc)), rows, compared: k, mismatch: true };
    if (a !== 'step') return { name: check.name, pass: true, summary: C().agree(k + 1, a), rows: [], compared: k + 1 };
  }
  return { name: check.name, pass: false, summary: C().noStop(limit), rows: [], compared: limit };
}

/**
 * Check a design: the contract's DesignCheck.
 * @param {object} design the working design
 * @param {object | null} exercise an exercise with `checks`, or null for the standard programs
 */
export async function checkDesign(design, exercise = null) {
  const what = C().what;
  const columns = { what: C().columns.what, expected: C().columns.expected, actual: C().columns.actual };
  const errors = sap1Problems(design).filter((p) => p.severity === 'error');
  if (errors.length) return { checkable: false, ok: false, what, columns, reason: C().notCheckable(errors.length), compared: 0, programs: [] };
  const checks = exercise?.checks?.length ? exercise.checks : await standardChecks();
  const programs = checks.map((c) => compareProgram(design, c));
  return { checkable: true, ok: programs.every((p) => p.pass), what, columns, compared: programs.reduce((s, p) => s + p.compared, 0), programs };
}
