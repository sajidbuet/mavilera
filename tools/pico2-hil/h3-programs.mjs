// h3-programs.mjs -- programs and images for the pico2 P1-H3 board checks B1-B6 (R-USB-02 §8.3) on the book rig (run.mjs).
// The rig's Pico 2 W has no GP25 LED (its LED is on the wireless chip) and the tester watches GP15 and UART0 TX (GP0), so the
// programs here keep the templates' own start-up (blink.s and hello-uart.s, content/pico2/templates) word for word and only
// move the blink to GP15, print a line per change and choose how they end. The images are made by MAVILERA's own code
// (firmware/bootable.js, uf2.js), as the page makes them; the entry-state probe of B3 is the one image whose ENTRY_POINT is
// patched to the program's `_start`, so that it reads what the bootrom left, before any board entry code.
//
//   node tools/pico2-hil/h3-programs.mjs <out-folder>     writes every image the checks use (also done by run.mjs itself)
//
// Development only. Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { descriptor } from '../../src/arch/pico2/index.js';
import { bootable } from '../../src/arch/pico2/firmware/bootable.js';
import { artifactToUf2 } from '../../src/arch/pico2/firmware/uf2.js';

const hex = (n) => `0x${(n >>> 0).toString(16)}`;

/** The start-up of hello-uart.s with blink.s's TIMER0 tick added (both templates' code; the RESETS mask is their union). */
const STARTUP = `
_start: li      t0, 0x40048000          # XOSC
        li      t1, 47
        sw      t1, 12(t0)              # STARTUP: about 1 ms
        li      t1, 0x00fabaa0
        sw      t1, 0(t0)               # CTRL: ENABLE, 1-15 MHz
xosc:   lw      t1, 4(t0)
        bgez    t1, xosc                # wait for STATUS.STABLE (bit 31)
        li      t0, 0x40010000          # CLOCKS
        li      t1, 2
        sw      t1, 0x30(t0)            # CLK_REF_CTRL: clk_ref from the crystal
ref:    lw      t1, 0x38(t0)
        andi    t1, t1, 4
        beqz    t1, ref
        li      t1, 0x10000
        sw      t1, 0x34(t0)            # CLK_REF_DIV: divide by 1
        li      t1, CLK_SYS_DIV
        sw      t1, 0x40(t0)            # CLK_SYS_DIV: the chosen clk_sys
        li      t1, 0x40
        sw      t1, 0x3c(t0)            # CLK_SYS_CTRL: clk_sys from clk_ref
sys:    lw      t1, 0x44(t0)
        andi    t1, t1, 1
        beqz    t1, sys
        li      t1, 0x800
        sw      t1, 0x48(t0)            # CLK_PERI_CTRL: ENABLE; clk_peri from clk_sys
        li      t0, 0x40022000          # RESETS, set alias
        li      t1, 0x04800240          # bits 26 UART0, 23 TIMER0, 9 PADS_BANK0, 6 IO_BANK0
        sw      t1, 0(t0)               # into reset first
        li      t0, 0x40023000          # RESETS, clear alias
        sw      t1, 0(t0)               # out of reset
        li      t0, 0x40020000
done:   lw      t2, 8(t0)               # RESET_DONE
        and     t2, t2, t1
        bne     t2, t1, done
        li      t0, 0x40108000          # TICKS
        li      t1, TICK_CYCLES
        sw      t1, 0x1c(t0)            # TIMER0_CYCLES: 1 us ticks
        li      t1, 1
        sw      t1, 0x18(t0)            # TIMER0_CTRL: ENABLE
        li      t0, 0x40070000          # UART0
        li      t1, UART_IBRD
        sw      t1, 0x24(t0)
        li      t1, UART_FBRD
        sw      t1, 0x28(t0)
        li      t1, 0x70
        sw      t1, 0x2c(t0)            # UARTLCR_H: 8 data bits, FIFOs on
        li      t1, 0x301
        sw      t1, 0x30(t0)            # UARTCR: UARTEN, TXE, RXE
        li      t0, 0x40028000          # IO_BANK0
        li      t1, 2
        sw      t1, 4(t0)               # GPIO0_CTRL: UART0 TX
        li      t1, 5
        sw      t1, 0x7c(t0)            # GPIO15_CTRL: SIO
        li      t0, 0x4003b000          # PADS_BANK0, clear alias
        li      t1, 0x100
        sw      t1, 4(t0)               # GPIO0: clear ISO
        li      t1, 0x180
        sw      t1, 0x40(t0)            # GPIO15: clear ISO and OD
`;

const ROUTINES = `
# puts(a0): the bytes of a string up to its zero byte
puts:   li      t0, 0x40070000
next:   lbu     t1, 0(a0)
        beqz    t1, sent
full:   lw      t2, 0x18(t0)
        andi    t2, t2, 0x20
        bnez    t2, full
        sw      t1, 0(t0)
        addi    a0, a0, 1
        j       next
sent:   ret
# puthex(a0): eight hex digits
puthex: li      t0, 0x40070000
        li      t3, 8
ph:     srli    t4, a0, 28
        slli    a0, a0, 4
        li      t5, 10
        blt     t4, t5, dig
        addi    t4, t4, 39
dig:    addi    t4, t4, 48
phw:    lw      t2, 0x18(t0)
        andi    t2, t2, 0x20
        bnez    t2, phw
        sw      t4, 0(t0)
        addi    t3, t3, -1
        bnez    t3, ph
        ret
# wait(a0): a0 microseconds of TIMER0
wait:   li      t0, 0x400b0028
        lw      t1, 0(t0)
poll:   lw      t2, 0(t0)
        sub     t2, t2, t1
        bltu    t2, a0, poll
        ret
`;

/**
 * GP15 changes every `half` us and a line "<tag> n" goes out per change (n counts from 0, in hex). `end`: 'loop' (for ever),
 * 'ebreak', 'illegal' (an all-zero instruction word) or 'stuck' (a loop with nothing to see) after `count` changes, each
 * announced by the line "<tag> end".
 */
export function blinkUart({ tag, half = 100000, end = 'loop', count = 10 }) {
  const tail = end === 'loop' ? '        j       blink' : [
    '        addi    s2, s2, -1',
    '        bnez    s2, blink',
    '        la      a0, msgend',
    '        call    puts',
    'drain:  lw      t2, 0x18(t0)            # UARTFR: until TXFE (bit 7) and not BUSY (bit 3)',
    '        andi    t2, t2, 0x88',
    '        li      t1, 0x80',
    '        bne     t2, t1, drain',
    end === 'ebreak' ? '        ebreak' : end === 'illegal' ? '        .word   0x00000000              # not an instruction' : 'stuck:  j       stuck',
    '        j       drain',
  ].join('\n');
  return `# ${tag}: P1-H3 board check program (tools/pico2-hil/h3-programs.mjs)
        .text${STARTUP}
        li      s0, 0xd0000000          # SIO
        li      s1, 0x8000              # 1 << 15
        sw      s1, 0x38(s0)            # GPIO_OE_SET: GP15 drives
        li      s2, ${count}
        li      s3, 0
blink:  sw      s1, 0x28(s0)            # GPIO_OUT_XOR: change GP15
        la      a0, msg
        call    puts
        mv      a0, s3
        call    puthex
        la      a0, nl
        call    puts
        addi    s3, s3, 1
        li      a0, ${half}
        call    wait
${tail}
${ROUTINES}
        .data
msg:    .asciz  "${tag} "
nl:     .asciz  "\\n"
msgend: .asciz  "${tag} end\\n"
`;
}

/** The registers the B3 probe reads at entry, before anything else: [name, how]. */
export const PROBE_REGS = [
  ['mtvec', 'csrr    s0, mtvec'], ['mstatus', 'csrr    s1, mstatus'], ['mie', 'csrr    s2, mie'],
  ['CLK_REF_CTRL', 'lw      s3, 0x30(t0)'], ['CLK_REF_DIV', 'lw      s4, 0x34(t0)'], ['CLK_SYS_CTRL', 'lw      s5, 0x3c(t0)'],
  ['CLK_SYS_DIV', 'lw      s6, 0x40(t0)'], ['CLK_PERI_CTRL', 'lw      s7, 0x48(t0)'], ['RESET', 'lw      s8, 0(t1)'],
  ['RESET_DONE', 'lw      s9, 8(t1)'], ['WATCHDOG_CTRL', 'lw      s10, 0(t2)'], ['XOSC_STATUS', 'lw      s11, 4(t3)'],
];

/** B3: reads PROBE_REGS first, then starts the chip as the templates do and prints them about once a second, for ever. */
export function probe(tag) {
  const print = PROBE_REGS.flatMap(([n], i) => [`        la      a0, n${i}`, '        call    puts', `        mv      a0, s${i}`, '        call    puthex', '        la      a0, nl', '        call    puts']);
  return `# ${tag}: P1-H3 B3 entry-state probe (tools/pico2-hil/h3-programs.mjs)
        .text
_start: li      t0, 0x40010000          # CLOCKS (no store before the reads)
        li      t1, 0x40020000          # RESETS
        li      t2, 0x400d8000          # WATCHDOG
        li      t3, 0x40048000          # XOSC
${PROBE_REGS.map(([, how]) => `        ${how}`).join('\n')}
        j       boot
${STARTUP.replace('_start:', 'boot:  ')}
again:  la      a0, head
        call    puts
${print.join('\n')}
        li      a0, 1000000
        call    wait
        j       again
${ROUTINES}
        .data
head:   .asciz  "${tag}\\n"
nl:     .asciz  "\\n"
${PROBE_REGS.map(([n], i) => `n${i}:     .asciz  "${n}="`).join('\n')}
`;
}

/** Assemble as the page does (Lite and Full: the pico2 language, the chosen clock). */
export function assemble(text, clock = '4', name = 'program.s') {
  const p = descriptor.language.assemble([{ name, text }], { profile: 'hazard3', options: { clock } });
  if (!p.ok) throw new Error(`${name}: ${JSON.stringify(p.diagnostics.slice(0, 3))}`);
  return p;
}

/**
 * The board image of a program in `form` ('ram' | 'flash'), as bootable() makes it. `entryAtStart`: the IMAGE_DEF's ENTRY_POINT
 * patched to the program's own `_start` label... (B3: no board entry code before it). Returns {uf2, bytes, notes, entry, block}.
 */
export function image(program, form, { entryAtStart = false } = {}) {
  const b = bootable(program, { form });
  if (!b.ok) throw new Error(`bootable: ${b.code} ${b.message}`);
  let entry = b.board.entry;
  if (entryAtStart) {
    const at = (form === 'ram' ? b.board.block : 0x10000000) + 12; // the ENTRY_POINT item's pc word (ramBlock / flashBlock)
    const pg = b.artifact.pages.find((p) => p.address <= at && at < p.address + p.bytes.length);
    const dv = new DataView(pg.bytes.buffer, pg.bytes.byteOffset, pg.bytes.byteLength);
    if (dv.getUint32(at - pg.address, true) !== b.board.entry) throw new Error('ENTRY_POINT not where expected');
    entry = program.entry >>> 0;
    dv.setUint32(at - pg.address, entry, true);
  }
  const uf2 = artifactToUf2(b.artifact);
  return { uf2, notes: b.notes.map((n) => n.code), entry: hex(entry), boardEntry: hex(b.board.entry), endHandler: hex(b.board.endHandler), form };
}

/** Every image the checks use, written to `dir` (file name -> facts). */
export function writeAll(dir) {
  mkdirSync(dir, { recursive: true });
  const out = {};
  const put = (name, text, form, clock = '4', opt = {}) => {
    writeFileSync(join(dir, name.replace(/\.uf2$/, '.s')), text);
    const im = image(assemble(text, clock, name.replace(/\.uf2$/, '.s')), form, opt);
    writeFileSync(join(dir, name), im.uf2);
    out[name] = { ...im, uf2: undefined, bytes: im.uf2.length, clock };
  };
  put('h3-b1-ram.uf2', blinkUart({ tag: 'b1-ram', half: 150000 }), 'ram');
  put('h3-b2-ram.uf2', blinkUart({ tag: 'b2-ram', half: 250000 }), 'ram');
  put('h3-b2-flash.uf2', blinkUart({ tag: 'b2-flash', half: 350000 }), 'flash');
  put('h3-b3-ram.uf2', probe('b3-probe-ram'), 'ram', '4', { entryAtStart: true });
  put('h3-b3-flash.uf2', probe('b3-probe-flash'), 'flash', '4', { entryAtStart: true });
  for (const c of ['1', '4', '12']) put(`h3-b5-${c}mhz.uf2`, blinkUart({ tag: `b5-${c}mhz`, half: 100000 }), 'ram', c);
  put('h3-b6-ebreak.uf2', blinkUart({ tag: 'b6-ebreak', half: 50000, end: 'ebreak', count: 6 }), 'ram');
  put('h3-b6-illegal.uf2', blinkUart({ tag: 'b6-illegal', half: 50000, end: 'illegal', count: 6 }), 'ram');
  put('h3-b6-stuck-flash.uf2', blinkUart({ tag: 'b6-stuck', half: 50000, end: 'stuck', count: 6 }), 'flash');
  writeFileSync(join(dir, 'images.json'), `${JSON.stringify(out, null, 1)}\n`);
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const r = writeAll(process.argv[2] ?? 'C:/pico/mavilera-hil/h3');
  for (const [k, v] of Object.entries(r)) console.log(k, v.form, v.clock, v.entry, v.bytes, v.notes.join(',') || '-');
}
