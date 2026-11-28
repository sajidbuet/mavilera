// source-edit.js -- the edits that make a component source-authoritative and back (HDL Design Studio DS-5 step 3; draft WS-F-157),
// as pure operations a design kit's `edit` applies (one undoable step each in the design workspace):
//   {type: 'source-start', component}        the component's RTL starts as its generated module (emit-sv.js sourceTextFor)
//   {type: 'source-set', component, text}    the RTL of a source-authoritative component replaced (a compile commits it)
//   {type: 'source-stop', component}         back to the generated form: the text is discarded (the interface asks first)
// The memories (register file, instruction, data and unified memory) stay generated: the program is written into them by component
// id, and their RTL would hold a memory, which sources.js refuses. A refusal is an Error with a `code`; the design is never changed.
// No DOM, no Node-only API, no architecture imports.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { sourceTextFor } from './emit-sv.js';
import { MAX_SOURCE_CHARS } from './design.js';

/** Component types whose RTL cannot be edited: they hold a memory. */
export const GENERATED_ONLY = Object.freeze(['register_file', 'instruction_memory', 'data_memory', 'unified_memory']);

export const isSourceOp = (op) => typeof op?.type === 'string' && op.type.startsWith('source-');

const refuse = (code, message) => Object.assign(new Error(message), { code });

/** Whether a component may become source-authoritative: {ok} or {ok: false, code, message}. */
export function canStartSource(design, library, id) {
  const comp = design?.hardware?.components?.find((c) => c.id === id);
  if (!comp) return { ok: false, code: 'unknown-component', message: `The design has no component "${id}".` };
  if (GENERATED_ONLY.includes(comp.type)) return { ok: false, code: 'source-memory', message: `Component "${id}" holds a memory; memories stay generated.` };
  if (typeof library[comp.type]?.emit !== 'function') return { ok: false, code: 'no-emitter', message: `Component "${id}" has no SystemVerilog form.` };
  return { ok: true };
}

/** Datapath operations (graph-edit.js) that change a component's inside or name: refused for a source-authoritative component. */
const INSIDE_OPS = new Set(['set-param', 'add-control', 'remove-control', 'set-control-width', 'rename-component']);

/**
 * Throws (code `source-authoritative`) for a datapath operation on the inside of a source-authoritative component: its parameters and
 * control columns are its RTL's now (WS-F-157), and its name is its module's. Connecting its ports stays allowed.
 */
export function guardGraphOp(design, op) {
  if (INSIDE_OPS.has(op?.type) && Object.hasOwn(design?.hardware?.sources ?? {}, op.id)) {
    throw refuse('source-authoritative', `Component "${op.id}" runs its own RTL; change it in the RTL tab, or go back to its generated form first.`);
  }
}

/** The design without the RTL of components it no longer has (after a component is removed). Returns `design` when nothing is dropped. */
export function pruneSources(design) {
  const s = design?.hardware?.sources;
  if (!s) return design;
  const ids = new Set((design.hardware.components ?? []).map((c) => c.id));
  const gone = Object.keys(s).filter((id) => !ids.has(id));
  if (!gone.length) return design;
  for (const id of gone) delete s[id];
  if (!Object.keys(s).length) delete design.hardware.sources;
  return design;
}

/** The design with the source operation applied (a new object; `design` is not changed). */
export function applySourceEdit(design, op, library) {
  const id = op.component;
  const out = JSON.parse(JSON.stringify(design));
  const hw = out.hardware;
  const has = Object.hasOwn(hw.sources ?? {}, id);
  if (op.type === 'source-start') {
    if (has) throw refuse('source-exists', `Component "${id}" is already source-authoritative.`);
    const can = canStartSource(design, library, id);
    if (!can.ok) throw refuse(can.code, can.message);
    hw.sources = { ...(hw.sources ?? {}), [id]: { text: sourceTextFor(design, library, id) } };
    return out;
  }
  if (!has) throw refuse('no-source', `Component "${id}" is not source-authoritative.`);
  if (op.type === 'source-set') {
    if (typeof op.text !== 'string') throw refuse('bad-source', 'The RTL must be text.');
    if (op.text.length > MAX_SOURCE_CHARS) throw refuse('source-too-long', `The RTL is ${op.text.length} characters long; at most ${MAX_SOURCE_CHARS} are kept.`);
    hw.sources[id] = { text: op.text };
    return out;
  }
  if (op.type === 'source-stop') {
    delete hw.sources[id];
    if (!Object.keys(hw.sources).length) delete hw.sources;
    return out;
  }
  throw refuse('bad-op', `Unknown source operation "${op.type}".`);
}
