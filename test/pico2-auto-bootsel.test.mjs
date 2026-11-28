// pico2-auto-bootsel.test.mjs -- P1-H2: Load restarts a running Pico 2 into BOOTSEL through its USB reset interface
// (src/arch/pico2/hw/reset.js, session.js) and loads it, found again by its serial number. A mock running board (2E8A:0009 with
// the Pico SDK's CDC and reset interfaces) leaves the bus on the request and comes back as a BOOTSEL device (2E8A:000F).
// Mock devices only: what a real board does is in docs/hardware/p1-f3-runs/ (HIL-03, the rig).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MockPicobootDevice, MockUsb } from './fixtures/mock-picoboot.mjs';
import { flashArtifact, programOf } from './fixtures/pico2-images.mjs';
import { HardwareSession } from '../src/arch/pico2/hw/session.js';
import { Records, memoryStore } from '../src/arch/pico2/hw/records.js';
import { resetInterfaceOf, requestBootsel, RESET_REQUEST_BOOTSEL } from '../src/arch/pico2/hw/reset.js';
import { MockSerial, MockSerialPort } from './fixtures/mock-serial.mjs';
import { SerialMonitor } from '../src/arch/pico2/hw/serial.js';

for (const k of ['log', 'warn', 'error']) console[k] = () => {};
const FAST = { endpoint: 200, commandStatus: 200, reset: 200 };
const netErr = (m) => Object.assign(new Error(m), { name: 'NetworkError' });

/** A running Pico SDK program with USB stdio: CDC (0, 1) and the reset interface (2), unless `reset` is false. */
class MockRunningPico {
  constructor({ serialNumber = 'BOARD0', mu, refuseVendor = true, leaves = true, bootselGranted = true, reset = true }) {
    Object.assign(this, { vendorId: 0x2e8a, productId: 0x0009, serialNumber, productName: 'Pico', mu, refuseVendor, leaves, bootselGranted });
    const itf = (n, cls, sub, proto) => ({ interfaceNumber: n, alternates: [{ alternateSetting: 0, interfaceClass: cls, interfaceSubclass: sub, interfaceProtocol: proto, endpoints: [] }] });
    this.configurations = [{ configurationValue: 1, interfaces: [itf(0, 0x02, 0x02, 0x00), itf(1, 0x0a, 0x00, 0x00), ...(reset ? [itf(2, 0xff, 0x00, 0x01)] : [])] }];
    this.configuration = null; this.opened = false; this.claimed = new Set(); this.sent = []; this.bootsel = null;
  }
  async open() { if (this.gone) throw netErr('gone'); this.opened = true; }
  async close() { this.opened = false; }
  async selectConfiguration(v) { this.configuration = this.configurations.find((c) => c.configurationValue === v); }
  async claimInterface(n) { this.claimed.add(n); }
  async releaseInterface(n) { this.claimed.delete(n); }
  async controlTransferOut(setup) {
    this.sent.push(setup);
    if (setup.requestType === 'vendor' && this.refuseVendor) throw netErr('A transfer error has occurred.'); // Chrome on Windows (rig)
    if (setup.request === RESET_REQUEST_BOOTSEL && setup.index === 2 && this.leaves) {
      setTimeout(() => {
        this.gone = true; this.onGone?.(this); // leaves the bus ...
        setTimeout(() => { this.bootsel = this.mu.plug(new MockPicobootDevice({ serialNumber: this.serialNumber }), { granted: this.bootselGranted }); }, 20); // ... and comes back in BOOTSEL
      }, 5);
      throw netErr('A transfer error has occurred.'); // the board leaves before the status stage
    }
    return { status: 'ok', bytesWritten: 0 };
  }
}

function world(opts = {}) {
  const mu = new MockUsb();
  const running = mu.plug(new MockRunningPico({ mu, ...opts }), { granted: true });
  const calls = [], phases = [];
  const s = new HardwareSession({ g: { navigator: { usb: mu }, isSecureContext: true }, records: new Records(memoryStore()), timeouts: FAST, restartTimeoutMs: 400 });
  s.attach({ project: () => ({ id: 'p1', name: 'Blink' }), program: () => programOf(flashArtifact()), build: async () => { calls.push('build'); return programOf(flashArtifact()); }, message: () => {} });
  const seen = {};
  s.confirmUi = async (summary) => { calls.push('confirm'); seen.summary = summary; return true; };
  s.on('state', (st) => { if (phases.at(-1) !== st.phase) phases.push(st.phase); });
  const orig = mu.requestDevice.bind(mu);
  mu.requestDevice = (o) => { calls.push('chooser'); return orig(o); };
  return { mu, running, s, calls, phases, seen };
}

test('the reset interface is found by class 0xff, subclass 0, protocol 1', () => {
  const mu = new MockUsb();
  assert.equal(resetInterfaceOf(new MockRunningPico({ mu })), 2);
  assert.equal(resetInterfaceOf(new MockRunningPico({ mu, reset: false })), null);
});

test('Load with a running board: restarted into BOOTSEL (vendor refused, class taken, as Chrome on Windows), found by its serial, written; no chooser', async () => {
  const w = world();
  const r = await w.s.load();
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.deepEqual(w.running.sent.map((x) => [x.requestType, x.recipient, x.request, x.value, x.index]), [['vendor', 'interface', 1, 0, 2], ['class', 'interface', 1, 0, 2]]);
  assert.ok(!w.calls.includes('chooser'), 'both devices already granted: no chooser');
  assert.deepEqual(w.calls, ['build', 'confirm']);
  assert.equal(w.seen.summary.serial, 'BOARD0');
  assert.ok(w.running.bootsel.names().includes('write'), 'the BOOTSEL device with the same serial was written');
  assert.deepEqual(w.phases.slice(0, 3), ['choosing', 'restarting', 'building']);
});

test('a board that takes the vendor form is sent nothing more', async () => {
  const w = world({ refuseVendor: false });
  assert.equal((await w.s.load()).ok, true);
  assert.deepEqual(w.running.sent.map((x) => x.requestType), ['vendor']);
});

test('a running program without the reset interface: "no-reset", nothing built', async () => {
  const w = world({ reset: false });
  const r = await w.s.load();
  assert.equal(r.error.code, 'no-reset');
  assert.deepEqual(w.calls, []);
});

test('a board that does not leave: "restart-failed" after both forms', async () => {
  const w = world({ refuseVendor: false, leaves: false });
  const r = await w.s.load();
  assert.equal(r.error.code, 'restart-failed');
  assert.deepEqual(w.running.sent.map((x) => x.requestType), ['vendor', 'class']);
});

test('the BOOTSEL device not yet granted: the chooser asks for it (activation still there); without activation: "needs-click"', async () => {
  let w = world({ bootselGranted: false });
  let r = await w.s.load();
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.deepEqual(w.calls, ['chooser', 'build', 'confirm']);
  w = world({ bootselGranted: false });
  w.mu.requestDevice = async () => { throw Object.assign(new Error('Must be handling a user gesture to show a permission request.'), { name: 'SecurityError' }); };
  r = await w.s.load();
  assert.equal(r.error.code, 'needs-click');
});

test('requestBootsel alone: the form that worked is reported', async () => {
  const mu = new MockUsb();
  const d = mu.plug(new MockRunningPico({ mu }), { granted: true });
  let gone = false;
  mu.addEventListener('disconnect', (e) => { if (e.device === d) gone = true; });
  assert.deepEqual(await requestBootsel(d, { gone: () => gone }), { form: 'class' });
});

// ---- author's decisions of 2026-11-24: every board action restarts a running board (and, ticked, runs its program again
// afterwards); MicroPython (2E8A:0005) is restarted by machine.bootloader() through its serial port (H2-5) ----

const reboots = (d) => d.names().filter((n) => n === 'reboot2').length;

test('Probe on a running board: restarted, probed, its program started again (ticked); unticked it stays in BOOTSEL', async () => {
  let w = world();
  let r = await w.s.probe();
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.equal(r.resumed, true);
  assert.equal(reboots(w.running.bootsel), 1);
  assert.equal(w.running.bootsel.reboots[0].flags & 0xf, 0, 'REBOOT2 normal: the flash program runs');
  assert.deepEqual(w.phases.slice(0, 4), ['choosing', 'restarting', 'probing', 'starting']);
  w = world();
  w.s.resumeAfterRead = false;
  r = await w.s.probe();
  assert.equal(r.ok, true);
  assert.equal(r.resumed, false);
  assert.equal(reboots(w.running.bootsel), 0, 'stays in BOOTSEL');
});

test('Check and Save flash on a running board restart it and resume; Run restarts it once; a board already in BOOTSEL is not rebooted after a read', async () => {
  let w = world();
  let r = await w.s.check();
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.equal(reboots(w.running.bootsel), 1);
  w = world();
  r = await w.s.readBoardFlash();
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.equal(r.resumed, true);
  w = world();
  r = await w.s.runBoard();
  assert.equal(r.ok, true);
  assert.equal(reboots(w.running.bootsel), 1, 'Run: one REBOOT2 normal, no second one');
  const mu = new MockUsb();
  const boot = mu.plug(new MockPicobootDevice({ serialNumber: 'B1' }), { granted: true });
  const s = new HardwareSession({ g: { navigator: { usb: mu }, isSecureContext: true }, records: new Records(memoryStore()), timeouts: FAST });
  s.attach({ project: () => null, program: () => null, build: async () => null, message: () => {} });
  r = await s.probe();
  assert.equal(r.ok, true);
  assert.equal(reboots(boot), 0, 'a board found in BOOTSEL stays there');
});

test('Check with a program that cannot be loaded stops before a running board is restarted', async () => {
  const w = world();
  w.s.attach({ project: () => null, program: () => null, build: async () => null, message: () => {} });
  const r = await w.s.check();
  assert.equal(r.error.code, 'not-bootable');
  assert.deepEqual(w.running.sent, []);
});

/** A Pico 2 running MicroPython: its serial port; machine.bootloader() makes it leave and come back as a BOOTSEL device. */
class MpyPort extends MockSerialPort {
  constructor({ mu, bootselGranted = true, obeys = true }) { super({ usbProductId: 0x0005 }); Object.assign(this, { mu, bootselGranted, obeys }); }
  async open(o) {
    await super.open(o);
    this.writable = new WritableStream({ write: (chunk) => {
      this.written.push(new Uint8Array(chunk));
      if (this.obeys && this.sent().includes('machine.bootloader()') && !this.bootsel) {
        this.bootsel = true;
        setTimeout(() => { this.unplug(); this.bootsel = this.mu.plug(new MockPicobootDevice({ serialNumber: 'MPY0' }), { granted: this.bootselGranted }); }, 5);
      }
    } });
  }
}

function mpyWorld({ portGranted = true, ...o } = {}) {
  const mu = new MockUsb(), ms = new MockSerial();
  const port = ms.add(new MpyPort({ mu, ...o }), { granted: portGranted });
  const calls = [];
  const s = new HardwareSession({ g: { navigator: { usb: mu, serial: ms }, isSecureContext: true }, records: new Records(memoryStore()), timeouts: FAST, restartTimeoutMs: 400 });
  s.attach({ project: () => ({ id: 'p1', name: 'Blink' }), program: () => programOf(flashArtifact()), build: async () => programOf(flashArtifact()), message: () => {} });
  const seen = {};
  s.confirmUi = async (summary) => { calls.push('confirm'); seen.summary = summary; return true; };
  return { mu, ms, port, s, calls, seen };
}

test('MicroPython (granted port): Load types machine.bootloader(), finds the BOOTSEL board, says it replaces MicroPython, writes', async () => {
  const w = mpyWorld();
  const r = await w.s.load();
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.match(w.port.sent(), /^\x03\x03\x02\rimport machine\rmachine\.bootloader\(\)\r$/);
  assert.equal(w.port.opened, null, 'the port was closed again');
  assert.equal(w.seen.summary.fromMicroPython, true);
  assert.ok(w.port.bootsel.names().includes('write'));
});

test('MicroPython without permission: the USB list finds nothing, the serial port list (2E8A:0005) is asked; closed: no Pico 2 chosen', async () => {
  let w = mpyWorld({ portGranted: false });
  let r = await w.s.load();
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.deepEqual(w.ms.requests, [{ filters: [{ usbVendorId: 0x2e8a, usbProductId: 0x0005 }] }]);
  w = mpyWorld({ portGranted: false });
  w.ms.choose = () => null;
  r = await w.s.load();
  assert.equal(r.error.code, 'denied');
  w = mpyWorld({ portGranted: false });
  w.ms.requestPort = async () => { throw Object.assign(new Error('Must be handling a user gesture to show a permission request.'), { name: 'SecurityError' }); };
  r = await w.s.load();
  assert.equal(r.error.code, 'mpy-needs-click');
  // the next click opens the serial port list first, without the USB list whose closing used up the activation (rig T27)
  let usbAsked = 0;
  const usbReq = w.mu.requestDevice.bind(w.mu);
  w.mu.requestDevice = async (o) => { usbAsked++; return usbReq(o); };
  delete w.ms.requestPort;
  r = await w.s.load();
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.equal(usbAsked, 0, 'the USB list was not opened before the serial port list');
  assert.match(w.port.sent(), /machine\.bootloader\(\)/);
});

test('MicroPython that does not restart: "restart-failed"; a port held open by a monitor of the page is written through it', async () => {
  let w = mpyWorld({ obeys: false });
  w.mu.requestDevice = async () => { throw Object.assign(new Error('No device selected.'), { name: 'NotFoundError' }); };
  let r = await w.s.load();
  assert.equal(r.error.code, 'restart-failed');
  w = mpyWorld();
  const mon = new SerialMonitor({ serial: w.ms });
  await mon.open(w.port);
  r = await w.s.load();
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.match(w.port.sent(), /machine\.bootloader\(\)/);
});
