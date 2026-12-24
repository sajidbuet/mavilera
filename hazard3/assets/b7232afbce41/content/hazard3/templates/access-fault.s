# access-fault.s -- A load outside the memory map: a trap no handler takes
# Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
# Rights class: content.
#
# The system has 32 KiB of SRAM at 0, CONSOLE and EXIT at 0x80000000; any other address answers
# with a bus error. Hazard3 takes a load access fault (mcause 5); the start-up's handler serves
# only ecall, so it jumps to STOP (0xffff0000), and the run ends with mcause and mepc of the trap.
        .text
main:   li    t0, 0x10000000  # nothing here
        lw    t1, 0(t0)       # load access fault
        addi  t2, t1, 1       # never runs