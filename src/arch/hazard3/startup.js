// startup.js -- the Hazard3 module's start-up (HDL Design Studio DS-7, decisions F10 and G3 of 2026-11-26): the file the module's assembler
// places before the student's files (index.js assemble), shown read-only in the listing as startup.s. At 0 it sets sp, mtvec and mscratch
// and continues into the program (a jump to _start or main when the program defines one, as the assembler's entry rule); its trap handler
// serves ecall a7 = 64 and 93 through CONSOLE and EXIT. The text is a module, not a content file, so that assembling stays synchronous.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

export const STARTUP_NAME = 'startup.s';

/** The start-up; `entry` (a label of the program, or null) is where it continues. */
export const startupSource = (entry) => `# startup.s -- the Hazard3 module's start-up, placed before your files (read-only).
# At reset Hazard3 starts at address 0 with every register 0 and mtvec = 0xffff0000 (STOP). This code sets
# the stack pointer and the trap vector, then continues at _start or main if your program defines one,
# else at your program's first instruction.
# The trap handler serves two environment calls through the system's CONSOLE and EXIT registers:
#   ecall a7 = 64  write(a0 = 1 or 2, a1 = buffer, a2 = length): the bytes go to CONSOLE; a0 = length
#   ecall a7 = 93  exit(a0 = code): the code is stored to EXIT, which ends the run
# and ebreak stops the program at the handler's jal x0, 0, with every register as it was at the ebreak,
# as ebreak stops a program in the other views. It keeps every register of your program except a0 (the
# result of write). Any other trap jumps to STOP, which ends the run with mcause and mepc showing the trap.
# When the run ends by exit or at STOP, t0 holds the address of EXIT or STOP (your t0 is at 0x7ff0).

        .text
_h3_reset:
        j     _h3_init

_h3_trap:
        csrrw sp, mscratch, sp         # sp: the save area; mscratch: your sp
        sw    t0, 0(sp)
        sw    t1, 4(sp)
        sw    t2, 8(sp)
        sw    t3, 12(sp)
        csrr  t0, mcause
        li    t1, 3                    # breakpoint
        beq   t0, t1, _h3_break
        li    t1, 11                   # environment call from M-mode
        bne   t0, t1, _h3_stop
        li    t1, 93
        beq   a7, t1, _h3_exit
        li    t1, 64
        bne   a7, t1, _h3_stop
        addi  t0, a0, -1               # file 1 or 2 only
        sltiu t0, t0, 2
        beq   t0, zero, _h3_stop
        mv    t0, a1                   # write: the bytes a1 .. a1 + a2 - 1
        add   t1, a1, a2
        li    t2, 0x80000000           # CONSOLE
_h3_putc:
        beq   t0, t1, _h3_written
        lbu   t3, 0(t0)
        sb    t3, 0(t2)
        addi  t0, t0, 1
        j     _h3_putc
_h3_written:
        mv    a0, a2
        csrr  t0, mepc                 # return after the ecall
        addi  t0, t0, 4
        csrw  mepc, t0
        lw    t0, 0(sp)
        lw    t1, 4(sp)
        lw    t2, 8(sp)
        lw    t3, 12(sp)
        csrrw sp, mscratch, sp
        mret
_h3_break:
        lw    t0, 0(sp)
        lw    t1, 4(sp)
        lw    t2, 8(sp)
        lw    t3, 12(sp)
        csrrw sp, mscratch, sp
_h3_halt:
        j     _h3_halt                 # jal x0, 0: the program stops here
_h3_exit:
        lw    t1, 4(sp)
        lw    t2, 8(sp)
        lw    t3, 12(sp)
        csrrw sp, mscratch, sp
        li    t0, 0x80000004           # EXIT: the store ends the run
        sw    a0, 0(t0)
_h3_stop:
        lw    t1, 4(sp)
        lw    t2, 8(sp)
        lw    t3, 12(sp)
        csrrw sp, mscratch, sp
        li    t0, 0xffff0000           # STOP: the run ends with mcause and mepc of the trap
        jr    t0
_h3_init:
        li    sp, 0x7ff0               # the stack grows down from 0x7ff0
        la    t0, _h3_trap
        csrw  mtvec, t0
        li    t0, 0x7ff0               # the handler's save area, 0x7ff0 .. 0x7fff
        csrw  mscratch, t0
        li    t0, 0
        # your program's first instruction follows
${entry ? `        j     ${entry}\n` : ''}`;
