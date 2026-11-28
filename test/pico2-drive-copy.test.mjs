// pico2-drive-copy.test.mjs -- Copy to the Pico's drive (ui/hardware-panel.js copyToDrive) with a mocked folder picker: the
// messages for success, a closed picker, a failure, and the drive that went away after the whole file was written (rig T15,
// 2026-11-23: the Pico 2 restarts as soon as it has taken the UF2; wording B chosen by the author that day).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HardwareSections } from '../src/arch/pico2/ui/hardware-panel.js';

const err = (name, message) => Object.assign(new Error(message), { name });

async function copyWith(picker) {
  const said = [];
  const panel = { uf2: async () => ({ name: 'blink.uf2', bytes: new Uint8Array(512) }), ctx: { message: (t, k) => said.push([k, t]) }, log: () => {} };
  globalThis.showDirectoryPicker = picker;
  try { await HardwareSections.prototype.copyToDrive.call(panel); } finally { delete globalThis.showDirectoryPicker; }
  return said;
}
const drive = ({ onWrite = null, onClose = null } = {}) => async () => ({
  getFileHandle: async () => ({ createWritable: async () => ({ write: async () => { if (onWrite) throw onWrite; }, close: async () => { if (onClose) throw onClose; } }) }),
});

test('copied: one "ok" message naming the file', async () => {
  const said = await copyWith(drive());
  assert.equal(said.length, 1); assert.equal(said[0][0], 'ok'); assert.match(said[0][1], /blink\.uf2 copied to the drive/);
});

test('the picker closed: nothing said', async () => {
  assert.deepEqual(await copyWith(async () => { throw err('AbortError', 'The user aborted a request.'); }), []);
});

test('the drive went away after the whole file was written: the error and the hint how to tell that the copy worked', async () => {
  const said = await copyWith(drive({ onClose: err('NotFoundError', 'A requested file or directory could not be found at the time an operation was processed.') }));
  assert.equal(said.length, 1); assert.equal(said[0][0], 'error');
  assert.match(said[0][1], /^The file could not be copied to the drive: A requested file/);
  assert.match(said[0][1], /If the Pico 2 restarted and runs the program, the copy worked: the drive closes as soon as the board has taken the file\.$/);
});

test('a failure before the file was written: the error alone, no hint', async () => {
  const said = await copyWith(drive({ onWrite: err('NotFoundError', 'gone') }));
  assert.equal(said.length, 1); assert.equal(said[0][0], 'error');
  assert.doesNotMatch(said[0][1], /copy worked/);
});

test('nothing runnable: Download and Copy say why in the Program card (the not-bootable error) as well as in the console; a runnable program clears it', async () => {
  const said = [], shown = [];
  const error = { hidden: true, dataset: {} };
  const panel = { s: { ctx: { program: () => null, image: () => null, project: () => ({ name: 'demo' }) } }, ctx: { message: (t, k) => said.push(k) }, error,
    showError: (e) => { shown.push(e.code); error.hidden = false; error.dataset.code = e.code; } };
  assert.equal(await HardwareSections.prototype.uf2.call(panel), null);
  assert.deepEqual(said, ['warn']);
  assert.deepEqual(shown, ['not-bootable']);
  assert.equal(error.hidden, false);
});
