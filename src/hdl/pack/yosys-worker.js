// yosys-worker.js -- module Worker that runs the own WebAssembly build of Yosys (HDL Design Studio DS-5, decisions E1 and E2) on
// files given to it, in the in-memory file system of wasi.js; the page never blocks while Yosys runs. The page (yosys.js) cancels
// a run, or ends one that is over its time, by terminating this Worker. One fresh instance per run (Yosys keeps global state); the
// compiled core is kept between runs.
//
//   {id, op: 'probe', base}                      -> {id, ok, info}            (loader.js probe)
//   {id, op: 'load', base} | {id, op: 'load', wasmUrl}                       (the pack, or a development build by URL)
//        -> {id, progress: {loaded, total, done, fromCache?}} ... then {id, ok, version, ms}
//   {id, op: 'run', args, files: {name: text}, outputs: [names]}
//        -> {id, ok, exit, stdout, stderr, outputs: {name: text | null}, ms, memoryBytes}
//   any failure -> {id, ok: false, error, code?}
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { WasiHost } from './wasi.js';
import { probe, loadCore } from './loader.js';

let core = null; // the compiled module
let version = null;
const dec = new TextDecoder();

const ops = {
  async probe({ base }) { return { info: await probe(base) }; },

  async load({ id, base, wasmUrl }) {
    const t = performance.now();
    if (wasmUrl) {
      core = await WebAssembly.compileStreaming(fetch(wasmUrl));
      version = `development: ${wasmUrl}`;
    } else {
      const info = await probe(base);
      core = await loadCore(info.core, { onProgress: (progress) => self.postMessage({ id, progress }) });
      version = info.version;
    }
    return { version, ms: performance.now() - t };
  },

  async run({ args = [], files = {}, outputs = [] }) {
    if (!core) throw new Error('Yosys is not loaded');
    const host = new WasiHost({ args: ['yosys', ...args], env: { HOME: '/' }, files });
    const t = performance.now();
    const instance = await WebAssembly.instantiate(core, host.imports());
    let exit;
    try { exit = host.start(instance); } catch (e) {
      // a trap (out of memory at the module's cap, an uncaught exception): reported as an exit that is not 0, with what was written
      exit = -1;
      host.out[1].push(new TextEncoder().encode(`\nERROR: Yosys stopped: ${e?.message ?? e}\n`));
    }
    const out = {};
    for (const name of outputs) { const b = host.readFile(name); out[name] = b ? dec.decode(b) : null; }
    return { exit, stdout: host.stdout, stderr: host.stderr, outputs: out, ms: performance.now() - t, memoryBytes: instance.exports.memory.buffer.byteLength };
  },
};

self.onmessage = async ({ data }) => {
  const { id, op } = data;
  try {
    if (!Object.hasOwn(ops, op)) throw new Error(`unknown operation ${op}`);
    self.postMessage({ id, ok: true, ...(await ops[op](data)) });
  } catch (e) {
    self.postMessage({ id, ok: false, error: `${e?.message ?? e}`, ...(e?.code ? { code: e.code } : {}) });
  }
};
