// release-check.mjs -- a component's RTL compiled in the built release (HDL Design Studio DS-5 step 6): the release's modules live under
// <app>/assets/<hash>/, the Yosys pack beside the page (<app>/yosys-wasm/, tools/release.mjs --yosys-wasm), so this checks that the kit, the
// Worker and the pack find each other there as they do on the development server. The pipelined view's hazard unit is made source-authoritative
// in a fresh browser profile and compiled after the download notice.
//   node tools/release.mjs --preview --yosys-wasm <staged folder>    then    node tools/yosys-wasm/release-check.mjs [--browser chrome|edge]
// Exit status 1 if it does not compile. Development only.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { launch } from '../browser.mjs';
import { startServer } from '../serve.mjs';
import { STRINGS } from '../../src/ui/strings.js';

const R = STRINGS.designWs.rtl;
const DIST = fileURLToPath(new URL('../../dist/', import.meta.url));
const argv = process.argv.slice(2);
const BROWSERS = argv.includes('--browser') ? [argv[argv.indexOf('--browser') + 1]] : ['chrome', 'edge'];
if (!existsSync(`${DIST}riscv/yosys-wasm/current.json`)) { console.log('dist/riscv/yosys-wasm/ missing: build with tools/release.mjs --yosys-wasm first'); process.exit(1); }

let failed = 0;
for (const name of BROWSERS) {
  const { server, url } = await startServer({ port: 0, root: DIST, yosysWasm: null });
  const b = await launch(name);
  if (!b) { console.log(`${name}: not installed, skipped`); server.close(); continue; }
  try {
    const p = await b.newPage({ width: 1366, height: 900 });
    const u = `${url}riscv/`;
    await p.goto(u); await p.eval('localStorage.clear(); true'); await p.goto(u);
    await p.waitFor(`document.querySelector('.toolbar') && document.querySelector('table.listing tbody tr')`, 30000);
    await p.eval(`document.querySelectorAll('.mode-btn')[3].click(); true`);
    const runFrom = `document.querySelector('select[aria-label="Run from"]')`;
    await p.waitFor(`document.querySelector('.p-datapath .dws-toggle input') && ${runFrom}`, 30000);
    await p.eval(`(() => { const s = ${runFrom}; s.value = 'design'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    await p.eval(`(() => { const t = document.querySelector('.p-datapath .dws-toggle input'); if (!t.checked) t.click(); return true; })()`);
    await p.waitFor(`document.querySelector('.design-ws .dws-tabs [data-tab="rtl"]')`, 30000);
    await p.eval(`document.querySelector('.design-ws .dws-tabs [data-tab="rtl"]').click(); true`);
    await p.waitFor(`document.querySelector('.drtl-module[data-module="mavilera_table_decoder_hazard"]')`, 30000);
    await p.eval(`document.querySelector('.drtl-module[data-module="mavilera_table_decoder_hazard"]').click(); true`);
    const btn = (t) => `[...document.querySelectorAll('.design-ws .drtl-bar button')].find((x) => x.textContent.trim() === ${JSON.stringify(t)})`;
    await p.waitFor(btn(R.editOne('hu_hazard')), 10000);
    await p.eval(`${btn(R.editOne('hu_hazard'))}.click(); true`);
    await p.waitFor(`document.querySelector('.drtl-module[aria-current="true"]')?.dataset.module === 'hu_hazard_rtl'`, 10000);
    await p.eval(`${btn(R.compile)}.click(); true`);
    const st = `(document.querySelector('.design-ws .drtl-status')?.textContent ?? '')`;
    await p.waitFor(`!document.querySelector('.design-ws .drtl-confirm').hidden || ${st}.includes('could not')`, 20000);
    if (await p.eval(`!document.querySelector('.design-ws .drtl-confirm').hidden`)) {
      await p.eval(`[...document.querySelectorAll('.design-ws .drtl-confirm button')].find((x) => x.textContent === ${JSON.stringify(R.consentYes)}).click(); true`);
      await p.waitFor(`${st} === ${JSON.stringify(R.state.compiled)} || ${st}.includes('failed') || ${st}.includes('could not')`, 120000);
    }
    const s = await p.eval(st);
    const ok = s === R.state.compiled;
    if (!ok) failed++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${b.version}: ${s}`);
  } finally {
    await b.close();
    server.close();
  }
}
process.exit(failed ? 1 : 0);
