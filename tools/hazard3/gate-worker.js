// gate-worker.js -- module Worker of the DS-7 speed gate (tools/hazard3/speed-gate.mjs): receives {netlist, words, cycles}, answers with
// runGate's result or {error}. Development only (roadmap §9.9, step 0).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { runGate } from './gate-run.js';

self.onmessage = ({ data }) => {
  try { self.postMessage(runGate(data.netlist, data.words, data.cycles)); } catch (e) { self.postMessage({ error: String(e?.stack ?? e) }); }
};
