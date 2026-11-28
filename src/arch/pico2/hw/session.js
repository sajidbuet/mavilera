// session.js -- Load to Pico (pico2 P1-F3, research D58; design docs/architecture/pico2-p1f3-board.md §2.2-§2.5): the one object
// the toolbar button and the Board panel talk to. It runs the flow
//   chooser (first, while the click's user activation lasts, WEB-024: < 5 s) -> build if the sources changed (the shell's
//   ctx.build) -> the program's validated artifact -> its build number in this project -> open PICOBOOT -> preflight ->
//   confirmation naming the board's serial and the build (S1, Q5 A) -> per-sector write and verify (programmer.js) -> reboot
// and keeps the records the badge reads (records.js; Q6 A, Q7 A). It never touches the simulator (ADR-0010 point 4) and never
// writes on a connect event (S13). One load at a time.
//
// HardwareContext (from the shell, contract v13): {strings, message(text, kind), project() -> {id, name} | null,
// program() -> Program | null, build() -> Promise<Program | null> (builds when the sources changed since the last build),
// image() -> {kind, bytes, name} | null (the current program's file), download(name, bytes, type)}.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { hwCapabilities } from './capabilities.js';
import { HardwareError, toHardwareError } from './errors.js';
import { PicobootTransport, PICO_VID, PID_BOOTSEL, PID_STDIO_USB, DEFAULT_TIMEOUTS, REBOOT2 } from './transport.js';
import { requestBootsel, waitForBootsel, mpyBootloader, RUNNING_FILTER, RESTART_TIMEOUT_MS, PID_MICROPYTHON } from './reset.js';
import { MPY_USB_FILTER, monitorHolding } from './serial.js';
import { writeArtifact, readBack, checkArtifact, probeBoard, readFlash, flashRangeOf } from './programmer.js';
import { Records, openStore, badgeOf } from './records.js';

// probing, starting, reading: the Hardware tab's Board and Debug sections (design pico2-hardware-tab.md §4, §6)
export const PHASES = Object.freeze(['idle', 'choosing', 'restarting', 'building', 'preflight', 'confirm', 'writing', 'rebooting', 'done', 'checking', 'probing', 'starting', 'reading', 'failed', 'cancelled']);
const HISTORY_MAX = 30;
const BOOTSEL_FILTER = Object.freeze({ vendorId: PICO_VID, productId: PID_BOOTSEL });

/**
 * The validated image a program is loaded as: an imported or SDK-built program's (debug.artifact), or the RAM image (boot) or
 * packaged flash image (bootFlash) of a MAVILERA program (firmware/bootable.js; P1-H3, ADR-0013), or null.
 */
export function artifactOf(program, form = 'ram') {
  if (!program) return null;
  if (program.debug?.artifact) return program.debug.artifact;
  const b = form === 'flash' ? program.bootFlash : program.boot;
  return b?.ok ? b.artifact : null;
}

/**
 * Whether a program is a MAVILERA build with both board forms (P1-H3 step 6, ADR-0013 §1): the RAM image or the packaged flash
 * image. An imported or Pico SDK program has one image of its own, so the choice does not apply to it.
 */
export const hasForms = (program) => Boolean(program && !program.debug?.artifact && 'bootFlash' in program);

/** The board-image notes of a MAVILERA build in `form` (e.g. mtvecZero, firmware/bootable.js), or []. */
export function bootNotes(program, form = 'ram') {
  if (!hasForms(program)) return [];
  const b = form === 'flash' ? program.bootFlash : program.boot;
  return b?.ok ? b.notes : [];
}

/** What a program offers for loading: {ok, kind?, reason?} (design §2.1; Q9 B: RAM-only images too); `form` for a MAVILERA build. */
export function canLoad(program, form = 'ram') {
  const a = artifactOf(program, form);
  if (!program) return { ok: false, reason: 'noProgram' };
  if (!a) return { ok: false, reason: 'notBootable' }; // a program that is not built, or whose image was refused (program.boot.message)
  try { checkArtifact(a); } catch { return { ok: false, reason: 'notBootable' }; }
  return { ok: true, kind: a.kind };
}

// P1-H3 step 6: the board form of MAVILERA builds is kept in this browser (RAM image by default, ADR-0013 §1: RAM first)
const FORM_KEY = 'pips.pico2.loadForm';
function readForm(g) { try { return g.localStorage?.getItem(FORM_KEY) === 'flash' ? 'flash' : 'ram'; } catch { return 'ram'; } }

export class HardwareSession {
  #serialFirst = false; // the last click ended in "mpy-needs-click": the next one opens the serial port list first
  constructor({ g = globalThis, records = null, timeouts = DEFAULT_TIMEOUTS, restartTimeoutMs = RESTART_TIMEOUT_MS, resumeAfterRead = true, form = readForm(g) } = {}) {
    this.g = g;
    this.restartTimeoutMs = restartTimeoutMs;
    /** After Check, Probe or Save flash restarted a running board: start its program again (true) or leave it in BOOTSEL (the Board section's tick box). */
    this.resumeAfterRead = resumeAfterRead;
    /** P1-H3 step 6: the form a MAVILERA build is loaded and downloaded in, 'ram' (gone at the next reset) or 'flash' (the Program section's tick box). */
    this.form = form === 'flash' ? 'flash' : 'ram';
    /** Choose the form and keep it in this browser; emits `form`. */
    this.setForm = (f) => {
      this.form = f === 'flash' ? 'flash' : 'ram';
      try { g.localStorage?.setItem(FORM_KEY, this.form); } catch { /* not kept */ }
      this.emit?.('form', this.form);
    };
    this.serial = g.navigator?.serial ?? null; // Web Serial: a board running MicroPython (H2-5)
    this.records = records ?? new Records(openStore({ indexedDB: g.indexedDB }));
    this.timeouts = timeouts;
    this.ctx = null;
    this.listeners = new Map();
    this.state = { phase: 'idle', progress: null, error: null, serial: null, n: null };
    this.busy = false;
    this.history = []; // the last HISTORY_MAX states: {at, phase, code?, during?} (the Hardware tab's Copy report reads it)
    this.abort = null;
    this.confirmUi = async () => true; // replaced by the panel's dialog (ui/hardware-panel.js)
    this.usb = g.navigator?.usb ?? null;
    this.usb?.addEventListener?.('disconnect', (e) => { if (this.device && e.device === this.device) this.emit('device', { connected: false, serial: e.device.serialNumber }); });
    this.usb?.addEventListener?.('connect', (e) => this.emit('device', { connected: true, serial: e.device?.serialNumber ?? null }));
  }

  attach(ctx) { this.ctx = ctx; return this; }
  get caps() { return hwCapabilities(this.g); }
  on(ev, fn) { if (!this.listeners.has(ev)) this.listeners.set(ev, new Set()); this.listeners.get(ev).add(fn); return () => this.listeners.get(ev).delete(fn); }
  emit(ev, data) { for (const fn of this.listeners.get(ev) ?? []) { try { fn(data); } catch { /* a listener's fault is its own */ } } }
  set(patch) {
    const before = this.state;
    this.state = { ...this.state, ...patch };
    if (this.state.phase !== before.phase || this.state.error !== before.error) {
      const e = this.state.error;
      this.history.push({ at: new Date().toISOString().slice(11, 19), phase: this.state.phase, ...(e ? { code: e.code, during: e.data?.during } : {}) });
      if (this.history.length > HISTORY_MAX) this.history.shift();
    }
    this.emit('state', this.state);
  }

  /**
   * The board to use, in BOOTSEL (P1-H2; author's decisions of 2026-11-24: every board action, MicroPython too). In order: the
   * one granted BOOTSEL board connected; else one granted running SDK program (2E8A:0009), restarted by its reset interface;
   * else one granted MicroPython serial port (2E8A:0005), restarted by machine.bootloader(); else the USB chooser, which lists
   * BOOTSEL boards and running SDK programs (S2); when it is closed or empty, the serial port chooser for MicroPython.
   * Resolves {device, from}: from is null (already in BOOTSEL), 'sdk' or 'micropython' (restarted here).
   */
  async reachBoard() {
    const devs = await this.usb.getDevices();
    const boot = devs.filter((d) => d.vendorId === PICO_VID && d.productId === PID_BOOTSEL);
    if (boot.length === 1) return { device: boot[0], from: null };
    if (!boot.length) {
      const live = devs.filter((d) => d.vendorId === PICO_VID && d.productId === PID_STDIO_USB);
      if (live.length === 1) return { device: await this.#restart(live[0]), from: 'sdk' };
      const mpy = live.length ? [] : await this.#mpyPorts();
      if (mpy.length === 1) return { device: await this.#restartMpy(mpy[0]), from: 'micropython' };
    }
    // after "mpy-needs-click" the next click opens the serial port list first: closing an empty USB list takes longer than the
    // click's activation lasts (Chrome 158, rig T27, 2026-11-24), so the USB list first would fail the same way on every click
    const serialFirst = this.#serialFirst && Boolean(this.serial?.requestPort);
    this.#serialFirst = false;
    const askPort = async (closed) => {
      let port; // a board running MicroPython is found by its serial port
      try { port = await this.serial.requestPort({ filters: [MPY_USB_FILTER] }); } catch (e2) {
        if (e2?.name === 'SecurityError') { this.#serialFirst = true; throw new HardwareError('mpy-needs-click', 'the serial port chooser needs a new click', { during: 'choose port' }); }
        throw closed; // closed too: as the USB list was
      }
      return { device: await this.#restartMpy(port), from: 'micropython' };
    };
    if (serialFirst) return askPort(new HardwareError('denied', 'no serial port chosen', { during: 'choose port' }));
    let d;
    try { d = await this.usb.requestDevice({ filters: [BOOTSEL_FILTER, RUNNING_FILTER] }); } catch (e) {
      const h = toHardwareError(e, 'choose');
      if (h.code !== 'denied' || !this.serial?.requestPort) throw h;
      return askPort(h); // the USB list was closed or empty
    }
    if (d.productId === PID_STDIO_USB) return { device: await this.#restart(d), from: 'sdk' };
    return { device: d, from: null };
  }

  /** Granted MicroPython serial ports (2E8A:0005) of a connected board. */
  async #mpyPorts() {
    if (!this.serial?.getPorts) return [];
    try {
      return (await this.serial.getPorts()).filter((p) => { const i = p.getInfo?.() ?? {}; return i.usbVendorId === PICO_VID && i.usbProductId === PID_MICROPYTHON; });
    } catch { return []; }
  }

  /**
   * P1-H2: restart a running board into BOOTSEL by its USB reset interface (hw/reset.js) and return its BOOTSEL device, found by
   * the same serial number.
   */
  async #restart(running) {
    const serial = running.serialNumber || null;
    this.set({ phase: 'restarting', serial });
    let left = false;
    const off = (e) => { if (e.device === running) left = true; };
    this.usb.addEventListener?.('disconnect', off);
    try {
      await requestBootsel(running, { gone: () => left || running.gone === true });
    } finally { this.usb.removeEventListener?.('disconnect', off); }
    return this.#bootselAfterRestart(serial);
  }

  /** H2-5: restart a board running MicroPython (its serial `port`) by machine.bootloader(); its BOOTSEL device (no serial to match). */
  async #restartMpy(port) {
    this.set({ phase: 'restarting', serial: null });
    await mpyBootloader(port, { holder: monitorHolding(port) });
    return this.#bootselAfterRestart(null, { failIfAbsent: true });
  }

  /**
   * The BOOTSEL device after a restart. One this site has no permission for yet needs the chooser; when the click's activation has
   * run out by then, the board is left in BOOTSEL and the error 'needs-click' asks for the button again.
   */
  async #bootselAfterRestart(serial, { failIfAbsent = false } = {}) {
    const d = await waitForBootsel(this.usb, serial, { timeoutMs: this.restartTimeoutMs });
    if (d) return d;
    try { return await this.usb.requestDevice({ filters: [BOOTSEL_FILTER] }); } catch (e) {
      if (e?.name === 'SecurityError') throw new HardwareError('needs-click', 'the board is in BOOTSEL; the chooser needs a new click', { during: 'restart' });
      const h = toHardwareError(e, 'choose');
      if (failIfAbsent && h.code === 'denied') throw new HardwareError('restart-failed', 'no BOOTSEL device appeared after machine.bootloader()', { during: 'restart' });
      throw h;
    }
  }

  /** After a read-only action on a board this page restarted: its program again (resumeAfterRead), or it stays in BOOTSEL. */
  async #resume(t, from) {
    if (!from || !this.resumeAfterRead) return false;
    this.set({ phase: 'starting' });
    await t.interfaceReset();
    await t.reboot2(REBOOT2.normal, 0, 0, 500);
    return true;
  }

  /** Load the project's program onto a Pico 2. Returns {ok, ...} or {ok: false, error} (the state says the same). */
  async load() {
    if (this.busy) return { ok: false, error: { code: 'busy', message: 'a load is under way' } };
    const caps = this.caps;
    if (!caps.secure) return this.#fail(new HardwareError('insecure', 'not a secure context'));
    if (!caps.webusb) return this.#fail(new HardwareError('unsupported', 'no WebUSB'), { fallback: 'download' });
    this.busy = true;
    this.abort = new AbortController();
    let t = null;
    try {
      this.set({ phase: 'choosing', progress: null, error: null });
      const { device, from } = await this.reachBoard(); // first: the chooser needs the click's activation
      this.device = device;
      const serial = device.serialNumber || null;
      this.set({ serial });
      this.set({ phase: 'building' });
      const program = await this.ctx.build();
      if (!program) throw new HardwareError('failed', 'the build did not give a program', { during: 'build' });
      const can = canLoad(program, this.form);
      if (!can.ok) throw new HardwareError('not-bootable', can.reason);
      const artifact = artifactOf(program, this.form);
      const project = this.ctx.project() ?? { id: 'none', name: '' };
      const id = await artifactId(artifact);
      const { n } = await this.records.buildNumber(project.id, id);
      this.set({ n });
      t = new PicobootTransport(device, { timeouts: this.timeouts });
      this.set({ phase: 'preflight' });
      await t.open();
      const r = await writeArtifact(t, artifact, {
        signal: this.abort.signal,
        confirm: async (summary) => { this.set({ phase: 'confirm' }); const ok = await this.confirmUi({ ...summary, serial, n, project: project.name, fromMicroPython: from === 'micropython' }); if (ok) this.set({ phase: 'writing' }); return ok; },
        onProgress: (p) => { if (p.phase === 'reboot') this.set({ phase: 'rebooting' }); if (p.total) this.set({ progress: p }); this.emit('progress', p); },
      });
      if (serial) {
        await this.records.boardWritten(serial, { buildId: id, n, project: project.id, projectName: project.name, bytes: r.bytes, kind: artifact.kind });
        await this.records.store.put('boards', '_last', { serial });
      }
      this.set({ phase: 'done' });
      this.emit('badge', await this.badge());
      return { ok: true, serial, n, ...r };
    } catch (e) {
      return this.#fail(toHardwareError(e));
    } finally {
      this.busy = false;
      this.abort = null;
      await t?.close();
    }
  }

  /** Stop: before the first erase it cancels; afterwards the sector under way finishes (programmer.js). */
  stop() { this.abort?.abort(); }

  /** Check (Q7 A): read the board's image back in BOOTSEL and compare with the current build; the badge then says so. */
  async check() {
    if (this.busy) return { ok: false };
    const caps = this.caps;
    if (!caps.webusb || !caps.secure) return this.#fail(new HardwareError(caps.secure ? 'unsupported' : 'insecure', 'no WebUSB'));
    this.busy = true;
    let t = null;
    try {
      this.set({ phase: 'choosing', error: null, progress: null });
      const program0 = this.ctx.program();
      if (!canLoad(program0, this.form).ok) throw new HardwareError('not-bootable', canLoad(program0, this.form).reason); // before a running board is restarted
      const { device, from } = await this.reachBoard();
      const serial = device.serialNumber || null;
      const program = this.ctx.program();
      const can = canLoad(program, this.form);
      if (!can.ok) throw new HardwareError('not-bootable', can.reason);
      this.set({ phase: 'checking', serial });
      t = new PicobootTransport(device, { timeouts: this.timeouts });
      await t.open();
      const r = await readBack(t, artifactOf(program, this.form));
      const project = this.ctx.project() ?? { id: 'none', name: '' };
      const id = await artifactId(artifactOf(program, this.form));
      if (serial) {
        if (r.same) { const n = (await this.records.numberOf(project.id, id)) ?? (await this.records.buildNumber(project.id, id)).n; await this.records.boardWritten(serial, { buildId: id, n, project: project.id, projectName: project.name, kind: artifactOf(program, this.form).kind }); }
        await this.records.boardChecked(serial, r.same);
        await this.records.store.put('boards', '_last', { serial });
      }
      await this.#resume(t, from);
      this.set({ phase: 'done' });
      this.emit('badge', await this.badge());
      return { ok: true, serial, ...r };
    } catch (e) {
      return this.#fail(toHardwareError(e));
    } finally { this.busy = false; await t?.close(); }
  }

  /**
   * One read-only (or allowed-reboot) action on a board in BOOTSEL, with the chooser first: `work(t, serial)` runs with the
   * transport open; the phase is `phase` while it runs. Returns {ok: true, serial, ...result} or {ok: false, error}.
   */
  async #withBoard(phase, work, { resume = true } = {}) {
    if (this.busy) return { ok: false, error: { code: 'busy', message: 'an action is under way' } };
    const caps = this.caps;
    if (!caps.webusb || !caps.secure) return this.#fail(new HardwareError(caps.secure ? 'unsupported' : 'insecure', 'no WebUSB'), { fallback: 'download' });
    this.busy = true;
    this.abort = new AbortController();
    let t = null;
    try {
      this.set({ phase: 'choosing', error: null, progress: null });
      const { device, from } = await this.reachBoard();
      this.device = device;
      const serial = device.serialNumber || null;
      this.set({ phase, serial });
      t = new PicobootTransport(device, { timeouts: this.timeouts });
      await t.open();
      const r = await work(t, serial);
      if (serial) await this.records.store.put('boards', '_last', { serial });
      if (resume) r.resumed = await this.#resume(t, from);
      this.set({ phase: 'done' });
      return { ok: true, serial, ...r };
    } catch (e) {
      return this.#fail(toHardwareError(e));
    } finally { this.busy = false; this.abort = null; await t?.close(); }
  }

  /** Probe board (design §4): chip, package, ROM version, boot partition; read-only. Emits `board` with the facts. */
  async probe() {
    const r = await this.#withBoard('probing', async (t, serial) => ({ facts: { serial, ...(await probeBoard(t)) } }));
    if (r.ok) { this.facts = r.facts; this.emit('board', r.facts); this.emit('badge', await this.badge()); }
    return r;
  }

  /** Run the board's program (design §6): REBOOT2 normal from BOOTSEL; the board leaves BOOTSEL. Nothing is written. */
  async runBoard() {
    return this.#withBoard('starting', async (t) => { await t.interfaceReset(); await t.reboot2(REBOOT2.normal, 0, 0, 500); return {}; }, { resume: false });
  }

  /**
   * Save the board's flash (design §6): read the current program's flash sectors (or, `whole`, all 4 MiB) and return the bytes
   * with a file name; read-only. Progress as the load's (`progress` {done, total}).
   */
  async readBoardFlash({ whole = false } = {}) {
    const a = artifactOf(this.ctx?.program(), this.form);
    const range = whole ? flashRangeOf(null) : flashRangeOf(a);
    return this.#withBoard('reading', async (t, serial) => {
      const bytes = await readFlash(t, range.start, range.length, { signal: this.abort?.signal, onProgress: (p) => this.set({ progress: { ...p, phase: 'read' } }) });
      return { bytes, start: range.start, name: `board-flash-${serial ?? 'pico2'}.bin` };
    });
  }

  /** The badge for the current program and the board last used here. */
  async badge() {
    const last = await this.records.store.get('boards', '_last');
    const serial = last?.serial ?? null;
    const board = serial ? await this.records.board(serial) : null;
    const program = this.ctx?.program();
    const project = this.ctx?.project()?.id ?? null;
    let current = null;
    if (canLoad(program, this.form).ok && project) {
      const id = await artifactId(artifactOf(program, this.form));
      current = { buildId: id, n: await this.records.numberOf(project, id) };
    }
    return badgeOf({ board, current, project, serial });
  }

  /** Forget this board (S13): its record here, and the browser's permission (USBDevice.forget, where the browser has it). */
  async forget() {
    const last = await this.records.store.get('boards', '_last');
    if (!last?.serial) return false;
    await this.records.forgetBoard(last.serial);
    await this.records.store.delete('boards', '_last');
    const devs = this.usb ? await this.usb.getDevices() : [];
    for (const d of devs) if (d.serialNumber === last.serial) await d.forget?.().catch(() => {});
    this.emit('badge', await this.badge());
    return true;
  }

  #fail(err, extra = {}) {
    const error = { code: err.code, message: err.message, data: err.data ?? {} };
    this.set({ phase: err.code === 'cancelled' ? 'cancelled' : 'failed', error });
    return { ok: false, error, ...extra };
  }
}

/** The build id of an artifact (firmware/validate.js buildId: 16 hex digits of SHA-256 over the pages). */
async function artifactId(a) {
  const { buildId } = await import('../firmware/validate.js');
  return buildId(a);
}

let shared = null;
/** The page's one session (the toolbar button and the panels share it). */
export function hardwareSession(options) { return (shared ??= new HardwareSession(options)); }
/** Tests: forget the shared session. */
export function resetHardwareSession() { shared = null; }
