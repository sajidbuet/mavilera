// design-rtl.test.mjs -- the RTL tab's side that runs without a page (HDL Design Studio DS-5 step 1; draft WS-F-159, contract v16 draft
// `DesignKit.rtl`): every design kit's `rtl` gives exactly `emitSystemVerilog` of the design (the text the views' export writes), its module
// list names every file once (the top last) and every component once; the model generates it once per design object and reports a design
// that cannot be generated; the Verilog highlighter's classes. The tab itself (list, text, export, axe) is checked by tools/hdl-ds5-smoke.mjs.
// It says nothing about hardware and is not the verification record of spec section 15.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { descriptor as riscv } from '../src/arch/riscv/index.js';
import { createKit as riscvKit } from '../src/arch/riscv/design-kit.js';
import { createKit as sap1Kit } from '../src/arch/sap-1/design-kit.js';
import { emitSystemVerilog } from '../src/hdl/emit-sv.js';
import { LIBRARY } from '../src/hdl/library.js';
import { DesignWorkspace } from '../src/shell/design-workspace.js';
import { highlightVerilog } from '../src/ui/editor.js';
import { STRINGS } from '../src/ui/strings.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BASE = pathToFileURL(`${ROOT}${ROOT.endsWith('/') || ROOT.endsWith('\\') ? '' : '/'}`);
globalThis.fetch = async (u) => {
  const text = readFileSync(fileURLToPath(u), 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(text) };
};

const KITS = [
  ...riscv.designs.files.map((f) => ({ id: f.id, kit: () => riscvKit(BASE, f.id) })),
  { id: 'sap1', kit: () => sap1Kit(BASE) },
];

for (const { id, kit: make } of KITS) {
  test(`${id}: kit.rtl is emitSystemVerilog of the design; every file and every component listed once, the top last`, async () => {
    const kit = await make();
    const design = await kit.shipped();
    const rtl = kit.rtl(design);
    const ref = emitSystemVerilog(design, LIBRARY);
    assert.deepEqual(rtl.files, ref.files);
    assert.equal(rtl.top, ref.top);
    assert.deepEqual(rtl.modules.map((m) => m.file), rtl.files.map((f) => f.name), 'one module per file, in the order of the files');
    assert.equal(rtl.modules.at(-1).top, true);
    assert.equal(rtl.modules.at(-1).name, rtl.top);
    assert.equal(rtl.modules.filter((m) => m.top).length, 1);
    const comps = rtl.modules.flatMap((m) => m.components).sort();
    assert.deepEqual(comps, design.hardware.components.map((c) => c.id).sort(), 'every component is an instance of exactly one module');
    for (const m of rtl.modules.filter((x) => !x.top)) {
      assert.ok(m.components.length > 0, `${m.name} serves a component`);
      assert.match(rtl.files.find((f) => f.name === m.file).text, new RegExp(`^module ${m.name}\\b`, 'm'));
    }
  });
}

test('the model generates the RTL once per design object; a design that cannot be generated gives {error}; no kit.rtl gives null', async () => {
  const entry = { ...riscv.designs.files[0], load: () => riscvKit(BASE, riscv.designs.files[0].id) };
  const m = new Map();
  const storage = { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v) };
  const ws = await DesignWorkspace.create(entry, { storage, fileKind: riscv.designs.fileKind });
  const a = ws.rtl();
  assert.ok(a.files.length > 1 && !a.error);
  assert.equal(ws.rtl(), a, 'the same object while the design is unchanged');
  const broken = structuredClone(ws.design);
  broken.hardware.components[0].type = 'no_such_type';
  ws.design = broken;
  const b = ws.rtl();
  assert.equal(typeof b.error, 'string');
  assert.ok(b.error.length > 0);
  const noRtl = Object.create(ws);
  noRtl.kit = { ...ws.kit, rtl: undefined };
  assert.equal(noRtl.rtl(), null);
});

test('step 3: RTL edits in the workspace: start, set and stop are undoable edits; the table is locked; inside edits refused; file round trip; no link; a pending error does not stop a file', async () => {
  const { rememberCompiled, forgetCompiled, sourceModule } = await import('../src/hdl/sources.js');
  forgetCompiled();
  const id = 'riscv-pipe';
  const entry = { ...riscv.designs.files.find((f) => f.id === id), load: () => riscvKit(BASE, id) };
  const m = new Map();
  const storage = { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v) };
  const ws = await DesignWorkspace.create(entry, { storage, fileKind: riscv.designs.fileKind });
  assert.equal(ws.canSource, true);
  assert.deepEqual(ws.sourceCan('hu_hazard'), { ok: true });
  assert.equal(ws.sourceCan('rf').code, 'source-memory');
  assert.deepEqual(ws.edit({ type: 'source-start', component: 'hu_hazard' }), { ok: true });
  assert.deepEqual(ws.sourceIds(), ['hu_hazard']);
  const text = ws.sourceText('hu_hazard');
  assert.match(text, /^module hu_hazard_rtl/m);
  assert.ok(ws.problems.some((p) => p.code === 'source-not-compiled' && p.pending));
  assert.deepEqual(ws.tables().find((t) => t.id === 'hazard').locked, ['hu_hazard']);
  assert.equal(ws.tables().find((t) => t.id === 'forwarding').locked, undefined);
  // the inside of a source-authoritative component is not edited from the datapath; its name stays its module's
  const comp = ws.design.hardware.components.find((c) => c.id === 'hu_hazard');
  assert.match(ws.edit({ type: 'set-param', id: 'hu_hazard', key: 'table', value: 'x' }).message, /runs its own RTL/);
  assert.match(ws.edit({ type: 'rename-component', id: 'hu_hazard', to: 'hz' }).message, /runs its own RTL/);
  assert.ok(comp);
  // a link cannot carry RTL; a saved file can, and opens again with its pending error, then runs once compiled
  assert.equal(ws.overlay(), false);
  const file = ws.saveFile();
  assert.match(file.text, /"sources"/);
  assert.deepEqual(ws.edit({ type: 'source-set', component: 'hu_hazard', text: `${text}// changed\n` }), { ok: true });
  ws.undo();
  assert.equal(ws.sourceText('hu_hazard'), text, 'Undo takes back the text');
  const ws2 = await DesignWorkspace.create(entry, { storage: { get: () => null, set: () => {} }, fileKind: riscv.designs.fileKind });
  const r = ws2.openText(file.text);
  assert.equal(r.ok, true, JSON.stringify(r.problems));
  assert.equal(ws2.sourceText('hu_hazard'), text);
  assert.equal(ws2.sourceCompiled('hu_hazard'), false);
  rememberCompiled(sourceModule('hu_hazard'), text, { modules: { hu_hazard_rtl: { ports: {}, cells: {} } } }); // stands in for Yosys's netlist
  assert.equal(ws2.sourceCompiled('hu_hazard'), true);
  ws2.apply(ws2.design);
  assert.ok(!ws2.problems.some((p) => p.code === 'source-not-compiled'));
  assert.ok(ws2.problems.some((p) => p.code === 'port-conflict'), 'the stand-in has none of the ports: conflicts are reported');
  // a removed component's RTL goes with it; back to generated drops the text
  assert.deepEqual(ws.edit({ type: 'source-stop', component: 'hu_hazard' }), { ok: true });
  assert.deepEqual(ws.sourceIds(), []);
  assert.equal(ws.tables().find((t) => t.id === 'hazard').locked, undefined);
  forgetCompiled();
});

test('the RTL strings exist (British English, interface strings in src/ui/strings.js)', () => {
  const R = STRINGS.designWs.rtl;
  assert.equal(STRINGS.designWs.tabs.rtl, 'RTL');
  for (const k of ['modules', 'top', 'topTitle', 'exportOne', 'exportAll', 'exportAllTitle', 'note', 'helpLabel']) assert.equal(typeof R[k], 'string', k);
  assert.match(R.editor('alu.sv'), /alu\.sv.*read-only/);
  assert.match(R.error('x'), /x$/);
  assert.equal(R.header('d', true).length, 2);
});

const cls = (html) => [...html.matchAll(/<span class="(tok-[a-z]+)">([^<]*)<\/span>/g)].map((x) => [x[1], x[2]]);

test('highlightVerilog: keywords, sized and based numbers, strings, directives, system tasks, comments across lines, escaping', () => {
  let [h, open] = highlightVerilog("module alu (input logic [3:0] a, output logic y); // the ALU", false);
  assert.equal(open, false);
  assert.deepEqual(cls(h).filter(([c]) => c === 'tok-mnemonic').map(([, t]) => t), ['module', 'input', 'logic', 'output', 'logic']);
  assert.deepEqual(cls(h).filter(([c]) => c === 'tok-immediate').map(([, t]) => t), ['3', '0']);
  assert.deepEqual(cls(h).at(-1), ['tok-comment', '// the ALU']);
  [h] = highlightVerilog("assign y = sel ? 4'b10x1 : 32'hDEAD_beef + 'b1 + 8'sd5 + 'z;", false);
  assert.deepEqual(cls(h).filter(([c]) => c === 'tok-immediate').map(([, t]) => t), ["4'b10x1", "32'hDEAD_beef", "'b1", "8'sd5", "'z"]);
  [h] = highlightVerilog('`timescale 1ns/1ps', false);
  assert.deepEqual(cls(h)[0], ['tok-directive', '`timescale']);
  [h] = highlightVerilog('initial $readmemh("program.hex", rom);', false);
  assert.deepEqual(cls(h).map(([c]) => c), ['tok-mnemonic', 'tok-directive', 'tok-string']);
  [h, open] = highlightVerilog('a = b; /* begin', false);
  assert.equal(open, true);
  [h, open] = highlightVerilog('still comment */ end', true);
  assert.equal(open, false);
  assert.deepEqual(cls(h), [['tok-comment', 'still comment */'], ['tok-mnemonic', 'end']]);
  [h] = highlightVerilog('assign y = a < b && c > d & e;', false);
  assert.ok(h.includes('&lt;') && h.includes('&gt;') && h.includes('&amp;&amp;') && !/[<>](?![/a-z])/.test(h.replace(/<\/?span[^>]*>/g, '')));
  [h] = highlightVerilog('logic modulex; wire endmodule_q;', false);
  assert.deepEqual(cls(h).map(([, t]) => t), ['logic', 'wire'], 'a keyword inside a longer name is not one');
});

test('every line of every generated file highlights back to its own text (nothing lost or doubled)', async () => {
  const kit = await riscvKit(BASE, 'riscv-pipe');
  const rtl = kit.rtl(await kit.shipped());
  const unescape = (s) => s.replace(/<\/?span[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  for (const f of rtl.files) {
    let open = false;
    for (const line of f.text.split('\n')) {
      let h; [h, open] = highlightVerilog(line, open);
      assert.equal(unescape(h), line, `${f.name}: ${line}`);
    }
  }
});
