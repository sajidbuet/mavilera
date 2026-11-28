// pico2-mpy-repl.test.mjs -- the MicroPython REPL client (src/arch/pico2/hw/mpy-repl.js, P1-P1a) against a SCRIPTED board that
// follows MicroPython's documented raw-REPL exchange. This shows the client's logic only; it says nothing about a real Pico 2.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import test from 'node:test';
import assert from 'node:assert/strict';
import { MpyRepl, RAW_BANNER, CHUNK_BYTES } from '../src/arch/pico2/hw/mpy-repl.js';

const enc = (s) => new TextEncoder().encode(s);

/** A scripted board: answers Ctrl-A with the banner, and Ctrl-D with OK, `reply` stdout, 0x04, `err`, 0x04, ">". */
function board({ reply = '', err = '', silent = false } = {}) {
  const seen = [];
  let code = [];
  let repl;
  const b = {
    seen,
    attach(r) { repl = r; },
    write(bytes) {
      seen.push(Array.from(bytes));
      for (const x of bytes) {
        if (x === 0x01) { code = []; queueMicrotask(() => repl.feed(RAW_BANNER + '>')); }
        else if (x === 0x04) {
          const sent = new TextDecoder().decode(Uint8Array.from(code)); code = [];
          b.lastCode = sent;
          if (!silent) queueMicrotask(() => repl.feed('OK' + reply + '\x04' + err + '\x04>'));
        } else if (x > 0x04) code.push(x);
      }
    },
  };
  return b;
}
const make = (b, extra = {}) => { const r = new MpyRepl({ write: (x) => b.write(x), sleep: async () => {}, ...extra }); b.attach(r); return r; };

test('enterRaw sends the interrupt and Ctrl-A, and waits for the documented banner', async () => {
  const b = board(); const r = make(b);
  await r.enterRaw();
  assert.equal(r.state, 'raw');
  const flat = b.seen.flat();
  assert.deepEqual(flat.filter((x) => x === 0x03), [0x03, 0x03]);
  assert.ok(flat.includes(0x01));
});

test('run returns stdout and no error for a good program', async () => {
  const b = board({ reply: 'hello\r\n' }); const r = make(b);
  await r.enterRaw();
  const out = await r.run('print("hello")');
  assert.deepEqual(out, { stdout: 'hello\r\n', stderr: '', ok: true });
  assert.equal(b.lastCode, 'print("hello")');
});

test('run reports the board\'s error text and ok:false', async () => {
  const err = 'Traceback (most recent call last):\r\n  File "<stdin>", line 1\r\nNameError: name \'x\' isn\'t defined\r\n';
  const b = board({ err }); const r = make(b);
  await r.enterRaw();
  const out = await r.run('x');
  assert.equal(out.ok, false);
  assert.equal(out.stderr, err);
});

test('UTF-8 in both directions, and long code goes in pieces of at most CHUNK_BYTES', async () => {
  const b = board({ reply: String.fromCharCode(...enc('Ω ok')) }); const r = make(b);
  await r.enterRaw();
  const code = '# ' + 'é'.repeat(400) + '\nprint("Ω ok")';
  const out = await r.run(code);
  assert.equal(out.stdout, 'Ω ok');
  assert.equal(b.lastCode, code);
  const pieces = b.seen.filter((p) => p.length > 1 && !p.includes(0x01) && !p.includes(0x03));
  assert.ok(pieces.length >= 2 && pieces.every((p) => p.length <= CHUNK_BYTES));
});

test('a program that never ends times out with a timeout error, and interrupt sends two Ctrl-C', async () => {
  const b = board({ silent: true }); let fire;
  const r = make(b, { setTimer: (fn) => { fire = fn; return 1; }, clearTimer: () => {} });
  await r.enterRaw();
  const p = r.run('while True: pass');
  await new Promise((s) => setTimeout(s, 5));
  fire();
  await assert.rejects(p, (e) => e.code === 'timeout');
  b.seen.length = 0;
  await r.interrupt();
  assert.deepEqual(b.seen.flat(), [0x03, 0x03]);
});

test('run before enterRaw, and two commands at once, are refused', async () => {
  const b = board(); const r = make(b);
  await assert.rejects(r.run('1'), (e) => e.code === 'failed');
  await r.enterRaw();
  const first = r.run('1');
  await assert.rejects(r.run('2'), (e) => e.code === 'busy');
  await first;
});

test('abort fails a pending wait with "disconnected" and returns to the friendly REPL', async () => {
  const b = board({ silent: true }); const r = make(b);
  await r.enterRaw();
  const p = r.run('1');
  await new Promise((s) => setTimeout(s, 5));
  r.abort();
  await assert.rejects(p, (e) => e.code === 'disconnected');
  assert.equal(r.state, 'friendly');
});

test('exitRaw sends Ctrl-B', async () => {
  const b = board(); const r = make(b);
  await r.enterRaw(); b.seen.length = 0;
  await r.exitRaw();
  assert.ok(b.seen.flat().includes(0x02));
  assert.equal(r.state, 'friendly');
});

test('onOutput: the program\'s output comes in pieces while it runs, up to the 0x04 that ends it; stdout is still whole', async () => {
  const b = board({ silent: true }); const r = make(b);
  await r.enterRaw();
  const pieces = [];
  const tick = () => new Promise((ok) => setTimeout(ok, 0));
  const p = r.run('loop', { timeout: 0, onOutput: (s) => pieces.push(s) });
  p.catch(() => {});
  try {
    await tick();
    r.feed('OKloop 0\r\n');
    await tick();
    assert.deepEqual(pieces, ['loop 0\r\n'], 'the first line arrives before the program ends');
  } catch (e) { r.abort(); throw e; } // no endless wait left behind
  r.feed('loop 1\r');
  r.feed('\nend\x04Traceback\x04>');
  const out = await p;
  assert.equal(pieces.join(''), 'loop 0\r\nloop 1\r\nend');
  assert.deepEqual(out, { stdout: 'loop 0\r\nloop 1\r\nend', stderr: 'Traceback', ok: false });
  assert.equal(r.stream, null, 'nothing is streamed after the run');
});
