// pico2-mpy-smoke.mjs -- the shell's handling of a script language (contract v15 draft; pico2 MicroPython, P1-P1a phase 2) in a real
// browser, with navigator.serial replaced by the repository's mock (test/fixtures/mock-serial.mjs) and a SCRIPTED board that answers
// as MicroPython's documented raw REPL does. Checks: a .py file made in the explorer swaps Build, Run, the steps and Load for Run on
// board and Interrupt (and File gets Copy to board); a Run before any connection says why; after "Pico 2 USB" connects, Run on board
// shows the board's output in the console; Copy to board reports its bytes; Build and F5 of a script file never touch the
// simulator; going back to an assembly file restores the toolbar. This shows the shell's wiring only: nothing is run on a Pico 2.
//
//   node tools/pico2-mpy-smoke.mjs [--browser chrome|edge]
//
// Development only. Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { launch } from './browser.mjs';
import { startServer } from './serve.mjs';

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const BROWSER = opt('--browser') ?? 'chrome';
const J = JSON.stringify;
const strip = (p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8').replace(/^export /gm, '');
const MOCKS = `(() => {
const { MockSerial, MockSerialPort } = (() => {
${strip('../test/fixtures/mock-serial.mjs')}
return { MockSerial, MockSerialPort }; })();
const serial = new MockSerial();
window.__hw = { MockSerialPort, serial };
const def = (k, v) => { try { Object.defineProperty(Navigator.prototype, k, { configurable: true, get: () => v }); } catch {} try { Object.defineProperty(navigator, k, { configurable: true, value: v }); } catch {} };
def('serial', serial);
})();`;
// a Pico 2 that runs MicroPython, as the scripted board of the unit tests: Ctrl-A banner, Ctrl-D runs
const BOARD = `(() => {
const port = __hw.serial.add(new __hw.MockSerialPort(), { granted: false });
window.__port = port; window.__ran = [];
let code = [], raw = false;
const orig = port.written.push.bind(port.written);
port.written.push = (chunk) => {
  orig(chunk);
  for (const x of chunk) {
    if (x === 1) { raw = true; code = []; port.feed('raw REPL; CTRL-B to exit\\r\\n>'); }
    else if (x === 4 && raw) { const src = new TextDecoder().decode(Uint8Array.from(code)); code = []; __ran.push(src); port.feed('OK' + (src.includes('print') ? 'hi from the board\\r\\n' : '') + '\\x04\\x04>'); }
    else if (x > 4) code.push(x);
  }
  return port.written.length;
};
return true; })()`;

const ACTS = { 'New file': 'new' };
const act = (label) => `document.querySelector('.proj-acts [data-act="${ACTS[label]}"]').click()`;
const formSubmit = (value) => `(() => { const i = document.querySelector('.proj-form input'); i.value = ${J(value)}; document.querySelector('.proj-form button[type=submit]').click(); return true; })()`;
const activeTab = `document.querySelector('.ed-tabs [role=tab][aria-selected=true]')?.dataset.name`;
const activeArea = `document.querySelector('.ed-panel:not([hidden]) textarea.ed-input')`;
const setText = (text) => `(() => { const a = ${activeArea}; a.value = ${J(text)}; a.dispatchEvent(new Event('input')); return true; })()`;
const visible = (sel) => `(() => { const e = document.querySelector(${J(sel)}); return Boolean(e && e.getClientRects().length && !e.hidden); })()`;
const messages = `[...document.querySelectorAll('.messages li')].map((l) => l.textContent).join('\\n')`;
const fresh = `localStorage.clear(); new Promise((r) => { const d = indexedDB.deleteDatabase('mavilera-projects'); d.onsuccess = d.onerror = d.onblocked = () => r(true); })`;
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

const { server, url: origin } = await startServer({ port: 0 });
let failed = 0;
try {
  const b = await launch(BROWSER);
  if (!b) { console.log(`${BROWSER}: not installed, skipped`); process.exit(0); }
  console.log(`${BROWSER} (${b.version}), pico2 MicroPython shell wiring (mock serial, scripted board)`);
  const check = async (label, fn) => {
    try { const r = await fn(); console.log(`  ok   ${label}${r ? ` — ${r}` : ''}`); } catch (e) { failed++; console.log(`  FAIL ${label} — ${e.message}`); }
  };
  const must = (c, m) => { if (!c) throw new Error(m); };
  try {
    const p = await b.newPage({ width: 1366, height: 800, reducedMotion: 'reduce' });
    await p.preload(MOCKS);
    const page = `${origin}?arch=pico2&tool=py&edition=full`;
    await p.goto(page);
    await p.eval(fresh);
    await p.goto(page);
    await p.waitFor(`document.querySelector('.toolbar') && document.querySelector('.proj-file')`);
    await p.eval(BOARD);

    await check('the tool opens on a MicroPython file (the Hello sample): highlighted, with Run on board in the toolbar and no Build', async () => {
      await p.waitFor(`${activeTab} === 'hello.py'`, 8000);
      await p.waitFor(visible('.tool-script-run'), 8000);
      must(!(await p.eval(visible('.tool-build'))), 'Build shown');
      const spans = await p.eval(`document.querySelectorAll('.ed-panel:not([hidden]) .tok-mnemonic').length`);
      must(spans > 0, 'no highlighting');
      return `active hello.py, ${spans} keyword spans`;
    });

    await check('an assembly file made beside it: Build, Run and the steps are shown, Run on board is not', async () => {
      await p.eval(act('New file')); await p.eval(formSubmit('main.s'));
      await p.waitFor(`${activeTab} === 'main.s'`);
      await p.waitFor(visible('.tool-build'));
      must(await p.eval(visible('.tool-step')), 'Step hidden');
      must(!(await p.eval(visible('.tool-script-run'))), 'Run on board shown for assembly');
      return `active ${await p.eval(activeTab)}`;
    });
    await check('a .py file made in the explorer: Run on board and Interrupt replace Build, Run, the steps and Load; File has Copy to board', async () => {
      await p.eval(act('New file')); await p.eval(formSubmit('task.py'));
      await p.waitFor(`${activeTab} === 'task.py'`);
      await p.eval(setText("print('hi')\n"));
      await p.waitFor(visible('.tool-script-run'));
      must(!(await p.eval(visible('.tool-build'))), 'Build still shown');
      must(!(await p.eval(visible('.tool-step'))), 'Step still shown');
      must(!(await p.eval(`(() => { const e = document.querySelector('.tool-run:not(.tool-script-run)'); return Boolean(e && e.getClientRects().length); })()`)), 'Run still shown');
      const labels = await p.eval(`JSON.stringify([...document.querySelectorAll('.tool-script-run, .tool-script-stop')].map((x) => x.getAttribute('aria-label')))`);
      must(/Run on board/.test(labels) && /Interrupt/.test(labels), labels);
      const copy = await p.eval(`JSON.stringify([...document.querySelectorAll('.menu-list button')].filter((x) => x.textContent === 'Copy to board').map((x) => !x.hidden))`);
      must(copy === '[true]', `Copy to board: ${copy}`);
      return labels;
    });

    await check('Run on board before any connection says why, and nothing was sent', async () => {
      must(await p.eval(`document.querySelector('.tool-script-run').getAttribute('aria-disabled')`) === 'true', 'not marked unavailable');
      await p.eval(`document.querySelector('.tool-script-run').click()`);
      await p.waitFor(`/Connect a Pico 2/.test(${messages})`);
      must(await p.eval(`__port.written.length`) === 0, 'bytes were sent');
    });

    await check('Build and F5 on a script file never build or run the simulator', async () => {
      const before = await p.eval(messages);
      await p.eval(`document.querySelector('.tool-build').click()`); // hidden by CSS but clickable by script: the guard must hold
      await p.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F5', bubbles: true }))`);
      await sleep(300);
      // (`before`: the console's text before the clicks; set below)
      const m = (await p.eval(messages)).slice(before.length);
      must(!/Assembled|Halted|halted|error/i.test(m), m);
      return 'no simulator message';
    });

    await check('connect "Pico 2 USB" in the MicroPython view, then Run on board shows the board\'s output', async () => {
      const tabBefore = await p.eval(activeTab);
      await p.eval(`[...document.querySelectorAll('.mode-btn')].find((b) => b.textContent.trim() === 'MicroPython').click()`);
      await p.waitFor(`document.querySelector('.sp-connect-pico')`);
      must(tabBefore === 'task.py', `tab before the switch: ${tabBefore}`); // the editor must stay on the script file when the view changes
      await p.eval(`document.querySelector('.sp-connect-pico').click()`);
      await p.waitFor(`document.querySelector('.sp-state')?.textContent.startsWith('Connected')`, 8000).catch(() => {});
      await p.eval(`[...document.querySelectorAll('.mode-btn')][0].click()`); // back to the instruction view, the editor
      await p.waitFor(visible('.tool-script-run'), 5000).catch(async () => { throw new Error('toolbar: ' + await p.eval(`JSON.stringify({ cls: document.querySelector('.toolbar').className, tab: ${activeTab}, hidden: document.querySelector('.tool-script-run')?.hidden, modes: [...document.querySelectorAll('.mode-btn')].map((b) => b.textContent.trim() + ':' + b.getAttribute('aria-selected')) })`)); });
      await p.waitFor(`document.querySelector('.tool-script-run').getAttribute('aria-disabled') === 'false'`, 8000);
      await p.eval(`document.querySelector('.tool-script-run').click()`);
      await sleep(1200);
      const dbg = await p.eval(`JSON.stringify({ written: __port.written.length, ran: __ran, last: ${messages}.split('\\n').slice(-4) })`);
      await p.waitFor(`/hi from the board/.test(${messages}) && /task\\.py finished/.test(${messages})`, 8000).catch((e) => { throw new Error(e.message.slice(0, 40) + ' | ' + dbg); });
      const ran = await p.eval(`JSON.stringify(__ran)`);
      must(ran === J(["print('hi')\n"]), `board ran ${ran}`);
      return 'the console shows the output and "task.py finished."';
    });

    await check('the MicroPython tab has no editor, sample list or Run button of its own, and shows the toolbar run\'s output', async () => {
      await p.eval(`[...document.querySelectorAll('.mode-btn')].find((b) => b.textContent.trim() === 'MicroPython').click()`);
      await p.waitFor(`document.querySelector('.mpy-out')`, 8000);
      const own = await p.eval(`JSON.stringify({ editor: !!document.querySelector('.mpy-view textarea'), pick: !!document.querySelector('.mpy-view .mpy-samples'), run: !!document.querySelector('.mpy-view .mpy-run, .mpy-view .mpy-copy') })`);
      must(own === '{"editor":false,"pick":false,"run":false}', own);
      await p.waitFor(`/hi from the board/.test(document.querySelector('.mpy-out').textContent)`, 5000);
      const out = await p.eval(`document.querySelector('.mpy-out').textContent`);
      must(/Ran task\.py/.test(out), out);
      await p.eval(`[...document.querySelectorAll('.mode-btn')][0].click()`);
      await p.waitFor(visible('.tool-script-run'), 5000);
      return out.replace(/\s+/g, ' ');
    });

    await check('the simulator views show the notice for a .py file (Instructions, Board); the MicroPython tab does not', async () => {
      const note = `(() => { const e = document.querySelector('.script-note'); return Boolean(e && !e.hidden && e.getClientRects().length) ? e.textContent : ''; })()`;
      const modes = await p.eval(`JSON.stringify([...document.querySelectorAll('.mode-btn')].map((b) => b.textContent.trim()))`);
      const seen = {};
      for (const m of JSON.parse(modes)) {
        await p.eval(`[...document.querySelectorAll('.mode-btn')].find((b) => b.textContent.trim() === ${J(m)}).click()`);
        await sleep(300);
        seen[m] = await p.eval(note);
      }
      await p.eval(`[...document.querySelectorAll('.mode-btn')][0].click()`);
      await p.waitFor(visible('.tool-script-run'), 5000);
      must(/no simulated program/.test(seen[JSON.parse(modes)[0]]), J(seen));
      must(seen.MicroPython === '', J(seen));
      must(!(await p.eval(`(() => { const e = document.querySelector('.script-note'); return e.hidden ? 0 : 1; })()`)) === false, 'notice should show again in Instructions');
      return J(Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, v ? 'notice' : 'none'])));
    });
    await check('Copy to board reports the bytes, written to the fixed file name; Interrupt is off while nothing runs', async () => {
      await p.eval(`[...document.querySelectorAll('.menu-list button')].find((x) => x.textContent === 'Copy to board').click()`);
      await p.waitFor(`/Copied task\\.py to the board \\(12 bytes\\)/.test(${messages})`, 8000);
      const code = await p.eval(`__ran.at(-1)`);
      must(/open\("mavilera-program\.py",'wb'\)/.test(code), code);
      must(await p.eval(`document.querySelector('.tool-script-stop').disabled`) === true, 'Interrupt enabled while idle');
    });

    await check('back to the assembly file: the toolbar is restored', async () => {
      await p.eval(`document.querySelector('.proj-file .proj-file-name')`);
      await p.eval(`[...document.querySelectorAll('.proj-file')].find((x) => x.querySelector('.proj-file-name').textContent === 'main.s').click()`);
      await p.waitFor(`${activeTab} === 'main.s'`);
      await p.waitFor(visible('.tool-build'));
      must(!(await p.eval(visible('.tool-script-run'))), 'Run on board still shown');
    });
    await check('Sample projects has a MicroPython tab with the six samples; opening Hello gives a project with hello.py, highlighted, in the script toolbar', async () => {
      const open = `(() => { const m = [...document.querySelectorAll('details.menu')].find((d) => d.querySelector('summary .tool-label')?.textContent.trim() === 'Sample projects'); m.open = true; return true; })()`;
      await p.eval(open);
      await p.waitFor(`document.querySelector('.smp-tab')`, 8000);
      const tabs = await p.eval(`JSON.stringify([...document.querySelectorAll('.smp-tab')].map((t) => t.dataset.tab))`);
      must(/micropython/.test(tabs), `tabs ${tabs}`);
      await p.eval(`document.querySelector('.smp-tab[data-tab="micropython"]').click()`);
      const titles = await p.eval(`JSON.stringify([...document.querySelectorAll('.smp-panel:not([hidden]) button')].map((b) => b.textContent.trim()))`);
      must(JSON.parse(titles).length === 6 && /Hello, MicroPython/.test(titles), titles);
      await p.eval(`[...document.querySelectorAll('.smp-panel:not([hidden]) button')].find((b) => /Hello, MicroPython/.test(b.textContent)).click()`);
      await p.waitFor(`${activeTab} === 'hello.py'`, 8000);
      await p.waitFor(visible('.tool-script-run'));
      const spans = await p.eval(`JSON.stringify([...document.querySelectorAll('.ed-panel:not([hidden]) .tok-mnemonic, .ed-panel:not([hidden]) .tok-string')].map((s) => s.className + ':' + s.textContent).slice(0, 4))`);
      must(/tok-mnemonic:import/.test(spans) && /tok-string/.test(spans), `highlight ${spans}`);
      return `tabs ${tabs}; ${spans}`;
    });
    await p.close?.();
  } finally { await b.close(); }
} finally { server.close(); }
console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
process.exitCode = failed ? 1 : 0;
