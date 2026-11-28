// signal-renames.test.mjs -- the book's renames of 2026-11-19 (spec W-D41): stored waveform choices under the old
// signal names show under the new ones; nothing else changes.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { migrateSignalNames, RENAMED_SIGNALS } from '../src/ui/signal-renames.js';

test('old signal names are migrated, order kept', () => {
  assert.deepEqual(migrateSignalNames(['pc', 'funct7b5', 'alu_y', 'funct7b5_id']), ['pc', 'instr30', 'alu_y', 'instr30_id']);
});

test('no duplicates when old and new are both stored; unrelated names and inherited keys are kept', () => {
  assert.deepEqual(migrateSignalNames(['instr30', 'funct7b5', 'constructor', 'toString']), ['instr30', 'constructor', 'toString']);
  assert.deepEqual(migrateSignalNames([]), []);
});

test('every new name is a model signal and no old name is', async () => {
  const S = await import('../src/uarch/signals.js');
  const names = (l) => l.map((s) => s.name);
  for (const [oldName, newName] of Object.entries(RENAMED_SIGNALS)) {
    const list = oldName.endsWith('_id') ? S.PIPE_SIGNALS : S.SINGLE_SIGNALS;
    assert.ok(names(list).includes(newName), newName);
    assert.ok(!names(list).includes(oldName), oldName);
  }
  assert.ok(S.MC_STATES.includes('EXECWB') && !S.MC_STATES.includes('ALUWB'));
});