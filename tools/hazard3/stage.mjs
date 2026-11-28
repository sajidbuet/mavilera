// stage.mjs -- stages the Hazard3 pack for the site (HDL Design Studio DS-7, roadmap §9.9; decisions F3 and F11 of 2026-11-26): the
// pinned Hazard3 sources with the application's own system h3_soc.v, and the netlist the module runs, elaborated from them by the own
// WebAssembly Yosys build with the importer's script (opt, the module's keep list: signals.js H3_MODULE_KEEP), in the form src/arch/hazard3/pack.js reads:
//   <out>/current.json                          {format, manifest: '<version>/manifest.json'}
//   <out>/<version>/manifest.json               {format, version, hazard3, soc, top, keep, yosys, netlist, sources, licences}
//   <out>/<version>/h3_soc-<sha12>.json.gz      the netlist (Yosys write_json; bytes and sha256 of the decoded file)
//   <out>/<version>/sources-<sha12>.json.gz     {format, files: [{name, path, origin, sha256, text}]}: the 29 pinned .v and .vh files
//                                               unchanged, and h3_soc.v
//   <out>/<version>/licences/                   Hazard3's LICENSE, NOTICE.txt (what the pack holds, who holds the copyright, what was
//                                               derived), index.json
//
//   node tools/hazard3/stage.mjs <out folder> [--hazard3 <dir>] [--yosys <yosys.wasm>] [--any-build]
//
// <dir> defaults to HAZARD3_DIR, else <os temp>/mavilera-hazard3/<tag> (tools/hazard3/fetch.mjs); every file is checked against
// pins.json. The Yosys build defaults to YOSYS_WASM and must be the one tools/yosys-wasm/pins.json records, unless --any-build.
// Node writes no time or name into a gzip header: staging the same inputs twice gives the same bytes. Nothing is written into the
// repository: the out folder is served by tools/serve.mjs as /hazard3-rtl/ (HAZARD3_SITE) and published beside the module by
// tools/release.mjs --hazard3. Development only.
// Hazard3 is Copyright Luke Wren and licensed under the Apache License, Version 2.0.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { gzipSync, constants } from 'node:zlib';
import { ROOT, pins, pinnedSources, elaborate } from './elaborate.mjs';
import { H3_TOP } from '../../src/arch/hazard3/soc.js';
import { H3_MODULE_KEEP } from '../../src/arch/hazard3/signals.js';
import { PACK_FORMAT, SOURCES_FORMAT, SOC_PATH } from '../../src/arch/hazard3/pack.js';

const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const argv = process.argv.slice(2);
const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
const outDir = argv.find((a, i) => !a.startsWith('--') && !['--hazard3', '--yosys'].includes(argv[i - 1]));
const h3Dir = opt('--hazard3') ?? process.env.HAZARD3_DIR ?? join(tmpdir(), 'mavilera-hazard3', pins.tag);
const wasm = opt('--yosys') ?? process.env.YOSYS_WASM;
if (!outDir || !wasm) {
  console.error('usage: node tools/hazard3/stage.mjs <out folder> [--hazard3 <dir>] [--yosys <yosys.wasm>] [--any-build]  (or HAZARD3_DIR, YOSYS_WASM)');
  process.exit(2);
}
const ypins = JSON.parse(readFileSync(join(ROOT, 'tools', 'yosys-wasm', 'pins.json'), 'utf8'));
const core = readFileSync(wasm);
const coreSha = sha256(core);
if (!argv.includes('--any-build') && coreSha !== ypins.outputs.yosysWasm.sha256) {
  console.error(`${wasm}: SHA-256 ${coreSha}; tools/yosys-wasm/pins.json records ${ypins.outputs.yosysWasm.sha256} (--any-build to stage anyway)`);
  process.exit(1);
}

// the sources: the pinned files (checked), then the system
const { sources, data } = pinnedSources(h3Dir);
const socText = readFileSync(join(ROOT, SOC_PATH), 'utf8');
const files = pins.files.filter((f) => /\.vh?$/.test(f.path)).map((f) => {
  const name = basename(f.path);
  return { name, path: f.path, origin: 'hazard3', sha256: f.sha256, text: sources[name] ?? data[name] };
});
files.push({ name: 'h3_soc.v', path: SOC_PATH, origin: 'mavilera', sha256: sha256(Buffer.from(socText, 'utf8')), text: socText });

const keep = [...H3_MODULE_KEEP]; // the run's nets and the three-stage view's (signals.js)
const { json, netlist } = await elaborate(wasm, { ...sources, 'h3_soc.v': socText }, data, H3_TOP, { opt: true, keep });
const cells = Object.values(netlist.modules[H3_TOP].cells).length;

const gz = (text) => { const raw = Buffer.from(text, 'utf8'); return { raw, gz: gzipSync(raw, { level: constants.Z_BEST_COMPRESSION }) }; };
const net = gz(json);
const src = gz(`${JSON.stringify({ format: SOURCES_FORMAT, files })}\n`);
const netSha = sha256(net.raw); const srcSha = sha256(src.raw);
const version = `${pins.tag}-${sha256(`${netSha}\n${srcSha}\n`).slice(0, 12)}`;
const dir = join(resolve(outDir), version);
rmSync(dir, { recursive: true, force: true });
mkdirSync(join(dir, 'licences'), { recursive: true });
const netFile = `h3_soc-${netSha.slice(0, 12)}.json.gz`;
const srcFile = `sources-${srcSha.slice(0, 12)}.json.gz`;
writeFileSync(join(dir, netFile), net.gz);
writeFileSync(join(dir, srcFile), src.gz);

// licences: Hazard3's licence text as pinned, and a notice of what the pack holds (Apache-2.0 section 4: the licence with every copy,
// a prominent notice on what was derived)
writeFileSync(join(dir, 'licences', 'LICENSE-hazard3'), readFileSync(join(h3Dir, 'LICENSE')));
const notice = `Hazard3 pack ${version} of MAVILERA (HDL Design Studio, module Hazard3)

Hazard3 ${pins.tag} (${pins.repository}, commit ${pins.commit}),
Copyright Luke Wren (the years in each file's header), licensed under the Apache License,
Version 2.0 (LICENSE-hazard3, the licence file of that commit). The ${files.length - 1} Verilog files and
headers of the pack are those of that commit, unchanged.

h3_soc.v (${SOC_PATH} of MAVILERA): the system around the core,
Copyright (c) 2026 Sajid Muhaimin Choudhury, licensed under the Apache License, Version 2.0.

${netFile} is a netlist derived from those files: elaborated with top module ${H3_TOP} by Yosys
${ypins.yosys.tag} (MAVILERA's own WebAssembly build) with the script of MAVILERA's importer
(src/hdl/pack/yosys.js elaborationScript: read_verilog, hierarchy, proc, flatten, memory_collect,
opt with the memories and ${keep.length} named nets kept, async2sync, dffunmap, write_json). It is
Hazard3 in another form, combined with h3_soc.v; no file of Hazard3 was modified.
`;
writeFileSync(join(dir, 'licences', 'NOTICE.txt'), notice);
writeFileSync(join(dir, 'licences', 'index.json'), `${JSON.stringify({ files: [
  { name: 'LICENSE-hazard3', covers: `Hazard3 ${pins.tag} (Luke Wren): the pinned sources and the netlist derived from them` },
  { name: 'NOTICE.txt', covers: 'what the pack holds and how the netlist was derived' },
] }, null, 2)}\n`);

const manifest = {
  format: PACK_FORMAT,
  version,
  hazard3: { repository: pins.repository, tag: pins.tag, commit: pins.commit, licence: pins.licence },
  soc: { path: SOC_PATH, sha256: files.at(-1).sha256 },
  top: H3_TOP,
  keep,
  yosys: { tag: ypins.yosys.tag, commit: ypins.yosys.commit, core: coreSha },
  netlist: { file: netFile, bytes: net.raw.length, sha256: netSha, encoding: 'gzip', transferBytes: net.gz.length, cells },
  sources: { file: srcFile, bytes: src.raw.length, sha256: srcSha, encoding: 'gzip', transferBytes: src.gz.length, files: files.length },
  licences: 'licences/index.json',
};
writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
writeFileSync(join(resolve(outDir), 'current.json'), `${JSON.stringify({ format: PACK_FORMAT, manifest: `${version}/manifest.json` }, null, 2)}\n`);
console.log(`staged ${version} in ${resolve(outDir)}: netlist ${net.raw.length} bytes (${net.gz.length} gzip, ${cells} cells), sources ${files.length} files ${src.raw.length} bytes (${src.gz.length} gzip)`);
