// pico2-mpy-samples.test.mjs -- the original MicroPython samples of Pico Full (content/pico2/templates/*.py, listed as templates of
// language micropython, P1-P1a): every file is listed, carries the copyright line and licence class, parses as Python 3 (CPython's
// ast, when Python is installed), imports only modules MicroPython's rp2 port documents for these uses, and the samples that need no
// hardware run on CPython behind a small shim for MicroPython's time functions and print what is expected. None of this runs
// MicroPython or a Pico 2: MicroPython-specific behaviour (machine.Pin, PWM, ticks_us) is NOT checked here and awaits a board.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { PICO2_STRINGS } from '../src/arch/pico2/strings.js';
import { MAX_PROGRAM_BYTES } from '../src/arch/pico2/hw/mpy-session.js';

const DIR = join(fileURLToPath(new URL('..', import.meta.url)), 'content/pico2/templates');
const index = JSON.parse(readFileSync(join(DIR, 'index.json'), 'utf8'));
const samples = index.templates.filter((t) => t.lang === 'micropython');
const COPYRIGHT = 'Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.';
// what each sample needs connected (the pins it uses), and what a run on CPython with the shim must print (none: needs hardware)
const NEEDS = { hello: [], blink: [25], button: [14], fade: [15, 25], timing: [], heartbeat: [] }; // fade: GP15 on a Pico 2 W (2026-11-23)
const EXPECT = { hello: ['Hello from MicroPython', 'counting down 3', 'counting down 1', 'Done'], timing: ['sum of squares 1..1000 = 333833500'] };
const py = spawnSync('python', ['-I', '-c', 'import sys; print(sys.version_info[0])'], { encoding: 'utf8' });
const HAVE_PYTHON = py.status === 0 && py.stdout.trim() === '3';
const text = (t) => readFileSync(join(DIR, t.file), 'utf8');

test('the six samples are templates of language micropython, one for each .py file, in groups that exist, opened on the instruction view', () => {
  assert.deepEqual(samples.map((t) => t.id).sort(), Object.keys(NEEDS).map((k) => `mpy-${k}`).sort());
  assert.deepEqual(samples.map((t) => t.file).sort(), readdirSync(DIR).filter((f) => f.endsWith('.py')).sort());
  for (const t of samples) {
    assert.equal(t.id, `mpy-${t.file.replace(/\.py$/, '')}`);
    assert.ok(Object.hasOwn(index.groups, t.group), `${t.id}: group ${t.group}`);
    assert.equal(t.view, 'isa');
    assert.ok(t.title && !/^\s/.test(t.title), t.id);
  }
  assert.deepEqual(samples.filter((t) => t.endless).map((t) => t.id), ['mpy-heartbeat'], 'exactly one sample never ends, and says so in its title');
  assert.match(samples.find((t) => t.endless).title, /Interrupt/);
  assert.match(index._copyright, /MicroPython \(P1-P1a\)/);
});

test('every sample starts with its name, the copyright line and its licence class; it is small and has no tab or carriage return', () => {
  for (const t of samples) {
    const s = text(t);
    const head = s.split('\n').slice(0, 3);
    assert.match(head[0], new RegExp(`^# ${t.file.replace('.', '\\.')} -- `), t.file);
    assert.equal(head[1], `# ${COPYRIGHT}`, t.file);
    assert.match(head[2], /^# Rights class: content \(a MAVILERA sample, written for the application\)\.$/, t.file);
    assert.ok(s.length < 1200 && Buffer.byteLength(s) < MAX_PROGRAM_BYTES, t.file);
    assert.ok(!s.includes('\t') && !s.includes('\r') && s.endsWith('\n'), t.file);
    assert.doesNotMatch(s, /micropython\.org|Raspberry Pi Ltd|Damien|adafruit|pimoroni/i, t.file); // original work
  }
});

test('the samples import only machine, time and sys; those that use machine name the pins they use, and the others use none', () => {
  for (const t of samples) {
    const s = text(t), key = t.id.replace(/^mpy-/, '');
    for (const m of s.matchAll(/^(?:from|import)\s+(\w+)/gm)) assert.ok(['machine', 'time', 'sys'].includes(m[1]), `${t.file}: ${m[1]}`);
    assert.equal(/^from machine import/m.test(s), NEEDS[key].length > 0, t.file);
    assert.deepEqual([...s.matchAll(/Pin\((\d+)/g)].map((m) => Number(m[1])).filter((v, i, a) => a.indexOf(v) === i), NEEDS[key], `${t.file}: pins`);
    assert.match(s.split('\n').slice(3, 6).join('\n'), NEEDS[key].length ? new RegExp(`GP${NEEDS[key][0]}\\b`) : /./, `${t.file}: the header comment names its pin`);
  }
});

test('every sample is valid Python 3 syntax (CPython ast; skipped when Python is not installed)', { skip: !HAVE_PYTHON && 'Python 3 not installed' }, () => {
  for (const t of samples) {
    const r = spawnSync('python', ['-I', '-c', 'import ast, sys; ast.parse(open(sys.argv[1], encoding="utf-8").read())', join(DIR, t.file)], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${t.file}: ${r.stderr}`);
  }
});

test('the samples that need no hardware run on CPython behind a shim and print what is expected (skipped without Python)', { skip: !HAVE_PYTHON && 'Python 3 not installed' }, () => {
  const shim = 'import time, sys\ntime.sleep_ms = lambda ms: None\n_t = [0]\ndef _us():\n    _t[0] += 7\n    return _t[0]\ntime.ticks_us = _us\ntime.ticks_diff = lambda a, b: a - b\n';
  const ran = [];
  for (const t of samples.filter((x) => !NEEDS[x.id.replace(/^mpy-/, '')].length && !x.endless)) {
    const r = spawnSync('python', ['-I', '-c', shim + text(t)], { encoding: 'utf8', timeout: 20000 });
    assert.equal(r.status, 0, `${t.file}: ${r.stderr}`);
    assert.equal(r.stderr, '', t.file);
    for (const line of EXPECT[t.id.replace(/^mpy-/, '')]) assert.ok(r.stdout.split(/\r?\n/).includes(line), `${t.file}: "${line}" in ${JSON.stringify(r.stdout)}`);
    ran.push(t.id);
  }
  assert.deepEqual(ran.sort(), ['mpy-hello', 'mpy-timing']);
});

test('the endless sample really never ends on its own: an unbounded loop that prints; the others have no unbounded loop', () => {
  for (const t of samples) {
    const s = text(t);
    assert.equal(/^\s*while True:/m.test(s), Boolean(t.endless), t.file);
    assert.ok(/print\(/.test(s), `${t.file} prints, so that Run shows something`);
  }
});

test('the tool\'s texts: the board it was tried on and that others were not (no wider claim), the firmware is not hosted, the file it writes is the fixed one', () => {
  const M = PICO2_STRINGS.mpy;
  assert.match(M.triedOn, /^Tried on a Pico 2 W running MicroPython 1\.29\b/);
  assert.match(M.triedOn, /Other boards, MicroPython versions and browsers have not been tried\./);
  assert.match(M.needFirmware, /no firmware is hosted/);
  assert.equal(M.fileName, 'mavilera-program.py');
  const all = JSON.stringify(M);
  assert.doesNotMatch(all, /\b(verified|tested on a board|works on)\b/i);
  assert.doesNotMatch(all, /boot\.py or main\.py[^.]*overwrit/i);
});
