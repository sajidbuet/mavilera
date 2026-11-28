// book-names.mjs -- the book's identifier rename of spec decision W-D41 (2026-11-19), in one place for the tests:
// funct7b5 -> instr30, op5 -> is_rtype, ALUWB -> EXECWB (funct7b5_id -> instr30_id on the pipeline). A book checkout
// from before that commit uses the old names, one from after it the new ones; a test that reads the book's RTL
// passes it through canon(), so that the simulator side only ever sees the new names. (The Python tools have the
// same mapping in tools/book_names.py.)
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

export const RENAMES = Object.freeze({ funct7b5: 'instr30', op5: 'is_rtype', ALUWB: 'EXECWB' });
const OLD = /(?<![A-Za-z0-9_])(funct7b5|op5|ALUWB)(?=_id\b|(?![A-Za-z0-9_]))/g;

/** The text with every old identifier of W-D41 replaced by its new one (new names pass unchanged). */
export const canon = (text) => text.replace(OLD, (m) => RENAMES[m]);
