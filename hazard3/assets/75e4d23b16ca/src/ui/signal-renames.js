// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
export const RENAMED_SIGNALS = Object.freeze({ funct7b5: 'instr30', funct7b5_id: 'instr30_id' });
export function migrateSignalNames(names) {
 const seen = new Set();
 const out = [];
 for (const n of names) {
 const m = Object.hasOwn(RENAMED_SIGNALS, n) ? RENAMED_SIGNALS[n] : n;
 if (!seen.has(m)) { seen.add(m); out.push(m); }
 }
 return out;
}
