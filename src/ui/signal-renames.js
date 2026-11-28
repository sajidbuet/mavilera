// signal-renames.js -- signal names that the book renamed (spec W-D41, 2026-11-19), for the choices a student's
// browser kept under the old names: a waveform choice stored as ["funct7b5"] shows as "instr30". Applied once, on
// load; the old names are not offered any more. The state ALUWB -> EXECWB is not kept anywhere by name.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

export const RENAMED_SIGNALS = Object.freeze({ funct7b5: 'instr30', funct7b5_id: 'instr30_id' });

/** The list of signal names with each renamed one under its new name; others and the order are kept, no duplicates. */
export function migrateSignalNames(names) {
  const seen = new Set();
  const out = [];
  for (const n of names) {
    const m = Object.hasOwn(RENAMED_SIGNALS, n) ? RENAMED_SIGNALS[n] : n;
    if (!seen.has(m)) { seen.add(m); out.push(m); }
  }
  return out;
}
