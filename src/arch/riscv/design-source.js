// design-source.js -- when a datapath view's second run source, the generated design (design-single.js, design-multi.js,
// design-pipe.js), cannot run. Kept apart from the adapters so that the views can ask without loading src/hdl/ (HDL Design Studio
// DS-1, WS-N-011), and so that Node.js tests can read the rule. Every design has the book's ideal memory of 256 words; the
// single-cycle design has no `xori`/`lbu`; the pipelined design has the complete hazard unit, resolves branches in EX and has no
// branch predictor. A setting that needs what a design lacks leaves the option visible and disabled, with the reason (W-D29).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

/**
 * The reason key the generated design cannot run now, or null.
 * @param {{view?: 'single' | 'multi' | 'pipe', ext?: boolean, memsys?: object | null, predictor?: boolean, early?: boolean, hazard?: boolean}} [settings]
 *   view: the view asking (default 'single'); ext: the extension subset (single-cycle); memsys: a memory system (timing, caches,
 *   devices, another size); predictor: a branch predictor is chosen; early: branches are resolved in ID; hazard: a hazard mode other than
 *   the complete one (the last three: the pipelined view)
 * @returns {null | 'ext' | 'memsys' | 'early' | 'hazard' | 'predictor'}
 */
export function designUnavailable({ view = 'single', ext = false, memsys = null, predictor = false, early = false, hazard = false } = {}) {
  if (view === 'pipe') {
    if (memsys) return 'memsys';
    if (early) return 'early';
    if (hazard) return 'hazard';
    if (predictor) return 'predictor';
    return null;
  }
  if (view === 'multi') return memsys ? 'memsys' : null;
  if (ext) return 'ext';
  if (memsys) return 'memsys';
  return null;
}
