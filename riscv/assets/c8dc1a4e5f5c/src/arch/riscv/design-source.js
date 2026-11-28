// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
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
