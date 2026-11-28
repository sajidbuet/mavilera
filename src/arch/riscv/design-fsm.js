// design-fsm.js -- the controller of a multicycle design, read from its tables (HDL Design Studio DS-3 step 4): the states, the transitions
// and the Moore outputs as the multicycle view draws them, and the checks that only a controller has. Pure: no DOM, no netlist; it reads the
// design's `table_decoder` components of the forms `state-columns` (the Moore output table: one column {state, code, values} per state) and
// `next-state` (classes {class, op}, transitions {from, on, to}, default), so that an edited design's state diagram and state-output table
// are drawn from the design that runs, not from the teaching model's. The rule of the next-state table is the one of src/hdl/library.js
// (nextStateSpec): the first row of the state that is "always" (on null) or lists the class, else the first "other" row, else the default.
// Checks (`fsmProblems`, added to the design check by design-single.js `designProblems`; they say nothing when the design has no such tables):
//   fsm-no-state, fsm-fetch-code (errors: the view and the retirement records need the states FETCH and DECODE, and the state register resets
//   to code 0, which must be FETCH); state-unreachable, no-next-state (warnings: a state no class reaches from FETCH; a state that a class
//   reaches and no row takes, so that the class goes to the default state).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { RISCV_STRINGS } from './strings.js';

const F = RISCV_STRINGS.design.fsm;
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The controller's two tables of a design: {mooreId, nextId, moore, next, outputs, inputs}, or null when the design has no well-formed
 * pair (a `state-columns` decoder, and a `next-state` decoder that names it in `states`).
 */
export function fsmOf(design) {
  const hw = design?.hardware;
  if (!isPlain(hw) || !Array.isArray(hw.components) || !isPlain(hw.tables)) return null;
  for (const c of hw.components) {
    const p = c?.params;
    if (c?.type !== 'table_decoder' || !isPlain(p) || p.form !== 'next-state' || typeof p.table !== 'string' || typeof p.states !== 'string') continue;
    const next = hw.tables[p.table];
    const moore = hw.tables[p.states];
    if (!isPlain(next) || !Array.isArray(next.classes) || !Array.isArray(next.transitions) || typeof next.default !== 'string') continue;
    if (!isPlain(moore) || !Array.isArray(moore.columns)) continue;
    const m = hw.components.find((x) => x?.type === 'table_decoder' && x.params?.form === 'state-columns' && x.params.table === p.states);
    return { mooreId: p.states, nextId: p.table, moore, next, outputs: Array.isArray(m?.params?.outputs) ? m.params.outputs.map((o) => o.name) : [] };
  }
  return null;
}

const named = (c) => typeof c?.state === 'string' && c.state !== '';

/** The label of an arc: the classes a transition takes, or "other"; nothing for an unconditional one. */
function labelOf(on) {
  if (on === 'other') return 'other';
  if (Array.isArray(on)) return on.join(', ');
  return '';
}

/**
 * The next state by the rule of the next-state table: `cls` is a class name, or '' for an opcode of no class.
 * @returns {{to: string, row: number}} row: the index of the transition that takes it, -1 for the default
 */
export function nextState(next, from, cls) {
  const rows = next.transitions.map((r, k) => [r, k]).filter(([r]) => r?.from === from);
  const specific = rows.find(([r]) => r.on === null || (Array.isArray(r.on) && cls !== '' && r.on.includes(cls)));
  if (specific) return { to: specific[0].to, row: specific[1] };
  const other = rows.find(([r]) => r.on === 'other');
  if (other) return { to: other[0].to, row: other[1] };
  return { to: next.default, row: -1 };
}

/**
 * What the multicycle view draws of a design's controller, or null when it has none:
 *   states   [{id, code}] in the order of the Moore table (only columns that have a name);
 *   table    {signals, columns: [{state, values}]}, in the shape of the teaching model's `state_outputs`, for the Controller tab;
 *   arcs     [{from, to, label}] one per pair of states (the transitions' classes joined in the label); a transition to or from a state the
 *            table does not have is left out (the design check reports it);
 *   reset    the name of the state of code 0, or null.
 * The default state is not drawn as arcs: it takes the classes no row of a state takes, which `no-next-state` warns about.
 */
export function fsmSpec(design) {
  const f = fsmOf(design);
  if (!f) return null;
  const cols = f.moore.columns.filter(named);
  const ids = new Set(cols.map((c) => c.state));
  const pairs = new Map();
  for (const r of f.next.transitions) {
    if (!ids.has(r?.from) || !ids.has(r?.to)) continue;
    const key = `${r.from}\u0000${r.to}`;
    const labels = pairs.get(key)?.labels ?? [];
    const l = labelOf(r.on);
    if (l && !labels.includes(l)) labels.push(l);
    pairs.set(key, { from: r.from, to: r.to, labels });
  }
  const signals = f.outputs.length ? f.outputs : [...new Set(cols.flatMap((c) => Object.keys(c.values ?? {})))];
  return {
    states: cols.map((c) => ({ id: c.state, code: c.code })),
    table: { signals, columns: cols.map((c) => ({ state: c.state, values: isPlain(c.values) ? c.values : {} })) },
    arcs: [...pairs.values()].map((a) => ({ from: a.from, to: a.to, label: a.labels.join(', ') })),
    reset: cols.find((c) => c.code === 0)?.state ?? null,
  };
}

/** The problems of the controller (see the header); [] for a design without a state-columns and next-state pair. */
export function fsmProblems(design) {
  const f = fsmOf(design);
  if (!f) return [];
  const out = [];
  const cols = f.moore.columns;
  const where = (name) => { const k = cols.findIndex((c) => c?.state === name); return k < 0 ? {} : { table: f.mooreId, column: k, field: 'state' }; };
  for (const name of ['FETCH', 'DECODE']) {
    if (!cols.some((c) => c?.state === name)) out.push({ severity: 'error', code: 'fsm-no-state', table: f.mooreId, message: F.noState(name) });
  }
  const fetch = cols.findIndex((c) => c?.state === 'FETCH');
  if (fetch >= 0 && cols[fetch].code !== 0) out.push({ severity: 'error', code: 'fsm-fetch-code', table: f.mooreId, column: fetch, field: 'code', message: F.fetchCode(cols[fetch].code) });
  // reachability by (state, class): from the state of code 0, every class (and "no class") is possible; a class keeps to its instruction
  const reset = cols.find((c) => c?.code === 0 && named(c))?.state;
  if (!reset) return out;
  const classes = ['', ...f.next.classes.filter((c) => typeof c?.class === 'string').map((c) => c.class)];
  const seen = new Set();
  const queue = classes.map((c) => [reset, c]);
  const byState = new Map(); // state -> classes that reach it with no row of its own to take them
  while (queue.length) {
    const [s, c] = queue.pop();
    const key = `${s}\u0000${c}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const n = nextState(f.next, s, c);
    if (n.row < 0) byState.set(s, [...new Set([...(byState.get(s) ?? []), c])]);
    if (named(cols.find((x) => x?.state === n.to) ?? {})) queue.push([n.to, c]);
  }
  const reached = new Set([...seen].map((k) => k.split('\u0000')[0]));
  cols.forEach((c, k) => {
    if (named(c) && !reached.has(c.state)) out.push({ severity: 'warning', code: 'state-unreachable', table: f.mooreId, column: k, field: 'state', message: F.unreachable(c.state, reset) });
  });
  for (const [s, cs] of byState) {
    const k = f.next.transitions.findIndex((r) => r?.from === s);
    out.push({ severity: 'warning', code: 'no-next-state', ...(k >= 0 ? { table: f.nextId, row: k } : where(s)),
      message: F.noNext(s, cs.map((c) => c || F.noClass), f.next.default, k < 0) });
  }
  return out;
}
