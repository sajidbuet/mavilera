// mpy-repl.js -- a MicroPython REPL client over bytes (pico2 P1-P1a, research R-MPY-01 §8 step 1; author's order D67: board first).
// No DOM and no Web Serial: it takes a `write(bytes)` function and is fed the received bytes with `feed(bytes)`, so the Hardware
// tab can wire it to the serial monitor and the tests to a scripted board. The protocol is MicroPython's documented REPL
// control codes: Ctrl-A enters the raw REPL, Ctrl-D ends the code and runs it, Ctrl-B returns to the friendly REPL, Ctrl-C
// interrupts. In the raw REPL the board answers "raw REPL; CTRL-B to exit", then ">"; after the code and Ctrl-D it answers "OK",
// the program's output, 0x04, its error text, 0x04 and ">". The exact banner texts are matched as the MicroPython documentation
// gives them; tried on a Pico 2 W (MicroPython 1.29, Chrome) on the rig on 2026-11-23: docs/hardware/p1-f3-runs/2026-11-22, checks M00-M06.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { HardwareError } from './errors.js';

export const CTRL = Object.freeze({ A: 0x01, B: 0x02, C: 0x03, D: 0x04 });
export const RAW_BANNER = 'raw REPL; CTRL-B to exit\r\n';
export const CHUNK_BYTES = 256;   // code is sent in pieces of this size, so a small USB CDC buffer cannot overrun
export const CHUNK_PAUSE_MS = 10; // between pieces
export const DEFAULT_TIMEOUT_MS = 5000;
export const HEX_PIECE = 128;     // bytes of a program per f.write line of writeFile
export const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,40}\.py$/;
const RESERVED = new Set(['boot.py', 'main.py']); // run by the board at start-up: the student's own, never overwritten here

const latin1 = (bytes) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return s; };
const toBytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
const utf8 = (s) => new TextDecoder('utf-8', { fatal: false }).decode(toBytes(s));

export class MpyRepl {
  /**
   * @param {{write: (bytes: Uint8Array) => Promise<void>|void, sleep?: (ms: number) => Promise<void>,
   *          setTimer?: Function, clearTimer?: Function, onState?: (state: string) => void}} o
   */
  // (the timers are wrapped: a browser's setTimeout called as a method of this object throws "Illegal invocation"; found by the browser smoke)
  constructor({ write, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), setTimer = (f, ms) => setTimeout(f, ms), clearTimer = (t) => clearTimeout(t), onState = () => {} } = {}) {
    if (typeof write !== 'function') throw new TypeError('MpyRepl needs a write function');
    this.write = write; this.sleep = sleep; this.setTimer = setTimer; this.clearTimer = clearTimer; this.onState = onState;
    this.buf = '';       // received bytes not yet consumed, one character per byte
    this.waiter = null;
    this.state = 'friendly'; // friendly | raw | busy
    this.busy = false;
    this.stream = null;  // during a run: receives the program's output as it arrives (latin-1 pieces, before the first 0x04)
    this.streamed = 0;   // characters of `buf` already given to `stream`
  }

  #set(state) { this.state = state; this.onState(state); }

  /** Received bytes (a Uint8Array or a latin-1 string) from the board. */
  feed(data) {
    this.buf += typeof data === 'string' ? data : latin1(data);
    if (this.stream) this.#flush();
    this.#check();
  }

  /** Give `stream` the output received so far that it has not had, up to the 0x04 that ends the program's output. */
  #flush() {
    const i = this.buf.indexOf(String.fromCharCode(CTRL.D));
    const end = i < 0 ? this.buf.length : i;
    if (end <= this.streamed) return;
    const piece = this.buf.slice(this.streamed, end);
    this.streamed = end;
    try { this.stream(piece); } catch { /* the listener's own fault */ }
  }

  #check() {
    const w = this.waiter;
    if (!w) return;
    const i = this.buf.indexOf(w.marker);
    if (i < 0) return;
    const before = this.buf.slice(0, i);
    this.buf = this.buf.slice(i + w.marker.length);
    this.waiter = null;
    this.clearTimer(w.timer);
    w.resolve(before);
  }

  /** The received bytes up to `marker` (consumed with it; returned without it, as a latin-1 string). */
  #expect(marker, ms = DEFAULT_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
      const timer = this.setTimer(() => {
        if (this.waiter?.timer === timer) this.waiter = null;
        reject(new HardwareError('timeout', `no answer from the board (waiting for ${JSON.stringify(marker)})`, { seen: this.buf.slice(-200) }));
      }, ms);
      this.waiter = { marker, resolve, reject, timer };
      this.#check();
    });
  }

  async #send(s) { await this.write(toBytes(s)); }

  async #exclusive(fn) {
    if (this.busy) throw new HardwareError('busy', 'the REPL is already running a command');
    this.busy = true;
    try { return await fn(); } finally { this.busy = false; }
  }

  /** Interrupt a running program (two Ctrl-C, as mpremote does) without changing mode. */
  async interrupt() { await this.#send(String.fromCharCode(CTRL.C, CTRL.C)); }

  /** Interrupt whatever runs, then enter the raw REPL. */
  async enterRaw({ timeout = DEFAULT_TIMEOUT_MS } = {}) {
    return this.#exclusive(async () => {
      await this.#send('\r' + String.fromCharCode(CTRL.C, CTRL.C));
      await this.sleep(50);
      this.buf = ''; // the interrupted program's last output is not part of the handshake
      await this.#send('\r' + String.fromCharCode(CTRL.A));
      await this.#expect(RAW_BANNER + '>', timeout);
      this.#set('raw');
    });
  }

  /** Back to the friendly REPL (Ctrl-B). */
  async exitRaw() {
    return this.#exclusive(async () => { await this.#send('\r' + String.fromCharCode(CTRL.B)); this.#set('friendly'); });
  }

  /**
   * Run `code` in the raw REPL and wait for it to finish. Resolves {stdout, stderr, ok}: text decoded as UTF-8; `ok` is true
   * when the board reported no error text. A program that never ends times out with a 'timeout' HardwareError (the caller may
   * then `interrupt()`); `timeout` 0 waits without limit (a program the student runs on purpose, to be stopped by Interrupt).
   * `onOutput(piece)`, if given, receives the program's output while it runs, as latin-1 pieces (bytes, not yet UTF-8 decoded;
   * a piece may end inside a line or a character); `stdout` still holds all of it at the end.
   */
  async run(code, { timeout = DEFAULT_TIMEOUT_MS, onOutput = null } = {}) {
    if (this.state !== 'raw') throw new HardwareError('failed', 'the raw REPL is not entered');
    return this.#exclusive(async () => {
      const bytes = new TextEncoder().encode(String(code));
      for (let i = 0; i < bytes.length; i += CHUNK_BYTES) {
        await this.write(bytes.slice(i, i + CHUNK_BYTES));
        if (i + CHUNK_BYTES < bytes.length) await this.sleep(CHUNK_PAUSE_MS);
      }
      this.buf = '';
      await this.#send(String.fromCharCode(CTRL.D));
      await this.#expect('OK', DEFAULT_TIMEOUT_MS);
      const ms = timeout === 0 ? 2 ** 31 - 1 : timeout;
      let out;
      try {
        if (onOutput) { this.stream = onOutput; this.streamed = 0; this.#flush(); }
        out = await this.#expect(String.fromCharCode(CTRL.D), ms);
      } finally { this.stream = null; this.streamed = 0; }
      const err = await this.#expect(String.fromCharCode(CTRL.D), DEFAULT_TIMEOUT_MS);
      await this.#expect('>', DEFAULT_TIMEOUT_MS);
      return { stdout: utf8(out), stderr: utf8(err), ok: err.length === 0 };
    });
  }

  /**
   * Copy `text` to the board's file system as `name` (a plain file name in the root; never boot.py or main.py, which a student's
   * board may already use and which start by themselves) through the raw REPL: the code opens the file and writes the program in
   * hex pieces. On the rig (2026-11-23, check M05) the file read back by mpremote matched: `binascii.unhexlify` and writing to
   * the flash file system are as the MicroPython documentation describes them.
   */
  async writeFile(name, text, { timeout = DEFAULT_TIMEOUT_MS } = {}) {
    if (!SAFE_NAME.test(name) || RESERVED.has(name.toLowerCase())) throw new HardwareError('not-permitted', `${JSON.stringify(name)} is not a file name this tool writes`);
    const bytes = new TextEncoder().encode(String(text));
    const lines = ['import binascii as b', `f=open(${JSON.stringify(name)},'wb')`];
    for (let i = 0; i < bytes.length; i += HEX_PIECE) {
      lines.push(`f.write(b.unhexlify('${Array.from(bytes.slice(i, i + HEX_PIECE), (x) => x.toString(16).padStart(2, '0')).join('')}'))`);
    }
    lines.push('f.close()');
    const r = await this.run(lines.join('\n') + '\n', { timeout });
    return { ...r, bytes: bytes.length };
  }

  /** Stop waiting (the port closed): the pending wait fails with 'disconnected' and the REPL is friendly again. */
  abort() {
    const w = this.waiter;
    this.waiter = null; this.buf = ''; this.stream = null; this.streamed = 0;
    if (w) { this.clearTimer(w.timer); w.reject(new HardwareError('disconnected', 'the board went away')); }
    this.busy = false;
    this.#set('friendly');
  }
}

/**
 * Wire an MpyRepl to the Hardware tab's SerialMonitor (hw/serial.js): it writes through `monitor.sendBytes`, is fed by
 * `monitor.tap`, and is aborted when the port is no longer open. The monitor keeps showing every received byte (the REPL's
 * own handshake included, as a terminal would). Returns {repl, dispose}.
 */
export function bindRepl(monitor, { onState, ...rest } = {}) {
  const repl = new MpyRepl({ write: (bytes) => monitor.sendBytes(bytes), onState, ...rest });
  const offBytes = monitor.tap((b) => repl.feed(b));
  const offState = monitor.tapState((s) => { if (s.state !== 'open') repl.abort(); });
  return { repl, dispose() { offBytes(); offState(); repl.abort(); } };
}
