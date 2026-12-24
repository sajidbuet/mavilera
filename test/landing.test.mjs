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
import { LAB_GROUPS, labMenuCss, labMenuHtml, labMenuJs } from '../site/lab-menu/lab-menu.mjs';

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

// the lab's menu in the header (site/lab-menu/, approved by the author 2026-12-24), as tools/release.mjs fills it into each page
const LAB_PAGES = { 'index.html': 'page', 'docs.html': 'true', 'download.html': 'true' };
const withMenu = (f) => read(`site/${f}`).replace('{{LAB_MENU}}', () => labMenuHtml('mavilera', LAB_PAGES[f])).replace('{{LAB_MENU_CSS}}', labMenuCss).replace('{{LAB_MENU_JS}}', labMenuJs);

test('lab menu: once on each page, after the theme button; its three fields filled by the release build', () => {
  const release = read('tools/release.mjs');
  assert.ok(release.includes("LAB_MENU: labMenuHtml('mavilera', out.includes('/') ? 'true' : 'page')"));
  for (const s of ['LAB_MENU_CSS: labMenuCss()', 'LAB_MENU_JS: labMenuJs()']) assert.ok(release.includes(s), s);
  for (const f of Object.keys(LAB_PAGES)) {
    for (const s of ['{{LAB_MENU}}', '{{LAB_MENU_CSS}}', '{{LAB_MENU_JS}}']) assert.equal(read(`site/${f}`).split(s).length, 2, `${f}: ${s}`);
    const p = withMenu(f);
    assert.ok(!p.includes('LAB_MENU'), f);
    assert.equal(p.split('<details class="lm" id="lab-menu">').length, 2, f);
    assert.match(p, /id="theme"[^\n]*<\/button>\s*<details class="lm"[\s\S]*<\/details>\s*<\/div>\s*<\/header>/, f);
  }
});

test('lab menu: the five tools in order, the right links, one "You are here", nothing loaded from another site', () => {
  for (const [f, current] of Object.entries(LAB_PAGES)) {
    const m = /<details class="lm"[\s\S]*<\/details>/.exec(withMenu(f))[0];
    assert.deepEqual([...m.matchAll(/<b>([\w-]+)(?: <em>([^<]+)<\/em>)?<\/b>/g)].map((x) => [x[1], x[2] ?? '']),
      [['MAVILERA', 'You are here'], ['SIMILERA', ''], ['DE-FLA', ''], ['OMRFlow', ''], ['AbsenteeFlow', 'In development']], f);
    assert.deepEqual([...m.matchAll(/<a [^>]*href="([^"]+)"/g)].map((x) => x[1]), ['https://sajidlab.org/', 'https://sajidlab.org/similera/',
      'https://sajidlab.org/DE-FLA/', 'https://sajidlab.org/OMRFlow/', 'https://sajidlab.org/projects/'], f);
    assert.deepEqual([...m.matchAll(/aria-current="(\w+)"/g)].map((x) => x[1]), [current], f);
    assert.equal([...m.matchAll(/ src="data:image\/svg\+xml;base64,/g)].length, 5, f);
    assert.ok(!/ src="(?!data:)|<use href="(?!#)|<(?:link|script|iframe)\b/.test(m), f);
    const ids = [...m.matchAll(/ id="([^"]+)"/g)].map((x) => x[1]);
    assert.equal(new Set(ids).size, ids.length, f);
  }
  assert.ok(!/url\(|@import/.test(labMenuCss()));
  for (const s of labMenuCss().replace(/\/\*[\s\S]*?\*\//g, '').match(/\.[a-z][\w-]*/g)) assert.match(s, /^\.lm(?:-|$)/, `${s}: a class of another part of the page`);
});

test('lab menu: only the "You are here" item differs by site; the logos keep their rights notices', () => {
  const tools = LAB_GROUPS.flatMap((g) => g.tools);
  const rows = (id) => labMenuHtml(id).split('\n');
  const [a, b] = [rows('mavilera'), rows('similera')];
  assert.deepEqual(a.map((r, i) => (r === b[i] ? null : /lm-i lm-([\w-]+)/.exec(r)?.[1])).filter((x) => x !== null), ['mavilera', 'similera']);
  assert.ok(b.some((r) => r.includes('<a href="https://sajidlab.org/mavilera/">')));
  assert.throws(() => labMenuHtml('nothing'), /no tool/);
  assert.ok(labMenuHtml('de-fla').includes('<span class="lm-by">An Initiative of</span>') && !labMenuHtml('de-fla').includes('Developed by'));
  const logos = ['sajidlab', ...tools.map((t) => t.id)].map((id) => `${id}.svg`);
  assert.deepEqual(readdirSync(new URL('../site/lab-menu/logos/', import.meta.url)).sort(), logos.sort());
  for (const f of logos) {
    const s = read(`site/lab-menu/logos/${f}`);
    assert.ok(s.includes('Copyright (c) 2026 Sajid Muhaimin Choudhury.'), f);
    assert.match(s, f === 'mavilera.svg' ? /TRADEMARKS\.md/ : f === 'similera.svg' ? /all rights reserved, not under Apache-2\.0/ : /not covered by this repository's Apache License 2\.0/, f);
  }
  // MAVILERA's icon is the brand's (content/branding/mavilera/), drawing for drawing
  const paths = (p) => read(p).match(/ d="[^"]+"/g);
  assert.deepEqual(paths('site/lab-menu/logos/mavilera.svg'), paths('content/branding/mavilera/mavilera-icon.svg'));
});
