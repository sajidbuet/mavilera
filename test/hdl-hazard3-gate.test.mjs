// hdl-hazard3-gate.test.mjs -- optional: Hazard3 v1.1.1 (pinned in tools/hazard3/pins.json, fetched by tools/hazard3/fetch.mjs into
// HAZARD3_DIR) configured RV32IM in tools/hazard3/gate_soc.v, elaborated by the own WebAssembly Yosys build (YOSYS_WASM) with the importer's
// script (opt, nothing kept), runs a program of the RISC-V module's assembler (stores, loads, mul, div, branches) on the evaluator and
// stores its two results again and again (DS-7 step 0, roadmap §9.9). Skipped, saying why, unless both variables name the files. It
// shows that this core runs this program on the evaluator; it is not the verification record of spec §15.
// Also, always: pins.json's form (tag, commit, licence, the files of hdl/hazard3.f with their hashes).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const pins = JSON.parse(readFileSync(join(ROOT, 'tools', 'hazard3', 'pins.json'), 'utf8'));

test('tools/hazard3/pins.json: Hazard3 v1.1.1 at 8af9929, Apache-2.0; the licence, the file list, the 21 core files and 8 headers with SHA-256', () => {
  assert.equal(pins.tag, 'v1.1.1');
  assert.equal(pins.commit, '8af992930f71a69b0e06c38734c1094f41a05ca0');
  assert.equal(pins.licence, 'Apache-2.0');
  const paths = pins.files.map((f) => f.path);
  assert.ok(paths.includes('LICENSE') && paths.includes('hdl/hazard3.f') && paths.includes('hdl/hazard3_cpu_1port.v'));
  assert.equal(paths.filter((p) => p.endsWith('.v')).length, 21);
  assert.equal(paths.filter((p) => p.endsWith('.vh')).length, 8);
  for (const f of pins.files) assert.match(f.sha256, /^[0-9a-f]{64}$/, f.path);
  assert.equal(new Set(paths.map((p) => p.split('/').pop())).size, paths.length, 'flat names are unique (the pack has no folders)');
});

const H3 = process.env.HAZARD3_DIR; const WASM = process.env.YOSYS_WASM;
const skip = H3 && WASM && existsSync(join(H3, 'hdl', 'hazard3_core.v')) && existsSync(WASM) ? false
  : 'HAZARD3_DIR (tools/hazard3/fetch.mjs) and YOSYS_WASM (tools/yosys-wasm/build.sh) do not both name their files';

test('Hazard3 RV32IM in gate_soc runs the gate program on the evaluator: every stored result as expected', { skip, timeout: 600000 }, () => {
  const r = spawnSync(process.execPath, [join(ROOT, 'tools', 'hazard3', 'speed-gate.mjs'), H3, '--yosys', WASM, '--cycles', '8000', '--browser', 'none'], { encoding: 'utf8', maxBuffer: 1 << 24 });
  const line = r.stdout.split('\n').find((l) => l.includes('none kept'));
  assert.ok(line, r.stdout + r.stderr);
  assert.match(line, /\d+ results, all as expected/, line); // the speed depends on the computer: not asserted here
});
