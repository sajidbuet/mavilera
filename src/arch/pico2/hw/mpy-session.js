// mpy-session.js -- what the MicroPython view asks of the board, as a small state machine over an MpyRepl (hw/mpy-repl.js):
// Run on board (the program's text runs from the board's memory, nothing is saved), Copy to board (saved as one fixed file name)
// and Interrupt. No DOM: ui/mpy-view.js draws it, test/pico2-mpy-session.test.mjs drives it with a scripted board. States:
// offline | ready | entering | running | copying | interrupting, and the results done | failed | interrupted | copied | error.
// Tried on a Pico 2 W (MicroPython 1.29, Chrome) on the rig on 2026-11-23: docs/hardware/p1-f3-runs/2026-11-22, checks M00-M06.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { HardwareError, toHardwareError } from './errors.js';

export const PROGRAM_FILE = 'mavilera-program.py';
export const MAX_PROGRAM_BYTES = 64 * 1024; // a student's sample; far above any lesson program, below what the raw REPL handles in sensible time

/** Latin-1 pieces of output in, whole UTF-8 lines out (CRLF, LF or a lone CR ends a line); `end()` gives a last partial line. */
export function lineSplitter(onLine) {
  let pending = '';
  const dec = (s) => new TextDecoder('utf-8', { fatal: false }).decode(Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff));
  const say = (s) => { try { onLine(dec(s)); } catch { /* the listener's own fault */ } };
  return {
    push(piece) {
      pending += piece;
      for (;;) {
        const m = /\r\n|\n|\r(?=[^\n])/.exec(pending);
        if (!m) break;
        say(pending.slice(0, m.index));
        pending = pending.slice(m.index + m[0].length);
      }
    },
    end() { const rest = pending.replace(/\r$/, ''); pending = ''; if (rest) say(rest); },
  };
}

export class MpySession {
  /** @param {{repl: import('./mpy-repl.js').MpyRepl, onState?: (state: string, info?: object) => void}} o */
  constructor({ repl, onState = () => {} }) {
    this.repl = repl; this.onState = onState; this.state = 'offline';
  }

  #set(state, info = {}) { this.state = state; this.onState(state, info); }

  /** The port opened or closed (from the monitor): the session is ready or offline. */
  connected(open) { if (!open) this.repl.abort(); this.#set(open ? 'ready' : 'offline'); }

  static check(code) {
    const bytes = new TextEncoder().encode(String(code ?? '')).length;
    if (bytes === 0) return new HardwareError('failed', 'the program is empty');
    if (bytes > MAX_PROGRAM_BYTES) return new HardwareError('failed', `the program is larger than ${MAX_PROGRAM_BYTES} bytes`);
    return null;
  }

  async #raw() {
    if (this.repl.state === 'raw') return;
    this.#set('entering');
    await this.repl.enterRaw();
  }

  /**
   * Run `code` on the board and wait until it ends (no time limit: Interrupt stops it). Resolves with the result; never rejects.
   * `onLine(text)`, if given, receives each line of the program's output while it runs (UTF-8 decoded, without its line end; a
   * last line without an end comes when the program ends); the result then says `streamed: true` (its stdout is still whole).
   */
  async run(code, { onLine = null } = {}) {
    const bad = MpySession.check(code);
    if (bad) { this.#set('ready'); return this.#fail(bad); }
    try {
      await this.#raw();
      this.#set('running');
      const lines = onLine ? lineSplitter(onLine) : null;
      let r;
      try { r = await this.repl.run(code, { timeout: 0, ...(lines ? { onOutput: lines.push } : {}) }); } finally { lines?.end(); }
      const state = r.ok ? 'done' : /KeyboardInterrupt/.test(r.stderr) ? 'interrupted' : 'failed';
      this.#set('ready', { result: state });
      return { state, stdout: r.stdout, stderr: r.stderr, ...(lines ? { streamed: true } : {}) };
    } catch (e) { return this.#fail(e); }
  }

  /** Save `code` on the board as PROGRAM_FILE. */
  async copy(code) {
    const bad = MpySession.check(code);
    if (bad) { this.#set('ready'); return this.#fail(bad); }
    try {
      await this.#raw();
      this.#set('copying');
      const r = await this.repl.writeFile(PROGRAM_FILE, code);
      this.#set('ready', { result: r.ok ? 'copied' : 'failed' });
      return { state: r.ok ? 'copied' : 'failed', bytes: r.bytes, stdout: r.stdout, stderr: r.stderr };
    } catch (e) { return this.#fail(e); }
  }

  /** Stop the running program (two Ctrl-C). The run in progress then ends with its own result. */
  async interrupt() {
    try { await this.repl.interrupt(); } catch (e) { return this.#fail(e); }
    return { state: 'interrupting' };
  }

  #fail(e) {
    const err = e instanceof HardwareError ? e : toHardwareError(e, 'mpy');
    // the connection is gone or the board is silent: the raw REPL cannot be assumed any more
    if (err.code === 'timeout' || err.code === 'disconnected') this.repl.abort();
    this.#set(err.code === 'disconnected' ? 'offline' : 'ready', { error: err.code });
    return { state: 'error', error: err };
  }
}
