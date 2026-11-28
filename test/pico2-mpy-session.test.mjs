// pico2-mpy-session.test.mjs -- the MicroPython tool's logic (hw/mpy-session.js, hw/mpy-repl.js bindRepl and writeFile, the raw
// send and byte tap of hw/serial.js) over the mock Web Serial of test/fixtures/mock-serial.mjs, with a SCRIPTED board that answers
// as MicroPython's documented raw REPL does (Ctrl-A: banner; Ctrl-D: OK, output, 0x04, error text, 0x04, ">"). This shows
// sequencing and error handling only; it says nothing about a real Pico 2 running MicroPython (no board yet; R-MPY-01 step 5).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MockSerial, MockSerialPort } from './fixtures/mock-serial.mjs';
import { SerialMonitor, DEFAULT_BAUD } from '../src/arch/pico2/hw/serial.js';
import { bindRepl, RAW_BANNER, MpyRepl } from '../src/arch/pico2/hw/mpy-repl.js';
import { MpySession, PROGRAM_FILE, MAX_PROGRAM_BYTES, lineSplitter } from '../src/arch/pico2/hw/mpy-session.js';

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

/** The scripted board on `port`: reacts to every byte the page writes. `behave(code)` -> {out, err, hold}. */
function scripted(port, behave) {
  let code = [], raw = false, held = null;
  const text = () => new TextDecoder().decode(Uint8Array.from(code));
  const react = (x) => {
    if (x === 0x01) { raw = true; code = []; port.feed(RAW_BANNER + '>'); }
    else if (x === 0x03) { if (held) { const h = held; held = null; h(); } }
    else if (x === 0x04 && raw) {
      const src = text(); code = []; board.ran.push(src);
      const b = behave(src);
      port.feed('OK' + (b.out ?? ''));
      if (b.hold) held = () => port.feed('\x04Traceback (most recent call last):\r\nKeyboardInterrupt: \r\n\x04>');
      else port.feed('\x04' + (b.err ?? '') + '\x04>');
    } else if (x > 0x04) code.push(x);
  };
  const orig = port.written.push.bind(port.written);
  port.written.push = (chunk) => { orig(chunk); for (const x of chunk) react(x); return port.written.length; };
  const board = { ran: [] };
  return board;
}

async function world(behave = () => ({ out: '' })) {
  const ms = new MockSerial();
  const port = ms.add(new MockSerialPort(), { granted: false });
  const monitor = new SerialMonitor({ serial: ms });
  const states = [];
  const { repl, dispose } = bindRepl(monitor, { sleep: async () => {} });
  const session = new MpySession({ repl, onState: (s) => states.push(s) });
  monitor.tapState((s) => session.connected(s.state === 'open'));
  const board = scripted(port, behave);
  await monitor.open(port, DEFAULT_BAUD);
  await tick();
  return { ms, port, monitor, repl, session, states, board, dispose };
}

test('raw send and byte tap: the bytes go out as they are, the received bytes reach every listener; the baud rate stays 115200', async () => {
  const w = await world();
  const seen = [];
  const off = w.monitor.tap((b) => seen.push(...b));
  await w.monitor.sendBytes(Uint8Array.from([0x7f, 0xff, 0x20, 0x00]));
  assert.deepEqual([...w.port.written.at(-1)], [0x7f, 0xff, 0x20, 0x00]);
  w.port.feed(Uint8Array.from([0x41, 0xff])); await tick();
  assert.deepEqual(seen, [0x41, 0xff]);
  off(); w.port.feed('x'); await tick();
  assert.deepEqual(seen, [0x41, 0xff], 'a stopped tap hears nothing');
  assert.equal(w.port.opened.baudRate, DEFAULT_BAUD);
  await assert.rejects(new SerialMonitor({ serial: new MockSerial() }).sendBytes(Uint8Array.of(1)), (e) => e.code === 'disconnected');
});

test('Run on board: Ctrl-A, the program, Ctrl-D; the output comes back as a result and the session is ready again; the port is not re-opened or re-speeded', async () => {
  const w = await world((src) => ({ out: src.includes('print') ? 'Hello from MicroPython\r\n' : '' }));
  assert.equal(w.session.state, 'ready');
  const r = await w.session.run("print('Hello from MicroPython')\n");
  assert.deepEqual([r.state, r.stdout, r.stderr], ['done', 'Hello from MicroPython\r\n', '']);
  assert.deepEqual(w.board.ran, ["print('Hello from MicroPython')\n"]);
  assert.ok(w.states.includes('entering') && w.states.includes('running'));
  assert.equal(w.session.state, 'ready');
  const bytes = w.port.written.flatMap((b) => [...b]);
  assert.ok(bytes.includes(0x01) && bytes.includes(0x04));
  assert.equal(w.port.opened.baudRate, DEFAULT_BAUD, 'never 1200');
  await w.session.run('pass\n'); // a second run reuses the raw REPL
  assert.equal(bytes.filter((x) => x === 0x01).length, 1, 'one Ctrl-A so far');
  assert.equal(w.port.written.flatMap((b) => [...b]).filter((x) => x === 0x01).length, 1, 'still one');
  w.dispose();
});

test('an error on the board is a failed result with its text; the program that printed nothing is still done', async () => {
  const w = await world((src) => (src.includes('boom') ? { err: 'Traceback (most recent call last):\r\nNameError: name \'boom\' isn\'t defined\r\n' } : { out: '' }));
  const bad = await w.session.run('boom\n');
  assert.equal(bad.state, 'failed');
  assert.match(bad.stderr, /NameError/);
  assert.equal(w.session.state, 'ready');
  assert.equal((await w.session.run('pass\n')).state, 'done');
  w.dispose();
});

test('Interrupt: a program that never ends keeps the run waiting; two Ctrl-C end it, and the result is "interrupted"', async () => {
  const w = await world((src) => (src.includes('while True') ? { out: 'heartbeat 1\r\n', hold: true } : { out: '' }));
  let done = null;
  const run = w.session.run('while True:\n    print("heartbeat")\n').then((r) => { done = r; });
  await tick(30);
  assert.equal(done, null, 'still running');
  assert.equal(w.session.state, 'running');
  const before = w.port.written.flatMap((b) => [...b]).filter((x) => x === 0x03).length;
  await w.session.interrupt();
  await run;
  const after = w.port.written.flatMap((b) => [...b]).filter((x) => x === 0x03).length;
  assert.equal(after - before, 2, 'two Ctrl-C');
  assert.equal(done.state, 'interrupted');
  assert.match(done.stderr, /KeyboardInterrupt/);
  assert.equal(done.stdout, 'heartbeat 1\r\n');
  assert.equal(w.session.state, 'ready');
  w.dispose();
});

test('Copy to board: writes mavilera-program.py in hex pieces through the raw REPL, and reports the bytes; it never writes boot.py or main.py', async () => {
  const w = await world();
  const program = "print('é')\n" + '# x\n'.repeat(80);
  const r = await w.session.copy(program);
  assert.equal(r.state, 'copied');
  assert.equal(r.bytes, new TextEncoder().encode(program).length);
  const sent = w.board.ran[0];
  assert.match(sent, /^import binascii as b\nf=open\("mavilera-program\.py",'wb'\)\n/);
  assert.ok(sent.trimEnd().endsWith('f.close()'));
  const hex = [...sent.matchAll(/unhexlify\('([0-9a-f]+)'\)/g)].map((m) => m[1]).join('');
  assert.equal(Buffer.from(hex, 'hex').toString('utf8'), program, 'the pieces hold the program, byte for byte');
  assert.ok([...sent.matchAll(/unhexlify\('([0-9a-f]+)'\)/g)].every((m) => m[1].length <= 256), 'pieces of at most 128 bytes');
  assert.equal(PROGRAM_FILE, 'mavilera-program.py');
  for (const name of ['main.py', 'boot.py', 'MAIN.PY', '../x.py', 'a b.py', 'x.txt', '.py', '']) {
    await assert.rejects(w.repl.writeFile(name, 'x'), (e) => e.code === 'not-permitted', name);
  }
  assert.equal(w.board.ran.length, 1, 'nothing was sent for the refused names');
  w.dispose();
});

test('an empty or oversized program is refused before anything is sent', async () => {
  const w = await world();
  const sentBefore = w.port.written.length;
  for (const bad of ['', '   '.slice(0, 0), 'x'.repeat(MAX_PROGRAM_BYTES + 1)]) {
    const r = await w.session.run(bad);
    assert.equal(r.state, 'error');
  }
  assert.equal((await w.session.copy('')).state, 'error');
  assert.equal(w.port.written.length, sentBefore, 'no byte went out');
  assert.equal(w.session.state, 'ready');
  w.dispose();
});

test('the board is silent: a "timeout" error, the raw REPL is given up, and the next run enters it again', async () => {
  const ms = new MockSerial();
  const port = ms.add(new MockSerialPort(), { granted: false });
  const monitor = new SerialMonitor({ serial: ms });
  const repl = new MpyRepl({ write: (b) => monitor.sendBytes(b), sleep: async () => {}, setTimer: (f) => setTimeout(f, 20), clearTimer: clearTimeout });
  const off = monitor.tap((b) => repl.feed(b));
  const session = new MpySession({ repl });
  monitor.tapState((s) => session.connected(s.state === 'open'));
  await monitor.open(port, DEFAULT_BAUD);
  const r = await session.run('print(1)\n'); // nobody answers Ctrl-A
  assert.equal(r.state, 'error');
  assert.equal(r.error.code, 'timeout');
  assert.equal(repl.state, 'friendly');
  off();
});

test('the Pico 2 is unplugged during a run: the result is a "disconnected" error and the session is offline', async () => {
  const w = await world((src) => ({ out: 'x\r\n', hold: true }));
  const run = w.session.run('while True: pass\n');
  await tick(30);
  w.port.unplug();
  const r = await run;
  assert.equal(r.state, 'error');
  assert.equal(r.error.code, 'disconnected');
  assert.equal(w.session.state, 'offline');
  assert.equal(w.repl.state, 'friendly');
});

test('live output: onLine gets each line of a program that never ends while it runs (UTF-8 whole, line ends removed); the result says streamed', async () => {
  const w = await world((src) => (src.includes('while True') ? { out: 'beat 1\r\nbe', hold: true } : { out: '' }));
  const lines = [];
  let done = null;
  const run = w.session.run('while True:\n    print("beat")\n', { onLine: (l) => lines.push(l) }).then((r) => { done = r; });
  try {
    await tick(30);
    assert.equal(done, null, 'still running');
    assert.deepEqual(lines, ['beat 1'], 'the whole line is shown at once; the half line waits');
    w.port.feed('at 2 Ω\r\n'); // the mock sends it as UTF-8: "Ω" is two bytes, possibly split across pieces
    await tick(10);
    assert.deepEqual(lines, ['beat 1', 'beat 2 Ω']);
  } catch (e) { w.dispose(); throw e; } // no endless wait left behind
  await w.session.interrupt();
  await run;
  assert.equal(done.state, 'interrupted');
  assert.equal(done.streamed, true);
  assert.equal(done.stdout, 'beat 1\r\nbeat 2 Ω\r\n');
  w.dispose();
});

test('lineSplitter: CRLF, LF and a lone CR end a line; a CR at the end of a piece waits for the next; end() gives the last partial line', () => {
  const got = [];
  const sp = lineSplitter((l) => got.push(l));
  sp.push('a\r'); sp.push('\nb\nc\rd'); sp.push('\r'); sp.end();
  assert.deepEqual(got, ['a', 'b', 'c', 'd']);
});
