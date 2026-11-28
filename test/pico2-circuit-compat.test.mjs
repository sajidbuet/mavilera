// P1-B2 compatibility gate (design docs/architecture/pico2-p1b2-user-circuits.md §5.1): with no user parts, every pico2 template and
// the input scenarios of tools/pico2/record-circuit-compat.mjs behave as on the code before P1-B2 (main bc2e446; fixtures in
// test/fixtures/pico2-circuit-compat.json): the same UART text, pin log, steps, levels, input mask and ADC volts (to 10 µV). The
// expected differences are listed with their reasons and checked to be exactly those (D51 Q7 A; P1-H3 step 4's hardened start-ups).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SCENARIOS, runScenario, FIXTURE } from '../tools/pico2/record-circuit-compat.mjs';

const want = new Map(JSON.parse(readFileSync(FIXTURE, 'utf8')).scenarios.map((s) => [s.name, s]));

/**
 * Expected differences, per scenario: the fields that may differ and why.
 * - adc_read clears GP26's pulls (research D51 Q7 A, as the SDK's adc_gpio_init): one more pin-log entry (pd -> in).
 * - the knob is a potentiometer on GP26 (the fixed circuit in the netlist): at 2.2 V GP26's input reads 1 (above 1.75 V).
 */
const EXPECTED = {
  'run:adc-knob': { pins: 'D51 Q7 A', pinEvents: 'D51 Q7 A' },
  knob: { pins: 'D51 Q7 A', pinEvents: 'D51 Q7 A' },
  'knob-12': { pins: 'D51 Q7 A', pinEvents: 'D51 Q7 A', levels: 'the knob at 2.2 V on GP26' },
};

/**
 * P1-H3 step 4 (ADR-0013 decision 3, 2026-11-25): the hardened start-ups (the seven assembly templates and MAVILERA C's `_start` write
 * CLK_REF_DIV = 1 and put each block into reset before releasing it) run a few more instructions, so a run takes that many more steps
 * and its pin changes come later by them (the pin log's hash differs; its entries, the UART text, the levels, the input mask and the
 * ADC volts do not). The step differences are exact: 6 for every program with a start-up, C or assembly (two for CLK_REF_DIV, four
 * for the set alias before the release); the runs that poll an input or a FIFO differ by other small amounts, as their loops line up
 * differently with it. Programs without a start-up are unchanged.
 */
const H3_STEPS = {
  'run:hello-c': 6, 'run:blink-c': 6, 'run:blink-asm': 6, 'run:gpio-button': 1, 'run:time-us': 6, 'run:timer-irq': 6, 'run:hello-uart': 6,
  'run:uart-echo': 1, 'run:adc-knob': 6, 'run:temperature': 6, 'run:pwm-fade': 6, 'run:pwm-tone': 6, 'run:twinkle': 6, 'run:i2c-mcp9808': 6,
  'run:i2c-lcd': 6, 'run:dma-sine': 6, 'run:pio-blink': 6, 'run:pio-square': 6, 'run:pio-popcount': 6, 'run:two-cores': 6, 'run:sum-array': 6,
  'button-5': 11, 'button-high-low': -1, knob: 6, 'knob-12': 6, temperature: 6, drives: 2,
};
const H3_PINS = new Set(Object.keys(H3_STEPS));

for (const sc of SCENARIOS) {
  test(`P1-B2 compatibility: ${sc[0]}`, () => {
    const got = runScenario(sc), w = want.get(sc[0]);
    assert.ok(w, `no fixture for ${sc[0]}`);
    const allowed = { ...(EXPECTED[sc[0]] ?? {}) };
    if (H3_PINS.has(sc[0])) allowed.pins = allowed.pins ? `${allowed.pins}; P1-H3 step 4` : 'P1-H3 step 4';
    if (Object.hasOwn(H3_STEPS, sc[0])) {
      allowed.steps = 'P1-H3 step 4';
      assert.equal(got.steps - w.steps, H3_STEPS[sc[0]], `${sc[0]}: the hardened start-up's extra steps`);
    }
    for (const k of Object.keys(w)) {
      if (k === 'volts') { w.volts.forEach((v, i) => assert.ok(Math.abs(got.volts[i] - v) <= 1e-5, `${sc[0]} volts[${i}] ${got.volts[i]} vs ${v}`)); continue; }
      if (allowed[k]) { assert.notDeepEqual(got[k], w[k], `${sc[0]}: ${k} was expected to differ (${allowed[k]}); update EXPECTED`); continue; }
      assert.deepEqual(got[k], w[k], `${sc[0]}: ${k}`);
    }
    if (sc[0] === 'run:adc-knob' || sc[0] === 'knob' || sc[0] === 'knob-12') assert.equal(got.pinEvents, w.pinEvents + 1, 'exactly one more pin event: GP26 pd -> in');
  });
}
