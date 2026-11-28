// serial.js -- the "Serial (board)" monitor's logic over Web Serial (pico2 P1-F3 stage F3-3, research D58 Q8 A; design §2.6):
// a real board's output, kept apart from the simulated UART. No DOM: ui/serial-panel.js draws it.
//   ports: requestPort() without filters (USB-UART adapters have other IDs) or the "Pico 2 USB" shortcut: 2E8A:0009 (an SDK
//          program with USB stdio) or 2E8A:0005 (MicroPython's USB serial port, as stock MicroPython 1.29 enumerates on a
//          Pico 2 W, seen on the rig 2026-11-23; added on the author's instruction that day); granted ports come back through getPorts().
//   open:  8N1, no flow control, 115200 bit/s by default; 1200 bit/s is never used (it reboots a Pico running USB stdio into
//          BOOTSEL, research automatic-bootsel-reset.md §1); DTR asserted after opening (USB stdio sends only while DTR is set).
//   read:  bytes through UTF-8 (invalid bytes shown as U+FFFD); CRLF, LF and a lone CR end a line; the text kept to a cap.
//   send:  one line with the chosen ending (CR by default, as the simulated console; LF, CRLF or none).
//   sendBytes / tap (P1-P1a, research R-MPY-01 §8): the MicroPython REPL client (mpy-repl.js) writes raw bytes (Ctrl-A..Ctrl-D,
//          the program's code) through sendBytes and reads the same received bytes through tap(fn); neither opens, closes or
//          re-speeds the port, so the 1200 bit/s rule above holds for it too.
//   reconnect: when the open port's device goes away the monitor waits; when a granted port with the same USB IDs connects it is
//          opened again (a Pico's USB port re-enumerates after every load); two such ports: it asks instead of guessing.
// Web Serial: SerialPortInfo has usbVendorId and usbProductId but no serial number [WEB-021 §4.3.1], so a port cannot name its board.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { HardwareError, toHardwareError } from './errors.js';

export const BAUD_RATES = Object.freeze([9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600]);
export const DEFAULT_BAUD = 115200;
export const FORBIDDEN_BAUD = 1200;
export const LINE_ENDINGS = Object.freeze({ cr: '\r', lf: '\n', crlf: '\r\n', none: '' });
export const PICO_USB_FILTER = Object.freeze({ usbVendorId: 0x2e8a, usbProductId: 0x0009 }); // an SDK program with USB stdio
export const MPY_USB_FILTER = Object.freeze({ usbVendorId: 0x2e8a, usbProductId: 0x0005 });  // MicroPython
export const PICO_USB_FILTERS = Object.freeze([PICO_USB_FILTER, MPY_USB_FILTER]);
export const KEEP_CHARS = 1 << 20; // as the shell's output cap (contract OUTPUT_KEEP)

/** The monitors that hold a port open (P1-H2: a MicroPython board is restarted through the monitor that has its port open). */
const OPEN_MONITORS = new Set();
/** The monitor of this page that has `port` open, or null. */
export function monitorHolding(port) { for (const m of OPEN_MONITORS) if (m.port === port) return m; return null; }

/** Splits received text into lines: CRLF, LF and a lone CR each end one; a CR at the end of a chunk waits for the next. */
export class LineSplitter {
  constructor() { this.part = ''; this.cr = false; }
  /** @returns {{lines: string[], partial: string}} */
  push(text) {
    const lines = [];
    for (const ch of text) {
      if (this.cr) { this.cr = false; if (ch === '\n') continue; }
      if (ch === '\r') { lines.push(this.part); this.part = ''; this.cr = true; }
      else if (ch === '\n') { lines.push(this.part); this.part = ''; }
      else this.part += ch;
    }
    return { lines, partial: this.part };
  }
}

const portIds = (p) => { const i = p.getInfo?.() ?? {}; return { vid: i.usbVendorId ?? null, pid: i.usbProductId ?? null }; };
const sameIds = (a, b) => a.vid === b.vid && a.pid === b.pid;

/** Split received text into lines as the monitor does (CRLF, LF and a lone CR end a line); a last unended part is a line too. */
export function textLines(text) {
  const t = String(text ?? '').replace(/\r\n?/g, '\n');
  const lines = t.split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/**
 * Compare with the simulator (design pico2-hardware-tab.md §6): the board's received text with the simulated console's text of
 * the same program, line by line over the lines both have. {agree: number, compared: number, board: number, sim: number,
 * first: {line: number (1-based), board: string, sim: string} | null}. Text only: no timing is compared.
 */
export function compareOutputs(boardText, simText) {
  const b = textLines(boardText), s = textLines(simText);
  const n = Math.min(b.length, s.length);
  for (let i = 0; i < n; i++) if (b[i] !== s[i]) return { agree: i, compared: n, board: b.length, sim: s.length, first: { line: i + 1, board: b[i], sim: s[i] } };
  return { agree: n, compared: n, board: b.length, sim: s.length, first: null };
}

/** Bytes as hex pairs separated by spaces (the monitor's hex view). */
export const hexBytes = (bytes) => Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join(' ');

export class SerialMonitor {
  /** @param {{serial?: object, onLine?, onPartial?, onState?, now?}} o  `serial` navigator.serial (or a mock) */
  // onBytes (Hardware tab, design pico2-hardware-tab.md §7): each chunk of received bytes as it came, for the hex view
  constructor({ serial = globalThis.navigator?.serial ?? null, onLine = () => {}, onPartial = () => {}, onState = () => {}, onBytes = () => {}, now = () => Date.now() } = {}) {
    this.serial = serial;
    this.onLine = onLine; this.onPartial = onPartial; this.onState = onState; this.onBytes = onBytes; this.now = now;
    this.port = null; this.ids = null; this.baud = DEFAULT_BAUD;
    this.reader = null; this.state = 'closed'; // closed | open | waiting | ask
    this.text = ''; this.dropped = 0;
    this.counts = { lines: 0, bytes: 0 }; // since Clear
    this.split = new LineSplitter();
    this.wanted = false; // the student has the monitor connected (reconnect after a re-enumeration)
    this.taps = new Set(); // byte listeners besides onBytes (the REPL client)
    this.stateTaps = new Set();
    if (serial?.addEventListener) {
      // the event is fired at the SerialPort and bubbles to navigator.serial (target: the port) [WEB-021 §4]; mocks give `port`
      const portOf = (e) => e.port ?? (e.target !== serial ? e.target : null);
      serial.addEventListener('connect', (e) => this.#onConnect(portOf(e)));
      serial.addEventListener('disconnect', (e) => this.#onDisconnect(portOf(e)));
    }
  }

  get supported() { return Boolean(this.serial?.requestPort); }
  #set(state, info = {}) { this.state = state; this.onState({ state, ...info }); for (const t of this.stateTaps) { try { t({ state, ...info }); } catch { /* the tap's fault is its own */ } } }
  /** Listen to the state changes (open, closed, waiting, ask) besides onState; returns the function that stops listening. */
  tapState(fn) { this.stateTaps.add(fn); return () => this.stateTaps.delete(fn); }

  /** Choose a port (a user gesture): `pico` filters to a Pico 2's own USB serial port (2E8A:0009 or 2E8A:0005), otherwise every port. */
  async choose({ pico = false } = {}) {
    if (!this.supported) throw new HardwareError('unsupported', 'no Web Serial');
    try { return await this.serial.requestPort(pico ? { filters: [...PICO_USB_FILTERS] } : {}); } catch (e) { throw toHardwareError(e, 'choose port'); }
  }

  /** Open `port` at `baud` (never 1200), DTR on, and start reading. */
  async open(port, baud = DEFAULT_BAUD) {
    if (baud === FORBIDDEN_BAUD || !BAUD_RATES.includes(baud)) throw new HardwareError('not-permitted', `${baud} bit/s is not offered`);
    await this.close({ keepWanted: false });
    try {
      await port.open({ baudRate: baud, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none' });
    } catch (e) { throw toHardwareError(e, 'open port'); }
    try { await port.setSignals?.({ dataTerminalReady: true }); } catch { /* adapters without DTR */ }
    this.port = port; this.ids = portIds(port); this.baud = baud; this.wanted = true;
    OPEN_MONITORS.add(this);
    this.#set('open', { ids: this.ids, baud });
    this.#read(port);
    return this.ids;
  }

  async #read(port) {
    const decoder = new TextDecoder('utf-8', { fatal: false });
    while (port === this.port && port.readable) {
      let reader;
      try { reader = port.readable.getReader(); } catch { break; }
      this.reader = reader;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          this.counts.bytes += value.length;
          try { this.onBytes(value); } catch { /* the view's fault is its own */ }
          for (const t of this.taps) { try { t(value); } catch { /* so is the tap's */ } }
          this.#receive(decoder.decode(value, { stream: true }));
        }
      } catch { /* a read error (device gone, framing): the outer loop sees whether the port is still readable */ } finally {
        try { reader.releaseLock(); } catch { /* released */ }
        this.reader = null;
      }
      if (port !== this.port) return;
      if (!port.readable) break;
    }
  }

  #receive(text) {
    const { lines, partial } = this.split.push(text);
    for (const l of lines) { this.#keep(`${l}\n`); this.counts.lines++; this.onLine(l); }
    this.onPartial(partial);
  }

  #keep(s) {
    this.text += s;
    if (this.text.length > 2 * KEEP_CHARS) { const cut = this.text.length - KEEP_CHARS; this.dropped += cut; this.text = this.text.slice(cut); }
  }

  /** Send one line with the ending `end` (key of LINE_ENDINGS). */
  async send(line, end = 'cr') {
    if (!this.port?.writable) throw new HardwareError('disconnected', 'no port is open');
    const w = this.port.writable.getWriter();
    try { await w.write(new TextEncoder().encode(String(line) + (LINE_ENDINGS[end] ?? '\r'))); } catch (e) { throw toHardwareError(e, 'send'); } finally { w.releaseLock(); }
  }

  /** Send `bytes` (a Uint8Array) as they are: no ending added, no text conversion. */
  async sendBytes(bytes) {
    if (!this.port?.writable) throw new HardwareError('disconnected', 'no port is open');
    const w = this.port.writable.getWriter();
    try { await w.write(bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes)); } catch (e) { throw toHardwareError(e, 'send'); } finally { w.releaseLock(); }
  }

  /** Listen to every chunk of received bytes (besides onBytes); returns the function that stops listening. */
  tap(fn) { this.taps.add(fn); return () => this.taps.delete(fn); }

  async close({ keepWanted = false } = {}) {
    const p = this.port;
    this.port = null;
    OPEN_MONITORS.delete(this);
    if (!keepWanted) this.wanted = false;
    if (!p) return;
    try { await this.reader?.cancel(); } catch { /* gone */ }
    try { await p.close(); } catch { /* gone */ }
    if (!keepWanted) this.#set('closed');
  }

  clear() { this.text = ''; this.dropped = 0; this.split = new LineSplitter(); this.counts = { lines: 0, bytes: 0 }; }

  /** Forget the open (or last) port's permission (S13), where the browser has SerialPort.forget(). */
  async forget() { const p = this.port; await this.close(); await p?.forget?.().catch(() => {}); this.ids = null; }

  async #onDisconnect(port) {
    if (!port || port !== this.port) return;
    await this.close({ keepWanted: true });
    this.#set('waiting', { ids: this.ids });
  }

  async #onConnect(port) {
    if (!this.wanted || this.port || !this.ids || !port) return;
    const granted = (await this.serial.getPorts()).filter((p) => sameIds(portIds(p), this.ids));
    if (granted.length > 1) { this.#set('ask', { ids: this.ids }); return; }
    if (!granted.includes(port) || !sameIds(portIds(port), this.ids)) return;
    try { await this.open(port, this.baud); } catch (e) { this.#set('waiting', { ids: this.ids, error: toHardwareError(e).code }); }
  }
}
