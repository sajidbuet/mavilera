// elaborate.mjs -- Hazard3 elaborated under Node by the own WebAssembly Yosys build with the importer's script (src/hdl/pack/yosys.js
// elaborationScript: opt after memory_collect), for the development tools and tests of DS-7 (roadmap §9.9). The pinned files of
// pins.json are read from a folder (tools/hazard3/fetch.mjs) and checked by SHA-256; the pack's file names are flat (no folders).
// Development only.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { readFileSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { setFlagsFromString } from 'node:v8';
import { fileURLToPath } from 'node:url';
import { WasiHost } from '../../src/hdl/pack/wasi.js';
import { elaborationScript } from '../../src/hdl/pack/yosys.js';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(HERE, '..', '..');
export const pins = JSON.parse(readFileSync(join(HERE, 'pins.json'), 'utf8'));

/** The pinned Verilog files (`sources`, by flat name) and headers (`data`) of a Hazard3 folder; throws on a file that is not the pinned one. */
export function pinnedSources(dir) {
  const sources = {}; const data = {};
  for (const f of pins.files) {
    const b = readFileSync(join(dir, f.path));
    if (createHash('sha256').update(b).digest('hex') !== f.sha256) throw new Error(`${f.path}: not the pinned file`);
    if (f.path.endsWith('.v')) sources[basename(f.path)] = b.toString('utf8');
    else if (f.path.endsWith('.vh')) data[basename(f.path)] = b.toString('utf8');
  }
  return { sources, data };
}

let compiled = null;
/**
 * Elaborates `top` from `sources` (+ `data` files beside them) with the own Yosys build at `wasmPath`; resolves to
 * {json (text), netlist (parsed), ms}. `opts` as elaborationScript's ({opt, keep}).
 */
export async function elaborate(wasmPath, sources, data, top, opts = { opt: true, keep: [] }) {
  if (!compiled || compiled.path !== wasmPath) {
    setFlagsFromString('--experimental-wasm-exnref');
    compiled = { path: wasmPath, core: await WebAssembly.compile(readFileSync(wasmPath)) };
  }
  const script = elaborationScript(Object.keys(sources), top, opts);
  const host = new WasiHost({ args: ['yosys', '-q', '-s', 'elab.ys'], env: { HOME: '/' }, files: { ...data, ...sources, 'elab.ys': script } });
  const t = performance.now();
  const inst = await WebAssembly.instantiate(compiled.core, host.imports());
  const code = host.start(inst);
  if (code !== 0) throw new Error(`Yosys exit ${code}: ${host.stderr.slice(-2000)}`);
  const json = new TextDecoder().decode(host.readFile('netlist.json'));
  return { json, netlist: JSON.parse(json), ms: performance.now() - t };
}

/** The application's Hazard3 system (src/arch/hazard3/rtl/h3_soc.v) with the pinned core of `dir`, elaborated as the module will (opt, its keep list). */
export async function elaborateSoc(wasmPath, dir, keep) {
  const { sources, data } = pinnedSources(dir);
  sources['h3_soc.v'] = readFileSync(join(ROOT, 'src', 'arch', 'hazard3', 'rtl', 'h3_soc.v'), 'utf8');
  return elaborate(wasmPath, sources, data, 'h3_soc', { opt: true, keep });
}
