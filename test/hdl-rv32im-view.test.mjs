// hdl-rv32im-view.test.mjs -- the view of the application's own RV32IM processor (src/arch/riscv/ui/rv32im-view.js, a variant of ui/pipe-view.js;
// HDL Design Studio DS-3b step 5b, roadmap §9.5 decision D4), as far as it can be checked without a page:
//  - its variant: the signals it reads are the nets the drawing draws (drawnSignals of design-rv32im.js, the dictionary RV32IM_SIGNALS of
//    src/uarch/signals.js), each with its display text; every element of the drawing has a target and every target is an element; the "all values"
//    tags name wires that carry exactly that signal; the registers listed are signals of the dictionary; the control stubs show their value;
//  - the dictionary's value codes: along the programs of this test every coded signal has words for every value it takes, and no value is wider
//    than its signal;
//  - the Chapter 8 variant is what the view was: its keys, file names and the signal lists the view read before;
//  - the wrapper of views.js (`rv32i`): state (the registers written, the data word written, the console), the stop messages (halt, ebreak, exit),
//    the stop reasons the shell shows (an unsupported ecall, an illegal instruction, a misaligned fetch, load and store), the counters, the data access,
//    the memory port, the options left out, the design entry and the instruction set, the waveform defaults and the export model's signals.
// The DOM of the view (the controls, the tabs, the tables, the drawing) is checked in a browser by tools/browser-smoke.mjs and tools/module-smoke.mjs.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

import { mergeStrings, STRINGS } from '../src/ui/strings.js';
import { RISCV_STRINGS } from '../src/arch/riscv/strings.js';
import { assemble } from '../src/asm/assembler.js';
import { STOP } from '../src/arch/contract.js';
import { descriptor } from '../src/arch/riscv/index.js';
import { designFrom, drawnSignals } from '../src/arch/riscv/design-rv32im.js';
import { RV32IM_SIGNALS, RV32IM_INFO, PIPE_SIGNALS, PIPE_EXT_SIGNALS, SIGNAL_INFO, binary } from '../src/uarch/signals.js';
import { DEFAULT_SOURCE, DATAPATH_DEFAULT_SOURCE } from '../src/arch/riscv/default-source.js';

mergeStrings(RISCV_STRINGS); // as the shell does when it loads the module: the views read their strings from the merged set
const { rv32imVariant, valueAt, Rv32imView } = await import('../src/arch/riscv/ui/rv32im-view.js');
const { CH08, PipeView } = await import('../src/arch/riscv/ui/pipe-view.js');
const { rv32i } = await import('../src/arch/riscv/views.js');

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const GEOM = JSON.parse(read('content/geometry/rv32i.json'));
const DESIGN = JSON.parse(read('content/designs/riscv-rv32im.json'));
const BASE = designFrom(DESIGN);
const V = rv32imVariant(GEOM, BASE);
const R = RISCV_STRINGS.rv32i;

const program = (text) => {
  const p = assemble([{ name: 'p.s', text }], { profile: 'rv32im' });
  assert.equal(p.ok && p.errors.length === 0 && p.profileErrors.length === 0, true, `assembles: ${JSON.stringify(p.errors.concat(p.profileErrors).slice(0, 2))}`);
  return p;
};

test('the view reads the nets the drawing draws, each with its display text, and nothing else', () => {
  const drawn = drawnSignals(GEOM);
  assert.deepEqual([...V.names].sort(), [...drawn].sort());
  assert.deepEqual(V.signals.map((s) => s.name), [...V.names]);
  assert.equal(new Set(V.names).size, drawn.length);
  for (const n of V.names) {
    assert.equal(typeof R.signals[n], 'string', n);
    assert.ok(R.signals[n].length >= 4, n);
    assert.equal(V.info[n], RV32IM_INFO[n]);
  }
  assert.deepEqual(Object.keys(R.signals).sort(), [...drawn].sort());
  // the model reads exactly these nets: a record of a cycle has a value for each, and a design without one is refused
  const m = BASE.create({ signals: [...V.names] });
  const s = m.evaluate().signals;
  assert.deepEqual(Object.keys(s).sort(), [...drawn].sort());
  assert.throws(() => BASE.create({ signals: [...V.names, 'no_such_net'] }), /no net no_such_net/);
  // the default record (no list asked for) is the same set: the design's teaching record maps every net of the dictionary
  assert.deepEqual(Object.keys(BASE.create({}).evaluate().signals).sort(), [...drawn].sort());
});

test('every element of the drawing has a target and every target is an element; a target is a panel or one of the view\'s tabs', () => {
  const T = V.targets(STRINGS.rv32i ? { ...STRINGS.pipe, ...STRINGS.rv32i } : STRINGS.pipe);
  const ids = GEOM.elements.map((e) => e.id).sort();
  assert.deepEqual(Object.keys(T).sort(), ids);
  const tabs = new Set([STRINGS.pipe.tabSignals, STRINGS.pipe.tabRegisters, STRINGS.pipe.tabHazards, STRINGS.listing, STRINGS.single.tabMemory]);
  for (const [id, t] of Object.entries(T)) assert.ok(t.panel === 'regs' || tabs.has(t.tab), `${id}: ${JSON.stringify(t)}`);
  // the tabs the wrapper makes are the ones the targets name (the Predictor tab does not exist here)
  assert.ok(!Object.values(T).some((t) => t.tab === STRINGS.pipe.tabPredictor));
});

test('the tags of "all values" name wires that carry exactly that signal, the longest of them; the registers listed are signals of the dictionary; every stub shows its value', () => {
  const at = valueAt(GEOM);
  assert.equal(Object.keys(at).length, 15, 'one for each of the fifteen signals');
  for (const [name, { wire }] of Object.entries(at)) {
    const w = GEOM.wires.find((x) => x.id === wire);
    assert.equal(w.signal, name, wire);
    const length = (q) => q.points.reduce((t, p, i) => (i ? t + Math.hypot(p[0] - q.points[i - 1][0], p[1] - q.points[i - 1][1]) : 0), 0);
    for (const q of GEOM.wires.filter((x) => x.signal === name)) assert.ok(length(w) >= length(q), `${name}: ${wire} is the longest`);
  }
  for (const [reg, fields] of V.registers) for (const f of fields) assert.ok(V.info[f], `${reg}: ${f}`);
  assert.deepEqual(V.registers.map(([r]) => r), ['IF/ID', 'ID/EX', 'EX/MEM', 'MEM/WB']);
  for (const c of GEOM.control) assert.equal(V.control({ name: c.signal, kind: 'data' }), true, c.signal);
  assert.equal(V.control({ name: 'pc_if', kind: 'data' }), false);
  assert.equal(V.control({ name: 'pc_if', kind: 'control' }), true);
});

test('the signal dictionary: width, stage and kind of each; the codes: words for every value a coded signal takes along the programs, and no value wider than its signal', () => {
  const sources = [DEFAULT_SOURCE, DATAPATH_DEFAULT_SOURCE,
    'li x1, 5\nli x2, 9\nmul x3, x1, x2\ndiv x4, x2, x1\nsb x3, 1(x0)\nlhu x5, 0(x0)\nlb x6, 1(x0)\nfence\nbeq x1, x1, t\nnop\nt: ebreak\n',
    'lw x3, 1(x0)\n', 'li x1, 2\njalr x0, 0(x1)\n', '.word 0xffffffff\n', 'li a7, 5\necall\n'];
  const seen = new Map();
  for (const src of sources) {
    const m = BASE.create({ signals: [...V.names] });
    m.load(program(src));
    for (let k = 0; k < 400; k++) {
      const s = m.evaluate().signals;
      for (const d of RV32IM_SIGNALS) {
        assert.ok(s[d.name] >= 0 && s[d.name] < 2 ** d.width, `${d.name} = ${s[d.name]} in ${d.width} bits`);
        if (d.codes) {
          const words = R.codes[d.codes][binary(s[d.name], d.width)];
          assert.equal(typeof words, 'string', `${d.name} = ${s[d.name]}: words for the code`);
          seen.set(`${d.codes}:${s[d.name]}`, words);
        }
      }
      if (m.step() !== 'step') break;
    }
  }
  // every event the processor judges was met: none, console write, halt, unsupported ecall, illegal, misaligned fetch, misaligned access
  for (const e of [0, 1, 2, 3, 4, 5, 6]) assert.ok([...seen.keys()].some((k) => k === `event:${e}`), `event ${e} met`);
  for (const sz of [0, 1, 2]) assert.ok(seen.has(`size:${sz}`), `size ${sz} met`);
  // the signals with `values` name the signal each code selects; the code 1110 of the ALU decoder is the multiply and divide unit
  assert.equal(RV32IM_INFO.ALUCtrl_ex.values['1110'], 'muldiv');
  assert.equal(RV32IM_INFO.PCSel_ex.values[1], 'pc_redirect_ex');
  for (const d of RV32IM_SIGNALS) {
    assert.ok(['control', 'data'].includes(d.kind) && ['IF', 'ID', 'EX', 'MEM', 'WB', 'hazard'].includes(d.stage) && d.rtl === d.name, d.name);
    if (d.codes) assert.equal(d.values, null, `${d.name}: words or names, not both`);
  }
  // a signal of the Chapter 8 dictionary with the same meaning is that signal as it is
  for (const name of ['pc_if', 'instr_id', 'src_a_ex', 'fwd_sel_a', 'result_wb']) assert.deepEqual({ ...RV32IM_INFO[name] }, { ...PIPE_SIGNALS.find((x) => x.name === name) });
});

test('the Chapter 8 variant is the view as it was: its keys, its export file names, its signals and its strings', () => {
  assert.equal(CH08.runView, 'pipe');
  assert.equal(CH08.key, 'pips.pipe');
  assert.equal(CH08.file, 'ch08');
  assert.equal(CH08.options, true);
  assert.equal(CH08.info, SIGNAL_INFO);
  assert.deepEqual(CH08.signals.map((s) => s.name), [...PIPE_SIGNALS, ...PIPE_EXT_SIGNALS].map((s) => s.name));
  assert.equal(CH08.S, STRINGS.pipe);
  assert.equal(CH08.ids, null);
  assert.equal(CH08.valueAt(GEOM), CH08.valueAt(GEOM), 'one table, as before');
  assert.ok(CH08.control({ kind: 'control' }) && !CH08.control({ kind: 'data' }));
  // what the base class leaves to a variant answers as the Chapter 8 view did
  assert.equal(PipeView.prototype.signalText(), '');
  assert.equal(Object.getOwnPropertyDescriptor(PipeView.prototype, 'describesSignals').get.call({}), false);
  assert.equal(PipeView.prototype.aboutButton(), null);
  assert.equal(PipeView.prototype.predText === Rv32imView.prototype.predText, false);
  // the RV32IM variant has none of the teaching model's settings, and its own key, file and drawing ids
  assert.equal(V.options, false);
  assert.equal(typeof V.paths, 'function', 'DS-4 step 3: the connections a cycle uses, derived from the design (test/hdl-design-paths.test.mjs)');
  assert.equal(V.key, 'pips.rv32i');
  assert.equal(V.file, 'rv32im');
  assert.equal(V.runView, 'rv32i');
  assert.equal(V.unavailable(), null);
  assert.equal(V.S.regNever, null);
  assert.equal(V.S.diagramTitle, R.diagramTitle);
  assert.equal(V.S.tabDiagram, STRINGS.pipe.tabDiagram, 'what it does not word is the Chapter 8 text');
  assert.equal(V.base, BASE);
});

test('the explanations of the view are behind "?" buttons and its notes carry their own names', () => {
  assert.equal(typeof Rv32imView.prototype.aboutButton, 'function');
  assert.ok(Array.isArray(R.about) && R.about.length === 3);
  for (const k of ['aboutLabel', 'legendLabel', 'summaryNoteLabel', 'drawingNoteLabel']) assert.equal(typeof R[k], 'string', k);
  assert.equal(new Set([R.aboutLabel, R.legendLabel, R.summaryNoteLabel, R.drawingNoteLabel]).size, 4, 'each button has its own name');
  assert.equal(Rv32imView.prototype.modeLine(), null);
  assert.equal(Rv32imView.prototype.predText(), '');
});

// ---- the wrapper of views.js ---------------------------------------------------------------------------------------------------------

/** A stand-in for the view (no DOM) with the members views.js reads, over a model of the standard design. */
function wrapped(src) {
  const model = BASE.create({ signals: [...V.names] });
  model.load(program(src));
  const rs = { pref: 'design', entryId: () => 'riscv-rv32im', isa: () => null, useDesign: async () => {} };
  const box = {};
  const v = { root: box, status: box, headerTools: box, dp: { svg: box, setLinks() {} }, targets: {}, diagramBox: {}, hazardsBox: {}, summaryBox: {}, registersBox: {}, cpiBox: {}, signalsBox: {},
    loaded: true, model, usingDesign: true, working: null, designRev: 0, rs, options: { x: 1 }, applyOptions() {}, stopReason: () => null,
    load() {}, reset: () => model.reset(), step: () => model.step(), back: () => model.back(), render() {}, setMemsys() {},
    exportModel: () => ({ model, signals: RV32IM_SIGNALS }) };
  return { v, model, w: rv32i(v, { openPanel() {}, message() {} }) };
}
const run = (w, limit = 600) => { for (let i = 0; i < limit; i++) { const r = w.step(); if (r !== STOP.NONE) return r; } throw new Error('no stop'); };

test('views.js rv32i: the tabs, the heading, the design entry and instruction set, the options left out, the waveform defaults', () => {
  const { w } = wrapped('halt: jal x0, halt\n');
  const P = { ...RISCV_STRINGS.pipe, ...R };
  assert.equal(w.title, 'RV32IM pipelined datapath');
  assert.equal(w.infoTitle, 'Pipeline details');
  assert.deepEqual(w.tabs.map((t) => t[0]), [P.tabDiagram, P.tabHazards, P.tabSummary, P.tabRegisters, P.tabCpi, P.tabSignals]);
  assert.equal(w.designEntry(), 'riscv-rv32im');
  assert.equal(w.assembleIsa(), null);
  assert.equal(typeof w.useDesign, 'function');
  assert.equal('options' in w, false, 'no settings of the teaching model');
  assert.deepEqual(w.waveform.defaults.filter((n) => !RV32IM_INFO[n]), [], 'the waveform opens on signals of the dictionary');
  assert.equal(typeof w.event, 'function', 'stop on a stall, a flush or a taken branch');
  assert.equal(w.revision().includes('design'), true);
  assert.equal(w.diagrams.length, 1);
});

test('views.js rv32i: the state: registers written, the data word written, the console, and the stop messages for halt, ebreak and exit', () => {
  // a store, a load and a console write, then the exit
  const { w, model } = wrapped(DEFAULT_SOURCE);
  let sawReg = false; let sawWord = false; let sawAccess = false;
  for (let i = 0; i < 600; i++) {
    const st = w.state();
    if (st.changed.length) { sawReg = true; assert.ok(/^x([1-9]|[12]\d|3[01])$/.test(st.changed[0]), st.changed[0]); }
    assert.ok(st.changed.every((c) => c !== 'x0' && c !== undefined));
    if (st.written) { sawWord = true; assert.equal(st.written.address % 4, 0); assert.equal(st.written.size, 4); }
    const a = w.dataAccess();
    if (a) { sawAccess = true; assert.ok([1, 2, 4].includes(a.size) && typeof a.write === 'boolean'); }
    if (w.step() !== STOP.NONE) break;
  }
  assert.ok(sawReg && sawAccess);
  const end = w.state();
  assert.equal(end.halted, true);
  assert.equal(end.error, null);
  assert.equal(end.output, 'sum computed\n', 'the console of ecall with a7 = 64');
  assert.equal(end.retired, model.stats.retired);
  assert.equal(w.stopMessage(STOP.HALT), R.exited('0x' + model.haltPc.toString(16).padStart(8, '0'), end.cycle, end.retired, end.registers.x10));
  assert.match(w.stopMessage(STOP.HALT), /Exited: ecall with a7 = 93 at 0x[0-9a-f]{8} reached WB after \d+ cycles with exit code 11; \d+ instructions completed\./);
  assert.equal(w.stopMessage(STOP.NONE), null);
  // back from the stop and again forward
  assert.equal(w.back(), true);
  assert.equal(w.state().halted, false);
  // the halt loop and ebreak
  const h = wrapped(DATAPATH_DEFAULT_SOURCE);
  assert.equal(run(h.w), STOP.HALT);
  assert.match(h.w.stopMessage(STOP.HALT), /^Halted: the halt instruction \(jal x0, 0\) at 0x[0-9a-f]{8} reached WB after \d+ cycles; \d+ instructions completed\.$/);
  assert.equal(h.w.state().registers.x10, 11, 'the default program of the other views sums to 11 here too');
  const e = wrapped('li x1, 1\nebreak\n');
  assert.equal(run(e.w), STOP.HALT);
  assert.match(e.w.stopMessage(STOP.HALT), /^Stopped: ebreak at 0x00000004 reached WB after \d+ cycles; 1 instructions completed\.$/);
});

test('views.js rv32i: the stop reasons the shell shows: an unsupported ecall, an illegal instruction, a misaligned fetch, load and store', () => {
  const cases = [
    ['li a7, 5\necall\n', /^unsupported ecall|ecall/],
    ['.word 0xffffffff\n', /unsupported instruction 0xffffffff at 0x00000000/],
    ['li x1, 2\njalr x0, 0(x1)\n', /misaligned instruction fetch at 0x00000002/],
    ['lw x3, 1(x0)\n', /misaligned 4-byte access at 0x00000001/],
    ['li x1, 3\nsh x1, 1(x0)\n', /misaligned 2-byte access at 0x00000001/],
  ];
  for (const [src, re] of cases) {
    const { w } = wrapped(src);
    assert.equal(run(w), STOP.ERROR, src);
    const st = w.state();
    assert.match(st.error, re, src);
    assert.equal(st.halted, false);
    assert.equal(w.stopMessage(STOP.ERROR), null);
    assert.equal(w.back(), true, 'a step back from the stop clears it');
    assert.equal(w.state().error, null);
  }
  // the console write is not a stop
  const { w } = wrapped('la a1, m\nli a0, 1\nli a2, 2\nli a7, 64\necall\nli a7, 93\necall\n.data\nm: .ascii "hi"\n');
  assert.equal(run(w), STOP.HALT);
  assert.equal(w.state().output, 'hi');
});

test('views.js rv32i: the counters, the memory port, the export model and the golden export', () => {
  const { w, model } = wrapped(DATAPATH_DEFAULT_SOURCE);
  run(w);
  const rows = w.counters();
  const P = RISCV_STRINGS.pipe.cpiRows;
  assert.deepEqual(rows.map((r) => r[0]), [P.stalls, P.redirects], 'no mispredictions: there is no predictor');
  assert.equal(rows[0][1], model.stats.loadUse);
  assert.ok(rows[0][1] > 0 && rows[1][1] > 0, 'the default program has a load-use stall and a taken branch');
  assert.equal(w.memoryPort(), model.dmem);
  assert.equal(w.memoryPort().read(0, 4) >>> 0, 3);
  const x = w.exportModel();
  assert.equal(x.signals, RV32IM_SIGNALS);
  assert.equal(x.model, model);
  const golden = model.golden();
  assert.equal(golden.length, 98, 'registers, halt PC, cycles and the data words 0 to 63');
  assert.deepEqual(golden.slice(0, 32), Array.from(model.x));
  assert.equal(golden[33], model.cycle);
  assert.equal(golden[34 + 6], 11, 'the sum the program stored in the data word after the array');
});

test('the descriptor: the RV32IM view is the fifth tab, of kind datapath, with its profile and its own design entry; its content loads the drawing and the design', async () => {
  const ids = descriptor.views.map((v) => v.id);
  assert.deepEqual(ids.slice(0, 6), ['isa', 'single', 'multi', 'pipe', 'rv32i', 'compare']);
  const view = descriptor.views.find((v) => v.id === 'rv32i');
  assert.deepEqual([view.kind, view.profile, view.names, view.label], ['datapath', 'rv32im', 'x', 'RV32IM']);
  assert.equal(view.defaultSource, undefined, 'it starts from the module\'s own program, which ends in the console write and the exit this processor serves');
  assert.equal(typeof view.load, 'function');
  const { loadRv32imContent } = await import('../src/arch/riscv/ui/rv32im-view.js');
  const calls = [];
  const had = globalThis.fetch;
  globalThis.fetch = async (u) => { calls.push(String(u)); return { ok: true, status: 200, json: async () => JSON.parse(readFileSync(fileURLToPath(u), 'utf8')) }; };
  try {
    const c = await loadRv32imContent(new URL('../', import.meta.url));
    assert.equal(c.tables, null);
    assert.deepEqual(c.geom, GEOM);
    assert.equal(c.design.name, 'riscv_rv32im');
    assert.ok(calls.some((u) => u.endsWith('content/geometry/rv32i.json')) && calls.some((u) => u.endsWith('content/designs/riscv-rv32im.json')));
  } finally { globalThis.fetch = had; }
});
