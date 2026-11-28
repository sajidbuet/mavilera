// boot-progress.test.mjs -- the loading screen's download progress (2026-11-23): the files a build's page loads before it is
// ready (tools/site-files.mjs bootFiles, whose published bytes tools/release.mjs writes as meta mavilera-boot-bytes), and the
// progress markup and script of index.html.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ROOT, staticImports, bootFiles, archOverrides } from '../tools/site-files.mjs';

const read = (p) => readFileSync(join(ROOT, p), 'utf8');

test('staticImports: import … from, bare import, export … from, multi-line; not import() or a package name', () => {
  const text = [
    "import { a } from './a.js';",
    "import {\n  b,\n  c,\n} from '../b.js';",
    "import './side.js';",
    "export { d } from './d.js';",
    "export * from \"./e.js\";",
    "const f = () => import('./lazy.js');",
    "import x from 'node:fs';",
    "// import { g } from './comment-in-line.js' is not at a line start",
  ].join('\n');
  assert.deepEqual(staticImports('src/ui/m.js', text).sort(), ['src/b.js', 'src/ui/a.js', 'src/ui/d.js', 'src/ui/e.js', 'src/ui/side.js'].sort());
});

for (const id of ['riscv', 'sap-1']) {
  test(`bootFiles(${id}): the style sheet, main.js and the architecture's module with their static imports; no module imported later`, () => {
    const overrides = archOverrides(id);
    const files = bootFiles(id, (p) => (Object.hasOwn(overrides, p) ? overrides[p] : read(p)));
    for (const p of ['src/ui/theme.css', 'src/main.js', `src/arch/${id}/index.js`]) assert.ok(files.includes(p), p);
    assert.ok(!files.some((p) => p.startsWith('src/hdl/')), 'src/hdl/ is imported on demand');
    assert.ok(!files.includes('src/ui/design-graph-editor.js'), 'the design workspace is imported on demand');
    assert.equal(new Set(files).size, files.length);
  });
}

test('index.html: the progress (hidden until bytes arrive, the bar named, the figures hidden from screen readers) and its script before the modules', () => {
  const html = read('index.html');
  assert.match(html, /<p class="boot-progress" hidden><progress class="boot-bar" aria-label="Downloaded"><\/progress><span class="boot-bytes" aria-hidden="true"><\/span><\/p>/);
  assert.match(html, /meta\[name="mavilera-boot-bytes"\]/);
  assert.ok(html.indexOf('boot-progress') < html.indexOf('<header'), 'inside the loading screen');
});
