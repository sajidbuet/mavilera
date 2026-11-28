// contract-v15.test.mjs -- contract version 15, DRAFT (opened 2026-11-19 for pico2's MicroPython language; design
// docs/architecture/pico2-micropython-language.md): ExtraLanguage.script with its runner and scriptText, capability scriptRun.
// The runner is exercised over the mock Web Serial with a SCRIPTED board: sequencing only, nothing about a real Pico 2.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONTRACT_VERSION, CAPABILITIES, validateDescriptor, withEdition, activeEdition } from '../src/arch/contract.js';
import { ARCHITECTURES } from '../src/arch/registry.js';
import { descriptor } from '../src/arch/pico2/index.js';
import { MockSerial, MockSerialPort } from './fixtures/mock-serial.mjs';
import { MpyLink } from '../src/arch/pico2/hw/mpy-link.js';
import { RAW_BANNER } from '../src/arch/pico2/hw/mpy-repl.js';

const py = () => descriptor.language.extraLanguages.find((x) => x.script);
const withLanguages = (list, caps = {}) => ({ ...descriptor, capabilities: { ...descriptor.capabilities, ...caps }, language: { ...descriptor.language, extraLanguages: list } });
const base = () => descriptor.language.extraLanguages.filter((x) => !x.script);

test('v15 draft: the version, the capability, and the pico2 descriptor that uses them', () => {
  assert.equal(CONTRACT_VERSION, 16); // the draft v15 fields stay; v16 (Descriptor.designs, contract-v16.test.mjs) is separate
  assert.ok(CAPABILITIES.includes('scriptRun'));
  assert.deepEqual(validateDescriptor(descriptor), []);
  assert.deepEqual(descriptor.language.extraLanguages.map((x) => x.id), ['c', 'sdk-c', 'micropython'], 'the C family stays first');
  const x = py();
  assert.equal(x.extension, '.py');
  assert.equal(x.script, true);
  assert.equal(descriptor.capabilities.scriptRun, true);
});

test('the validator: a script language needs its own extension, scriptText, the capabilities, and is not the first extra language', () => {
  assert.deepEqual(validateDescriptor(withLanguages([...base(), py()])), []);
  const bad = (x, caps) => validateDescriptor(withLanguages([...base(), x], caps));
  assert.ok(bad({ ...py(), scriptText: undefined }).some((e) => /scriptText/.test(e)));
  assert.ok(bad({ ...py(), scriptText: { ...py().scriptText, run: '' } }).some((e) => /scriptText/.test(e)));
  assert.ok(bad({ ...py(), extension: '.c' }).some((e) => /own lower-case extension/.test(e)));
  assert.ok(bad({ ...py(), extension: '.PY' }).some((e) => /own lower-case extension/.test(e)));
  assert.ok(bad({ ...py(), image: true }).some((e) => /no image, options/.test(e)));
  assert.ok(bad({ ...py(), saveAs: [] }).some((e) => /no image, options/.test(e)));
  assert.ok(bad({ ...py(), script: 1 }).some((e) => /script is true or absent/.test(e)));
  assert.ok(validateDescriptor(withLanguages([py(), ...base()])).some((e) => /not the first extra language/.test(e)));
  const noCap = { ...descriptor, capabilities: { ...descriptor.capabilities } }; delete noCap.capabilities.scriptRun;
  assert.ok(validateDescriptor({ ...noCap, language: { ...descriptor.language } }).some((e) => /needs capabilities projects and scriptRun/.test(e)));
  assert.ok(validateDescriptor(withLanguages([...base().map((x) => ({ ...x })), { ...base()[0], id: 'other', scriptText: py().scriptText }])).some((e) => /scriptText and scriptView belong to a script language/.test(e)));
  assert.equal(py().scriptView, 'mpy');
  assert.ok(bad({ ...py(), scriptView: 'nope' }).some((e) => /scriptView names one of the module's views/.test(e)));
  assert.ok(bad({ ...py(), scriptView: 7 }).some((e) => /scriptView names one of the module's views/.test(e)));
  assert.deepEqual(bad({ ...py(), scriptView: undefined }), [], 'scriptView is optional');
});

test('the validator: capability scriptRun true needs a script language', () => {
  assert.ok(validateDescriptor(withLanguages(base())).some((e) => /scriptRun true needs a script language/.test(e)));
  assert.deepEqual(validateDescriptor(withLanguages(base(), { scriptRun: { enabled: false, reason: 'fullEdition' } })).filter((e) => /scriptRun/.test(e)), [], 'off with a reason is fine');
});

test('editions: Lite offers no MicroPython and has scriptRun off with its reason; Full offers it and keeps it on', () => {
  const lite = withEdition(descriptor, 'lite'), full = withEdition(descriptor, 'full');
  assert.equal(activeEdition(lite).id, 'lite');
  assert.deepEqual(lite.language.extraLanguages.map((x) => x.id), ['c']);
  assert.notEqual(lite.capabilities.scriptRun, true);
  assert.deepEqual(full.language.extraLanguages.map((x) => x.id), ['c', 'sdk-c', 'micropython']);
  assert.equal(full.capabilities.scriptRun, true);
  assert.deepEqual(validateDescriptor(descriptor), [], 'the module\'s own descriptor validates (an edition-applied copy is not validated: its editions name languages it filtered)');
});

test('no other module has a script language or the capability: their descriptors behave as in version 14', async () => {
  for (const [id, load] of Object.entries(ARCHITECTURES)) {
    if (id === 'pico2') continue;
    const d = (await load()).descriptor;
    assert.ok(!(d.language?.extraLanguages ?? []).some((x) => x.script || x.scriptText), `${id}: no script language`);
    assert.notEqual(d.capabilities?.scriptRun, true, `${id}: scriptRun not on`);
    assert.deepEqual(validateDescriptor(d), [], id);
  }
});

// ---- the Runner (hw/mpy-link.js) over the mock Web Serial and a scripted board ----
function scripted(port) {
  let code = [], raw = false;
  const orig = port.written.push.bind(port.written);
  const board = { ran: [] };
  port.written.push = (chunk) => {
    orig(chunk);
    for (const x of chunk) {
      if (x === 0x01) { raw = true; code = []; port.feed(RAW_BANNER + '>'); }
      else if (x === 0x04 && raw) { const src = new TextDecoder().decode(Uint8Array.from(code)); code = []; board.ran.push(src); port.feed(`OK${src.includes('print') ? 'hi\r\n' : ''}\x04\x04>`); }
      else if (x > 0x04) code.push(x);
    }
    return port.written.length;
  };
  return board;
}

test('the Runner: status follows the connection, run and save go through the raw REPL, onStatus tells of changes, and the file name is the contract\'s', async () => {
  const ms = new MockSerial();
  const port = ms.add(new MockSerialPort(), { granted: false });
  const link = new MpyLink({ serial: ms, sleep: async () => {} });
  const r = link.runner();
  const board = scripted(port);
  let told = 0;
  const off = r.onStatus(() => { told++; });
  assert.deepEqual(r.status(), { ready: false, busy: false });
  await link.monitor.open(port, 115200);
  await new Promise((res) => setTimeout(res, 5));
  assert.deepEqual(r.status(), { ready: true, busy: false });
  assert.ok(told > 0);
  const res = await r.run({ name: 'main.py', text: "print('hi')\n" });
  assert.deepEqual([res.state, res.stdout], ['done', 'hi\r\n']);
  const sv = await r.save({ name: 'x.py', text: "print('hi')\n" });
  assert.deepEqual([sv.state, sv.bytes], ['saved', 12]);
  assert.match(board.ran.at(-1), /open\("mavilera-program\.py",'wb'\)/, 'the runner writes the fixed file whatever the editor\'s file is called');
  await r.interrupt();
  off();
  const before = told;
  await link.monitor.close();
  assert.equal(told, before, 'a stopped listener hears nothing');
  assert.equal(r.status().ready, false);
  link.dispose();
});

test('onResult: every run and copy through the Runner is told to the view with the file name and the result; a stopped listener hears nothing', async () => {
  const ms = new MockSerial();
  const port = ms.add(new MockSerialPort(), { granted: false });
  const link = new MpyLink({ serial: ms, sleep: async () => {} });
  const r = link.runner();
  scripted(port);
  const seen = [];
  const off = link.onResult((kind, name, res) => seen.push([kind, name, res.state]));
  await link.monitor.open(port, 115200);
  await new Promise((res) => setTimeout(res, 5));
  await r.run({ name: 'a.py', text: "print('hi')\n" });
  await r.save({ name: 'a.py', text: "print('hi')\n" });
  assert.deepEqual(seen, [['run', 'a.py', 'done'], ['copy', 'a.py', 'copied']]);
  off();
  await r.run({ name: 'b.py', text: 'pass\n' });
  assert.equal(seen.length, 2);
  link.dispose();
});

test('Runner.onOutput (optional, 2026-11-23): each output line of a run is told while it runs, to the shell (line) and the view (line, file name); the result says streamed', async () => {
  const ms = new MockSerial();
  const port = ms.add(new MockSerialPort(), { granted: false });
  const link = new MpyLink({ serial: ms, sleep: async () => {} });
  const r = link.runner();
  scripted(port);
  const shell = [], view = [];
  const off = r.onOutput((line) => shell.push(line));
  const offView = link.onOutput((line, name) => view.push([line, name]));
  await link.monitor.open(port, 115200);
  await new Promise((res) => setTimeout(res, 5));
  const res = await r.run({ name: 'a.py', text: "print('hi')\n" });
  assert.deepEqual(shell, ['hi']);
  assert.deepEqual(view, [['hi', 'a.py']]);
  assert.equal(res.streamed, true);
  assert.equal(res.stdout, 'hi\r\n', 'stdout is still whole');
  off(); offView();
  await r.run({ name: 'a.py', text: "print('hi')\n" });
  assert.equal(shell.length, 1, 'a stopped listener hears nothing');
  link.dispose();
});
