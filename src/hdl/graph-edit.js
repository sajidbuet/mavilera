// graph-edit.js -- the edit operations of the datapath tier (HDL Design Studio roadmap §5.1 tier 2, §9.6 step 1; spec WS-F-156,
// draft): pure operations on the hardware record of a design (design.js, form 2). Each takes a design and one operation and
// returns a new design, or refuses with a GraphEditError {code, message}; the input is never modified. Undo and redo are the shell's
// snapshot history (src/shell/design-workspace.js keeps the file text before each step), so an operation has no inverse here.
// What an operation refuses is what can be said of the operation itself (an unknown component, a name in use, a port of another
// width, a second driver); everything else (an input left open, a loop, a table cell of a new width) is validateDesign's, shown
// as a problem of the edited design, so that a student can make a design wrong on the way to a right one.
//
// Operations, {type, ...}:
//   add-component     {id, componentType, params?, tables?, at?}  a component (of the library type componentType) with no connections, at
//                     `at` when given (as place, in the same step); `tables` supplies tables its type names that
//                     the design lacks (by key; a key the design has is refused)
//   remove-component  {id}                          its connections, the tables no other component names, the nets left with no
//                     driver and no sink (not module inputs), their teaching entries and its layout entries go with it
//   rename-component  {id, to}
//   set-param         {id, param, value}            value undefined removes the parameter; ports that vanish are disconnected (a
//                     multiplexer widened or narrowed keeps the inputs it still has)
//   add-net           {name, width, input?}
//   remove-net        {name, force?}                refused while a port names it, unless `force` (then every port is disconnected);
//                     never the clock or the reset
//   rename-net        {name, to}                    connections, clock, reset and the teaching record follow
//   set-net-width     {name, width}
//   connect           {id, port, net, create?}      joins the port to the net (a port already joined moves); `create`: the net is
//                     added with the port's width when the design lacks it. Refused: another width; an output to a net that
//                     already has a driver (or is a module input)
//   disconnect        {id, port}                    the net stays (remove-net removes it)
//   add-control       {id, name, width, value?, net?}  a new output (a control signal) of a `table_decoder` in the forms
//                     opcode-columns, pattern-rows and state-columns: `value` (default all 0, MSB first) in every column or
//                     row; `net`: connected to that net, created with the width when absent
//   remove-control    {id, name}                    the output, its value in every column or row, its connection (not the last
//                     output)
//   set-control-width {id, name, width}             the output and every value: widened with 0 on the left; narrowed only when the
//                     bits dropped are 0 or x in every value
//   place             {id, at: [x, y]}              (step 2; layout only) the component's place in the drawing, cm, y up, its symbol's
//                     centre, on the 0.05 cm grid (design-geometry.js); `layout.placed[id]`
//   unplace           {id}                          the place removed: the drawing puts the component in its row of unplaced ones
// Names (component ids, net names, control names) are SystemVerilog identifiers that do not begin with "u_" (the emitter names the
// instance of a component `u_<id>`, and a net and an instance may not share a name). No DOM, no Node-only API, no architecture imports.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { LIBRARY } from './library.js';
import { DESIGN_FORMAT } from './design.js';

export const GRAPH_OPS = Object.freeze(['add-component', 'remove-component', 'rename-component', 'set-param', 'add-net', 'remove-net',
  'rename-net', 'set-net-width', 'connect', 'disconnect', 'add-control', 'remove-control', 'set-control-width', 'place', 'unplace']);

/** The decoder forms whose outputs are columns of values that may be added, removed and resized. */
export const CONTROL_FORMS = Object.freeze(['opcode-columns', 'pattern-rows', 'state-columns']);

/** A refused operation: `code` names the reason (for the interface's strings), `message` says it in English. */
export class GraphEditError extends Error {
  constructor(code, message, detail = {}) {
    super(message);
    this.name = 'GraphEditError';
    this.code = code;
    Object.assign(this, detail);
  }
}

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
// keys that a decoder table's rows and columns use for themselves (labels, opcodes, states), never a control name
const RESERVED_KEYS = new Set(['op', 'class', 'state', 'code', 'values', 'used_by', 'instr', 'comment', 'note', 'name']);
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const copy = (v) => JSON.parse(JSON.stringify(v));
const refuse = (code, message, detail) => { throw new GraphEditError(code, message, detail); };
const isWidth = (w) => Number.isInteger(w) && w >= 1 && w <= 1024;

function checkName(kind, name) {
  if (typeof name !== 'string' || !NAME.test(name)) refuse('bad-name', `${kind} ${JSON.stringify(name)} is not a name: letters, digits and _, not beginning with a digit.`);
  if (name.startsWith('u_')) refuse('bad-name', `${kind} "${name}" begins with "u_", which the generated SystemVerilog keeps for the instances of components.`);
}

/** The ports of a component by its type and parameters; refuses parameters that give none. */
function portsOf(library, comp) {
  const def = library[comp.type];
  if (!def) refuse('unknown-type', `Component "${comp.id}" has the unknown type "${comp.type}".`);
  let ports;
  try { ports = def.ports(comp.params ?? {}); } catch (e) { ports = null; refuse('bad-param', `Component "${comp.id}" (${comp.type}): these parameters give no ports (${e.message}).`); }
  if (!Array.isArray(ports) || ports.some((p) => !isWidth(p.width))) refuse('bad-param', `Component "${comp.id}" (${comp.type}): these parameters give a port without a valid width.`);
  return ports;
}

function findComp(hw, id) {
  const c = hw.components.find((x) => x.id === id);
  if (!c) refuse('unknown-component', `The design has no component "${id}".`);
  return c;
}

function findNet(hw, name) {
  const n = hw.nets.find((x) => x.name === name);
  if (!n) refuse('unknown-net', `The design has no net "${name}".`);
  return n;
}

/** Ports joined to a net: [{comp, port}]. */
function portsOn(hw, name) {
  const out = [];
  for (const c of hw.components) for (const [port, net] of Object.entries(c.connect ?? {})) if (net === name) out.push({ comp: c, port });
  return out;
}

/** Whether a net has a driver other than `except` ({id, port}): a module input, or an output port of a component. */
function driverOf(hw, library, name, except) {
  const n = hw.nets.find((x) => x.name === name);
  if (n?.input) return 'module input';
  for (const { comp, port } of portsOn(hw, name)) {
    if (except && comp.id === except.id && port === except.port) continue;
    const def = library[comp.type];
    let ports = null;
    try { ports = def?.ports(comp.params ?? {}); } catch { ports = null; }
    if (ports?.find((p) => p.name === port)?.dir === 'out') return `${comp.id}.${port}`;
  }
  return null;
}

function usedName(hw, name) {
  if (hw.nets.some((n) => n.name === name)) return `the net "${name}"`;
  return null;
}

function tablesNamed(library, comp) {
  try { return library[comp.type]?.tables?.(comp.params ?? {}) ?? []; } catch { return []; }
}

/** The values of one control (output) across a decoder's table, as {get, set} per column or row. */
function controlCells(hw, comp) {
  const p = comp.params ?? {};
  if (!CONTROL_FORMS.includes(p.form)) refuse('fixed-outputs', `Component "${comp.id}": the outputs of a ${p.form ?? 'decoder'} table are fixed; control signals are added to opcode-columns, pattern-rows and state-columns tables.`);
  const t = hw.tables?.[p.table];
  if (p.form === 'pattern-rows') {
    if (!Array.isArray(t)) refuse('bad-table', `Component "${comp.id}": table ${p.table} is not a list of rows.`);
    return t.map((row) => ({ has: (k) => isPlain(row) && k in row, get: (k) => row?.[k], set: (k, v) => { row[k] = v; }, del: (k) => { delete row[k]; } }));
  }
  if (!isPlain(t) || !Array.isArray(t.columns)) refuse('bad-table', `Component "${comp.id}": table ${p.table} has no columns.`);
  return t.columns.map((col) => {
    if (!isPlain(col.values)) col.values = {};
    return { has: (k) => k in col.values, get: (k) => col.values[k], set: (k, v) => { col.values[k] = v; }, del: (k) => { delete col.values[k]; } };
  });
}

function decoderOf(hw, id) {
  const c = findComp(hw, id);
  if (c.type !== 'table_decoder') refuse('not-a-decoder', `Component "${id}" is a ${c.type}, not a table decoder: only a decoder's table has control signals.`);
  if (!Array.isArray(c.params?.outputs) || !Array.isArray(c.params?.inputs)) refuse('bad-param', `Component "${id}": the decoder has no lists of inputs and outputs.`);
  return c;
}

const OPS = {
  'add-component'(hw, op, library, design) {
    checkName('Component id', op.id);
    if (hw.components.some((c) => c.id === op.id)) refuse('duplicate-id', `The design already has a component "${op.id}".`);
    if (!library[op.componentType]) refuse('unknown-type', `There is no component type "${op.componentType}" in the library.`);
    if (op.params !== undefined && !isPlain(op.params)) refuse('bad-param', 'The parameters of a component are an object.');
    const comp = { id: op.id, type: op.componentType, params: copy(op.params ?? {}), connect: {} };
    portsOf(library, comp);
    if (op.tables !== undefined) {
      if (!isPlain(op.tables)) refuse('bad-table', 'The tables of a new component are an object, by key.');
      const wanted = new Set(tablesNamed(library, comp));
      for (const k of Object.keys(op.tables)) {
        if (!wanted.has(k)) refuse('bad-table', `Component "${op.id}" (${comp.type}) does not read a table "${k}".`);
        if (k in hw.tables) refuse('duplicate-table', `The design already has a table "${k}".`);
        hw.tables[k] = copy(op.tables[k]);
      }
    }
    hw.components.push(comp);
    if (op.at !== undefined) OPS.place(hw, { id: op.id, at: op.at }, library, design); // added where it was dropped, in one step
  },

  'remove-component'(hw, op, library, design) {
    const comp = findComp(hw, op.id);
    hw.components = hw.components.filter((c) => c !== comp);
    const still = new Set(hw.components.flatMap((c) => tablesNamed(library, c)));
    for (const k of tablesNamed(library, comp)) if (!still.has(k)) delete hw.tables[k];
    const nets = new Set(Object.values(comp.connect ?? {}));
    for (const name of nets) {
      const n = hw.nets.find((x) => x.name === name);
      if (!n || n.input || name === hw.clock || name === hw.reset || portsOn(hw, name).length) continue;
      hw.nets = hw.nets.filter((x) => x !== n);
      if (isPlain(design.teaching?.signals)) delete design.teaching.signals[name];
    }
    if (isPlain(design.layout?.blocks)) delete design.layout.blocks[op.id];
    if (isPlain(design.layout?.placed)) delete design.layout.placed[op.id];
    if (Array.isArray(design.layout?.undrawn)) design.layout.undrawn = design.layout.undrawn.filter((x) => x !== op.id);
  },

  'rename-component'(hw, op, library, design) {
    const comp = findComp(hw, op.id);
    checkName('Component id', op.to);
    if (op.to === op.id) return;
    if (hw.components.some((c) => c.id === op.to)) refuse('duplicate-id', `The design already has a component "${op.to}".`);
    comp.id = op.to;
    for (const key of ['blocks', 'placed']) {
      const m = design.layout?.[key];
      if (isPlain(m) && op.id in m) { m[op.to] = m[op.id]; delete m[op.id]; }
    }
    if (Array.isArray(design.layout?.undrawn)) design.layout.undrawn = design.layout.undrawn.map((x) => (x === op.id ? op.to : x)).sort();
  },

  'set-param'(hw, op, library) {
    const comp = findComp(hw, op.id);
    if (typeof op.param !== 'string' || op.param === '') refuse('bad-param', 'A parameter is named by a non-empty string.');
    if (!isPlain(comp.params)) comp.params = {};
    if (op.value === undefined) delete comp.params[op.param];
    else comp.params[op.param] = copy(op.value);
    const ports = new Set(portsOf(library, comp).map((p) => p.name));
    for (const port of Object.keys(comp.connect ?? {})) if (!ports.has(port)) delete comp.connect[port];
  },

  'add-net'(hw, op) {
    checkName('Net', op.name);
    const used = usedName(hw, op.name);
    if (used) refuse('duplicate-net', `The design already has ${used}.`);
    if (!isWidth(op.width)) refuse('bad-width', `A net is 1 to 1024 bits wide, not ${JSON.stringify(op.width)}.`);
    hw.nets.push(op.input ? { name: op.name, width: op.width, input: true } : { name: op.name, width: op.width });
  },

  'remove-net'(hw, op, library, design) {
    const n = findNet(hw, op.name);
    if (op.name === hw.clock || op.name === hw.reset) refuse('clock-or-reset', `Net "${op.name}" is the design's ${op.name === hw.clock ? 'clock' : 'reset'}.`);
    const on = portsOn(hw, op.name);
    if (on.length && !op.force) refuse('net-in-use', `Net "${op.name}" is connected to ${on.map(({ comp, port }) => `${comp.id}.${port}`).join(', ')}.`, { ports: on.map(({ comp, port }) => `${comp.id}.${port}`) });
    for (const { comp, port } of on) delete comp.connect[port];
    hw.nets = hw.nets.filter((x) => x !== n);
    if (isPlain(design.teaching?.signals)) delete design.teaching.signals[op.name];
  },

  'rename-net'(hw, op, library, design) {
    const n = findNet(hw, op.name);
    checkName('Net', op.to);
    if (op.to === op.name) return;
    const used = usedName(hw, op.to);
    if (used) refuse('duplicate-net', `The design already has ${used}.`);
    for (const { comp, port } of portsOn(hw, op.name)) comp.connect[port] = op.to;
    n.name = op.to;
    if (hw.clock === op.name) hw.clock = op.to;
    if (hw.reset === op.name) hw.reset = op.to;
    const sig = design.teaching?.signals;
    if (isPlain(sig) && op.name in sig) { sig[op.to] = sig[op.name]; delete sig[op.name]; }
  },

  'set-net-width'(hw, op) {
    const n = findNet(hw, op.name);
    if (!isWidth(op.width)) refuse('bad-width', `A net is 1 to 1024 bits wide, not ${JSON.stringify(op.width)}.`);
    if ((op.name === hw.clock || op.name === hw.reset) && op.width !== 1) refuse('clock-or-reset', `Net "${op.name}" is the design's ${op.name === hw.clock ? 'clock' : 'reset'}, one bit wide.`);
    n.width = op.width;
  },

  connect(hw, op, library) {
    const comp = findComp(hw, op.id);
    const port = portsOf(library, comp).find((p) => p.name === op.port);
    if (!port) refuse('unknown-port', `Component "${op.id}" (${comp.type}) has no port "${op.port}".`);
    let net = hw.nets.find((x) => x.name === op.net);
    if (!net) {
      if (!op.create) refuse('unknown-net', `The design has no net "${op.net}".`);
      OPS['add-net'](hw, { name: op.net, width: port.width });
      net = hw.nets.find((x) => x.name === op.net);
    }
    if (net.width !== port.width) refuse('width-mismatch', `Port ${op.id}.${op.port} is ${port.width} bits wide and net "${net.name}" is ${net.width}.`, { portWidth: port.width, netWidth: net.width });
    if (port.dir === 'out') {
      const d = driverOf(hw, library, net.name, { id: op.id, port: op.port });
      if (d) refuse('already-driven', `Net "${net.name}" is already driven by ${d}; a net has one driver.`, { driver: d });
    }
    if (!isPlain(comp.connect)) comp.connect = {};
    comp.connect[op.port] = net.name;
  },

  disconnect(hw, op) {
    const comp = findComp(hw, op.id);
    if (!isPlain(comp.connect) || !(op.port in comp.connect)) refuse('not-connected', `Port ${op.id}.${op.port} is not connected.`);
    delete comp.connect[op.port];
  },

  'add-control'(hw, op, library) {
    const comp = decoderOf(hw, op.id);
    checkName('Control signal', op.name);
    if (RESERVED_KEYS.has(op.name)) refuse('bad-name', `"${op.name}" is a field of the table itself, not a control signal name.`);
    const p = comp.params;
    if ([...p.inputs, ...p.outputs].some((x) => x.name === op.name)) refuse('duplicate-control', `Component "${op.id}" already has a port "${op.name}".`);
    if (!isWidth(op.width)) refuse('bad-width', `A control signal is 1 to 1024 bits wide, not ${JSON.stringify(op.width)}.`);
    const value = op.value === undefined ? '0'.repeat(op.width) : op.value;
    if (typeof value !== 'string' || value.length !== op.width || !/^[01x]+$/.test(value)) refuse('bad-value', `The value of a ${op.width}-bit control signal is ${op.width} characters of 0, 1 and x, not ${JSON.stringify(value)}.`);
    const cells = controlCells(hw, comp);
    if (cells.some((c) => c.has(op.name))) refuse('duplicate-control', `Table ${p.table} already has a field "${op.name}".`);
    for (const c of cells) c.set(op.name, value);
    p.outputs.push({ name: op.name, width: op.width });
    if (op.net !== undefined) OPS.connect(hw, { id: op.id, port: op.name, net: op.net, create: true }, library);
  },

  'remove-control'(hw, op) {
    const comp = decoderOf(hw, op.id);
    const p = comp.params;
    const k = p.outputs.findIndex((o) => o.name === op.name);
    if (k < 0) refuse('unknown-control', `Component "${op.id}" has no output "${op.name}".`);
    if (p.outputs.length === 1) refuse('last-control', `Output "${op.name}" is the last output of component "${op.id}".`);
    for (const c of controlCells(hw, comp)) c.del(op.name);
    p.outputs.splice(k, 1);
    if (isPlain(comp.connect)) delete comp.connect[op.name];
  },

  // layout only (step 2): the hardware record is not touched
  place(hw, op, library, design) {
    findComp(hw, op.id);
    if (!Array.isArray(op.at) || op.at.length !== 2 || !op.at.every((v) => Number.isFinite(v) && Math.abs(v) <= 1000)) refuse('bad-place', `A place is [x, y] in cm, each within 1000, not ${JSON.stringify(op.at)}.`);
    if (!isPlain(design.layout)) design.layout = {};
    if (!isPlain(design.layout.placed)) design.layout.placed = {};
    design.layout.placed[op.id] = { at: op.at.map((v) => +(Math.round(v / 0.05) * 0.05).toFixed(4)) };
  },

  unplace(hw, op, library, design) {
    findComp(hw, op.id);
    if (!isPlain(design.layout?.placed) || !(op.id in design.layout.placed)) refuse('not-placed', `Component "${op.id}" has no place of its own.`);
    delete design.layout.placed[op.id];
  },

  'set-control-width'(hw, op) {
    const comp = decoderOf(hw, op.id);
    const out = comp.params.outputs.find((o) => o.name === op.name);
    if (!out) refuse('unknown-control', `Component "${op.id}" has no output "${op.name}".`);
    if (!isWidth(op.width)) refuse('bad-width', `A control signal is 1 to 1024 bits wide, not ${JSON.stringify(op.width)}.`);
    const cells = controlCells(hw, comp);
    const resized = cells.map((c) => {
      const v = c.get(op.name);
      if (typeof v !== 'string') return v; // a missing value stays missing (validateDesign reports it)
      if (op.width >= v.length) return '0'.repeat(op.width - v.length) + v;
      const dropped = v.slice(0, v.length - op.width);
      if (/1/.test(dropped)) refuse('would-lose-bits', `Narrowing "${op.name}" to ${op.width} bits would drop a 1 from the value "${v}".`);
      return v.slice(v.length - op.width);
    });
    cells.forEach((c, k) => { if (typeof resized[k] === 'string') c.set(op.name, resized[k]); });
    out.width = op.width;
  },
};

/**
 * Apply one operation to a design.
 * @param {object} design a design of form 2 (design.js); not modified
 * @param {object} op one operation (see the header)
 * @param {object} [library] the component library (default LIBRARY)
 * @returns {object} the edited design (a new object)
 * @throws {GraphEditError} when the operation is refused
 */
export function applyGraphEdit(design, op, library = LIBRARY) {
  if (!isPlain(op) || !OPS[op.type]) refuse('unknown-op', `There is no datapath operation ${JSON.stringify(op?.type)}; the operations are ${GRAPH_OPS.join(', ')}.`);
  if (design?.format !== DESIGN_FORMAT) refuse('bad-format', `Datapath operations edit a design of the form ${DESIGN_FORMAT}.`);
  const out = copy(design);
  const hw = out.hardware;
  if (!isPlain(hw) || !Array.isArray(hw.components) || !Array.isArray(hw.nets) || !isPlain(hw.tables)) refuse('bad-format', 'The design has no hardware record with components, nets and tables.');
  OPS[op.type](hw, op, library, out);
  return out;
}

/** Whether an operation is one of the datapath operations (a kit routes these here and the table operations to its own edit). */
export const isGraphOp = (op) => isPlain(op) && GRAPH_OPS.includes(op.type);

/**
 * What the datapath editor shows of a design (step 5), so that the shell never reads the design's form: its components with their
 * ports and the net of each, and its nets with their widths, drivers and readers.
 * @returns {{components: {id: string, type: string, params: object, decoder: boolean, controls: boolean, placed: number[] | null,
 *   ports: {name: string, dir: 'in' | 'out', width: number, net: string | null}[]}[], nets: {name: string, width: number, input: boolean,
 *   driver: string | null, readers: string[]}[], clock: string | null, reset: string | null}}
 *   `controls`: a decoder whose outputs (control signals) may be added and removed; `placed`: the component's own place, if any
 */
export function graphStructure(design, library = LIBRARY) {
  const hw = design?.hardware ?? {};
  const nets = new Map((hw.nets ?? []).map((n) => [n.name, { name: n.name, width: n.width, input: n.input === true, driver: n.input ? 'input' : null, readers: [] }]));
  const components = (hw.components ?? []).map((c) => {
    let ports = [];
    try { ports = library[c.type]?.ports(c.params ?? {}) ?? []; } catch { ports = []; }
    const list = ports.map((p) => {
      const net = c.connect?.[p.name] ?? null;
      const n = nets.get(net);
      if (n) { if (p.dir === 'out') n.driver = `${c.id}.${p.name}`; else n.readers.push(`${c.id}.${p.name}`); }
      return { name: p.name, dir: p.dir, width: p.width, net };
    });
    const at = design?.layout?.placed?.[c.id]?.at;
    return { id: c.id, type: c.type, params: copy(c.params ?? {}), decoder: c.type === 'table_decoder', controls: c.type === 'table_decoder' && CONTROL_FORMS.includes(c.params?.form),
      placed: Array.isArray(at) ? [...at] : null, ports: list };
  });
  return { components, nets: [...nets.values()], clock: hw.clock ?? null, reset: hw.reset ?? null };
}
