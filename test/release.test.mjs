// release.test.mjs -- the release tooling (spec §16, W-D19 to W-D21): the files a release
// publishes (no JALR answer, W-D20), the module rewriting of the single-file offline build
// (WS-N-002: every module's exports as Node.js reads them, no unsupported syntax), and the
// in-app help (W-D20). The release build itself is exercised by tools/browser-smoke.mjs.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { ROOT, shippedFiles, releaseFiles, registry, archFiles, archOverrides, archPage, SHARED, RELEASE_EXCLUDE } from '../tools/site-files.mjs';
import { collect, transform, buildOffline } from '../tools/offline.mjs';

test('W-D20: a release publishes the application without the JALR answer and without the site documentation', () => {
  const all = shippedFiles();
  const rel = releaseFiles();
  assert.ok(all.includes('content/data/ch07-jalr.json'));
  assert.ok(!rel.includes('content/data/ch07-jalr.json'));
  assert.ok(!rel.some((p) => p.startsWith('content/help/docs/')));
  assert.ok(!rel.some((p) => p.startsWith('content/pip/') || p.endsWith('.md')));
  for (const p of ['index.html', 'manifest.webmanifest', 'src/main.js', 'src/worker/run.js', 'content/help/help.json']) assert.ok(rel.includes(p), p);
});

const BOOK = process.env.MES_BOOK ?? join(ROOT, '..', 'book-MES');
const PYTHON = process.env.PYTHON ?? 'python';
test('W-D20: the multicycle files, the JALR file included, are what tools/export_ch07.py writes from the book', {
  skip: !existsSync(join(BOOK, 'code')) ? 'book repository not found beside this one'
    : !existsSync(join(ROOT, 'tools', 'export_ch07.py')) ? 'tools/export_ch07.py is not in the public repository' : false,
}, () => {
  const r = spawnSync(PYTHON, ['-I', join(ROOT, 'tools', 'export_ch07.py'), '--book', BOOK, '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('WS-N-002: every module of the offline build exports what Node.js reads from it', async () => {
  // four entries: the page, its Worker, (contract v10 capability audio, pico2 P1-M5) the AudioWorklet module and (DS-5 step 3) the
  // Yosys pack's Worker, which src/hdl/pack/yosys.js starts by address
  const ENTRIES = ['src/main.js', 'src/worker/run.js', 'src/worker/audio-processor.js', 'src/hdl/pack/yosys-worker.js'];
  const mods = new Map(ENTRIES.flatMap((e) => [...collect(ROOT, e)]));
  const js = shippedFiles().filter((p) => p.endsWith('.js'));
  // every module of the application is reached from the two entries; src/mem/ (the memory
  // hierarchy of M7) is not wired into the interface yet and is exempt, as is the viewer's model
  // (phase 5) until the viewer panel that uses it is wired into a view
  const pending = new Set(['src/ui/mem-viewmodel.js']);
  // src/arch/pico2/ is registered for the development page only (P1-M1) and left out of every release (tools/site-files.mjs
  // RELEASE_EXCLUDE) until it is released; exempt until then
  assert.deepEqual(js.filter((p) => !mods.has(p) && !p.startsWith('src/mem/') && !p.startsWith('src/arch/pico2/') && !pending.has(p)), []);
  for (const [p, m] of mods) {
    if (ENTRIES.includes(p)) continue; // entries: they run on import
    const real = Object.keys(await import(pathToFileURL(join(ROOT, p)))).sort();
    assert.deepEqual([...m.exports].sort(), real, p);
  }
});

test('W-D29 phase 6: each architecture builds from its own modules and content folders', () => {
  const all = releaseFiles();
  const own = { riscv: ['src/arch/riscv/', 'src/isa/', 'src/asm/', 'src/core/', 'src/uarch/', 'src/cc/'], 'sap-1': ['src/arch/sap-1/'], 'sap-2': ['src/arch/sap-2/'],
    armv7: ['src/arch/armv7/'], i8086: ['src/arch/i8086/'], pico2: ['src/arch/pico2/'], hazard3: ['src/arch/hazard3/'], gpu: ['src/arch/gpu/'] };
  // the declared sharing (G18, GPU-4, G30): tools/site-files.mjs SHARED
  const shared = SHARED;
  const GPU_IN_RISCV = SHARED.riscv;
  const built = registry().filter((a) => a.content);
  assert.deepEqual(built.map((a) => a.id), ['riscv', 'sap-1', 'sap-2', 'armv7', 'i8086', 'pico2', 'hazard3', 'gpu']); // pico2 from 1.5.0 (P1-M9, research D45); hazard3 from DS-7
  for (const a of built) {
    for (const c of a.content) assert.ok(existsSync(join(ROOT, c)), `${a.id}: ${c}`);
    const { files, overrides } = archFiles(a.id);
    const others = built.filter((b) => b !== a);
    // nothing of another architecture: neither its modules nor its content
    for (const b of others) {
      const theirs = [...own[b.id], ...b.content];
      assert.deepEqual(files.filter((p) => theirs.some((t) => p.startsWith(t)) && !(shared[a.id] ?? []).includes(p)), [], `${a.id} has ${b.id}'s files`);
    }
    for (const p of ['index.html', 'manifest.webmanifest', 'src/main.js', 'src/worker/run.js', 'src/ui/theme.css', 'content/branding/mavilera/mavilera-icon.svg']) assert.ok(files.includes(p), `${a.id}: ${p}`);
    // the overrides: one registry entry, importing what the development registry imports; the id fixed
    const reg = transform('src/arch/registry.js', overrides['src/arch/registry.js']);
    assert.deepEqual(reg.deps, [`src/arch/${a.id}/index.js`]);
    assert.deepEqual(reg.exports, ['ARCHITECTURES']);
    assert.match(overrides['src/shell/arch-id.js'], new RegExp(`^export const ARCH_ID = "${a.id}";$`, 'm'));
  }
  // the RISC-V build is the release files without SAP-1's, SAP-2's, ARMv7's, the 8086's and the GPU's (each built on its
  // own; the GPU available from 1.3.0, the 8086 a beta) and without the logo files no page, manifest or module
  // names (WS-N-004: the social preview and the print variants belong to the landing page and the repository)
  const rv = new Set(archFiles('riscv').files);
  const brand = 'content/branding/mavilera/';
  const unused = ['social-preview.png', 'mavilera-dark.svg', 'mavilera-light.svg', 'mavilera-mono.svg', 'mavilera-full.svg'];
  assert.deepEqual(all.filter((p) => !rv.has(p) && !p.startsWith(brand)),
    all.filter((p) => (/^(src\/arch|content)\/(sap-[12]|armv7|i8086|pico2|hazard3|gpu)\//.test(p) || p === 'src/worker/audio-processor.js') && !GPU_IN_RISCV.includes(p)));
  // (from 1.5.0 the Pico 2's files too, and the AudioWorklet that only its build loads: P1-M9, research D45)
  for (const f of unused) assert.ok(!rv.has(brand + f), f);
  for (const f of ['favicon.ico', 'mavilera-icon.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'mavilera-logo.svg', 'mavilera-lockup.svg']) assert.ok(rv.has(brand + f), f);
  assert.ok(archFiles('sap-1').files.includes(`${brand}mavilera-logo-sap-1.svg`), 'SAP-1: its header lockup');
  assert.ok(archFiles('sap-2').files.includes(`${brand}mavilera-logo-sap-2.svg`), 'SAP-2: its header lockup');
  // the GPU's core view draws from RISC-V's geometry file, shared by decision (SHARED): its build carries it
  assert.ok(archFiles('gpu').files.includes('content/geometry/ch11a-gpu.json'), 'GPU: the core view\'s geometry');
  // the Pico 2's AudioWorklet is loaded by address (Descriptor.audio.processor), not imported: its build carries it
  assert.ok(archFiles('pico2').files.includes('src/worker/audio-processor.js'), 'Pico 2: the AudioWorklet');
  assert.throws(() => archOverrides('mips'), /no architecture mips/);
});

test('W-D29 phase 6: each module\'s page and manifest carry its name; RISC-V\'s are the development page\'s', () => {
  const dev = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const devManifest = JSON.parse(readFileSync(join(ROOT, 'manifest.webmanifest'), 'utf8'));
  const [rv, sap] = ['riscv', 'sap-1'].map((id) => registry().find((a) => a.id === id));
  const r = archPage(rv, { appName: 'MAVILERA', appFull: 'RISC-V Laboratory' });
  assert.equal(r.page, dev);
  assert.deepEqual(r.manifest, devManifest);
  const s = archPage({ ...sap, description: 'Sixteen bytes & one bus.' }, { appName: 'MAVILERA', appFull: 'SAP-1 Laboratory' });
  assert.match(s.page, /<title>MAVILERA: SAP-1 Laboratory<\/title>/);
  assert.match(s.page, /<meta name="application-name" content="MAVILERA SAP-1 Laboratory">/);
  assert.match(s.page, /<meta name="description" content="MAVILERA SAP-1 Laboratory: Sixteen bytes &amp; one bus\.">/);
  assert.match(s.page, /application shell of MAVILERA SAP-1 Laboratory\./);
  assert.ok(!/RISC-V/.test(s.page), 'no RISC-V text in the SAP-1 page');
  assert.equal(s.manifest.name, 'MAVILERA: SAP-1 Laboratory');
  assert.equal(s.manifest.description, 'Sixteen bytes & one bus.');
  assert.throws(() => archPage({ ...sap, description: undefined }, { appName: 'MAVILERA', appFull: 'SAP-1 Laboratory' }), /no description/);
  // the offline file of SAP-1: its page, its content, none of RISC-V's modules or content
  const { files, overrides } = archFiles('sap-1');
  const { html, mainModules, workerModules } = buildOffline(ROOT, { files, version: '0.0.0-test', overrides, page: s.page });
  assert.match(html, /<meta name="application-name" content="MAVILERA SAP-1 Laboratory">/);
  assert.ok(html.includes('"content/sap-1/templates/index.json"') && !html.includes('"content/help/help.json"'));
  assert.deepEqual([...mainModules, ...workerModules].filter((p) => !files.includes(p)), []);
  assert.ok(html.includes('export const ARCH_ID') === false && html.includes('const ARCH_ID = "sap-1"'));
});

test('WS-N-002: the offline rewriting refuses what it does not understand', () => {
  assert.throws(() => transform('src/x.js', "import x from './y.js';\n"), /unsupported/);
  assert.throws(() => transform('src/x.js', "export default 1;\n"), /unsupported/);
  assert.throws(() => transform('src/x.js', "const m = import(name);\n"), /unsupported/);
  assert.throws(() => transform('src/x.js', "import { a } from 'pkg';\n"), /not relative/);
  const t = transform('src/a/x.js', "import { b as c } from '../y.js';\nexport const k = c;\nconst u = import.meta.url;\n");
  assert.deepEqual(t.deps, ['src/y.js']);
  assert.deepEqual(t.exports, ['k']);
  assert.match(t.code, /const \{ b: c \} = __req\("src\/y\.js"\);/);
  assert.match(t.code, /"https:\/\/risc-vista\.invalid\/src\/a\/x\.js"/);
});

test('WS-N-002: the offline rewriting reads `export { a, b as c };` (src/hdl/library.js) and refuses a re-export', () => {
  const t = transform('src/a/x.js', "const a = 1;\nfunction b() { return a; }\nexport const k = 2;\nexport { a, b as c };\n");
  assert.deepEqual([...t.exports].sort(), ['a', 'c', 'k']);
  assert.match(t.code, /c: \{ get: \(\) => b, enumerable: true \}/);
  assert.match(t.code, /a: \{ get: \(\) => a, enumerable: true \}/);
  assert.ok(!/^export/m.test(t.code));
  assert.throws(() => transform('src/a/x.js', "export { a } from './y.js';\n"), /unsupported/);
});

test('DS-1 step 4: the generated design is loaded on demand: nothing but the view\'s own lazy import reaches src/hdl/, and the RISC-V build (since DS-4 also the SAP-1 build) carries it', () => {
  const { files } = archFiles('riscv');
  const hdl = shippedFiles().filter((p) => p.startsWith('src/hdl/') && !RELEASE_EXCLUDE(p));
  assert.ok(hdl.length >= 7);
  for (const p of [...hdl, 'content/designs/riscv-single.json', 'src/arch/riscv/design-single.js', 'src/arch/riscv/design-source.js', 'src/arch/riscv/design-check.js', 'content/designs/exercises/index.json']) assert.ok(files.includes(p), p);
  // the only way in is a dynamic import (WS-N-011): no module loaded with the page imports src/hdl/ or design-single.js statically
  const staticImport = (re) => files.filter((p) => p.endsWith('.js') && !p.startsWith('src/hdl/') && re.test(readFileSync(join(ROOT, p), 'utf8')));
  // DS-4 step 5: SAP-1 runs a design too; its build carries src/hdl/ and its design, and only its own lazy imports reach them
  const sapFiles = archFiles('sap-1').files;
  for (const p of [...hdl.filter((x) => !['src/hdl/design-paths.js'].includes(x)), 'content/sap-1/designs/sap1.json', 'src/arch/sap-1/design-sap1.js', 'src/arch/sap-1/design-kit.js', 'src/arch/sap-1/design-check.js']) assert.ok(sapFiles.includes(p), `sap-1: ${p}`);
  const sapStatic = (re) => sapFiles.filter((p) => p.endsWith('.js') && !p.startsWith('src/hdl/') && re.test(readFileSync(join(ROOT, p), 'utf8')));
  assert.deepEqual(sapStatic(/^import\b[^;]*from\s*'[^']*\/hdl\//m), ['src/arch/sap-1/design-kit.js', 'src/arch/sap-1/design-sap1.js']);
  assert.deepEqual(sapStatic(/^import\b[^;]*from\s*'[^']*design-(?:kit|check|sap1)\.js'/m), ['src/arch/sap-1/design-check.js', 'src/arch/sap-1/design-kit.js']);
  for (const [mod, imp] of [['src/arch/sap-1/index.js', "import('./design-kit.js')"], ['src/arch/sap-1/index.js', "import('./design-check.js')"], ['src/arch/sap-1/ui/bus-view.js', "import('../design-sap1.js')"]]) assert.ok(readFileSync(join(ROOT, mod), 'utf8').includes(imp), `${mod}: ${imp}`);
  // DS-2 step 3: and the design kit (the design workspace's side of the module, loaded when the workspace is opened)
  // DS-3 step 3: and the adapters of the multicycle and pipelined designs (design-multi.js, design-pipe.js), which only the run source's dynamic import reaches
  // DS-3b step 5: and the RV32IM processor's runner (design-rv32im.js), which the design check reaches
  // DS-5 step 3: and the design check (loaded when Check design is pressed), which asks src/hdl/sources.js whether the RTL is compiled
  assert.deepEqual(staticImport(/^import\b[^;]*from\s*'[^']*\/hdl\//m), ['src/arch/riscv/design-check.js', 'src/arch/riscv/design-fields.js', 'src/arch/riscv/design-kit.js', 'src/arch/riscv/design-multi.js', 'src/arch/riscv/design-pipe.js', 'src/arch/riscv/design-rv32im.js', 'src/arch/riscv/design-single.js']);
  // DS-2 step 5: and the design check (the exercise's "Check design", loaded when it is pressed)
  assert.deepEqual(staticImport(/^import\b[^;]*from\s*'[^']*design-single\.js'/m), ['src/arch/riscv/design-check.js', 'src/arch/riscv/design-kit.js', 'src/arch/riscv/design-multi.js', 'src/arch/riscv/design-pipe.js', 'src/arch/riscv/design-rv32im.js']);
  // DS-3 step 4: the design check (itself reached only by a dynamic import) runs the multicycle and pipelined processors, so it imports the adapters
  assert.deepEqual(staticImport(/^import\b[^;]*from\s*'[^']*design-(?:multi|pipe)\.js'/m), ['src/arch/riscv/design-check.js']);
  assert.deepEqual(staticImport(/^import\b[^;]*from\s*'[^']*design-kit\.js'/m), []);
  assert.deepEqual(staticImport(/^import\b[^;]*from\s*'[^']*design-check\.js'/m), []);
  assert.deepEqual(staticImport(/^import\b[^;]*from\s*'[^']*(?:shell|ui)\/design-workspace\.js'/m), []);
  assert.ok(readFileSync(join(ROOT, 'src/arch/riscv/ui/single-view.js'), 'utf8').includes("import('../design-single.js')"));
  assert.ok(readFileSync(join(ROOT, 'src/arch/riscv/index.js'), 'utf8').includes("import('./design-kit.js')"));
  assert.ok(readFileSync(join(ROOT, 'src/arch/riscv/index.js'), 'utf8').includes("import('./design-check.js')"));
  const main = readFileSync(join(ROOT, 'src/main.js'), 'utf8');
  assert.ok(main.includes("import('./shell/design-workspace.js')") && main.includes("import('./ui/design-workspace.js')"));
  assert.ok(files.includes('src/shell/design-workspace.js') && files.includes('src/ui/design-workspace.js') && files.includes('src/arch/riscv/design-kit.js'));
  for (const id of ['sap-2', 'armv7', 'i8086', 'pico2', 'gpu']) assert.ok(!archFiles(id).files.some((p) => p.startsWith('src/hdl/') || p.startsWith('content/designs/') || p === 'src/arch/riscv/design-check.js'), `${id} has no design files`);
  assert.ok(!sapFiles.some((p) => p.startsWith('content/designs/') || p.startsWith('src/arch/riscv/')), 'sap-1 has no RISC-V design file');
  const { html } = buildOffline(ROOT, { files: releaseFiles(), version: '0.0.0-test' });
  assert.ok(html.includes('"content/designs/riscv-single.json"'), 'the offline page holds the design file');
  assert.ok(html.includes('__defs["src/hdl/evaluator.js"]'), 'and the modules');
  assert.ok(html.includes('__defs["src/arch/riscv/design-check.js"]') && html.includes('"content/designs/exercises/index.json"'), 'the offline page holds the design check and the design exercises');
});

test('DS-3 step 3: the multicycle and pipelined designs and their adapters are in the RISC-V build and loaded on demand only (the release ships the multicycle design with its JALR state, W-D43, and still not the JALR answer file)', () => {
  const { files } = archFiles('riscv');
  const rel = releaseFiles();
  // the designs with M ship as overlays of their base designs (DS-3b step 0), derived at load by src/hdl/design-overlay.js
  for (const p of ['content/designs/riscv-multi.json', 'content/designs/riscv-multi-m.overlay.json', 'content/designs/riscv-pipe.json', 'content/designs/riscv-pipe-m.overlay.json',
    'src/hdl/design-overlay.js', 'src/arch/riscv/design-multi.js', 'src/arch/riscv/design-pipe.js', 'src/arch/riscv/ui/run-source.js']) {
    assert.ok(files.includes(p), `${p} in the RISC-V build`);
    assert.ok(rel.includes(p), `${p} in the release`);
  }
  for (const p of ['content/designs/riscv-multi-m.json', 'content/designs/riscv-pipe-m.json']) assert.ok(!files.includes(p) && !rel.includes(p), `${p}, the full design with M, is not shipped`);
  assert.ok(!rel.includes('content/data/ch07-jalr.json'), 'the JALR answer file stays out of the release (W-D20)');
  const read = (p) => readFileSync(join(ROOT, p), 'utf8');
  // the only ways in are dynamic imports: the run source's (the views) and the design kit's (the design workspace)
  assert.ok(read('src/arch/riscv/ui/run-source.js').includes("import('../design-multi.js')") && read('src/arch/riscv/ui/run-source.js').includes("import('../design-pipe.js')"));
  assert.ok(read('src/arch/riscv/design-kit.js').includes("import('./design-multi.js')") && read('src/arch/riscv/design-kit.js').includes("import('./design-pipe.js')"));
  // the views take the run source (a module of the view, loaded with its tab), and nothing of src/hdl/ is imported by them
  for (const v of ['multi-view', 'pipe-view']) assert.ok(read(`src/arch/riscv/ui/${v}.js`).includes("from './run-source.js'") && !/\/hdl\//.test(read(`src/arch/riscv/ui/${v}.js`)), v);
  for (const id of ['sap-1', 'sap-2', 'armv7', 'i8086', 'pico2', 'gpu']) assert.ok(!archFiles(id).files.some((p) => /design-(multi|pipe)|run-source/.test(p)), `${id} has none of it`);
  const { html } = buildOffline(ROOT, { files: releaseFiles(), version: '0.0.0-test' });
  for (const p of ['content/designs/riscv-multi.json', 'content/designs/riscv-multi-m.overlay.json', 'content/designs/riscv-pipe.json', 'content/designs/riscv-pipe-m.overlay.json']) assert.ok(html.includes(`"${p}"`), `the offline page holds ${p}`);
  for (const p of ['content/designs/riscv-multi-m.json', 'content/designs/riscv-pipe-m.json']) assert.ok(!html.includes(`"${p}"`), `the offline page does not hold ${p}`);
  assert.ok(html.includes('__defs["src/arch/riscv/design-multi.js"]') && html.includes('__defs["src/arch/riscv/design-pipe.js"]') && html.includes('__defs["src/hdl/design-overlay.js"]'), 'and the adapters and the overlay applier');
});

test('DS-3b step 5b: the RV32IM view, its drawing and its design are in the RISC-V build and the release, loaded on demand only; no other module has them', () => {
  const { files } = archFiles('riscv');
  const rel = releaseFiles();
  for (const p of ['src/arch/riscv/ui/rv32im-view.js', 'src/arch/riscv/design-rv32im.js', 'content/designs/riscv-rv32im.json', 'content/geometry/rv32i.json']) {
    assert.ok(files.includes(p), `${p} in the RISC-V build`);
    assert.ok(rel.includes(p), `${p} in the release`);
  }
  const read = (p) => readFileSync(join(ROOT, p), 'utf8');
  // the view imports nothing of src/hdl/ nor the design's modules statically: its content loader and the run source import them when the tab opens
  const view = read('src/arch/riscv/ui/rv32im-view.js');
  assert.ok(!/^import\b[^;]*\/hdl\//m.test(view) && !/^import\b[^;]*design-(?:single|multi|pipe|rv32im)\.js/m.test(view));
  assert.ok(view.includes("import('../design-rv32im.js')"));
  assert.ok(read('src/arch/riscv/ui/run-source.js').includes("import('../design-rv32im.js')"));
  assert.ok(read('src/arch/riscv/design-kit.js').includes("import('./design-rv32im.js')"));
  // the descriptor loads the view with its own import, not at page load
  assert.ok(read('src/arch/riscv/index.js').includes("import('./ui/rv32im-view.js')"));
  assert.ok(!/^import\b[^;]*rv32im-view\.js/m.test(read('src/arch/riscv/index.js')) && !/^import\b[^;]*rv32im-view\.js/m.test(read('src/arch/riscv/views.js')));
  for (const id of ['sap-1', 'sap-2', 'armv7', 'i8086', 'pico2', 'gpu']) assert.ok(!archFiles(id).files.some((p) => /rv32im|geometry\/rv32i/.test(p)), `${id} has none of it`);
  const { html } = buildOffline(ROOT, { files: releaseFiles(), version: '0.0.0-test' });
  for (const p of ['content/designs/riscv-rv32im.json', 'content/geometry/rv32i.json']) assert.ok(html.includes(`"${p}"`), `the offline page holds ${p}`);
  assert.ok(html.includes('__defs["src/arch/riscv/ui/rv32im-view.js"]') && html.includes('__defs["src/arch/riscv/design-rv32im.js"]'), 'and the view and the runner');
});
test('WS-N-002: the offline page holds the release content, marked as the release edition', () => {
  const { html } = buildOffline(ROOT, { files: releaseFiles(), version: '0.0.0-test' });
  assert.match(html, /<meta name="risc-vista-edition" content="release">/);
  const files = html.match(/<script type="application\/json" id="rv-files">([^<]*)<\/script>/)[1];
  assert.ok(!/exr:mc-jalr|"id": ?"JALR"|PRB-0129/.test(JSON.stringify(JSON.parse(files))), 'no JALR answer in the content');
  assert.ok(html.includes('"content/help/help.json"'));
  assert.ok(!/<script[^>]+src=/.test(html) && !/<link[^>]+href="(?!data:)/.test(html), 'nothing loaded from elsewhere');
});

test('W-D20: the in-app help has sections of known block kinds, and the documentation no unfilled fields', () => {
  for (const dir of ['content/help', 'content/sap-1/help', 'content/sap-2/help', 'content/gpu/help']) {
    const help = JSON.parse(readFileSync(join(ROOT, dir, 'help.json'), 'utf8'));
    const ids = help.sections.map((s) => s.id);
    assert.equal(new Set(ids).size, ids.length, dir);
    for (const s of help.sections) {
      assert.ok(s.title && s.blocks.length, s.id);
      for (const b of s.blocks) assert.equal(Object.keys(b).filter((k) => ['p', 'ul', 'ol', 'dl', 'brand', 'refs', 'notice'].includes(k)).length, 1, s.id);
    }
    // the first page: the logo, the architecture's references (each linked over https, or a book without a page) and its notice
    const first = help.sections[0].blocks;
    assert.ok(first[0].brand && first.some((b) => b.refs) && first.some((b) => b.notice), `${dir}: first page`);
    for (const [t, url] of first.filter((b) => b.refs).flatMap((b) => b.refs)) assert.ok(t && (url === null || /^https:\/\//.test(url)), `${dir}: ${t}`);
    const docs = readFileSync(join(ROOT, dir, 'docs/index.html'), 'utf8');
    assert.ok(!/\{\{|<!--(ABOUT|RIGHTS)-->/.test(docs), `${dir}: no unfilled fields`);
  }
  const docs = readFileSync(join(ROOT, 'content/help/docs/index.html'), 'utf8');
  assert.ok(!/chapter|figure \d|PRB-\d|exercise \d/i.test(docs.replace(/<!--[\s\S]*?-->/g, '')), 'no book references (W-D16)');
});

test('P1-R4 (2026-11-25): Pico Full is a stable edition; pico2\'s MicroPython (language, view) stays on the development page and out of the release build', async () => {
  const { descriptor } = await import('../src/arch/pico2/index.js');
  const full = descriptor.editions.find((e) => e.id === 'full');
  assert.equal(full.development, undefined, 'Full is offered on release pages');
  assert.equal(full.compiler, 'sdk-c', 'its compiler is a download: the offline file leaves it out (main.js)');
  assert.equal(descriptor.language.extraLanguages.find((x) => x.id === 'micropython').development, true);
  assert.equal(descriptor.views.find((v) => v.id === 'mpy').development, true);
  const { DEVELOPMENT_MODULES } = await import('../tools/site-files.mjs');
  const { files, overrides } = archFiles('pico2');
  for (const p of DEVELOPMENT_MODULES.pico2) {
    assert.ok(existsSync(join(ROOT, p)), `${p} exists`);
    assert.equal(overrides[p], null, `${p}: left out of the pico2 build`);
    assert.ok(!files.includes(p), `${p}: not shipped`);
  }
  assert.ok(!files.some((p) => /pico2py/.test(p)), 'the Pico 2 Py tool\'s logos are not shipped');
  assert.ok(files.includes('src/arch/pico2/hw/reset.js'), 'P1-H2\'s restart (MicroPython by machine.bootloader()) is shipped');
  const main = readFileSync(join(ROOT, 'src/main.js'), 'utf8');
  assert.match(main, /OFFLINE_PAGE && e\.compiler/, 'the offline file leaves out an edition whose compiler is a download');
  assert.match(main, /filter\(\(v\) => !v\.development\)/, 'a release page leaves out development views');
});
