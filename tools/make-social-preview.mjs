// make-social-preview.mjs -- the sharing image of the landing page (og:image), content/branding/mavilera/social-preview.png, 1200 x 630:
// the wordmark, the headline and the address beside two of the hero's pictures (site/landing/pictures/). The light version approved by
// the author, 2026-12-24. Drawn by a locally installed Chrome (tools/browser.mjs). Development only.
//   node tools/make-social-preview.mjs [out.png]
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launch } from './browser.mjs';
import { brandSvg } from '../site/landing/hero.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const brand = (f, cls) => brandSvg(read(`content/branding/mavilera/${f}`), cls);
const picture = (f, box) => `data:image/svg+xml,${encodeURIComponent(read(`site/landing/pictures/${f}`).replace(/viewBox="[^"]+"/, (m) => (box ? `viewBox="${box}"` : m)))}`;
const page = `<!doctype html><meta charset="utf-8"><style>
* { box-sizing: border-box; margin: 0; }
body { width: 1200px; height: 630px; overflow: hidden; position: relative; background: #f3f6fb; color: #0b2a55; font-family: system-ui, "Segoe UI", sans-serif; }
.mv-n { fill: #0b2a55; } .mv-l { fill: #5b9bd5; } .mv-p { fill: #c8e1f4; }
.text { position: absolute; left: 60px; top: 58px; width: 520px; height: 514px; display: flex; flex-direction: column; }
.word { width: 500px; height: auto; display: block; }
h1 { font: 700 52px/1.1 "Bahnschrift", sans-serif; font-stretch: 82%; margin-top: 52px; }
p { font-size: 25px; line-height: 1.4; margin-top: 26px; color: #43536e; }
.url { margin-top: auto; align-self: flex-start; background: #f2a93b; font: 700 28px/1 "Bahnschrift", sans-serif; font-stretch: 90%; padding: 16px 24px 14px; border-radius: 5px; }
.win { position: absolute; background: #ffffff; border: 1px solid #c9d5e8; border-radius: 12px; overflow: hidden; box-shadow: 0 22px 50px rgb(0 0 0 / .25); }
.bar { height: 44px; background: #e7edf7; display: flex; align-items: center; padding: 0 18px; } .bar svg { height: 20px; width: auto; }
.win img { display: block; width: 100%; height: calc(100% - 44px); object-fit: contain; }
</style>
<div class="text">${brand('mavilera-wordmark.svg', 'word')}<h1>Microprocessor Architecture and Embedded Systems laboratories</h1><p>Free and open source, in your browser</p><div class="url">sajidlab.org/mavilera</div></div>
<div class="win" style="left:640px;top:42px;width:620px;height:352px"><div class="bar">${brand('mavilera-name-riscv.svg')}</div><img src="${picture('riscv-light-3.svg')}" style="padding:6px"></div>
<div class="win" style="left:750px;top:288px;width:400px;height:306px"><div class="bar">${brand('mavilera-name-pico2.svg')}</div><img src="${picture('pico2-light-1.svg', '-10 150 720 482')}" style="padding:0 6px 8px"></div>`;

const dir = mkdtempSync(join(tmpdir(), 'mavilera-social-'));
const b = await launch('chrome');
try {
  writeFileSync(join(dir, 'p.html'), page);
  const p = await b.newPage({ width: 1200, height: 630 });
  await p.goto(pathToFileURL(join(dir, 'p.html')).href);
  await p.eval('Promise.all([...document.images].map((i) => i.decode())).then(() => true)');
  const png = await p.screenshot();
  const out = process.argv[2] ?? join(ROOT, 'content/branding/mavilera/social-preview.png');
  writeFileSync(out, png);
  console.log(`${out}: ${Math.round(png.length / 1024)} kB`);
} finally { await b.close(); rmSync(dir, { recursive: true, force: true }); }