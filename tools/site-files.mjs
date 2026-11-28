// site-files.mjs -- the files of the shipped application (spec §16) and of each architecture's build (W-D29),
// shared by the release script and the verification record (WS-V-040/041), and SHA-256 helpers.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collect } from './offline.mjs';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Every file below `dir`, as paths relative to `base` with forward slashes, sorted. */
export function listFiles(dir, base = ROOT) {
  const out = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === '__pycache__' || e.name === 'node_modules') continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(relative(base, p).split(sep).join('/'));
    }
  };
  walk(dir);
  return out.sort();
}

/** The application as published: index.html, the manifest, src/ and content/ without the
 *  reserved Pip folder, the logo's TeX master and the Markdown notes. */
export function shippedFiles(root = ROOT) {
  return ['index.html', 'manifest.webmanifest',
    ...listFiles(join(root, 'src'), root), ...listFiles(join(root, 'content'), root)]
    .filter((p) => !p.startsWith('content/pip/') && !p.startsWith('content/branding/source/') && !p.endsWith('.md'));
}

/** Shipped files that a release leaves out: the optional JALR state, which is the answer of an
 *  exercise (spec W-D20), and the site documentation, published beside the application. */
export const RELEASE_EXCLUDE = (p) => p === 'content/data/ch07-jalr.json' || /^content\/(?:[\w-]+\/)?help\/docs\//.test(p)
  // P1-R4 (the author, 2026-11-25): pico2's MicroPython is offered on the development page only (its language and view are
  // `development`, the Pico 2 Py tool a preview): a release leaves out the tool's logos, and its modules (DEVELOPMENT_MODULES)
  || /^content\/branding\/mavilera\/mavilera-(?:logo|name)-pico2py\.svg$/.test(p);

/** Modules an architecture's release build leaves out (null overrides) because only a `development` view or language of its
 *  descriptor imports them, dynamically (P1-R4: pico2's MicroPython until P1-P1 is done; main.js strips those on a release page). */
export const DEVELOPMENT_MODULES = Object.freeze({
  pico2: Object.freeze(['src/arch/pico2/hw/mpy-link.js', 'src/arch/pico2/hw/mpy-repl.js', 'src/arch/pico2/hw/mpy-session.js', 'src/arch/pico2/ui/mpy-view.js']),
});
// (src/hdl/pack/, the Yosys pack's loader, host and Worker, was left out until DS-5 step 3 reached it from the design kits)
// (the pico2 module and the AudioWorklet of capability audio were left out until pico2 was released in 1.5.0: P1-M9, research D45)

/**
 * Modules one architecture's build takes from another's folder, by decision (W-D29 allows no other sharing):
 * the GPU's RISC-V SIMT core reuses RISC-V's assembler and encoding tables (G18), its Models view the analytical panels
 * (GPU-4); the RISC-V module's CPU + GPU tool runs the GPU's core as a device and draws it with the GPU's core view
 * (G30, 2026-11-05). A content file listed here is published in that build too: the GPU's core view draws from
 * RISC-V's content/geometry/ch11a-gpu.json (GPU-3). test/release.test.mjs and tools/module-smoke.mjs read this list.
 */
export const SHARED = Object.freeze({
  gpu: Object.freeze(['src/asm/assembler.js', 'src/asm/disassembler.js', 'src/isa/encoding.js', 'src/core/profiles.js', 'src/core/analytic.js',
    'content/geometry/ch11a-gpu.json']),
  // the Pico 2 Laboratory compiles MAVILERA C with the app's C compiler and its pico2 target (P1-C2, research D18)
  pico2: Object.freeze(['src/cc/check.js', 'src/cc/codegen.js', 'src/cc/compiler.js', 'src/cc/lexer.js', 'src/cc/parser.js', 'src/cc/preprocess.js',
    'src/cc/runtime.js', 'src/cc/types.js', 'src/core/profiles.js', 'src/isa/encoding.js']),
  // the Hazard3 module (HDL Design Studio DS-7): the shared RV32IM assembler (decision F2) and the instruction-level simulator as its engine,
  // set up as its own system without changing it (decision G1, 2026-11-26)
  hazard3: Object.freeze(['src/asm/assembler.js', 'src/asm/disassembler.js', 'src/core/callstack.js', 'src/core/history.js', 'src/core/iss.js',
    'src/core/memory.js', 'src/core/priv.js', 'src/core/profiles.js', 'src/core/session.js', 'src/isa/encoding.js']),
  riscv: Object.freeze(['src/arch/gpu/rvsimt/core-model.js', 'src/arch/gpu/rvsimt/engine.js', 'src/arch/gpu/rvsimt/isa.js', 'src/arch/gpu/rvsimt/language.js',
    'src/arch/gpu/rvsimt/strings.js', 'src/arch/gpu/rvsimt/ui/core-view.js', 'src/arch/gpu/ui/mask-grid.js']),
});

/** Files of the development repository that are not published in the public repository (W-D25): the
 *  scripts that read the private book repository, the tests that need it or hold exercise solutions,
 *  the verification script and the publication scripts. The validation record lists them as one group. */
export const PRIVATE_ONLY = (p) => /^tools\/[\w.-]+\.py$/.test(p) || p === 'tools/gpu/model_batch.py' || /^tools\/(verify|export-public|make-brand-proposals)\.mjs$/.test(p)
  || p === 'tools/i8086/crosscheck.mjs' // runs z8086 outside the repository (8086-B8 review §3)
  || p.startsWith('tools/modest-laptop/') // builds a kit from the author's private research material (left out of 1.6.1 by hand)
  || p.startsWith('test/fixtures/exercise-solutions/') || /^test\/(rtl|rtl-multi|rtl-pipe|rtl-npu|conformance|priv-conformance|practice-exercises|sap[12]-exercises|armv7-exercises|gpu-exercises|i8086-exercises|pico2-exercises)\.test\.mjs$/.test(p);

/** The application files of a release. */
export const releaseFiles = (root = ROOT) => shippedFiles(root).filter((p) => !RELEASE_EXCLUDE(p));

/** The architecture registry of the landing page (site/architectures.json). */
export const registry = (root = ROOT) => JSON.parse(readFileSync(join(root, 'site/architectures.json'), 'utf8')).architectures;

/** The modules one architecture's build replaces (spec W-D29, phase 6), or leaves out (null: the design workspace's, for an
 *  architecture without `designs`): a registry of that architecture alone (its line
 *  of src/arch/registry.js) and the architecture id fixed, so that the page needs no `?arch=` and reaches no other
 *  architecture's modules. */
export function archOverrides(id, root = ROOT) {
  const key = /^[A-Za-z_$][\w$]*$/.test(id) ? id : `'${id}'`;
  const line = readFileSync(join(root, 'src/arch/registry.js'), 'utf8').split('\n').find((l) => l.trimStart().startsWith(`${key}: () => import(`));
  if (!line) throw new Error(`src/arch/registry.js: no architecture ${id}`);
  const head = (what) => `// ${what} -- written by tools/release.mjs for the ${id} build (spec W-D29, phase 6).\n`
    + '// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.\n// Rights class: code.\n\n';
  return {
    'src/arch/registry.js': `${head('registry.js')}export const ARCHITECTURES = Object.freeze({\n${line}\n});\n`,
    'src/shell/arch-id.js': `${head('arch-id.js')}export const ARCH_ID = ${JSON.stringify(id)};\n`,
    // the design workspace's modules (DS-2): only an architecture whose descriptor declares `designs` ships them (null: left out of
    // the build; main.js imports them dynamically, only where the descriptor has `designs`)
    ...(declaresDesigns(line, root) ? {} : Object.fromEntries(DESIGN_WORKSPACE_MODULES.map((p) => [p, null]))),
    ...Object.fromEntries((DEVELOPMENT_MODULES[id] ?? []).map((p) => [p, null])),
  };
}

/** The modules of the design workspace: its model, its panel and its table editor (contract v16 DRAFT, Descriptor.designs). */
export const DESIGN_WORKSPACE_MODULES = Object.freeze(['src/shell/design-workspace.js', 'src/ui/design-workspace.js', 'src/ui/design-table-editor.js', 'src/ui/design-fields.js', 'src/ui/design-graph-editor.js', 'src/ui/design-tabs.js', 'src/ui/design-rtl.js', 'src/ui/design-imported.js']);

/** Whether the architecture whose registry line is `line` declares `designs` in its descriptor (read from the module's text:
 *  the build is synchronous; test/design-table-editor.test.mjs checks it against the loaded descriptors). */
export function declaresDesigns(line, root = ROOT) {
  const m = /import\('\.\/([^']+)'\)/.exec(line);
  if (!m) throw new Error(`src/arch/registry.js: cannot read the module of ${line.trim()}`);
  // two spaces of indentation in the sources, one in the release copy (tools/minify.mjs keeps one space of an indented line;
  // only the descriptor of riscv and sap-1 has a `designs:` line at all)
  return /^ {1,2}designs: \{/m.test(readFileSync(join(root, 'src/arch', m[1]), 'utf8'));
}

/** The application files of one architecture (phase 6): the page, its manifest and style sheet, the modules reached
 *  from the page and the Worker with the architecture's overrides, the shared logo files and the content folders of
 *  its registry entry (`content`) and the content files it shares by decision (SHARED), without what a release leaves
 *  out. Returns the files and the overrides. */
export function archFiles(id, root = ROOT) {
  const entry = registry(root).find((a) => a.id === id);
  if (!entry?.content?.length) throw new Error(`site/architectures.json: ${id} names no content folders`);
  const overrides = archOverrides(id, root);
  const mods = new Set([...collect(root, 'src/main.js', overrides).keys(), ...collect(root, 'src/worker/run.js', overrides).keys()]);
  // scripts a module loads by address rather than by import: a Worker's new URL('./x.js', import.meta.url) and a descriptor's
  // AudioWorklet processor (relative to src/; pico2, contract v10 capability audio); their modules belong to the build too
  for (let grew = true; grew;) {
    grew = false;
    for (const p of [...mods]) {
      const src = readFileSync(join(root, p), 'utf8');
      const urls = [...src.matchAll(/new URL\('(\.{1,2}\/[\w./-]+\.js)', import\.meta\.url\)/g)].map((m) => posix.join(posix.dirname(p), m[1]))
        .concat([...src.matchAll(/\bprocessor: '([\w./-]+\.js)'/g)].map((m) => `src/${m[1]}`));
      for (const u of urls) if (!mods.has(u)) { for (const k of collect(root, u, overrides).keys()) mods.add(k); grew = true; }
    }
  }
  const page = new Set(['index.html', 'manifest.webmanifest', 'src/ui/theme.css']);
  // of the logo files, those the page, the manifest or a module names (icons, header lockup, about box; WS-N-004:
  // the others, the social preview and the variants for print, are the landing page's and the repository's)
  const named = new Set([...page, ...mods].flatMap((p) => readFileSync(join(root, p), 'utf8')
    .match(/\b(?:mavilera[\w-]*|icon-[\w-]+|apple-touch-icon|favicon)\.(?:svg|png|ico)\b/g) ?? []));
  const brand = (p) => p.startsWith('content/branding/mavilera/') && named.has(p.slice('content/branding/mavilera/'.length));
  const files = releaseFiles(root).filter((p) => page.has(p) || mods.has(p) || brand(p) || entry.content.some((c) => p.startsWith(c))
    || (p.startsWith('content/') && (SHARED[id] ?? []).includes(p)));
  const missing = [...mods].filter((p) => !files.includes(p));
  if (missing.length) throw new Error(`${id}: modules outside the release files: ${missing.join(', ')}`);
  return { files, overrides };
}

/** The modules a module imports statically (`import … from`, `import '…'`, `export … from`), resolved; not `import()`. */
export function staticImports(path, text) {
  const specs = [...text.matchAll(/^[ \t]*(?:import|export)\b[^;'"`]*?\bfrom\s*['"]([^'"]+)['"]/gm), ...text.matchAll(/^[ \t]*import\s*['"]([^'"]+)['"]/gm)].map((m) => m[1]);
  return specs.filter((s) => s.startsWith('.')).map((s) => posix.join(posix.dirname(path), s));
}

/**
 * The files the page of one architecture's build loads before it is ready (the loading screen's total, 2026-11-23): its style sheet,
 * the static import closure of src/main.js and of the architecture's own module (which main.js imports at start through the
 * registry). Modules imported later by `import()` (the design workspace, src/hdl/, …) and data fetched at start are not counted.
 * `read(path)` gives a module's text (the source or its override).
 */
export function bootFiles(id, read, root = ROOT) {
  const line = readFileSync(join(root, 'src/arch/registry.js'), 'utf8').split('\n').find((l) => l.trimStart().startsWith(`${/^\w+$/.test(id) ? id : `'${id}'`}: () => import(`));
  const m = line?.match(/import\('\.\/([\w./-]+\.js)'\)/);
  if (!m) throw new Error(`src/arch/registry.js: no architecture ${id}`);
  const out = new Set(['src/ui/theme.css']);
  const visit = (p) => {
    if (out.has(p)) return;
    const text = read(p);
    if (text === null) return; // a module this build leaves out
    out.add(p);
    staticImports(p, text).forEach(visit);
  };
  visit('src/main.js');
  visit(`src/arch/${m[1]}`);
  return [...out];
}

/** The page and manifest of one architecture's build: the development index.html and manifest named after the
 *  architecture (`appFull`, its strings); an architecture whose page this is not also takes the registry entry's
 *  description. Returns {page: text, manifest: object}. */
export function archPage(entry, { appName, appFull }, root = ROOT) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const dev = readFileSync(join(root, 'index.html'), 'utf8');
  const name = `${appName} ${appFull}`;
  const own = dev.includes(`<meta name="application-name" content="${esc(name)}">`);
  if (!own && !entry.description) throw new Error(`site/architectures.json: ${entry.id} has no description`);
  const set = (s, re, v) => { if (!re.test(s)) throw new Error(`index.html: unexpected shape (${re})`); return s.replace(re, `$1${esc(v)}$2`); };
  let page = set(dev, /(<title>)[^<]*(<\/title>)/, `${appName}: ${appFull}`);
  page = set(page, /(<meta name="application-name" content=")[^"]*(">)/, name);
  page = set(page, /(index\.html -- application shell of )[^\n]*?(\.\n)/, name);
  if (!own) page = set(page, /(<meta name="description" content=")[^"]*(">)/, `${name}: ${entry.description}`);
  const manifest = JSON.parse(readFileSync(join(root, 'manifest.webmanifest'), 'utf8'));
  manifest.name = `${appName}: ${appFull}`;
  if (!own) manifest.description = entry.description;
  return { page, manifest };
}

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/** {path: sha256} of `paths` under `base`. */
export function hashFiles(paths, base = ROOT) {
  return Object.fromEntries(paths.map((p) => [p, sha256(readFileSync(join(base, p)))]));
}

/** One hash over a {path: sha256} map (path and hash of each file, in path order). */
export function hashOfHashes(map) {
  return sha256(Object.keys(map).sort().map((p) => `${map[p]}  ${p}\n`).join(''));
}
