// hdl-rv32im-geometry.test.mjs -- the drawing of the RV32IM pipelined processor (content/geometry/rv32i.json, written by
// tools/make-design-rv32im-geometry.mjs; HDL Design Studio DS-3b step 4) against the design (content/designs/riscv-rv32im.json): the file
// is what the generator writes; every drawn signal is a net of the design with its width; the layout record maps components to blocks of
// the geometry; no overlaps (junction dots, texts, bus-width markers, elements, wires through elements); the colours of nearby wires differ
// and have contrast in the light and the dark theme; the teaching record (a map from net to the signal dictionary of src/uarch/signals.js, RV32IM_SIGNALS)
// covers every drawn signal, with its width, stage, kind and codes in the dictionary and its display text in the interface strings; and deliberate faults
// in copies of the drawing and of the design are each caught by the same checks.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

import { geometryText, GEOMETRY_FILE } from '../tools/make-design-rv32im-geometry.mjs';
import { rv32imDesign } from '../tools/make-design-rv32im.mjs';
import { BLOCKS } from '../tools/rv32im-layout.mjs';
import { serialiseDesign, validateDesign } from '../src/hdl/design.js';
import { LIBRARY } from '../src/hdl/library.js';
import { RV32IM_SIGNALS } from '../src/uarch/signals.js';
import { RISCV_STRINGS } from '../src/arch/riscv/strings.js';
import { wireWidth, checkJunctions, placeMarkers, collisions, elementBox, elementOutline, overlap } from '../src/ui/schematic.js';
import { colourWires, runClose, WIRE_COLOURS } from '../src/ui/wire-colours.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const copy = (v) => JSON.parse(JSON.stringify(v));
const FILE = JSON.parse(read(GEOMETRY_FILE));
const DESIGN = JSON.parse(read('content/designs/riscv-rv32im.json'));

// --- the checks, each returning a list of problems (empty: the drawing passes) ----------------------------------------------------
const widthOfNets = (design) => new Map(design.hardware.nets.map((n) => [n.name, n.width]));
const drawnSignals = (g) => new Set([...g.wires.flatMap((w) => w.signal.split(',')), ...g.control.map((c) => c.signal)]);

/** Every drawn signal is a net; a single-signal wire is a bus exactly when the net is wider than one bit (a bundle is a ctrl wire). */
function signalProblems(g, design) {
  const width = widthOfNets(design);
  const out = [];
  const info = Object.fromEntries([...width].map(([n, w]) => [n, { width: w }]));
  for (const w of g.wires) {
    const names = w.signal.split(',');
    for (const n of names) if (!width.has(n)) out.push(`wire ${w.id}: ${n} is not a net`);
    if (names.some((n) => !width.has(n))) continue;
    const total = names.reduce((a, n) => a + width.get(n), 0);
    if (wireWidth(w.signal, w.style, info) !== total) out.push(`wire ${w.id}: width ${wireWidth(w.signal, w.style, info)}, nets ${total}`);
    if (names.length > 1 && w.style !== 'ctrl') out.push(`wire ${w.id}: a bundle is not a ctrl wire`);
    if (names.length === 1 && w.style === 'bus' && total === 1) out.push(`wire ${w.id}: a bus of one bit`);
    if (names.length === 1 && w.style === 'wire' && total > 1) out.push(`wire ${w.id}: a thin wire of ${total} bits`);
  }
  for (const c of g.control) if (!width.has(c.signal)) out.push(`stub ${c.signal} is not a net`);
  return out;
}

/** The layout record: components exist, blocks exist, every register field and every drawn element is covered. */
function layoutProblems(g, design) {
  const out = [];
  const comps = new Set(design.hardware.components.map((c) => c.id));
  const elementIds = new Set(g.elements.map((e) => e.id));
  const blocks = design.layout.blocks;
  for (const [id, block] of Object.entries(blocks)) {
    if (!comps.has(id)) out.push(`layout names the component ${id}, which the design lacks`);
    if (!elementIds.has(block)) out.push(`layout maps ${id} to the block ${block}, which the drawing lacks`);
  }
  for (const id of comps) if (/^r[1-4]_/.test(id) && !blocks[id]) out.push(`pipeline register field ${id} is not mapped`);
  const used = new Set(Object.values(blocks));
  for (const e of g.elements) if (!used.has(e.id)) out.push(`element ${e.id} is drawn for no component`);
  const ids = g.elements.map((e) => e.id);
  if (new Set(ids).size !== ids.length) out.push('an element id twice');
  const wids = g.wires.map((w) => w.id);
  if (new Set(wids).size !== wids.length) out.push('a wire id twice');
  return out;
}

const infoOf = (design) => Object.fromEntries([...widthOfNets(design)].map(([n, w]) => [n, { width: w }]));

/** The existing layout checks (dots, texts, markers) and two more: elements apart, no line through an element. */
function overlapProblems(g, design) {
  const out = [];
  const info = infoOf(design);
  const j = checkJunctions(g.wires, g.junctions, g.control);
  for (const p of j.wrong) out.push(`junction dot at ${p} joins nothing`);
  for (const p of j.missing) out.push(`junction dot missing at ${p}`);
  out.push(...collisions(g));
  const r = placeMarkers(g, (w) => wireWidth(w.signal, w.style, info), { stubs: g.control, stubWidth: (c) => info[c.signal]?.width ?? null });
  for (const s of r.unplaced) out.push(`no place for the width marker of ${s}`);
  const boxes = g.elements.map((e) => [e.id, elementBox(g, e)]);
  for (let i = 0; i < boxes.length; i++) for (let k = i + 1; k < boxes.length; k++) if (overlap(boxes[i][1], boxes[k][1]) > 0) out.push(`elements ${boxes[i][0]} and ${boxes[k][0]} overlap`);
  const inside = ([x, y], poly) => { let s = false; for (let i = 0, k = poly.length - 1; i < poly.length; k = i++) { const [xi, yi] = poly[i]; const [xk, yk] = poly[k]; if ((yi > y) !== (yk > y) && x < ((xk - xi) * (y - yi)) / (yk - yi) + xi) s = !s; } return s; };
  const edge = (p, a, b) => { const dx = b[0] - a[0]; const dy = b[1] - a[1]; const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
  const polys = g.elements.map((e) => [e.id, elementOutline(g, e)]);
  const through = (a, b) => {
    const n = Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.05));
    const hit = new Set();
    for (let k = 0; k <= n; k++) {
      const p = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
      for (const [id, poly] of polys) if (inside(p, poly) && Math.min(...poly.map((q, i) => edge(p, q, poly[(i + 1) % poly.length]))) > 0.04) hit.add(id);
    }
    return hit;
  };
  for (const w of g.wires) for (let i = 1; i < w.points.length; i++) for (const id of through(w.points[i - 1], w.points[i])) out.push(`wire ${w.id} passes through ${id}`);
  for (const c of g.control) for (const id of through(c.points[0], c.points[1])) out.push(`stub ${c.signal} passes through ${id}`);
  return out;
}

/**
 * The crossings without a dot: pairs of segments, one horizontal and one vertical, of two different connections (wires or stubs) that cross
 * at a point interior to both. A dot never marks a crossing, so every one of these is unmarked. The first drawing had 45; the bound below
 * keeps the drawing from getting worse.
 */
export function crossings(g) {
  const items = [...g.wires.map((w) => ({ id: w.id, pts: w.points })), ...g.control.map((c, i) => ({ id: `stub:${c.signal}:${i}`, pts: c.points }))];
  const segs = [];
  for (const it of items) for (let i = 1; i < it.pts.length; i++) segs.push({ id: it.id, a: it.pts[i - 1], b: it.pts[i] });
  const e = 1e-6;
  const out = [];
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const s = segs[i]; const t = segs[j];
      if (s.id === t.id) continue;
      const sh = Math.abs(s.a[1] - s.b[1]) < e; const th = Math.abs(t.a[1] - t.b[1]) < e;
      if (sh === th) continue;
      const h = sh ? s : t; const v = sh ? t : s;
      const x = v.a[0]; const y = h.a[1];
      if (x > Math.min(h.a[0], h.b[0]) + e && x < Math.max(h.a[0], h.b[0]) - e && y > Math.min(v.a[1], v.b[1]) + e && y < Math.max(v.a[1], v.b[1]) - e) out.push(`crossing of ${h.id} and ${v.id} at ${x},${y}`);
    }
  }
  return out;
}
const MAX_CROSSINGS = 7;
const crossingProblems = (g) => (crossings(g).length > MAX_CROSSINGS ? [`more than ${MAX_CROSSINGS} crossings: ${crossings(g).length}`] : []);

/**
 * The teaching record covers every drawn signal: the design maps the net to a signal of the dictionary (src/uarch/signals.js, RV32IM_SIGNALS) of the
 * net's width, which has a stage, a kind and, where it carries a code, the words of its codes; the interface strings give each its display text. The
 * dictionary has no signal that is not drawn, and the strings no text for a signal that is not in it.
 */
function teachingProblems(g, design, dict = RV32IM_SIGNALS, strings = RISCV_STRINGS.rv32i) {
  const out = [];
  const width = widthOfNets(design);
  const t = design.teaching;
  const byName = new Map(dict.map((s) => [s.name, s]));
  const drawn = drawnSignals(g);
  for (const s of drawn) {
    const d = byName.get(t.signals[s]);
    if (!d) { out.push(`the drawn signal ${s} has no teaching entry`); continue; }
    if (d.width !== width.get(s)) out.push(`signal ${s}: width ${d.width}, net ${width.get(s)}`);
    if (typeof strings.signals[d.name] !== 'string' || strings.signals[d.name].length < 4) out.push(`signal ${s}: no display text`);
  }
  for (const d of dict) {
    if (!drawn.has(d.name)) out.push(`dictionary signal ${d.name} is not drawn`);
    if (!['IF', 'ID', 'EX', 'MEM', 'WB', 'hazard'].includes(d.stage)) out.push(`signal ${d.name}: stage ${d.stage}`);
    if (!['control', 'data'].includes(d.kind)) out.push(`signal ${d.name}: kind ${d.kind}`);
    if (d.rtl !== d.name) out.push(`signal ${d.name}: RTL path ${d.rtl}`);
    for (const code of Object.keys(d.values ?? {})) if (code.length !== d.width) out.push(`signal ${d.name}: the code ${code} is not ${d.width} bits`);
    if (d.codes !== undefined) {
      if (!strings.codes?.[d.codes]) out.push(`signal ${d.name}: no words for the codes ${d.codes}`);
      for (const code of Object.keys(strings.codes?.[d.codes] ?? {})) if (code.length !== d.width) out.push(`signal ${d.name}: the code ${code} of ${d.codes} is not ${d.width} bits`);
    }
  }
  for (const name of Object.keys(strings.signals)) if (!byName.has(name)) out.push(`display text of ${name}: not a signal of the dictionary`);
  if (new Set(dict.map((s) => s.name)).size !== dict.length) out.push('a signal twice in the dictionary');
  return out;
}
const GEOM = JSON.parse(geometryText());

// --- the tests ------------------------------------------------------------------------------------------------------------------
test('the file is what the generator writes, and the design file carries the layout and the teaching record the generator writes', () => {
  assert.equal(read(GEOMETRY_FILE), geometryText());
  assert.equal(read('content/designs/riscv-rv32im.json'), serialiseDesign(rv32imDesign()));
  assert.equal(DESIGN.layout.geometry, GEOMETRY_FILE);
  assert.deepEqual(DESIGN.layout.blocks, { ...BLOCKS });
  // the design keeps only the map (author's decision, 2026-11-21): the display texts and the codes' words are interface strings, the rest is in the dictionary in code
  assert.deepEqual(DESIGN.teaching, { dictionary: 'src/uarch/signals.js#RV32IM_SIGNALS', signals: Object.fromEntries(RV32IM_SIGNALS.map((s) => [s.name, s.name])) });
  assert.ok(!('definitions' in DESIGN.teaching));
});

test('the file has the geometry schema, the rights line, and the parts the task lists', () => {
  assert.match(FILE._copyright, /^Copyright \(c\) 2026 Sajid Muhaimin Choudhury\. Licensed under the Apache License, Version 2\.0\. Rights class: content \(original to MAVILERA, not book-derived; Apache-2\.0\)\.$/);
  for (const k of ['profile', 'units', 'y_up', 'pics', 'elements', 'labels', 'wires', 'junctions', 'control', 'figures', 'alt']) assert.ok(k in FILE, k);
  const ids = new Set(FILE.elements.map((e) => e.id));
  for (const id of ['pc', 'pcm', 'imem', 'rf', 'imm', 'dec', 'alu_dec', 'bc', 'leg', 'fa', 'fb', 'alu', 'md', 'tadd', 'rdm', 'dm', 'sa', 'le', 'ac', 'rm', 'hz', 'stp', 'r1', 'r2', 'r3', 'r4']) assert.ok(ids.has(id), id);
  const signals = drawnSignals(FILE);
  for (const s of ['event_wb', 'stop_wb', 'imem_ready', 'dmem_ready', 'PCSel_ex', 'fwd_sel_a', 'fwd_sel_b', 'store_data_mem', 'dm_be_mem', 'load_val_wb', 'misal_mem']) assert.ok(signals.has(s), s);
  assert.equal(FILE.elements.filter((e) => e.type === 'mem').length, 2, 'instruction and data memory');
});

test('every drawn signal is a net of the design with its width', () => assert.deepEqual(signalProblems(FILE, DESIGN), []));
test('the layout record names components of the design and blocks of the drawing, and covers every register field and every element', () => assert.deepEqual(layoutProblems(FILE, DESIGN), []));
test('no overlaps: junction dots, texts, bus-width markers, elements, lines through elements', () => assert.deepEqual(overlapProblems(FILE, DESIGN), []));
test('at most 7 unmarked crossings (the first drawing had 45)', () => { assert.deepEqual(crossingProblems(FILE), []); assert.ok(crossings(FILE).length >= 1, 'the counter finds the crossings that remain'); });
test('the teaching record covers every drawn signal', () => assert.deepEqual(teachingProblems(FILE, DESIGN), []));

test('the design validates with the drawing as its geometry and the dictionary as its signals: no error, no warning (every signal of the dictionary is mapped)', () => {
  const problems = validateDesign(DESIGN, LIBRARY, { signals: RV32IM_SIGNALS, blocks: FILE.elements.map((e) => e.id) });
  assert.deepEqual(problems.filter((p) => p.severity === 'error'), []);
  assert.deepEqual(problems.filter((p) => p.code === 'unmapped-signal' || /signal|teaching/.test(p.code)), []);
  // a dictionary that lacks a mapped signal is an error of the design check, as for the other designs
  const fewer = RV32IM_SIGNALS.filter((s) => s.name !== 'event_wb');
  assert.ok(validateDesign(DESIGN, LIBRARY, { signals: fewer, blocks: FILE.elements.map((e) => e.id) }).some((p) => p.code === 'unknown-signal' && p.net === 'event_wb'));
});

test('the dictionary is the drawing\'s signals: the same names, each net of the design with its width, and every one has its display text', () => {
  const drawn = [...drawnSignals(FILE)].sort();
  assert.deepEqual(RV32IM_SIGNALS.map((s) => s.name).sort(), drawn);
  assert.equal(drawn.length, 132, 'the 129 signals of step 4, and div_stall, ex_hold and clear_mem of step 6b-2');
  const width = widthOfNets(DESIGN);
  for (const s of RV32IM_SIGNALS) {
    assert.equal(s.width, width.get(s.name), s.name);
    assert.ok(typeof RISCV_STRINGS.rv32i.signals[s.name] === 'string' && RISCV_STRINGS.rv32i.signals[s.name].length >= 4, `${s.name}: display text`);
  }
  assert.deepEqual(Object.keys(RISCV_STRINGS.rv32i.signals).sort(), drawn, 'no text for a signal the drawing does not show');
  // the signals the drawing shows as control stubs carry a value tag whatever their kind (the view's `control`), and the stage of each signal is one the strip knows
  assert.ok(FILE.control.every((c) => RV32IM_SIGNALS.some((s) => s.name === c.signal)));
});
test('no text of the drawing, of the layout or of the teaching record says "book"', () => {
  const text = JSON.stringify({ g: FILE, l: DESIGN.layout, t: DESIGN.teaching });
  assert.ok(!/book/i.test(text.replace(/book-derived/g, '')), 'the word book');
  // nor the interface strings of the view (the display texts, the words of the codes, the explanation, the stop messages, the run source's text)
  const R = RISCV_STRINGS;
  const words = JSON.stringify([R.rv32i, R.designRun.info.rv32i, R.designRun.onlyDesign, R.design.titleRv32im, R.design.tables.legality, R.profileNames.rv32im, R.viewRv32im,
    R.rv32i.halted('0x0', 1, 1), R.rv32i.ebreak('0x0', 1, 1), R.rv32i.exited('0x0', 1, 1, 0), R.rv32i.eventStop('i', 'w'), R.rv32i.eventWrite('i'), R.designRun.failedOnly('why')]);
  assert.ok(!/book/i.test(words), 'the word book in the interface strings of the RV32IM view');
});

test('nets that are not drawn are internal to one block, constants shared by blocks, or the stage copies of records; none is drawn by accident', () => {
  const drawn = drawnSignals(FILE);
  const driver = new Map();
  const touch = new Map();
  for (const c of DESIGN.hardware.components) {
    for (const n of Object.values(c.connect)) {
      if (!touch.has(n)) touch.set(n, new Set());
      touch.get(n).add(DESIGN.layout.blocks[c.id] ?? `?${c.id}`);
    }
    if (c.type === 'constant') driver.set(c.connect.y, 'constant');
  }
  const RECORDS = ['valid_id', 'valid_ex', 'valid_mem', 'instr_mem', 'instr_wb', 'pc_mem', 'pc_wb', 'ResultSel_wb']; // the stage copies of the instruction word, the PC and valid, and of ResultSel
  const rest = [];
  for (const n of DESIGN.hardware.nets) {
    if (drawn.has(n.name) || ['clk', 'reset'].includes(n.name) || RECORDS.includes(n.name) || driver.get(n.name) === 'constant') continue;
    const blocks = touch.get(n.name) ?? new Set();
    if (blocks.size !== 1 || [...blocks][0].startsWith('?')) rest.push(n.name);
  }
  assert.deepEqual(rest, []);
  for (const n of RECORDS) assert.ok(!drawn.has(n), `${n} is listed as not drawn`);
});

test('nearby wires of different signals never share a colour, and every colour has contrast in the light and the dark theme (WCAG 3:1 for graphics)', () => {
  const wires = FILE.wires.filter((w) => w.style !== 'ctrl');
  const col = colourWires(wires);
  let pairs = 0;
  for (let i = 0; i < wires.length; i++) {
    for (let k = i + 1; k < wires.length; k++) {
      if (wires[i].signal === wires[k].signal || !runClose(wires[i].points, wires[k].points)) continue;
      pairs++;
      assert.notEqual(col.get(wires[i].id), col.get(wires[k].id), `${wires[i].id} and ${wires[k].id}`);
    }
  }
  assert.ok(pairs > 10, `${pairs} close pairs`);
  const css = read('src/ui/theme.css');
  const hex = (re) => { const m = re.exec(css); assert.ok(m, String(re)); return m[1]; };
  const lum = (h) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const themes = {
    light: { bg: hex(/--bg: (#[0-9a-f]{6})/), tokens: [hex(/--accent: (#[0-9a-f]{6})/), ...[1, 2, 3, 4, 5].map((n) => hex(new RegExp(`--wc-${n}: (#[0-9a-f]{6})`)))] },
    dark: { bg: hex(/--text: #e8e8e8; --bg: (#[0-9a-f]{6})/), tokens: [hex(/hc-dark"\] \{\s*--accent: (#[0-9a-f]{6})/), ...[1, 2, 3, 4, 5].map((n) => hex(new RegExp(`data-theme="hc-dark"\\] \\{ (?:--wc-\\d: #[0-9a-f]{6}; )*?--wc-${n}: (#[0-9a-f]{6})`)))] },
  };
  const used = new Set(col.values());
  assert.ok(used.size > 1 && [...used].every((v) => v < WIRE_COLOURS));
  for (const [name, t] of Object.entries(themes)) for (const v of used) assert.ok(ratio(t.tokens[v], t.bg) >= 3, `${name}: colour ${v} ${t.tokens[v]} on ${t.bg}: ${ratio(t.tokens[v], t.bg).toFixed(2)}`);
});

// --- deliberate faults: an edited copy of the drawing or of the design that each check must catch ------------------------------------
test('deliberate faults are each caught', () => {
  const caught = (list, re) => assert.ok(list.some((p) => re.test(p)), `${re}: ${JSON.stringify(list.slice(0, 3))}`);
  // 1. a wire naming a net the design does not have
  let g = copy(FILE); g.wires[0].signal = 'no_such_net';
  caught(signalProblems(g, DESIGN), /no_such_net is not a net/);
  // 2. a wrong width: a net of the design made 1 bit wide while it is drawn as a bus; a thin wire for a wide net
  let d = copy(DESIGN); d.hardware.nets.find((n) => n.name === 'pc_if').width = 1;
  caught(signalProblems(FILE, d), /a bus of one bit/);
  g = copy(FILE); g.wires.find((w) => w.signal === 'pc_if').style = 'wire';
  caught(signalProblems(g, DESIGN), /a thin wire of 32 bits/);
  // 3. two overlapping blocks
  g = copy(FILE); g.elements.find((e) => e.id === 'alu_dec').at = [...g.elements.find((e) => e.id === 'dec').at];
  caught(overlapProblems(g, DESIGN), /elements alu_dec and dec overlap/);
  // 4. a block naming a missing component, and a block missing from the drawing
  d = copy(DESIGN); d.layout.blocks.no_such_component = 'pc';
  caught(layoutProblems(FILE, d), /names the component no_such_component/);
  d = copy(DESIGN); d.layout.blocks.pc = 'no_such_block';
  caught(layoutProblems(FILE, d), /maps pc to the block no_such_block/);
  // 5. a drawn signal without a teaching entry
  d = copy(DESIGN); delete d.teaching.signals.event_wb;
  caught(teachingProblems(FILE, d), /event_wb has no teaching entry/);
  const dict = copy(RV32IM_SIGNALS); dict.find((s) => s.name === 'stop_wb').width = 2;
  caught(teachingProblems(FILE, DESIGN, dict), /signal stop_wb: width 2/);
  const texts = copy(RISCV_STRINGS.rv32i); delete texts.signals.stop_wb;
  caught(teachingProblems(FILE, DESIGN, RV32IM_SIGNALS, texts), /signal stop_wb: no display text/);
  const noCodes = copy(RISCV_STRINGS.rv32i); delete noCodes.codes.event;
  caught(teachingProblems(FILE, DESIGN, RV32IM_SIGNALS, noCodes), /signal event_wb: no words for the codes event/);
  caught(teachingProblems(FILE, DESIGN, [...RV32IM_SIGNALS, { name: 'ghost', width: 1, kind: 'data', stage: 'IF', rtl: 'ghost' }]), /dictionary signal ghost is not drawn/);
  // 6. an unmapped register field, and an element drawn for no component
  d = copy(DESIGN); delete d.layout.blocks.r3_exres;
  caught(layoutProblems(FILE, d), /r3_exres is not mapped/);
  d = copy(DESIGN); for (const k of Object.keys(d.layout.blocks)) if (d.layout.blocks[k] === 'tclr') delete d.layout.blocks[k];
  caught(layoutProblems(FILE, d), /element tclr is drawn for no component/);
  // 7. a junction dot that joins nothing, and a missing one
  g = copy(FILE); g.junctions.push([100, 100]);
  caught(overlapProblems(g, DESIGN), /junction dot at 100,100 joins nothing/);
  // 8a. a long wire across the drawing: more crossings than the bound
  g = copy(FILE); g.wires.push({ id: 'across', style: 'bus', arrow: true, points: [[-6, 6.3], [30, 6.3]], signal: 'pc_if', labels: [] });
  g.wires.push({ id: 'down', style: 'bus', arrow: true, points: [[15, 12], [15, -9]], signal: 'pc_if', labels: [] });
  g.wires.push({ id: 'down2', style: 'bus', arrow: true, points: [[26, 12], [26, -9]], signal: 'pc_if', labels: [] });
  caught(crossingProblems(g), /more than/);
  // 8. a text on a text, and a wire through an element
  g = copy(FILE); g.labels.push({ type: 'label', style: 'figtitle', at: [...g.labels.find((l) => l.text === 'EX').at], text: 'EXECUTE' });
  caught(overlapProblems(g, DESIGN), /text .* on text/);
  g = copy(FILE); g.wires.push({ id: 'fault', style: 'bus', arrow: true, points: [[0, -1.5], [8, -1.5]], signal: 'pc_if', labels: [] });
  caught(overlapProblems(g, DESIGN), /wire fault passes through r1/);
});
