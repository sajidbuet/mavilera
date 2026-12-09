// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { sourceTextFor } from './emit-sv.js';
import { MAX_SOURCE_CHARS } from './design.js';
export const GENERATED_ONLY = Object.freeze(['register_file', 'instruction_memory', 'data_memory', 'unified_memory']);
export const isSourceOp = (op) => typeof op?.type === 'string' && op.type.startsWith('source-');
const refuse = (code, message) => Object.assign(new Error(message), { code });
export function canStartSource(design, library, id) {
 const comp = design?.hardware?.components?.find((c) => c.id === id);
 if (!comp) return { ok: false, code: 'unknown-component', message: `The design has no component "${id}".` };
 if (GENERATED_ONLY.includes(comp.type)) return { ok: false, code: 'source-memory', message: `Component "${id}" holds a memory; memories stay generated.` };
 if (typeof library[comp.type]?.emit !== 'function') return { ok: false, code: 'no-emitter', message: `Component "${id}" has no SystemVerilog form.` };
 return { ok: true };
}
const INSIDE_OPS = new Set(['set-param', 'add-control', 'remove-control', 'set-control-width', 'rename-component']);
export function guardGraphOp(design, op) {
 if (INSIDE_OPS.has(op?.type) && Object.hasOwn(design?.hardware?.sources ?? {}, op.id)) {
 throw refuse('source-authoritative', `Component "${op.id}" runs its own RTL; change it in the RTL tab, or go back to its generated form first.`);
 }
}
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
