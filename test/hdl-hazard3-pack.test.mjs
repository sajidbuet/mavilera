// hdl-hazard3-pack.test.mjs -- the Hazard3 pack (HDL Design Studio DS-7, roadmap §9.9; decisions F3 and F11 of 2026-11-26): the loader
// src/arch/hazard3/pack.js over HTTP (tools/serve.mjs) on a small pack made here (always): probe, decode and check, a damaged file
// refused, a pack whose netlist does not keep the module's nets refused, sources checked file by file. With HAZARD3_SITE (a folder of
// tools/hazard3/stage.mjs) and YOSYS_WASM (the pinned build): the staged pack itself, read through the loader as the module reads it,
// holds the pinned Hazard3 files unchanged and this repository's h3_soc.v, keeps the module's nets, and its netlist equals byte for byte
// a fresh elaboration of the pack's own sources by the pinned Yosys build (F11); the netlist runs a program to its EXIT on the
// evaluator. Skipped, saying why, without both variables. Nothing here was run on a board.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { startServer } from '../tools/serve.mjs';
import { probe, loadText, loadNetlist, loadSources, Hazard3PackError, PACK_FORMAT, SOURCES_FORMAT, SOC_PATH, PACK_DIR } from '../src/arch/hazard3/pack.js';
import { H3_TOP, H3_PROFILE, H3Run } from '../src/arch/hazard3/soc.js';
import { H3_MODULE_KEEP } from '../src/arch/hazard3/signals.js';
import { assemble } from '../src/asm/assembler.js';

const sha = (b) => createHash('sha256').update(b).digest('hex');
const ROOT = new URL('..', import.meta.url);

/** Serves `dir` as /hazard3-rtl/; resolves to {base, close}. */
async function serve(dir) {
  const { server, url } = await startServer({ port: 0, hazard3: dir, picoFull: null, yosysWasm: null });
  return { base: new URL(PACK_DIR, url).href, close: () => new Promise((r) => server.close(r)) };
}

/** A small pack in a new folder: a netlist with module `top` and a sources bundle of one file. */
function smallPack({ keep = ['a.b'], top = 'h3_soc' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'h3pack-'));
  const v = 'v0-test';
  mkdirSync(join(dir, v));
  const entry = (file, text) => {
    const raw = Buffer.from(text); const gz = gzipSync(raw);
    writeFileSync(join(dir, v, file), gz);
    return { file, bytes: raw.length, sha256: sha(raw), encoding: 'gzip', transferBytes: gz.length };
  };
  const text = 'module h3_soc; endmodule\n';
  const manifest = { format: PACK_FORMAT, version: v, top, keep,
    netlist: entry('n.json.gz', JSON.stringify({ modules: { [top]: { cells: {} } } })),
    sources: entry('s.json.gz', JSON.stringify({ format: SOURCES_FORMAT, files: [{ name: 'h3_soc.v', path: SOC_PATH, origin: 'mavilera', sha256: sha(Buffer.from(text)), text }] })) };
  writeFileSync(join(dir, v, 'manifest.json'), JSON.stringify(manifest));
  writeFileSync(join(dir, 'current.json'), JSON.stringify({ format: PACK_FORMAT, manifest: `${v}/manifest.json` }));
  return { dir, v };
}

test('the loader: probe, a checked netlist and sources, progress reported', async () => {
  const { dir } = smallPack();
  const s = await serve(dir);
  try {
    const p = await probe(s.base, { keep: ['a.b'] });
    assert.equal(p.version, 'v0-test');
    assert.equal(p.cacheAvailable, false, 'no Cache API under Node');
    assert.equal(p.toDownload, p.netlist.transferBytes);
    const seen = [];
    const n = await loadNetlist(p, { onProgress: (e) => seen.push(e) });
    assert.ok(n.modules.h3_soc);
    assert.ok(seen.at(-1).done && seen.at(-1).loaded === p.netlist.transferBytes);
    const files = await loadSources(p);
    assert.deepEqual(files.map((f) => f.path), [SOC_PATH]);
  } finally { await s.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('the loader refuses: a damaged file, an older pack (a net not kept), a bad pointer, a source whose text was changed', async () => {
  const { dir, v } = smallPack();
  const s = await serve(dir);
  try {
    await assert.rejects(probe(s.base, { keep: ['a.b', 'c.d'] }), (e) => e instanceof Hazard3PackError && e.code === 'manifest' && /c\.d/.test(e.message));
    const p = await probe(s.base);
    writeFileSync(join(dir, v, 'n.json.gz'), gzipSync(Buffer.from(JSON.stringify({ modules: { h3_soc: { cells: { x: {} } } } }))));
    await assert.rejects(loadText(p.netlist), (e) => e.code === 'integrity');
    writeFileSync(join(dir, v, 'n.json.gz'), Buffer.from('not gzip'));
    await assert.rejects(loadText(p.netlist), (e) => e.code === 'integrity');
    // a bundle whose own hash is right but whose file text is not the one its entry names
    const bundle = JSON.stringify({ format: SOURCES_FORMAT, files: [{ name: 'h3_soc.v', path: SOC_PATH, origin: 'mavilera', sha256: '0'.repeat(64), text: 'x' }] });
    const raw = Buffer.from(bundle); writeFileSync(join(dir, v, 's.json.gz'), gzipSync(raw));
    await assert.rejects(loadSources({ ...p, sources: { ...p.sources, bytes: raw.length, sha256: sha(raw) } }), (e) => e.code === 'integrity');
    writeFileSync(join(dir, 'current.json'), JSON.stringify({ format: 'other', manifest: `${v}/manifest.json` }));
    await assert.rejects(probe(s.base), (e) => e.code === 'manifest');
    rmSync(join(dir, 'current.json'));
    await assert.rejects(probe(s.base), (e) => e.code === 'network');
  } finally { await s.close(); rmSync(dir, { recursive: true, force: true }); }
});

const SITE = process.env.HAZARD3_SITE; const WASM = process.env.YOSYS_WASM;
const skip = SITE && WASM && existsSync(join(SITE, 'current.json')) && existsSync(WASM) ? false
  : 'HAZARD3_SITE (tools/hazard3/stage.mjs) and YOSYS_WASM (tools/yosys-wasm/build.sh) do not both name their files';

test('the staged pack: pinned files unchanged, this h3_soc.v, the module\'s nets kept, the netlist an elaboration of its own sources (F11), a program run', { skip, timeout: 600000 }, async () => {
  const { pins, elaborate } = await import('../tools/hazard3/elaborate.mjs');
  const ypins = JSON.parse(readFileSync(new URL('tools/yosys-wasm/pins.json', ROOT), 'utf8'));
  const s = await serve(SITE);
  try {
    const p = await probe(s.base, { keep: [...H3_MODULE_KEEP] });
    const m = p.manifest;
    assert.equal(m.top, H3_TOP);
    assert.deepEqual([m.hazard3.tag, m.hazard3.commit], [pins.tag, pins.commit]);
    assert.equal(m.yosys.core, ypins.outputs.yosysWasm.sha256, 'staged with the pinned Yosys build');
    const soc = readFileSync(new URL(SOC_PATH, ROOT));
    assert.equal(m.soc.sha256, sha(soc), 'staged from this repository\'s h3_soc.v');

    const files = await loadSources(p);
    const pinned = pins.files.filter((f) => /\.vh?$/.test(f.path));
    assert.deepEqual(files.filter((f) => f.origin === 'hazard3').map((f) => [f.path, f.sha256]), pinned.map((f) => [f.path, f.sha256]), 'every pinned .v and .vh, unchanged');
    for (const f of files) assert.equal(sha(Buffer.from(f.text, 'utf8')), f.sha256, `${f.path}: its text is the pinned bytes`);
    const own = files.filter((f) => f.origin === 'mavilera');
    assert.deepEqual(own.map((f) => [f.path, f.text]), [[SOC_PATH, soc.toString('utf8')]]);

    const text = await loadText(p.netlist);
    const sources = Object.fromEntries(files.filter((f) => f.name.endsWith('.v')).map((f) => [f.name, f.text]));
    const data = Object.fromEntries(files.filter((f) => f.name.endsWith('.vh')).map((f) => [f.name, f.text]));
    const fresh = await elaborate(WASM, sources, data, m.top, { opt: true, keep: m.keep });
    assert.ok(fresh.json === text, `the shipped netlist equals a fresh elaboration of the shipped sources (${text.length} and ${fresh.json.length} characters)`);

    const run = new H3Run(JSON.parse(text));
    const prog = assemble([{ name: 'hi.s', text: '        li x5, 0x80000000\n        li x1, 72\n        sb x1, 0(x5)\n        li x1, 105\n        sb x1, 0(x5)\n        li x1, 7\n        sw x1, 4(x5)\n' }], { profile: H3_PROFILE });
    assert.ok(prog.ok);
    run.load(prog);
    assert.deepEqual(run.run(5000), { kind: 'exit', code: 7 });
    assert.equal(String.fromCharCode(...run.output), 'Hi');
  } finally { await s.close(); }
});
