// hdl-ds4-smoke.mjs -- the datapath editing of HDL Design Studio DS-4 (roadmap §9.6) in a headless Chrome or Edge:
//   - the single-cycle view's design workspace shows the datapath editor: the locked Chapter 6 drawing (13 blocks), the components list
//     (the drawn components; the parts inside the blocks are not listed), the forms;
//   - the jalr path taken out and built again through the editor's forms alone (list, Remove, Remove TargetSrc, Add a multiplexer, its four
//     connections typed, Add control signal): the drawing gains the multiplexer and its wires, the checks end with no error, Undo returns
//     step by step to the standard design;
//   - the RV32IM view highlights the connections each cycle uses (derived from the design, step 3), with its signal flow controls;
//   - SAP-1 (when its design entry is present): the bus view's design workspace with the datapath editor drawn from the design's own layout;
//   - axe-core (WCAG 2.2 A and AA, the drawings left out) light and dark with the editor open, a component selected; no horizontal scroll
//     at 1366 x 768 and at 360 px.
//   node tools/hdl-ds4-smoke.mjs [--browser chrome|edge] [--only <text>] [--screenshots <directory>]
// Exit status 1 if any check fails. Development only (axe-core is a development dependency).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { launch } from './browser.mjs';
import { startServer } from './serve.mjs';
import { STRINGS } from '../src/ui/strings.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const BROWSER = opt('--browser') ?? 'chrome';
const ONLY = opt('--only');
const SHOTS = opt('--screenshots'); // a directory: pictures of the editors, for review
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const PROGRAM = readFileSync(join(ROOT, 'content/examples/ch06-full.s'), 'utf8');
const G = STRINGS.designWs.graph;

const { server, url } = await startServer({ port: 0 });
const b = await launch(BROWSER);
if (!b) { console.log(`${BROWSER}: not installed`); process.exit(1); }
const results = [];
const check = async (name, f) => {
  if (ONLY && !name.includes(ONLY)) return;
  try { results.push({ name, ok: true, d: await f() }); } catch (e) { results.push({ name, ok: false, e: String(e.message ?? e) }); }
};
const must = (c, m) => { if (!c) throw new Error(m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const dge = `document.querySelector('.design-ws section.dge')`;
async function openSingle({ scheme = 'light', width = 1366, height = 768 } = {}) {
  const p = await b.newPage({ width, height, colorScheme: scheme, reducedMotion: 'reduce' });
  await p.goto(url);
  await p.eval('localStorage.clear(); true');
  await p.goto(url);
  await p.waitFor(`document.querySelector('.toolbar') && document.querySelector('table.listing tbody tr')`);
  await p.eval(`(() => { const a = document.querySelector('.p-editor textarea'); a.value = ${JSON.stringify(PROGRAM)}; a.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await p.key('Enter', { keyCode: 13, modifiers: 2 });
  await p.eval(`document.querySelectorAll('.mode-btn')[1].click(); true`);
  await p.waitFor(`document.querySelector('svg.dp') && document.querySelector('.p-datapath .dws-toggle input')`);
  await p.eval(`document.querySelector('.p-datapath .dws-toggle input').click(); true`);
  await p.waitFor(`${dge} && !${dge}.hidden && ${dge}.querySelector('svg.dge-dp')`, 30000);
  must(await p.eval(`document.querySelector('.design-ws .dws-tabs [data-tab="datapath"]').getAttribute('aria-selected') === 'true'`), 'the Datapath tab is not chosen first');
  return p;
}
const live = `document.querySelector('.design-ws section.dge .sr-only[aria-live]')?.textContent`;
const btn = (key) => `document.querySelector('.design-ws [data-dge="${key}"]')`;
const set = (p, key, value) => p.eval(`(() => { const i = ${btn(key)}; i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
const press = async (p, key, said) => {
  await p.eval(`(() => { const x = ${btn(key)}; if (!x) throw new Error('no ${key}'); x.focus(); x.click(); return true; })()`);
  if (said) await p.waitFor(`(${live} ?? '').includes(${JSON.stringify(said)})`, 20000);
};
const pick = async (p, id) => { await set(p, 'list', id); await p.waitFor(`${btn('rename-id')}?.value === ${JSON.stringify(id)}`); };
const errors = `[...document.querySelectorAll('.design-ws .dws-problem.dws-error')].length`;

await check('the single-cycle workspace shows the datapath editor: the locked Chapter 6 drawing, its 15 drawn components and 16 parts inside them listed, the add form', async () => {
  const p = await openSingle();
  const n = await p.eval(`${dge}.querySelectorAll('svg.dge-dp .dp-el').length`);
  must(n === 13, `${n} blocks drawn`);
  const listed = await p.eval(`[...${btn('list')}.options].filter((o) => o.value).length`);
  must(listed === 31, `${listed} components listed (the 15 drawn and the 16 parts inside the drawn blocks)`);
  must(await p.eval(`${dge}.querySelector('.dge-title').textContent`) === G.summary(15), 'summary');
  must(await p.eval(`!!${btn('add')} && !!${btn('add-type')}`), 'add form');
  await p.close();
  return `${n} blocks, ${listed} components`;
});

await check('the jalr path removed and built again through the forms alone; the drawing follows, no error at the end; Undo returns to the standard design', async () => {
  const p = await openSingle();
  await pick(p, 'tm');
  await press(p, 'remove', G.removed('tm'));
  must(!(await p.eval(`[...${dge}.querySelectorAll('svg.dge-dp .dp-el')].some((e) => e.dataset.id === 'tm')`)), 'tm still drawn');
  await pick(p, 'main_decoder');
  await press(p, 'ctl-remove-TargetSrc', G.controlRemoved('TargetSrc'));
  must(await p.eval(errors) > 0, 'the starting design has an error (target_base has no driver)');
  await set(p, 'add-type', 'mux');
  await set(p, 'add-id', 'tm');
  await press(p, 'add', G.added('tm'));
  await pick(p, 'tm');
  for (const [port, net] of [['in0', 'pc'], ['in1', 'rs1_val'], ['y', 'target_base']]) {
    await set(p, `net-${port}`, net);
    await press(p, `connect-${port}`, G.connected(`tm.${port}`, net));
  }
  await pick(p, 'main_decoder');
  await set(p, 'ctl-name', 'TargetSrc');
  await press(p, 'ctl-add', G.controlAdded('TargetSrc'));
  await pick(p, 'tm');
  await set(p, 'net-sel', 'TargetSrc');
  await press(p, 'connect-sel', G.connected('tm.sel', 'TargetSrc'));
  must(await p.eval(errors) === 0, `errors at the end: ${await p.eval(`[...document.querySelectorAll('.design-ws .dws-problem.dws-error')].map((x) => x.textContent).join(' | ')`)}`);
  // the texts of the drawing, measured by the browser (getBBox, drawing units): the names of the new stubs keep 1 unit or more from every
  // other text (DS-4 follow-up: the multiplexer added where the editor puts it; a stub's name touched a pin name of the result multiplexer)
  const close = await p.eval(`(() => { const svg = ${dge}.querySelector('svg.dge-dp');
    const all = [...svg.querySelectorAll('text')].filter((t) => t.textContent.trim() && !t.getAttribute('transform') && !t.closest('[transform]'))
      .map((t) => { const b = t.getBBox(); const w = t.closest('.dp-wire, .dp-stub'); return { t: t.textContent, b, mine: !!w && ((w.dataset.id ?? '').startsWith('dsw-') || w.dataset.signal === 'TargetSrc'), el: t.closest('.dp-el')?.dataset.id ?? null }; });
    const out = [];
    for (const a of all) if (a.mine) for (const o of all) { if (o === a || (o.mine && o.t <= a.t)) continue;
      const dx = Math.min(a.b.x + a.b.width, o.b.x + o.b.width) - Math.max(a.b.x, o.b.x); const dy = Math.min(a.b.y + a.b.height, o.b.y + o.b.height) - Math.max(a.b.y, o.b.y);
      if (dx > -1 && dy > -1) out.push(a.t + ' / ' + o.t + (o.el ? ' (' + o.el + ')' : '') + ': ' + dx.toFixed(1) + ' x ' + dy.toFixed(1)); }
    return { n: all.filter((x) => x.mine).length, out }; })()`);
  must(close.n >= 3, `${close.n} names of new stubs measured`);
  must(!close.out.length, `texts closer than 1 unit: ${close.out.join('; ')}`);
  const wires = await p.eval(`[...${dge}.querySelectorAll('svg.dge-dp .dp-wire')].map((w) => w.dataset.id).filter((id) => id.startsWith('dsw-'))`);
  if (SHOTS) { // the workspace enlarged to the whole pane (its own layout button), the editor in view
    await p.eval(`[...document.querySelectorAll('.dws-layout-btn')][0].click(); true`);
    await p.eval(`document.querySelector('.design-ws section.dge').scrollIntoView(); true`);
    writeFileSync(join(SHOTS, 'single-jalr-rebuilt.png'), await p.screenshot('png'));
    await p.eval(`[...document.querySelectorAll('.dws-layout-btn')][0].click(); true`);
  }
  must(wires.length >= 3, `new wires: ${wires.join(',')}`);
  // undo every step (10 operations) back to the standard design
  for (let k = 0; k < 10; k++) await p.eval(`document.querySelector('.design-ws .dws-toolbar button[aria-label=${JSON.stringify(STRINGS.designWs.undo)}]').click(); true`); // icon-only since 2026-11-23
  await p.waitFor(`document.querySelector('.design-ws .dws-state .dws-state-label')?.textContent === ${JSON.stringify(STRINGS.designWs.stateBook)}`, 20000);
  must(await p.eval(`${dge}.querySelectorAll('svg.dge-dp .dp-el').length`) === 13, 'the standard drawing again');
  await p.close();
  return `wires ${wires.join(', ')}`;
});

await check('the RV32IM view highlights the connections each cycle uses and offers the signal flow', async () => {
  const p = await b.newPage({ width: 1366, height: 768, colorScheme: 'light', reducedMotion: 'reduce' });
  await p.goto(url); await p.eval('localStorage.clear(); true'); await p.goto(url);
  await p.waitFor(`document.querySelector('.toolbar') && document.querySelector('table.listing tbody tr')`);
  await p.eval(`document.querySelectorAll('.mode-btn')[4].click(); true`);
  await p.waitFor(`[...document.querySelectorAll('.mode-btn')][4].getAttribute('aria-selected') === 'true' && document.querySelector('svg.dp')`, 30000);
  await p.eval('document.activeElement?.blur(); true');
  const counts = [];
  for (let k = 0; k < 8; k++) {
    await p.key('F10', { keyCode: 121 });
    await p.waitFor(`/^Cycle ${k + 1}\\b/.test(document.querySelector('.dp-status')?.textContent ?? '')`, 20000);
    counts.push(await p.eval(`document.querySelectorAll('svg.dp .dp-wire.dp-active').length`));
  }
  must(counts.some((n) => n > 10), `active connections per cycle: ${counts.join(', ')}`);
  await p.close();
  return `active per cycle: ${counts.join(', ')}`;
});

const SAP = (await import('../src/arch/sap-1/strings.js')).SAP1_STRINGS;
async function openSap({ scheme = 'light', width = 1366, height = 768 } = {}) {
  const p = await b.newPage({ width, height, colorScheme: scheme, reducedMotion: 'reduce' });
  const u = `${url}?arch=sap-1`;
  await p.goto(u); await p.eval('localStorage.clear(); true'); await p.goto(u);
  await p.waitFor(`document.querySelector('.toolbar') && document.querySelector('table.listing tbody tr')`, 30000);
  await p.eval(`document.querySelectorAll('.mode-btn')[1].click(); true`);
  await p.waitFor(`document.querySelector('svg.sb-svg') && document.querySelector('select[aria-label="${SAP.design.runFrom}"]')`, 30000);
  return p;
}
const sapStatus = `document.querySelector('.dp-status')?.textContent ?? ''`;
const sapSteps = async (p, n) => {
  await p.eval('document.activeElement?.blur(); true');
  const out = [];
  for (let k = 0; k < n; k++) { await p.key('F10', { keyCode: 121 }); await p.waitFor(`/T\\d/.test(${sapStatus})`); out.push(await p.eval(`[...document.querySelectorAll('.reg-table tbody tr')].map((r) => r.textContent.trim()).join('|')`)); }
  return out;
};

await check('SAP-1: Run from Generated design runs the design with the registers of the bus model after every clock, the status says so; the design workspace shows the datapath editor drawn from the design\'s own layout and the control matrix', async () => {
  const p = await openSap();
  const model = await sapSteps(p, 14);
  await p.eval(`(() => { const s = document.querySelector('select[aria-label="${SAP.design.runFrom}"]'); s.value = 'design'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await p.waitFor(`(${sapStatus}).includes(${JSON.stringify(SAP.design.statusSuffix(false).trim())}) || document.querySelector('.sb-run-note')?.textContent === ${JSON.stringify(SAP.design.designNote)}`, 30000);
  await p.waitFor(`/Cycle 0|T1/.test(${sapStatus})`, 20000).catch(() => {});
  const design = await sapSteps(p, 14);
  must(JSON.stringify(model) === JSON.stringify(design), `registers differ: ${model.find((x, i) => x !== design[i])} vs ${design.find((x, i) => x !== model[i])}`);
  must((await p.eval(sapStatus)).endsWith(SAP.design.statusSuffix(false)), `the status names the generated design: ${await p.eval(sapStatus)}`);
  await p.eval(`document.querySelector('.p-datapath .dws-toggle input').click(); true`);
  await p.waitFor(`${dge} && !${dge}.hidden && ${dge}.querySelector('svg.dge-dp')`, 30000);
  const n = await p.eval(`${dge}.querySelectorAll('svg.dge-dp .dp-el').length`);
  must(n === 11, `${n} units drawn (the bus view's eleven: clock, controller, IR, RAM, MAR, PC, OUT, B, ALU, A and the W bus)`);
  const listed = await p.eval(`[...${btn('list')}.options].filter((o) => o.value).length`);
  must(listed === 25, `${listed} components listed`);
  if (SHOTS) {
    await p.eval(`(() => { const l = [...document.querySelectorAll('.dws-layout-btn')][0]; l?.click(); return true; })()`);
    await p.eval(`${dge}.scrollIntoView(); true`);
    writeFileSync(join(SHOTS, 'sap1-datapath-editor.png'), await p.screenshot('png'));
  }
  must(await p.eval(`!!document.querySelector('.design-ws [role="grid"]')`), 'the control matrix grid');
  // the waveform export records the source that runs (DS-4 follow-up: it recorded the bus model): its console message names the design
  const vcdBtn = `[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(STRINGS.exportVcd)})`;
  must(await p.eval(`!!${vcdBtn}`), 'no Export waveform (VCD) button');
  await p.eval(`${vcdBtn}.click(); true`);
  const said = STRINGS.exportedVcd(`${SAP.bus.title}${SAP.design.statusSuffix(false)}`, 1).split(': cycles')[0];
  await p.waitFor(`document.body.textContent.includes(${JSON.stringify(said)})`, 20000);
  await p.close();
  return `${design.length} steps equal; ${n} units drawn, ${listed} components listed; VCD of the generated design`;
});

await check('SAP-1: the workspace tabs (Datapath first; the arrow keys and Home move between them), the editor\'s zoom (buttons, wheel) and pan (a drag on the empty canvas), a unit chosen in the list is centred and its Ports tab counts its connections, a component added is moved by a drag, Delete on the drawing removes it and Undo brings it back, the Wires switch hides and shows the connections', async () => {
  const p = await openSap();
  await p.eval(`document.querySelector('.p-datapath .dws-toggle input').click(); true`);
  await p.waitFor(`${dge} && !${dge}.hidden && ${dge}.querySelector('svg.dge-dp')`, 30000);
  await p.eval(`document.querySelectorAll('.dws-layout-btn')[0].click(); true`);
  const tabNow = `[...document.querySelectorAll('.design-ws .dws-tabs [role="tab"]')].find((t) => t.getAttribute('aria-selected') === 'true')?.dataset.tab`;
  must(await p.eval(tabNow) === 'datapath', 'Datapath is not the first tab');
  await p.eval(`document.querySelector('.design-ws .dws-tabs [data-tab="datapath"]').focus(); true`);
  await p.key('ArrowRight', { keyCode: 39 });
  must(await p.eval(tabNow) === 'tables' && await p.eval(`document.activeElement.dataset.tab === 'tables' && document.querySelector('.design-ws [role="grid"]').getBoundingClientRect().height > 0 && ${dge}.getBoundingClientRect().height === 0`), 'ArrowRight did not show Tables alone');
  await p.key('Home', { keyCode: 36 });
  must(await p.eval(tabNow) === 'datapath', 'Home did not return to Datapath');
  await sleep(200);
  // zoom: the button, then the wheel over the drawing
  const level = `parseInt(${dge}.querySelector('.pz-level').textContent)`;
  const transform = `${dge}.querySelector('svg.dge-dp').style.transform`;
  const l0 = await p.eval(level);
  await p.eval(`${dge}.querySelector('.pz-bar button[aria-label=${JSON.stringify(STRINGS.panZoom.zoomIn)}]').click(); true`);
  const l1 = await p.eval(level);
  must(l1 > l0, `Zoom in: ${l0} % to ${l1} %`);
  await p.eval(`(() => { const v = ${dge}.querySelector('.pz-view'); const r = v.getBoundingClientRect(); v.dispatchEvent(new WheelEvent('wheel', { deltaY: -200, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true })); return true; })()`);
  const l2 = await p.eval(level);
  must(l2 > l1, `the wheel: ${l1} % to ${l2} %`);
  // a drag on the empty canvas pans (a point of the canvas with no component under it)
  const empty = await p.eval(`(() => { const v = ${dge}.querySelector('.pz-view'); const r = v.getBoundingClientRect();
    for (let y = r.top + 10; y < r.bottom - 40; y += 7) for (let x = r.left + 10; x < r.right - 10; x += 7) { const e = document.elementFromPoint(x, y); if (e && v.contains(e) && !e.closest('.dp-el, .pz-bar')) return [x, y]; } return null; })()`);
  must(empty, 'no empty point on the canvas');
  const t0 = await p.eval(transform);
  await p.mouse('mouseMoved', empty[0], empty[1]);
  await p.mouse('mousePressed', empty[0], empty[1]);
  for (let k = 1; k <= 5; k++) await p.mouse('mouseMoved', empty[0] + 8 * k, empty[1] + 5 * k, { down: true });
  await p.mouse('mouseReleased', empty[0] + 40, empty[1] + 25);
  const t1 = await p.eval(transform);
  must(t1 !== t0 && /translate/.test(t1), `the drag did not pan: "${t0}" to "${t1}"`);
  // the list: alu chosen, centred; Ports counts its connections
  await pick(p, 'alu');
  await sleep(300);
  must(await p.eval(`(() => { const v = ${dge}.querySelector('.pz-view').getBoundingClientRect(); const s = ${dge}.querySelector('.dge-selected').getBoundingClientRect();
    return Math.abs((s.left + s.right) / 2 - (v.left + v.right) / 2) < 30 && Math.abs((s.top + s.bottom) / 2 - (v.top + v.bottom - 30) / 2) < 30; })()`), 'the chosen component is not centred');
  must(/^\d+\/\d+$/.test(await p.eval(`document.querySelector('.dge-tabs [data-tab="ports"] .dtab-badge').textContent`)), 'the Ports tab has no count');
  // a component of the student's own (the units of the bus view keep their places): added, then dragged (one undoable step)
  await p.eval(`document.querySelector('.dge-tabs [data-tab="add"]').click(); true`);
  await set(p, 'add-type', 'mux');
  await set(p, 'add-id', 'mx');
  await press(p, 'add', G.added('mx'));
  await sleep(300);
  const c = await p.eval(`(() => { const s = ${dge}.querySelector('.dge-selected .dp-shape').getBoundingClientRect(); return [s.left + s.width / 2, s.top + s.height / 2]; })()`);
  await p.mouse('mouseMoved', c[0], c[1]);
  await p.mouse('mousePressed', c[0], c[1]);
  for (let k = 1; k <= 5; k++) await p.mouse('mouseMoved', c[0] + 12 * k, c[1], { down: true });
  await p.mouse('mouseReleased', c[0] + 60, c[1]);
  await p.waitFor(`(${live} ?? '').startsWith(${JSON.stringify(G.moved('mx', 0, 0).split(' to ')[0])})`, 20000);
  await sleep(300);
  const c2 = await p.eval(`(() => { const s = ${dge}.querySelector('.dge-selected .dp-shape').getBoundingClientRect(); return [s.left + s.width / 2, s.top + s.height / 2]; })()`);
  must(c2[0] - c[0] > 30 && Math.abs(c2[1] - c[1]) < 10, `the drag of 60 px moved the shape from ${c.map(Math.round)} to ${c2.map(Math.round)}`);
  // Delete on the focused drawing removes it; Undo brings it back
  await p.eval(`${dge}.querySelector('.pz-view').focus(); true`);
  await p.key('Delete', { keyCode: 46 });
  await p.waitFor(`(${live} ?? '').includes(${JSON.stringify(G.removed('mx'))})`, 20000);
  must(!(await p.eval(`[...${btn('list')}.options].some((o) => o.value === 'mx')`)), 'mx still listed');
  await p.eval(`document.querySelector('.design-ws button[aria-label=${JSON.stringify(STRINGS.designWs.undo)}]').click(); true`);
  await p.waitFor(`[...${btn('list')}.options].some((o) => o.value === 'mx')`, 20000);
  // the Wires switch hides the connections and shows them again
  const shown = `getComputedStyle(${dge}.querySelector('.dp-wires')).display !== 'none'`;
  must(await p.eval(shown), 'the wires are not shown');
  await p.eval(`${btn('wires')}.click(); true`);
  must(!(await p.eval(shown)) && await p.eval(`${dge}.querySelectorAll('.dp-el').length > 10`), 'Wires off: the wires are still shown, or the blocks are not');
  await p.eval(`${btn('wires')}.click(); true`);
  must(await p.eval(shown), 'Wires on again: not shown');
  await p.close();
  return `zoom ${l0} → ${l1} → ${l2} %; pan ${t1}`;
});

// a click or double-click on a wire or block of the editor's drawing (synthetic events on its hit line: the handlers are what is tested)
const hitWire = (sig, type) => `(() => { const w = [...${dge}.querySelectorAll('svg.dge-dp :is(.dp-wire, .dp-stub)')].find((x) => x.dataset.signal === ${JSON.stringify(sig)});
  if (!w) return false; (w.querySelector('.dp-hit') ?? w).dispatchEvent(new MouseEvent(${JSON.stringify(type)}, { bubbles: true, cancelable: true, detail: ${type === 'dblclick' ? 2 : 1} })); return true; })()`;
const wsTab = `[...document.querySelectorAll('.design-ws .dws-tabs [role="tab"]')].find((t) => t.getAttribute('aria-selected') === 'true')?.dataset.tab`;
const toDatapath = (p) => p.eval(`document.querySelector('.design-ws .dws-tabs [data-tab="datapath"]').click(); true`);

await check('SAP-1: Undo and Redo in the editor\'s bar and Ctrl+Z, Ctrl+Y; a click on a wire shows its net (marked, its driver selected, the Ports tab says where it goes); a double-click on a control signal opens its column in the control matrix; a double-click on the controller opens the matrix', async () => {
  const p = await openSap();
  await p.eval(`document.querySelector('.p-datapath .dws-toggle input').click(); true`);
  await p.waitFor(`${dge} && !${dge}.hidden && ${dge}.querySelector('svg.dge-dp')`, 30000);
  must(await p.eval(`${btn('undo')}.disabled && ${btn('redo')}.disabled`), 'Undo or Redo enabled with no change');
  // a click on the bus: its net shown
  must(await p.eval(hitWire('bus', 'click')), 'no wire of net bus');
  await p.waitFor(`${dge}.querySelector('.dge-netcard[data-net="bus"]')`, 10000);
  must(await p.eval(`document.querySelector('.dge-tabs [data-tab="ports"]').getAttribute('aria-selected') === 'true'`), 'the Ports tab is not shown');
  must(await p.eval(`${btn('list')}.value`) === 'w_bus', `selected: ${await p.eval(`${btn('list')}.value`)}`);
  const marked = await p.eval(`${dge}.querySelectorAll('svg.dge-dp .dge-net').length`);
  must(marked >= 3, `${marked} wires of the bus marked`);
  must(await p.eval(`${dge}.querySelectorAll('.dge-netcard .dge-end').length`) >= 5, 'the readers of the bus are not listed');
  // a double-click on the control line La: the control matrix, the column La
  must(await p.eval(hitWire('La', 'dblclick')), 'no wire of La');
  await p.waitFor(`${wsTab} === 'tables'`, 10000);
  const at = await p.eval(`(() => { const a = document.activeElement; return [a.closest('details')?.dataset.table, document.querySelector('.design-ws .dte-hit')?.textContent.trim()]; })()`);
  must(at[0] === 'control' && /^La\b/.test(at[1] ?? ''), `focus in ${at[0]}, column marked ${at[1]}`);
  // a double-click on the controller: the control matrix
  await toDatapath(p);
  await p.eval(`${dge}.querySelector('svg.dge-dp .dp-el[data-id="CTRL"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, detail: 2 })); true`);
  await p.waitFor(`${wsTab} === 'tables' && document.activeElement.closest('details')?.dataset.table === 'control'`, 10000);
  // Undo and Redo of the editor's bar, then Ctrl+Z and Ctrl+Y on the drawing
  await toDatapath(p);
  await p.eval(`document.querySelector('.dge-tabs [data-tab="add"]').click(); true`);
  await set(p, 'add-type', 'mux');
  await set(p, 'add-id', 'mx');
  await press(p, 'add', G.added('mx'));
  const has = `[...${btn('list')}.options].some((o) => o.value === 'mx')`;
  await press(p, 'undo');
  await p.waitFor(`!${has}`, 20000);
  must(await p.eval(`!${btn('redo')}.disabled`), 'Redo disabled after Undo');
  await press(p, 'redo');
  await p.waitFor(has, 20000);
  await p.eval(`${dge}.querySelector('.pz-view').focus(); true`);
  await p.key('z', { keyCode: 90, modifiers: 2 });
  await p.waitFor(`!${has}`, 20000);
  await p.key('y', { keyCode: 89, modifiers: 2 });
  await p.waitFor(has, 20000);
  await p.close();
  return `${marked} bus wires marked`;
});

await check('single-cycle: a double-click on a control signal of the Chapter 6 drawing opens its column in the Main decoder table', async () => {
  const p = await openSingle();
  const sig = await p.eval(`(() => { const s = [...${dge}.querySelectorAll('svg.dge-dp .dp-stub, svg.dge-dp .dp-wire')].map((x) => x.dataset.signal); return ['RegWrite', 'ALUSrc', 'MemWrite'].find((n) => s.includes(n)) ?? null; })()`);
  must(sig, 'no stub of RegWrite, ALUSrc or MemWrite');
  must(await p.eval(hitWire(sig, 'dblclick')), `no wire of ${sig}`);
  await p.waitFor(`${wsTab} === 'tables'`, 10000);
  const at = await p.eval(`(() => { const a = document.activeElement; return [a.closest('details')?.dataset.table, document.querySelector('.design-ws .dte-hit')?.textContent.trim()]; })()`);
  must(at[0] === 'main_decoder' && (at[1] ?? '').startsWith(sig), `focus in ${at[0]}, column marked ${at[1]}`);
  await p.close();
  return sig;
});

for (const scheme of ['light', 'dark']) {
  await check(`SAP-1 ${scheme}: axe-core (WCAG 2.2 A and AA) with the design workspace open, the drawings left out`, async () => {
    const p = await openSap({ scheme });
    await p.eval(`document.querySelector('.p-datapath .dws-toggle input').click(); true`);
    await p.waitFor(`${dge} && !${dge}.hidden && ${dge}.querySelector('svg.dge-dp')`, 30000);
      await pick(p, 'a');
    await p.eval(AXE);
    const v = await p.eval(`axe.run({ exclude: [['svg.dp'], ['svg.dge-dp'], ['svg.sb-svg']] }, { runOnly: { type: 'tag', values: ${JSON.stringify(AXE_TAGS)} }, resultTypes: ['violations'] })
      .then((r) => r.violations.map((x) => x.id + ' (' + x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ') + ')'))`);
    must(!v.length, v.join('; '));
    await p.close();
  });
}

for (const scheme of ['light', 'dark']) {
  await check(`${scheme}: axe-core (WCAG 2.2 A and AA) with the datapath editor open and a component selected, the drawings left out`, async () => {
    const p = await openSingle({ scheme });
    await pick(p, 'tm');
    await p.eval(AXE);
    const v = await p.eval(`axe.run({ exclude: [['svg.dp'], ['svg.dge-dp']] }, { runOnly: { type: 'tag', values: ${JSON.stringify(AXE_TAGS)} }, resultTypes: ['violations'] })
      .then((r) => r.violations.map((x) => x.id + ' (' + x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ') + ')'))`);
    must(!v.length, v.join('; '));
    await p.close();
  });
}

for (const [w, h] of [[1366, 768], [360, 740]]) {
  await check(`${w} x ${h}: the editor open causes no horizontal scroll of the page`, async () => {
    const p = await openSingle({ width: w, height: h });
    await pick(p, 'tm');
    const over = await p.eval(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
    must(over <= 0, `${over} px of horizontal scroll`);
    // the workspace itself (2026-11-23, the author: Undo, Redo, Revert and Restore icon-only to remove its horizontal scroll):
    // no scrolling box from the workspace up to the pane overflows sideways
    const boxes = await p.eval(`(() => { const out = []; for (let e = document.querySelector('.design-ws .dws-head'); e && e !== document.body; e = e.parentElement) {
      const o = getComputedStyle(e).overflowX; if ((o === 'auto' || o === 'scroll') && e.scrollWidth > e.clientWidth + 1) out.push((e.className || e.tagName) + ': ' + (e.scrollWidth - e.clientWidth) + ' px'); }
      return out; })()`);
    must(!boxes.length, `horizontal scroll in ${boxes.join('; ')}`);
    await p.close();
  });
}

await b.close();
server.close();
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name}${r.ok ? (r.d ? ` — ${r.d}` : '') : `: ${r.e}`}`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
