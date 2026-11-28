// design-overlay.test.mjs -- the design overlay (DS-3b step 0): src/hdl/design-overlay.js (the applier, and the reader of a shipped design
// file that may be an overlay), tools/design-overlay-diff.mjs (the differ and the writing of the overlay files), the two overlay files
// content/designs/riscv-multi-m.overlay.json and riscv-pipe-m.overlay.json that replace the full designs with RV32M, and the proof that
// the designs derived from them are the designs that were shipped: the same JSON text and the same SystemVerilog, byte for byte (the
// SHA-256 and the lengths below were recorded from the shipped full files, emitted with src/hdl/emit-sv.js, before they were deleted).
// This is the identity of a derived file with an earlier file, not a verification against the book's RTL (spec §15).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { applyDesignOverlay, fetchDesignFile, isDesignOverlay, DESIGN_OVERLAY_FORMAT } from '../src/hdl/design-overlay.js';
import { serialiseDesign } from '../src/hdl/design.js';
import { emitSystemVerilog } from '../src/hdl/emit-sv.js';
import { LIBRARY } from '../src/hdl/library.js';
import { diffDesigns, designFileTexts } from '../tools/design-overlay-diff.mjs';
import * as multi from '../tools/make-design-multi.mjs';
import * as pipe from '../tools/make-design-pipe.mjs';
import { fsFetch, ROOT_URL, shippedDesign } from './design-files-helpers.mjs';

const ROOT = fileURLToPath(ROOT_URL);
const sha = (s) => createHash('sha256').update(s).digest('hex');
const copy = (v) => JSON.parse(JSON.stringify(v));
const OVERLAY_FILES = { 'riscv-multi-m': 'content/designs/riscv-multi-m.overlay.json', 'riscv-pipe-m': 'content/designs/riscv-pipe-m.overlay.json' };
const GENERATORS = { 'riscv-multi-m': multi, 'riscv-pipe-m': pipe };
const BASES = { 'riscv-multi-m': 'riscv-multi', 'riscv-pipe-m': 'riscv-pipe' };

/** The SystemVerilog of a design as one text: every file of the emitter in its order, each after a "// ---- file: <name> ----" line. */
function emitted(design) {
  const e = emitSystemVerilog(design, LIBRARY);
  return e.files.map((f) => `// ---- file: ${f.name} ----\n${f.text}`).join('');
}

// Recorded from content/designs/riscv-multi-m.json (40826 bytes) and riscv-pipe-m.json (67164 bytes) as shipped at commit 103d390:
// `sv`: emitted() of JSON.parse(file); `json`: JSON.stringify(JSON.parse(file)).
const RECORDED = {
  'riscv-multi-m': { svLength: 36161, sv: 'fe929898a65afe5bcf13829e4843b0022430cf4c063c2876f7468e03b972c4c7', jsonLength: 19238, json: 'ac0c4700ff6681e839a7830e866b4e2c774677dd83c1858e4f667fabcab474de', files: 23, top: 'riscv_multi_m' },
  'riscv-pipe-m': { svLength: 57017, sv: '69bfc210d93fda61078ae6809f254445f5898afaa90f3f3172ef37b3ee03a429', jsonLength: 33893, json: '53f28b9c49cb7fe2252c1f2d6873765dfa32e0bced234fc56a41e4f82b948329', files: 31, top: 'riscv_pipe_m' },
};

// ---- the shipped files ------------------------------------------------------------------------------------------------------------

for (const id of Object.keys(OVERLAY_FILES)) {
  test(`${id}: the derived design has the JSON text and the SystemVerilog (SHA-256 and length) of the design file that was shipped before the overlay`, async () => {
    const rec = RECORDED[id];
    const d = await shippedDesign(id);
    assert.equal(JSON.stringify(d).length, rec.jsonLength);
    assert.equal(sha(JSON.stringify(d)), rec.json, 'JSON.stringify of the derived design (key order included)');
    const e = emitSystemVerilog(d, LIBRARY);
    const sv = emitted(d);
    assert.equal(e.files.length, rec.files);
    assert.equal(e.top, rec.top);
    assert.equal(sv.length, rec.svLength);
    assert.equal(sha(sv), rec.sv, 'the SystemVerilog, byte for byte');
  });

  test(`${id}: the full design is no longer a file; the overlay file is what the generator writes, is in serialiseDesign form, and is small`, async () => {
    assert.ok(!existsSync(join(ROOT, `content/designs/${id}.json`)), 'the full design with M is not shipped');
    const text = readFileSync(join(ROOT, OVERLAY_FILES[id]), 'utf8');
    const name = `${id}.json`;
    const texts = designFileTexts(GENERATORS[id].FILES, GENERATORS[id].OVERLAYS, { copyright: 'Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0. Rights class: content (book-derived; Apache-2.0).' });
    assert.equal(text, texts[name.replace(/\.json$/, '.overlay.json')], 'the file is what the generator would write');
    const overlay = JSON.parse(text);
    assert.equal(serialiseDesign(overlay), text);
    assert.ok(isDesignOverlay(overlay));
    assert.equal(overlay.base, `content/designs/${BASES[id]}.json`);
    assert.ok(text.length < 10000, `${text.length} bytes`);
    assert.match(overlay._copyright, /^Copyright \(c\) 2026 Sajid Muhaimin Choudhury\. Licensed under the Apache License, Version 2\.0\./);
  });

  test(`${id}: the derived design is withM(baseDesign()) of the generator: the same lists in the same order and the same text`, async () => {
    const want = GENERATORS[id].withM(GENERATORS[id].baseDesign());
    const d = await shippedDesign(id);
    assert.deepEqual(d, want);
    assert.deepEqual(d.hardware.nets.map((n) => n.name), want.hardware.nets.map((n) => n.name));
    assert.deepEqual(d.hardware.components.map((c) => c.id), want.hardware.components.map((c) => c.id));
    assert.equal(serialiseDesign(d), serialiseDesign(want));
    assert.equal(JSON.stringify(d), JSON.stringify(JSON.parse(serialiseDesign(want))), 'and the key order of the file it replaces (sorted)');
  });

  test(`${id}: the application's reader and the overlay agree: one request for the base design, one for the overlay, nothing else`, async () => {
    const asked = [];
    const log = async (u) => { asked.push(u.href.slice(ROOT_URL.href.length)); return fsFetch(u); };
    const d = await fetchDesignFile(OVERLAY_FILES[id], ROOT_URL, log);
    assert.deepEqual(asked, [OVERLAY_FILES[id], `content/designs/${BASES[id]}.json`]);
    assert.equal(d.hardware.name, RECORDED[id].top);
    asked.length = 0;
    await fetchDesignFile(`content/designs/${BASES[id]}.json`, ROOT_URL, log);
    assert.deepEqual(asked, [`content/designs/${BASES[id]}.json`], 'a design file that is not an overlay is read as it is');
  });
}

test('fetchDesignFile: a missing file is refused with its path and status; an overlay without a base, or nested too deeply, is refused', async () => {
  await assert.rejects(fetchDesignFile('content/designs/nothing.json', ROOT_URL, fsFetch), /content\/designs\/nothing\.json: 404/);
  const serve = (files) => async (u) => { const k = u.href.slice(ROOT_URL.href.length); return k in files ? { ok: true, status: 200, json: async () => copy(files[k]) } : { ok: false, status: 404 }; };
  await assert.rejects(fetchDesignFile('a.json', ROOT_URL, serve({ 'a.json': { format: DESIGN_OVERLAY_FORMAT } })), /names no base design/);
  await assert.rejects(fetchDesignFile('a.json', ROOT_URL, serve({ 'a.json': { format: DESIGN_OVERLAY_FORMAT, base: 'a.json' } })), /nested too deeply/);
  const chain = await fetchDesignFile('b.json', ROOT_URL, serve({
    'a.json': { name: 'a', hardware: { nets: [], components: [] } },
    'b.json': { format: DESIGN_OVERLAY_FORMAT, base: 'a.json', set: { name: 'b' } },
  }));
  assert.equal(chain.name, 'b');
  const two = await fetchDesignFile('c.json', ROOT_URL, serve({
    'a.json': { name: 'a', hardware: { nets: [], components: [] } },
    'b.json': { format: DESIGN_OVERLAY_FORMAT, base: 'a.json', set: { name: 'b', 'hardware/x': 1 } },
    'c.json': { format: DESIGN_OVERLAY_FORMAT, base: 'b.json', set: { 'hardware/x': 2 } },
  }));
  assert.deepEqual([two.name, two.hardware.x], ['b', 2], 'an overlay of an overlay');
});

// ---- the applier and the differ on small designs ------------------------------------------------------------------------------------

const net = (name, width = 1) => ({ name, width });
const comp = (id, extra = {}) => ({ id, type: 'gate', params: { op: 'and' }, connect: {}, ...extra });
const small = () => ({
  format: 'mavilera-design/2', name: 'small', kind: 'k',
  hardware: { name: 'small', isa: ['add', 'sub'], tables: { t: [{ a: '0' }, { a: '1' }] }, nets: [net('n0'), net('n1'), net('n2')], components: [comp('c0'), comp('c1'), comp('c2')] },
  layout: { blocks: { c0: 'c0' } },
});
const ov = (o) => ({ format: DESIGN_OVERLAY_FORMAT, base: 'x.json', ...o });
const ids = (d) => d.hardware.components.map((c) => c.id);

test('applyDesignOverlay: set (an existing key, a new key, a nested path, an escaped key), unset, and an array replaced whole; the arguments are not modified; the result has sorted keys', () => {
  const base = small(); const before = JSON.stringify(base);
  const overlay = ov({ set: { name: 'other', 'hardware/isa': ['add'], 'hardware/tables/t': [{ a: 'x' }], 'layout/blocks/c1~1x~0': 'q', extra: { z: 1, a: 2 } }, unset: ['kind'] });
  const o = JSON.stringify(overlay);
  const d = applyDesignOverlay(base, overlay);
  assert.equal(JSON.stringify(base), before); assert.equal(JSON.stringify(overlay), o);
  assert.equal(d.name, 'other'); assert.equal(d.kind, undefined); assert.deepEqual(d.hardware.isa, ['add']); assert.deepEqual(d.hardware.tables.t, [{ a: 'x' }]);
  assert.equal(d.layout.blocks['c1/x~'], 'q');
  assert.equal(JSON.stringify(d.extra), '{"a":2,"z":1}');
  assert.deepEqual(Object.keys(d), [...Object.keys(d)].sort());
});

test('applyDesignOverlay: nets and components are removed, replaced where they are, inserted after a named item or at the front, and added at the end, in that order', () => {
  const d = applyDesignOverlay(small(), ov({ components: {
    remove: ['c1'], replace: [comp('c2', { type: 'or' })],
    insert: [{ after: 'c0', items: [comp('i0'), comp('i1')] }, { after: null, items: [comp('f0')] }], add: [comp('a0'), comp('a1')],
  }, nets: { insert: [{ after: 'n1', items: [net('m', 8)] }], add: [net('z')] } }));
  assert.deepEqual(ids(d), ['f0', 'c0', 'i0', 'i1', 'c2', 'a0', 'a1']);
  assert.equal(d.hardware.components.find((c) => c.id === 'c2').type, 'or');
  assert.deepEqual(d.hardware.nets.map((n) => n.name), ['n0', 'n1', 'm', 'n2', 'z']);
  assert.equal(d.hardware.nets[2].width, 8);
});

test('applyDesignOverlay: an overlay that names an unknown component, net or path, or is malformed, is refused with an error that names it', () => {
  const refused = (overlay, re) => assert.throws(() => applyDesignOverlay(small(), overlay), re);
  refused(ov({ components: { replace: [comp('nope')] } }), /hardware\.components replace names "nope", which is not in the base design/);
  refused(ov({ components: { remove: ['nope'] } }), /hardware\.components remove names "nope"/);
  refused(ov({ components: { insert: [{ after: 'nope', items: [comp('x')] }] } }), /insert \(after\) names "nope"/);
  refused(ov({ components: { remove: ['c0'], insert: [{ after: 'c0', items: [comp('x')] }] } }), /insert \(after\) names "c0"/);
  refused(ov({ nets: { replace: [net('nope')] } }), /hardware\.nets replace names "nope"/);
  refused(ov({ components: { add: [comp('c1')] } }), /hardware\.components do not all have a distinct "id"/);
  refused(ov({ components: { frobnicate: [] } }), /unknown operation "frobnicate"/);
  refused(ov({ components: [] }), /"components" must be an object/);
  refused(ov({ set: { 'nothing/here': 1 } }), /set "nothing\/here": "nothing" is not an object/);
  refused(ov({ unset: ['nothing'] }), /unset "nothing": the design has no such key/);
  refused({ format: 'mavilera-design/2', base: 'x.json' }, /the format must be mavilera-design-overlay\/1/);
  assert.throws(() => applyDesignOverlay({ name: 'no hardware' }, ov({ components: { add: [comp('x')] } })), /no hardware\.components list/);
});

/** diff -> apply must give the derived design exactly (as serialiseDesign writes it). */
const roundTrip = (a, b) => {
  const overlay = diffDesigns(a, b, { baseFile: 'x.json' });
  assert.equal(serialiseDesign(applyDesignOverlay(a, overlay)), serialiseDesign(b));
  assert.equal(serialiseDesign(overlay), serialiseDesign(JSON.parse(JSON.stringify(overlay))));
  return overlay;
};

test('diffDesigns: positions: an item inserted in the middle, at the front and at the end, items removed and replaced, all in one round trip', () => {
  const a = small(); const b = small();
  b.hardware.components = [comp('f0'), comp('c0'), comp('i0'), comp('c2', { params: { op: 'xor' } }), comp('a0')];
  b.hardware.nets = [net('n0'), net('n1'), net('n2'), net('z'), net('y')];
  b.name = 'derived'; b.hardware.isa = ['add', 'sub', 'mul']; b.hardware.extra = true; delete b.kind; b.hardware.tables.t[1].a = '0';
  const o = roundTrip(a, b);
  assert.deepEqual(o.components.remove, ['c1']);
  assert.deepEqual(o.components.replace.map((c) => c.id), ['c2']);
  assert.deepEqual(o.components.insert, [{ after: null, items: [comp('f0')] }, { after: 'c0', items: [comp('i0')] }]);
  assert.deepEqual(o.components.add.map((c) => c.id), ['a0']);
  assert.deepEqual(o.nets, { add: [net('z'), net('y')] });
  assert.deepEqual(o.unset, ['kind']);
  assert.deepEqual(Object.keys(o.set).sort(), ['hardware/extra', 'hardware/isa', 'hardware/tables/t', 'name']);
  assert.equal(o.set['hardware/tables/t'].length, 2, 'a changed array is carried whole');
});

test('diffDesigns: no change gives an overlay with no operation; keys with "/" and "~" round trip; a reordering of common items is refused, not misrepresented', () => {
  const a = small();
  const none = roundTrip(a, copy(a));
  assert.deepEqual(Object.keys(none).sort(), ['base', 'format']);
  const b = small(); b.layout.blocks['p/q~r'] = 's';
  assert.deepEqual(Object.keys(roundTrip(a, b).set), ['layout/blocks/p~1q~0r']);
  const c = small(); c.hardware.components.reverse();
  assert.throws(() => diffDesigns(a, c, { baseFile: 'x.json' }), /the order of the common items differs/);
  assert.throws(() => diffDesigns(a, b, {}), /needs the path of the base design file/);
  const dup = small(); dup.hardware.components.push(comp('c0'));
  assert.throws(() => diffDesigns(a, dup, { baseFile: 'x.json' }), /distinct "id"/);
});

test('diffDesigns: the key order of the two designs does not matter (the files are written sorted), the content does', () => {
  const a = small(); const b = small();
  b.hardware = Object.fromEntries(Object.keys(b.hardware).reverse().map((k) => [k, b.hardware[k]]));
  const o = roundTrip(a, b);
  assert.deepEqual(Object.keys(o).sort(), ['base', 'format']);
});

test('diffDesigns on the generators: the overlay of withM(baseDesign()) over baseDesign() applies to the base design file (read from disk) and gives the design of the generator', async () => {
  for (const [id, g] of Object.entries(GENERATORS)) {
    const overlay = diffDesigns(g.baseDesign(), g.withM(g.baseDesign()), { baseFile: `content/designs/${BASES[id]}.json` });
    const base = JSON.parse(readFileSync(join(ROOT, `content/designs/${BASES[id]}.json`), 'utf8'));
    assert.equal(serialiseDesign(applyDesignOverlay(base, overlay)), serialiseDesign(g.withM(g.baseDesign())), id);
    assert.deepEqual(overlay.components.replace.map((c) => c.id).sort(), id === 'riscv-multi-m' ? ['alu_decoder', 'aq'] : ['alu_dec', 'xm'], 'the two components changed in place');
    assert.equal(overlay.components.add.length, 6);
    assert.equal(overlay.nets.add.length, 6);
    assert.equal(overlay.components.insert, undefined, 'withM only appends');
  }
});
