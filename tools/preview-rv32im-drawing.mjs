// preview-rv32im-drawing.mjs -- screenshots of the RV32IM pipelined drawing (tools/preview-rv32im-drawing.html), light and dark, in a
// headless Chrome or Edge, for the author's review before the view is built (HDL Design Studio DS-3b step 4).
//   node tools/preview-rv32im-drawing.mjs <output directory> [--browser chrome|edge] [--light] [--width 2600]
// Development only.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { launch } from './browser.mjs';
import { startServer } from './serve.mjs';

const args = process.argv.slice(2);
const out = resolve(args[0] ?? '.');
const browser = args.includes('--browser') ? args[args.indexOf('--browser') + 1] : 'chrome';
const width = args.includes('--width') ? Number(args[args.indexOf('--width') + 1]) : 2600;
const schemes = args.includes('--light') ? ['light'] : ['light', 'dark'];
mkdirSync(out, { recursive: true });

const { server, url } = await startServer({ port: 0 });
const b = await launch(browser);
try {
  for (const colorScheme of schemes) {
    // the page is as tall as the drawing: measure it, then take the screenshot in a window of that height
    const probe = await b.newPage({ width, height: 800, colorScheme, reducedMotion: 'reduce' });
    await probe.goto(new URL('tools/preview-rv32im-drawing.html', url).href);
    await probe.waitFor(`document.body.dataset.ready === '1'`);
    const height = Math.ceil(await probe.eval('document.documentElement.scrollHeight')) + 8;
    await probe.close();
    const p = await b.newPage({ width, height, colorScheme, reducedMotion: 'reduce' });
    await p.goto(new URL('tools/preview-rv32im-drawing.html', url).href);
    await p.waitFor(`document.body.dataset.ready === '1'`);
    const errors = p.errors.filter((e) => !e.includes('favicon'));
    if (errors.length) throw new Error(errors.join('; '));
    const file = join(out, `rv32im-drawing-${colorScheme}.png`);
    writeFileSync(file, await p.screenshot('png'));
    console.log(file);
    await p.close();
  }
} finally {
  await b.close();
  server.close();
}
