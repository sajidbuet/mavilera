// default-source.js -- the program the RISC-V editor shows on a first visit (the descriptor's
// language.defaultSource, W-D29).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

export const DEFAULT_SOURCE = `# Sum of an array -- an example to start from.
        .data
nums:   .word 3, -1, 4, 1, -5, 9
n:      .word 6
msg:    .asciz "sum computed\\n"

        .text
_start: la    t0, nums        # pointer
        la    t1, n
        lw    t1, 0(t1)       # count
        li    a0, 0           # sum
loop:   beqz  t1, done
        lw    t2, 0(t0)
        add   a0, a0, t2
        addi  t0, t0, 4
        addi  t1, t1, -1
        j     loop
done:   mv    s0, a0
        li    a0, 1           # write(1, msg, 13)
        la    a1, msg
        li    a2, 13
        li    a7, 64
        ecall
        mv    a0, s0
        li    a7, 93          # exit(sum)
        ecall
`;

/**
 * The program the multicycle and pipelined views start from (View.defaultSource, contract v16 draft, DS-3 step 5). The first program above ends in
 * `ecall` system calls, which the Chapter 7 and Chapter 8 processors do not have (their programs stop at the halt loop), so those two views begin
 * with this one: the same sum of an array, stored in memory, ending in `halt: jal x0, halt`, in the instructions of both profiles. The loop has a
 * load that is used at once, so the pipelined view shows a stall, and a taken branch, so it shows a flush.
 */
export const DATAPATH_DEFAULT_SOURCE = `# Sum of an array, stored in memory -- an example to start from.
        .data
nums:   .word 3, -1, 4, 1, -5, 9
sum:    .word 0

        .text
_start: la    t0, nums        # pointer
        li    t1, 6           # count
        li    a0, 0           # sum
loop:   lw    t2, 0(t0)
        add   a0, a0, t2      # uses the loaded value at once
        addi  t0, t0, 4
        addi  t1, t1, -1
        bnez  t1, loop
        la    t3, sum
        sw    a0, 0(t3)       # sum = 11
halt:   jal   x0, halt
`;
