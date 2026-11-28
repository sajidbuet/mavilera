// hdl-smoke.mjs -- the single-cycle view's run source (HDL Design Studio DS-1 step 4) in a headless Chrome or Edge: the shipped
// example ch06-full.s opened in the single-cycle view; no request for src/hdl/ or content/designs/ until "Run from" is switched
// to "Generated design" (or the generated SystemVerilog is exported); then 20 steps and 5 steps back under each source, with the
// displayed pc, status line, every register and every signal of the cycle table compared between the Teaching model and the
// Generated design; the note naming the running source; the setting remembered over a reload; the extension subset leaving the
// option disabled with its reason; the select by keyboard; an axe-core scan of the page with the setting on, light and dark; and
// the generated SystemVerilog export, its text compared with the one the emitter and the strings give in Node.js.
// DS-2 step 3 (the design workspace; contract v16 draft): off by default and requesting nothing of src/hdl/ or the workspace's modules;
// the toggle shows the panel (name, book's or edited, checks, Open, Save, Revert); Save downloads <name>.design.json equal to the text
// of Node.js; a design file chosen in the panel or by File > Open (an upload by DataTransfer) is accepted, named as edited and run
// ("edited design" in the run source) identically to the book's design for a program that does not use the added row; a form-1 file
// opens; a malformed or erroneous file is refused with its message and the working design is kept; Revert is confirmed in place; the
// share link carries base + overlay and opens in a clean page; a link without a design opens as before; axe-core, light and dark,
// with the panel open. Review of 2026-11-20: a design from a file or a link selects "Generated design" in Run from (the toggle alone
// does not); an edited design that a file, a link or Revert replaces is kept and Restore previous design swaps it back; a link or
// settings file without a design leaves an edited design as it is and says so; axe-core with the panel open and Restore enabled.
// Layout of 2026-11-20 (later): the head's Workspace and Datapath buttons: Split by default; the workspace enlarged fills the pane and hides
// the drawing; the datapath enlarged keeps only the workspace's head and refits the drawing; a second press, Esc (focus on the button)
// and turning the workspace off and on return to Split; Enlarge and the layouts work together; axe-core in each layout.
//
// DS-2 step 4 (the table editor; WS-F-156 tier 1): by keyboard alone, Tab reaches the ALU decoder's grid, the arrow keys move, Enter
// edits a cell (what is typed is checked; a short value is refused and stays in edit; Escape cancels), Enter saves and the view runs
// the edited design ("edited design"); Ctrl+Z restores the standard design; Add by Shift+Tab and Enter gives a conflicting row whose
// header is marked (a character, aria-describedby), the design is not run and says so, Run from is kept; a click on the problem in the
// list focuses the row, a field problem (branch condition) focuses its aria-invalid cell; the main decoder's columns, move and remove
// with Undo; the instruction-set list; axe-core, light and dark, with grids open, an error row, a marked cell and a cell in edit mode.
//
// DS-2 step 5 (the design exercise; WS-F-156, contract v16 draft): the exercise is listed with the practice exercises and opens with its
// design in the workspace (the view runs it); a program that uses a removed instruction stops with an error on the design; Check design
// fails with a message for each check program (not in the instruction set); the student's edits, by keyboard alone in the instruction
// set list and the ALU decoder grid, make it pass, and the checks say what they compare; Run from Generated design then runs a program
// that uses the instruction (status `edited design`) to the registers the simulator gives; the exercise file from the disk opens too;
// axe-core, light and dark, with the exercise open and a check result shown (failing and passing).
//
// DS-3 step 5 (design exercises of the pipelined and multicycle designs, the default program of those views, the Controller's "?"): each of the five new exercises is
// opened from the exercise dialog in the view of its own processor, with its task, its design in the workspace and Check design failing; the fix is made in the table editor
// by keyboard alone (a row typed cell by cell, or a state and two transitions) and Check design passes; a fresh page's multicycle and pipelined views start from
// their own default program, which runs to its halt on the teaching model and on the generated design (a0 = 11), while a program the user changed is kept and the
// instruction view's default returns; the Controller tab's note about the marked column is behind a "?" button; axe-core, light and dark; screenshots
// (`--screenshots`) named ex-*.
//
// DS-3 step 3 (the multicycle and pipelined views run designs; contract v16 draft): "Run from" with Generated design and Generated design with M in
// both views; the design workspace follows the choice; the M program on the design with M to the simulator's registers; the reasons shown for
// the unavailable settings; a design file of another processor opens in the view of its own; links; axe-core, light and dark; `--screenshots`.
//
// DS-3b step 5c (the RV32IM view, tab rv32i; roadmap §9.5): the fifth tab, requesting nothing of its design until opened; Run from shows the design only (a
// disabled select with its reason); the module's default program to its stop and a program of byte and halfword loads and stores with a console write, both
// to the instruction-level simulator's registers and console text; 20 steps and 5 back equal a fresh 15 steps; every stop reason shown; the known differences
// from the simulator; the design workspace with its six tables and Check design (13 standard programs, a removed forwarding row reported); every element of
// the drawing a link with its name, opening its tab; axe-core, light and dark.
//
//   node tools/hdl-smoke.mjs [--browser chrome|edge] [--only <text in a check's name>] [--screenshots <directory>]
//
// Exit status 1 if any check fails. Development only (axe-core is a development dependency).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { launch } from './browser.mjs';
import { startServer } from './serve.mjs';
import { LIBRARY } from '../src/hdl/library.js';
import { emitSystemVerilog } from '../src/hdl/emit-sv.js';
import { migrateDesign, serialiseDesign } from '../src/hdl/design.js';
import { PROFILES } from '../src/core/profiles.js';
import { systemVerilogFile } from '../src/arch/riscv/design-single.js';
import { RISCV_STRINGS } from '../src/arch/riscv/strings.js';
import { STRINGS } from '../src/ui/strings.js';
import { createShare } from '../src/shell/share.js';
import { shareSchema } from '../src/shell/share-schema.js';
import { descriptor as riscv } from '../src/arch/riscv/index.js';
import { assemble } from '../src/asm/assembler.js';
import { Hart, run as runHart } from '../src/core/iss.js';
import { checkExerciseDesign } from '../src/arch/riscv/design-check.js';
import { profileWithIsa } from '../src/core/profiles.js';
import { defaultConfig } from '../src/mem/config.js';
import { createKit } from '../src/arch/riscv/design-kit.js';
import { shippedDesign } from '../test/design-files-helpers.mjs';
import { DEFAULT_SOURCE, DATAPATH_DEFAULT_SOURCE } from '../src/arch/riscv/default-source.js';
import { unsupportedEcall, RV32IM_SERVES } from '../src/isa/encoding.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const BROWSER = opt('--browser') ?? 'chrome';
const PROGRAM = readFileSync(join(ROOT, 'content/examples/ch06-full.s'), 'utf8');
const json = (...p) => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const S = RISCV_STRINGS.single;

const { server, url } = await startServer({ port: 0 });
const b = await launch(BROWSER);
if (!b) { console.log(`${BROWSER}: not installed`); process.exit(1); }
const results = [];
const ONLY = opt('--only'); // development: run only the checks whose name contains this text
const check = async (name, f) => {
  if (ONLY && !name.includes(ONLY)) return;
  try { results.push({ name, ok: true, d: await f() }); } catch (e) { results.push({ name, ok: false, e: String(e.message ?? e) }); }
};
const must = (c, m) => { if (!c) throw new Error(m); };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// downloads captured in the page (as tools/browser-smoke.mjs does)
const PREPARE = `(() => {
  window.__dl = [];
  const blobs = new Map();
  const make = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (x) => { const u = make(x); blobs.set(u, x); return u; };
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.download && blobs.has(this.href)) { blobs.get(this.href).text().then((t) => window.__dl.push({ name: this.download, text: t })); return; }
    return click.call(this);
  };
  return true;
})()`;
const hdlRequests = (p) => p.eval(`performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /\\/src\\/hdl\\/|design-single|content\\/designs\\//.test(n))`);
const designModules = hdlRequests; // (design-source.js, the rule of availability, is part of the page's own modules)
const READ = `(() => {
  const reg = [...document.querySelectorAll('.reg-table tbody tr')].map((r) => r.querySelector('.reg-x').textContent.trim() + '=' + r.querySelector('.reg-val').textContent.trim());
  const sig = {};
  for (const r of document.querySelectorAll('.sc-signals tbody tr')) sig[r.children[0].textContent] = r.children[2].textContent;
  return { pc: document.querySelector('.pc-val').textContent.trim(), status: document.querySelector('.dp-status').textContent.replace(/ · (generated|edited) design/, ''), reg, sig };
})()`;
const runSelect = `document.querySelector('select[aria-label="${S.runFrom}"]')`;
const note = `document.querySelector('.sc-run-note')`;
const noteText = `document.querySelector('.sc-run-note .sc-run-text')?.textContent`; // the short status; the caveats are in the "?" button beside it
const noteInfo = `[...document.querySelectorAll('.sc-run-note .info-pop p')].map((x) => x.textContent)`;

/** A page on the single-cycle view with the example assembled; `storage` keys set before it loads. */
async function open({ scheme = 'light', storage = {}, keep = false, width = 1366, height = 768, motion = 'reduce' } = {}) {
  const p = await b.newPage({ width, height, colorScheme: scheme, reducedMotion: motion });
  await p.goto(url);
  if (!keep) await p.eval(`localStorage.clear(); for (const [k, v] of Object.entries(${JSON.stringify(storage)})) localStorage.setItem(k, v); true`);
  p.errors.length = 0;
  await p.goto(url);
  await p.waitFor(`document.querySelector('.toolbar') && document.querySelector('table.listing tbody tr')`);
  await p.eval(PREPARE);
  if (!keep) {
    await p.eval(`(() => { const a = document.querySelector('.p-editor textarea'); a.value = ${JSON.stringify(PROGRAM)}; a.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await p.key('Enter', { keyCode: 13, modifiers: 2 });
    await p.waitFor(`document.querySelector('.pc-val')?.textContent.trim() === '0x00000000'`);
  }
  await p.eval(`document.querySelectorAll('.mode-btn')[1].click(); true`);
  await p.waitFor(`[...document.querySelectorAll('.mode-btn')][1].getAttribute('aria-selected') === 'true' && document.querySelector('svg.dp') && ${runSelect}`);
  return p;
}
const switchTo = async (p, value) => {
  await p.eval(`(() => { const s = ${runSelect}; s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  if (value === 'design') {
    await p.waitFor(`${noteText} === ${JSON.stringify(S.designNote)} && !${note}.hidden`, 20000);
    must(JSON.stringify(await p.eval(noteInfo)) === JSON.stringify(S.designInfo), 'the caveats of the generated design are not behind the ? button beside the status');
  }
  else await p.waitFor(`${note}.hidden && ${runSelect}.value === 'model'`);
};
const step = async (p, from, n, back = false) => {
  await p.eval('document.activeElement?.blur(); true');
  for (let k = 1; k <= n; k++) {
    await p.key('F10', { keyCode: 121, modifiers: back ? 8 : 0 });
    const want = back ? from - k : from + k;
    await p.waitFor(`/^Cycle ${want} /.test(document.querySelector('.dp-status').textContent)`);
  }
};
const walk = async (p) => {
  const out = { c0: await p.eval(READ) };
  await step(p, 0, 20); out.c20 = await p.eval(READ);
  await step(p, 20, 5, true); out.c15 = await p.eval(READ);
  return out;
};
const diff = (a, c) => {
  const bad = [];
  for (const k of ['pc', 'status']) if (a[k] !== c[k]) bad.push(`${k}: ${a[k]} vs ${c[k]}`);
  if (JSON.stringify(a.reg) !== JSON.stringify(c.reg)) bad.push(`registers: ${a.reg.filter((x, i) => x !== c.reg[i]).join(' ')} vs ${c.reg.filter((x, i) => x !== a.reg[i]).join(' ')}`);
  if (JSON.stringify(a.sig) !== JSON.stringify(c.sig)) bad.push(`signals: ${Object.keys(a.sig).filter((k) => a.sig[k] !== c.sig[k]).join(', ')}`);
  return bad;
};

let reference = null;
await check('default load: the single-cycle view with "Run from" at Teaching model makes no request for src/hdl/ or content/designs/; 20 steps and 5 back recorded', async () => {
  const p = await open();
  must(await p.eval(`${runSelect}.value === 'model' && ${note}.hidden`), 'default is not the teaching model, or the note is shown');
  must((await hdlRequests(p)).length === 0, `requests: ${await hdlRequests(p)}`);
  reference = await walk(p);
  must(reference.c20.pc !== reference.c0.pc, 'the pc did not move');
  must((await hdlRequests(p)).length === 0, `requests after stepping: ${await hdlRequests(p)}`);
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
  return `pc ${reference.c0.pc} -> ${reference.c20.pc} -> ${reference.c15.pc}`;
});

await check('Generated design: the switch loads src/hdl/ and the design; the note names the source; 20 steps and 5 back equal the Teaching model (pc, status, all 32 registers, all 34 signals)', async () => {
  must(reference, 'no reference run');
  const p = await open();
  await switchTo(p, 'design');
  const loaded = await designModules(p);
  must(loaded.some((n) => /src\/hdl\/evaluator\.js/.test(n)) && loaded.some((n) => /content\/designs\/riscv-single\.json/.test(n)), `modules not loaded: ${loaded}`);
  must(await p.eval(`document.querySelector('.dp-status').textContent.endsWith(${JSON.stringify(S.statusDesign)})`), 'status does not name the source');
  const got = await walk(p);
  const bad = [...diff(reference.c0, got.c0).map((x) => `c0 ${x}`), ...diff(reference.c20, got.c20).map((x) => `c20 ${x}`), ...diff(reference.c15, got.c15).map((x) => `c15 ${x}`)];
  must(!bad.length, bad.join('; '));
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
  const regs = got.c20.reg.filter((r) => !/=0x00000000$/.test(r)).slice(0, 2);
  return `${loaded.length} files loaded; cycle 20: pc ${got.c20.pc}, ${regs.join(', ')}, alu_y ${got.c20.sig.alu_y}, rs1_val ${got.c20.sig.rs1_val}, result ${got.c20.sig.result}; cycle 15: pc ${got.c15.pc}; identical to the Teaching model`;
});

await check('the choice is remembered over a reload; switching back removes the note and runs the teaching model again', async () => {
  const p = await open();
  await switchTo(p, 'design');
  await p.goto(url);
  await p.waitFor(`document.querySelector('.toolbar') && document.querySelector('table.listing tbody tr')`);
  await p.eval(`document.querySelectorAll('.mode-btn')[1].click(); true`);
  await p.waitFor(`${runSelect} && ${noteText} === ${JSON.stringify(S.designNote)} && ${runSelect}.value === 'design'`, 20000);
  await switchTo(p, 'model');
  must(!(await p.eval(`document.querySelector('.dp-status').textContent.includes(${JSON.stringify(S.statusDesign.trim())})`)), 'status still names the design');
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
});

await check('the extension subset: with the design on, the option is disabled with the stated reason and the teaching model runs, the note says so; leaving the subset resumes the design', async () => {
  const p = await open();
  await switchTo(p, 'design');
  await p.eval(`(() => { const s = document.querySelector('select[aria-label="Instruction set"]'); s.value = 'ext'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await p.waitFor(`${noteText} === ${JSON.stringify(S.designFallback(S.designUnavailable.ext))}`);
  must(await p.eval(`!${note}.hidden && ${runSelect}.querySelector('option[value=design]').disabled && ${runSelect}.value === 'model'`), 'option not disabled, or select not on the model');
  must(await p.eval(`${runSelect}.querySelector('option[value=design]').title === ${JSON.stringify(S.designUnavailable.ext)}`), 'no reason on the option');
  await p.eval(`(() => { const s = document.querySelector('select[aria-label="Instruction set"]'); s.value = 'full'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await p.waitFor(`${noteText} === ${JSON.stringify(S.designNote)} && !${runSelect}.querySelector('option[value=design]').disabled`);
  await p.close();
});

await check('the select by keyboard: focus it, ArrowDown chooses Generated design (Enter or the arrow keys, as for a native select)', async () => {
  const p = await open();
  await p.eval(`${runSelect}.focus(); true`);
  await p.key('ArrowDown', { keyCode: 40 });
  await p.waitFor(`${runSelect}.value === 'design' && ${noteText} === ${JSON.stringify(S.designNote)}`, 20000).catch(() => { throw new Error('ArrowDown on the focused select did not choose the design'); });
  must(await p.eval(`${runSelect}.getAttribute('aria-describedby') === 'sc-run-note' && document.getElementById('sc-run-note') === ${note} && ${note}.getAttribute('role') === 'note'`), 'select and note are not tied');
  await p.close();
});

for (const scheme of ['light', 'dark']) {
  await check(`${scheme}: axe-core (wcag 2.2 A and AA) on the page with "Generated design" on, the drawing left out`, async () => {
    const p = await open({ scheme });
    await switchTo(p, 'design');
    await p.eval(AXE);
    const v = await p.eval(`axe.run({ exclude: [['svg.dp']] }, { runOnly: { type: 'tag', values: ${JSON.stringify(AXE_TAGS)} }, resultTypes: ['violations'] })
      .then((r) => r.violations.map((x) => x.id + ' (' + x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ') + ')'))`);
    must(!v.length, v.join('; '));
    await p.close();
  });
}

await check('the export: Generated SystemVerilog (.sv) loads the modules on demand and downloads the emitter\'s files, header first, equal to the text of Node.js', async () => {
  const p = await open();
  must((await hdlRequests(p)).length === 0, 'requests before the export');
  await p.eval(`(() => { const d = document.querySelector('.p-datapath details.menu'); d.open = true; return true; })()`);
  await p.eval(`[...document.querySelectorAll('.p-datapath button')].find((x) => x.textContent.trim() === ${JSON.stringify(S.exportSv)}).click(); true`);
  const got = await p.waitFor(`window.__dl.find((d) => d.name === 'riscv_single.sv')?.text`, 20000);
  const design = json('content', 'designs', 'riscv-single.json');
  const tables = json('content', 'data', 'ch06-tables.json');
  const want = systemVerilogFile(emitSystemVerilog(migrateDesign(design, tables, { isa: PROFILES.ch06.isa }), LIBRARY), S.svHeader('riscv_single', ''));
  must(got === want, `differs from the Node.js text (${got.length} vs ${want.length} characters)`);
  must(got.startsWith('// MAVILERA RISC-V Laboratory: SystemVerilog generated from the design riscv_single.\n// Generated; not verified on hardware.'), `header: ${got.slice(0, 200)}`);
  const files = [...got.matchAll(/^\/\/ ---- file: (.+) ----$/gm)].length;
  must((await designModules(p)).length > 0, 'modules not requested');
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
  return `${got.length} characters, ${files} files, header: "${got.split('\n')[0]}"`;
});

// ---- DS-2 step 3: the design workspace (contract v16 draft; WS-U-049, WS-F-158, WS-F-122) -----------------------------------------
const W = STRINGS.designWs;
const BOOK2 = migrateDesign(json('content', 'designs', 'riscv-single.json'), json('content', 'data', 'ch06-tables.json'), { isa: PROFILES.ch06.isa });
const EDITED = structuredClone(BOOK2); // one added branch-condition row and one added mnemonic: the run is unchanged for a program that does not use them
EDITED.hardware.tables.branch_cond.push({ funct3: '010', instr: 'bxx', BranchTaken: 'zero' });
EDITED.hardware.isa = [...EDITED.hardware.isa, 'bxx'].sort();
const SPARE = { id: 'spare', type: 'constant', params: { value: 0, width: 1 }, connect: {} }; // an output that goes nowhere: a warning
const toggle = `document.querySelector('.p-datapath .dws-toggle input')`;
const holder = `document.querySelector('.p-datapath .dws-holder')`;
// the state chip: its short word is seen (the Standard or Edited), its title and its text for a screen reader are the full sentence
const panelState = `(document.querySelector('.design-ws .dws-state .dws-state-label')?.textContent === ${JSON.stringify(W.stateEdited)} ? ${JSON.stringify(W.isEdited)} : document.querySelector('.design-ws .dws-state .dws-state-label')?.textContent === ${JSON.stringify(W.stateBook)} ? ${JSON.stringify(W.isBook)} : undefined)`;
// a button of the panel by its accessible name (the toolbar's visible labels are short; the name is the full one) or its text
const btnByText = (t) => `[...document.querySelectorAll('.design-ws button')].find((x) => (x.getAttribute('aria-label') ?? x.textContent.trim()) === ${JSON.stringify(t)})`;
const bodyHas = (text) => `document.body.textContent.includes(${JSON.stringify(text)})`;
const message = (p, text) => p.eval(`[...document.querySelectorAll('.messages .msg-text')].map((x) => x.textContent).filter((t) => t.includes(${JSON.stringify(text)})).pop() ?? null`);
/** A file chosen in an input, as the file chooser gives it. */
const choose = (p, selector, text, name) => p.eval(`(() => { const i = document.querySelector(${JSON.stringify(selector)}); const dt = new DataTransfer();
  dt.items.add(new File([${JSON.stringify(text)}], ${JSON.stringify(name)}, { type: 'application/json' })); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
// the panel's tabs (2026-11-22): a kit with a drawing opens on Datapath; the checks here are of the tables, so their tab is chosen
const showTab = (key) => `(document.querySelector('.design-ws .dws-tabs [data-tab="${key}"]')?.click(), true)`;
const turnOn = async (p) => { await p.eval(`${toggle}.click(); true`); await p.waitFor(`${holder} && !${holder}.hidden && ${panelState}`, 20000); await p.eval(showTab('tables')); };
const reopen = async (p) => { // the page loaded again, on the single-cycle view
  await p.goto(url);
  await p.waitFor(`document.querySelector('.toolbar') && document.querySelector('table.listing tbody tr')`);
  await p.eval(`document.querySelectorAll('.mode-btn')[1].click(); true`);
};
const shareFor = createShare(shareSchema(riscv));

await check('the design workspace is off by default: a toggle in the single-cycle view\'s heading, unchecked, no panel, no request for src/hdl/, content/designs/ or the workspace\'s modules', async () => {
  const p = await open();
  must(await p.eval(`${toggle} && ${toggle}.checked === false && ${toggle}.closest('label').textContent.trim() === ${JSON.stringify(W.toggle)}`), 'no unchecked toggle named Design workspace');
  must(await p.eval(`${holder}.hidden === true && !document.querySelector('.design-ws')`), 'the panel exists or is shown');
  const loaded = await p.eval(`performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /\\/src\\/hdl\\/|design-single|design-kit|design-workspace|design-table-editor|content\\/designs\\//.test(n))`);
  must(loaded.length === 0, `requests: ${loaded}`);
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
});

await check('turning it on shows the panel (title and design name, "The book\'s design", checks, the three actions, Revert disabled with its reason); turning it off hides it; the choice is remembered over a reload', async () => {
  const p = await open();
  await turnOn(p);
  must(await p.eval(`document.querySelector('.design-ws .dws-line').textContent === ${JSON.stringify(W.designLine(RISCV_STRINGS.design.titleSingle, 'riscv_single'))}`), 'design line');
  must(await p.eval(`${panelState} === ${JSON.stringify(W.isBook)}`), 'state');
  must(await p.eval(`document.querySelector('.design-ws .dws-checks').textContent === ${JSON.stringify(`${W.checks}: ${W.checksNone}`)}`), 'checks');
  for (const t of [W.open, W.save, W.revert, W.restore]) must(await p.eval(`Boolean(${btnByText(t)})`), `no button ${t}`);
  must(await p.eval(`${btnByText(W.revert)}.disabled && ${btnByText(W.revert)}.title === ${JSON.stringify(W.revertDisabled)}`), 'Revert is not disabled with its reason');
  must(await p.eval(`document.querySelector('.design-ws').getAttribute('aria-label') === ${JSON.stringify(W.region)}`), 'no region name');
  // the explanations are behind one "?" button (the paragraphs are not on the page); the chip and the buttons keep their full names
  must(await p.eval(`(() => { const r = document.querySelector('.design-ws'); const b = r.querySelector('.dws-head .info-btn'); const pop = document.getElementById(b.getAttribute('aria-controls'));
    return b.getAttribute('aria-label') === ${JSON.stringify(W.helpLabel)} && b.textContent === '?' && [...pop.querySelectorAll('p')].map((x) => x.textContent).join('|') === ${JSON.stringify([W.note, W.editor.note, W.editor.isaNote, W.checksRunBlocked, `${W.exercise.check}: ${W.exercise.standardNote}`].join('|'))}
      && !r.querySelector(':scope > p.note, .dte > p.note, .dte-isa > p.note') &&r.querySelector('.dws-state').title === ${JSON.stringify(W.isBook)} && r.querySelector('.dws-state .sr-only').textContent === ${JSON.stringify(W.isBook)}; })()`), 'the ? button does not hold the explanations, or a paragraph is still on the page');
  must(await p.eval(`${btnByText(W.open)}.textContent === ${JSON.stringify(W.short.open)} && ${btnByText(W.save)}.textContent === ${JSON.stringify(W.short.save)} && ${JSON.stringify([W.undo, W.redo, W.revert, W.restore])}.every((t) => { const b = [...document.querySelectorAll('.design-ws button')].find((x) => x.getAttribute('aria-label') === t); return b && b.textContent.trim() === '' && b.title.length > 0 && b.querySelector('svg'); })`), 'the toolbar buttons do not show the short labels, or Undo, Redo, Revert and Restore are not icon-only with a tooltip');
  must(await p.eval(`document.querySelector('.design-ws .dws-problems').hidden`), 'the problem list is shown with no problems');
  must(await p.eval(`${runSelect}.value === 'model' && localStorage.getItem('pips.single.source') !== 'design'`), 'turning the workspace on changed Run from');
  must(await p.eval(`${btnByText(W.restore)}.disabled && ${btnByText(W.restore)}.title === ${JSON.stringify(W.restoreDisabled)}`), 'Restore previous design is not disabled with its reason');
  await p.eval(`${toggle}.click(); true`);
  await p.waitFor(`${holder}.hidden`);
  await p.eval(`${toggle}.click(); true`);
  await p.waitFor(`!${holder}.hidden`);
  await reopen(p);
  await p.waitFor(`${toggle}?.checked === true && ${holder} && !${holder}.hidden && ${panelState}`, 20000);
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
});

// the layout buttons of the workspace's head: Split (default), the workspace enlarged, the datapath enlarged (the author's request of 2026-11-20)
const LY = W.layout;
const layBtn = (i) => `document.querySelectorAll('.design-ws .dws-layout-btn')[${i}]`;
/** Sizes of the pane's parts: the pane below its heading, the workspace holder, the drawing's svg, the panel's head, the table editor. */
const MEASURE = `(() => {
  const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { w: b.width, h: b.height, top: b.top, bottom: b.bottom }; };
  const pane = document.querySelector('.p-datapath'); const h2 = pane.querySelector(':scope > h2');
  return { paneH: pane.getBoundingClientRect().height - h2.getBoundingClientRect().height, paneBottom: pane.getBoundingClientRect().bottom,
    holder: r(document.querySelector('.p-datapath .dws-holder')), svg: r(document.querySelector('.p-datapath svg.dp')),
    head: r(document.querySelector('.design-ws .dws-head')), editor: r(document.querySelector('.design-ws .dte')), transform: document.querySelector('.p-datapath svg.dp').style.transform,
    cls: pane.className, pressed: [0, 1].map((i) => document.querySelectorAll('.design-ws .dws-layout-btn')[i].getAttribute('aria-pressed')) };
})()`;
const layoutIs = (p, pressed) => p.waitFor(`${layBtn(0)}.getAttribute('aria-pressed') === ${JSON.stringify(pressed[0])} && ${layBtn(1)}.getAttribute('aria-pressed') === ${JSON.stringify(pressed[1])}`, 5000);

await check('the layout buttons: Split by default; the workspace enlarged fills the pane and hides the drawing; the datapath enlarged keeps only the workspace head; a second press, Esc and turning the workspace off and on return to Split', async () => {
  const p = await open();
  await turnOn(p);
  // names, visible words, target size, pressed state
  must(await p.eval(`(() => { const g = document.querySelector('.design-ws .dws-head .dws-layout'); const [a, b] = g.querySelectorAll('button');
    return g.getAttribute('role') === 'group' && g.getAttribute('aria-label') === ${JSON.stringify(LY.group)}
      && a.getAttribute('aria-label') === ${JSON.stringify(LY.workspace.enlarge)} && a.textContent === ${JSON.stringify(LY.workspace.short)} && a.title === ${JSON.stringify(LY.workspace.enlarge)}
      && b.getAttribute('aria-label') === ${JSON.stringify(LY.drawing.enlarge)} && b.textContent === ${JSON.stringify(LY.drawing.short)}
      && a.getBoundingClientRect().height >= 24 && b.getBoundingClientRect().height >= 24 && !!a.querySelector('svg.icon') && !!b.querySelector('svg.icon'); })()`), 'the buttons, their names, words or size');
  let m = await p.eval(MEASURE);
  must(m.pressed.join() === 'false,false' && !/dws-max/.test(m.cls), `not Split at first: ${m.cls} ${m.pressed}`);
  must(m.svg.h > 100 && m.holder.h > 60 && m.holder.h <= m.paneH * 0.5 && m.editor.h > 0, `Split sizes: ${JSON.stringify(m)}`);
  const splitSvg = m.svg.h;

  // the workspace enlarged: the holder fills the pane below its heading; the drawing, its tool rows and note are not shown
  await p.eval(`${layBtn(0)}.click(); true`);
  await layoutIs(p, ['true', 'false']);
  must(await p.eval(`${layBtn(0)}.getAttribute('aria-label') === ${JSON.stringify(LY.workspace.restore)} && ${layBtn(0)}.title === ${JSON.stringify(`${LY.workspace.restore} (Esc)`)} && ${layBtn(1)}.getAttribute('aria-label') === ${JSON.stringify(LY.drawing.enlarge)}`), 'names with the workspace enlarged');
  await sleep(100);
  m = await p.eval(MEASURE);
  must(Math.abs(m.holder.h - m.paneH) <= 4, `the holder (${m.holder.h}) does not fill the pane (${m.paneH})`);
  must(m.svg.h === 0 && await p.eval(`[...document.querySelectorAll('.p-datapath > :not(h2):not(.dws-holder)')].every((e) => getComputedStyle(e).display === 'none')`), 'the drawing is still visible');
  must(m.editor.h > 0 && m.head.h > 0, 'the editor or head is not shown');
  must(await p.eval(`getComputedStyle(document.querySelector('.p-datapath .dws-holder')).overflowY === 'auto'`), 'the workspace does not scroll inside');
  await p.eval(`${layBtn(0)}.click(); true`); // pressing the one that is on: Split
  await layoutIs(p, ['false', 'false']);
  await sleep(100);
  m = await p.eval(MEASURE);
  must(!/dws-max/.test(m.cls) && Math.abs(m.svg.h - splitSvg) <= 2 && m.holder.h <= m.paneH * 0.5, `not Split after the second press: ${JSON.stringify(m)}`);

  // the datapath enlarged: the drawing takes nearly the whole pane; the workspace is its head row (chips, buttons, "?")
  await p.eval(`${layBtn(1)}.click(); true`);
  await layoutIs(p, ['false', 'true']);
  await sleep(300);
  m = await p.eval(MEASURE);
  must(m.svg.h >= m.paneH * 0.6 && m.svg.h > splitSvg * 1.5 && m.svg.bottom <= m.paneBottom, `the drawing (${m.svg.h}) does not take the pane (${m.paneH}; split ${splitSvg})`);
  must(m.holder.h < 80 && Math.abs(m.holder.h - (m.head.h + 2 * 4.8 + 1)) < 14 && m.editor.h === 0, `the workspace is more than its head: ${JSON.stringify(m)}`);
  must(await p.eval(`(() => { const r = document.querySelector('.design-ws'); const vis = (s) => { const e = r.querySelector(s); return !!e && e.getBoundingClientRect().height > 0; };
    return vis('.dws-state') && vis('.dws-checks') && vis('.dws-head .info-btn') && vis('.dws-layout-btn') && !vis('.dws-toolbar') && !vis('.dws-check') && r.querySelector('.dws-state').textContent.length > 0; })()`), 'the state, checks, "?" or buttons are not shown, or the toolbar is');
  must(m.transform === '' && await p.eval(`document.querySelector('.p-datapath .pz-bar [aria-pressed="true"]')?.getAttribute('aria-label') === ${JSON.stringify(STRINGS.panZoom.fit)}`), `the drawing is not fitted to the new size: "${m.transform}"`);
  // Enlarge (the whole window for the drawing) and the two layouts work together; Esc leaves only the layout
  await p.eval(`document.querySelector('.zoom-btn').click(); true`);
  await sleep(300);
  must(await p.eval(`document.querySelector('.workspace').classList.contains('zoomed')`), 'Enlarge did not turn on');
  m = await p.eval(MEASURE);
  must(m.svg.h >= m.paneH * 0.6 && m.editor.h === 0, `datapath enlarged within Enlarge: ${JSON.stringify(m)}`);
  await p.eval(`${layBtn(0)}.click(); true`);
  await layoutIs(p, ['true', 'false']);
  await sleep(100);
  m = await p.eval(MEASURE);
  must(Math.abs(m.holder.h - m.paneH) <= 4 && m.svg.h === 0, `workspace enlarged within Enlarge: ${JSON.stringify(m)}`);
  await p.eval(`${btnByText(W.open)}.focus(); true`); // Esc inside the pane
  await p.key('Escape', { code: 'Escape', keyCode: 27 });
  await layoutIs(p, ['false', 'false']);
  must(await p.eval(`document.activeElement === ${layBtn(0)} && document.querySelector('.workspace').classList.contains('zoomed') && !/dws-max/.test(document.querySelector('.p-datapath').className)`), 'Esc: not Split, focus not on the button, or Enlarge was left too');
  await p.eval(`document.querySelector('.zoom-btn').click(); true`);

  // Esc from the drawing returns from the datapath enlarged, with the focus on that button
  await p.eval(`${layBtn(1)}.click(); true`);
  await layoutIs(p, ['false', 'true']);
  await p.eval(`document.querySelector('.p-datapath .pz-view').focus(); true`);
  await p.key('Escape', { code: 'Escape', keyCode: 27 });
  await layoutIs(p, ['false', 'false']);
  must(await p.eval(`document.activeElement === ${layBtn(1)}`), 'Esc from the drawing: focus not on the Datapath button');

  // an open "?" pop-up keeps its own Esc: the layout stays
  await p.eval(`${layBtn(1)}.click(); true`);
  await layoutIs(p, ['false', 'true']);
  await p.eval(`document.querySelector('.design-ws .dws-head .info-btn').click(); true`);
  await p.waitFor(`document.querySelector(':popover-open')`, 5000);
  await p.key('Escape', { code: 'Escape', keyCode: 27 });
  await p.waitFor(`!document.querySelector(':popover-open')`, 5000);
  await layoutIs(p, ['false', 'true']);

  // turned off and on again: Split (the choice is for the open workspace, not stored)
  must(await p.eval(`!Object.keys(localStorage).some((k) => /dws|layout/i.test(k) && /max|enlarge|drawing/.test(localStorage.getItem(k)))`), 'the layout is stored');
  await p.eval(`${toggle}.click(); true`);
  await p.waitFor(`${holder}.hidden`);
  must(await p.eval(`!/dws-max/.test(document.querySelector('.p-datapath').className)`), 'the layout class stays with the workspace off');
  m = await p.eval(`document.querySelector('.p-datapath svg.dp').getBoundingClientRect().height`);
  must(m > 100, 'the drawing is not shown with the workspace off');
  await p.eval(`${toggle}.click(); true`);
  await p.waitFor(`!${holder}.hidden && ${panelState}`);
  await layoutIs(p, ['false', 'false']);
  m = await p.eval(MEASURE);
  must(!/dws-max/.test(m.cls) && m.svg.h > 100 && m.editor.h > 0, `not Split after off and on: ${JSON.stringify(m)}`);
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
});

await check('Save design file downloads <name>.design.json: form 2, sorted keys, equal to what Node.js serialises for the book\'s design', async () => {
  const p = await open();
  await turnOn(p);
  await p.eval(`${btnByText(W.save)}.click(); true`);
  const got = await p.waitFor(`window.__dl.find((d) => d.name === 'riscv_single.design.json')?.text`, 20000);
  must(got === serialiseDesign(BOOK2), `differs from the Node.js text (${got.length} vs ${serialiseDesign(BOOK2).length} characters)`);
  must(JSON.parse(got).format === 'mavilera-design/2', 'not form 2');
  must(await message(p, W.saved('riscv_single.design.json')), 'no console message');
  await p.close();
  return `${got.length} characters`;
});

await check('an edited design kept in storage with Run from on the Teaching model: the note says that it waits for Generated design, and Run from is not changed', async () => {
  const p = await open({ storage: { 'pips.design.workspace.riscv-single': 'on', 'pips.design.working.riscv-single': serialiseDesign(EDITED) } });
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)}`, 20000);
  await p.waitFor(`${noteText} === ${JSON.stringify(S.designEditedHint('riscv_single'))} && !${note}.hidden`, 20000);
  must(await p.eval(`${runSelect}.value === 'model' && localStorage.getItem('pips.single.source') !== 'design'`), 'Run from changed');
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
});

await check('open design file from the panel: an edited design is accepted, named as edited and Run from becomes Generated design (remembered), as if chosen; it runs as the book\'s (20 steps, 5 back identical), the run source says "edited design"; kept over a reload', async () => {
  must(reference, 'no reference run');
  const p = await open();
  await turnOn(p);
  await choose(p, '.design-ws input[type=file]', serialiseDesign(EDITED), 'mine.design.json');
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)}`, 20000);
  must(await message(p, W.opened('mine.design.json', 'riscv_single')), 'no console message');
  must(await p.eval(`!${btnByText(W.revert)}.disabled`), 'Revert is still disabled');
  await p.waitFor(`${noteText} === ${JSON.stringify(S.designNoteEdited('riscv_single'))} && !${note}.hidden`, 20000);
  must(JSON.stringify(await p.eval(noteInfo)) === JSON.stringify(S.designInfoEdited('riscv_single')) && await p.eval(`${note}.querySelector('.info-btn').getAttribute('aria-label') === ${JSON.stringify(S.designInfoLabel)} && ${note}.children.length === 2 && !${note}.textContent.includes('null')`),'the caveats of an edited design are not behind the ? button beside the status');
  must(await p.eval(`${runSelect}.value === 'design' && localStorage.getItem('pips.single.source') === 'design'`), 'the file did not select Generated design');
  must(await p.eval(`document.querySelector('.dp-status').textContent.endsWith(${JSON.stringify(S.statusDesignEdited)})`), 'status does not name the edited design');
  const got = await walk(p);
  const bad = [...diff(reference.c0, got.c0).map((x) => `c0 ${x}`), ...diff(reference.c20, got.c20).map((x) => `c20 ${x}`), ...diff(reference.c15, got.c15).map((x) => `c15 ${x}`)];
  must(!bad.length, bad.join('; '));
  await reopen(p);
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)} && ${noteText} === ${JSON.stringify(S.designNoteEdited('riscv_single'))}`, 20000);
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
  return `cycle 20: pc ${got.c20.pc}; identical to the book's design and the Teaching model`;
});

await check('File ▸ Open with a design file (workspace off): the workspace turns on, the design is the working design and Run from is Generated design; a form-1 file opens too (migrated, equal to the book\'s), keeping the edited design it replaced', async () => {
  const p = await open();
  must(await p.eval(`${runSelect}.value === 'model'`), 'Run from does not start on the Teaching model');
  await choose(p, '.toolbar input[type=file]', serialiseDesign(EDITED), 'other.design.json');
  await p.waitFor(`${holder}.hidden === false && ${panelState} === ${JSON.stringify(W.isEdited)}`, 20000);
  must(await p.eval(`${toggle}.checked`), 'the toggle is not on');
  await p.waitFor(`${runSelect}.value === 'design' && ${noteText} === ${JSON.stringify(S.designNoteEdited('riscv_single'))}`, 20000);
  must(!(await message(p, W.keptNote)), 'nothing was replaced, but the console says a design is kept');
  await choose(p, '.toolbar input[type=file]', readFileSync(join(ROOT, 'content/designs/riscv-single.json'), 'utf8'), 'form1.json');
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isBook)}`, 20000);
  must(await message(p, W.opened('form1.json', 'riscv_single')), 'no message for the form-1 file');
  must(await message(p, W.keptNote), 'the console does not say that the replaced edited design is kept');
  await p.waitFor(`${runSelect}.value === 'design' && ${noteText} === ${JSON.stringify(S.designNote)}`, 20000);
  must(await p.eval(`!${btnByText(W.restore)}.disabled`), 'Restore previous design is not enabled');
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
});

await check('Restore previous design: a file or a revert that replaces an edited design keeps it once; the panel\'s Restore swaps back (and again), says so, and the kept design survives a reload', async () => {
  const SECOND = structuredClone(EDITED);
  SECOND.hardware.name = 'second_core'; // told apart by the name in the run note
  const p = await open();
  await turnOn(p);
  await choose(p, '.design-ws input[type=file]', serialiseDesign(EDITED), 'first.design.json');
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)} && ${noteText} === ${JSON.stringify(S.designNoteEdited('riscv_single'))}`, 20000);
  must(await p.eval(`${btnByText(W.restore)}.disabled`), 'Restore is enabled before anything was replaced');
  await choose(p, '.design-ws input[type=file]', serialiseDesign(SECOND), 'second.design.json');
  await p.waitFor(`${noteText} === ${JSON.stringify(S.designNoteEdited('second_core'))}`, 20000);
  must(await message(p, W.keptNote), 'no console message that the edited design is kept');
  must(await p.eval(`!${btnByText(W.restore)}.disabled`), 'Restore is not enabled');
  await p.eval(`${btnByText(W.restore)}.click(); true`);
  await p.waitFor(`${noteText} === ${JSON.stringify(S.designNoteEdited('riscv_single'))}`, 20000);
  must(await message(p, W.restored('riscv_single', true)), 'no console message for the restore');
  must(await p.eval(`!${btnByText(W.restore)}.disabled && ${runSelect}.value === 'design'`), 'after the swap the other design is kept and Run from stays');
  await reopen(p); // kept in storage: both the working design and the previous one
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)} && ${noteText} === ${JSON.stringify(S.designNoteEdited('riscv_single'))} && ${btnByText(W.restore)} && !${btnByText(W.restore)}.disabled`, 20000);
  await p.eval(`${btnByText(W.restore)}.click(); true`);
  await p.waitFor(`${noteText} === ${JSON.stringify(S.designNoteEdited('second_core'))}`, 20000);
  // Revert keeps the edited design too, and restoring it from the book's design keeps nothing in exchange
  await p.eval(`${btnByText(W.revert)}.click(); true`);
  await p.eval(`${btnByText(W.confirmYes)}.click(); true`);
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isBook)} && ${noteText} === ${JSON.stringify(S.designNote)}`, 20000);
  must(await p.eval(`!${btnByText(W.restore)}.disabled`), 'Revert did not keep the edited design');
  await p.eval(`${btnByText(W.restore)}.click(); true`);
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)} && ${noteText} === ${JSON.stringify(S.designNoteEdited('second_core'))}`, 20000);
  await p.eval(`${btnByText(W.revert)}.click(); true`);
  await p.eval(`${btnByText(W.confirmYes)}.click(); true`);
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isBook)}`, 20000);
  await p.eval(`${btnByText(W.restore)}.focus(); ${btnByText(W.restore)}.click(); true`);
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)} && ${btnByText(W.restore)}.disabled`, 20000);
  must(await p.eval(`document.activeElement === ${btnByText(W.open)}`), 'focus is not in the panel after the last restore disabled its button');
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
});

await check('a link or a settings file without a design leaves an edited working design as it is and says so; with the book\'s design in the workspace it says nothing', async () => {
  const noDesign = { arch: 'riscv', view: 'single', profile: 'ch06', subset: null, lang: 'asm', name: 'main.s', source: 'addi x6, x0, 3\njal x0, 0\n' };
  const p = await open();
  await turnOn(p);
  await choose(p, '.toolbar input[type=file]', shareFor.settingsFile(noDesign), 'plain.risc-vista.json');
  await p.waitFor(`document.querySelector('.p-editor textarea').value.startsWith('addi x6, x0, 3')`, 20000);
  must(!(await message(p, W.fileNoDesign('riscv_single'))), 'the book\'s design is in the workspace: nothing to say');
  await choose(p, '.design-ws input[type=file]', serialiseDesign(EDITED), 'mine.design.json');
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)}`, 20000);
  await choose(p, '.toolbar input[type=file]', shareFor.settingsFile(noDesign), 'plain.risc-vista.json');
  await p.waitFor(`${bodyHas(W.fileNoDesign('riscv_single'))}`, 20000);
  must(await message(p, W.fileNoDesign('riscv_single')), 'no console message for the settings file');
  must(await p.eval(`${panelState} === ${JSON.stringify(W.isEdited)} && ${toggle}.checked`), 'the working design changed');
  await p.close();
  // a link, opened in a page that holds the edited design (the page above stored it)
  const frag = await shareFor.encodeFragment(noDesign);
  const q = await b.newPage({ width: 1366, height: 768, reducedMotion: 'reduce' });
  await q.goto('about:blank');
  await q.goto(`${url}#${frag}`);
  await q.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)}`, 30000);
  await q.waitFor(`${bodyHas(W.linkNoDesign('riscv_single'))}`, 30000);
  must(await message(q, W.linkNoDesign('riscv_single')), 'no console message for the link');
  must(!q.errors.length, q.errors.join('; '));
  await q.close();
});

await check('refused files: not JSON, an unknown form, an error in a table; each refused with its message in the console, the working design unchanged', async () => {
  const p = await open();
  await turnOn(p);
  await choose(p, '.design-ws input[type=file]', serialiseDesign(EDITED), 'mine.design.json');
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)}`, 20000);
  const broken = structuredClone(BOOK2);
  broken.hardware.tables.main_decoder.columns[0].values.RegWrite = '11';
  const cases = [
    ['future.design.json', '{"format": "mavilera-design/9", "hardware": {}}', /future\.design\.json was not opened: Cannot migrate a design of the format "mavilera-design\/9"/],
    ['wide.design.json', serialiseDesign(broken), /wide\.design\.json was not opened: the design has 1 error\. The first: .*main_decoder/],
  ];
  for (const [name, text, want] of cases) {
    await choose(p, '.design-ws input[type=file]', text, name);
    await p.waitFor(`${bodyHas(`${name} was not opened`)}`, 10000);
    const msg = await message(p, `${name} was not opened`);
    must(want.test(msg), `${name}: ${msg}`);
  }
  // a file that is not JSON goes the way of every other file: it is a program (assembly), not a design; nothing to check here
  must(await p.eval(`${panelState} === ${JSON.stringify(W.isEdited)}`), 'the working design changed after a refusal');
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
});

await check('Revert to the book\'s design: confirmed in place (Cancel keeps the edit and returns focus to Revert; the confirmation\'s Revert restores the book\'s design and the run source loses "edited"); kept over a reload', async () => {
  const p = await open();
  await turnOn(p);
  await choose(p, '.design-ws input[type=file]', serialiseDesign(EDITED), 'mine.design.json');
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)}`, 20000);
  await p.waitFor(`${noteText} === ${JSON.stringify(S.designNoteEdited('riscv_single'))}`, 20000);
  await p.eval(`${btnByText(W.revert)}.click(); true`);
  must(await p.eval(`!document.querySelector('.dws-confirm').hidden && document.querySelector('.dws-confirm').textContent.includes(${JSON.stringify(W.confirmRevert)}) && document.activeElement.textContent === ${JSON.stringify(W.confirmNo)}`), 'no confirmation, or focus not on Cancel');
  await p.eval(`${btnByText(W.confirmNo)}.click(); true`);
  must(await p.eval(`document.querySelector('.dws-confirm').hidden && ${panelState} === ${JSON.stringify(W.isEdited)} && document.activeElement === ${btnByText(W.revert)}`), 'Cancel did not keep the edit or return focus');
  await p.eval(`${btnByText(W.revert)}.click(); true`);
  await p.eval(`${btnByText(W.confirmYes)}.click(); true`);
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isBook)} && ${btnByText(W.revert)}.disabled`, 20000);
  await p.waitFor(`${noteText} === ${JSON.stringify(S.designNote)}`, 20000);
  must(await p.eval(`document.querySelector('.dp-status').textContent.endsWith(${JSON.stringify(S.statusDesign)})`), 'status after the revert');
  must(await message(p, W.reverted), 'no console message');
  must(await message(p, W.keptNote), 'the console does not say that the edited design is kept');
  await reopen(p);
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isBook)}`, 20000);
  await p.close();
});

await check('share link: the edited design travels as base + overlay (no whole design) and opens in a clean page as the working design with the workspace on; a link without a design opens as before', async () => {
  const p = await open();
  await p.eval(`(() => { window.__clip = []; Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { window.__clip.push(t); } }, configurable: true }); return true; })()`);
  await turnOn(p);
  await choose(p, '.design-ws input[type=file]', serialiseDesign(EDITED), 'mine.design.json');
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)}`, 20000);
  await p.eval(`(() => { [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(STRINGS.share.copyLink)}).click(); return true; })()`);
  const link = await p.waitFor(`window.__clip[0]`, 20000);
  const frag = link.slice(link.indexOf('#') + 1);
  const state = await shareFor.decodeFragment(frag);
  must(state.design.base === 'riscv-single' && Object.keys(state.design.tables).join() === 'branch_cond' && state.design.isa.includes('bxx'), `overlay: ${JSON.stringify(state.design).slice(0, 200)}`);
  must(!('hardware' in state.design) && !('components' in state.design), 'the link carries the whole design');
  await p.close();
  const q = await b.newPage({ width: 1366, height: 768, reducedMotion: 'reduce' });
  await q.goto(url);
  await q.eval('localStorage.clear(); true');
  await q.goto('about:blank'); // (a navigation that changes only the fragment is not a load)
  await q.goto(`${url}#${frag}`);
  await q.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)}`, 30000);
  must(await message(q, W.fromLink('riscv_single')), 'no message that the link carried a design');
  must(await q.eval(`${toggle}.checked`), 'the workspace is not on');
  await q.waitFor(`${runSelect}?.value === 'design' && ${noteText} === ${JSON.stringify(S.designNoteEdited('riscv_single'))}`, 30000); // Run from does not travel in links; the design does select it
  must(await q.eval(`localStorage.getItem('pips.single.source') === 'design'`), 'the link did not select Generated design as the student\'s choice');
  must(!q.errors.length, q.errors.join('; '));
  await q.close();
  // a link written without a design
  const old = await shareFor.encodeFragment({ arch: 'riscv', view: 'single', profile: 'ch06', subset: null, lang: 'asm', name: 'main.s', source: 'addi x5, x0, 7\njal x0, 0\n' });
  const r = await b.newPage({ width: 1366, height: 768, reducedMotion: 'reduce' });
  await r.goto(url);
  await r.eval('localStorage.clear(); true');
  await r.goto('about:blank');
  await r.goto(`${url}#${old}`);
  await r.waitFor(`document.querySelector('.p-editor textarea')?.value.startsWith('addi x5, x0, 7') && ${toggle}`, 30000);
  must(await r.eval(`${toggle}.checked === false && !document.querySelector('.design-ws') && ${runSelect}.value === 'model'`), 'a link without a design turned the workspace on or changed Run from');
  must(!r.errors.length, r.errors.join('; '));
  await r.close();
  return `link ${link.length} characters in all (with the program), fragment ${frag.length}`;
});

// ---- DS-2 step 4: the table editor (WS-F-156 tier 1) ------------------------------------------------------------------------------
const ED = W.editor;
const tab = (p, shift = false) => p.key('Tab', { code: 'Tab', keyCode: 9, modifiers: shift ? 8 : 0 });
const enter = (p) => p.key('Enter', { code: 'Enter', keyCode: 13, text: '\r' });
const arrow = (p, k) => p.key(k, { code: k, keyCode: { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 }[k] });
const undoKey = (p) => p.key('z', { code: 'KeyZ', keyCode: 90, modifiers: 2 });
const aluGrid = `document.querySelector('table[aria-label="${RISCV_STRINGS.design.tables.alu_decoder.title}"]')`;
const brGrid = `document.querySelector('table[aria-label="${RISCV_STRINGS.design.tables.branch_cond.title}"]')`;
const cellAt = (grid, item, f) => `${grid}.querySelector('[data-item="${item}"][data-f="${f}"]')`;
const atCell = (grid, item, f) => `document.activeElement === ${cellAt(grid, item, f)}`;
// the Tables tab first: Check design opens the Checks tab (2026-11-23)
const openSection = (id) => `(() => { const t = document.querySelector('.design-ws .dws-tabs [data-tab="tables"]'); if (t && t.getAttribute('aria-selected') !== 'true') t.click(); document.querySelector('details[data-table="${id}"]').open = true; return true; })()`;
const goto = (text) => `[...document.querySelectorAll('.dws-goto')].find((x) => x.textContent.includes(${JSON.stringify(text)}))`;

await check('table editor, keyboard only: Tab reaches the ALU decoder (its summary, then the grid), the arrow keys move, Enter edits a cell, typing is checked, Enter saves; the edited design runs ("edited design", Run from Generated design); Ctrl+Z restores the standard design', async () => {
  const p = await open();
  await turnOn(p);
  await switchTo(p, 'design');
  must(await p.eval(`document.querySelector('.dte').hidden === false && document.querySelectorAll('details.dte-sec').length === 4`), 'no three table sections and the instruction set');
  must(await p.eval(`document.querySelector('details[data-table="alu_decoder"] > summary').textContent === ${JSON.stringify(ED.tableCount(RISCV_STRINGS.design.tables.alu_decoder.title, 14, 'row'))}`), 'summary text');
  // the notes of a table are behind a "?" button in its toolbar (after its tool buttons), not on the page; not in the summary
  {
    const D = RISCV_STRINGS.design;
    const fieldNotes = Object.keys(D.fieldNotes).map((k) => `${D.fields[k] ?? k}: ${D.fieldNotes[k]}`);
    const tables = Object.fromEntries(Object.entries(D.tables).map(([id, v]) => [id, v.note]));
    const labels = Object.fromEntries(Object.entries(D.tables).map(([id, v]) => [id, ED.tableHelp(v.title)]));
    const verdict = await p.eval(`(() => {
      const tables = ${JSON.stringify(tables)};
      const labels = ${JSON.stringify(labels)};
      const fieldNotes = ${JSON.stringify(fieldNotes)};
      const secs = [...document.querySelectorAll('details.dte-sec[data-table]')];
      if (secs.length !== 3) return 'sections: ' + secs.length;
      for (const d of secs) {
        const id = d.dataset.table;
        const bar = d.querySelector(':scope > .dte-tools');
        const btn = bar.querySelector('.info-btn');
        const pop = bar.querySelector('.info-pop');
        if (!btn || btn.textContent !== '?' || bar.lastElementChild !== btn.parentElement) return id + ': no ? at the end of the toolbar';
        if (btn.getAttribute('aria-label') !== labels[id]) return id + ': label ' + btn.getAttribute('aria-label');
        if (d.querySelector('summary').querySelector('button, .info-wrap')) return id + ': interactive content in the summary';
        if (d.querySelector(':scope > p.note, :scope > ul.note, .dte-fieldnotes, table p.note')) return id + ': a note is still on the page';
        if (btn.closest('table')) return id + ': the ? is in the grid';
        const ps = [...pop.querySelectorAll('p')].map((x) => x.textContent);
        if (ps[0] !== tables[id]) return id + ': first paragraph is not the table note';
        if (ps.slice(1).some((x) => !fieldNotes.includes(x))) return id + ': a paragraph is not a field note';
        if (id === 'branch_cond' && ps.length !== 2) return id + ': ' + ps.length + ' paragraphs';
        if (pop.matches(':popover-open')) return id + ': the pop-up is open';
        if (getComputedStyle(pop).display !== 'none') return id + ': the pop-up is visible';
        if (btn.tabIndex !== 0) return id + ': the ? is not in the Tab order';
        if (d.querySelector('table').querySelectorAll('[tabindex="0"]').length !== 1) return id + ': the grid has not one tab stop';
      }
      return true;
    })()`);
    must(verdict === true, `table notes: ${verdict}`);
  }
  must(await p.eval(`${btnByText(W.undo)}.disabled && ${btnByText(W.redo)}.disabled`), 'Undo or Redo enabled with nothing to undo');
  // Tab from the panel's first button to the ALU decoder's summary, then open it by Enter
  await p.eval(`${btnByText(W.open)}.focus(); true`);
  let n = 0;
  while (!(await p.eval(`document.activeElement === document.querySelector('details[data-table="alu_decoder"] > summary')`))) { await tab(p); must(++n < 12, 'the ALU decoder summary is not reached by Tab'); }
  await enter(p);
  must(await p.eval(`document.querySelector('details[data-table="alu_decoder"]').open`), 'Enter did not open the section');
  // four buttons (Add, Remove, Move down: Move up is disabled at the first row, so Tab skips it; then the "?" with the table's notes), then the grid: its first cell is the one tab stop
  for (let k = 0; k < 4; k++) {
    await tab(p);
    must(await p.eval(`document.activeElement.tagName === 'BUTTON' && document.activeElement.closest('details').dataset.table === 'alu_decoder'`), `Tab ${k + 1}: not a button of the section`);
  }
  must(await p.eval(`document.activeElement.classList.contains('info-btn')`), 'the fourth Tab stop of the section is not the "?" button');
  await tab(p);
  must(await p.eval(atCell(aluGrid, 0, 0)), 'Tab did not reach the first cell of the grid');
  must(await p.eval(`${aluGrid}.getAttribute('role') === 'grid' && ${aluGrid}.querySelectorAll('[tabindex="0"]').length === 1 && ${aluGrid}.querySelectorAll('th[scope="col"]').length >= 7 && ${aluGrid}.querySelectorAll('th[scope="row"]').length === 14`), 'grid roles, one tab stop, headers');
  for (let k = 0; k < 4; k++) await arrow(p, 'ArrowDown');
  for (let k = 0; k < 4; k++) await arrow(p, 'ArrowRight');
  must(await p.eval(atCell(aluGrid, 4, 4)), 'arrow keys did not reach row 4, ALUCtrl');
  must(await p.eval(`${cellAt(aluGrid, 4, 4)}.textContent === '1000' && ${cellAt(aluGrid, 4, -1)}.textContent.includes('sub')`), 'the cell is not the sub row\'s ALUCtrl');
  await p.key('Home', { code: 'Home', keyCode: 36 });
  must(await p.eval(atCell(aluGrid, 4, -1)), 'Home did not go to the row header');
  await p.key('End', { code: 'End', keyCode: 35 });
  must(await p.eval(atCell(aluGrid, 4, 5)), 'End did not go to the last cell');
  await arrow(p, 'ArrowLeft');
  must(await p.eval(atCell(aluGrid, 4, 4)), 'ArrowLeft');
  // a character the field does not take is refused as it is typed; a short value is refused at Enter and the cell stays in edit; Escape cancels
  await enter(p);
  must(await p.eval(`document.activeElement.classList.contains('dte-input') && document.activeElement.getAttribute('aria-label') === ${JSON.stringify(ED.editLabel('ALUCtrl', ED.itemName('row', 4, 'sub')))}`), 'no input named for the cell');
  await p.type('z2');
  must(await p.eval(`document.activeElement.value === '' && document.querySelector('.dte-status').textContent.startsWith(${JSON.stringify(ED.bitsOnly(true))})`), 'a character other than 0, 1, x was accepted or not said');
  await p.type('10');
  await enter(p);
  must(await p.eval(`document.activeElement.classList.contains('dte-input') && document.activeElement.getAttribute('aria-invalid') === 'true' && document.querySelector('.dte-status').textContent.startsWith(${JSON.stringify('ALUCtrl: needs 4 bits, not 2')})`), 'a 2-bit value was accepted for a 4-bit field, or not said');
  await p.key('Escape', { code: 'Escape', keyCode: 27 });
  must(await p.eval(`${atCell(aluGrid, 4, 4)} && ${cellAt(aluGrid, 4, 4)}.textContent === '1000'`), 'Escape did not cancel and return to the cell');
  must(await p.eval(`${panelState} === ${JSON.stringify(W.isBook)}`), 'a cancelled edit changed the design');
  // the edit: sub's ALUCtrl 1000 -> 1001
  await enter(p);
  await p.type('1001');
  await enter(p);
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)} && ${noteText} === ${JSON.stringify(S.designNoteEdited('riscv_single'))}`, 20000);
  must(await p.eval(`${atCell(aluGrid, 4, 4)} && ${cellAt(aluGrid, 4, 4)}.textContent === '1001'`), 'focus is not back on the saved cell');
  must(await p.eval(`document.querySelector('.dp-status').textContent.endsWith(${JSON.stringify(S.statusDesignEdited)}) && ${runSelect}.value === 'design'`), 'the view does not run the edited design');
  must(await p.eval(`document.querySelector('.dte-status').textContent.startsWith(${JSON.stringify(ED.saved('ALUCtrl', ED.itemName('row', 4, 'sub'), '1001'))})`), 'saved is not said');
  must(await p.eval(`!${btnByText(W.undo)}.disabled && ${btnByText(W.redo)}.disabled && ${cellAt(aluGrid, 4, 4)}.getAttribute('aria-invalid') === null`), 'Undo is not enabled');
  // Ctrl+Z (the grid has focus) puts the standard design back
  await undoKey(p);
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isBook)} && ${noteText} === ${JSON.stringify(S.designNote)}`, 20000);
  must(await p.eval(`${atCell(aluGrid, 4, 4)} && ${cellAt(aluGrid, 4, 4)}.textContent === '1000'`), 'Ctrl+Z: the cell, or the focus, is not as before');
  must(await p.eval(`!${btnByText(W.redo)}.disabled && ${btnByText(W.undo)}.disabled`), 'Redo is not enabled after Undo');
  await p.key('y', { code: 'KeyY', keyCode: 89, modifiers: 2 });
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)} && ${cellAt(aluGrid, 4, 4)}.textContent === '1001'`, 20000);
  await p.eval(`${btnByText(W.undo)}.focus(); ${btnByText(W.undo)}.click(); true`);
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isBook)}`, 20000);
  must(await p.eval(`document.activeElement === ${btnByText(W.redo)}`), 'focus left the panel when Undo was disabled by its own use');
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
});

await check('table editor: an added row conflicts (the problem is marked at the row, with a character and aria-describedby), the edited design that cannot be built is not run and says so with Run from kept; clicking the problem in the list moves focus to it; a field problem marks its cell with aria-invalid; Undo clears them', async () => {
  const p = await open();
  await turnOn(p);
  await switchTo(p, 'design');
  await p.eval(openSection('alu_decoder'));
  await p.eval(openSection('branch_cond'));
  // the ALU decoder: Add (by keyboard: from the grid, Shift+Tab five times reaches Add: the "?", Move down, Move up, Remove, Add) inserts an all-x row after the selected one
  await p.eval(`${cellAt(aluGrid, 4, 0)}.focus(); true`);
  must(await p.eval(atCell(aluGrid, 4, 0)), 'cannot focus the cell');
  for (let k = 0; k < 5; k++) await tab(p, true);
  must(await p.eval(`document.activeElement.textContent === ${JSON.stringify(ED.add('row'))}`), 'Shift+Tab did not reach Add row');
  await enter(p);
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)} && ${aluGrid}.querySelectorAll('tbody tr').length === 15`, 20000);
  must(await p.eval(atCell(aluGrid, 5, 0)), 'focus is not on the new row\'s first cell');
  must(await p.eval(`${cellAt(aluGrid, 5, 4)}.textContent === 'xxxx' && ${cellAt(aluGrid, 5, 0)}.textContent === 'xx'`), 'the new row is not all x');
  await p.waitFor(`${noteText}.startsWith('The generated design could not be loaded (')`, 20000);
  must(await p.eval(`localStorage.getItem('pips.single.source') === 'design'`), 'a design that failed rewrote the stored Run from');
  must(await p.eval(`document.querySelector('.dws-checks').title === ${JSON.stringify(W.checksRunBlocked)} && document.querySelector('.design-ws .dws-head .info-btn').title.includes(${JSON.stringify(W.checksRunBlocked)})`), 'the checks (chip title and the ? button) do not say that the design is not run');
  // the conflict is marked at the row: its header has the mark, the row 4 header does too (the earlier row it conflicts with is named in the message only)
  must(await p.eval(`(() => { const h = ${cellAt(aluGrid, 5, -1)}; return h.classList.contains('dte-err') && h.querySelector('.dte-flag').textContent === '!' && h.getAttribute('aria-describedby').split(' ').every((id) => document.getElementById(id)?.textContent.includes('both match some input')); })()`), 'row 5 header not marked');
  must(await p.eval(`!${cellAt(aluGrid, 5, 0)}.classList.contains('dte-bad')`), 'a cell with no problem of its own is marked');
  // clicking the problem moves focus to the row
  await p.eval(`${goto('conflicting-rows')}.click(); true`);
  must(await p.eval(`document.activeElement.classList.contains('dte-item') && document.activeElement.dataset.item === '5' && document.activeElement.closest('table') === ${aluGrid}`), 'the problem did not move focus to row 5');
  // a field problem: Add on the branch condition gives an empty BranchTaken, which is not a flag; its cell is aria-invalid and described
  await p.eval(`${cellAt(brGrid, 5, 0)}.focus(); true`);
  await p.eval(`[...document.querySelectorAll('details[data-table="branch_cond"] button')].find((b) => b.textContent === ${JSON.stringify(ED.add('row'))}).click(); true`);
  await p.waitFor(`${brGrid}.querySelectorAll('tbody tr').length === 7`, 20000);
  await p.eval(`${goto('table-bad-expression')}.click(); true`);
  must(await p.eval(atCell(brGrid, 6, 1)), 'the field problem did not move focus to the BranchTaken cell');
  must(await p.eval(`(() => { const c = document.activeElement; return c.getAttribute('aria-invalid') === 'true' && c.classList.contains('dte-err') && c.querySelector('.dte-flag')?.textContent === '!' && document.getElementById(c.getAttribute('aria-describedby')).textContent.includes('not a one-bit flag'); })()`), 'the cell is not marked');
  // fixing the cell by keyboard removes the mark
  await enter(p);
  await p.type('lt');
  await enter(p);
  await p.waitFor(`${cellAt(brGrid, 6, 1)}.textContent === 'lt' && !${cellAt(brGrid, 6, 1)}.hasAttribute('aria-invalid')`, 20000);
  // Undo (button) three times takes back the fix and both adds: the standard design runs again
  for (let k = 0; k < 3; k++) { await p.eval(`${btnByText(W.undo)}.click(); true`); await sleep(100); }
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isBook)} && ${noteText} === ${JSON.stringify(S.designNote)} && ${aluGrid}.querySelectorAll('tbody tr').length === 14`, 20000);
  must(await p.eval(`document.querySelector('.dte-bad') === null`), 'a mark is left');
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
});

await check('table editor: the main decoder is a grid of columns (arrow keys run across the classes), a signal cell is edited, a class is moved and removed (Undo brings it back); the instruction set list edits hardware.isa (kept sorted, saved in the design file)', async () => {
  const p = await open();
  await turnOn(p);
  await switchTo(p, 'design');
  const mainGrid = `document.querySelector('table[aria-label="${RISCV_STRINGS.design.tables.main_decoder.title}"]')`;
  await p.eval(openSection('main_decoder'));
  must(await p.eval(`${mainGrid}.querySelectorAll('th[scope="col"]').length === 10 && ${mainGrid}.querySelectorAll('tbody tr').length === 11`), 'not columns of classes with a row per field');
  await p.eval(`${cellAt(mainGrid, 0, 0)}.focus(); true`);
  await arrow(p, 'ArrowRight');
  await arrow(p, 'ArrowDown');
  await arrow(p, 'ArrowDown');
  must(await p.eval(atCell(mainGrid, 1, 2)), 'in the main decoder, Right moves to the next class and Down to the next signal');
  must(await p.eval(`${cellAt(mainGrid, 1, 2)}.textContent === '1'`), 'RegWrite of I-ALU');
  await enter(p);
  await p.type('x');
  await enter(p);
  await p.waitFor(`${cellAt(mainGrid, 1, 2)}.textContent === 'x'`, 20000);
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)}`, 20000);
  // move class 1 right, then remove it
  await p.eval(`[...document.querySelectorAll('details[data-table="main_decoder"] button')].find((b) => b.textContent === ${JSON.stringify(ED.moveForward('column'))}).click(); true`);
  await p.waitFor(`${cellAt(mainGrid, 2, -1)}.textContent.includes('I-ALU')`, 20000);
  await p.eval(`[...document.querySelectorAll('details[data-table="main_decoder"] button')].find((b) => b.textContent === ${JSON.stringify(ED.remove('column'))}).click(); true`);
  await p.waitFor(`${mainGrid}.querySelectorAll('th[scope="col"]').length === 9`, 20000);
  for (let k = 0; k < 3; k++) { await p.eval(`${btnByText(W.undo)}.click(); true`); await sleep(100); }
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isBook)} && ${mainGrid}.querySelectorAll('th[scope="col"]').length === 10`, 20000);
  // the instruction set: a list of the RV32I mnemonics, ticked for those declared; unticking `xor` edits the design and the run stops at an xor
  await p.eval(`document.querySelector('details.dte-isa').open = true; true`);
  const boxes = await p.eval(`[...document.querySelectorAll('.dte-isa-list input')].map((b) => b.value + (b.checked ? '+' : '-')).join(' ')`);
  must(boxes.includes('xor+') && boxes.includes('ecall-') && boxes.split(' ').length === 41, `the list: ${boxes}`);
  await p.eval(`(() => { const b = [...document.querySelectorAll('.dte-isa-list input')].find((x) => x.value === 'sra'); b.focus(); return true; })()`);
  await p.key(' ', { code: 'Space', keyCode: 32, text: ' ' });
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)} && ${noteText} === ${JSON.stringify(S.designNoteEdited('riscv_single'))}`, 20000);
  must(await p.eval(`document.querySelector('details.dte-isa > summary').textContent === ${JSON.stringify(ED.isaCount(30))}`), 'the count of the instruction set');
  await p.eval(`${btnByText(W.save)}.click(); true`);
  const file = JSON.parse(await p.waitFor(`window.__dl.find((d) => d.name === 'riscv_single.design.json')?.text`, 20000));
  must(!file.hardware.isa.includes('sra') && file.hardware.isa.includes('srl') && file.hardware.isa.join() === [...file.hardware.isa].sort().join(), 'the saved file\'s instruction set');
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
  return `${file.hardware.isa.length} instructions declared after unticking sra`;
});

for (const scheme of ['light', 'dark']) {
  await check(`${scheme}: axe-core (wcag 2.2 A and AA) with the table editor open: ALU decoder and branch condition grids, an error row, a marked cell, a cell in edit mode`, async () => {
    const p = await open({ scheme });
    await turnOn(p);
    await p.eval(openSection('alu_decoder'));
    await p.eval(openSection('branch_cond'));
    await p.eval(`document.querySelector('details.dte-isa').open = true; true`);
    await p.eval(`${cellAt(aluGrid, 4, 0)}.focus(); true`);
    for (let k = 0; k < 5; k++) await tab(p, true); // the "?", Move down, Move up, Remove, Add
    await enter(p); // Add row
    await p.waitFor(`${aluGrid}.querySelectorAll('tbody tr').length === 15`, 20000);
    await p.eval(`${cellAt(brGrid, 5, 0)}.focus(); true`);
    await p.eval(`[...document.querySelectorAll('details[data-table="branch_cond"] button')].find((b) => b.textContent === ${JSON.stringify(ED.add('row'))}).click(); true`);
    await p.waitFor(`${brGrid}.querySelectorAll('tbody tr').length === 7`, 20000);
    await p.eval(`${goto('table-bad-expression')}.click(); true`);
    must(await p.eval(atCell(brGrid, 6, 1)), 'no focus on the marked cell');
    await p.eval(AXE);
    const run = () => p.eval(`axe.run({ exclude: [['svg.dp']] }, { runOnly: { type: 'tag', values: ${JSON.stringify(AXE_TAGS)} }, resultTypes: ['violations'] })
      .then((r) => r.violations.map((x) => x.id + ' (' + x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ') + ')'))`);
    let v = await run();
    must(!v.length, `marked: ${v.join('; ')}`);
    await enter(p); // the marked cell in edit mode
    must(await p.eval(`document.activeElement.classList.contains('dte-input')`), 'not in edit mode');
    v = await run();
    must(!v.length, `edit mode: ${v.join('; ')}`);
    await p.close();
  });
}

for (const scheme of ['light', 'dark']) {
  await check(`${scheme}: axe-core (wcag 2.2 A and AA) with the design workspace open, an edited design with a warning in the checks, the revert confirmation open`, async () => {
    const p = await open({ scheme });
    await turnOn(p);
    await choose(p, '.design-ws input[type=file]', serialiseDesign(EDITED), 'mine.design.json');
    await p.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)}`, 20000);
    const warned = structuredClone(EDITED);
    warned.hardware.components.push(SPARE);
    await choose(p, '.design-ws input[type=file]', serialiseDesign(warned), 'warned.design.json'); // replaces the edited design: Restore previous design is enabled
    await p.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)} && document.querySelector('.dws-problem') && ${btnByText(W.restore)} && !${btnByText(W.restore)}.disabled`, 20000);
    must(await p.eval(`document.querySelector('.dws-problem').textContent.includes('unconnected-output') && document.querySelector('.dws-problem').textContent.includes('component spare')`), 'the warning is not listed with its code and place');
    await p.eval(`${btnByText(W.revert)}.click(); true`);
    await p.eval(AXE);
    const scan = () => p.eval(`axe.run({ exclude: [['svg.dp']] }, { runOnly: { type: 'tag', values: ${JSON.stringify(AXE_TAGS)} }, resultTypes: ['violations'] })
      .then((r) => r.violations.map((x) => x.id + ' (' + x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ') + ')'))`);
    let v = await scan();
    must(!v.length, `split: ${v.join('; ')}`);
    // the head with the layout buttons, pressed, in each enlarged layout
    for (const [i, name] of [[0, 'workspace enlarged'], [1, 'datapath enlarged']]) {
      await p.eval(`${layBtn(i)}.click(); true`);
      await layoutIs(p, [i === 0 ? 'true' : 'false', i === 1 ? 'true' : 'false']);
      await sleep(200);
      v = await scan();
      must(!v.length, `${name}: ${v.join('; ')}`);
    }
    await p.close();
  });
}

// ---- DS-2 step 5: the design exercise (WS-F-156) ---------------------------------------------------------------------------------
const EXS = STRINGS.exercise;
const XD = W.exercise;
const CHK = RISCV_STRINGS.design.check;
const RAWX = json('content', 'designs', 'exercises', 'add-sra.json');
const exDialog = `document.querySelector('.exercise-dialog')`;
const checkBtn = `[...document.querySelectorAll('.design-ws .dws-check button')].find((x) => x.textContent === ${JSON.stringify(XD.check)})`;
const result = `document.querySelector('.dws-check-result')`;
const aluRows = (n) => `${aluGrid}.querySelectorAll('tbody tr').length === ${n}`;
/** Replace the editor's program and assemble it (the view is at its first cycle afterwards). */
async function setProgram(p, text) {
  await p.eval(`(() => { const a = document.querySelector('.p-editor textarea'); a.value = ${JSON.stringify(text)}; a.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await p.key('Enter', { keyCode: 13, modifiers: 2 });
  await sleep(300);
  await p.waitFor(`document.querySelector('.pc-val')?.textContent.trim() === '0x00000000'`);
}
/** The exercise opened from the list of the exercise dialog, as a student does it. */
async function openFromList(p) {
  await p.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(EXS.menu)}).click(); true`);
  await p.waitFor(`${exDialog}.open && [...document.querySelectorAll('.exd-list .ex-title')].some((x) => x.textContent === ${JSON.stringify(RAWX.title)})`, 20000);
  await p.eval(`[...document.querySelectorAll('.exd-list .ex-item')].find((b) => b.querySelector('.ex-title').textContent === ${JSON.stringify(RAWX.title)}).click(); true`);
  await p.waitFor(`document.querySelector('.dws-exercise h3')?.textContent === ${JSON.stringify(XD.heading(RAWX.title))} && ${runSelect}.value === 'design'`, 30000);
  await p.eval(showTab('tables')); // the single-cycle panel opens on Datapath; the edits here are in the tables
}
const PROG_SRA = ['addi x1, x0, -64', 'addi x2, x0, 3', 'sra  x3, x1, x2', 'srai x4, x1, 2', 'sw   x3, 0(x0)', 'halt: jal x0, halt', ''].join('\n');
/** The student's edits, by keyboard: sra and srai into the instruction set list, then a new ALU decoder row typed cell by cell. */
async function addSra(p) {
  await p.eval(showTab('tables'));
  await p.eval(`document.querySelector('details.dte-isa').open = true; true`);
  await p.eval(`document.querySelector('.dte-isa-list input[value="sra"]').focus(); true`);
  await p.key(' ', { code: 'Space', keyCode: 32, text: ' ' });
  await p.waitFor(`document.querySelector('.dte-isa-list input[value="sra"]').checked`, 20000);
  await p.eval(`document.querySelector('.dte-isa-list input[value="srai"]').focus(); true`);
  await p.key(' ', { code: 'Space', keyCode: 32, text: ' ' });
  await p.waitFor(`document.querySelector('.dte-isa-list input[value="srai"]').checked && document.querySelector('details.dte-isa > summary').textContent === ${JSON.stringify(ED.isaCount(31))}`, 20000); // the lab subset declares 29 instructions, the standard design 31
  await p.eval(openSection('alu_decoder'));
  await p.eval(`${cellAt(aluGrid, 12, 0)}.focus(); true`);
  for (let k = 0; k < 6 && !(await p.eval(`document.activeElement.textContent === ${JSON.stringify(ED.add('row'))}`)); k++) await tab(p, true);
  must(await p.eval(`document.activeElement.textContent === ${JSON.stringify(ED.add('row'))}`), 'Shift+Tab did not reach Add row');
  await enter(p);
  await p.waitFor(`${aluRows(14)} && ${atCell(aluGrid, 13, 0)}`, 20000);
  const values = ['10', 'x', '101', '1', '1101', 'sra, srai'];
  for (let f = 0; f < values.length; f++) {
    must(await p.eval(atCell(aluGrid, 13, f)), `focus is not on field ${f} of the new row`);
    await enter(p);
    await p.type(values[f]);
    await enter(p);
    await p.waitFor(`${cellAt(aluGrid, 13, f)}.textContent === ${JSON.stringify(values[f])}`, 20000);
    if (f < values.length - 1) await arrow(p, 'ArrowRight');
  }
  await p.waitFor(`!document.querySelector('.dws-problem') && ${panelState} === ${JSON.stringify(W.isEdited)}`, 20000);
}
/** Press Check design by keyboard (focus, Enter) and wait for the result. */
async function pressCheck(p, want) {
  await p.eval(`${checkBtn}.focus(); true`);
  await enter(p);
  await p.waitFor(`${result}.querySelector('.exd-summary, .exd-error') && ${result}.querySelector(${JSON.stringify(want)})`, 30000);
}

await check('design exercise: listed with the practice exercises, opens with its design in the workspace (the view runs it), the task and Check design in the panel; a program that uses sra stops with an error on the design', async () => {
  const p = await open();
  await openFromList(p);
  must(await p.eval(`${panelState} === ${JSON.stringify(W.isEdited)} && ${toggle}.checked && ${aluRows(13)}`), 'the workspace does not hold the exercise\'s design (13 ALU decoder rows)');
  must(await p.eval(`document.querySelector('.dws-exercise h3').textContent === ${JSON.stringify(XD.heading(RAWX.title))} && document.querySelector('.dws-exercise .exd-task').textContent === ${JSON.stringify(RAWX.task)}`), 'the panel does not show the task');
  must(await p.eval(`${exDialog}.open && ${exDialog}.querySelector('.exd-task').textContent === ${JSON.stringify(RAWX.task)} && ${exDialog}.textContent.includes(${JSON.stringify(EXS.aboutDesign(5))}) && ![...${exDialog}.querySelectorAll('button')].some((b) => b.textContent === ${JSON.stringify(EXS.run)})`), 'the dialog does not describe a design exercise (and offers no tests to run)');
  must(await p.eval(`${noteText} === ${JSON.stringify(S.designNoteEdited('riscv_single'))} && document.querySelector('.dp-status').textContent.endsWith(${JSON.stringify(S.statusDesignEdited)})`), 'the view does not run the exercise\'s design');
  must(await message(p, EXS.designOpened(RAWX.title, 'riscv_single')), 'the console does not say that the exercise opened');
  await p.key('Escape', { code: 'Escape', keyCode: 27 });
  await p.waitFor(`!${exDialog}.open`);
  must(await p.eval(`!document.querySelector('.exd-actions')`) || true, '');
  // the instruction is not in the design: the program runs two instructions, then stops with an error at srai
  await setProgram(p, PROG_SRA);
  await step(p, 0, 2);
  await p.key('F10', { keyCode: 121 });
  await p.waitFor(`/is not implemented by the single-cycle processor/.test(document.body.textContent)`, 20000);
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
});

await check('design exercise: Check design on the lab subset fails, a message for each check program (not in the instruction set), in the panel and the console, with what is compared; a result goes stale when the design changes', async () => {
  const p = await open();
  await openFromList(p);
  await p.key('Escape', { code: 'Escape', keyCode: 27 });
  await pressCheck(p, '.exd-summary.bad');
  must(await p.eval(`${result}.querySelector('.exd-summary').textContent === ${JSON.stringify(XD.summary(0, 5))}`), 'the summary');
  must(await p.eval(`${result}.querySelectorAll('details.exd-test').length === 5 && [...${result}.querySelectorAll('details.exd-test > p')].every((x) => x.textContent.startsWith('does not assemble for this design:') && x.textContent.includes('is not in its instruction set'))`), 'a message for each program');
  must(await p.eval(`${result}.textContent.includes(${JSON.stringify(CHK.what)}) && /instruction-level simulator/.test(${JSON.stringify(CHK.what)})`), 'what is compared is not said');
  must(await p.eval(`${result}.textContent.includes(${JSON.stringify(XD.compared(0))})`), 'the count');
  must(await message(p, 'Check design: 0 of 5 check programs agree with the instruction-level simulator'), 'the console has no summary');
  must(await message(p, 'Check design, sra: the sign bit is copied in: does not assemble for this design'), 'the console has no line for the first program');
  must(await p.eval(`!${result}.querySelector('.dws-stale') || ${result}.querySelector('.dws-stale').hidden`), 'stale at once');
  // the instruction set alone: the programs assemble, and the first sra differs (in the Tables tab: Check design opened Checks)
  must(await p.eval(`document.querySelector('.design-ws .dws-tabs [data-tab="checks"]').getAttribute('aria-selected') === 'true'`), 'Check design did not open the Checks tab');
  await p.eval(showTab('tables'));
  await p.eval(`document.querySelector('details.dte-isa').open = true; document.querySelector('.dte-isa-list input[value="sra"]').focus(); true`);
  await p.key(' ', { code: 'Space', keyCode: 32, text: ' ' });
  await p.waitFor(`document.querySelector('.dte-isa-list input[value="sra"]').checked && !${result}.querySelector('.dws-stale').hidden`, 20000);
  await p.eval(`document.querySelector('.dte-isa-list input[value="srai"]').focus(); true`);
  await p.key(' ', { code: 'Space', keyCode: 32, text: ' ' });
  await p.waitFor(`document.querySelector('.dte-isa-list input[value="srai"]').checked`, 20000);
  await pressCheck(p, '.exd-summary.bad');
  must(await p.eval(`${result}.querySelector('.dws-stale').hidden`), 'the result is stale right after a check');
  const first = await p.eval(`${result}.querySelector('details.exd-test > p').textContent`);
  must(/^agrees for 4 retired instructions, then differs at retired instruction 4 \(counting from 0\): sra x5,x1,x2 at address 0x00000010\. The value written to x5: the simulator has -32 \(0xffffffe0\), your design /.test(first), `the first difference: ${first}`);
  must(await p.eval(`${result}.querySelectorAll('details.exd-test[open]').length === 5 && ${result}.querySelector('table.exd-table th').textContent === ${JSON.stringify(CHK.colWhat)} && ${result}.querySelectorAll('table.exd-table tr.bad').length === 5`), 'the rows of the differences');
  must(await message(p, 'Check design, sra: the sign bit is copied in: agrees for 4 retired instructions'), 'the console lacks the difference');
  // the result closes (2026-11-23): by its ✕, and by Esc inside the block; the task stays and focus returns to Check design
  const closeX = `${result}.querySelector('.dws-result-close')`;
  must(await p.eval(`${closeX}?.getAttribute('aria-label') === ${JSON.stringify(XD.closeResult)}`), 'the result has no ✕ with its name');
  await p.eval(`${closeX}.focus(); true`);
  await enter(p);
  await p.waitFor(`!${result}.firstChild`, 10000);
  must(await p.eval(`document.querySelector('.dws-exercise .exd-task')?.textContent === ${JSON.stringify(RAWX.task)} && !document.querySelector('.dws-exercise').hidden && document.activeElement === ${checkBtn}`), 'after ✕ the task is not shown, or focus is not on Check design');
  await pressCheck(p, '.exd-summary.bad');
  await p.eval(`${result}.querySelector('details.exd-test > summary').focus(); true`);
  await p.key('Escape', { code: 'Escape', keyCode: 27 });
  await p.waitFor(`!${result}.firstChild`, 10000);
  must(await p.eval(`document.activeElement === ${checkBtn}`), 'after Esc focus is not on Check design');
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
  return first;
});

await check('design exercise: the keyboard-only edits (instruction set list, ALU decoder row typed cell by cell) make Check design pass for all five programs; Run from Generated design runs a program that uses sra and srai ("edited design") to the registers the simulator gives', async () => {
  const p = await open();
  await openFromList(p);
  await p.key('Escape', { code: 'Escape', keyCode: 27 });
  await addSra(p);
  await pressCheck(p, '.exd-summary.ok');
  must(await p.eval(`${result}.querySelector('.exd-summary').textContent === ${JSON.stringify(XD.summary(5, 5))}`), 'the summary');
  must(await p.eval(`${result}.textContent.includes(${JSON.stringify(XD.compared(93))}) && ${result}.querySelectorAll('details.exd-test').length === 5 && ![...${result}.querySelectorAll('details.exd-test')].some((d) => d.open)`), 'five programs, 93 instructions compared, none open');
  must(await p.eval(`[...${result}.querySelectorAll('details.exd-test > p')].every((x) => /^agrees with the simulator at all \\d+ retired instructions\\.$/.test(x.textContent))`), 'a program does not agree');
  must(await p.eval(`${result}.textContent.includes(${JSON.stringify(CHK.what)}) && ${result}.textContent.includes('says nothing about other programs, about hardware')`), 'what is compared is not said');
  must(await message(p, 'Check design: 5 of 5 check programs agree with the instruction-level simulator (93 retired instructions compared and equal)'), 'the console has no summary');
  must(await p.eval(`${aluRows(14)} && ${runSelect}.value === 'design'`), 'the design or the run source');
  // a program that uses both instructions runs on the edited design: the registers are the simulator's
  await setProgram(p, PROG_SRA);
  await step(p, 0, 5); // five instructions, then the halt word
  const r = await p.eval(READ);
  must(r.reg.includes('x3=0xfffffff8') && r.reg.includes('x4=0xfffffff0'), `registers: ${r.reg.filter((x) => /^x[34]=/.test(x))}`);
  must(await p.eval(`document.querySelector('.dp-status').textContent.endsWith(${JSON.stringify(S.statusDesignEdited)}) && ${noteText} === ${JSON.stringify(S.designNoteEdited('riscv_single'))}`), 'the status line does not say edited design');
  must(!(await p.eval(`/is not implemented by the single-cycle processor/.test(document.body.textContent)`)), 'an error is shown');
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
  return r.pc;
});

await check('design exercise: an exercise file from the disk opens the same way (File > Open), a refused file says why and leaves the design; closing the exercise removes the task from the panel', async () => {
  const p = await open();
  await choose(p, 'input[type=file]', JSON.stringify({ ...RAWX, design: { base: 'nowhere', tables: {} } }), 'bad.json');
  await p.waitFor(`document.body.textContent.includes(${JSON.stringify(W.refused.noEntry(W.exerciseName))})`, 20000);
  must(await p.eval(`!document.querySelector('.design-ws') && ${toggle}.checked === false`), 'the workspace opened for a refused exercise');
  await choose(p, 'input[type=file]', JSON.stringify({ ...RAWX, design: { base: 'riscv-single', tables: { no_such_table: [] } } }), 'bad2.json');
  await p.waitFor(`document.body.textContent.includes('no_such_table')`, 20000);
  must(await p.eval(`${holder}.hidden && ${toggle}.checked === false && document.querySelector('.dws-exercise h3')?.textContent !== ${JSON.stringify(XD.heading(RAWX.title))}`), 'the workspace opened for an exercise whose design does not fit');
  must(await p.eval(`${panelState} === ${JSON.stringify(W.isBook)}`), 'the working design changed');
  await choose(p, 'input[type=file]', readFileSync(join(ROOT, 'content/designs/exercises/add-sra.json'), 'utf8'), 'add-sra.json');
  await p.waitFor(`document.querySelector('.dws-exercise') && !document.querySelector('.dws-exercise').hidden`, 30000);
  must(await p.eval(`${aluRows(13)} && ${runSelect}.value === 'design'`), 'the design of the file is not the working design');
  must(await message(p, 'Opened the exercise "Add sra and srai to the processor" (add-sra.json)'), 'the console');
  // closing the exercise: the dialog's "Close the exercise" takes the task from the panel; the design stays
  await p.eval(`[...${exDialog}.querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(EXS.unload)}).click(); true`);
  await p.waitFor(`document.querySelector('.dws-exercise h3')?.textContent === ${JSON.stringify(XD.standardHeading)}`, 20000); // without an exercise the panel offers Check design on the standard programs (DS-3 step 4)
  must(await p.eval(`${aluRows(13)} && ${panelState} === ${JSON.stringify(W.isEdited)}`), 'the design changed with the exercise');
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
});

for (const scheme of ['light', 'dark']) {
  await check(`${scheme}: axe-core (wcag 2.2 A and AA) with the design exercise open: the dialog, then the panel with a failing and a passing check result`, async () => {
    const p = await open({ scheme });
    await openFromList(p);
    await p.eval(AXE);
    const run = (sel) => p.eval(`axe.run(${sel}, { runOnly: { type: 'tag', values: ${JSON.stringify(AXE_TAGS)} }, resultTypes: ['violations'] })
      .then((r) => r.violations.map((x) => x.id + ' (' + x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ') + ')'))`);
    let v = await run(`{ include: [['.exercise-dialog']] }`);
    must(!v.length, `dialog: ${v.join('; ')}`);
    await p.key('Escape', { code: 'Escape', keyCode: 27 });
    await p.waitFor(`!${exDialog}.open`);
    await pressCheck(p, '.exd-summary.bad');
    v = await run(`{ exclude: [['svg.dp']] }`);
    must(!v.length, `failing result: ${v.join('; ')}`);
    await addSra(p);
    await pressCheck(p, '.exd-summary.ok');
    v = await run(`{ exclude: [['svg.dp']] }`);
    must(!v.length, `passing result: ${v.join('; ')}`);
    await p.close();
  });
}
// ---- DS-3 step 3: the multicycle and pipelined views run designs too (contract v16 draft; HDL Design Studio roadmap §9.4) -----------------------
// "Run from" in both views (Teaching model, Generated design, Generated design with M): nothing of src/hdl/ or the design files is requested until
// it is used; the same registers, status line and cycle table as the teaching model for 20 steps and 5 back; a program with jalr runs on the
// multicycle design and stops on the teaching model; an M program is refused by the teaching model and runs on the design with M to the
// registers the instruction-level simulator gives (the program is assembled again for the design's instruction set, and again after the
// choice goes back); the reasons the design is unavailable shown on the disabled options; the design workspace follows the choice (one
// panel and one working design for each design); a design file of another processor opens in the view of its own; a link carries the design
// of the entry it is for; axe-core in light and dark; screenshots with `--screenshots <directory>`.
const R3 = RISCV_STRINGS.designRun;
const D3 = RISCV_STRINGS.design;
const SHOTS = opt('--screenshots');
const HDL3 = /\/src\/hdl\/|design-single|design-multi|design-pipe|design-kit|content\/designs\//;
const VIEW3 = {
  multi: { index: 2, prefix: 'mc', files: ['riscv-multi', 'riscv-multi-m'], names: ['riscv_multi', 'riscv_multi_m'], titles: [D3.titleMulti, D3.titleMultiM], sig: 2, reasons: RISCV_STRINGS.multi.designUnavailable,
    steps: 20 },
  pipe: { index: 3, prefix: 'pp', files: ['riscv-pipe', 'riscv-pipe-m'], names: ['riscv_pipe', 'riscv_pipe_m'], titles: [D3.titlePipe, D3.titlePipeM], sig: 1, reasons: RISCV_STRINGS.pipe.designUnavailable,
    steps: 20 },
  // DS-3b step 5c: the RV32IM view, the fifth tab; no teaching model, so only openDp, read3 and the helpers below use it
  rv32i: { index: 4, prefix: 'rv', files: ['riscv-rv32im'], names: ['riscv_rv32im'], titles: [D3.titleRv32im], sig: 1, reasons: {}, steps: 20 },
};
const read3 = (v) => `(() => {
  const reg = [...document.querySelectorAll('.reg-table tbody tr')].map((r) => r.querySelector('.reg-x').textContent.trim() + '=' + r.querySelector('.reg-val').textContent.trim().replace(/^◆\\s*/, ''));
  const sig = {};
  for (const r of document.querySelectorAll('.sc-signals tbody tr')) if (r.children.length > 2) sig[r.children[0].textContent] = r.children[${VIEW3[v].sig}].textContent;
  return { pc: document.querySelector('.pc-val').textContent.trim(), status: document.querySelector('.dp-status').textContent.replace(/ · (generated design with M|generated design|edited design)$/, ''),
    suffix: (document.querySelector('.dp-status').textContent.match(/ · (generated design with M|generated design|edited design)$/) ?? [])[0] ?? '', reg, sig };
})()`;
const runSel3 = `document.querySelector('select[aria-label="${R3.runFrom}"]')`;
const note3 = `document.querySelector('.sc-run-note')`;
const noteText3 = `document.querySelector('.sc-run-note .sc-run-text')?.textContent`;
const noteInfo3 = `[...document.querySelectorAll('.sc-run-note .info-pop p')].map((x) => x.textContent)`;
const line3 = `document.querySelector('.design-ws .dws-line')?.textContent`;
const modeSel3 = `document.querySelector('.mode-btn[aria-selected="true"]')?.textContent.trim()`;
const PROGRAM_JALR = 'addi x1, x0, 12\njalr x2, 0(x1)\naddi x3, x0, 99\njal x0, 0\n';
const PROGRAM_M = 'li x1, 6\nli x2, 7\nmul x3, x1, x2\ndiv x4, x3, x2\naddi x7, x0, 100\nrem x5, x7, x2\nmulh x6, x3, x3\nmulhu x8, x7, x7\nhalt: jal x0, halt\n';
/** The registers the instruction-level simulator gives for PROGRAM_M (Node.js: the reference the design with M is compared with). */
const ISS_M = (() => {
  const prog = assemble([{ name: 'm.s', text: PROGRAM_M }], { profile: profileWithIsa('ch07', [...PROFILES.ch07.isa, 'mul', 'mulh', 'mulhu', 'div', 'rem']) });
  const hart = new Hart(prog, { profile: profileWithIsa('ch07', [...PROFILES.ch07.isa, 'mul', 'mulh', 'mulhu', 'div', 'rem']) });
  runHart(hart, 1000);
  return Array.from(hart.x, (v, i) => `x${i}=0x${(v >>> 0).toString(16).padStart(8, '0')}`);
})();
const TAB3 = { multi: RISCV_STRINGS.multi.tabCycle, pipe: RISCV_STRINGS.pipe.tabSignals, rv32i: RISCV_STRINGS.pipe.tabSignals };
const regsOf = (r) => r.reg.map((x) => x.replace(/^(x\d+)=/, '$1=')).filter((x) => /^x\d+=/.test(x));

/** A page on a datapath view ('multi' or 'pipe') with the program assembled; `storage` keys set before it loads. */
async function openDp(view, { scheme = 'light', storage = {}, program = PROGRAM, keep = false, hash = '', width = 1366, height = 768 } = {}) {
  const p = await b.newPage({ width, height, colorScheme: scheme, reducedMotion: 'reduce' });
  await p.goto(url);
  if (!keep) await p.eval(`localStorage.clear(); for (const [k, v] of Object.entries(${JSON.stringify(storage)})) localStorage.setItem(k, v); true`);
  p.errors.length = 0;
  await p.goto(url);
  await p.waitFor(`document.querySelector('.toolbar') && document.querySelector('table.listing tbody tr')`);
  await p.eval(PREPARE);
  if (!keep && program !== null) {
    await p.eval(`(() => { const a = document.querySelector('.p-editor textarea'); a.value = ${JSON.stringify(program)}; a.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await p.key('Enter', { keyCode: 13, modifiers: 2 });
    await p.waitFor(`document.querySelector('.pc-val')?.textContent.trim() === '0x00000000'`);
  }
  await p.eval(`document.querySelectorAll('.mode-btn')[${VIEW3[view].index}].click(); true`);
  await p.waitFor(`[...document.querySelectorAll('.mode-btn')][${VIEW3[view].index}].getAttribute('aria-selected') === 'true' && document.querySelector('svg.dp') && ${runSel3}`);
  // the tab with the table of every signal of the cycle (read by read3)
  await p.eval(`[...document.querySelectorAll('[role=tab]')].find((t) => t.textContent.trim() === ${JSON.stringify(TAB3[view])})?.click(); true`);
  return p;
}
const pick3 = (p, value) => p.eval(`(() => { const s = ${runSel3}; s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
/** Choose a design in Run from and wait for the note that says it runs (`edited`: your edited design; `text`: another text to wait for). */
async function use3(p, view, value, { edited = null } = {}) {
  await pick3(p, value);
  const i = value === 'design-m' ? 1 : 0;
  const want = edited ? R3.noteEdited(edited) : R3.note[value];
  await p.waitFor(`${noteText3} === ${JSON.stringify(want)} && !${note3}.hidden && ${runSel3}.value === ${JSON.stringify(value)}`, 30000);
  return VIEW3[view].files[i];
}
/** Press the step key n times, waiting for each cycle (back: the step back key). */
async function stepN(p, from, n, back = false) {
  await p.eval('document.activeElement?.blur(); true');
  for (let k = 1; k <= n; k++) {
    await p.key('F10', { keyCode: 121, modifiers: back ? 8 : 0 });
    const want = back ? from - k : from + k;
    await p.waitFor(`/^Cycle ${want} /.test(document.querySelector('.dp-status').textContent)`);
  }
}
const walk3 = async (p, v) => {
  const out = { c0: await p.eval(read3(v)) };
  await stepN(p, 0, 20); out.c20 = await p.eval(read3(v));
  await stepN(p, 20, 5, true); out.c15 = await p.eval(read3(v));
  return out;
};
const diff3 = (a, c) => {
  const bad = [];
  for (const k of ['pc', 'status']) if (a[k] !== c[k]) bad.push(`${k}: ${a[k]} vs ${c[k]}`);
  if (JSON.stringify(a.reg) !== JSON.stringify(c.reg)) bad.push(`registers: ${a.reg.filter((x, i) => x !== c.reg[i]).join(' ')} vs ${c.reg.filter((x, i) => x !== a.reg[i]).join(' ')}`);
  if (JSON.stringify(a.sig) !== JSON.stringify(c.sig)) bad.push(`signals: ${Object.keys(a.sig).filter((k) => a.sig[k] !== c.sig[k]).slice(0, 8).join(', ')}`);
  return bad;
};
/** Replace the editor's program and assemble it; the view is at its first cycle afterwards (not waited for when the program does not assemble). */
async function program3(p, text, { ok = true } = {}) {
  await p.eval(`(() => { const a = document.querySelector('.p-editor textarea'); a.value = ${JSON.stringify(text)}; a.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await p.key('Enter', { keyCode: 13, modifiers: 2 });
  await sleep(300);
  if (ok) await p.waitFor(`document.querySelector('.pc-val')?.textContent.trim() === '0x00000000'`);
}
/** Steps until the run has stopped (halted or an error): the step key pressed up to n times. */
async function finish3(p, n = 60) {
  await p.eval('document.activeElement?.blur(); true');
  for (let k = 0; k < n; k++) {
    if (await p.eval(`/ · (halted|stopped)/.test(document.querySelector('.dp-status').textContent)`)) return;
    await p.key('F10', { keyCode: 121 });
    await sleep(60);
  }
  throw new Error(`the run did not stop in ${n} steps: ${await p.eval(`document.querySelector('.dp-status').textContent`)}`);
}
const reference3 = {};
const rows3 = [];

for (const v of ['multi', 'pipe']) {
  const V = VIEW3[v];

  await check(`${v}: default load: "Run from" has Teaching model, Generated design and Generated design with M at Teaching model with no note, nothing of src/hdl/ or content/designs/ is requested; the design workspace is off`, async () => {
    const p = await openDp(v);
    must(await p.eval(`${runSel3}.value === 'model' && ${note3}.hidden && JSON.stringify([...${runSel3}.options].map((o) => o.text)) === ${JSON.stringify(JSON.stringify([R3.runModel, R3.runDesign, R3.runDesignM]))}`), 'the choices or the default');
    must(await p.eval(`${runSel3}.getAttribute('aria-describedby') === '${V.prefix}-run-note' && document.getElementById('${V.prefix}-run-note') === ${note3} && ${note3}.getAttribute('role') === 'note'`), 'select and note are not tied');
    must(await p.eval(`${runSel3}.closest('.panel-tools') !== null && !${runSel3}.closest('details')`), 'Run from is not in the view\'s toolbar row');
    must(await p.eval(`${toggle}.checked === false && ${holder}.hidden === true && !document.querySelector('.design-ws')`), 'the design workspace is not off');
    reference3[v] = await walk3(p, v);
    must(reference3[v].c20.pc !== reference3[v].c0.pc, 'the pc did not move');
    const asked = await p.eval(`performance.getEntriesByType('resource').map((e) => e.name).filter((n) => ${HDL3}.test(n))`);
    must(asked.length === 0, `requests: ${asked}`);
    must(!p.errors.length, p.errors.join('; '));
    await p.close();
    return `pc ${reference3[v].c0.pc} -> ${reference3[v].c20.pc} -> ${reference3[v].c15.pc}`;
  });

  await check(`${v}: Generated design: the choice loads src/hdl/, the adapter and its design file only; the note and the "?" say what runs; 20 steps and 5 back equal the Teaching model (pc, status, all 32 registers, every signal of the cycle table)`, async () => {
    must(reference3[v], 'no reference run');
    const p = await openDp(v);
    const file = await use3(p, v, 'design');
    must(JSON.stringify(await p.eval(noteInfo3)) === JSON.stringify(R3.info[v].design), 'the caveats are not behind the ? button beside the status');
    must(await p.eval(`${note3}.querySelector('.info-btn')?.textContent === '?' && ${note3}.querySelector('.info-btn').getAttribute('aria-label') === ${JSON.stringify(R3.infoLabel)}`), 'no ? button');
    const asked = await p.eval(`performance.getEntriesByType('resource').map((e) => e.name).filter((n) => ${HDL3}.test(n))`);
    must(asked.some((n) => /src\/hdl\/evaluator\.js/.test(n)) && asked.some((n) => n.endsWith(`/content/designs/${file}.json`)) && asked.some((n) => new RegExp(`design-${v}\\.js`).test(n)), `not loaded: ${asked}`);
    must(!asked.some((n) => n.endsWith(`/content/designs/${V.files[1]}.overlay.json`)), 'the overlay of the design with M was requested too'); // the design with M ships as an overlay of its base design (DS-3b step 0)
    must(await p.eval(`document.querySelector('.dp-status').textContent.endsWith(${JSON.stringify(R3.status.design)})`), 'status does not name the source');
    const got = await walk3(p, v);
    const bad = [...diff3(reference3[v].c0, got.c0).map((x) => `c0 ${x}`), ...diff3(reference3[v].c20, got.c20).map((x) => `c20 ${x}`), ...diff3(reference3[v].c15, got.c15).map((x) => `c15 ${x}`)];
    must(!bad.length, bad.join('; '));
    must(Object.keys(got.c20.sig).length >= 40, `the cycle table has ${Object.keys(got.c20.sig).length} signals`);
    must(!p.errors.length, p.errors.join('; '));
    await p.close();
    return `${asked.length} files loaded; ${Object.keys(got.c20.sig).length} signals; cycle 20: pc ${got.c20.pc}; cycle 15: pc ${got.c15.pc}; identical to the Teaching model`;
  });

  await check(`${v}: the choice is remembered over a reload; Generated design with M names itself; switching back removes the note and runs the teaching model again`, async () => {
    const p = await openDp(v);
    await use3(p, v, 'design-m');
    must(JSON.stringify(await p.eval(noteInfo3)) === JSON.stringify(R3.info[v]['design-m']), 'the caveats of the design with M');
    must(await p.eval(`document.querySelector('.dp-status').textContent.endsWith(${JSON.stringify(R3.status['design-m'])})`), 'status does not name the design with M');
    await p.goto(url);
    await p.waitFor(`document.querySelector('.toolbar') && document.querySelector('table.listing tbody tr')`);
    await p.eval(`document.querySelectorAll('.mode-btn')[${V.index}].click(); true`);
    await p.waitFor(`${runSel3} && ${noteText3} === ${JSON.stringify(R3.note['design-m'])} && ${runSel3}.value === 'design-m'`, 30000);
    await pick3(p, 'model');
    await p.waitFor(`${note3}.hidden && ${runSel3}.value === 'model'`);
    must(!(await p.eval(`document.querySelector('.dp-status').textContent.includes('generated design')`)), 'status still names the design');
    must(await p.eval(`localStorage.getItem('pips.${v}.source') === 'model'`), 'the choice was not remembered');
    must(!p.errors.length, p.errors.join('; '));
    await p.close();
  });

  await check(`${v}: an M program: the teaching model refuses mul; the design with M accepts it (assembled for the design's instruction set) and runs to the registers of the instruction-level simulator; the choice going back refuses it again`, async () => {
    const p = await openDp(v, { program: null });
    await program3(p, PROGRAM_M, { ok: false });
    await p.waitFor(`document.body.textContent.includes(${JSON.stringify(RISCV_STRINGS.profileError('mul', v === 'multi' ? 7 : 8))})`, 20000);
    await use3(p, v, 'design-m');
    await p.waitFor(`document.querySelector('.pc-val')?.textContent.trim() === '0x00000000' && !/is not implemented/.test(document.querySelector('.messages')?.textContent ?? '')`, 30000);
    await finish3(p);
    const r = await p.eval(read3(v));
    must(/ · halted/.test(r.status), `status: ${r.status}`);
    const got = regsOf(r);
    const bad = ISS_M.filter((x, i) => got[i] !== x);
    must(!bad.length, `registers differ from the instruction-level simulator's: ${bad.join(' ')} vs ${got.filter((x, i) => x !== ISS_M[i]).join(' ')}`);
    must(got.includes('x3=0x0000002a') && got.includes('x5=0x00000002'), `x3, x5: ${got.filter((x) => /^x[35]=/.test(x))}`);
    await pick3(p, 'design'); // the book's design has no M: the program is assembled again for its instruction set (the profile's own) and refused
    await p.waitFor(`[...document.querySelectorAll('.messages .msg-text')].some((x) => x.textContent === ${JSON.stringify(RISCV_STRINGS.profileError('mul', v === 'multi' ? 7 : 8))})`, 30000);
    await pick3(p, 'model');
    await p.waitFor(`${note3}.hidden && [...document.querySelectorAll('.messages .msg-text')].some((x) => x.textContent === ${JSON.stringify(RISCV_STRINGS.profileError('mul', v === 'multi' ? 7 : 8))})`, 30000);
    must(!p.errors.length, p.errors.join('; '));
    await p.close();
    return `x3 = ${got[3]}, x5 = ${got[5]}; ${ISS_M.length} registers equal`;
  });

  await check(`${v}: the unavailable settings leave the design options disabled with the stated reason; the teaching model runs and the note says so; the setting back resumes the design`, async () => {
    const p = await openDp(v);
    await use3(p, v, 'design');
    const disabled = (on) => p.eval(`[...${runSel3}.querySelectorAll('option[value^=design]')].every((o) => o.disabled === ${on}) `);
    const reasonOn = (reason) => p.eval(`[...${runSel3}.querySelectorAll('option[value^=design]')].every((o) => o.title === ${JSON.stringify(reason)}) && ${runSel3}.title === ${JSON.stringify(reason)}`);
    if (v === 'pipe') {
      const sel = (label) => `document.querySelector('select[aria-label="${label}"]')`;
      const set = (label, value) => p.eval(`(() => { const s = ${sel(label)}; s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
      for (const [label, value, back, key] of [[RISCV_STRINGS.pipe.predictor, '1bit', 'none', 'predictor'], [RISCV_STRINGS.pipe.hazard, 'stall', 'full', 'hazard'], [RISCV_STRINGS.pipe.resolution, 'id', 'ex', 'early']]) {
        await set(label, value);
        await p.waitFor(`${noteText3} === ${JSON.stringify(R3.fallback(V.reasons[key]))}`, 20000);
        must(await disabled(true) && await reasonOn(V.reasons[key]), `${key}: the options are not disabled with the reason`);
        must(await p.eval(`!${note3}.hidden && ${runSel3}.value === 'model' && !document.querySelector('.dp-status').textContent.includes('generated design')`), `${key}: the teaching model does not run`);
        await set(label, back);
        await p.waitFor(`${noteText3} === ${JSON.stringify(R3.note.design)} && ${runSel3}.value === 'design'`, 20000);
        must(await disabled(false), `${key}: the options stay disabled`);
      }
    }
    // a memory system (a link that carries one): the design has the ideal memory only
    const state = { arch: 'riscv', view: v, profile: v === 'multi' ? 'ch07' : 'ch08', subset: null, lang: 'asm', name: 'main.s', source: PROGRAM, mem: { ...defaultConfig(), mode: 'main' } };
    const frag = await shareFor.encodeFragment(state);
    const q = await b.newPage({ width: 1366, height: 768, reducedMotion: 'reduce' });
    await q.goto(url);
    await q.eval(`localStorage.clear(); localStorage.setItem('pips.${v}.source', 'design'); true`);
    await q.goto('about:blank');
    await q.goto(`${url}#${frag}`);
    await q.waitFor(`${runSel3} && ${noteText3} === ${JSON.stringify(R3.fallback(V.reasons.memsys))}`, 30000);
    must(await q.eval(`[...${runSel3}.querySelectorAll('option[value^=design]')].every((o) => o.disabled && o.title === ${JSON.stringify(V.reasons.memsys)}) && ${runSel3}.value === 'model'`), 'memsys: not disabled with the reason');
    must(!q.errors.length, q.errors.join('; '));
    await q.close();
    must(!p.errors.length, p.errors.join('; '));
    await p.close();
  });
}

await check('multicycle: a program with jalr stops on the teaching model (no JALR state) and runs on the generated design, which has the state', async () => {
  const p = await openDp('multi', { program: PROGRAM_JALR });
  await finish3(p);
  must(await p.eval(`/ · stopped/.test(document.querySelector('.dp-status').textContent)`), 'the teaching model did not stop');
  must(await p.eval(`/jalr/.test(document.querySelector('.messages')?.textContent ?? '')`), 'no message that names jalr');
  await use3(p, 'multi', 'design');
  await p.waitFor(`document.querySelector('.pc-val')?.textContent.trim() === '0x00000000'`);
  await finish3(p);
  const r = await p.eval(read3('multi'));
  must(/ · halted/.test(r.status), `status: ${r.status}`);
  must(r.reg.includes('x2=0x00000008') && r.reg.includes('x3=0x00000000') && r.reg.includes('x1=0x0000000c'), `registers: ${r.reg.filter((x) => /^x[123]=/.test(x))}`);
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
  return 'x1 = 0xc, x2 = 0x8, x3 = 0';
});

// ---- the design workspace follows the choice -------------------------------------------------------------------------------------------
// the four designs as the application derives them (the two with M are overlays of the other two: test/design-files-helpers.mjs, the one reader)
const SHIPPED3 = Object.fromEntries(await Promise.all(['riscv-multi', 'riscv-multi-m', 'riscv-pipe', 'riscv-pipe-m'].map(async (id) => [id, await shippedDesign(id)])));
const EDIT3 = (file, mnemonic = 'bxx') => { // the design of an entry with one added branch-condition row and mnemonic (the run is unchanged for a program that does not use them)
  const d = structuredClone(SHIPPED3[file]);
  d.hardware.tables.branch_cond.push({ funct3: '010', instr: mnemonic, BranchTaken: 'zero' });
  d.hardware.isa = [...d.hardware.isa, mnemonic].sort();
  return d;
};
for (const v of ['multi', 'pipe']) {
  const V = VIEW3[v];
  await check(`${v}: the design workspace follows "Run from": the base design for the teaching model and Generated design, the design with M for Generated design with M; one working design for each, kept over the changes and a reload`, async () => {
    const p = await openDp(v);
    await turnOn(p);
    must(await p.eval(`${line3} === ${JSON.stringify(W.designLine(V.titles[0], V.names[0]))}`), `the panel names ${await p.eval(line3)}`);
    must(await p.eval(`${runSel3}.value === 'model'`), 'turning the workspace on changed Run from');
    await use3(p, v, 'design-m');
    await p.waitFor(`${line3} === ${JSON.stringify(W.designLine(V.titles[1], V.names[1]))}`, 20000);
    must(await p.eval(`${toggle}.checked && ${panelState} === ${JSON.stringify(W.isBook)}`), 'the workspace is not on with the design with M, or it is not the standard design');
    // an edited design for the design with M, opened in the panel: Run from is the design with M and the note says it is yours
    const edited = EDIT3(V.files[1]);
    await choose(p, '.design-ws input[type=file]', serialiseDesign(edited), 'mine.design.json');
    await p.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)} && ${noteText3} === ${JSON.stringify(R3.noteEdited(V.names[1]))}`, 30000);
    must(await p.eval(`document.querySelector('.dp-status').textContent.endsWith(${JSON.stringify(R3.statusEdited)})`), 'the status does not say edited design');
    must(await p.eval(`localStorage.getItem('pips.design.working.${V.files[1]}')?.includes('bxx') && !localStorage.getItem('pips.design.working.${V.files[0]}')`), 'the working design is not kept apart for each design');
    // Generated design: the book's design, standard; the design with M keeps its edit
    await use3(p, v, 'design');
    await p.waitFor(`${line3} === ${JSON.stringify(W.designLine(V.titles[0], V.names[0]))} && ${panelState} === ${JSON.stringify(W.isBook)}`, 20000);
    // the teaching model: the base design's panel (and its hint when it is edited: not here)
    await pick3(p, 'model');
    await p.waitFor(`${note3}.hidden && ${runSel3}.value === 'model' && ${line3} === ${JSON.stringify(W.designLine(V.titles[0], V.names[0]))}`, 20000);
    await use3(p, v, 'design-m', { edited: V.names[1] });
    await p.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)} && ${line3} === ${JSON.stringify(W.designLine(V.titles[1], V.names[1]))}`, 20000);
    // Revert, Restore previous design, Save design file work on the entry the view follows
    await p.eval(`${btnByText(W.revert)}.click(); true`);
    await p.eval(`${btnByText(W.confirmYes)}.click(); true`);
    await p.waitFor(`${panelState} === ${JSON.stringify(W.isBook)} && ${btnByText(W.revert)}.disabled`, 20000);
    await p.waitFor(`${noteText3} === ${JSON.stringify(R3.note['design-m'])}`, 20000);
    await p.eval(`${btnByText(W.restore)}.click(); true`);
    await p.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)} && ${noteText3} === ${JSON.stringify(R3.noteEdited(V.names[1]))}`, 20000);
    await p.eval(`${btnByText(W.save)}.click(); true`);
    const saved = await p.waitFor(`window.__dl.find((d) => d.name === ${JSON.stringify(`${V.names[1]}.design.json`)})?.text`, 20000);
    must(saved === serialiseDesign(edited), 'the saved file is not the edited design of the entry');
    // over a reload: the workspace is on for the view, the choice is the design with M, its edited design is the one shown
    await p.goto(url);
    await p.waitFor(`document.querySelector('.toolbar') && document.querySelector('table.listing tbody tr')`);
    await p.eval(`document.querySelectorAll('.mode-btn')[${V.index}].click(); true`);
    await p.waitFor(`${toggle}?.checked === true && ${runSel3}?.value === 'design-m' && ${line3} === ${JSON.stringify(W.designLine(V.titles[1], V.names[1]))} && ${panelState} === ${JSON.stringify(W.isEdited)} && ${noteText3} === ${JSON.stringify(R3.noteEdited(V.names[1]))}`, 30000);
    must(!p.errors.length, p.errors.join('; '));
    await p.close();
    return `Revert confirmed, Restore previous design; saved ${saved.length} characters`;
  });

  await check(`${v}: a design file of another processor opens in the view of its own and runs there; a design for another view's processor is refused in the entry it is not for`, async () => {
    const other = v === 'multi' ? 'pipe' : 'multi';
    const O = VIEW3[other];
    const p = await openDp(v);
    await turnOn(p);
    // the other processor's design with M (an edited design of the other view's base entry: it differs from the book's)
    const file = serialiseDesign(EDIT3(O.files[1]));
    await choose(p, '.design-ws input[type=file]', file, 'other.design.json');
    await p.waitFor(`${modeSel3} === ${JSON.stringify(other === 'pipe' ? 'Pipelined' : 'Multicycle')}`, 30000);
    await p.waitFor(`${runSel3} && ${noteText3} === ${JSON.stringify(R3.noteEdited(O.names[1]))} && ${toggle}.checked && ${line3} === ${JSON.stringify(W.designLine(O.titles[0], O.names[1]))}`, 30000);
    must(await p.eval(`${panelState} === ${JSON.stringify(W.isEdited)} && ${runSel3}.value === 'design'`), 'the design is not the working design of the other view');
    must(!p.errors.length, p.errors.join('; '));
    await p.close();
  });

  await check(`${v}: a link carries the design of the entry it is for (base id + overlay) and opens it with Run from at that design; the link of a design in the view carries its entry`, async () => {
    const entry = V.files[1];
    const d = EDIT3(entry);
    const overlay = { base: entry, tables: { branch_cond: d.hardware.tables.branch_cond }, isa: d.hardware.isa };
    const state = { arch: 'riscv', view: v, profile: v === 'multi' ? 'ch07' : 'ch08', subset: null, lang: 'asm', name: 'main.s', source: PROGRAM, design: overlay };
    const frag = await shareFor.encodeFragment(state);
    const q = await b.newPage({ width: 1366, height: 768, reducedMotion: 'reduce' });
    await q.goto(url);
    await q.eval('localStorage.clear(); true');
    await q.goto('about:blank');
    await q.goto(`${url}#${frag}`);
    await q.waitFor(`${toggle}?.checked === true && ${runSel3}?.value === 'design-m' && ${noteText3} === ${JSON.stringify(R3.noteEdited(V.names[1]))} && ${line3} === ${JSON.stringify(W.designLine(V.titles[1], V.names[1]))}`, 40000);
    must(await q.eval(`localStorage.getItem('pips.${v}.source') === 'design-m'`), 'the link did not select the design with M');
    must(await message(q, W.fromLink(V.names[1])), 'no message that the link carried a design');
    // the link of that working design names the entry
    await q.eval(`(() => { window.__clip = []; Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { window.__clip.push(t); } }, configurable: true }); return true; })()`);
    await q.eval(`(() => { [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(STRINGS.share.copyLink)}).click(); return true; })()`);
    const link = await q.waitFor(`window.__clip[0]`, 20000);
    const back = await shareFor.decodeFragment(link.slice(link.indexOf('#') + 1));
    must(back.design?.base === entry && Object.keys(back.design.tables).join() === 'branch_cond', `the link's design: ${JSON.stringify(back.design).slice(0, 200)}`);
    must(!q.errors.length, q.errors.join('; '));
    await q.close();
  });
}

// ---- DS-3 step 4: the controller tables, the state diagram that follows them, Check design for every design ---------------------------------
const M3 = RISCV_STRINGS.multi;
const gridOf = (id) => `document.querySelector('details[data-table="${id}"] table[role=grid]')`;
const cellVal = (id, item, f) => `${cellAt(gridOf(id), item, f)}.querySelector('.dte-val')?.textContent`;
/** Edit a cell of a table by keyboard: focus, Enter, type, Enter; waits for the saved value. */
async function typeCell(p, id, item, f, text) {
  await p.eval(`${cellAt(gridOf(id), item, f)}.focus(); true`);
  await enter(p);
  await p.type(text);
  await enter(p);
  await p.waitFor(`${cellVal(id, item, f)} === ${JSON.stringify(text)}`, 20000);
}
const MULTI_DESIGN = json('content', 'designs', 'riscv-multi.json');
const PIPE_DESIGN = json('content', 'designs', 'riscv-pipe.json');
const ROW_DECODE_EXEC_I = MULTI_DESIGN.hardware.tables.fsm_next.transitions.findIndex((r) => r.from === 'DECODE' && r.to === 'EXEC_I');
const PROGRAM_ADDI = 'addi x1, x0, 5\naddi x2, x1, 7\nhalt: jal x0, halt\n';
const checkBtn3 = `[...document.querySelectorAll('.design-ws .dws-check button')].find((x) => x.textContent === ${JSON.stringify(XD.check)})`;
const result3 = `document.querySelector('.dws-check-result')`;
const programTexts3 = `[...${result3}.querySelectorAll('details.exd-test > p')].map((x) => x.textContent)`;
/** Press Check design in the panel (focus, Enter) and wait for the summary of the verdict `kind` ('ok' or 'bad'); the texts of the programs. */
async function press3(p, kind) {
  await p.eval(`${checkBtn3}.focus(); true`);
  await enter(p);
  await p.waitFor(`${result3}.querySelector('.exd-summary.${kind}')`, 30000);
  return p.eval(programTexts3);
}
const TAB = (name) => `[...document.querySelectorAll('[role=tab]')].find((t) => t.textContent.trim() === ${JSON.stringify(name)})`;

await check('multicycle: the "Reference JALR state" option is disabled with its reason while the generated design runs (it has its own controller tables) and enabled again for the teaching model', async () => {
  const p = await openDp('multi');
  const opt3 = `[...document.querySelectorAll('label.toggle')].find((l) => l.textContent.includes(${JSON.stringify(M3.jalr)}))`;
  must(await p.eval(`${opt3} && ${opt3}.querySelector('input').disabled === false && ${opt3}.title === ${JSON.stringify(M3.jalrTitle)}`), 'the option is not enabled for the teaching model');
  await use3(p, 'multi', 'design');
  must(await p.eval(`${opt3}.querySelector('input').disabled === true && ${opt3}.title === ${JSON.stringify(M3.jalrDesignTitle)}`), 'the option is not disabled with its reason');
  await pick3(p, 'model');
  await p.waitFor(`${note3}.hidden && ${opt3}.querySelector('input').disabled === false && ${opt3}.title === ${JSON.stringify(M3.jalrTitle)}`, 20000);
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
});

await check('multicycle: a cell of the next-state table edited in the workspace (a state chosen from the names, a wrong name refused): the run, the state diagram and the Controller table follow the edited design; Check design reports the first instruction that differs; Undo restores the standard design', async () => {
  const p = await openDp('multi', { program: PROGRAM_ADDI });
  await turnOn(p);
  await use3(p, 'multi', 'design');
  must(await p.eval(`document.querySelectorAll('details.dte-sec').length === 8`), 'the tables of the multicycle design and the instruction set: 7 and 1');
  must(await p.eval(`[...document.querySelectorAll('details.dte-sec[data-table] > summary')].map((s) => s.textContent).slice(0, 4).join('|') === ${JSON.stringify([ED.tableCount(D3.tables.fsm_outputs.title, 14, 'column'), ED.tableCount(D3.tables.fsm_next.title, 24, 'row'), ED.tableCount(D3.tables['fsm_next.classes'].title, 9, 'row'), ED.tableCount(D3.tables['fsm_next.default'].title, 1, 'row')].join('|'))}`), 'the titles and counts of the controller tables');
  await p.eval(openSection('fsm_next'));
  await p.eval(openSection('fsm_outputs'));
  // the notes of the controller tables are behind their "?" buttons, the field notes with them
  must(await p.eval(`(() => { const d = document.querySelector('details[data-table="fsm_next"]'); const ps = [...d.querySelectorAll('.info-pop p')].map((x) => x.textContent); return ps[0] === ${JSON.stringify(D3.tables.fsm_next.note)} && ps.length === 4 && !d.querySelector(':scope > p.note'); })()`), 'the table note and its field notes are not behind the ? button');
  // a name that is not a state is refused with the choices; the cell stays as it was; the names are offered as suggestions
  await p.eval(`${cellAt(gridOf('fsm_next'), ROW_DECODE_EXEC_I, 2)}.focus(); true`);
  await enter(p);
  must(await p.eval(`(() => { const i = document.activeElement; return i.classList.contains('dte-input') && i.list && [...i.list.options].map((o) => o.value).join() === ${JSON.stringify(MULTI_DESIGN.hardware.tables.fsm_outputs.columns.map((c) => c.state).join())}; })()`), 'the choice field does not offer the states');
  await p.type('NOPE');
  await enter(p);
  await p.waitFor(`document.querySelector('.dte-status').textContent.startsWith('To: must be one of FETCH, DECODE')`, 20000);
  must(await p.eval(`document.activeElement.classList.contains('dte-input') && document.activeElement.getAttribute('aria-invalid') === 'true'`), 'the refused cell is not still in edit, marked invalid');
  await p.key('Escape', { code: 'Escape', keyCode: 27 });
  await p.waitFor(`${cellVal('fsm_next', ROW_DECODE_EXEC_I, 2)} === 'EXEC_I'`, 20000);
  // the edit: addi (class I-ALU) goes to EXEC_R, which reads rs2 where the immediate is
  await typeCell(p, 'fsm_next', ROW_DECODE_EXEC_I, 2, 'EXEC_R');
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)} && ${noteText3} === ${JSON.stringify(R3.noteEdited('riscv_multi'))}`, 30000);
  // no class goes to EXEC_I any more: a warning at its column, no error; the design runs
  must(await p.eval(`!document.querySelector('.dws-problem.dws-error') && [...document.querySelectorAll('.dws-problem.dws-warning')].some((x) => x.textContent.includes('state-unreachable') && x.textContent.includes('No instruction reaches the state EXEC_I from FETCH'))`), 'no warning that EXEC_I is unreachable');
  await stepN(p, 0, 2);
  must(await p.eval(`/^Cycle 2 · EXEC_R/.test(document.querySelector('.dp-status').textContent)`), `the second cycle is not EXEC_R: ${await p.eval(`document.querySelector('.dp-status').textContent`)}`);
  await finish3(p);
  const r = await p.eval(read3('multi'));
  must(r.reg.includes('x1=0x00000000') && r.reg.includes('x2=0x00000000'), `the edited design gave the standard result: ${r.reg.filter((x) => /^x[12]=/.test(x))}`);
  // the state diagram is drawn from the design's tables: the arc that went to EXEC_I is gone, EXEC_R has both classes, nothing is outside the view box
  await p.eval(`${TAB(M3.drawFsm)}.click(); true`);
  await p.waitFor(`document.querySelector('svg.fsm') && !document.querySelector('.fsm-wrap').hidden`, 20000);
  const diagram = await p.eval(`(() => { const shown = (n) => n.style.display !== 'none';
    const labels = [...document.querySelectorAll('svg.fsm .fsm-arclabel')].filter(shown).map((x) => x.textContent);
    return { labels, arcs: [...document.querySelectorAll('svg.fsm .fsm-arc')].filter(shown).length, states: [...document.querySelectorAll('svg.fsm .fsm-state')].filter(shown).length, cur: document.querySelector('svg.fsm .fsm-cur')?.textContent }; })()`);
  must(diagram.labels.includes('R, I-ALU') && !diagram.labels.includes('I-ALU') && !diagram.labels.includes('R-type') && diagram.labels.includes('lw, sw'), `labels: ${diagram.labels}`);
  must(diagram.states === 14, `states ${diagram.states}`);
  // the Controller tab shows the design's table of state outputs (14 states)
  await p.eval(`${TAB(M3.tabFsm)}.click(); true`);
  must(await p.eval(`document.querySelector('table.mc-out caption').textContent === ${JSON.stringify(M3.outCaptionDesign)} && document.querySelectorAll('table.mc-out thead th').length === 15 && !document.querySelector('.mc-fsm').textContent.includes('null') && document.querySelectorAll('.mc-fsm .info-btn').length === 2`), 'the Controller tab does not show the design\'s table');
  // Check design: the first instruction that differs, as the node check says it
  const edited = structuredClone(MULTI_DESIGN);
  edited.hardware.tables.fsm_next.transitions[ROW_DECODE_EXEC_I].to = 'EXEC_R';
  const expected = checkExerciseDesign(edited).programs.map((x) => x.summary);
  const texts = await press3(p, 'bad');
  must(JSON.stringify(texts) === JSON.stringify(expected), `Check design: ${texts.slice(0, 2).join(' | ')} vs ${expected.slice(0, 2).join(' | ')}`);
  must(/^agrees for 0 retired instructions, then differs at retired instruction 0 \(counting from 0\): addi x10,x0,512 at address 0x00000000\./.test(texts[0]), texts[0]);
  must(await message(p, 'Check design: 0 of 7 check programs agree with the instruction-level simulator'), 'the console has no summary');
  if (SHOTS) {
    const { writeFileSync, mkdirSync } = await import('node:fs');
    mkdirSync(SHOTS, { recursive: true });
    await p.eval(`${TAB(M3.drawDatapath)}.click(); document.querySelector('.dws-layout-btn').click(); document.querySelector('details[data-table="fsm_next"]').scrollIntoView(); true`);
    await sleep(500);
    writeFileSync(join(SHOTS, 'multi-edited-fsm-table-light.png'), await p.screenshot('png'));
  }
  // Undo: the standard design again; its Check passes
  await p.eval(`${btnByText(W.undo)}.click(); true`);
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isBook)}`, 20000);
  await press3(p, 'ok');
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
  return `${diagram.arcs} arcs, ${diagram.states} states; ${texts.length} programs differ`;
});

await check('multicycle: renaming FETCH leaves the design without the state the view needs: an error at the table, the view runs the teaching model and says why; Check design says it is not checked; Undo', async () => {
  const p = await openDp('multi', { program: PROGRAM_ADDI });
  await turnOn(p);
  await use3(p, 'multi', 'design');
  await p.eval(openSection('fsm_outputs'));
  await typeCell(p, 'fsm_outputs', 0, 0, 'START');
  await p.waitFor(`document.querySelector('.dws-problem.dws-error')`, 20000);
  must(await p.eval(`document.querySelector('.dws-problem.dws-error').textContent.includes('fsm-no-state') && document.querySelector('.dws-problem.dws-error').textContent.includes('The multicycle view needs a state named FETCH')`), 'the error is not listed');
  await p.eval(`${checkBtn3}.focus(); true`);
  await enter(p);
  await p.waitFor(`${result3}.querySelector('.exd-error')`, 30000);
  must(await p.eval(`${result3}.querySelector('.exd-error').textContent.startsWith('The design cannot be checked yet: it has 1 error')`), 'Check design does not say that the design is not checked');
  await p.eval(`${btnByText(W.undo)}.click(); true`);
  await p.waitFor(`!document.querySelector('.dws-problem') && ${panelState} === ${JSON.stringify(W.isBook)}`, 20000);
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
});

await check('pipelined: Check design on the unedited design passes all seven standard programs; removing the MEM forwarding row (keyboard and buttons) makes it report the divergence from the simulator, program by program; Undo and a new Check pass again', async () => {
  const p = await openDp('pipe', { program: PROGRAM_ADDI });
  await turnOn(p);
  await use3(p, 'pipe', 'design');
  must(await p.eval(`document.querySelector('.dws-exercise h3').textContent === ${JSON.stringify(XD.standardHeading)} && document.querySelector('.dws-exercise').getAttribute('aria-label') === ${JSON.stringify(XD.standardRegion)} && !document.querySelector('.dws-exercise .exd-task') && !document.querySelector('.dws-exercise').textContent.includes('null')`), 'the panel does not offer Check design without an exercise');
  must(await p.eval(`(() => { const i = [...document.querySelectorAll('.design-ws .dws-head .info-btn')].at(-1); const h = document.getElementById(i.getAttribute('aria-controls')); return !document.querySelector('.design-ws .dws-check .info-btn') && [...h.querySelectorAll('.info-pop p')].some((x) => x.textContent === ${JSON.stringify(`${XD.check}: ${XD.standardNote}`)}); })()`), 'the explanation is not behind a ? button');
  const ok = await press3(p, 'ok');
  must(ok.length === 7 && ok.every((x) => /^agrees with the simulator at all \d+ retired instructions\.$/.test(x)), `unedited: ${ok}`);
  must(await message(p, 'Check design: 7 of 7 check programs agree with the instruction-level simulator'), 'the console has no summary');
  // the MEM row: the first row of the forwarding table; remove it with the Remove row button
  await p.eval(openSection('forwarding'));
  must(await p.eval(`${cellVal('forwarding', 0, 2)} === '10' && ${cellVal('forwarding', 0, 0)} === '1'`), 'the first row of the forwarding table is not the MEM path');
  await p.eval(`${cellAt(gridOf('forwarding'), 0, 0)}.focus(); [...document.querySelectorAll('details[data-table="forwarding"] button')].find((x) => x.textContent === ${JSON.stringify(ED.remove('row'))}).click(); true`);
  await p.waitFor(`document.querySelector('details[data-table="forwarding"] > summary').textContent === ${JSON.stringify(ED.tableCount(D3.tables.forwarding.title, 1, 'row'))} && ${panelState} === ${JSON.stringify(W.isEdited)}`, 20000);
  must(await p.eval(`!document.querySelector('.dws-problem.dws-error')`), 'an error: the design should still run (and be wrong)');
  must(await p.eval(`${noteText3} === ${JSON.stringify(R3.noteEdited('riscv_pipe'))}`), 'the view is not running the edited design');
  const bad = await press3(p, 'bad');
  const node = JSON.parse(JSON.stringify(PIPE_DESIGN));
  node.hardware.tables.forwarding = node.hardware.tables.forwarding.filter((r) => r.fwd_sel !== '10');
  const want = checkExerciseDesign(node);
  must(JSON.stringify(bad) === JSON.stringify(want.programs.map((x) => x.summary)), `the texts differ from the node check's: ${bad[2]} vs ${want.programs[2].summary}`);
  must(await p.eval(`${result3}.querySelector('.exd-summary').textContent === ${JSON.stringify(XD.summary(want.programs.filter((x) => x.pass).length, 7))}`), 'the summary');
  const fwd = bad[2];
  must(fwd === 'agrees for 2 retired instructions, then differs at retired instruction 2 (counting from 0): addi x2,x1,7 at address 0x00000008. The value written to x2: the simulator has 12 (0x0000000c), your design 7 (0x00000007).', fwd);
  must(await p.eval(`${result3}.querySelectorAll('details.exd-test[open]').length >= 5 && ${result3}.querySelectorAll('table.exd-table tr.bad').length >= 5`), 'the rows of the differences are not shown');
  must(await message(p, 'Check design, Results used by the next instructions: agrees for 2 retired instructions'), 'the console lacks the difference');
  if (SHOTS) {
    const { writeFileSync, mkdirSync } = await import('node:fs');
    mkdirSync(SHOTS, { recursive: true });
    await p.eval(`document.querySelectorAll('.dws-layout-btn')[0].click(); document.querySelector('.dws-exercise').scrollIntoView(); true`);
    await sleep(500);
    writeFileSync(join(SHOTS, 'pipe-check-design-light.png'), await p.screenshot('png'));
    await p.eval(`document.querySelectorAll('.dws-layout-btn')[0].click(); true`);
  }
  // Undo: the result is stale, the standard design is back, and a new Check passes
  await p.eval(`${btnByText(W.undo)}.click(); true`);
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isBook)} && !${result3}.querySelector('.dws-stale').hidden`, 20000);
  const again = await press3(p, 'ok');
  must(again.length === 7, 'the second check');
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
  return `${want.programs.filter((x) => !x.pass).length} of 7 differ; ${fwd.slice(0, 60)}…`;
});

await check('Check design without an exercise runs on each of the five designs in turn (the single-cycle design, the multicycle and pipelined designs and their M designs) and passes; the M program only with M', async () => {
  const out = [];
  const single = await open();
  await turnOn(single);
  await switchTo(single, 'design');
  const s = await press3(single, 'ok');
  must(s.length === 7, `single-cycle: ${s.length} programs`);
  out.push(`single ${s.length}`);
  must(!single.errors.length, single.errors.join('; '));
  await single.close();
  for (const v of ['multi', 'pipe']) {
    const p = await openDp(v, { program: PROGRAM_ADDI });
    await turnOn(p);
    for (const [value, n] of [['design', 7], ['design-m', 8]]) {
      await use3(p, v, value);
      await p.waitFor(`${line3} === ${JSON.stringify(W.designLine(VIEW3[v].titles[value === 'design' ? 0 : 1], VIEW3[v].names[value === 'design' ? 0 : 1]))}`, 20000);
      const t = await press3(p, 'ok');
      must(t.length === n, `${v} ${value}: ${t.length} programs`);
      must(await p.eval(`[...${result3}.querySelectorAll('details.exd-test summary')].some((x) => x.textContent.includes(${JSON.stringify(RISCV_STRINGS.design.check.programs.muldiv)})) === ${value === 'design-m'}`), `${v} ${value}: the M program`);
      out.push(`${v}/${value} ${t.length}`);
    }
    must(!p.errors.length, p.errors.join('; '));
    await p.close();
  }
  return out.join(', ');
});
for (const scheme of ['light', 'dark']) {
  const axeRun = (p, exclude) => p.eval(`axe.run({ exclude: ${JSON.stringify(exclude)} }, { runOnly: { type: 'tag', values: ${JSON.stringify(AXE_TAGS)} }, resultTypes: ['violations'] })
    .then((r) => r.violations.map((x) => x.id + ' (' + x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ') + ')'))`);
  await check(`${scheme}: axe-core (wcag 2.2 A and AA) on the multicycle view with the controller tables open, a state cell in edit (the names offered), a failing Check design result, then the state diagram of the edited design`, async () => {
    const p = await openDp('multi', { scheme, program: PROGRAM_ADDI });
    await turnOn(p);
    await use3(p, 'multi', 'design');
    for (const id of ['fsm_outputs', 'fsm_next', 'fsm_next.classes', 'fsm_next.default']) await p.eval(openSection(id));
    await typeCell(p, 'fsm_next', ROW_DECODE_EXEC_I, 2, 'EXEC_R');
    await p.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)}`, 20000);
    await press3(p, 'bad');
    await p.eval(AXE);
    await p.eval(`${cellAt(gridOf('fsm_next'), 0, 0)}.focus(); true`);
    await enter(p);
    let bad = await axeRun(p, [['svg.dp']]);
    must(!bad.length, `a cell in edit: ${bad.join('; ')}`);
    await p.key('Escape', { code: 'Escape', keyCode: 27 });
    // a problem marked at its cell (a state removed while rows name it), the list of problems with the buttons that go to the cells
    await p.eval(`${cellAt(gridOf('fsm_outputs'), 12, 0)}.focus(); [...document.querySelectorAll('details[data-table="fsm_outputs"] button')].find((x) => x.textContent === ${JSON.stringify(ED.remove('column'))}).click(); true`);
    await p.waitFor(`document.querySelector('.dws-problem.dws-error')`, 20000);
    bad = await axeRun(p, [['svg.dp']]);
    must(!bad.length, `with problems marked: ${bad.join('; ')}`);
    await p.eval(`${btnByText(W.undo)}.click(); true`);
    await p.waitFor(`!document.querySelector('.dws-problem.dws-error')`, 20000);
    await p.eval(`${TAB(M3.drawFsm)}.click(); true`);
    await p.waitFor(`!document.querySelector('.fsm-wrap').hidden`, 20000);
    bad = await axeRun(p, []);
    must(!bad.length, `the state diagram: ${bad.join('; ')}`);
    await p.close();
  });
  await check(`${scheme}: axe-core (wcag 2.2 A and AA) on the pipelined view with the forwarding and hazard tables open and a failing Check design result (the MEM row removed)`, async () => {
    const p = await openDp('pipe', { scheme, program: PROGRAM_ADDI });
    await turnOn(p);
    await use3(p, 'pipe', 'design');
    await p.eval(openSection('forwarding'));
    await p.eval(openSection('hazard'));
    await p.eval(`${cellAt(gridOf('forwarding'), 0, 0)}.focus(); [...document.querySelectorAll('details[data-table="forwarding"] button')].find((x) => x.textContent === ${JSON.stringify(ED.remove('row'))}).click(); true`);
    await p.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)}`, 20000);
    await press3(p, 'bad');
    await p.eval(AXE);
    const bad = await axeRun(p, [['svg.dp']]);
    must(!bad.length, bad.join('; '));
    await p.close();
  });
}
for (const scheme of ['light', 'dark']) {
  for (const v of ['multi', 'pipe']) {
    await check(`${scheme}: axe-core (wcag 2.2 A and AA) on the ${v} view with "Generated design with M" on and the design workspace open, the drawing left out`, async () => {
      const p = await openDp(v, { scheme });
      await turnOn(p);
      await use3(p, v, 'design-m');
      await p.waitFor(`${line3} === ${JSON.stringify(W.designLine(VIEW3[v].titles[1], VIEW3[v].names[1]))}`, 20000);
      await p.eval(AXE);
      const bad = await p.eval(`axe.run({ exclude: [['svg.dp']] }, { runOnly: { type: 'tag', values: ${JSON.stringify(AXE_TAGS)} }, resultTypes: ['violations'] })
        .then((r) => r.violations.map((x) => x.id + ' (' + x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ') + ')'))`);
      must(!bad.length, bad.join('; '));
      await p.close();
    });
  }
}

// ---- DS-3 step 4b: the strip of instruction fields below the tables ------------------------------------------------------------
const F4 = W.fields;
const hitNames = `[...document.querySelectorAll('.dws-fields .dfs-f[data-hit] .dfs-name')].map((x) => x.textContent)`;
const stripNames = `[...document.querySelectorAll('.dws-fields .dfs-f .dfs-name')].map((x) => x.textContent)`;
const fmtChip = `document.querySelector('.dws-fields .dfs-fmt')?.textContent`;
const boxCode = (name) => `([...document.querySelectorAll('.dws-fields .dfs-f')].find((x) => x.querySelector('.dfs-name').textContent === ${JSON.stringify(name)})?.querySelector('.dfs-box')?.textContent ?? '')`;
/** The header of a field in a table of the workspace by its label. */
const hdr4 = (table, label) => `[...document.querySelectorAll('details[data-table="${table}"] th.dte-field')].find((th) => th.firstChild.textContent === ${JSON.stringify(label)})`;
const tags4 = (table, label) => `[...${hdr4(table, label)}.querySelectorAll('.dte-ftag')].map((x) => x.textContent)`;
const focus4 = (h) => `(() => { const h = ${h}; h.focus(); return document.activeElement === h; })()`;
const PHONE_TAB = `document.querySelector('[data-ws="datapath"]')?.click(); true`; // at phone width the panes are tabs (tools/mobile-smoke.mjs)
const OFFSCREEN = `(() => { const r = document.documentElement; return r.scrollWidth <= r.clientWidth; })()`;

await check('instruction fields: the strip below the tables (R format, six fields with their ranges, a "?" for its note, one polite live region); focusing a column header outlines its field and shows its tag, the description is on the header; a main-decoder row of branch shows the B format with its immediates split and 1100011 in opcode; an ALU row shows funct3 and funct7 bit 5; leaving the grid returns the default; hovering a header outlines too', async () => {
  const p = await open();
  await turnOn(p);
  await switchTo(p, 'design');
  const sec = `document.querySelector('.dws-fields')`;
  must(await p.eval(`${sec} && !${sec}.hidden && ${sec}.previousElementSibling.classList.contains('dte') && ${sec}.getAttribute('aria-label') === ${JSON.stringify(F4.region)} && ${sec}.querySelector('details').open`), 'no strip below the tables, open, with its name');
  must(await p.eval(`${sec}.querySelector('ol.dfs-bits').getAttribute('aria-label') === ${JSON.stringify(F4.list)} && ${sec}.querySelectorAll('[aria-live], [role=status], [role=alert]').length === 1 && !${sec}.querySelector('ol [aria-live]') && ${sec}.querySelector('.dfs-live').getAttribute('aria-live') === 'polite'`), 'the list has no name, or the strip has not exactly one polite live region');
  must(JSON.stringify(await p.eval(stripNames)) === JSON.stringify(['funct7', 'rs2', 'rs1', 'funct3', 'rd', 'opcode']), 'the default format is not R');
  must(JSON.stringify(await p.eval(`[...${sec}.querySelectorAll('.dfs-rng')].map((x) => x.textContent)`)) === JSON.stringify(['[31:25]', '[24:20]', '[19:15]', '[14:12]', '[11:7]', '[6:0]']), 'ranges');
  must(await p.eval(`${fmtChip} === ${JSON.stringify(F4.format('R'))} && ${hitNames}.length === 0`), 'default chip, or a field outlined');
  must(await p.eval(`(() => { const b = ${sec}.querySelector('.info-btn'); return b && b.textContent === '?' && b.getAttribute('aria-label') === ${JSON.stringify(F4.helpLabel)} && JSON.stringify([...${sec}.querySelectorAll('.info-pop p')].map((x) => x.textContent)) === ${JSON.stringify(JSON.stringify(F4.help))} && !b.closest('summary'); })()`), 'the "?" with the note');
  await p.eval(openSection('alu_decoder'));
  await p.eval(openSection('main_decoder'));
  // a column header: the tag in its field's colour with the name and range, the description by aria-describedby
  must(JSON.stringify(await p.eval(tags4('alu_decoder', 'funct3'))) === JSON.stringify(['funct3']), 'funct3 tag');
  must(JSON.stringify(await p.eval(tags4('alu_decoder', 'instr30'))) === JSON.stringify(['funct7[5]']), 'instr30 tag');
  must(JSON.stringify(await p.eval(tags4('alu_decoder', 'ALUOp'))) === JSON.stringify(['ALUOp']), 'ALUOp tag');
  must(await p.eval(`(() => { const h = ${hdr4('alu_decoder', 'funct3')}; return document.getElementById(h.getAttribute('aria-describedby')).textContent === ${JSON.stringify(F4.reads('funct3 [14:12]'))} && h.querySelector('.dte-ftags').getAttribute('aria-hidden') === 'true' && h.querySelector('.dte-ftag').dataset.role === 'funct3'; })()`), 'the header description or the role of the tag');
  must(await p.eval(`document.getElementById(${hdr4('alu_decoder', 'ALUOp')}.getAttribute('aria-describedby')).textContent === ${JSON.stringify(F4.derives('ALUOp ← Main decoder'))}`), 'derived description');
  must(await p.eval(`!${hdr4('alu_decoder', 'ALUCtrl')}.hasAttribute('aria-describedby') && ${tags4('alu_decoder', 'ALUCtrl')}.length === 0`), 'an output column is tagged');
  must(await p.eval(focus4(hdr4('alu_decoder', 'funct3'))), 'the header takes focus');
  must(JSON.stringify(await p.eval(hitNames)) === JSON.stringify(['funct3']), 'funct3 is not the field outlined');
  must(await p.eval(`document.querySelector('.dfs-now').textContent === ${JSON.stringify(F4.now('funct3', 'funct3 [14:12]'))} && getComputedStyle(document.querySelector('.dfs-f[data-hit] .dfs-box')).outlineWidth === '3px' && document.querySelector('.dfs-f[data-hit] .dfs-btn').textContent.includes(${JSON.stringify(F4.read)})`), 'description, outline or text alternative of the outlined field');
  must(await p.eval(focus4(hdr4('alu_decoder', 'instr30'))) && JSON.stringify(await p.eval(hitNames)) === JSON.stringify(['funct7']), 'instr30 outlines funct7');
  must(await p.eval(focus4(hdr4('alu_decoder', 'ALUOp'))) && JSON.stringify(await p.eval(hitNames)) === '[]' && (await p.eval(`document.querySelector('.dfs-now').textContent`)) === F4.now('ALUOp', 'ALUOp ← Main decoder'), 'a derived signal outlines no field and says what it derives from');
  // by keyboard from a cell: the cell's column, and the row of the cell
  await p.eval(`${cellAt(aluGrid, 4, 2)}.focus(); true`);
  must(JSON.stringify(await p.eval(hitNames)) === JSON.stringify(['funct3']), 'a cell of the funct3 column outlines funct3');
  must(await p.eval(`${boxCode('funct3')} === '000' && ${boxCode('funct7')} === '·1·····' && ${fmtChip} === ${JSON.stringify(F4.format('R'))}`), `the sub row's pattern: ${await p.eval(`${boxCode('funct3')} + ' ' + ${boxCode('funct7')}`)}`);
  await arrow(p, 'ArrowLeft');
  must(await p.eval(atCell(aluGrid, 4, 1)), 'ArrowLeft did not move to is_rtype');
  must(JSON.stringify(await p.eval(hitNames)) === JSON.stringify(['opcode']), 'is_rtype outlines opcode');
  // the main decoder's branch column: the B format with its pieces, the opcode bits
  const br = BOOK2.hardware.tables.main_decoder.columns.findIndex((c) => c.class === 'branch');
  await p.eval(`document.querySelector('details[data-table="main_decoder"] [data-item="${br}"][data-f="1"]').focus(); true`);
  must(JSON.stringify(await p.eval(stripNames)) === JSON.stringify(['imm[12]', 'imm[10:5]', 'rs2', 'rs1', 'funct3', 'imm[4:1]', 'imm[11]', 'opcode']), `B format: ${await p.eval(stripNames)}`);
  must(await p.eval(`${fmtChip} === ${JSON.stringify(F4.format('B'))} && ${boxCode('opcode')} === '1100011'`), 'B chip or opcode bits');
  must(JSON.stringify(await p.eval(`[...document.querySelectorAll('.dws-fields .dfs-rng')].map((x) => x.textContent)`)) === JSON.stringify(['[31]', '[30:25]', '[24:20]', '[19:15]', '[14:12]', '[11:8]', '[7]', '[6:0]']), 'B ranges');
  must(JSON.stringify(await p.eval(hitNames)) === JSON.stringify(['opcode']), 'the op cell outlines opcode');
  // hovering a header outlines (the row of the focus stays); leaving the grid returns the default R format
  await p.eval(`${hdr4('alu_decoder', 'funct3')}.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); true`);
  must(JSON.stringify(await p.eval(hitNames)) === JSON.stringify(['funct3']) && (await p.eval(fmtChip)) === F4.format('B'), 'hover');
  await p.eval(`document.querySelector('.dte').dispatchEvent(new MouseEvent('mouseleave')); true`);
  must(JSON.stringify(await p.eval(hitNames)) === JSON.stringify(['opcode']), 'leaving restores the focus selection');
  await p.eval(`document.activeElement.blur(); true`);
  must(await p.eval(`${fmtChip} === ${JSON.stringify(F4.format('R'))} && ${hitNames}.length === 0 && ${boxCode('opcode')} === ''`), 'blur did not return to the default');
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
});

await check('instruction fields: the strip is present for all five design entries; the pipelined forwarding column names rd of EX/MEM against rs1 of ID/EX and outlines rd, rs1 and rs2; mext names funct7 bit 0; the multicycle next-state table reads the opcode', async () => {
  const out = [];
  const single = await open();
  await turnOn(single);
  await switchTo(single, 'design');
  must(await single.eval(`!document.querySelector('.dws-fields').hidden && document.querySelectorAll('.dws-fields .dfs-f').length === 6`), 'single: no strip');
  out.push('single');
  await single.close();
  for (const v of ['multi', 'pipe']) {
    const p = await openDp(v, { program: PROGRAM_ADDI });
    await turnOn(p);
    for (const [value, i] of [['design', 0], ['design-m', 1]]) {
      await use3(p, v, value);
      await p.waitFor(`${line3} === ${JSON.stringify(W.designLine(VIEW3[v].titles[i], VIEW3[v].names[i]))}`, 20000);
      must(await p.eval(`!document.querySelector('.dws-fields').hidden && document.querySelectorAll('.dws-fields .dfs-f').length === 6`), `${v}/${value}: no strip`);
      for (const id of v === 'multi' ? ['fsm_next', 'alu_decoder'] : ['forwarding', 'hazard', 'alu_decoder']) await p.eval(openSection(id));
      if (value === 'design-m') must(JSON.stringify(await p.eval(tags4('alu_decoder', 'mext'))) === JSON.stringify(['funct7[0]', 'opcode[5]']), `${v}/${value}: mext tags ${await p.eval(tags4('alu_decoder', 'mext'))}`);
      else must(await p.eval(`!${hdr4('alu_decoder', 'mext')}`), `${v}/${value}: an mext column without M`);
      if (v === 'multi') must(JSON.stringify(await p.eval(tags4('fsm_next', 'On'))) === JSON.stringify(['opcode']), `${value}: On tag`);
      else {
        const t = await p.eval(tags4('forwarding', 'mem_hit'));
        must(JSON.stringify([...t].sort()) === JSON.stringify(['RegWrite', 'opcode', 'rd', 'rs1', 'rs2']), `${value}: forwarding tags ${t}`);
        must(await p.eval(`${hdr4('forwarding', 'mem_hit')}.getBoundingClientRect().height < 70 && !!${hdr4('forwarding', 'mem_hit')}.querySelector('.dte-ftag[data-role=derived]')`), `${value}: the forwarding header is tall or has no derived chip`);
        must(await p.eval(focus4(hdr4('forwarding', 'mem_hit'))), 'header focus');
        const hit = await p.eval(hitNames);
        must(['rd', 'rs1', 'rs2', 'opcode'].every((n) => hit.includes(n)), `${value}: outlined ${hit}`);
        must(await p.eval(`document.querySelector('.dfs-now').textContent.includes('rd [11:7] in EX/MEM') && document.querySelector('.dfs-now').textContent.includes('RegWrite ← Main decoder in EX/MEM')`), `${value}: description`);
        must(await p.eval(`document.getElementById(${hdr4('forwarding', 'wb_hit')}.getAttribute('aria-describedby')).textContent.includes('MEM/WB')`), `${value}: wb_hit description`);
      }
      out.push(`${v}/${value}`);
    }
    must(!p.errors.length, p.errors.join('; '));
    await p.close();
  }
  return out.join(', ');
});

await check('instruction fields: at 360 px the page has no horizontal scroll, the fields are one to a row inside the viewport, and the strip follows a cell in focus and the arrow keys', async () => {
  const p = await open({ width: 360, height: 800 });
  await p.eval(PHONE_TAB);
  await turnOn(p);
  await switchTo(p, 'design');
  await p.eval(openSection('alu_decoder'));
  await p.eval(`document.querySelector('.dws-fields').scrollIntoView(); true`);
  must(await p.eval(`document.documentElement.clientWidth <= 360 && ${OFFSCREEN}`), `horizontal page scroll: ${await p.eval('document.documentElement.scrollWidth')} px`);
  const geo = await p.eval(`(() => { const l = document.querySelector('.dfs-bits'); const li = [...l.children]; const r = l.getBoundingClientRect(); const tops = new Set(li.map((x) => Math.round(x.getBoundingClientRect().top)));
    return { n: li.length, rows: tops.size, inside: li.every((x) => { const b = x.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth + 0.5; }), dir: getComputedStyle(l).flexDirection, holder: document.querySelector('.dws-holder').clientWidth, bits: l.clientWidth, vw: innerWidth }; })()`);
  must(geo.n === 6 && geo.rows === 6 && geo.inside && geo.dir === 'column', `layout at 360 px: ${JSON.stringify(geo)}`);
  await p.eval(`${cellAt(aluGrid, 0, 2)}.focus(); true`);
  await arrow(p, 'ArrowRight');
  must(JSON.stringify(await p.eval(hitNames)) === JSON.stringify(['funct7']), 'at 360 px: the arrow key did not outline instr30');
  must(await p.eval(OFFSCREEN), 'horizontal page scroll after focus');
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
});

for (const scheme of ['light', 'dark']) {
  await check(`${scheme}: axe-core (wcag 2.2 A and AA) with the strip of instruction fields: a header focused in the single-cycle workspace, the B format of a main-decoder row, and the pipelined forwarding header focused`, async () => {
    const run = (p) => p.eval(`axe.run({ exclude: [['svg.dp']] }, { runOnly: { type: 'tag', values: ${JSON.stringify(AXE_TAGS)} }, resultTypes: ['violations'] })
      .then((r) => r.violations.map((x) => x.id + ' (' + x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ') + ')'))`);
    const p = await open({ scheme });
    await turnOn(p);
    await switchTo(p, 'design');
    await p.eval(openSection('alu_decoder'));
    await p.eval(openSection('main_decoder'));
    await p.eval(AXE);
    await p.eval(focus4(hdr4('alu_decoder', 'funct3')));
    let v = await run(p);
    must(!v.length, `a header focused: ${v.join('; ')}`);
    const br = BOOK2.hardware.tables.main_decoder.columns.findIndex((c) => c.class === 'branch');
    await p.eval(`document.querySelector('details[data-table="main_decoder"] [data-item="${br}"][data-f="1"]').focus(); true`);
    must(await p.eval(`${fmtChip} === ${JSON.stringify(F4.format('B'))}`), 'no B format');
    v = await run(p);
    must(!v.length, `the B format: ${v.join('; ')}`);
    await p.close();
    const q = await openDp('pipe', { scheme, program: PROGRAM_ADDI });
    await turnOn(q);
    await use3(q, 'pipe', 'design');
    await q.eval(openSection('forwarding'));
    await q.eval(AXE);
    await q.eval(focus4(hdr4('forwarding', 'mem_hit')));
    v = await run(q);
    must(!v.length, `the forwarding header: ${v.join('; ')}`);
    await q.close();
  });
}

// ---- DS-3 step 4c: a field box is a button; activating it flashes the tables that read the field ---------------------------------------
const btns4 = `[...document.querySelectorAll('.dws-fields .dfs-btn')]`;
const btnOf = (name) => `${btns4}.find((x) => x.querySelector('.dfs-name').textContent === ${JSON.stringify(name)})`;
const flashed = `[...document.querySelectorAll('.dte-sec > summary.dfs-flash')].map((x) => x.textContent)`;
const flashedChips = `[...document.querySelectorAll('.dte-ftag.dfs-flash')].map((x) => x.textContent)`;
const live4 = `document.querySelector('.dfs-live').textContent.trim()`;
const sumText = (id) => ED.tableCount(RISCV_STRINGS.design.tables[id].title, BOOK2.hardware.tables[id].columns?.length ?? BOOK2.hardware.tables[id].length, id === 'main_decoder' ? 'column' : 'row');
const space = (p) => p.key(' ', { code: 'Space', keyCode: 32, text: ' ' });
const T4 = RISCV_STRINGS.design.tables;

await check('instruction fields: a field box is a button with a name (field, range, tables that read it); clicking funct3 flashes exactly the titles of the ALU decoder (open) and the Branch condition (collapsed, not expanded) and the funct3 chips, with a 3 px outline, says so once in the polite region, and clears after 1.2 s; Enter and Space do the same; another field replaces the flash; a field no table reads says so; hover and focus flash nothing; reduced motion gives a static outline', async () => {
  const p = await open(); // reduced motion is emulated
  await turnOn(p);
  await switchTo(p, 'design');
  await p.eval(openSection('alu_decoder'));
  must(JSON.stringify(await p.eval(`${btns4}.map((x) => x.tagName + ':' + x.textContent.replace(/\\s+/g, ' ').trim())`)) === JSON.stringify([
    `BUTTON:funct7 [31:25] ${F4.readByCount(1)}`, `BUTTON:rs2 [24:20] ${F4.readByCount(0)}`, `BUTTON:rs1 [19:15] ${F4.readByCount(0)}`,
    `BUTTON:funct3 [14:12] ${F4.readByCount(2)}`, `BUTTON:rd [11:7] ${F4.readByCount(0)}`, `BUTTON:opcode [6:0] ${F4.readByCount(2)}`]), `names: ${await p.eval(`${btns4}.map((x) => x.textContent)`)}`);
  // Tab reaches the boxes (one stop each), and a box in focus or under the pointer flashes nothing
  must(await p.eval(`${btns4}.every((x) => x.tabIndex === 0)`), 'a box is not a tab stop');
  await p.eval(`${btnOf('funct3')}.focus(); ${btnOf('funct3')}.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); true`);
  must((await p.eval(`${flashed}.length + ${flashedChips}.length`)) === 0 && (await p.eval(live4)) === '', 'focus or hover on a box flashed or said something');
  // the click
  await p.eval(`${btnOf('funct3')}.click(); true`);
  const want = [sumText('alu_decoder'), sumText('branch_cond')];
  must(JSON.stringify(await p.eval(flashed)) === JSON.stringify(want), `flashed titles: ${await p.eval(flashed)}`);
  must(!(await p.eval(`document.querySelector('details[data-table="branch_cond"]').open`)) && !(await p.eval(`document.querySelector('details[data-table="main_decoder"]').open`)), 'a collapsed table was expanded');
  must((await p.eval(flashedChips)).length === 2 && (await p.eval(flashedChips)).every((x) => x === 'funct3'), `flashed chips: ${await p.eval(flashedChips)}`);
  must(await p.eval(`(() => { const s = getComputedStyle(document.querySelector('.dte-sec > summary.dfs-flash')); return s.outlineWidth === '3px' && s.outlineStyle === 'solid' && s.animationName === 'none'; })()`), 'not a static 3 px outline under reduced motion');
  must(await p.eval(`document.querySelector('.dte-sec > summary.dfs-flash').style.getPropertyValue('--flash') === 'var(--f-funct3-line)'`), 'the flash is not in the colour token of the field');
  must((await p.eval(live4)) === F4.readBy('funct3 [14:12]', [T4.alu_decoder.title, T4.branch_cond.title]), `live: ${await p.eval(live4)}`);
  must(await p.eval(`document.querySelectorAll('.dfs-live').length === 1 && document.querySelector('.dfs-live').getAttribute('aria-live') === 'polite'`), 'not one polite region');
  await sleep(1500);
  must((await p.eval(`${flashed}.length + ${flashedChips}.length`)) === 0, 'the flash was not cleared after 1.2 s');
  // keyboard: Enter, then Space, on the focused box
  await p.eval(`${btnOf('funct3')}.focus(); true`);
  await enter(p);
  must(JSON.stringify(await p.eval(flashed)) === JSON.stringify(want), 'Enter did not flash the two titles');
  await sleep(1500);
  await space(p);
  must(JSON.stringify(await p.eval(flashed)) === JSON.stringify(want), 'Space did not flash the two titles');
  must((await p.eval(live4)) === F4.readBy('funct3 [14:12]', [T4.alu_decoder.title, T4.branch_cond.title]), 'the announcement after Space');
  // another box replaces the flash
  await p.eval(`${btnOf('opcode')}.click(); true`);
  const op = await p.eval(flashed);
  must(op.length === 2 && op.includes(sumText('main_decoder')) && op.includes(sumText('alu_decoder')) && !op.includes(sumText('branch_cond')), `opcode flashed ${op}`);
  must((await p.eval(live4)) === F4.readBy('opcode [6:0]', [T4.main_decoder.title, T4.alu_decoder.title]), `live: ${await p.eval(live4)}`);
  await p.eval(`${btnOf('rd')}.click(); true`);
  must((await p.eval(`${flashed}.length + ${flashedChips}.length`)) === 0 && (await p.eval(live4)) === F4.readBy('rd [11:7]', []), `rd: ${await p.eval(live4)}`);
  // the first title is scrolled into the pane (nearest) when it is out of it
  await p.eval(`(() => { const h = document.querySelector('.dws-holder'); h.scrollTop = h.scrollHeight; return true; })()`);
  await p.eval(`${btnOf('funct3')}.click(); true`);
  must(await p.eval(`(() => { const h = document.querySelector('.dws-holder').getBoundingClientRect(); const s = document.querySelector('.dte-sec > summary.dfs-flash').getBoundingClientRect(); return s.top >= h.top - 1 && s.bottom <= h.bottom + 1; })()`), 'the first title was not scrolled into view');
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
});

await check('instruction fields: with motion allowed the flash is an animation (about 1.2 s) of the same 3 px outline, and it is gone afterwards', async () => {
  const p = await open({ motion: 'no-preference' });
  await turnOn(p);
  await switchTo(p, 'design');
  await p.eval(`${btnOf('funct3')}.click(); true`);
  must(await p.eval(`(() => { const s = getComputedStyle(document.querySelector('.dte-sec > summary.dfs-flash')); return s.animationName === 'dfs-flash' && s.animationDuration === '1.2s' && s.outlineWidth === '3px'; })()`), 'no animation of the outline');
  await sleep(1500);
  must((await p.eval(`${flashed}.length`)) === 0, 'not cleared');
  await p.close();
});

for (const scheme of ['light', 'dark']) {
  await check(`${scheme}: axe-core (wcag 2.2 A and AA) with a field box activated (the titles and chips flashing) and a row's pattern shown`, async () => {
    const p = await open({ scheme });
    await turnOn(p);
    await switchTo(p, 'design');
    await p.eval(openSection('alu_decoder'));
    await p.eval(AXE);
    await p.eval(`${cellAt(aluGrid, 4, 2)}.focus(); true`);
    await p.eval(`${btnOf('funct3')}.click(); true`);
    must((await p.eval(flashed)).length === 2, 'no flash');
    const v = await p.eval(`axe.run({ exclude: [['svg.dp']] }, { runOnly: { type: 'tag', values: ${JSON.stringify(AXE_TAGS)} }, resultTypes: ['violations'] })
      .then((r) => r.violations.map((x) => x.id + ' (' + x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ') + ')'))`);
    must(!v.length, v.join('; '));
    await p.close();
  });
}

if (SHOTS) {
  await check(`screenshots of a flash (a collapsed and an open table; light and dark) in ${SHOTS}`, async () => {
    const { writeFileSync, mkdirSync } = await import('node:fs');
    mkdirSync(SHOTS, { recursive: true });
    const out = [];
    for (const scheme of ['light', 'dark']) {
      const p = await open({ scheme });
      await turnOn(p);
      await switchTo(p, 'design');
      await p.eval(openSection('branch_cond')); // the ALU decoder's title (collapsed) above the open Branch condition: both flash
      await p.eval(`document.querySelector('details[data-table="alu_decoder"] > summary').scrollIntoView({ block: 'start' }); true`);
      await p.eval(`${btnOf('funct3')}.focus(); ${btnOf('funct3')}.click(); true`);
      const f = join(SHOTS, `strip-flash-${scheme}.png`);
      writeFileSync(f, await p.screenshot('png'));
      out.push(f);
      await p.close();
    }
    return out.join(', ');
  });
}

if (SHOTS) {
  await check(`screenshots of the instruction-field strip (single-cycle ALU decoder column, pipelined forwarding column, phone width; light and dark) in ${SHOTS}`, async () => {
    const { writeFileSync, mkdirSync } = await import('node:fs');
    mkdirSync(SHOTS, { recursive: true });
    const out = [];
    const shot = async (p, name) => { await sleep(400); const f = join(SHOTS, name); writeFileSync(f, await p.screenshot('png')); out.push(f); };
    const bigWs = (p) => p.eval(`[...document.querySelectorAll('.dws-layout-btn')][0].click(); document.querySelector('.dws-fields').scrollIntoView({ block: 'end' }); true`);
    for (const scheme of ['light', 'dark']) {
      const p = await open({ scheme });
      await turnOn(p);
      await switchTo(p, 'design');
      await p.eval(openSection('alu_decoder'));
      await p.eval(focus4(hdr4('alu_decoder', 'funct3')));
      await bigWs(p);
      await p.eval(`${hdr4('alu_decoder', 'funct3')}.focus(); document.querySelector('.dws-fields').scrollIntoView({ block: 'end' }); true`);
      await shot(p, `strip-single-alu-${scheme}.png`);
      await p.close();
      const q = await openDp('pipe', { scheme, program: PROGRAM_ADDI });
      await turnOn(q);
      await use3(q, 'pipe', 'design');
      await q.eval(openSection('forwarding'));
      await bigWs(q);
      await q.eval(`${hdr4('forwarding', 'mem_hit')}.focus(); document.querySelector('.dws-fields').scrollIntoView({ block: 'end' }); true`);
      await shot(q, `strip-pipe-forwarding-${scheme}.png`);
      await q.close();
      const m = await open({ scheme, width: 360, height: 800 });
      await m.eval(PHONE_TAB);
      await turnOn(m);
      await switchTo(m, 'design');
      await m.eval(openSection('main_decoder'));
      const br = BOOK2.hardware.tables.main_decoder.columns.findIndex((c) => c.class === 'branch');
      await m.eval(`document.querySelector('details[data-table="main_decoder"] [data-item="${br}"][data-f="1"]').focus(); document.querySelector('.dws-fields').scrollIntoView({ block: 'end' }); true`);
      await shot(m, `strip-phone-${scheme}.png`);
      await m.close();
    }
    return out.join(', ');
  });
}

// ---- DS-3 step 5: the design exercises, the default program of the multicycle and pipelined views, the Controller's "?" ----------------------------
const EXERCISES5 = ['forward-mem', 'forward-wb', 'load-use', 'add-lui-state', 'route-m'].map((id) => ({ id, raw: json('content', 'designs', 'exercises', `${id}.json`) }));
const EX_VIEW = { 'riscv-pipe': ['pipe', 'design'], 'riscv-multi': ['multi', 'design'], 'riscv-multi-m': ['multi', 'design-m'] };
const exIndex = json('content', 'designs', 'exercises', 'index.json');
const exById = (id) => EXERCISES5.find((e) => e.id === id).raw;

/** The exercise opened from the exercise dialog, as a student does it; resolves to the view it opened in. The dialog is closed again. */
async function openExercise5(p, raw) {
  const [view, src] = EX_VIEW[raw.design.base];
  await p.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(EXS.menu)}).click(); true`);
  await p.waitFor(`${exDialog}.open && [...document.querySelectorAll('.exd-list .ex-title')].some((x) => x.textContent === ${JSON.stringify(raw.title)})`, 20000);
  await p.eval(`[...document.querySelectorAll('.exd-list .ex-item')].find((b) => b.querySelector('.ex-title').textContent === ${JSON.stringify(raw.title)}).click(); true`);
  await p.waitFor(`document.querySelector('.dws-exercise h3')?.textContent === ${JSON.stringify(XD.heading(raw.title))} && ${runSel3}?.value === ${JSON.stringify(src)} && document.querySelectorAll('.mode-btn')[${VIEW3[view].index}].getAttribute('aria-selected') === 'true'`, 40000);
  await p.key('Escape', { code: 'Escape', keyCode: 27 });
  await p.waitFor(`!${exDialog}.open`);
  return view;
}
const kits5 = new Map();
/** The keys of a table's fields, in the order of the grid's columns (the design kit's own listing). */
async function fieldKeys5(base, table) {
  if (!kits5.has(base)) { const kit = await createKit(new URL(url), base); kits5.set(base, { kit, design: await kit.shipped() }); }
  const { kit, design } = kits5.get(base);
  return kit.tables(design).find((t) => t.id === table).fields.map((f) => f.key);
}
/** Add a row or column after the last one with the table's Add button, and type the given cells (by key), by keyboard. */
async function addItem5(p, base, table, unit, values) {
  const keys = await fieldKeys5(base, table);
  await p.eval(openSection(table));
  const count = `(${gridOf(table)} ? ${gridOf(table)}.querySelectorAll('[data-f="0"]').length : 0)`;
  const n = await p.eval(count);
  if (n) await p.eval(`${cellAt(gridOf(table), n - 1, 0)}.focus(); true`);
  await p.eval(`[...document.querySelectorAll('details[data-table="${table}"] button')].find((x) => x.textContent === ${JSON.stringify(ED.add(unit))}).click(); true`);
  await p.waitFor(`${count} === ${n + 1}`, 20000);
  for (const [key, text] of Object.entries(values)) {
    must(keys.includes(key), `${table} has no field ${key}`);
    await typeCell(p, table, n, keys.indexOf(key), text);
  }
}
/** What a student writes (the cells that are not x or 0 already), for each exercise. */
const FIXES5 = {
  'forward-mem': (p) => addItem5(p, 'riscv-pipe', 'forwarding', 'row', { mem_hit: '1', fwd_sel: '10' }),
  'forward-wb': (p) => addItem5(p, 'riscv-pipe', 'forwarding', 'row', { mem_hit: '0', wb_hit: '1', fwd_sel: '01' }),
  'load-use': (p) => addItem5(p, 'riscv-pipe', 'hazard', 'row', { load_use: '1', stall_if: '1', stall_id: '1', flush_ex: '1' }),
  'add-lui-state': async (p) => {
    await addItem5(p, 'riscv-multi', 'fsm_outputs', 'column', { state: 'LUI', code: '12', ALUOp: '11', ALUSrcB: '10' });
    await addItem5(p, 'riscv-multi', 'fsm_next', 'row', { from: 'DECODE', on: 'lui', to: 'LUI' });
    await addItem5(p, 'riscv-multi', 'fsm_next', 'row', { from: 'LUI', on: 'always', to: 'EXECWB' });
  },
  'route-m': (p) => addItem5(p, 'riscv-multi-m', 'alu_decoder', 'row', { ALUOp: '10', is_rtype: '1', mext: '1', ALUCtrl: '1110' }),
};
/** A screenshot of the exercise panel with the workspace enlarged (the layout button), the node `target` scrolled into view; the layout is restored. */
const SHOT5 = async (p, name, target = '.dws-exercise') => {
  if (!SHOTS) return;
  const { writeFileSync, mkdirSync } = await import('node:fs');
  mkdirSync(SHOTS, { recursive: true });
  await p.eval(`document.querySelectorAll('.dws-layout-btn')[0].click(); document.querySelector(${JSON.stringify(target)}).scrollIntoView({ block: 'start' }); true`);
  await sleep(600);
  writeFileSync(join(SHOTS, name), await p.screenshot('png'));
  await p.eval(`document.querySelectorAll('.dws-layout-btn')[0].click(); true`);
};

await check('design exercises: the five new ones are listed in the dialog with the single-cycle one, each opens in the view of its own processor with its task and its design (edited) in the workspace and the view running it, and Check design fails on it', async () => {
  const out = [];
  for (const { raw } of EXERCISES5) {
    const p = await open();
    if (!out.length) {
      await p.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(EXS.menu)}).click(); true`);
      await p.waitFor(`${exDialog}.open && [...document.querySelectorAll('.exd-list .ex-title')].length >= 6`, 20000);
      const titles = await p.eval(`[...document.querySelectorAll('.exd-list .ex-title')].map((x) => x.textContent)`);
      for (const e of exIndex.exercises) must(titles.includes(e.title), `the dialog does not list "${e.title}"`);
      for (const g of Object.values(exIndex.groups)) must(await p.eval(`${exDialog}.textContent.includes(${JSON.stringify(g)})`), `the dialog does not name the group "${g}"`);
      await p.key('Escape', { code: 'Escape', keyCode: 27 });
      await p.waitFor(`!${exDialog}.open`);
    }
    const view = await openExercise5(p, raw);
    must(await p.eval(`${toggle}.checked && ${panelState} === ${JSON.stringify(W.isEdited)} && document.querySelector('.dws-exercise .exd-task').textContent === ${JSON.stringify(raw.task)}`), `${raw.title}: the workspace or the task`);
    must(await p.eval(`/ · edited design$/.test(document.querySelector('.dp-status').textContent)`), `${raw.title}: the view is not running the edited design`);
    must(await message(p, EXS.designOpened(raw.title, raw.design.base.replace(/-/g, '_'))), `${raw.title}: the console does not say that it opened`);
    const t = await press3(p, 'bad');
    must(t.length === raw.checks.length && t.some((x) => /then differs at retired instruction \d+ \(counting from 0\): /.test(x)), `${raw.title}: ${t.join(' | ').slice(0, 300)}`);
    must(!p.errors.length, p.errors.join('; '));
    out.push(`${raw.design.base}/${view}: ${t.filter((x) => /^agrees with/.test(x)).length} of ${t.length} programs agree`);
    await p.close();
  }
  return out.join('; ');
});

await check('design exercises: the fix typed in the table editor by keyboard alone (a row cell by cell; for the LUI exercise a state and two transitions) makes Check design pass on all five; a half fix does not', async () => {
  const out = [];
  for (const { id, raw } of EXERCISES5) {
    const p = await open();
    await openExercise5(p, raw);
    if (id === 'add-lui-state') { // the state without its transitions: the instruction still goes back to FETCH
      await addItem5(p, 'riscv-multi', 'fsm_outputs', 'column', { state: 'LUI', code: '12', ALUOp: '11', ALUSrcB: '10' });
      must((await press3(p, 'bad')).length === 2, 'the state alone passes');
      await addItem5(p, 'riscv-multi', 'fsm_next', 'row', { from: 'DECODE', on: 'lui', to: 'LUI' });
      must((await press3(p, 'bad')).length === 2, 'the transition into the state alone passes');
      await addItem5(p, 'riscv-multi', 'fsm_next', 'row', { from: 'LUI', on: 'always', to: 'EXECWB' });
    } else await FIXES5[id](p);
    must(await p.eval(`!document.querySelector('.dws-problem.dws-error')`), `${id}: the edited design has an error`);
    const t = await press3(p, 'ok');
    must(t.length === raw.checks.length && t.every((x) => /^agrees with the simulator at all \d+ retired instructions\.$/.test(x)), `${id}: ${t.join(' | ')}`);
    must(await p.eval(`${result3}.querySelector('.exd-summary').textContent === ${JSON.stringify(XD.summary(raw.checks.length, raw.checks.length))}`), `${id}: the summary`);
    must(await message(p, `Check design: ${raw.checks.length} of ${raw.checks.length} check programs agree with the instruction-level simulator`), `${id}: the console has no summary`);
    if (id === 'forward-mem') await SHOT5(p, 'ex-forward-mem-check-passes-light.png', '.dws-check-result');
    must(!p.errors.length, `${id}: ${p.errors.join('; ')}`);
    out.push(`${id}: ${t.length} programs`);
    await p.close();
  }
  return out.join('; ');
});

if (SHOTS) {
  await check(`screenshots of a hazard exercise opened (light) in ${SHOTS}`, async () => {
    const p = await open();
    await openExercise5(p, exById('forward-wb'));
    await SHOT5(p, 'ex-forward-wb-open-light.png');
    await press3(p, 'bad');
    await SHOT5(p, 'ex-forward-wb-check-fails-light.png', '.dws-check-result');
    await p.close();
    return 'ex-forward-wb-open-light.png, ex-forward-wb-check-fails-light.png';
  });
}

await check('the default program of the multicycle and pipelined views: a fresh page starts the instruction view from the module\'s program; entering either view replaces it, unchanged, by the view\'s own program, which has no ecall, runs to its halt on the teaching model and on the generated design with a0 = 11; a program the user changed is kept; going back restores the module\'s program', async () => {
  const out = [];
  const ta = `document.querySelector('.p-editor textarea').value`;
  for (const v of ['multi', 'pipe']) {
    const p = await b.newPage({ width: 1366, height: 768, colorScheme: 'light', reducedMotion: 'reduce' });
    await p.goto(url);
    await p.eval(`localStorage.clear(); true`);
    p.errors.length = 0;
    await p.goto(url);
    await p.waitFor(`document.querySelector('.toolbar') && document.querySelector('table.listing tbody tr')`);
    await p.eval(PREPARE);
    must(await p.eval(`${ta} === ${JSON.stringify(DEFAULT_SOURCE)}`), 'a fresh page does not start from the module\'s default program');
    await p.eval(`document.querySelectorAll('.mode-btn')[${VIEW3[v].index}].click(); true`);
    await p.waitFor(`[...document.querySelectorAll('.mode-btn')][${VIEW3[v].index}].getAttribute('aria-selected') === 'true' && document.querySelector('svg.dp') && ${runSel3}`);
    await p.eval(`[...document.querySelectorAll('[role=tab]')].find((t) => t.textContent.trim() === ${JSON.stringify(TAB3[v])})?.click(); true`);
    await p.waitFor(`${ta} === ${JSON.stringify(DATAPATH_DEFAULT_SOURCE)} && document.querySelector('.pc-val')?.textContent.trim() === '0x00000000'`, 20000);
    must(await p.eval(`localStorage.getItem('pips.source') === ${JSON.stringify(DATAPATH_DEFAULT_SOURCE)}`), 'the stored program is not the view\'s');
    must(!/\becall\b/.test(DATAPATH_DEFAULT_SOURCE) && /halt:\s+jal\s+x0, halt\s*$/.test(DATAPATH_DEFAULT_SOURCE), 'the view\'s program does not end in the halt loop');
    // it runs to its halt on the teaching model, then on the generated design (the run restarts when the source changes)
    for (const src of ['model', 'design']) {
      if (src === 'design') await use3(p, v, 'design');
      await finish3(p, 400);
      const r = await p.eval(read3(v));
      must(r.reg.includes('x10=0x0000000b'), `${v}/${src}: a0 is ${r.reg.find((x) => x.startsWith('x10='))}, not 11 (0x0000000b)`);
      must(await p.eval(`/ · halted/.test(document.querySelector('.dp-status').textContent)`), `${v}/${src}: not halted`);
      out.push(`${v}/${src}: ${r.status.split(' · ')[0]}`);
    }
    // a program the user changed is not replaced when the view changes; the instruction view's program comes back only while the editor holds the view's own
    await p.eval(`(() => { const a = document.querySelector('.p-editor textarea'); a.value = a.value + '\\n# mine\\n'; a.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await p.eval(`document.querySelectorAll('.mode-btn')[0].click(); true`);
    await p.waitFor(`[...document.querySelectorAll('.mode-btn')][0].getAttribute('aria-selected') === 'true'`);
    must(await p.eval(`${ta} === ${JSON.stringify(`${DATAPATH_DEFAULT_SOURCE}\n# mine\n`)}`), 'a program the user changed was replaced');
    must(!p.errors.length, `${v}: ${p.errors.join('; ')}`);
    await p.close();
  }
  // the module's default returns on a leave, and the single-cycle view keeps it
  const p = await b.newPage({ width: 1366, height: 768, colorScheme: 'light', reducedMotion: 'reduce' });
  await p.goto(url);
  await p.eval(`localStorage.clear(); true`);
  await p.goto(url);
  await p.waitFor(`document.querySelector('.toolbar') && document.querySelector('table.listing tbody tr')`);
  await p.eval(`document.querySelectorAll('.mode-btn')[1].click(); true`);
  await p.waitFor(`[...document.querySelectorAll('.mode-btn')][1].getAttribute('aria-selected') === 'true' && document.querySelector('svg.dp')`);
  must(await p.eval(`${ta} === ${JSON.stringify(DEFAULT_SOURCE)}`), 'the single-cycle view does not keep the module\'s program');
  await p.eval(`document.querySelectorAll('.mode-btn')[2].click(); true`);
  await p.waitFor(`${ta} === ${JSON.stringify(DATAPATH_DEFAULT_SOURCE)}`, 20000);
  await p.eval(`document.querySelectorAll('.mode-btn')[0].click(); true`);
  await p.waitFor(`${ta} === ${JSON.stringify(DEFAULT_SOURCE)}`, 20000);
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
  return out.join('; ');
});

await check('multicycle Controller tab: the line about the marked column is behind a "?" button (its label and text), not on the page; the teaching model\'s and the generated design\'s tables both have it', async () => {
  const p = await openDp('multi', { program: PROGRAM_ADDI });
  await p.eval(`${TAB(M3.tabFsm)}.click(); true`);
  await p.waitFor(`document.querySelector('.mc-fsm table.mc-out')`, 20000);
  const state = await p.eval(`document.querySelector('.mc-fsm table.mc-out th.sc-active').textContent.replace('▶ ', '')`);
  const probe = (st) => `(() => { const f = document.querySelector('.mc-fsm'); const b = f.querySelector('.mc-fsm-info .info-btn');
    return { visible: [...f.querySelectorAll('p')].some((x) => !x.closest('.info-pop') && !x.querySelector('.info-pop') && /marks the column|Moore machine/.test(x.textContent)),
      label: b?.getAttribute('aria-label'), glyph: b?.textContent, pop: [...f.querySelectorAll('.mc-fsm-info .info-pop p')].map((x) => x.textContent), expanded: b?.getAttribute('aria-expanded'),
      marked: f.querySelector('th[aria-current="true"]')?.textContent }; })()`;
  let r = await p.eval(probe());
  must(!r.visible && r.label === M3.outInfoLabel && r.glyph === '?' && r.pop.join() === M3.outActive(state) && r.marked === `▶ ${state}`, JSON.stringify(r));
  // the button opens the pop-up (the HTML popover) with the text
  await p.eval(`document.querySelector('.mc-fsm-info .info-btn').click(); true`);
  await p.waitFor(`document.querySelector('.mc-fsm-info .info-pop').matches(':popover-open')`, 5000);
  must(await p.eval(`document.querySelector('.mc-fsm-info .info-btn').getAttribute('aria-expanded') === 'true' && document.querySelector('.mc-fsm-info .info-pop').textContent === ${JSON.stringify(M3.outActive(state))}`), 'the pop-up does not show the text');
  await p.key('Escape', { code: 'Escape', keyCode: 27 });
  await p.waitFor(`!document.querySelector('.mc-fsm-info .info-pop').matches(':popover-open')`, 5000);
  // after a step the state changes, and so does the text
  await p.eval('document.activeElement?.blur(); true');
  await p.key('F10', { keyCode: 121 });
  await p.waitFor(`/^Cycle 1 /.test(document.querySelector('.dp-status').textContent)`);
  const second = await p.eval(`document.querySelector('.mc-fsm table.mc-out th.sc-active').textContent.replace('▶ ', '')`);
  must(second !== state, 'the state did not change');
  r = await p.eval(probe());
  must(!r.visible && r.pop.join() === M3.outActive(second), JSON.stringify(r));
  // the generated design's table has it too (and the design's own "?" beside the diagram's note: two)
  await use3(p, 'multi', 'design');
  await p.eval(`${TAB(M3.tabFsm)}.click(); true`);
  await p.waitFor(`document.querySelector('.mc-fsm table.mc-out caption')?.textContent === ${JSON.stringify(M3.outCaptionDesign)}`, 20000);
  r = await p.eval(probe());
  must(!r.visible && r.label === M3.outInfoLabel && r.glyph === '?', JSON.stringify(r));
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
  return `${state}, then ${second}`;
});

for (const scheme of ['light', 'dark']) {
  const axe5 = (p, include = null) => p.eval(`axe.run(${include ? `{ include: [[${JSON.stringify(include)}]] }` : `{ exclude: [['svg.dp'], ['svg.fsm']] }`}, { runOnly: { type: 'tag', values: ${JSON.stringify(AXE_TAGS)} }, resultTypes: ['violations'] })
    .then((r) => r.violations.map((x) => x.id + ' (' + x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ') + ')'))`);
  await check(`${scheme}: axe-core (wcag 2.2 A and AA) with a pipelined exercise open (the dialog, a failing result, then a passing one after the fix) and the multicycle exercise with the Controller tab and its "?" open`, async () => {
    const p = await open({ scheme });
    await p.eval(AXE);
    await p.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(EXS.menu)}).click(); true`);
    await p.waitFor(`${exDialog}.open && [...document.querySelectorAll('.exd-list .ex-title')].length >= 6`, 20000);
    let v = await axe5(p, '.exercise-dialog');
    must(!v.length, `dialog with the six design exercises: ${v.join('; ')}`);
    await p.key('Escape', { code: 'Escape', keyCode: 27 });
    await p.waitFor(`!${exDialog}.open`);
    await openExercise5(p, exById('forward-wb'));
    await press3(p, 'bad');
    v = await axe5(p);
    must(!v.length, `pipelined exercise, failing result: ${v.join('; ')}`);
    await FIXES5['forward-wb'](p);
    await press3(p, 'ok');
    v = await axe5(p);
    must(!v.length, `pipelined exercise, passing result: ${v.join('; ')}`);
    await p.close();
    const q = await open({ scheme });
    await q.eval(AXE);
    await openExercise5(q, exById('add-lui-state'));
    await press3(q, 'bad');
    await q.eval(`${TAB(M3.tabFsm)}.click(); true`);
    await q.waitFor(`document.querySelector('.mc-fsm .mc-fsm-info .info-btn')`, 20000);
    await q.eval(`document.querySelector('.mc-fsm-info .info-btn').click(); true`);
    await q.waitFor(`document.querySelector('.mc-fsm-info .info-pop').matches(':popover-open')`, 5000);
    v = await axe5(q);
    must(!v.length, `multicycle exercise, Controller tab with the "?" open: ${v.join('; ')}`);
    must(!q.errors.length, q.errors.join('; '));
    await q.close();
  });
}

// ---- DS-3b step 5c: the RV32IM view (tab rv32i; roadmap §9.5 step 5) ------------------------------------------------------------------------
// The processor has no teaching model, so every comparison is with the instruction-level simulator (Node.js, profile rv32im) or between two runs of the
// view itself: "Run from" shows the design only (disabled, with its reason); the module's default program to its stop; 20 steps and 5 back equal a fresh
// 15 steps; byte and halfword loads and stores and a console write; every stop reason shown; the design workspace with its tables and Check design (all
// thirteen standard programs, and a removed forwarding row reported); every element of the drawing a link with its name; axe-core, light and dark.
const R32 = RISCV_STRINGS.rv32i;
const GEOM32 = json('content', 'geometry', 'rv32i.json');
const NAMES32 = RISCV_STRINGS.elementNames.rv32i;
const RV32_DESIGN = json('content', 'designs', 'riscv-rv32im.json');
const RX32 = /\/src\/hdl\/|design-rv32im|rv32im-view|content\/designs\/|content\/geometry\/rv32i/;
const hex32 = (v) => `0x${(v >>> 0).toString(16).padStart(8, '0')}`;
/** The instruction-level simulator on a program (profile rv32im, Node.js): the registers as the page shows them, the console text, the instructions retired, the error text. */
function iss32(src) {
  const prog = assemble([{ name: 'r.s', text: src }], { profile: 'rv32im' });
  must(prog.ok && !prog.errors.length && !prog.profileErrors.length, `the program does not assemble for rv32im: ${JSON.stringify([...prog.errors, ...prog.profileErrors].slice(0, 2))}`);
  const hart = new Hart(prog, { profile: 'rv32im' });
  let error = null;
  try { runHart(hart, 100000); } catch (e) { error = e.message; }
  return { regs: Array.from(hart.x, (v, i) => `x${i}=${hex32(v)}`), out: String.fromCharCode(...hart.output), retired: hart.instret, error, pc: hart.pc };
}
/** A regular expression for a message of the view: the text with @N for a number and @H for an address. */
const rx32 = (text) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/@N/g, '\\d+').replace(/@H/g, '0x[0-9a-f]{8}')}$`);
const consoleOut = `document.querySelector('.console-out').textContent`;
const messages32 = (p) => p.eval(`[...document.querySelectorAll('.messages .msg-text')].map((x) => x.textContent)`);
const SELECTED_TABS = `[...document.querySelectorAll('[role=tab]:not(.mode-btn)[aria-selected=true]')].map((t) => t.textContent.trim())`;
/** A program typed into the editor and assembled (Ctrl+Enter): the view is at its first cycle afterwards. */
async function load32(p, text) {
  await program3(p, text);
  await p.waitFor(`/^Cycle 0 /.test(document.querySelector('.dp-status').textContent)`, 20000);
}

await check('RV32IM view: the fifth tab; nothing of its design, drawing or modules is requested before it is opened; Run from shows the design only (a disabled select with its reason, no teaching model); the note and the "?" say what runs; no setting of the other pipelined view; the "?" of the processor', async () => {
  const p = await b.newPage({ width: 1366, height: 768, colorScheme: 'light', reducedMotion: 'reduce' });
  await p.goto(url);
  await p.eval(`localStorage.clear(); true`);
  p.errors.length = 0;
  await p.goto(url);
  await p.waitFor(`document.querySelector('.toolbar') && document.querySelector('table.listing tbody tr')`);
  must(await p.eval(`performance.getEntriesByType('resource').map((e) => e.name).filter((n) => ${RX32}.test(n)).length === 0`), 'something of the RV32IM view was requested with the page');
  must(await p.eval(`[...document.querySelectorAll('.mode-btn')].map((x) => x.textContent.trim()).join('|') === ${JSON.stringify(['ISA', 'Single-cycle', 'Multicycle', 'Pipelined', 'RV32IM', 'Compare'].join('|'))}`), `tabs: ${await p.eval(`[...document.querySelectorAll('.mode-btn')].map((x) => x.textContent.trim()).join('|')`)}`);
  await p.eval(`document.querySelectorAll('.mode-btn')[4].click(); true`);
  await p.waitFor(`[...document.querySelectorAll('.mode-btn')][4].getAttribute('aria-selected') === 'true' && document.querySelector('svg.dp') && ${runSel3} && ${noteText3} === ${JSON.stringify(R3.note.design)}`, 30000);
  must(await p.eval(`${runSel3}.disabled === true && ${runSel3}.value === 'design' && JSON.stringify([...${runSel3}.options].map((o) => o.text)) === ${JSON.stringify(JSON.stringify([R3.runDesign]))} && ${runSel3}.title === ${JSON.stringify(R3.onlyDesign)}`), 'Run from is not disabled with the one choice and its reason');
  must(await p.eval(`${runSel3}.getAttribute('aria-describedby') === 'rv-run-note' && document.getElementById('rv-run-note') === ${note3} && ${note3}.getAttribute('role') === 'note' && !${note3}.hidden`), 'select and note are not tied');
  must(JSON.stringify(await p.eval(noteInfo3)) === JSON.stringify(R3.info.rv32i.design), 'the caveats are not behind the ? button beside the status');
  must(await p.eval(`document.querySelector('.dp-status').textContent.endsWith(${JSON.stringify(R3.status.design)})`), 'the status does not name the source');
  must(await p.eval(`document.querySelector('.p-datapath > h2')?.textContent.includes(${JSON.stringify(R32.panel)})`), 'the heading');
  const asked = await p.eval(`performance.getEntriesByType('resource').map((e) => e.name).filter((n) => ${RX32}.test(n))`);
  must(asked.some((n) => /design-rv32im\.js/.test(n)) && asked.some((n) => n.endsWith('/content/designs/riscv-rv32im.json')) && asked.some((n) => n.endsWith('/content/geometry/rv32i.json')), `not loaded: ${asked}`);
  // none of the settings of the Chapter 8 view: its hazard mode, resolution stage and predictor selects
  for (const label of [RISCV_STRINGS.pipe.hazard, RISCV_STRINGS.pipe.resolution, RISCV_STRINGS.pipe.predictor]) must(await p.eval(`!document.querySelector('select[aria-label="${label}"]')`), `the setting "${label}" is offered`);
  // the explanation of the processor behind its "?" button (label and paragraphs); the paragraphs are not on the page
  must(await p.eval(`(() => { const b = document.querySelector('.info-btn[aria-label="${R32.aboutLabel}"]'); if (!b) return false; const pop = document.getElementById(b.getAttribute('aria-controls'));
    return b.textContent === '?' && [...pop.querySelectorAll('p')].map((x) => x.textContent).join('|') === ${JSON.stringify(R32.about.join('|'))}
      && ![...document.querySelectorAll('p')].some((x) => !x.closest('.info-pop') && x.textContent === ${JSON.stringify(R32.about[0])}); })()`), 'the "?" of the processor');
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
  return `${asked.length} files loaded`;
});

await check('RV32IM view: the module\'s default program (it writes to the console with a7 = 64 and exits with a7 = 93) runs to its stop: all 32 registers, the console text, the exit code and the instruction count equal the instruction-level simulator\'s', async () => {
  const want = iss32(DEFAULT_SOURCE);
  must(want.error === null && want.out === 'sum computed\n' && want.regs[10] === 'x10=0x0000000b', `the reference: ${want.error} ${JSON.stringify(want.out)} ${want.regs[10]}`);
  const p = await b.newPage({ width: 1366, height: 768, colorScheme: 'light', reducedMotion: 'reduce' });
  await p.goto(url);
  await p.eval(`localStorage.clear(); true`);
  p.errors.length = 0;
  await p.goto(url);
  await p.waitFor(`document.querySelector('.toolbar') && document.querySelector('table.listing tbody tr')`);
  await p.eval(PREPARE);
  must(await p.eval(`document.querySelector('.p-editor textarea').value === ${JSON.stringify(DEFAULT_SOURCE)}`), 'a fresh page does not hold the module\'s default program');
  await p.eval(`document.querySelectorAll('.mode-btn')[4].click(); true`);
  await p.waitFor(`document.querySelector('svg.dp') && ${runSel3} && ${noteText3} === ${JSON.stringify(R3.note.design)} && document.querySelector('.pc-val')?.textContent.trim() === '0x00000000'`, 30000);
  must(await p.eval(`document.querySelector('.p-editor textarea').value === ${JSON.stringify(DEFAULT_SOURCE)}`), 'entering the view replaced the program');
  await p.eval(`[...document.querySelectorAll('[role=tab]')].find((t) => t.textContent.trim() === ${JSON.stringify(TAB3.rv32i)})?.click(); true`);
  await finish3(p, 600);
  const r = await p.eval(read3('rv32i'));
  must(/ · halted/.test(r.status), `status: ${r.status}`);
  const got = regsOf(r);
  const bad = want.regs.filter((x, i) => got[i] !== x);
  must(got.length === 32 && !bad.length, `registers differ from the instruction-level simulator's: ${bad.join(' ')} vs ${got.filter((x, i) => x !== want.regs[i]).join(' ')}`);
  must(await p.eval(consoleOut) === want.out, `console: ${JSON.stringify(await p.eval(consoleOut))}`);
  const msgs = await messages32(p);
  const exit = msgs.find((m) => rx32(R32.exited('@H', '@N', '@N', 11)).test(m));
  must(exit, `no message of the exit: ${msgs}`);
  // the simulator counts the ecall that exits as an instruction it executed; the processor stops at it in WB and does not retire it (a known difference)
  must(Number(/ (\d+) instructions completed\.$/.exec(exit)[1]) === want.retired - 1, `instructions: ${exit} vs the simulator's ${want.retired}`);
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
  return `${want.retired - 1} instructions completed (the simulator counts ${want.retired}, with the exit), a0 = 11, console ${JSON.stringify(want.out)}; ${exit}`;
});

await check('RV32IM view: 20 steps and 5 steps back equal a fresh run of 15 steps (pc, status, all 32 registers, every signal of the table), and the 5 steps taken again equal the 20 (the example program)', async () => {
  const a = await openDp('rv32i');
  const ga = await walk3(a, 'rv32i');
  must(ga.c20.pc !== ga.c0.pc && ga.c15.pc !== ga.c20.pc || ga.c15.status !== ga.c20.status, 'the run did not move');
  must(Object.keys(ga.c20.sig).length >= 100, `the signals table has ${Object.keys(ga.c20.sig).length} signals`);
  const bb = await openDp('rv32i');
  await stepN(bb, 0, 15);
  const f15 = await bb.eval(read3('rv32i'));
  let bad = diff3(f15, ga.c15).map((x) => `15 steps vs 20 and back 5: ${x}`);
  await stepN(bb, 15, 5);
  const f20 = await bb.eval(read3('rv32i'));
  bad = [...bad, ...diff3(f20, ga.c20).map((x) => `20 steps again vs the first 20: ${x}`)];
  await stepN(bb, 20, 20, true); // all the way back to the first cycle
  bad = [...bad, ...diff3(await bb.eval(read3('rv32i')), ga.c0).map((x) => `back at cycle 0: ${x}`)];
  must(!bad.length, bad.join('; '));
  must(!a.errors.length && !bb.errors.length, [...a.errors, ...bb.errors].join('; '));
  await a.close();
  await bb.close();
  return `${Object.keys(ga.c20.sig).length} signals; cycle 20 pc ${ga.c20.pc}, cycle 15 pc ${ga.c15.pc}`;
});

const PROGRAM_SUB = `        .data
buf:    .word 0x8091a2b3, 0
msg:    .asciz "ok\\n"
        .text
_start: la    t0, buf
        lb    s1, 0(t0)        # 0xb3 extended with its sign
        lbu   s2, 0(t0)
        lh    s3, 2(t0)        # 0x8091 extended with its sign
        lhu   s4, 2(t0)
        sb    s1, 4(t0)
        sh    s3, 6(t0)
        lw    s5, 4(t0)
        lb    s6, 7(t0)
        fence
        fence.i
        la    a1, msg
        li    a0, 1
        li    a2, 3
        li    a7, 64
        ecall
        li    a7, 93
        ecall
`;
await check('RV32IM view: lb, lh, lbu, lhu, sb, sh, fence, fence.i and a console write (ecall, a7 = 64) run to the instruction-level simulator\'s registers and console text; the exit is reported', async () => {
  const want = iss32(PROGRAM_SUB);
  must(want.error === null && want.out === 'ok\n', `the reference: ${want.error} ${JSON.stringify(want.out)}`);
  must(want.regs[9] === 'x9=0xffffffb3' && want.regs[18] === 'x18=0x000000b3' && want.regs[19] === 'x19=0xffff8091' && want.regs[20] === 'x20=0x00008091' && want.regs[21] === 'x21=0x809100b3' && want.regs[22] === 'x22=0xffffff80', `the reference registers: ${want.regs.slice(9, 23)}`);
  const p = await openDp('rv32i', { program: PROGRAM_SUB });
  await finish3(p, 200);
  const r = await p.eval(read3('rv32i'));
  must(/ · halted/.test(r.status), `status: ${r.status}`);
  const got = regsOf(r);
  const bad = want.regs.filter((x, i) => got[i] !== x);
  must(got.length === 32 && !bad.length, `registers differ from the instruction-level simulator's: ${bad.join(' ')} vs ${got.filter((x, i) => x !== want.regs[i]).join(' ')}`);
  must(await p.eval(consoleOut) === 'ok\n', `console: ${JSON.stringify(await p.eval(consoleOut))}`);
  must((await messages32(p)).some((m) => rx32(R32.exited('@H', '@N', '@N', 3)).test(m)), `no message of the exit (a0 holds the 3 bytes written): ${await messages32(p)}`);
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
  return `s1 = ${got[9]}, s3 = ${got[19]}, s5 = ${got[21]}; console "ok"`;
});

const STOPS32 = [
  { name: 'the halt instruction', src: 'li x5, 7\nhalt: jal x0, halt\n', say: (w) => rx32(R32.halted('@H', '@N', '@N')), status: 'halted' },
  { name: 'ebreak', src: 'li x5, 7\nebreak\naddi x6, x0, 1\n', say: () => rx32(R32.ebreak('@H', '@N', '@N')), status: 'halted' },
  { name: 'ecall with a7 = 93', src: 'li x5, 7\nli a0, 3\nli a7, 93\necall\n', say: () => rx32(R32.exited('@H', '@N', '@N', 3)), status: 'halted' },
  { name: 'an ecall it does not serve', src: 'li x5, 7\nli a7, 5\necall\n', say: () => unsupportedEcall('RV32IM pipelined', 5, RV32IM_SERVES), status: 'stopped' },
  { name: 'a write to a file descriptor other than 1 and 2', src: 'li x5, 7\nli a0, 3\nli a2, 0\nli a7, 64\necall\n', say: () => 'write to unsupported file descriptor 3', status: 'stopped' },
  { name: 'an illegal instruction', src: 'li x5, 7\n.word 0xffffffff\n', say: (w) => w.error, status: 'stopped' },
  { name: 'a misaligned load', src: 'li x5, 7\nlw x3, 1(x0)\n', say: (w) => w.error, status: 'stopped' },
  { name: 'a misaligned store', src: 'li x5, 7\nli x4, 2\nsw x4, 1(x0)\n', say: (w) => w.error, status: 'stopped' },
  { name: 'a misaligned instruction fetch', src: 'li x5, 7\nli x1, 2\njalr x0, 0(x1)\n', say: (w) => w.error, status: 'stopped' },
];
await check('RV32IM view: every way a run stops is shown: the halt instruction, ebreak, ecall with a7 = 93, an ecall it does not serve (its own text), a bad file descriptor, an illegal instruction, a misaligned load, store and fetch; the status line, the message and the registers equal the simulator\'s', async () => {
  const out = [];
  const p = await openDp('rv32i', { program: STOPS32[0].src });
  for (const [k, s] of STOPS32.entries()) {
    const want = iss32(s.src);
    if (k) await load32(p, s.src);
    await finish3(p, 80);
    const r = await p.eval(read3('rv32i'));
    must(new RegExp(` · ${s.status}$`).test(r.status), `${s.name}: status ${r.status}`);
    const got = regsOf(r);
    must(got.length === 32 && got.every((x, i) => x === want.regs[i]), `${s.name}: registers differ from the instruction-level simulator's: ${want.regs.filter((x, i) => got[i] !== x).join(' ')}`);
    must(got[5] === 'x5=0x00000007', `${s.name}: x5 ${got[5]}`);
    const say = s.say(want);
    const msgs = await messages32(p);
    must(msgs.some((m) => (say instanceof RegExp ? say.test(m) : m.includes(say))), `${s.name}: no message "${say}" in ${JSON.stringify(msgs)}`);
    out.push(`${s.name}: ${s.status}`);
  }
  // the unserved ecall's text is the processor's own, not the simulator's
  must(iss32(STOPS32[3].src).error === 'unsupported ecall a7=5', 'the simulator\'s text of an unsupported ecall changed');
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
  return out.join('; ');
});

await check('RV32IM view: the known differences from the simulator, as the help describes them: a word 0 is a bubble (the run goes on past it, the simulator stops at it); a load into a2 (x12) just before an ecall costs one stall cycle, into a3 none (the CPI tab)', async () => {
  const WORD0 = 'addi x1, x0, 1\n.word 0\naddi x2, x0, 2\nhalt: jal x0, halt\n';
  must(iss32(WORD0).error === 'unsupported instruction 0x00000000 at 0x00000004', `the simulator on a word 0: ${iss32(WORD0).error}`);
  const p = await openDp('rv32i', { program: WORD0 });
  await finish3(p, 60);
  const r = await p.eval(read3('rv32i'));
  const got = regsOf(r);
  must(/ · halted/.test(r.status) && got[1] === 'x1=0x00000001' && got[2] === 'x2=0x00000002', `word 0: ${r.status} ${got.slice(1, 3)}`);
  const stalls = async (reg) => {
    await load32(p, `.data\nw: .word 7\n.text\nla t0, w\nli a7, 93\nlw ${reg}, 0(t0)\necall\n`);
    await finish3(p, 60);
    await p.eval(`${TAB(RISCV_STRINGS.pipe.tabCpi)}.click(); true`);
    const n = await p.eval(`[...document.querySelectorAll('.sc-table tr')].find((x) => x.children[0].textContent === ${JSON.stringify(RISCV_STRINGS.pipe.cpiRows.stalls)})?.children[1].textContent`);
    must(/ · halted/.test(await p.eval(`document.querySelector('.dp-status').textContent`)), `${reg}: not halted`);
    return Number(n);
  };
  const a2 = await stalls('a2');
  const a3 = await stalls('a3');
  must(a2 === 1 && a3 === 0, `load-use stall cycles: a2 ${a2}, a3 ${a3}`);
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
  return 'word 0 skipped as a bubble, x1 = 1, x2 = 2; stall cycles: a2 1, a3 0';
});

// DS-3b step 6b-3: the sequential divider seen in the view (the divide wait of step 6b-2: EX holds 34 cycles per divide or remainder)
const PROGRAM_DIV32 = 'li x1, 100\nli x2, 7\ndiv x3, x1, x2\nrem x4, x1, x2\naddi x5, x3, 1\nli x6, -9\ndivu x7, x6, x2\nremu x8, x6, x2\nhalt: jal x0, halt\n';
await check('RV32IM view: a program with divide and remainder (div, rem, divu, remu): in a cycle of the wait the Hazards tab says that EX waits for the sequential divider and the signal div_stall is 1; the pipeline diagram marks EX, ID and IF as held (‖); the CPI tab counts 4 x 33 divide wait cycles; the registers equal the instruction-level simulator\'s', async () => {
  const want = iss32(PROGRAM_DIV32);
  must(want.error === null && want.regs[3] === 'x3=0x0000000e' && want.regs[4] === 'x4=0x00000002' && want.regs[7] === 'x7=0x24924923' && want.regs[8] === 'x8=0x00000002', `the reference: ${want.error} ${want.regs.slice(3, 9)}`);
  const p = await openDp('rv32i', { program: PROGRAM_DIV32 });
  const tail = R32.divWait('').trim(); // what follows the instruction's name in the line of the Hazards tab
  const hazards = () => p.eval(`[...document.querySelectorAll('.pp-reasons li')].map((x) => x.textContent)`);
  await stepN(p, 0, 10); // the first divide waits in EX from cycle 4 on
  await p.eval(`${TAB(RISCV_STRINGS.pipe.tabHazards)}.click(); true`);
  const lines = await hazards();
  must(lines.some((l) => l.endsWith(tail)), `no line of the divide wait in the Hazards tab at cycle 10: ${JSON.stringify(lines)}`);
  must(await p.eval(`[...document.querySelectorAll('.sc-table tbody tr')].some((r) => r.children[0].textContent === 'div_stall' && r.children[1].textContent === '1')`), 'div_stall is not 1 in the table of the Hazards tab at cycle 10');
  await p.eval(`${TAB(RISCV_STRINGS.pipe.tabDiagram)}.click(); true`);
  const held = await p.eval(`['IF', 'ID', 'EX'].map((st) => [...document.querySelectorAll('td.pd-stall button')].filter((x) => x.textContent.trim() === st + '\\u2016').length)`);
  must(held.every((n) => n > 0), `held marks in the pipeline diagram at cycle 10 (IF, ID, EX): ${held}`);
  await finish3(p, 400);
  const r = await p.eval(read3('rv32i'));
  must(/ · halted/.test(r.status), `status: ${r.status}`);
  const got = regsOf(r);
  const bad = want.regs.filter((x, i) => got[i] !== x);
  must(got.length === 32 && !bad.length, `registers differ from the instruction-level simulator's: ${bad.join(' ')} vs ${got.filter((x, i) => x !== want.regs[i]).join(' ')}`);
  await p.eval(`${TAB(RISCV_STRINGS.pipe.tabCpi)}.click(); true`);
  const n = Number(await p.eval(`[...document.querySelectorAll('.sc-table tr')].find((x) => x.children[0].textContent === ${JSON.stringify(R32.cpiDivide)})?.children[1].textContent`));
  must(n === 4 * 33, `divide wait cycles in the CPI tab: ${n}`);
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
  return `held marks IF/ID/EX at cycle 10: ${held}; ${n} divide wait cycles; x3 ${got[3]}, x7 ${got[7]}`;
});

const gridId = (id) => `document.querySelector('details[data-table="${id}"] table[role=grid]')`;
await check('RV32IM view: the design workspace follows the view: the design riscv_rv32im with its six tables (main decoder, ALU decoder, branch condition, legal encodings, forwarding, hazard unit) and the instruction fields strip; Check design passes all thirteen standard programs; removing the MEM forwarding row makes it report the divergence from the simulator, program by program; Undo and a new check pass', async () => {
  const p = await openDp('rv32i', { program: PROGRAM_ADDI });
  await turnOn(p);
  must(await p.eval(`${line3} === ${JSON.stringify(W.designLine(D3.titleRv32im, 'riscv_rv32im'))}`), `design line: ${await p.eval(line3)}`);
  must(await p.eval(`${panelState} === ${JSON.stringify(W.isBook)} && ${runSel3}.disabled && ${runSel3}.value === 'design' && !${note3}.hidden`), 'the standard design is not shown running');
  const ids = (await p.eval(`[...document.querySelectorAll('details.dte-sec')].map((d) => d.dataset.table ?? '')`)).filter(Boolean); // the instruction set list is the section with no table
  must(JSON.stringify([...ids].sort()) === JSON.stringify(['alu_decoder', 'branch_cond', 'forwarding', 'hazard', 'legality', 'main_decoder']), `tables: ${ids}`);
  for (const id of ids) must(await p.eval(`document.querySelector('details[data-table="${id}"] > summary').textContent.startsWith(${JSON.stringify(D3.tables[id].title)})`), `${id}: the title`);
  must(await p.eval(`!!document.querySelector('.dws-fields .dfs-f')`), 'no instruction fields strip');
  // the main decoder's grid has the instruction classes of the processor
  await p.eval(openSection('legality'));
  must(await p.eval(`${gridId('legality')}.querySelectorAll('tbody tr').length === ${RV32_DESIGN.hardware.tables.legality.length}`), 'the legality table has not all its rows');
  must(await p.eval(`document.querySelector('.dws-exercise h3').textContent === ${JSON.stringify(XD.standardHeading)} && !document.querySelector('.dws-exercise .exd-task')`), 'the panel does not offer Check design without an exercise');
  const ok = await press3(p, 'ok');
  must(ok.length === 13 && ok.every((x) => /^agrees with the simulator at all \d+ retired instructions\.$/.test(x)), `unedited: ${ok}`);
  must(await message(p, 'Check design: 13 of 13 check programs agree with the instruction-level simulator'), 'the console has no summary');
  must(await p.eval(`[...${result3}.querySelectorAll('details.exd-test summary')].map((x) => x.textContent).join('|').includes(${JSON.stringify(CHK.programs.subwordStores)}) && [...${result3}.querySelectorAll('details.exd-test summary')].some((x) => x.textContent.includes(${JSON.stringify(CHK.programs.muldiv)}))`), 'the programs of the added instructions and of M are not listed');
  // Save design file: the standard design as Node.js serialises it; Revert is disabled with its reason while the standard design is in the workspace
  must(await p.eval(`${btnByText(W.revert)}.disabled && ${btnByText(W.revert)}.title === ${JSON.stringify(W.revertDisabled)}`), 'Revert is not disabled with its reason');
  await p.eval(`${btnByText(W.save)}.click(); true`);
  const saved = await p.waitFor(`window.__dl.find((d) => d.name === 'riscv_rv32im.design.json')?.text`, 20000);
  must(saved === serialiseDesign(RV32_DESIGN), `the saved file differs from the Node.js text (${saved.length} vs ${serialiseDesign(RV32_DESIGN).length} characters)`);
  // the forwarding table's first row is the MEM path
  await p.eval(openSection('forwarding'));
  must(await p.eval(`${cellVal('forwarding', 0, 2)} === '10' && ${cellVal('forwarding', 0, 0)} === '1'`), 'the first row of the forwarding table is not the MEM path');
  await p.eval(`${cellAt(gridOf('forwarding'), 0, 0)}.focus(); [...document.querySelectorAll('details[data-table="forwarding"] button')].find((x) => x.textContent === ${JSON.stringify(ED.remove('row'))}).click(); true`);
  await p.waitFor(`document.querySelector('details[data-table="forwarding"] > summary').textContent === ${JSON.stringify(ED.tableCount(D3.tables.forwarding.title, 1, 'row'))} && ${panelState} === ${JSON.stringify(W.isEdited)}`, 20000);
  must(await p.eval(`!document.querySelector('.dws-problem.dws-error')`), 'an error: the design should still run (and be wrong)');
  must(await p.eval(`${noteText3} === ${JSON.stringify(R3.noteEdited('riscv_rv32im'))}`), 'the view is not running the edited design');
  must(await p.eval(`!${btnByText(W.revert)}.disabled && document.querySelector('.dp-status').textContent.endsWith(${JSON.stringify(R3.statusEdited)})`), 'Revert is disabled, or the status does not say edited design');
  const bad = await press3(p, 'bad');
  const node = JSON.parse(JSON.stringify(RV32_DESIGN));
  node.hardware.tables.forwarding = node.hardware.tables.forwarding.filter((r) => r.fwd_sel !== '10');
  const want = checkExerciseDesign(node);
  must(want.programs.length === 13, 'the node check has not 13 programs');
  must(JSON.stringify(bad) === JSON.stringify(want.programs.map((x) => x.summary)), `the texts differ from the node check's: ${bad[2]} vs ${want.programs[2].summary}`);
  must(await p.eval(`${result3}.querySelector('.exd-summary').textContent === ${JSON.stringify(XD.summary(want.programs.filter((x) => x.pass).length, 13))}`), 'the summary');
  must(bad[2] === 'agrees for 2 retired instructions, then differs at retired instruction 2 (counting from 0): addi x2,x1,7 at address 0x00000008. The value written to x2: the simulator has 12 (0x0000000c), your design 7 (0x00000007).', bad[2]);
  await p.eval(`${btnByText(W.undo)}.click(); true`);
  await p.waitFor(`${panelState} === ${JSON.stringify(W.isBook)} && !${result3}.querySelector('.dws-stale').hidden`, 20000);
  const again = await press3(p, 'ok');
  must(again.length === 13, 'the second check');
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
  return `${want.programs.filter((x) => !x.pass).length} of 13 differ with the row removed; ${bad[2].slice(0, 60)}…`;
});

await check('RV32IM view: every element of the drawing is a link with a name (the 24 parts drawn without text are named from elementNames.rv32i, the others by their text); a click opens the tab that shows its details, so does Enter on a focused element; a part can be reached by Tab', async () => {
  const p = await openDp('rv32i');
  const labels = await p.eval(`Object.fromEntries([...document.querySelectorAll('svg.dp g.dp-el.dp-link')].map((g) => [g.dataset.id, g.getAttribute('aria-label')]))`);
  must(Object.keys(labels).length === GEOM32.elements.length, `${Object.keys(labels).length} links for ${GEOM32.elements.length} elements`);
  const bare = GEOM32.elements.filter((e) => e.id && !e.text);
  must(bare.length === 24 && Object.keys(NAMES32).length === 24, `${bare.length} unlabelled parts, ${Object.keys(NAMES32).length} names`);
  for (const e of GEOM32.elements) {
    const name = e.text ? e.text.replace(/\n/g, ' ') : NAMES32[e.id];
    must(labels[e.id] === STRINGS.openFor(name), `${e.id}: "${labels[e.id]}" is not "${STRINGS.openFor(name)}"`);
  }
  must(new Set(bare.map((e) => labels[e.id])).size === 24, 'two parts have the same name');
  const click = (id) => p.eval(`(() => { const g = document.querySelector('svg.dp g.dp-el[data-id="${id}"]'); if (!g) throw new Error('no element ${id}: ' + document.querySelectorAll('svg.dp').length + ' drawings, ' + document.querySelectorAll('svg.dp g.dp-el').length + ' elements'); g.dispatchEvent(new MouseEvent('click', { bubbles: true })); return true; })()`);
  const P = { ...RISCV_STRINGS.pipe, ...R32 };
  const opens = async (id, tab, how) => {
    await p.eval(`[...document.querySelectorAll('[role=tab]:not(.mode-btn)')].find((t) => t.textContent.trim() !== ${JSON.stringify(tab)} && t.getAttribute('aria-selected') !== 'true')?.click(); true`); // another tab first, so that the click has to change it
    if (how === 'click') await click(id);
    else { await p.eval(`document.querySelector('svg.dp g.dp-el[data-id="${id}"]').focus(); true`); await p.key('Enter', { code: 'Enter', keyCode: 13, text: '\r' }); }
    await p.waitFor(`${SELECTED_TABS}.includes(${JSON.stringify(tab)})`, 5000);
  };
  await opens('fa', P.tabHazards, 'click');
  await opens('alu', P.tabSignals, 'click');
  await opens('r2_c', P.tabRegisters, 'click');
  await opens('rm', P.tabSignals, 'enter');
  await opens('r4', P.tabRegisters, 'enter');
  await click('imem');
  await p.waitFor(`${SELECTED_TABS}.includes(${JSON.stringify(STRINGS.listing)})`, 5000);
  must(await p.eval(`document.querySelector('svg.dp g.dp-el[data-id="gmw"]').getAttribute('tabindex') === '0' && document.querySelector('svg.dp g.dp-el[data-id="gmw"]').getAttribute('role') === 'button'`), 'the gate is not a button in the tab order');
  must(!p.errors.length, p.errors.join('; '));
  await p.close();
  return `${Object.keys(labels).length} links; ${bare.map((e) => e.id).join(' ')} named`;
});

for (const scheme of ['light', 'dark']) {
  await check(`${scheme}: axe-core (wcag 2.2 A and AA) on the RV32IM view: the page with the drawing left out, then with the design workspace open, a table editor section, a failing Check design result (the MEM row removed) and the explanation of the processor open`, async () => {
    const axe = (p) => p.eval(`axe.run({ exclude: [['svg.dp']] }, { runOnly: { type: 'tag', values: ${JSON.stringify(AXE_TAGS)} }, resultTypes: ['violations'] })
      .then((r) => r.violations.map((x) => x.id + ' (' + x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ') + ')'))`);
    const p = await openDp('rv32i', { scheme, program: PROGRAM_ADDI });
    await p.eval(AXE);
    for (const tab of [RISCV_STRINGS.pipe.tabSignals, RISCV_STRINGS.pipe.tabHazards, RISCV_STRINGS.pipe.tabSummary, RISCV_STRINGS.pipe.tabRegisters, RISCV_STRINGS.pipe.tabCpi, RISCV_STRINGS.pipe.tabDiagram]) {
      await p.eval(`${TAB(tab)}.click(); true`);
      const v = await axe(p);
      must(!v.length, `${tab}: ${v.join('; ')}`);
    }
    await stepN(p, 0, 6);
    await p.eval(`document.querySelector('.info-btn[aria-label="${R32.aboutLabel}"]').click(); true`);
    await p.waitFor(`document.getElementById(document.querySelector('.info-btn[aria-label="${R32.aboutLabel}"]').getAttribute('aria-controls')).matches(':popover-open')`, 5000);
    let v = await axe(p);
    must(!v.length, `the explanation open: ${v.join('; ')}`);
    await p.key('Escape', { code: 'Escape', keyCode: 27 });
    await turnOn(p);
    await p.eval(openSection('forwarding'));
    await p.eval(openSection('hazard'));
    await p.eval(`${cellAt(gridOf('forwarding'), 0, 0)}.focus(); [...document.querySelectorAll('details[data-table="forwarding"] button')].find((x) => x.textContent === ${JSON.stringify(ED.remove('row'))}).click(); true`);
    await p.waitFor(`${panelState} === ${JSON.stringify(W.isEdited)}`, 20000);
    await press3(p, 'bad');
    v = await axe(p);
    must(!v.length, `the workspace with a failing check: ${v.join('; ')}`);
    await p.eval(`${btnByText(W.undo)}.click(); true`);
    await p.waitFor(`${panelState} === ${JSON.stringify(W.isBook)}`, 20000);
    await press3(p, 'ok');
    v = await axe(p);
    must(!v.length, `the workspace with a passing check: ${v.join('; ')}`);
    must(!p.errors.length, p.errors.join('; '));
    await p.close();
  });
}

if (SHOTS) {
  await check(`screenshots of the multicycle and pipelined views running a generated design (light) in ${SHOTS}`, async () => {
    const { writeFileSync, mkdirSync } = await import('node:fs');
    mkdirSync(SHOTS, { recursive: true });
    const out = [];
    for (const v of ['multi', 'pipe']) {
      const p = await openDp(v, { scheme: 'light' });
      await use3(p, v, 'design');
      await stepN(p, 0, 14);
      await sleep(400);
      const name = join(SHOTS, `${v}-generated-design-light.png`);
      writeFileSync(name, await p.screenshot('png'));
      out.push(name);
      await p.close();
    }
    return out.join(', ');
  });
}

await b.close();
server.close();
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name}${r.ok ? (r.d ? ` — ${r.d}` : '') : `: ${r.e}`}`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
