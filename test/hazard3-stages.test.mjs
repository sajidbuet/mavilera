// hazard3-stages.test.mjs -- the three-stage view's model (HDL Design Studio DS-7 step 3; src/arch/hazard3/model.js, signals.js): with
// HAZARD3_SITE (a pack of tools/hazard3/stage.mjs), on the module's templates and the RISC-V module's assembly examples, every cycle:
//   - the instruction X holds (fd_cir) is the word in the SRAM at its PC (d_pc), with bits 1:0 forced to 1 as Hazard3 does without C;
//   - every register write (regs.wen) is made while the view's M holds an instruction that writes that register (its rd field);
//   - the instructions the view's M receives (view.m_valid, a new one each time M moves on) are, in order, the instructions the module's
//     instruction-level engine executes (traps included: the instruction that raises one reaches M);
//   - step back (checkpoints and replay) gives every earlier cycle's signals again.
// Always: the signal map's names are unique and the keep list holds every net of it. Skipped without HAZARD3_SITE. It checks the
// view's reading of Hazard3's nets against Hazard3 itself and the simulator; it is not the verification record of spec §15.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { descriptor as H3 } from '../src/arch/hazard3/index.js';
import { H3Model } from '../src/arch/hazard3/model.js';
import { ALL_SIGNALS, H3_SIGNALS, H3_MODULE_KEEP, WAVE_DEFAULTS } from '../src/arch/hazard3/signals.js';
import { H3_KEEP } from '../src/arch/hazard3/soc.js';

const ROOT = new URL('..', import.meta.url);
const read = (p) => readFileSync(new URL(p, ROOT), 'utf8');

test('the signal map: unique names, every net kept, the waveform\'s defaults among them', () => {
  const names = ALL_SIGNALS.map((s) => s.name);
  assert.equal(new Set(names).size, names.length);
  for (const s of H3_SIGNALS) assert.ok(H3_MODULE_KEEP.includes(s.rtl), s.rtl);
  for (const n of H3_KEEP) assert.ok(H3_MODULE_KEEP.includes(n), n);
  for (const n of WAVE_DEFAULTS) assert.ok(names.includes(n), n);
});

const SITE = process.env.HAZARD3_SITE;
const skip = SITE && existsSync(join(SITE, 'current.json')) ? false : 'HAZARD3_SITE (tools/hazard3/stage.mjs) does not name a staged pack';

test('every cycle: X\'s word is the memory\'s, register writes come from M\'s instruction, M receives the engine\'s instructions in order, step back repeats each cycle', { skip, timeout: 1800000 }, (t) => {
  const ver = JSON.parse(readFileSync(join(SITE, 'current.json'), 'utf8')).manifest.split('/')[0];
  const file = readdirSync(join(SITE, ver)).find((n) => n.startsWith('h3_soc-'));
  const m = new H3Model(JSON.parse(gunzipSync(readFileSync(join(SITE, ver, file)))));
  const programs = [
    ...JSON.parse(read('content/hazard3/templates/index.json')).templates.map((x) => [x.id, read(`content/hazard3/templates/${x.file}`)]),
    ...JSON.parse(read('content/examples/index.json')).examples.filter((x) => x.lang === 'asm').map((x) => [x.id, read(`content/examples/${x.file}`)]),
  ];
  let cycles = 0; let moved = 0; let writes = 0; let backChecked = 0;
  for (const [id, text] of programs) {
    const prog = H3.language.assemble([{ name: `${id}.s`, text }]);
    const e = H3.engine.create(prog);
    const pcs = []; let rec;
    while ((rec = e.step())) { if (rec.halt) break; pcs.push(rec.pc); }
    m.load(prog);
    const sram = m.run.sram;
    const frames = []; const mSeq = [];
    let prevMoved = true; // M took X's instruction at the edge into this cycle
    for (;;) {
      const c = m.evaluate().signals;
      frames.push(JSON.stringify(c));
      // fd_cir is the fetched word with bits 1:0 forced to 1 (hazard3_frontend.v, RV32 without C)
      if (!c.d_starved) assert.equal(c.fd_cir >>> 0, (sram.get(c.d_pc >>> 2) | 3) >>> 0, `${id} cycle ${m.cycle}: fd_cir is the word at d_pc`);
      if (c['regs.wen'] && c['regs.waddr']) {
        assert.ok(c['view.m_valid'], `${id} cycle ${m.cycle}: a register write while M is empty`);
        assert.equal((c['view.m_instr'] >>> 7) & 31, c['regs.waddr'], `${id} cycle ${m.cycle}: the write's register is M's rd`);
        writes += 1;
      }
      if (c['view.m_valid'] && prevMoved) mSeq.push(c['view.m_pc'] >>> 0);
      prevMoved = !c.m_stall; // M moves on at this edge unless it is stalled
      if (m.step() !== 'step' || m.cycle > 60000) break;
    }
    cycles += m.cycle;
    const n = Math.min(mSeq.length, pcs.length);
    assert.ok(n > 0, id);
    assert.deepEqual(mSeq.slice(0, n), pcs.slice(0, n), `${id}: the instructions M receives`);
    moved += n;
    // step back over every cycle of the shorter programs, and over a sample of the longer ones
    const ks = frames.length <= 400 ? frames.map((_, k) => k).reverse() : [frames.length - 1, 1000, 257, 256, 255, 129, 128, 127, 1, 0].filter((k) => k < frames.length);
    for (const k of ks) {
      assert.ok(m.goTo(k), `${id}: back to ${k}`);
      assert.equal(JSON.stringify(m.evaluate().signals), frames[k], `${id}: cycle ${k} again`);
      backChecked += 1;
    }
  }
  t.diagnostic(`${programs.length} programs, ${cycles} cycles, ${moved} instructions through M in the engine's order, ${writes} register writes from M, ${backChecked} cycles stepped back to`);
});
