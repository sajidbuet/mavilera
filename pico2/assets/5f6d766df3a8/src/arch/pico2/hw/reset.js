// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { HardwareError, toHardwareError } from './errors.js';
import { PICO_VID, PID_BOOTSEL, PID_STDIO_USB } from './transport.js';
export const RESET_INTERFACE = Object.freeze({ cls: 0xff, sub: 0x00, proto: 0x01 });
export const RESET_REQUEST_BOOTSEL = 0x01;
export const RESTART_TIMEOUT_MS = 10000;
export const PID_MICROPYTHON = 0x0005;
export const MPY_BOOTLOADER = '\x03\x03\x02\rimport machine\rmachine.bootloader()\r';
export const RUNNING_FILTER = Object.freeze({ vendorId: PICO_VID, productId: PID_STDIO_USB });
export function resetInterfaceOf(device) {
 const cfg = device.configuration ?? device.configurations?.[0] ?? null;
 for (const itf of cfg?.interfaces ?? []) {
 for (const a of itf.alternates ?? [itf.alternate]) {
 if (a && a.interfaceClass === RESET_INTERFACE.cls && a.interfaceSubclass === RESET_INTERFACE.sub && a.interfaceProtocol === RESET_INTERFACE.proto) return itf.interfaceNumber;
 }
 }
 return null;
}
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
 catch { }
 for (let waited = 0; waited < 600 && !gone(); waited += 50) await sleep(50);
 if (gone()) {
 try { await device.releaseInterface(n); } catch { }
 try { await device.close(); } catch { }
 return { form: requestType };
 }
 }
 try { await device.releaseInterface(n); await device.close(); } catch { }
 throw new HardwareError('restart-failed', 'the board did not leave USB after the reset request');
}
export async function waitForBootsel(usb, serial, { timeoutMs = RESTART_TIMEOUT_MS, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
 const t0 = Date.now();
 for (;;) {
 const d = (await usb.getDevices()).find((x) => x.vendorId === PICO_VID && x.productId === PID_BOOTSEL && (!serial || x.serialNumber === serial));
 if (d) return d;
 if (Date.now() - t0 >= timeoutMs) return null;
 await sleep(100);
 }
}
export async function mpyBootloader(port, { holder = null, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
 const bytes = Uint8Array.from(MPY_BOOTLOADER, (c) => c.charCodeAt(0));
 if (holder) {
 try { await holder.sendBytes(bytes); } catch (e) { if (toHardwareError(e).code !== 'disconnected') throw toHardwareError(e, 'restart MicroPython'); }
 return { via: 'monitor' };
 }
 try { await port.open({ baudRate: 115200, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none' }); } catch (e) { throw toHardwareError(e, 'open the MicroPython port'); }
 try {
 try { await port.setSignals?.({ dataTerminalReady: true }); } catch { }
 const w = port.writable.getWriter();
 try { await w.write(bytes); } finally { try { w.releaseLock(); } catch { } }
 await sleep(300);
 } catch { } finally { try { await port.close(); } catch { } }
 return { via: 'port' };
}
