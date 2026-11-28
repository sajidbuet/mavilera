# Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0. Rights class: code.
# HIL-07 assembly part (RV32IM, RP2350 RISC-V cores): unsigned casm_pattern_ms(unsigned k) = 100 * (k % 3 + 1); it first
# calls the C function casm_count (so the call goes both ways). Development only.
    .section .text.casm_pattern_ms, "ax", @progbits
    .globl casm_pattern_ms
    .type casm_pattern_ms, @function
casm_pattern_ms:
    addi sp, sp, -16
    sw   ra, 12(sp)
    sw   s0, 8(sp)
    mv   s0, a0
    call casm_count
    li   t0, 3
    remu a0, s0, t0
    addi a0, a0, 1
    li   t0, 100
    mul  a0, a0, t0
    lw   s0, 8(sp)
    lw   ra, 12(sp)
    addi sp, sp, 16
    ret
    .size casm_pattern_ms, . - casm_pattern_ms
