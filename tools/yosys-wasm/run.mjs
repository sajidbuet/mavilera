// run.mjs -- runs the own WebAssembly build of Yosys (tools/yosys-wasm/build.sh) under Node's WASI, as native Yosys is run:
//   node --experimental-wasm-exnref tools/yosys-wasm/run.mjs <yosys.wasm> <directory> [yosys arguments...]
// The directory is the guest's root and working directory (preopened as /); the arguments are passed to Yosys unchanged, so the
// tests can spawn this as they spawn native Yosys. Exit status, stdout and stderr are Yosys's. Development tool (DS-5
// step 0, decision E1); the browser has its own host (src/hdl/pack/, decision E2).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { WASI } from 'node:wasi';

const [wasmPath, dir, ...args] = process.argv.slice(2);
if (!wasmPath || !dir) {
  process.stderr.write('usage: node --experimental-wasm-exnref run.mjs <yosys.wasm> <directory> [yosys arguments...]\n');
  process.exit(2);
}
// Node's WASI is not a sandbox; it is used here only on files the tests write. wasi-libc starts in "/", so relative names
// resolve in the directory.
const wasi = new WASI({ version: 'preview1', args: ['yosys', ...args], env: { HOME: '/' }, preopens: { '/': resolve(dir) }, returnOnExit: true });
const module = await WebAssembly.compile(readFileSync(wasmPath));
const instance = await WebAssembly.instantiate(module, wasi.getImportObject());
process.exitCode = wasi.start(instance);
