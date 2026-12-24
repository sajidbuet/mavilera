// landing.test.mjs -- the landing page's own parts (site/landing/, the author's design of 2026-12-24): the headline, the five tabs of
// the hero's window and their pictures, the drawings of the laboratories and topics, the theme button.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { HERO_TEXT, brandSvg, heroHtml } from '../site/landing/hero.mjs';
import { ART, SPEC, TOPICS, artCss } from '../site/landing/lab-art.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const site = JSON.parse(read('site/architectures.json'));
const html = heroHtml({ logo: '<svg class="mvh"></svg>', expansion: 'X', nameLogo: (id) => `<svg data-id="${id}"></svg>`, pictures: 'hero/x/' });

test('hero: one headline, five tabs in order, each with its panel; the play button hidden until the script runs', () => {
  assert.equal((html.match(/<h1>/g) ?? []).length, 1);
  assert.ok(html.includes('<h1>Microprocessor Architecture and Embedded Systems laboratories in your browser</h1>'));
  assert.deepEqual([...html.matchAll(/id="t-(\w+)" aria-controls="p-(\w+)"/g)].map((m) => [m[1], m[2]]), ['welcome', 'armv7', 'riscv', 'design', 'pico2'].map((k) => [k, k]));
  for (const k of Object.keys(HERO_TEXT)) assert.ok(html.includes(`id="p-${k}" role="tabpanel" aria-labelledby="t-${k}"`), k);
  assert.match(html, /id="bw-play" hidden/);
});

test('hero: a picture for every state in both themes, with its copyright line, no script, no other site, within the size', () => {
  const want = Object.entries(HERO_TEXT).filter(([, t]) => t.states).flatMap(([k, t]) => ['light', 'dark'].flatMap((th) => t.states.map((_, i) => `${k}-${th}-${i}.svg`)));
  assert.deepEqual(readdirSync(new URL('../site/landing/pictures/', import.meta.url)).sort(), want.sort());
  for (const f of want) {
    const s = read(`site/landing/pictures/${f}`);
    assert.ok(s.includes('Copyright (c) 2026 Sajid Muhaimin Choudhury'), f);
    assert.ok(!/<script|<foreignObject|(?:href|src)="(?!#)|url\((?!#|"#|'#)/i.test(s), `${f}: a script or an outside reference`);
    assert.ok(gzipSync(s).length < 25 * 1024, `${f}: ${gzipSync(s).length} bytes gzip`);
  }
  const js = read('site/landing/landing.js'); // the tour's number of states per tab is the number of pictures
  for (const [k, t] of Object.entries(HERO_TEXT)) assert.match(js, new RegExp(`\\['${k}', \\d+, ${t.states?.length ?? 1}\\]`), k);
});

test('drawings: one per laboratory of the landing order and per topic, decorative, with their animation rules', () => {
  const planned = new Set(site.architectures.filter((a) => a.status !== 'available').map((a) => a.id));
  const labs = site.landing.filter((id) => !planned.has(id));
  assert.deepEqual(Object.keys(ART).sort(), [...labs].sort());
  assert.deepEqual(Object.keys(SPEC).sort(), [...labs].sort());
  assert.deepEqual(Object.keys(TOPICS), site.learn.map((p) => p.title));
  for (const s of [...Object.values(ART), ...Object.values(TOPICS)]) assert.match(s, /^<svg class="art" [^>]*aria-hidden="true"/);
  assert.match(artCss(), /@keyframes/);
});

test('theme: the button starts hidden on every page, its script and the early one are there; the logos are inline', () => {
  for (const f of ['index', 'docs', 'download']) {
    const p = read(`site/${f}.html`);
    assert.match(p, /<button type="button" class="theme" id="theme" hidden>/, f);
    for (const s of ['{{THEME_HEAD}}', '{{THEME_JS}}', '{{WORDMARK}}']) assert.ok(p.includes(s), `${f}: ${s}`);
  }
  const logo = brandSvg(read('content/branding/mavilera/mavilera-name-riscv.svg'), 'lab-logo', 'RISC-V Laboratory');
  assert.match(logo, /^<svg [^>]*class="lab-logo" role="img" aria-label="RISC-V Laboratory">/);
  assert.ok(!/<style|<title/.test(logo));
});