// compile.js -- compiles the RTL of a design's source-authoritative components with the Yosys pack (HDL Design Studio DS-5 step 3;
// decisions E1, E2): what a design kit's `sources` member (contract v16 draft) runs. One YosysPack per kit, made on first use (nothing is
// downloaded before the student compiles and agrees to the download: the interface asks, with the size from `probe`). Each component's
// text is compiled alone as `<id>_rtl.sv` with that module as the top; a netlist that compiles is kept (sources.js rememberCompiled), so
// that lowering the design takes its cells. Port conflicts with the component are not checked here but by sources.js sourceProblems,
// which the kit's `validate` reports.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { YosysPack, KEEP_PATH } from './yosys.js';
import { sourceModule, rememberCompiled, compiledFor, sourceIds } from '../sources.js';
import { BINDINGS_FORMAT, FORMATS, MAX_BOUND, modulesIn, isSourceFile, defaultBindings, checkBindings, hierarchyOf, netsOf, ImportedRun } from '../imported.js';

/**
 * @param {URL | string} base the folder of the pack's current.json (the application's `yosys-wasm/`)
 * @returns {{probe: () => Promise<object>, compile: Function, compileAll: Function, cancel: () => void, compiled: Function}}
 */
export function sourceCompiler(base) {
  let pack = null;
  const get = () => (pack ??= new YosysPack({ base }));
  const text = (design, id) => design?.hardware?.sources?.[id]?.text;
  return {
    /** The source-authoritative components of a design, sorted (the shell reads no design's form). */
    ids: (design) => sourceIds(design),
    /** A component's RTL text, or null. */
    text: (design, id) => text(design, id) ?? null,
    /** The pack's size and whether it is cached (loader.js probe). */
    probe: () => get().probe(),
    /** Whether the component's current text has a compiled netlist. */
    compiled: (design, id) => Boolean(compiledFor(sourceModule(id), text(design, id))),
    /**
     * Compiles one component's text: {ok, reason?, diagnostics, ms?}; `diagnostics` are Yosys's (warnings when it compiles).
     * @param {{onProgress?: Function, timeMs?: number}} [o]
     */
    async compile(design, id, o = {}) {
      const t = text(design, id);
      if (typeof t !== 'string') return { ok: false, reason: 'failed', diagnostics: [], detail: `Component "${id}" is not source-authoritative.` };
      const top = sourceModule(id);
      if (compiledFor(top, t)) return { ok: true, diagnostics: [], cached: true };
      const r = await get().elaborate({ [`${top}.sv`]: t }, top, o);
      if (r.ok) rememberCompiled(top, t, r.netlist);
      return r.ok ? { ok: true, diagnostics: r.warnings, ms: r.ms } : { ok: false, reason: r.reason, diagnostics: r.diagnostics ?? [], detail: r.detail };
    },
    /** Compiles every source-authoritative component whose text has no netlist yet (a design opened from a file or kept over a reload). */
    async compileAll(design, o = {}) {
      const out = {};
      for (const id of sourceIds(design)) out[id] = await this.compile(design, id, o);
      return out;
    },
    /** Stops a compile under way. */
    cancel: () => pack?.cancel(),
    /**
     * DS-5 step 4: imported RTL (src/hdl/imported.js), with the same pack. `compile(files, top, o)`: the .sv and .v files are read as
     * Verilog, the others (headers, memory files) are beside them; `run(netlist, bindings)` an ImportedRun. The rest are imported.js's.
     * DS-7 (decision F4): imported RTL is elaborated with Yosys's `opt`. By default every public name is kept (a student binds
     * signals after compiling, so none may go); `o.keep`, a list of flattened net paths, keeps those only (a module's own signal
     * map, for speed). A component's own RTL (`compile` above) is elaborated without `opt`.
     */
    importer: () => ({
      BINDINGS_FORMAT, FORMATS, MAX_BOUND, modulesIn, isSourceFile, defaultBindings, checkBindings, hierarchyOf, netsOf,
      compile(files, top, o = {}) {
        const sources = {}; const data = {};
        for (const [name, t] of Object.entries(files)) (isSourceFile(name) ? sources : data)[name] = t;
        // in a list, a path keep cannot name (an escaped identifier) is left out: if opt removes its net, checkBindings reports it as stale
        const keep = Array.isArray(o.keep) ? o.keep.filter((k) => typeof k === 'string' && KEEP_PATH.test(k)) : 'public';
        return get().elaborate(sources, top, { ...o, data, opt: true, keep });
      },
      run: (netlist, bindings) => new ImportedRun(netlist, bindings),
    }),
  };
}
