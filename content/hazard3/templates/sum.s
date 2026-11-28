# sum.s -- Add the words of an array; the sum is the exit code
# Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
# Rights class: content.
#
# Try: run, then read the exit code in the console (3 - 1 + 4 + 1 - 5 + 9 + 2 + 6 = 19).
        .data
nums:   .word 3, -1, 4, 1, -5, 9, 2, 6
n:      .word 8

        .text
main:   la    t0, nums        # pointer
        la    t1, n
        lw    t1, 0(t1)       # count
        li    a0, 0           # sum
loop:   beqz  t1, done
        lw    t2, 0(t0)
        add   a0, a0, t2
        addi  t0, t0, 4
        addi  t1, t1, -1
        j     loop
done:   li    a7, 93          # exit with the sum
        ecall