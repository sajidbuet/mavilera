// design.js -- the design form of the Design Studio and its checks (HDL Design Studio roadmap §5.4, §9.2 step 2): a
// versioned, plain-JSON design with three records kept apart,
//   hardware: { name?, clock, reset, tables, isa?, tablesFrom?, nets: [{name, width, input?}],
//               components: [{id, type, params, connect: {port: net}}] }
//     nets are named bit vectors; `input: true` marks a module input (the clock and the reset are two of them) that
//     something outside drives; every other net is driven by exactly one output port; the connection list is the
//     `connect` map of each component, so a port is joined to at most one net by construction and the driver and the
//     sinks of a net are the output and input ports that name it. The clock and the reset of registers and memories are
//     implicit (`hardware.clock`, `hardware.reset`). `tables` (form 2) is an object holding the tables themselves, by key:
//     the keys the components name (`params.table`, via each library type's `tables(params)`) and nothing else; there is no
//     other source of tables, so validate, lower and emit read them from the design. `isa` (optional) is the sorted array of
//     the mnemonics the design implements (checked for form only: non-empty strings, no duplicates, sorted by `<`).
//     `tablesFrom` (optional, written by migrateDesign) is the provenance of tables copied from a file:
//     {path: the v1 `hardware.tables` path, _source: the `_source` record of the tables file (or null)}.
//     `sources` (optional, DS-5 step 3; sources.js): {component id: {text}}, the RTL of the source-authoritative components; checked
//     here for form only (an object, components the design has, a text of at most MAX_SOURCE_CHARS characters); whether a text is
//     compiled and fits its component is sources.js sourceProblems.
//     Form 1 (`mavilera-design/1`, the shipped content/designs/riscv-single.json) has `tables` as the PATH of the tables
//     file; a form-1 design is refused by validateDesign, lower and emitSystemVerilog with code `needs-migration`:
//     migrateDesign(design1, tablesFile, {isa}) gives the form-2 design, and passes a form-2 design through unchanged.
//   profile (optional, beside `hardware`; DS-3): the id of the machine profile the design is written for (src/core/profiles.js:
//     the memory organisation, the base addresses and the default instruction set), for instance "ch07" for the multicycle design;
//     checked for form only (a non-empty string). The instruction set a design implements is still `hardware.isa`.
//   teaching: { dictionary, signals: {net: signal name} }   which design net is which signal of the signal dictionary
//   layout:   { geometry, blocks: {component id: block name}, placed?: {component id: {at: [x, y]}}, undrawn?: [component id] } where a component is a drawn block;
//             `placed` (DS-4 step 2): the place of a component the geometry has no block for, cm, y up (design-geometry.js draws it);
//             `undrawn` (DS-4 step 2): the components the geometry does not show, being parts of a drawn block (slices, gates, constants)
// A change to `layout` never changes `hardware`. serialiseDesign writes a design with sorted keys. validateDesign checks a
// design against a component library (library.js) and returns the problems (table problems included: wrong widths, bad
// characters, missing values, duplicate opcodes or selects, opcodes that are not 32-bit RISC-V ones, rows that conflict or are
// redundant); lower.js refuses a design that has an error. No DOM, no Node-only API, no architecture imports.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { LIBRARY } from './library.js';

export const DESIGN_FORMAT = 'mavilera-design/2';
/** The longest RTL text a source-authoritative component keeps (DS-5 step 3). */
export const MAX_SOURCE_CHARS = 65536;
export const DESIGN_FORMAT_V1 = 'mavilera-design/1';

const sortKeys = (v) => {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
  return v;
};

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const copy = (v) => JSON.parse(JSON.stringify(v));

/**
 * A form-1 design as a form-2 design: the tables the components reference are copied from `tablesFile` into
 * `hardware.tables`, `hardware.tablesFrom` records where they came from, `hardware.isa` is the caller's. A form-2 design is
 * returned unchanged (the same object); any other format is refused. The input is not modified.
 * @param {object} design a design of either form
 * @param {object} tablesFile the parsed tables file the form-1 design's `hardware.tables` names
 * @param {{isa?: Iterable<string>, library?: object}} [options] isa: the mnemonics the design implements (sorted here); library:
 *   the component library that says which tables a component reads (default LIBRARY)
 * @returns {object} the form-2 design
 * @throws {Error} for a format that is neither form, a form-1 design without a tables object, or a referenced table missing
 */
export function migrateDesign(design, tablesFile, { isa, library = LIBRARY } = {}) {
  if (design?.format === DESIGN_FORMAT) return design;
  if (design?.format !== DESIGN_FORMAT_V1) {
    throw new Error(`Cannot migrate a design of the format ${JSON.stringify(design?.format)}: only ${DESIGN_FORMAT_V1} (migrated) and ${DESIGN_FORMAT} (read as it is) are known.`);
  }
  const hw = design.hardware;
  if (!isPlainObject(hw) || !Array.isArray(hw.components)) throw new Error('Cannot migrate: the design has no hardware record with a list of components.');
  if (!isPlainObject(tablesFile)) throw new Error('Cannot migrate a form-1 design without its tables file (the parsed JSON object).');
  const keys = new Set();
  for (const c of hw.components) for (const k of library[c.type]?.tables?.(c.params ?? {}) ?? []) keys.add(k);
  const tables = {};
  for (const k of [...keys].sort()) {
    if (tablesFile[k] === undefined) throw new Error(`Cannot migrate: the design names the table "${k}", which the tables file does not have.`);
    tables[k] = copy(tablesFile[k]);
  }
  const out = copy(design);
  out.format = DESIGN_FORMAT;
  out.hardware.tables = tables;
  out.hardware.tablesFrom = { path: typeof hw.tables === 'string' ? hw.tables : null, _source: tablesFile._source === undefined ? null : copy(tablesFile._source) };
  if (isa !== undefined) out.hardware.isa = [...isa].sort();
  return out;
}

/** The design as JSON text: sorted keys, two-space indent, one trailing newline. Same design, same bytes. */
export function serialiseDesign(design) {
  return `${JSON.stringify(sortKeys(design), null, 2)}\n`;
}

/**
 * Component and net tables of a design, with the problems found on the way. Used by validateDesign and lower().
 * @returns {{problems: object[], comps: Map, nets: Map}} comps: id -> {comp, def, ports: [{name, dir, width}]};
 *   nets: name -> {name, width, input, drivers: [{comp, port}], sinks: [{comp, port}]}
 */
export function analyseDesign(design, library) {
  const problems = [];
  const add = (severity, code, message, extra = {}) => problems.push({ severity, code, ...extra, message });
  const comps = new Map(); const nets = new Map();
  const hw = design?.hardware;
  if (design?.format === DESIGN_FORMAT_V1) {
    add('error', 'needs-migration', `The design is in the form ${DESIGN_FORMAT_V1}, which keeps the path of its tables file; call migrateDesign(design, tablesFile, {isa}) to get the form ${DESIGN_FORMAT} first.`);
    return { problems, comps, nets, fatal: true };
  }
  if (!design || design.format !== DESIGN_FORMAT) add('error', 'bad-format', `The design's format is ${JSON.stringify(design?.format)}; this version reads ${DESIGN_FORMAT}.`);
  if (!hw || !Array.isArray(hw.components) || !Array.isArray(hw.nets)) {
    add('error', 'bad-format', 'The design has no hardware record with lists of nets and components.');
    return { problems, comps, nets };
  }
  if (!isPlainObject(hw.tables)) {
    add('error', 'bad-format', `hardware.tables must be an object holding the tables, not ${JSON.stringify(hw.tables)}.`);
    return { problems, comps, nets, fatal: true };
  }
  const tables = hw.tables;
  for (const n of hw.nets) {
    if (nets.has(n.name)) { add('error', 'duplicate-net', `Net "${n.name}" is declared twice.`, { net: n.name }); continue; }
    if (!Number.isInteger(n.width) || n.width < 1) { add('error', 'bad-net', `Net "${n.name}" has the width ${n.width}.`, { net: n.name }); continue; }
    nets.set(n.name, { name: n.name, width: n.width, input: n.input === true, drivers: [], sinks: [] });
  }
  for (const comp of hw.components) {
    if (comps.has(comp.id)) { add('error', 'duplicate-id', `Component id "${comp.id}" is used twice.`, { component: comp.id }); continue; }
    const def = library[comp.type];
    if (!def) { add('error', 'unknown-type', `Component "${comp.id}" has the unknown type "${comp.type}".`, { component: comp.id }); continue; }
    const params = comp.params ?? {};
    let ports;
    try {
      ports = def.ports(params);
      if (!Array.isArray(ports) || ports.some((p) => !Number.isInteger(p.width) || p.width < 1)) throw new Error('a port has no valid width');
    } catch (e) {
      add('error', 'bad-param', `Component "${comp.id}" (${comp.type}) has parameters that give no ports: ${e.message}.`, { component: comp.id });
      continue;
    }
    comps.set(comp.id, { comp, def, ports });
    const missing = (def.tables?.(params) ?? []).filter((k) => !(k in tables));
    for (const k of missing) add('error', 'unknown-table', `Component "${comp.id}" names the table "${k}", which the tables file does not have.`, { component: comp.id });
    if (!missing.length && def.check) {
      let msgs;
      try { msgs = def.check(params, tables); } catch (e) { msgs = [`the check failed: ${e.message}`]; }
      for (const m of msgs) add('error', 'bad-param', `Component "${comp.id}" (${comp.type}): ${m}.`, { component: comp.id });
    }
  }
  for (const [id, { comp, ports }] of comps) {
    const connect = comp.connect ?? {};
    for (const port of Object.keys(connect).sort()) {
      const p = ports.find((q) => q.name === port);
      if (!p) { add('error', 'unknown-port', `Component "${id}" (${comp.type}) has no port "${port}".`, { component: id }); continue; }
      const net = nets.get(connect[port]);
      if (!net) { add('error', 'unknown-net', `Port ${id}.${port} is connected to the undeclared net "${connect[port]}".`, { component: id, net: connect[port] }); continue; }
      if (net.width !== p.width) add('error', 'width-mismatch', `Port ${id}.${port} is ${p.width} bits wide and net "${net.name}" is ${net.width}.`, { component: id, net: net.name });
      (p.dir === 'out' ? net.drivers : net.sinks).push({ comp: id, port });
    }
    for (const p of ports) {
      if (p.dir === 'in' && !(p.name in connect)) add('error', 'unconnected-input', `Input ${id}.${p.name} is not connected.`, { component: id });
      else if (p.dir === 'out' && !(p.name in connect)) add('warning', 'unconnected-output', `Output ${id}.${p.name} drives nothing.`, { component: id });
    }
  }
  for (const net of nets.values()) {
    const n = net.drivers.length + (net.input ? 1 : 0);
    if (n === 0) add('error', 'no-driver', `Net "${net.name}" has no driver.`, { net: net.name });
    else if (n > 1) add('error', 'multiple-drivers', `Net "${net.name}" has ${n} drivers (${[...(net.input ? ['module input'] : []), ...net.drivers.map((d) => `${d.comp}.${d.port}`)].join(', ')}).`, { net: net.name });
  }
  return { problems, comps, nets };
}

/**
 * Checks a design.
 * @param {object} design the design (see the header)
 * @param {object} library component types by name (LIBRARY of library.js)
 * @param {{signals?: {name: string, width: number}[], blocks?: Iterable<string>, opcodes?: Iterable<number>}} [options]
 *   signals, blocks: the signal dictionary and the block names of the geometry file, to check the teaching and layout
 *   records against; opcodes: the major opcodes the architecture knows (a decoder column with another opcode is an error;
 *   without the option only the 32-bit form, low two bits 11, is checked), passed by the caller so that this module imports
 *   no architecture
 * @returns {{severity: 'error'|'warning', code: string, component?: string, net?: string, table?: string, row?: number,
 *   otherRow?: number, column?: number, otherColumn?: number, field?: string, message: string}[]}
 *   Codes: needs-migration, bad-format, duplicate-net, bad-net, duplicate-id, unknown-type, bad-param, unknown-table,
 *   unknown-port, unknown-net, width-mismatch, unconnected-input, unconnected-output (warning), no-driver,
 *   multiple-drivers, no-clock, bad-reset, combinational-loop, unknown-signal, unmapped-signal (warning),
 *   unknown-component, unknown-block, bad-layout, bad-isa, duplicate-isa, unsorted-isa, bad-profile; the agreement of a next-state table
 *   with the opcode-columns decoder that reads the same opcode net (DS-3): class-opcode-mismatch, class-name-mismatch,
 *   class-not-in-decoder (errors), class-missing-in-next-state (warning); table problems (each with the component, the
 *   table and the row, column or field it concerns): table-missing-value, table-bad-char, table-width,
 *   table-bad-expression, table-duplicate-opcode, table-duplicate-select, table-not-rv32-opcode, table-unknown-opcode,
 *   conflicting-rows, redundant-row (warning); and, for the state-columns and next-state forms of a finite-state machine
 *   (DS-3): table-duplicate-state, table-duplicate-code, table-bad-code, table-unknown-state, table-unknown-class,
 *   table-duplicate-class (table-duplicate-opcode, table-width, table-bad-expression, conflicting-rows and redundant-row
 *   are used there too).
 */
export function validateDesign(design, library, options = {}) {
  const { problems, comps, nets, fatal } = analyseDesign(design, library);
  const add = (severity, code, message, extra = {}) => problems.push({ severity, code, ...extra, message });
  const hw = design?.hardware;
  if (fatal || !hw || !Array.isArray(hw.components) || !Array.isArray(hw.nets)) return problems;

  // the tables: what a type's own parameter check cannot say about a cell, a row or a pair of rows
  const failed = new Set(problems.filter((p) => p.severity === 'error' && p.component).map((p) => p.component));
  for (const [id, { comp, def }] of comps) {
    if (failed.has(id) || typeof def.checkTable !== 'function') continue;
    let found;
    try { found = def.checkTable(comp.params ?? {}, hw.tables, { opcodes: options.opcodes ? new Set(options.opcodes) : null }); } catch (e) { found = [{ severity: 'error', code: 'bad-param', message: `the table check failed: ${e.message}` }]; }
    for (const p of found) problems.push({ ...p, component: id, message: `Component "${id}" (${comp.type}): ${p.message}` });
  }

  // DS-3 step 1: a next-state table names the instruction classes by opcode (its `classes`); where an `opcode-columns` decoder reads
  // the same opcode net, the two lists must agree, or the controller and the decoder would disagree about what an opcode is.
  for (const [id, { comp }] of comps) {
    if (comp.type !== 'table_decoder' || comp.params?.form !== 'next-state' || failed.has(id)) continue;
    const next = hw.tables[comp.params.table];
    const opNet = comp.connect?.[comp.params.inputs?.[1]?.name];
    if (!opNet || !Array.isArray(next?.classes)) continue;
    for (const [did, { comp: dec }] of comps) {
      if (dec.type !== 'table_decoder' || dec.params?.form !== 'opcode-columns' || failed.has(did)) continue;
      if (dec.connect?.[dec.params.inputs?.[0]?.name] !== opNet) continue;
      const cols = hw.tables[dec.params.table]?.columns;
      if (!Array.isArray(cols)) continue;
      const where = (k) => ({ component: id, table: comp.params.table, row: k, field: 'class' });
      const used = new Set();
      next.classes.forEach((c, k) => {
        const byName = cols.findIndex((x) => x?.class === c?.class);
        const byOp = cols.findIndex((x) => x?.op === c?.op);
        if (byName >= 0) {
          used.add(byName);
          if (cols[byName].op !== c.op) add('error', 'class-opcode-mismatch', `Component "${id}" (table_decoder): table ${comp.params.table}: class "${c.class}" has the opcode ${c.op}, but the decoder table ${dec.params.table} (component "${did}") has it at the opcode ${cols[byName].op}.`, where(k));
        } else if (byOp >= 0) {
          used.add(byOp);
          add('error', 'class-name-mismatch', `Component "${id}" (table_decoder): table ${comp.params.table}: class "${c.class}" has the opcode ${c.op}, which the decoder table ${dec.params.table} (component "${did}") calls "${cols[byOp].class}".`, where(k));
        } else add('error', 'class-not-in-decoder', `Component "${id}" (table_decoder): table ${comp.params.table}: class "${c.class}" (opcode ${c.op}) is in no column of the decoder table ${dec.params.table} (component "${did}").`, where(k));
      });
      cols.forEach((x, k) => {
        if (!used.has(k)) add('warning', 'class-missing-in-next-state', `Component "${did}" (table_decoder): table ${dec.params.table}: column ${k} (${x?.class}, opcode ${x?.op}) is in no class of the next-state table ${comp.params.table} (component "${id}"), so that opcode takes the "other" transition.`, { component: did, table: dec.params.table, column: k });
      });
    }
  }

  // DS-5 step 3: the RTL of source-authoritative components (sources.js), checked for form
  if (hw.sources !== undefined) {
    if (!isPlainObject(hw.sources)) add('error', 'bad-sources', 'hardware.sources must be an object of {text} records by component id.');
    else {
      for (const id of Object.keys(hw.sources).sort()) {
        const s = hw.sources[id];
        if (!comps.has(id)) add('error', 'unknown-component', `hardware.sources holds RTL for "${id}", which is not a component of the design.`, { component: id });
        else if (!isPlainObject(s) || typeof s.text !== 'string') add('error', 'bad-sources', `The RTL of component "${id}" must be a {text} record.`, { component: id });
        else if (s.text.length > MAX_SOURCE_CHARS) add('error', 'source-too-long', `The RTL of component "${id}" is ${s.text.length} characters long; at most ${MAX_SOURCE_CHARS} are kept.`, { component: id });
      }
    }
  }

  if (design.profile !== undefined && !(typeof design.profile === 'string' && design.profile !== '')) add('error', 'bad-profile', `The design's profile must be a non-empty string (the id of a machine profile), not ${JSON.stringify(design.profile)}.`);

  if (hw.isa !== undefined) {
    const isa = hw.isa;
    if (!Array.isArray(isa)) add('error', 'bad-isa', 'hardware.isa must be an array of mnemonics.');
    else {
      isa.forEach((m, k) => { if (typeof m !== 'string' || m === '') add('error', 'bad-isa', `hardware.isa[${k}] must be a non-empty string, not ${JSON.stringify(m)}.`); });
      const seen = new Set();
      for (const m of isa) { if (typeof m === 'string' && m !== '') { if (seen.has(m)) add('error', 'duplicate-isa', `hardware.isa lists "${m}" twice.`); seen.add(m); } }
      const words = isa.filter((m) => typeof m === 'string' && m !== '');
      if (words.some((m, k) => k > 0 && words[k - 1] > m)) add('error', 'unsorted-isa', 'hardware.isa must be sorted.');
    }
  }

  const clocked = [...comps.values()].some(({ def }) => def.clocked);
  const clk = nets.get(hw.clock);
  if (clocked && !(clk && clk.input && clk.width === 1)) add('error', 'no-clock', `The design has clocked components and no clock: hardware.clock must name a 1-bit module input (it is ${JSON.stringify(hw.clock)}).`);
  if (hw.reset !== undefined && hw.reset !== null) {
    const r = nets.get(hw.reset);
    if (!(r && r.input && r.width === 1)) add('error', 'bad-reset', `hardware.reset must name a 1-bit module input (it is ${JSON.stringify(hw.reset)}).`);
  }

  // combinational loops: depth-first search over nets, edges along the combinational paths of the components
  const edges = new Map();
  for (const [id, { comp, def, ports }] of comps) {
    const connect = comp.connect ?? {};
    const pairs = def.paths ? def.paths(comp.params ?? {}) : def.deferred ? [] : ports.filter((p) => p.dir === 'in').flatMap((i) => ports.filter((p) => p.dir === 'out').map((o) => [i.name, o.name]));
    for (const [i, o] of pairs) {
      if (!(i in connect) || !(o in connect) || !nets.has(connect[i]) || !nets.has(connect[o])) continue;
      if (!edges.has(connect[i])) edges.set(connect[i], []);
      edges.get(connect[i]).push({ to: connect[o], via: id });
    }
  }
  const state = new Map();
  for (const root of [...edges.keys()].sort()) {
    if (state.get(root)) continue;
    const stack = [{ net: root, k: 0 }];
    state.set(root, 1);
    let found = false;
    while (stack.length && !found) {
      const top = stack[stack.length - 1];
      const out = edges.get(top.net) ?? [];
      if (top.k < out.length) {
        const e = out[top.k++];
        if (state.get(e.to) === 1) {
          add('error', 'combinational-loop', `Combinational loop: net "${e.to}" feeds itself through component "${e.via}" without a register.`, { component: e.via, net: e.to });
          found = true;
        } else if (!state.get(e.to)) { state.set(e.to, 1); stack.push({ net: e.to, k: 0 }); }
      } else { state.set(top.net, 2); stack.pop(); }
    }
    if (found) break;
  }

  const teaching = design.teaching?.signals ?? {};
  const dict = options.signals ? new Map(options.signals.map((s) => [s.name, s])) : null;
  for (const net of Object.keys(teaching).sort()) {
    if (!nets.has(net)) { add('error', 'unknown-net', `The teaching record names the net "${net}", which the hardware record does not have.`, { net }); continue; }
    if (!dict) continue;
    const s = dict.get(teaching[net]);
    if (!s) add('error', 'unknown-signal', `Net "${net}" is mapped to "${teaching[net]}", which is not in the signal dictionary.`, { net });
    else if (s.width !== nets.get(net).width) add('error', 'width-mismatch', `Net "${net}" is ${nets.get(net).width} bits wide and the signal "${s.name}" is ${s.width}.`, { net });
  }
  if (dict) {
    const mapped = new Set(Object.values(teaching));
    for (const name of dict.keys()) if (!mapped.has(name)) add('warning', 'unmapped-signal', `The signal "${name}" of the dictionary is mapped to no net.`);
  }

  const blocks = options.blocks ? new Set(options.blocks) : null;
  for (const id of Object.keys(design.layout?.blocks ?? {}).sort()) {
    if (!comps.has(id)) add('error', 'unknown-component', `The layout record names the component "${id}", which the hardware record does not have.`, { component: id });
    else if (blocks && !blocks.has(design.layout.blocks[id])) add('error', 'unknown-block', `The layout record maps "${id}" to the block "${design.layout.blocks[id]}", which the geometry file does not have.`, { component: id });
  }
  // DS-4 step 2: the components the drawing does not show (inside a drawn block), and the places of those it has no block for
  const undrawn = design.layout?.undrawn;
  if (undrawn !== undefined && !(Array.isArray(undrawn) && undrawn.every((x) => typeof x === 'string'))) add('error', 'bad-layout', 'layout.undrawn must be a list of component ids.');
  else for (const id of undrawn ?? []) if (!comps.has(id)) add('error', 'unknown-component', `The layout record lists the component "${id}" as not drawn, which the hardware record does not have.`, { component: id });
  const placed = design.layout?.placed;
  if (placed !== undefined && !isPlainObject(placed)) add('error', 'bad-layout', 'layout.placed must be an object: component id -> {at: [x, y]}.');
  for (const id of Object.keys(isPlainObject(placed) ? placed : {}).sort()) {
    if (!comps.has(id)) add('error', 'unknown-component', `The layout record places the component "${id}", which the hardware record does not have.`, { component: id });
    else if (!(Array.isArray(placed[id]?.at) && placed[id].at.length === 2 && placed[id].at.every(Number.isFinite))) add('error', 'bad-layout', `The place of "${id}" must be {at: [x, y]} in cm.`, { component: id });
  }
  return problems;
}
