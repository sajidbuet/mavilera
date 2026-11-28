// stage.mjs -- stages the Yosys pack for the site (HDL Design Studio DS-5 step 2; decision E1): the own WebAssembly build of Yosys
// as one content-hashed, gzip-compressed core with its manifest and licence texts, in the form src/hdl/pack/loader.js reads:
//   <out>/current.json                         {format, manifest: '<version>/manifest.json'}
//   <out>/<version>/manifest.json              {format, version, yosys: {tag, commit}, core: {file, bytes, sha256, encoding, transferBytes},
//                                               licences: 'licences/index.json', maxMemoryBytes}
//   <out>/<version>/yosys-<sha12>.wasm.gz      the core (bytes and sha256 of the decoded file)
//   <out>/<version>/licences/                  the texts of licences.json and index.json
//
//   node tools/yosys-wasm/stage.mjs <yosys.wasm> <out folder> --work <build.sh's work folder> [--any-build]
//
// The core must be the build pins.json records (outputs.yosysWasm), unless --any-build. Nothing is written into the repository:
// the out folder is served by tools/serve.mjs as /yosys-wasm/ (YOSYS_WASM_SITE) and published beside the application later.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync, constants } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const FORMAT = 'mavilera-yosys-pack-1'; // src/hdl/pack/loader.js PACK_FORMAT
const argv = process.argv.slice(2);
const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
const [wasmPath, outDir] = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1] === '--work'));
const work = opt('--work');
if (!wasmPath || !outDir || !work) {
  console.error('usage: node tools/yosys-wasm/stage.mjs <yosys.wasm> <out folder> --work <build work folder> [--any-build]');
  process.exit(2);
}
const pins = JSON.parse(readFileSync(join(HERE, 'pins.json'), 'utf8'));
const licences = JSON.parse(readFileSync(join(HERE, 'licences.json'), 'utf8')).files;

const raw = readFileSync(wasmPath);
const sha256 = createHash('sha256').update(raw).digest('hex');
const want = pins.outputs.yosysWasm;
if (!argv.includes('--any-build') && (sha256 !== want.sha256 || raw.length !== want.bytes)) {
  console.error(`${wasmPath}: ${raw.length} bytes, SHA-256 ${sha256}; pins.json records ${want.bytes} bytes, ${want.sha256} (--any-build to stage it anyway)`);
  process.exit(1);
}
const version = `${pins.yosys.tag}-${sha256.slice(0, 12)}`;
const dir = join(resolve(outDir), version);
mkdirSync(join(dir, 'licences'), { recursive: true });

const gz = gzipSync(raw, { level: constants.Z_BEST_COMPRESSION }); // Node writes no time or name into the header: the same bytes each time
const file = `yosys-${sha256.slice(0, 12)}.wasm.gz`;
writeFileSync(join(dir, file), gz);

const index = [];
for (const l of licences) {
  const from = join(work, l.from);
  if (!existsSync(from)) { console.error(`licence text missing: ${from} (fetch.sh, fetch-licences.sh)`); process.exit(1); }
  copyFileSync(from, join(dir, 'licences', l.name));
  index.push({ name: l.name, covers: l.covers });
}
writeFileSync(join(dir, 'licences', 'index.json'), `${JSON.stringify({ files: index }, null, 2)}\n`);

const manifest = {
  format: FORMAT,
  version,
  yosys: { tag: pins.yosys.tag, commit: pins.yosys.commit },
  core: { file, bytes: raw.length, sha256, encoding: 'gzip', transferBytes: gz.length },
  maxMemoryBytes: 1073741824, // tools/yosys-wasm/build.sh --max-memory
  licences: 'licences/index.json',
};
writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
writeFileSync(join(resolve(outDir), 'current.json'), `${JSON.stringify({ format: FORMAT, manifest: `${version}/manifest.json` }, null, 2)}\n`);
console.log(`staged ${version}: ${file} ${gz.length} bytes (core ${raw.length}), ${index.length} licence texts, in ${resolve(outDir)}`);
