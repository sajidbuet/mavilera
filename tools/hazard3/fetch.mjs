// fetch.mjs -- the pinned Hazard3 sources (HDL Design Studio DS-7 step 0, roadmap §9.9; decisions F1 and F3 of 2026-11-26): the core's
// Verilog files of hdl/hazard3.f, the headers beside them and the licence, at the tag and commit of pins.json, each checked by SHA-256.
// Development tool: it writes outside the repository (default <os temp>/mavilera-hazard3/<tag>), nothing into src/ or content/; the
// shipping of these files (F3) is step 2's.
//   node tools/hazard3/fetch.mjs [outdir]                 download from GitHub at the pinned commit and check every file
//   node tools/hazard3/fetch.mjs --check <dir>            check a folder that holds the files (a checkout on Windows may fail it:
//                                                         core.autocrlf converts line endings; the hashes are of the committed bytes)
//   node tools/hazard3/fetch.mjs --pin <checkout>         write pins.json from a checkout of the tag (reads its HEAD; development)
// Hazard3 is Copyright Luke Wren and licensed under the Apache License, Version 2.0 (its LICENSE file, one of the pinned files).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PINS = join(HERE, 'pins.json');
const sha256 = (b) => createHash('sha256').update(b).digest('hex');

/** The files to pin in a checkout: hdl/hazard3.f's `file` lines, every header in hdl/, the licence. */
function filesOf(checkout) {
  const list = readFileSync(join(checkout, 'hdl', 'hazard3.f'), 'utf8').split(/\r?\n/).filter((l) => l.startsWith('file ')).map((l) => `hdl/${l.slice(5).trim()}`);
  const headers = readdirSync(join(checkout, 'hdl')).filter((n) => n.endsWith('.vh')).sort().map((n) => `hdl/${n}`);
  return ['LICENSE', 'hdl/hazard3.f', ...list, ...headers];
}

function check(dir, pins) {
  const bad = [];
  for (const f of pins.files) {
    const p = join(dir, f.path);
    if (!existsSync(p)) { bad.push(`${f.path}: missing`); continue; }
    const b = readFileSync(p);
    if (b.length !== f.bytes || sha256(b) !== f.sha256) bad.push(`${f.path}: ${b.length} bytes, ${sha256(b).slice(0, 12)}…, pinned ${f.bytes}, ${f.sha256.slice(0, 12)}…`);
  }
  return bad;
}

const args = process.argv.slice(2);
if (args[0] === '--pin') {
  const co = args[1];
  const commit = execFileSync('git', ['-C', co, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const tag = execFileSync('git', ['-C', co, 'describe', '--tags', '--exact-match'], { encoding: 'utf8' }).trim();
  // the committed bytes (git show), not the working tree's: a Windows checkout may have converted line endings (core.autocrlf)
  const files = filesOf(co).map((path) => { const b = execFileSync('git', ['-C', co, 'show', `${commit}:${path}`], { maxBuffer: 1 << 26 }); return { path, bytes: b.length, sha256: sha256(b) }; });
  const pins = {
    _comment: 'Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0. Rights class: code. Pinned Hazard3 sources (HDL Design Studio DS-7 step 0, roadmap section 9.9). The files are Hazard3\'s (Copyright Luke Wren, Apache-2.0); only their names and hashes are recorded here.',
    repository: 'https://github.com/Wren6991/Hazard3', tag, commit, licence: 'Apache-2.0',
    note: 'branch stable = tag v1.1.1 on 2026-11-26 (git ls-remote); the commit spike S4 used (roadmap section 4.1)',
    files,
  };
  writeFileSync(PINS, `${JSON.stringify(pins, null, 2)}\n`);
  console.log(`pins.json: ${tag} ${commit.slice(0, 7)}, ${files.length} files, ${files.reduce((s, f) => s + f.bytes, 0)} bytes`);
} else if (args[0] === '--check') {
  const bad = check(args[1], JSON.parse(readFileSync(PINS, 'utf8')));
  console.log(bad.length ? bad.join('\n') : 'all pinned files present and equal');
  process.exitCode = bad.length ? 1 : 0;
} else {
  const pins = JSON.parse(readFileSync(PINS, 'utf8'));
  const out = args[0] ?? join(tmpdir(), 'mavilera-hazard3', pins.tag);
  const raw = `https://raw.githubusercontent.com/Wren6991/Hazard3/${pins.commit}/`;
  for (const f of pins.files) {
    const p = join(out, f.path);
    if (existsSync(p) && sha256(readFileSync(p)) === f.sha256) continue;
    const r = await fetch(raw + f.path);
    if (!r.ok) throw new Error(`${f.path}: HTTP ${r.status}`);
    const b = Buffer.from(await r.arrayBuffer());
    if (sha256(b) !== f.sha256) throw new Error(`${f.path}: SHA-256 differs from pins.json (not written)`);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, b);
  }
  const bad = check(out, pins);
  if (bad.length) { console.error(bad.join('\n')); process.exitCode = 1; } else console.log(`${pins.files.length} files of Hazard3 ${pins.tag} in ${out}, all checked`);
}
