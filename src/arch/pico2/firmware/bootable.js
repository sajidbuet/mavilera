// bootable.js -- the board segment and the RAM image of a program written in MAVILERA (P1-H3 step 2; ADR-0013 §1-§3, research
// R-USB-02 §8.1). A MAVILERA program is linked at 0x20000000 (.text) and 0x20040000 (.data), has no IMAGE_DEF and assumes the chip-
// reset state. To load it on a Pico 2 the builder keeps every program address and adds a BOARD SEGMENT after the program's .text,
// aligned to 256 bytes:
//   board + 0x00   the end handler: interrupts off, then `wfi` forever (the program PARKS; pins and peripherals stay as they were)
//   board + 0x10   the board entry code, run before `_start` on the board: interrupts off, mie = 0, the Hazard3 interrupt-enable
//                  windows cleared, mtvec = the end handler, the crystal on, clk_ref from it with CLK_REF_DIV = 1, clk_sys from
//                  clk_ref undivided, PLL_SYS, PLL_USB and the user peripheral blocks put into reset, sp = the top of the SRAM,
//                  then a jump to `_start`
//   after it       the block loop (RAM form): one block with an IMAGE_DEF (EXE, RISC-V, RP2350) and an ENTRY_POINT whose pc is the
//                  board entry code and whose sp is 0x20082000 [RP-001 §5.9.3.4, §5.9.5.2]
// The simulator still starts at `_start` in the chip-reset state (ADR-0008, ADR-0013 §4); the board segment is loaded but not run in
// a normal run. The image passes the strict validator (firmware/validate.js) like an imported one, so it can be loaded, downloaded
// as a RAM UF2 and read back by the same code.
// Step 4 (ADR-0013 decisions 3 and 6): the seven templates with a start-up and MAVILERA C's `_start` write CLK_REF_DIV = 1 and put
// each block into reset before releasing it; timer-irq.s puts back its saved mtvec; a board image notes every write of zero to mtvec
// (mtvecZeroWrites).
// NOT VERIFIED: nothing here has run on a Pico 2. What the bootrom leaves in the clocks, resets, mtvec, mstatus and the interrupt
// enables at entry is partly undocumented (R-USB-02 §3.3, §7); the entry code assumes the worst and sets what it needs. Checks
// B1-B6 of R-USB-02 §8.3 need a board.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { assemble, TEXT_BASE, DATA_BASE, STACK_TOP } from '../language.js';
import { validatePages, PAGE, FLASH_BASE } from './validate.js';
import { PICO2_STRINGS as S } from '../strings.js';

export const BOARD_ALIGN = 256;
export const END_HANDLER_SIZE = 16;
export const ENTRY_OFFSET = 0x10;

// the RESETS bits (RP-001 §7.5, RESETS: Reset register) of the PLLs and of every block a program may use; the bootrom may have left
// some of them out of reset. QSPI pads and IO, SYSCFG, SYSINFO, TBMAN, BUSCTRL, JTAG, SHA256 and TRNG are left alone.
const RESET_BIT = Object.freeze({ ADC: 0, DMA: 2, HSTX: 3, I2C0: 4, I2C1: 5, IO_BANK0: 6, PADS_BANK0: 9, PIO0: 11, PIO1: 12, PIO2: 13,
  PLL_SYS: 14, PLL_USB: 15, PWM: 16, SPI0: 18, SPI1: 19, TIMER0: 23, TIMER1: 24, UART0: 26, UART1: 27, USBCTRL: 28 });
export const RESET_MASK = Object.values(RESET_BIT).reduce((m, b) => (m | (1 << b)) >>> 0, 0);

const hex = (n) => `0x${(n >>> 0).toString(16)}`;

/** The assembly of the end handler (exactly END_HANDLER_SIZE bytes: padded with nops). */
const END_HANDLER = [
  '        csrci   mstatus, 8              # MIE off',
  'park:   wfi',
  '        j       park',
  '        nop',
].join('\n');

/** The assembly of the board entry code for a program whose `_start` is at `start`; `end` is the end handler's address. */
function entrySource(start, end) {
  return [
    '        csrci   mstatus, 8              # interrupts off (mstatus.MIE)',
    '        csrw    mie, zero               # no interrupt source enabled',
    ...[0, 1, 2, 3].flatMap((w) => [`        li      t0, ${w}`, '        csrw    0xbe0, t0               # meiea window ' + w + ' := 0 (data in bits 31:16)']),
    `        li      t0, ${hex(end)}`,
    '        csrw    mtvec, t0               # a trap (ebreak) goes to the end handler',
    `        li      sp, ${hex(STACK_TOP)}`,
    '        li      t0, 0x40048000          # XOSC',
    '        li      t1, 47',
    '        sw      t1, 12(t0)              # STARTUP: about 1 ms',
    '        li      t1, 0x00fabaa0',
    '        sw      t1, 0(t0)               # CTRL: ENABLE, 1-15 MHz',
    'xosc:   lw      t1, 4(t0)',
    '        bgez    t1, xosc                # wait for STATUS.STABLE (bit 31)',
    '        li      t0, 0x40010000          # CLOCKS',
    '        li      t1, 2',
    '        sw      t1, 0x30(t0)            # CLK_REF_CTRL: clk_ref from the crystal',
    'ref:    lw      t1, 0x38(t0)',
    '        andi    t1, t1, 4',
    '        beqz    t1, ref',
    '        li      t1, 0x10000',
    '        sw      t1, 0x34(t0)            # CLK_REF_DIV = 1 (the bootrom raises it)',
    '        li      t1, 0x10000',
    '        sw      t1, 0x40(t0)            # CLK_SYS_DIV = 1',
    '        li      t1, 0x40',
    '        sw      t1, 0x3c(t0)            # CLK_SYS_CTRL: clk_sys from clk_ref',
    'sys:    lw      t1, 0x44(t0)',
    '        andi    t1, t1, 1',
    '        beqz    t1, sys',
    '        li      t0, 0x40022000          # RESETS, set alias',
    `        li      t1, ${hex(RESET_MASK)}`,
    '        sw      t1, 0(t0)               # PLLs and the user peripheral blocks into reset',
    `        li      t0, ${hex(start)}`,
    '        jr      t0                      # the program\'s own start-up',
  ].join('\n');
}

/** Assemble `text` at the assembler's own origin and return its bytes (position independent: no label outside, only constants). */
function bytesOf(text, what) {
  const p = assemble([{ name: `${what}.s`, text }], {});
  if (!p.ok) throw new Error(`${what}: ${p.diagnostics[0]?.message}`);
  return p.segments.find((s) => s.executable).bytes;
}

const words = (list) => { const b = new Uint8Array(list.length * 4); const dv = new DataView(b.buffer); list.forEach((w, i) => dv.setUint32(i * 4, w >>> 0, true)); return b; };

/** The block loop of the RAM form: an IMAGE_DEF (EXE, RISC-V, RP2350) with an ENTRY_POINT, closed on itself. */
export function ramBlock(entry, sp = STACK_TOP) {
  return words([0xffffded3, 0x11010142, 0x00000344, entry, sp, 0x000004ff, 0, 0xab123579]);
}

/**
 * P1-H3 step 4 (ADR-0013 decision 6): the addresses of the instructions in `bytes` (code at `base`) that write zero to mtvec, i.e.
 * `csrw mtvec, zero` (CSRRW with rs1 = x0) and `csrwi mtvec, 0` (CSRRWI with uimm = 0). In the simulator that ends the program at the
 * next ebreak; on a board the trap then goes to address 0, not to the end handler. The scan follows the instruction lengths (a
 * 16-bit compressed instruction is skipped), as the assembler lays the code out.
 */
export function mtvecZeroWrites(bytes, base) {
  const out = [];
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i + 2 <= bytes.length;) {
    const lo = dv.getUint16(i, true);
    if ((lo & 3) !== 3) { i += 2; continue; }
    if (i + 4 > bytes.length) break;
    const w = dv.getUint32(i, true);
    const funct3 = (w >>> 12) & 7, rs1 = (w >>> 15) & 31, csr = w >>> 20;
    if ((w & 0x7f) === 0x73 && csr === 0x305 && (funct3 === 1 || funct3 === 5) && rs1 === 0) out.push((base + i) >>> 0);
    i += 4;
  }
  return out;
}

/** Round `n` up to a multiple of `a`. */
const up = (n, a) => Math.ceil(n / a) * a;

/**
 * The board segment for a program whose text ends at `textEnd` and whose `_start` is at `start`.
 * @returns {{base: number, end: number, entry: number, block: number, bytes: Uint8Array}}
 */
export function boardSegment(textEnd, start) {
  const base = up(textEnd, BOARD_ALIGN);
  const handler = new Uint8Array(END_HANDLER_SIZE); handler.set(bytesOf(END_HANDLER, 'end-handler').subarray(0, END_HANDLER_SIZE));
  const entry = bytesOf(entrySource(start, base), 'board-entry');
  const entryAt = base + ENTRY_OFFSET;
  const blockAt = up(entryAt + entry.length, 4);
  const block = ramBlock(entryAt);
  const bytes = new Uint8Array(blockAt + block.length - base);
  bytes.set(handler, 0); bytes.set(entry, ENTRY_OFFSET); bytes.set(block, blockAt - base);
  return { base, end: base + bytes.length, entry: entryAt, endHandler: base, block: blockAt, bytes };
}

/** 256-byte pages (a Map address -> bytes) holding `chunks` [{address, bytes}]. */
function pagesOf(chunks) {
  const pages = new Map();
  for (const c of chunks) for (let i = 0; i < c.bytes.length; i++) {
    const a = c.address + i, pa = a - (a % PAGE);
    if (!pages.has(pa)) pages.set(pa, new Uint8Array(PAGE));
    pages.get(pa)[a - pa] = c.bytes[i];
  }
  return pages;
}

/** The IMAGE_DEF block of the packaged (flash) form: IMAGE_TYPE, ENTRY_POINT and an absolute LOAD_MAP, closed on itself. */
export function flashBlock(entry, ranges, sp = STACK_TOP) {
  const n = ranges.length, mapWords = 1 + 3 * n, items = 1 + 3 + mapWords;
  return words([0xffffded3, 0x11010142, 0x00000344, entry, sp,
    (0x80000000 | (n << 24) | (mapWords << 8) | 0x06) >>> 0, ...ranges.flatMap((r) => [r.storage, r.runtime, r.runtime + r.size]),
    0x000000ff | (items << 8), 0, 0xab123579]);
}

/** Where the packaged form keeps its payload: the first range right after the first flash page of the block. */
export const PAYLOAD_AT = FLASH_BASE + 0x100;

/**
 * The image of an assembled program for a board (ADR-0013 §1, §2; R-USB-02 §8.1), through the strict validator.
 *   form 'ram'   (the "R artifact"): its segments at their own addresses plus the board segment, block loop included.
 *   form 'flash' (the "P artifact", a packaged binary): the block at 0x10000000 (IMAGE_DEF, ENTRY_POINT = the board entry code,
 *                an absolute LOAD_MAP) and the same SRAM contents as the payload from 0x10000100: the code with the board segment
 *                (to 0x20000000) and the data (to 0x20040000); the bootrom copies them into the SRAM and enters the image
 *                [RP-001 §5.1.10, §5.10.3]. Sizes are rounded up to words (erratum RP2350-E25). Code still runs from the SRAM.
 * @returns {{ok: true, artifact: import('./validate.js').FirmwareArtifact, board: object, notes: object[], form: string} | {ok: false, code: string, message: string}}
 */
export function bootable(program, { form = 'ram' } = {}) {
  const text = program?.segments?.find((s) => s.executable && s.address === TEXT_BASE);
  if (!program?.ok || program.imported || !text) return { ok: false, code: 'notBuilt', message: S.boot.notBuilt };
  const start = program.entry >>> 0;
  let seg;
  try { seg = boardSegment(TEXT_BASE + text.bytes.length, start); } catch (e) { return { ok: false, code: 'boardFailed', message: S.boot.boardFailed(e.message) }; }
  if (seg.end > DATA_BASE) return { ok: false, code: 'tooLong', message: S.boot.tooLong(seg.end - TEXT_BASE - text.bytes.length, DATA_BASE - TEXT_BASE) };
  const chunks = [...program.segments.map((s) => ({ address: s.address, bytes: s.bytes })), { address: seg.base, bytes: seg.bytes }];
  let pages;
  if (form === 'flash') {
    // the SRAM contents as two payload ranges: code + board segment, and the data (if any)
    const code = new Uint8Array(seg.end - TEXT_BASE);
    code.set(text.bytes, 0); code.set(seg.bytes, seg.base - TEXT_BASE);
    const data = program.segments.find((s) => s.address === DATA_BASE);
    const ranges = [{ bytes: code, runtime: TEXT_BASE }];
    if (data) { const d = new Uint8Array(up(data.bytes.length, 4)); d.set(data.bytes); ranges.push({ bytes: d, runtime: DATA_BASE }); }
    let at = PAYLOAD_AT;
    for (const r of ranges) { r.storage = at; r.size = r.bytes.length; at = up(at + r.size, BOARD_ALIGN); }
    pages = pagesOf([{ address: FLASH_BASE, bytes: flashBlock(seg.entry, ranges) }, ...ranges.map((r) => ({ address: r.storage, bytes: r.bytes }))]);
  } else if (form === 'ram') pages = pagesOf(chunks);
  else return { ok: false, code: 'badForm', message: S.boot.refused(String(form)) };
  const v = validatePages(pages);
  if (!v.ok) return { ok: false, code: v.errors[0].code, message: S.boot.refused(v.errors[0].message) };
  // step 4 (ADR-0013 decision 6): a program that writes zero to mtvec does not end on a board as it does in the simulator
  const zero = mtvecZeroWrites(text.bytes, TEXT_BASE);
  const notes = zero.length ? [{ code: 'mtvecZero', warning: true, message: S.boot.mtvecZero(zero.map((a) => hex(a))) }, ...v.notes] : v.notes;
  return { ok: true, artifact: v.artifact, board: seg, notes, form };
}