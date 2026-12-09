# hello.s -- Print a line and exit with a code
# Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
# Rights class: content.
#
# The start-up (startup.s, before this file) serves ecall a7 = 64 (write) and a7 = 93 (exit)
# through the system's CONSOLE and EXIT registers. Try: step into the ecall and through the handler.
        .data
msg:    .string "Hello from Hazard3\n"

        .text
main:   li    a0, 1           # file 1: the console
        la    a1, msg         # the bytes
        li    a2, 19          # how many
        li    a7, 64          # write
        ecall
        li    a0, 0           # exit code
        li    a7, 93          # exit
        ecall