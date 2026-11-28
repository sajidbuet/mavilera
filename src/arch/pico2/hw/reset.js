// reset.js -- restart a running Pico 2 into BOOTSEL through its USB reset interface (pico2 P1-H2; design
// docs/architecture/pico2-p1h2-auto-bootsel.md). A program built with the Pico SDK's USB stdio (pico_stdio_usb with
// pico_usb_reset, MAVILERA's "Output = UART and USB") enumerates as 2E8A:0009 with a vendor interface (class 0xff, subclass
// 0x00, protocol 0x01). A control request to that interface, bRequest 1 (RESET_REQUEST_BOOTSEL), wIndex = its number, wValue 0
// (keep the drive and PICOBOOT), makes the program call the bootrom's reset_usb_boot: the board leaves USB and comes back as
// 2E8A:000F with the same serial number (pico-sdk 079c6f3, src/rp2_common/pico_usb_reset/usb_reset.c). The SDK's handler checks
// bRequest and wIndex only. On Windows, Chrome 158 and Edge 158 refuse the vendor-type form ("transfer error", the program keeps
// running) and deliver the class-type form (the board left 41 ms later; rig, 2026-11-23), so the vendor form is sent first and
// the class form when the board is still there. 1200 bit/s on the serial port is never used (P1-F3 §2.6).
// MicroPython (2E8A:0005; author's decision H2-5, 2026-11-24) has no reset interface: it is reached by Web Serial and restarted
// with machine.bootloader() typed at its REPL (Ctrl-C twice stops a running script, Ctrl-B leaves a raw REPL); the board then
// leaves USB and comes back as 2E8A:000F. Web Serial gives no serial number, so its BOOTSEL device is not matched by serial.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { HardwareError, toHardwareError } from './errors.js';
import { PICO_VID, PID_BOOTSEL, PID_STDIO_USB } from './transport.js';

export const RESET_INTERFACE = Object.freeze({ cls: 0xff, sub: 0x00, proto: 0x01 });
export const RESET_REQUEST_BOOTSEL = 0x01;
export const RESTART_TIMEOUT_MS = 10000;
export const PID_MICROPYTHON = 0x0005;
/** What is typed at MicroPython's REPL: stop the running script, leave a raw REPL, then machine.bootloader(). */
export const MPY_BOOTLOADER = '\x03\x03\x02\rimport machine\rmachine.bootloader()\r';
/** The chooser filter for a running board that can restart itself (2E8A:0009). */
export const RUNNING_FILTER = Object.freeze({ vendorId: PICO_VID, productId: PID_STDIO_USB });

/** The reset interface's number in `device`'s (first) configuration, or null. */
export function resetInterfaceOf(device) {
  const cfg = device.configuration ?? device.configurations?.[0] ?? null;
  for (const itf of cfg?.interfaces ?? []) {
    for (const a of itf.alternates ?? [itf.alternate]) {
      if (a && a.interfaceClass === RESET_INTERFACE.cls && a.interfaceSubclass === RESET_INTERFACE.sub && a.interfaceProtocol === RESET_INTERFACE.proto) return itf.interfaceNumber;
    }
  }
  return null;
}

/**
 * Send RESET_REQUEST_BOOTSEL to a running board. Resolves {form: 'vendor' | 'class'} once the board has left USB (or the
 * request was taken); throws HardwareError 'no-reset' (no reset interface), 'restart-failed' (the board stayed).
 * `gone()` reports whether the device has left the bus; `sleep(ms)`.
 */
export async function requestBootsel(device, { gone = () => false, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const n = resetInterfaceOf(device);
  if (n === null) throw new HardwareError('no-reset', 'the running program has no USB reset interface');
  try {
    if (!device.opened) await device.open();
    if (!device.configuration) await device.selectConfiguration(device.configurations?.[0]?.configurationValue ?? 1);
    await device.claimInterface(n);
  } catch (e) { throw toHardwareError(e, 'open the running program'); }
  for (const requestType of ['vendor', 'class']) {
    try { await device.controlTransferOut({ requestType, recipient: 'interface', request: RESET_REQUEST_BOOTSEL, value: 0, index: n }); }
    catch { /* a transfer error is also what a board that leaves at once gives */ }
    for (let waited = 0; waited < 600 && !gone(); waited += 50) await sleep(50);
    if (gone()) {
      try { await device.releaseInterface(n); } catch { /* left with the board */ }
      try { await device.close(); } catch { /* left with the board */ }
      return { form: requestType };
    }
  }
  try { await device.releaseInterface(n); await device.close(); } catch { /* left or closed */ }
  throw new HardwareError('restart-failed', 'the board did not leave USB after the reset request');
}

/**
 * Wait until a granted BOOTSEL device with `serial` is on the bus (`usb` is navigator.usb). Resolves the device, or null after
 * `timeoutMs` (a BOOTSEL device this site has no permission for is not visible to it).
 */
export async function waitForBootsel(usb, serial, { timeoutMs = RESTART_TIMEOUT_MS, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const t0 = Date.now();
  for (;;) {
    const d = (await usb.getDevices()).find((x) => x.vendorId === PICO_VID && x.productId === PID_BOOTSEL && (!serial || x.serialNumber === serial));
    if (d) return d;
    if (Date.now() - t0 >= timeoutMs) return null;
    await sleep(100);
  }
}

/**
 * Restart a Pico 2 running MicroPython into BOOTSEL: MPY_BOOTLOADER is written to its serial `port`, through `holder` (a
 * SerialMonitor of this page that has the port open) or by opening the port for the moment. Resolves {via}; the caller waits
 * for the BOOTSEL device. A port held by another program gives HardwareError 'busy'.
 */
export async function mpyBootloader(port, { holder = null, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const bytes = Uint8Array.from(MPY_BOOTLOADER, (c) => c.charCodeAt(0));
  if (holder) {
    try { await holder.sendBytes(bytes); } catch (e) { if (toHardwareError(e).code !== 'disconnected') throw toHardwareError(e, 'restart MicroPython'); }
    return { via: 'monitor' };
  }
  try { await port.open({ baudRate: 115200, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none' }); } catch (e) { throw toHardwareError(e, 'open the MicroPython port'); }
  try {
    try { await port.setSignals?.({ dataTerminalReady: true }); } catch { /* without DTR */ }
    const w = port.writable.getWriter();
    try { await w.write(bytes); } finally { try { w.releaseLock(); } catch { /* gone */ } }
    await sleep(300); // the board reads the line before the port closes
  } catch { /* the board may leave while the bytes go out */ } finally { try { await port.close(); } catch { /* left with the board */ } }
  return { via: 'port' };
}
