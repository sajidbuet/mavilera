// imported.js -- imported RTL (HDL Design Studio DS-5 step 4; draft WS-F-157: "Imported RTL is shown as a hierarchy with signal bindings,
// never as an editable teaching diagram"). Files the student opens (SystemVerilog or Verilog sources, and data files a memory reads with
// $readmemh) are elaborated with the Yosys pack into one flattened netlist (the form netlist.js accepts) and run on the evaluator; what is
// shown of it is named by a signal-binding manifest:
//   { format: 'mavilera-rtl-bindings/1', top, clock, reset: {name, active} | null, resetCycles, inputs: {port: value},
//     signals: [{path, width, name, format}] }
// `path` is a net of the flattened netlist (an instance path joined with dots, as Yosys's flatten names it, e.g. u_alu.y), `width` its
// width (at most 32 bits: the waveform's values), `name` what the waveform calls it, `format` hex, unsigned, signed or binary. The manifest
// is checked against the netlist: a path the netlist does not have (a stale manifest after a change of the sources) or a different width is
// an error, and nothing runs until it is mended. A run holds the reset for `resetCycles` clock edges, holds the other inputs at their
// values, and records every bound signal before each clock edge (the frames the waveform and the VCD export take, src/shell/vcd.js).
// No DOM, no Node-only API, no architecture imports.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { Evaluator } from './evaluator.js';

export const BINDINGS_FORMAT = 'mavilera-rtl-bindings/1';
export const FORMATS = Object.freeze(['hex', 'unsigned', 'signed', 'binary']);
export const MAX_BOUND = 64; // signals a manifest binds
export const MAX_CYCLES = 100000;

const IDENT = /^[A-Za-z_][\w$]*$/;
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The module names a source text defines (comments and strings left out). */
export function modulesIn(text) {
  const code = String(text).replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/.*$/gm, '').replace(/"(?:\\.|[^"\\])*"/g, '""');
  return [...code.matchAll(/(?:^|[\s;])(?:module|macromodule)\s+(?:automatic\s+|static\s+)?([A-Za-z_][\w$]*)/g)].map((m) => m[1]);
}

/** Whether a file is read as Verilog (by its extension); headers (.vh, .svh, read by `include) and memory files are data beside them. */
export const isSourceFile = (name) => /\.(?:sv|v)$/i.test(name);

/** The top module's named nets [{path, width}] and its ports [{name, dir, width}] (netlist.js form, flattened). */
export function netsOf(netlist, top) {
  const m = netlist?.modules?.[top];
  if (!m) return { nets: [], ports: [] };
  const nets = Object.entries(m.netnames ?? {}).filter(([n, d]) => !d.hide_name && !n.startsWith('$')).map(([path, d]) => ({ path, width: (d.bits ?? []).length }));
  nets.sort((a, b) => a.path.localeCompare(b.path, 'en'));
  const ports = Object.entries(m.ports ?? {}).map(([name, p]) => ({ name, dir: p.direction === 'output' ? 'out' : p.direction === 'input' ? 'in' : 'inout', width: (p.bits ?? []).length }));
  return { nets, ports };
}

/**
 * The instance hierarchy the flattened names keep: [{path, name, depth, signals}] in order, `path` '' for the top module. An instance
 * is every dotted prefix of a net's name; `signals` counts the nets directly inside it.
 */
export function hierarchyOf(netlist, top) {
  const { nets } = netsOf(netlist, top);
  const count = new Map([['', 0]]);
  for (const { path } of nets) {
    const parts = path.split('.');
    for (let k = 1; k < parts.length; k++) { const p = parts.slice(0, k).join('.'); if (!count.has(p)) count.set(p, 0); }
    const owner = parts.slice(0, -1).join('.');
    count.set(owner, (count.get(owner) ?? 0) + 1);
  }
  return [...count.keys()].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b, 'en')))
    .map((path) => ({ path, name: path === '' ? top : path.split('.').at(-1), depth: path === '' ? 0 : path.split('.').length, signals: count.get(path) }));
}

/** A first manifest for a netlist: the top's 1-bit clock and reset inputs found by their usual names, and its ports bound (32 bits at most). */
export function defaultBindings(netlist, top) {
  const { ports } = netsOf(netlist, top);
  const ins = ports.filter((p) => p.dir === 'in' && p.width === 1);
  const clock = ins.find((p) => /^(?:clk|clock|i_clk|clk_i)$/i.test(p.name))?.name ?? null;
  const rst = ins.find((p) => /^(?:rst|reset|i_rst|rst_i|rst_n|reset_n|rstn|resetn|i_rst_n|rst_ni)$/i.test(p.name));
  const reset = rst ? { name: rst.name, active: /n$|_n|ni$/i.test(rst.name) ? 0 : 1 } : null;
  const signals = ports.filter((p) => p.name !== clock && p.name !== rst?.name && p.width <= 32).slice(0, MAX_BOUND)
    .map((p) => ({ path: p.name, width: p.width, name: p.name, format: p.width === 1 ? 'unsigned' : 'hex' }));
  return { format: BINDINGS_FORMAT, top, clock, reset, resetCycles: 2, inputs: {}, signals };
}

/**
 * The problems of a manifest against a netlist: [{severity, code, message, path?}]; an error stops a run. Codes: bad-bindings (the form),
 * other-top, no-clock, bad-reset, bad-input, unknown-path (a stale path), width-mismatch, too-wide, bad-name, duplicate-name, bad-format.
 */
export function checkBindings(b, netlist) {
  const out = [];
  const add = (code, message, extra = {}) => out.push({ severity: 'error', code, ...extra, message });
  if (!isPlain(b) || b.format !== BINDINGS_FORMAT || !Array.isArray(b.signals)) { add('bad-bindings', `The manifest is not a ${BINDINGS_FORMAT} file.`); return out; }
  const { nets, ports } = netsOf(netlist, b.top);
  if (!netlist?.modules?.[b.top]) { add('other-top', `The manifest is for the top module "${b.top}", which the compiled sources do not have.`); return out; }
  const input1 = (n) => ports.some((p) => p.name === n && p.dir === 'in' && p.width === 1);
  if (b.clock !== null && !input1(b.clock)) add('no-clock', `The clock "${b.clock}" is not a 1-bit input of ${b.top}.`);
  if (b.reset !== null && b.reset !== undefined && (!isPlain(b.reset) || !input1(b.reset.name) || ![0, 1].includes(b.reset.active))) {
    add('bad-reset', 'The reset must be a 1-bit input of the top module with the active level 0 or 1.');
  }
  if (!Number.isInteger(b.resetCycles) || b.resetCycles < 0 || b.resetCycles > 1000) add('bad-reset', 'resetCycles must be a whole number from 0 to 1000.');
  for (const [k, v] of Object.entries(isPlain(b.inputs) ? b.inputs : {})) {
    const p = ports.find((x) => x.name === k && x.dir === 'in');
    if (!p || k === b.clock || k === b.reset?.name) add('bad-input', `"${k}" is not an input of ${b.top} that the manifest may hold at a value.`);
    else if (!Number.isInteger(v) || v < 0 || (p.width <= 32 && v >= 2 ** p.width)) add('bad-input', `The value of input "${k}" must be a whole number below 2^${p.width}.`);
  }
  if (b.signals.length > MAX_BOUND) add('bad-bindings', `A manifest binds at most ${MAX_BOUND} signals.`);
  const byPath = new Map(nets.map((n) => [n.path, n.width]));
  const names = new Set();
  b.signals.forEach((s, k) => {
    if (!isPlain(s)) { add('bad-bindings', `Signal ${k} is not a record.`); return; }
    if (!byPath.has(s.path)) add('unknown-path', `"${s.path}" is not a signal of the compiled design (a stale manifest?).`, { path: s.path });
    else if (byPath.get(s.path) !== s.width) add('width-mismatch', `"${s.path}" is ${byPath.get(s.path)} bits wide; the manifest says ${s.width}.`, { path: s.path });
    if (Number.isInteger(s.width) && s.width > 32) add('too-wide', `"${s.path}" is wider than 32 bits; the waveform shows signals of at most 32.`, { path: s.path });
    if (typeof s.name !== 'string' || !s.name.trim() || s.name.length > 64) add('bad-name', `Signal ${k} needs a display name of 1 to 64 characters.`, { path: s.path });
    else if (names.has(s.name)) add('duplicate-name', `Two signals are called "${s.name}".`, { path: s.path });
    else names.add(s.name);
    if (!FORMATS.includes(s.format)) add('bad-format', `The format of "${s.name}" must be one of ${FORMATS.join(', ')}.`, { path: s.path });
  });
  return out;
}

/**
 * A run of an imported netlist with its manifest: `frames(cycles)` gives the values of the bound signals ({name: value}) before each of
 * `cycles` clock edges after the reset, the first frame being the state after the reset is released. The evaluator is the same one the
 * designs run on (WS-F-158).
 */
export class ImportedRun {
  constructor(netlist, bindings) {
    const problems = checkBindings(bindings, netlist);
    if (problems.length) throw Object.assign(new Error(problems.map((p) => p.message).join('\n')), { problems });
    this.b = bindings;
    this.ev = new Evaluator(netlist, bindings.top);
  }

  /** The signals as the waveform panel and the VCD writer take them (`rtl`: the VCD's scopes follow the instance path). */
  signals() { return this.b.signals.map((s) => ({ name: s.name, width: s.width, kind: 'data', rtl: s.path })); }

  /** Reset, then `cycles` frames. */
  frames(cycles) {
    const n = Math.min(Math.max(0, Math.floor(cycles)), MAX_CYCLES);
    const { ev, b } = this;
    for (const [k, v] of Object.entries(b.inputs ?? {})) ev.poke(k, v);
    if (b.reset) ev.poke(b.reset.name, b.reset.active);
    ev.settle();
    for (let k = 0; k < b.resetCycles; k++) ev.clock();
    if (b.reset) { ev.poke(b.reset.name, 1 - b.reset.active); ev.settle(); }
    const frames = [];
    for (let c = 0; c < n; c++) {
      const f = {};
      for (const s of b.signals) f[s.name] = ev.read(s.path);
      frames.push(f);
      ev.clock();
    }
    return frames;
  }
}
