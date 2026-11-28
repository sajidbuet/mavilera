// hdl-ds5-smoke.mjs -- the RTL tab of the design workspace (HDL Design Studio DS-5 step 1; draft WS-F-159) in a headless Chrome or Edge:
//   - single-cycle, pipelined and SAP-1: the RTL tab lists the design's modules (the top last) and shows, for each, exactly the text that
//     emitSystemVerilog gives for the shipped design under Node (the text the views' export writes);
//   - the text is read-only (typing changes nothing; Tab moves the focus on) and follows the design: a multiplexer added in the datapath
//     editor without its connections makes the tab say why no RTL can be generated; Undo brings the modules back;
//   - Export module and Export all save the module's file and every file in one .sv file with its header;
//   - axe-core (WCAG 2.2 A and AA, the drawings left out) light and dark with the RTL tab open; no horizontal scroll at 1366 x 768 and 360 px.
//   node tools/hdl-ds5-smoke.mjs [--browser chrome|edge] [--only <text>]
// Exit status 1 if any check fails. Development only (axe-core is a development dependency). Not the verification record of spec section 15.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { launch } from './browser.mjs';
import { startServer } from './serve.mjs';
import { STRINGS } from '../src/ui/strings.js';
import { RISCV_STRINGS } from '../src/arch/riscv/strings.js';
import { createKit as riscvKit } from '../src/arch/riscv/design-kit.js';
import { createKit as sap1Kit } from '../src/arch/sap-1/design-kit.js';
import { emitSystemVerilog } from '../src/hdl/emit-sv.js';
import { systemVerilogFile } from '../src/arch/riscv/design-single.js';
import { LIBRARY } from '../src/hdl/library.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BASE = pathToFileURL(`${ROOT}${ROOT.endsWith('/') || ROOT.endsWith('\\') ? '' : '/'}`);
const require = createRequire(import.meta.url);
const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const BROWSER = opt('--browser') ?? 'chrome';
const ONLY = opt('--only');
const PROGRAM = readFileSync(join(ROOT, 'content/examples/ch06-full.s'), 'utf8');
const G = STRINGS.designWs.graph;
const R = STRINGS.designWs.rtl;

// the reference: the shipped designs emitted under Node (the kits read the application's files from the repository)
const nodeFetch = globalThis.fetch;
globalThis.fetch = async (u, ...rest) => {
  if (String(u).startsWith('file:')) { const text = readFileSync(fileURLToPath(u), 'utf8'); return { ok: true, status: 200, json: async () => JSON.parse(text) }; }
  return nodeFetch(u, ...rest);
};
const emitted = async (kit) => emitSystemVerilog(await kit.shipped(), LIBRARY);
const REF = {
  single: await emitted(await riscvKit(BASE, 'riscv-single')),
  pipe: await emitted(await riscvKit(BASE, 'riscv-pipe')),
  sap1: await emitted(await sap1Kit(BASE)),
};

const { server, url } = await startServer({ port: 0 });
const b = await launch(BROWSER);
if (!b) { console.log(`${BROWSER}: not installed`); process.exit(1); }
const results = [];
const check = async (name, f) => {
  if (ONLY && !name.includes(ONLY)) return;
  try { results.push({ name, ok: true, d: await f() }); } catch (e) { results.push({ name, ok: false, e: String(e.message ?? e) }); }
};
const must = (c, m) => { if (!c) throw new Error(m); };

const ws = `document.querySelector('.design-ws')`;
const dge = `document.querySelector('.design-ws section.dge')`;
const rtlTab = `document.querySelector('.design-ws .dws-tabs [data-tab="rtl"]')`;
const toggle = `document.querySelector('.p-datapath .dws-toggle input')`;

async function load(p, u, program = true) {
  await p.goto(u); await p.eval('localStorage.clear(); true'); await p.goto(u);
  await p.waitFor(`document.querySelector('.toolbar') && document.querySelector('table.listing tbody tr')`, 30000);
  if (program) {
    await p.eval(`(() => { const a = document.querySelector('.p-editor textarea'); a.value = ${JSON.stringify(PROGRAM)}; a.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await p.key('Enter', { keyCode: 13, modifiers: 2 });
  }
}
/** A page with the design workspace of a view open ('single': mode 1; 'pipe': mode 3; 'sap1': SAP-1's bus view). */
async function openWs(which, { scheme = 'light', width = 1366, height = 768 } = {}) {
  const p = await b.newPage({ width, height, colorScheme: scheme, reducedMotion: 'reduce' });
  await load(p, which === 'sap1' ? `${url}?arch=sap-1` : url, which !== 'sap1');
  await p.eval(`document.querySelectorAll('.mode-btn')[${which === 'pipe' ? 3 : 1}].click(); true`);
  await p.waitFor(toggle, 30000);
  await p.eval(`${toggle}.click(); true`);
  await p.waitFor(`${ws} && ${rtlTab} && !${rtlTab}.hidden`, 30000);
  return p;
}
async function openRtl(p) {
  await p.eval(`${rtlTab}.click(); true`);
  await p.waitFor(`${ws}.querySelector('.drtl-module[aria-current="true"]') || !${ws}.querySelector('.drtl-error').hidden`, 30000);
}
const listed = `[...${ws}.querySelectorAll('.drtl-module')].map((b) => [b.dataset.module, b.querySelector('.drtl-name').textContent, b.querySelector('.drtl-top') ? 'top' : b.querySelector('.drtl-users').textContent])`;
const shown = `document.querySelector('.design-ws .drtl .ed-input').value`;

/** The list equals the reference's modules, and every module's text equals the reference's file. */
async function compareAll(p, ref) {
  const list = await p.eval(listed);
  const want = ref.modules.map((m) => [m.name, m.file, m.top ? 'top' : m.components.join(', ')]);
  must(JSON.stringify(list) === JSON.stringify(want), `modules ${JSON.stringify(list)} against ${JSON.stringify(want)}`);
  must(await p.eval(`${ws}.querySelector('.drtl-module[aria-current="true"]').dataset.module`) === ref.top, 'the top module is not shown first');
  for (const m of ref.modules) {
    await p.eval(`${ws}.querySelector('.drtl-module[data-module="${m.name}"]').click(); true`);
    const text = await p.eval(shown);
    must(text === ref.files.find((f) => f.name === m.file).text, `${m.file}: the text differs from emitSystemVerilog's`);
    must(await p.eval(`document.querySelector('.design-ws .drtl .ed-input').getAttribute('aria-label')`) === R.editor(m.file), `${m.file}: the editor's name`);
  }
  return `${ref.modules.length} modules, ${ref.files.reduce((n, f) => n + f.text.length, 0)} characters equal`;
}

await check('single-cycle: the RTL tab lists the modules (the top last) and shows each one\'s text exactly as emitSystemVerilog gives it', async () => {
  const p = await openWs('single');
  const tabs = await p.eval(`[...${ws}.querySelectorAll('.dws-tabs [role="tab"]')].filter((t) => !t.hidden).map((t) => t.dataset.tab).join(' ')`);
  must(tabs === 'datapath tables rtl checks', `tabs: ${tabs}`);
  await openRtl(p);
  const r = await compareAll(p, REF.single);
  await p.close();
  return r;
});

await check('pipelined and SAP-1: the same, for their designs', async () => {
  const out = [];
  for (const which of ['pipe', 'sap1']) {
    const p = await openWs(which);
    await openRtl(p);
    out.push(`${which}: ${await compareAll(p, REF[which])}`);
    await p.close();
  }
  return out.join('; ');
});

await check('the text is read-only (typing and pasting change nothing; Tab moves the focus on); Ctrl+F finds in it', async () => {
  const p = await openWs('single');
  await openRtl(p);
  const before = await p.eval(shown);
  await p.eval(`document.querySelector('.design-ws .drtl .ed-input').focus(); true`);
  await p.eval(`document.execCommand('insertText', false, 'XYZ'); true`);
  await p.key('a', { keyCode: 65 });
  must(await p.eval(shown) === before, 'the text changed');
  must(await p.eval(`document.querySelector('.design-ws .drtl .ed-input').readOnly`), 'not read-only');
  await p.key('Tab', { keyCode: 9 });
  must(await p.eval(`!document.activeElement.classList.contains('ed-input')`), 'Tab stayed in the text');
  await p.eval(`document.querySelector('.design-ws .drtl .ed-input').focus(); true`);
  await p.key('f', { keyCode: 70, modifiers: 2 });
  must(await p.eval(`!document.querySelector('.design-ws .drtl .ed-find').hidden`), 'no find bar');
  await p.close();
});

await check('the tab follows the design: a multiplexer added without connections: no RTL, with the reason; Undo: the modules again', async () => {
  const p = await openWs('single');
  await p.eval(`document.querySelector('.design-ws .dws-tabs [data-tab="datapath"]').click(); true`);
  await p.waitFor(`${dge} && ${dge}.querySelector('svg.dge-dp')`, 30000);
  await p.eval(`document.querySelector('.dge-tabs [data-tab="add"]').click(); true`);
  const set = (key, value) => p.eval(`(() => { const i = document.querySelector('.design-ws [data-dge="${key}"]'); i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await set('add-type', 'mux');
  await set('add-id', 'mx');
  await p.eval(`document.querySelector('.design-ws [data-dge="add"]').click(); true`);
  await p.waitFor(`(document.querySelector('.design-ws section.dge .sr-only[aria-live]')?.textContent ?? '').includes(${JSON.stringify(G.added('mx'))})`, 20000);
  await openRtl(p);
  const err = await p.eval(`(() => { const e = ${ws}.querySelector('.drtl-error'); return e.hidden ? null : e.textContent; })()`);
  must(err && err.startsWith(R.error('').trim()) && /mx/.test(err), `no reason shown: ${err}`);
  must(await p.eval(`${ws}.querySelector('.drtl-body').hidden`), 'the modules are still shown');
  await p.eval(`${ws}.querySelector('[aria-label="${STRINGS.designWs.undo}"]').click(); true`);
  await p.waitFor(`${ws}.querySelector('.drtl-error').hidden && ${ws}.querySelector('.drtl-module[aria-current="true"]')`, 20000);
  must(await p.eval(shown) === REF.single.files.at(-1).text, 'after Undo the top module differs from the shipped design\'s');
  await p.close();
  return err.slice(0, 120);
});

await check('Export module and Export all: the module\'s file; every file in one .sv file after its header', async () => {
  const p = await openWs('single');
  await openRtl(p);
  await p.eval(`window.__saved = []; HTMLAnchorElement.prototype.click = function () { window.__saved.push(fetch(this.href).then((r) => r.text()).then((text) => ({ name: this.download, text }))); }; true`);
  const alu = REF.single.modules.find((m) => !m.top);
  await p.eval(`${ws}.querySelector('.drtl-module[data-module="${alu.name}"]').click(); true`);
  await p.eval(`[...${ws}.querySelectorAll('.drtl-bar button')].find((x) => x.textContent === ${JSON.stringify(R.exportOne)}).click(); true`);
  await p.eval(`[...${ws}.querySelectorAll('.drtl-bar button')].find((x) => x.textContent === ${JSON.stringify(R.exportAll)}).click(); true`);
  const saved = await p.eval(`Promise.all(window.__saved)`);
  must(saved.length === 2, `${saved.length} files saved`);
  must(saved[0].name === alu.file && saved[0].text === REF.single.files.find((f) => f.name === alu.file).text, `module: ${saved[0].name}`);
  const name = await p.eval(`document.querySelector('.design-ws .dws-line').textContent`);
  const want = systemVerilogFile(REF.single, R.header(REF.single.top, false));
  must(saved[1].name === `${REF.single.top}.sv`, `all: ${saved[1].name} (${name})`);
  must(saved[1].text === want, 'Export all differs from systemVerilogFile of the reference with the tab\'s header');
  await p.close();
  return `${saved[0].name}, ${saved[1].name} (${saved[1].text.length} characters)`;
});

for (const scheme of ['light', 'dark']) {
  await check(`${scheme}: axe-core (WCAG 2.2 A and AA) with the RTL tab open, the drawings left out`, async () => {
    const p = await openWs('single', { scheme });
    await openRtl(p);
    await p.eval(AXE);
    const v = await p.eval(`axe.run({ exclude: [['svg.dp'], ['svg.dge-dp']] }, { runOnly: { type: 'tag', values: ${JSON.stringify(AXE_TAGS)} }, resultTypes: ['violations'] })
      .then((r) => r.violations.map((x) => x.id + ' (' + x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ') + ')'))`);
    must(!v.length, v.join('; '));
    await p.close();
  });
}

for (const [w, h] of [[1366, 768], [360, 740]]) {
  await check(`${w} x ${h}: the RTL tab open causes no horizontal scroll of the page or of the workspace's boxes`, async () => {
    const p = await openWs('single', { width: w, height: h });
    // a narrow page shows one workspace at a time: the datapath workspace, which holds the design workspace
    if (await p.eval(`!!document.querySelector('.ws-mobile') && !!document.querySelector('[data-ws="datapath"]')`)) {
      await p.eval(`document.querySelector('[data-ws="datapath"]').click(); true`);
      await p.waitFor(`document.querySelector('.design-ws').getClientRects().length > 0`, 10000);
    }
    await openRtl(p);
    const over = await p.eval(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
    must(over <= 0, `${over} px of horizontal scroll`);
    const boxes = await p.eval(`(() => { const out = []; for (let e = document.querySelector('.design-ws .drtl-nav'); e && e !== document.body; e = e.parentElement) {
      const o = getComputedStyle(e).overflowX; if ((o === 'auto' || o === 'scroll') && e.scrollWidth > e.clientWidth + 1) out.push((e.className || e.tagName) + ': ' + (e.scrollWidth - e.clientWidth) + ' px'); }
      return out; })()`);
    must(!boxes.length, `horizontal scroll in ${boxes.join('; ')}`);
    const textH = await p.eval(`Math.round(document.querySelector('.design-ws .drtl .ed-body').getBoundingClientRect().height)`);
    must(textH >= 80, `the text is ${textH} px high`);
    await p.close();
    return `text ${textH} px high`;
  });
}

// --- step 3: source-authoritative modules, with the staged Yosys pack (YOSYS_WASM_SITE, tools/yosys-wasm/stage.mjs) ---------------------
const SITE = process.env.YOSYS_WASM_SITE;
const R3 = RISCV_STRINGS.designRun;
const runNote = `(document.querySelector('.sc-run-note .sc-run-text')?.textContent ?? '')`;
const area = `document.querySelector('.design-ws .drtl .ed-input')`;
const status = `(document.querySelector('.design-ws .drtl-status')?.textContent ?? '')`;
const barBtn = (text) => `[...document.querySelectorAll('.design-ws .drtl-bar button')].find((x) => x.textContent.trim() === ${JSON.stringify(text)})`;
const type = (p, text) => p.eval(`(() => { const a = ${area}; a.value = ${JSON.stringify(text)}; a.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const errorsShown = `[...document.querySelectorAll('.design-ws .dws-problems .dws-problem.dws-error')].map((x) => x.textContent)`;
/** The pipelined view with its workspace open and Run from on the generated design (the storage kept when `keep`). */
async function openPipe({ keep = false, scheme = 'light' } = {}) {
  const p = await b.newPage({ width: 1366, height: 900, colorScheme: scheme, reducedMotion: 'reduce' });
  if (keep) { await p.goto(url); await p.waitFor(`document.querySelector('.toolbar')`, 30000); } else await load(p, url, false);
  await p.eval(`document.querySelectorAll('.mode-btn')[3].click(); true`);
  await p.waitFor(`${toggle} && document.querySelector('select[aria-label="${R3.runFrom}"]')`, 30000);
  await p.eval(`(() => { const s = document.querySelector('select[aria-label="${R3.runFrom}"]'); s.value = 'design'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  if (!(await p.eval(`${toggle}.checked`))) await p.eval(`${toggle}.click(); true`);
  await p.waitFor(`${ws} && ${rtlTab} && !${rtlTab}.hidden`, 30000);
  return p;
}

if (!SITE) results.push({ name: 'step 3 (source-authoritative modules)', ok: true, d: 'skipped: YOSYS_WASM_SITE names no staged pack (tools/yosys-wasm/stage.mjs)' });
else {
  let original = null;
  await check('step 3: the hazard unit\'s RTL edited and compiled (download notice, progress); the view runs it under the RTL label; the hazard table is locked', async () => {
    const p = await openPipe();
    await openRtl(p);
    await p.eval(`${ws}.querySelector('.drtl-module[data-module="mavilera_table_decoder_hazard"]').click(); true`);
    await p.waitFor(`${barBtn(R.editOne('hu_hazard'))}`, 10000);
    await p.eval(`${barBtn(R.editOne('hu_hazard'))}.click(); true`);
    await p.waitFor(`${ws}.querySelector('.drtl-module[aria-current="true"]')?.dataset.module === 'hu_hazard_rtl' && !${area}.readOnly`, 10000);
    must(await p.eval(status) === R.state.notCompiled, `status: ${await p.eval(status)}`);
    must((await p.eval(errorsShown)).some((x) => x.includes('source-not-compiled')), 'Checks does not say the RTL is not compiled');
    original = await p.eval(`${area}.value`);
    must(await p.eval(`!!document.querySelector('.design-ws details[data-table="hazard"] .dte-locked')`), 'the hazard table is not locked');
    await p.eval(`${barBtn(R.compile)}.click(); true`);
    await p.waitFor(`!document.querySelector('.design-ws .drtl-confirm').hidden`, 10000);
    const notice = await p.eval(`document.querySelector('.design-ws .drtl-confirm span').textContent`);
    must(/Yosys/.test(notice) && /MB/.test(notice), `notice: ${notice}`);
    await p.eval(`[...document.querySelectorAll('.design-ws .drtl-confirm button')].find((x) => x.textContent === ${JSON.stringify(R.consentYes)}).click(); true`);
    await p.waitFor(`${status} === ${JSON.stringify(R.state.compiled)}`, 120000);
    await p.waitFor(`${runNote} === ${JSON.stringify(R3.noteRtl('riscv_pipe', ['hu_hazard']))}`, 30000);
    must(!(await p.eval(errorsShown)).length, `errors: ${await p.eval(errorsShown)}`);
    await p.close();
    return notice.slice(0, 80);
  });

  await check('step 3: a syntax error is listed and marked at its line; a port renamed is a conflict in Checks; the text restored compiles and runs again', async () => {
    const p = await openPipe({ keep: true });
    await openRtl(p);
    await p.eval(`${ws}.querySelector('.drtl-module[data-module="hu_hazard_rtl"]').click(); true`);
    await p.waitFor(`${status} === ${JSON.stringify(R.state.compiled)}`, 120000); // compiled on its own: Yosys is in the cache
    const lines = original.split('\n');
    const at = lines.findIndex((l) => l.includes('always_comb')) + 1;
    await type(p, [...lines.slice(0, at - 1), '  assign stall_if = ;', ...lines.slice(at - 1)].join('\n'));
    must(await p.eval(status) === R.state.changed, `status: ${await p.eval(status)}`);
    await p.eval(`${barBtn(R.compile)}.click(); true`);
    await p.waitFor(`${status}.includes(${JSON.stringify(R.failed.errors)})`, 60000);
    const diag = await p.eval(`[...document.querySelectorAll('.design-ws .drtl-diags li')].map((x) => x.textContent)`);
    must(diag.some((x) => x.includes(`line ${at}`)), `messages: ${diag}`);
    must(await p.eval(`[...document.querySelectorAll('.design-ws .drtl .ed-num-err')].some((x) => x.textContent.trim().endsWith(' ${at}'))`), 'the line is not marked in the editor');
    await type(p, original.replace(/\bstall_if\b/g, 'stall_iff'));
    await p.eval(`${barBtn(R.compile)}.click(); true`);
    await p.waitFor(`${status} === ${JSON.stringify(R.state.compiled)}`, 60000);
    await p.waitFor(`${errorsShown}.some((x) => x.includes('port-conflict') && x.includes('stall_iff'))`, 10000);
    await type(p, original);
    await p.eval(`${barBtn(R.compile)}.click(); true`);
    await p.waitFor(`${status} === ${JSON.stringify(R.state.compiled)} && ${errorsShown}.length === 0`, 60000);
    await p.waitFor(`${runNote} === ${JSON.stringify(R3.noteRtl('riscv_pipe', ['hu_hazard']))}`, 30000);
    await p.close();
    return `error at line ${at}; conflict on stall_iff`;
  });

  for (const scheme of ['light', 'dark']) {
    await check(`step 3, ${scheme}: axe-core with a component's RTL open and Yosys's messages listed`, async () => {
      const p = await openPipe({ keep: true, scheme });
      await openRtl(p);
      await p.eval(`${ws}.querySelector('.drtl-module[data-module="hu_hazard_rtl"]').click(); true`);
      await p.waitFor(`${status} === ${JSON.stringify(R.state.compiled)}`, 120000);
      await type(p, `${original}\nmodule x(input a); assign = a; endmodule\n`);
      await p.eval(`${barBtn(R.compile)}.click(); true`);
      await p.waitFor(`document.querySelectorAll('.design-ws .drtl-diags li').length > 0`, 60000);
      await p.eval(AXE);
      const v = await p.eval(`axe.run({ exclude: [['svg.dp'], ['svg.dge-dp']] }, { runOnly: { type: 'tag', values: ${JSON.stringify(AXE_TAGS)} }, resultTypes: ['violations'] })
        .then((r) => r.violations.map((x) => x.id + ' (' + x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ') + ')'))`);
      await type(p, original);
      await p.eval(`${barBtn(R.compile)}.click(); true`);
      await p.waitFor(`${status} === ${JSON.stringify(R.state.compiled)}`, 60000);
      must(!v.length, v.join('; '));
      await p.close();
    });
  }

  // --- step 4: imported RTL (the single-cycle design's own emitted files, imported back) -------------------------------------------------
  const I = R.imp;
  const PROG = ['00108093', '00108093', '00108093', '00108093', '00108093', '0000006f']; // addi x1, x1, 1 five times, then jal x0, 0
  const impFiles = [...REF.single.files.map((f) => [f.name, f.text]), ['program.hex', `${PROG.join('\n')}\n`]];
  const imp = `document.querySelector('.design-ws .dimp')`;
  const impMsg = `(${imp}.querySelector('.drtl-status')?.textContent ?? '')`;
  const putFiles = (p, input, files) => p.eval(`(() => { const dt = new DataTransfer(); for (const [n, t] of ${JSON.stringify(files)}) dt.items.add(new File([t], n));
    const i = ${input}; i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  const impBtn = (text) => `[...${imp}.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(text)})`;
  async function openImported(p) {
    await openRtl(p);
    await p.eval(`document.querySelector('.design-ws .drtl-parts [data-tab="imported"]').click(); true`);
    await p.waitFor(`${imp} && ${imp}.getClientRects().length > 0`, 10000);
    await putFiles(p, `${imp}.querySelector('input[type=file][multiple]')`, impFiles);
    await p.waitFor(`${imp}.querySelectorAll('.dimp-files li').length === ${impFiles.length}`, 10000);
    await p.eval(`(() => { const s = ${imp}.querySelector('.dimp-top'); s.value = ${JSON.stringify(REF.single.top)}; s.dispatchEvent(new Event('change')); return true; })()`);
    await p.eval(`${impBtn(I.compile)}.click(); true`);
    const done = `${impMsg}.startsWith(${JSON.stringify(I.compiled(REF.single.top, 0).split(':')[0])})`;
    await p.waitFor(`${done} || !document.querySelector('.design-ws .drtl-confirm').hidden`, 120000);
    if (!(await p.eval(done))) { // a fresh profile: the download notice first
      await p.eval(`[...document.querySelectorAll('.design-ws .drtl-confirm button')].find((x) => x.textContent === ${JSON.stringify(R.consentYes)}).click(); true`);
      await p.waitFor(done, 120000);
    }
  }
  const bindNet = async (p, path) => {
    await p.eval(`(() => { const s = ${imp}.querySelector('.dimp-net'); s.value = ${JSON.stringify(path)}; return s.value === ${JSON.stringify(path)}; })()`);
    await p.eval(`${impBtn(I.bind)}.click(); true`);
  };

  await check('step 4: imported RTL: the single-cycle design\'s emitted files and a program opened, compiled; hierarchy, bindings; a run gives the PC of the program; VCD', async () => {
    const p = await openWs('single');
    await openImported(p);
    const hier = await p.eval(`[...${imp}.querySelectorAll('.dimp-hier li')].map((x) => x.textContent)`);
    must(hier[0].startsWith(REF.single.top) && hier.some((x) => x.startsWith('u_alu')), `hierarchy: ${hier.slice(0, 5)}`);
    must(await p.eval(`${imp}.querySelector('select[aria-label="${I.clock}"]').value`) === 'clk', 'clock not found');
    must(await p.eval(`${imp}.querySelector('select[aria-label="${I.reset}"]').value`) === 'reset', 'reset not found');
    await bindNet(p, 'pc');
    await bindNet(p, 'instr');
    must(await p.eval(`${imp}.querySelector('.dimp-problems').hidden`), 'problems with the bindings');
    await p.eval(`(() => { const i = ${imp}.querySelector('.dimp-cycles'); i.value = '10'; return true; })()`);
    await p.eval(`${impBtn(I.run)}.click(); true`);
    await p.waitFor(`${impMsg} === ${JSON.stringify(I.ran(10))}`, 30000);
    const row = await p.eval(`[...${imp}.querySelectorAll('.dimp-wave table tbody tr')].find((r) => r.querySelector('th').textContent === 'pc')?.textContent ?? ''`);
    const want = `pc${[0, 4, 8, 12, 16, 20, 20].map((x) => x.toString(16).padStart(8, '0')).join('')}`;
    must(row.startsWith(want), `pc row: ${row.slice(0, 80)}`);
    await p.eval(`window.__saved = []; HTMLAnchorElement.prototype.click = function () { window.__saved.push(fetch(this.href).then((r) => r.text()).then((text) => ({ name: this.download, text }))); }; true`);
    await p.eval(`${impBtn(I.vcd)}.click(); true`);
    const [v] = await p.eval('Promise.all(window.__saved)');
    must(v.name === `${REF.single.top}.vcd` && /\$var wire 32 \S+ pc \[31:0\] \$end/.test(v.text) && /\$enddefinitions/.test(v.text), `VCD: ${v.name} ${v.text.slice(0, 200)}`);
    await p.close();
    return `${hier.length} instances; pc 0, 4, 8, 12, 16, 20 …; ${v.name}`;
  });

  await check('step 4: a bindings file with a signal the compiled design does not have: the problem is listed and Run is disabled; axe-core light and dark', async () => {
    const out = [];
    for (const scheme of ['light', 'dark']) {
      const p = await openWs('single', { scheme });
      await openImported(p);
      const stale = { format: 'mavilera-rtl-bindings/1', top: REF.single.top, clock: 'clk', reset: { name: 'reset', active: 1 }, resetCycles: 2, inputs: {},
        signals: [{ path: 'u_gone.x', width: 1, name: 'gone', format: 'hex' }] };
      await putFiles(p, `${imp}.querySelector('input[accept^=".json"]')`, [['stale.bindings.json', JSON.stringify(stale)]]);
      await p.waitFor(`!${imp}.querySelector('.dimp-problems').hidden`, 10000);
      must(await p.eval(`${imp}.querySelector('.dimp-problems').textContent.includes('unknown-path')`), 'no unknown-path problem');
      must(await p.eval(`${impBtn(I.run)}.disabled`), 'Run is enabled');
      await p.eval(AXE);
      const v = await p.eval(`axe.run({ exclude: [['svg.dp'], ['svg.dge-dp']] }, { runOnly: { type: 'tag', values: ${JSON.stringify(AXE_TAGS)} }, resultTypes: ['violations'] })
        .then((r) => r.violations.map((x) => x.id + ' (' + x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ') + ')'))`);
      must(!v.length, `${scheme}: ${v.join('; ')}`);
      out.push(scheme);
      await p.close();
    }
    return out.join(', ');
  });

  // --- step 5: the exit exercise as ten steps (roadmap 9.7): pipelined view, the program, Check design fails, the RTL tab, the module, the
  // fault, the edit, a compile with a typo first, the run, Check design passes ---------------------------------------------------------
  await check('step 5: the exit exercise in ten steps: the RTL compiled, Check design fails, the fault read and mended (a typo first), the run labelled RTL, Check design passes', async () => {
    const EXS = STRINGS.exercise;
    const XD = STRINGS.designWs.exercise;
    const raw = JSON.parse(readFileSync(join(ROOT, 'content/designs/exercises/rtl-load-use.json'), 'utf8'));
    const p = await b.newPage({ width: 1366, height: 900, reducedMotion: 'reduce' });
    await load(p, url, false);
    // (1) the pipelined view; (2) the program of the exercise's first check in the editor
    await p.eval(`(() => { const a = document.querySelector('.p-editor textarea'); a.value = ${JSON.stringify(raw.checks[0].source)}; a.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await p.eval(`[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(EXS.menu)}).click(); true`);
    await p.waitFor(`document.querySelector('.exercise-dialog')?.open && [...document.querySelectorAll('.exd-list .ex-title')].some((x) => x.textContent === ${JSON.stringify(raw.title)})`, 20000);
    await p.eval(`[...document.querySelectorAll('.exd-list .ex-item')].find((x) => x.querySelector('.ex-title').textContent === ${JSON.stringify(raw.title)}).click(); true`);
    await p.waitFor(`document.querySelector('.dws-exercise h3')?.textContent === ${JSON.stringify(XD.heading(raw.title))} && document.querySelectorAll('.mode-btn')[3].getAttribute('aria-selected') === 'true'`, 40000);
    await p.key('Escape', { code: 'Escape', keyCode: 27 });
    // (4) the RTL tab and (5) the module of g_lu_any, which is the component's own RTL
    await openRtl(p);
    await p.eval(`${ws}.querySelector('.drtl-module[data-module="g_lu_any_rtl"]').click(); true`);
    await p.waitFor(`!${area}.readOnly`, 10000);
    if (await p.eval(`${status} !== ${JSON.stringify(R.state.compiled)}`)) {
      await p.eval(`${barBtn(R.compile)}.click(); true`);
      await p.waitFor(`${status} === ${JSON.stringify(R.state.compiled)} || !document.querySelector('.design-ws .drtl-confirm').hidden`, 120000);
      if (await p.eval(`!document.querySelector('.design-ws .drtl-confirm').hidden`)) {
        await p.eval(`[...document.querySelectorAll('.design-ws .drtl-confirm button')].find((x) => x.textContent === ${JSON.stringify(R.consentYes)}).click(); true`);
      }
      await p.waitFor(`${status} === ${JSON.stringify(R.state.compiled)}`, 120000);
    }
    // (3) Check design fails
    const checkBtn = `[...document.querySelectorAll('.design-ws .dws-check button')].find((x) => x.textContent === ${JSON.stringify(XD.check)})`;
    const summary = `document.querySelector('.dws-check-result .exd-summary')`;
    await p.eval(`${checkBtn}.click(); true`);
    await p.waitFor(`${summary}?.classList.contains('bad')`, 60000);
    const failing = await p.eval(`${summary}.textContent`);
    await openRtl(p);
    await p.eval(`${ws}.querySelector('.drtl-module[data-module="g_lu_any_rtl"]').click(); true`);
    // (6) the fault: the text compares one input only
    const text = await p.eval(`${area}.value`);
    must(text.includes('  assign y = in0;') && text.includes('// eq_lu_b'), 'the fault is not in the text');
    // (7) the edit, (8) a typo first: the message at its line; then the correct text compiled
    const typo = text.replace('  assign y = in0;', '  assign y = in0 | in1');
    await type(p, typo);
    await p.eval(`${barBtn(R.compile)}.click(); true`);
    await p.waitFor(`${status}.includes(${JSON.stringify(R.failed.errors)})`, 60000);
    const msg = await p.eval(`[...document.querySelectorAll('.design-ws .drtl-diags li')].map((x) => x.textContent).join(' | ')`);
    const line = typo.split('\n').findIndex((l) => l.startsWith('endmodule')) + 1;
    must(/g_lu_any_rtl\.sv, line \d+/.test(msg), `no located message: ${msg}`);
    await type(p, text.replace('  assign y = in0;', '  assign y = in0 | in1;'));
    await p.eval(`${barBtn(R.compile)}.click(); true`);
    await p.waitFor(`${status} === ${JSON.stringify(R.state.compiled)}`, 60000);
    // (9) the run: the view runs the design with the RTL of g_lu_any
    await p.waitFor(`${runNote} === ${JSON.stringify(R3.noteRtl('riscv_pipe', ['g_lu_any']))}`, 30000);
    // (10) Check design passes
    await p.eval(`${checkBtn}.click(); true`);
    await p.waitFor(`${summary}?.classList.contains('ok')`, 60000);
    const passing = await p.eval(`${summary}.textContent`);
    await p.close();
    return `before: ${failing}; typo: ${msg.slice(0, 90)} (endmodule at line ${line}); after: ${passing}`;
  });

  await check('step 3: Back to generated, after the confirmation: the module goes, the hazard table is editable again, the view runs the generated design', async () => {
    const p = await openPipe(); // its own state: the checks before it may have cleared the storage
    await openRtl(p);
    await p.eval(`${ws}.querySelector('.drtl-module[data-module="mavilera_table_decoder_hazard"]').click(); true`);
    await p.waitFor(`${barBtn(R.editOne('hu_hazard'))}`, 10000);
    await p.eval(`${barBtn(R.editOne('hu_hazard'))}.click(); true`);
    await p.waitFor(`${ws}.querySelector('.drtl-module[aria-current="true"]')?.dataset.module === 'hu_hazard_rtl'`, 10000);
    must(await p.eval(`!!document.querySelector('.design-ws details[data-table="hazard"] .dte-locked')`), 'the hazard table is not locked');
    await p.eval(`${barBtn(R.back)}.click(); true`);
    await p.waitFor(`!document.querySelector('.design-ws .drtl-confirm').hidden`, 10000);
    must(await p.eval(`document.activeElement.textContent === ${JSON.stringify(R.confirmNo)}`), 'focus is not on the safe choice');
    await p.eval(`[...document.querySelectorAll('.design-ws .drtl-confirm button')].find((x) => x.textContent === ${JSON.stringify(R.confirmYes)}).click(); true`);
    await p.waitFor(`!${ws}.querySelector('.drtl-module[data-module="hu_hazard_rtl"]')`, 10000);
    must(await p.eval(`!document.querySelector('.design-ws details[data-table="hazard"] .dte-locked')`), 'the hazard table is still locked');
    await p.waitFor(`!${runNote}.includes('RTL')`, 30000);
    await p.close();
  });
}

await b.close();
server.close();
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name}${r.ok ? (r.d ? ` — ${r.d}` : '') : `: ${r.e}`}`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
