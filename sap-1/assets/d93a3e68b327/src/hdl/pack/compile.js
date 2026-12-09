// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { YosysPack, KEEP_PATH } from './yosys.js';
import { sourceModule, rememberCompiled, compiledFor, sourceIds } from '../sources.js';
import { BINDINGS_FORMAT, FORMATS, MAX_BOUND, modulesIn, isSourceFile, defaultBindings, checkBindings, hierarchyOf, netsOf, ImportedRun } from '../imported.js';
export function sourceCompiler(base) {
 let pack = null;
 const get = () => (pack ??= new YosysPack({ base }));
 const text = (design, id) => design?.hardware?.sources?.[id]?.text;
 return {
 ids: (design) => sourceIds(design),
 text: (design, id) => text(design, id) ?? null,
 probe: () => get().probe(),
 compiled: (design, id) => Boolean(compiledFor(sourceModule(id), text(design, id))),
 async compile(design, id, o = {}) {
 const t = text(design, id);
 if (typeof t !== 'string') return { ok: false, reason: 'failed', diagnostics: [], detail: `Component "${id}" is not source-authoritative.` };
 const top = sourceModule(id);
 if (compiledFor(top, t)) return { ok: true, diagnostics: [], cached: true };
 const r = await get().elaborate({ [`${top}.sv`]: t }, top, o);
 if (r.ok) rememberCompiled(top, t, r.netlist);
 return r.ok ? { ok: true, diagnostics: r.warnings, ms: r.ms } : { ok: false, reason: r.reason, diagnostics: r.diagnostics ?? [], detail: r.detail };
 },
 async compileAll(design, o = {}) {
 const out = {};
 for (const id of sourceIds(design)) out[id] = await this.compile(design, id, o);
 return out;
 },
 cancel: () => pack?.cancel(),
 importer: () => ({
 BINDINGS_FORMAT, FORMATS, MAX_BOUND, modulesIn, isSourceFile, defaultBindings, checkBindings, hierarchyOf, netsOf,
 compile(files, top, o = {}) {
 const sources = {}; const data = {};
 for (const [name, t] of Object.entries(files)) (isSourceFile(name) ? sources : data)[name] = t;
 const keep = Array.isArray(o.keep) ? o.keep.filter((k) => typeof k === 'string' && KEEP_PATH.test(k)) : 'public';
 return get().elaborate(sources, top, { ...o, data, opt: true, keep });
 },
 run: (netlist, bindings) => new ImportedRun(netlist, bindings),
 }),
 };
}
