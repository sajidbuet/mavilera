// mpy-link.js -- the one connection to a MicroPython board that the shell's script language (the Runner of ExtraLanguage.script,
// contract v15 draft) and the MicroPython view share: a SerialMonitor (hw/serial.js; the view's UART monitor panel draws it), an
// MpyRepl wired to it (hw/mpy-repl.js bindRepl) and an MpySession (hw/mpy-session.js). `mpyLink()` makes it on first use and keeps
// it for the page; the tests pass their own mock serial. No DOM. Tried on a Pico 2 W (MicroPython 1.29, Chrome) on the rig on 2026-11-23: docs/hardware/p1-f3-runs/2026-11-22, checks M00-M06.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { SerialMonitor } from './serial.js';
import { bindRepl } from './mpy-repl.js';
import { MpySession } from './mpy-session.js';

export class MpyLink {
  /** @param {{serial?: object, sleep?: Function}} o */
  constructor({ serial = globalThis.navigator?.serial ?? null, sleep } = {}) {
    this.listeners = new Set();
    this.results = new Set();
    this.outputs = new Set();
    this.monitor = new SerialMonitor({ serial });
    const bound = bindRepl(this.monitor, { ...(sleep ? { sleep } : {}) });
    this.repl = bound.repl;
    this.session = new MpySession({ repl: this.repl, onState: () => this.#changed() });
    this.monitor.tapState((s) => { this.session.connected(s.state === 'open'); this.#changed(); });
    this.dispose = () => { bound.dispose(); this.listeners.clear(); this.results.clear(); this.outputs.clear(); };
  }

  #changed() { for (const f of this.listeners) { try { f(); } catch { /* the listener's own fault */ } } }

  #result(kind, name, r) { for (const f of this.results) { try { f(kind, name, r); } catch { /* the listener's own fault */ } } }

  /** Listen for the result of every Run and Copy made through the Runner (the view shows the program's output); returns the remover. */
  onResult(fn) { this.results.add(fn); return () => this.results.delete(fn); }

  /** Listen for each output line of a Run while it runs: fn(line, fileName); returns the remover. */
  onOutput(fn) { this.outputs.add(fn); return () => this.outputs.delete(fn); }

  #line(text, name) { for (const f of this.outputs) { try { f(text, name); } catch { /* the listener's own fault */ } } }

  get ready() { return this.monitor.state === 'open' && this.session.state === 'ready'; }
  get busy() { return ['entering', 'running', 'copying', 'interrupting'].includes(this.session.state); }

  /**
   * The Runner of ExtraLanguage.script (contract v15 draft): run(file), interrupt(), save(file), status(), onStatus(fn), and
   * onOutput(fn) (each output line while a run runs; added 2026-11-23 on the author's instruction). `run` and `save` resolve
   * with the MpySession result; they never reject. A run's result says `streamed: true`: its lines were given to onOutput.
   */
  runner() {
    const told = (kind, name) => (r) => { this.#result(kind, name, r); return r; };
    return {
      run: (file) => this.session.run(file.text, { onLine: (l) => this.#line(l, file.name) }).then(told('run', file.name)),
      interrupt: () => this.session.interrupt().then(() => undefined),
      save: (file) => this.session.copy(file.text).then(told('copy', file.name)).then((r) => (r.state === 'copied' ? { state: 'saved', bytes: r.bytes } : r)),
      status: () => ({ ready: this.ready, busy: this.busy }),
      onStatus: (fn) => { this.listeners.add(fn); return () => this.listeners.delete(fn); },
      onOutput: (fn) => this.onOutput((line) => fn(line)),
    };
  }
}

let shared = null;
/** The page's one link (made on first use). */
export function mpyLink() { return (shared ??= new MpyLink()); }
