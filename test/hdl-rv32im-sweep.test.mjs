// hdl-rv32im-sweep.test.mjs -- optional, DS-3b step 2 (HDL Design Studio roadmap §9.5): a large sweep of seeded random RV32IM programs (the generator of
// test/hdl-rv32im-programs.mjs) against the instruction-level simulator, as hdl-rv32im.test.mjs does for a few hundred. Skipped unless the environment
// variable RV32IM_SWEEP is set to the number of programs (for instance 3000); RV32IM_SWEEP_FROM is the first seed (default 1000, apart from the seeds
// the default suite uses). Every fifth program has deliberately misaligned loads and stores, program lengths run from 20 to 90 units, and each program
// runs with both ready inputs at 1 and under two random ready schedules (the retirements must be those of the simulator and the same in all three). It
// prints one summary line.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { newProcessor, compare, randomReady } from './hdl-rv32im-helpers.mjs';
import { randomProgram } from './hdl-rv32im-programs.mjs';

const N = Number(process.env.RV32IM_SWEEP ?? 0);
const FROM = Number(process.env.RV32IM_SWEEP_FROM ?? 1000);

test(`random sweep: ${N} programs against the simulator, ready 1 and two random schedules each`, { skip: N > 0 ? false : 'set RV32IM_SWEEP=<programs> to run the sweep' }, (t) => {
  const proc = newProcessor();
  const t0 = performance.now();
  let retired = 0; let cycles = 0; let errors = 0; let programs = 0;
  const stops = {};
  for (let k = 0; k < N; k++) {
    const seed = FROM + k;
    const prog = randomProgram(seed, { units: 20 + (seed % 71), misaligned: k % 5 === 4 });
    const base = compare(proc, prog, { limit: 200_000 });
    assert.ok(base.ok, `seed ${seed}: ${base.what}`);
    retired += base.retired; cycles += base.cycles; programs++;
    if (base.kind === 'error') errors++;
    stops[base.kind === 'error' ? base.error.replace(/0x[0-9a-f]+/g, '#').replace(/\d+/g, 'n') : base.kind] = (stops[base.kind === 'error' ? base.error.replace(/0x[0-9a-f]+/g, '#').replace(/\d+/g, 'n') : base.kind] ?? 0) + 1;
    for (const [j, mix] of [[0, { imem: 30, dmem: 30 }], [1, { imem: 60, dmem: 60 }]]) {
      const r = compare(proc, prog, { ready: randomReady(seed * 31 + j, mix), limit: 4_000_000 });
      assert.ok(r.ok, `seed ${seed}, schedule ${j}: ${r.what}`);
      assert.equal(r.retired, base.retired, `seed ${seed}, schedule ${j}: the same instructions retire`);
      assert.equal(r.kind, base.kind);
      assert.ok(r.cycles >= base.cycles);
      cycles += r.cycles;
    }
  }
  t.diagnostic(`${programs} programs (seeds ${FROM}..${FROM + N - 1}), each three times: ${retired} instructions retired with ready 1, ${cycles} cycles in all, ${errors} ended in an error; ends: ${JSON.stringify(stops)}; ${((performance.now() - t0) / 1000).toFixed(1)} s`);
});
