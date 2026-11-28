// gate-run.js -- runs the speed gate's system (gate_soc.v) on the Design Studio's evaluator: the program written into the SRAM, reset for
// two cycles, then `cycles` rising edges; the words stored to the output address are collected. The same function runs under Node
// (tools/hazard3/speed-gate.mjs) and in a module Worker in the browser (gate-worker.js). Development only (DS-7 step 0, roadmap §9.9).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { Evaluator } from '../../src/hdl/evaluator.js';

/**
 * @param {object} netlist Yosys write_json of gate_soc
 * @param {number[]} words the program, word 0 at address 0
 * @param {number} cycles
 * @returns {{cycles: number, ms: number, perSecond: number, outputs: number[], cells: number, buildMs: number}}
 */
export function runGate(netlist, words, cycles) {
  const t0 = performance.now();
  const ev = new Evaluator(netlist, 'gate_soc');
  const buildMs = performance.now() - t0;
  const mem = [...ev.memories.values()].find((m) => m.size === 1024 && m.width === 32);
  if (!mem) throw new Error(`no 1024-word memory among ${[...ev.memories.keys()].join(', ')}`);
  mem.fill(0);
  words.forEach((w, i) => mem.set(i, w >>> 0));
  ev.poke('rst_n', 0); ev.settle(); ev.clock(); ev.clock();
  ev.poke('rst_n', 1); ev.settle();
  const outputs = [];
  const t1 = performance.now();
  for (let c = 0; c < cycles; c++) {
    ev.clock();
    if (ev.read('out_valid')) outputs.push(ev.read('out_data'));
  }
  const ms = performance.now() - t1;
  return { cycles, ms, perSecond: Math.round((cycles / ms) * 1000), outputs, cells: ev.info.combinationalCells, buildMs };
}
