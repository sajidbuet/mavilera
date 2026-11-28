// design-check-programs.js -- the standard programs of "Check design" (HDL Design Studio DS-3 step 4): short assembly programs that every
// RISC-V design of the workspace is run on, against the instruction-level simulator, when no design exercise brings programs of its own.
// They are written for this laboratory (not taken from the textbook or any other source) and are the same for the single-cycle, multicycle
// and pipelined designs: only instructions of the Chapter 6 subset (plus the M instructions in the one program that needs them), data
// at 0x200 and above through a base register (0x200 is the data base of the multicycle profile and inside the data memory of the others),
// and every program ends in the halt word `jal x0, halt`. Each program stores what it computed, so that a wrong value shows in memory too.
// `needs` is a mnemonic the design must declare for the program to apply (the M program is left out of a design without the multiplier).
// The programs cover, between them: every ALU operation, all six branches taken and not taken, jal and jalr with their links, loads and
// stores, a load used at once, results used by the next instruction and by the one after it (forwarding from MEM and from WB), the
// instructions fetched behind a taken jump or branch (flush), lui and auipc.
// ADDED_CHECK_PROGRAMS (DS-3b step 5a): programs for the ten instructions that the chapter processors lack (lb lh lbu lhu sb sh fence fence.i ecall
// ebreak), written for this laboratory like the others. Each applies to a design that declares the mnemonics it uses (`needs`, a list), so the
// chapter designs, which do not declare them, are not given them and their program sets are those of CHECK_PROGRAMS. They cover: the sign and the
// zero extension of lb, lbu, lh and lhu at every byte and halfword offset (two words that between them give both signs at every offset); sb and sh on
// every byte lane and halfword, with data that has bits above the lane, and the word read back; fence and fence.i as no-operations between
// dependent instructions; ecall with a7 = 64 (console write, with a loaded byte count read just before the ecall, the result in a0 used at once,
// a buffer at an odd address, a count of 0) ended by ecall with a7 = 93 (exit); and ebreak. The last two programs end in ecall or ebreak instead
// of the halt word; those are the stops of the instruction-level simulator too.
// Names are in strings.js (RISCV_STRINGS.design.programs).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

const store = (regs, base = 'x10', first = 0) => regs.map((r, i) => `        sw   ${r}, ${4 * (first + i)}(${base})\n`).join('');
const HALT = 'halt:   jal  x0, halt\n';

/** [{id, source, needs?}] in the order they are run. */
export const CHECK_PROGRAMS = Object.freeze([
  {
    id: 'alu',
    source: `# the ALU: every register-register and immediate operation on one pair of operands
        addi x10, x0, 0x200       # base of the results
        addi x1, x0, 1234
        addi x2, x0, -567
        add  x3, x1, x2
        sub  x4, x1, x2
        and  x5, x1, x2
        or   x6, x1, x2
        xor  x7, x1, x2
        slt  x8, x2, x1
        sltu x9, x2, x1
        andi x11, x1, 0x0ff
        ori  x12, x2, 0x0f0
        xori x13, x1, -1
        slti x14, x2, 0
        sltiu x15, x2, 1
${store(['x3', 'x4', 'x5', 'x6', 'x7', 'x8', 'x9', 'x11', 'x12', 'x13', 'x14', 'x15'])}${HALT}`,
  },
  {
    id: 'shifts',
    source: `# the shifts, by a register and by an immediate, on a negative number and on the most negative one
        addi x10, x0, 0x200
        addi x1, x0, -1024
        addi x2, x0, 5
        sll  x3, x1, x2
        srl  x4, x1, x2
        sra  x5, x1, x2
        slli x6, x1, 3
        srli x7, x1, 28
        srai x8, x1, 28
        lui  x9, 0x80000
        srai x11, x9, 4
        srli x12, x9, 4
${store(['x3', 'x4', 'x5', 'x6', 'x7', 'x8', 'x11', 'x12'])}${HALT}`,
  },
  {
    id: 'forwarding',
    source: `# results used by the next instruction, by the one after it and by both operands of one instruction
        addi x10, x0, 0x200
        addi x1, x0, 5
        addi x2, x1, 7            # x1 from the instruction just before
        add  x3, x2, x1           # x2 one ahead, x1 two ahead
        add  x4, x3, x3           # both operands from the instruction just before
        sub  x5, x4, x2           # x4 one ahead, x2 three ahead
        add  x6, x5, x0
        add  x6, x6, x6           # the same register read and written twice in a row
        add  x0, x6, x6           # a write to x0 is lost: the next instruction reads 0
        add  x7, x0, x6
        sw   x6, 0(x10)
        lw   x8, 0(x10)
        add  x9, x8, x8           # the loaded value is used at once
${store(['x2', 'x3', 'x4', 'x5', 'x6', 'x7', 'x9'], 'x10', 1)}${HALT}`,
  },
  {
    id: 'memory',
    source: `# loads and stores: a loaded value used at once, stored at once, used by a branch at once; a store followed by a load of the same word
        addi x10, x0, 0x200
        addi x1, x0, 21
        sw   x1, 0(x10)
        lw   x2, 0(x10)
        add  x3, x2, x2           # the instruction after a load needs the loaded value
        lw   x4, 0(x10)
        addi x5, x0, 3
        add  x6, x4, x5           # one instruction between the load and its use
        lw   x7, 0(x10)
        sw   x7, 4(x10)           # the loaded value is the store data
        lw   x8, 4(x10)           # the word that was just stored
        beq  x8, x1, ok           # the loaded value is a branch operand
        addi x9, x0, 99           # skipped: the branch is taken
ok:     sw   x3, 8(x10)
        sw   x6, 12(x10)
        sw   x9, 16(x10)
        sw   x8, 20(x10)
${HALT}`,
  },
  {
    id: 'branches',
    source: `# the six branches, each taken and not taken, then a loop
        addi x10, x0, 0x200
        addi x1, x0, -3
        addi x2, x0, 4
        addi x3, x0, 0
        beq  x1, x2, l1           # not taken
        addi x3, x3, 1
l1:     bne  x1, x2, l2           # taken
        addi x3, x3, 100
l2:     blt  x1, x2, l3           # signed: -3 < 4, taken
        addi x3, x3, 100
l3:     bltu x1, x2, l4           # unsigned: 0xFFFFFFFD < 4 is false, not taken
        addi x3, x3, 2
l4:     bge  x2, x1, l5           # taken
        addi x3, x3, 100
l5:     bgeu x1, x2, l6           # taken
        addi x3, x3, 100
l6:     addi x4, x0, 0
        addi x5, x0, 5
loop:   add  x4, x4, x5           # 5 + 4 + 3 + 2 + 1
        addi x5, x5, -1
        bne  x5, x0, loop
${store(['x3', 'x4'])}${HALT}`,
  },
  {
    id: 'jumps',
    source: `# jal and jalr with their links, a call and a return, and the instructions behind a taken jump that must not run
        addi x10, x0, 0x200
        addi x1, x0, 1
        jal  x5, func             # x5 is the address after the jal
        addi x1, x1, 5            # runs after the return
        sw   x1, 0(x10)
        sw   x5, 4(x10)
        jal  x0, skip
        addi x1, x0, 99           # never runs
        addi x1, x0, 98           # never runs
skip:   auipc x6, 0
        addi x6, x6, 16           # the address of "there"
        jalr x7, 0(x6)            # an indirect jump with a link
        addi x1, x0, 97           # never runs
there:  sw   x7, 8(x10)
        sw   x1, 12(x10)
${HALT}func:   addi x1, x1, 20
        jalr x0, 0(x5)            # the return
`,
  },
  {
    id: 'upper',
    source: `# lui and auipc
        addi x10, x0, 0x200
        lui  x1, 0x12345
        addi x1, x1, 0x678
        auipc x2, 0x10
        lui  x3, 0xFFFFF
        auipc x4, 0
${store(['x1', 'x2', 'x3', 'x4'])}${HALT}`,
  },
  {
    id: 'muldiv',
    needs: 'mul',
    source: `# the M instructions, including division by zero
        addi x10, x0, 0x200
        addi x1, x0, 1234
        addi x2, x0, -57
        mul  x3, x1, x2
        mulh x4, x1, x2
        mulhu x5, x1, x2
        mulhsu x6, x2, x1
        div  x7, x1, x2
        divu x8, x1, x2
        rem  x9, x1, x2
        remu x11, x1, x2
        div  x12, x1, x0
        rem  x13, x1, x0
${store(['x3', 'x4', 'x5', 'x6', 'x7', 'x8', 'x9', 'x11', 'x12', 'x13'])}${HALT}`,
  },
]);

/** [{id, source, needs}] the programs of the ten instructions the chapter processors lack; `needs` lists the mnemonics a design must declare. */
export const ADDED_CHECK_PROGRAMS = Object.freeze([
  {
    id: 'subwordLoads',
    needs: ['lb', 'lh', 'lbu', 'lhu'],
    source: `# lb, lbu, lh and lhu at every offset of two words, so that every byte offset and both halfwords are read as a positive and as a negative number
        addi x10, x0, 0x200
        lui  x1, 0x80ff8
        addi x1, x1, -255         # 0x80ff7f01: the bytes 01 7f ff 80
        lui  x2, 0x7f018
        addi x2, x2, 0xfe         # 0x7f0180fe: the bytes fe 80 01 7f
        sw   x1, 0(x10)
        sw   x2, 4(x10)
        lb   x3, 0(x10)
        lb   x4, 1(x10)
        lb   x5, 2(x10)
        lb   x6, 3(x10)
        lbu  x7, 0(x10)
        lbu  x8, 1(x10)
        lbu  x9, 2(x10)
        lbu  x11, 3(x10)
        lh   x12, 0(x10)
        lh   x13, 2(x10)
        lhu  x14, 0(x10)
        lhu  x15, 2(x10)
        lb   x16, 4(x10)
        lb   x17, 5(x10)
        lb   x18, 6(x10)
        lb   x19, 7(x10)
        lbu  x20, 4(x10)
        lbu  x21, 5(x10)
        lbu  x22, 6(x10)
        lbu  x23, 7(x10)
        lh   x24, 4(x10)
        lh   x25, 6(x10)
        lhu  x26, 4(x10)
        lhu  x27, 6(x10)
        lb   x0, 2(x10)           # a load into x0 is lost
        lb   x28, 2(x10)
        add  x29, x28, x28        # a loaded byte used at once
        lhu  x30, 2(x10)
        sub  x31, x30, x29
        or   x1, x0, x31
${store(['x3', 'x4', 'x5', 'x6', 'x7', 'x8', 'x9', 'x11', 'x12', 'x13', 'x14', 'x15', 'x16', 'x17', 'x18', 'x19', 'x20', 'x21', 'x22', 'x23', 'x24', 'x25', 'x26', 'x27', 'x29', 'x31', 'x1'], 'x10', 2)}${HALT}`,
  },
  {
    id: 'subwordStores',
    needs: ['sb', 'sh'],
    source: `# sb on each of the four byte lanes, sh on both halves, data with bits above the lane, store data just computed and just loaded, the words read back
        addi x10, x0, 0x200
        lui  x1, 0xa5a5a
        addi x1, x1, 0x5a5        # 0xa5a5a5a5: a lane that is not written shows
        sw   x1, 0(x10)
        sw   x1, 4(x10)
        sw   x1, 8(x10)
        sw   x1, 12(x10)
        sw   x1, 16(x10)
        addi x2, x0, 0x11
        sb   x2, 0(x10)           # lane 0
        addi x3, x0, 0x22
        sb   x3, 1(x10)           # lane 1
        addi x4, x0, 0x33
        sb   x4, 2(x10)           # lane 2
        addi x5, x0, 0x44
        sb   x5, 3(x10)           # lane 3: the word is now 0x44332211
        addi x6, x0, -2
        sb   x6, 6(x10)           # lane 2 of the next word, from 0xfffffffe: only the byte 0xfe is stored
        lui  x7, 0x12
        addi x7, x7, 0x345        # 0x00012345
        sh   x7, 8(x10)           # the low half of a word: 0x2345
        sh   x6, 10(x10)          # its high half: 0xfffe
        sh   x6, 14(x10)          # the high half of another word only
        addi x8, x0, 0x7b
        sb   x8, 19(x10)          # lane 3, the data computed by the instruction just before
        lw   x9, 0(x10)
        sh   x9, 16(x10)          # the data loaded by the instruction just before: the half 0x2211
        lw   x11, 0(x10)
        lw   x12, 4(x10)
        lw   x13, 8(x10)
        lw   x14, 12(x10)
        lw   x15, 16(x10)
${store(['x11', 'x12', 'x13', 'x14', 'x15'], 'x10', 8)}${HALT}`,
  },
  {
    id: 'fences',
    needs: ['fence', 'fence.i'],
    source: `# fence and fence.i change nothing: results are used across them as without them, and a fence behind a taken branch is skipped
        addi x10, x0, 0x200
        addi x1, x0, 5
        addi x2, x0, 7
        fence
        add  x3, x1, x2           # the operands were written before the fence
        sw   x3, 0(x10)
        fence rw, rw
        lw   x4, 0(x10)           # a load of the word stored before the fence
        fence.i
        add  x5, x4, x3
        fence.i
        fence.i
        sw   x5, 4(x10)
        lw   x6, 4(x10)
        fence
        add  x7, x6, x6           # a loaded value used after a fence
        beq  x6, x5, over         # taken
        fence
        addi x7, x0, 99           # skipped
over:   fence
        sw   x7, 8(x10)
${HALT}`,
  },
  {
    id: 'ecallWrite',
    needs: ['ecall'],
    source: `# ecall with a7 = 64 writes to the console and returns the count in a0; ecall with a7 = 93 ends the run
        addi x5, x0, 0x200
        lui  x1, 0x0a217
        addi x1, x1, -1720        # 0x0a216948: the bytes 'H' 'i' '!' and a newline
        sw   x1, 0(x5)
        addi x2, x0, 4
        sw   x2, 4(x5)
        addi x10, x0, 1           # a0: file descriptor 1
        addi x11, x5, 0           # a1: the buffer
        addi x17, x0, 64          # a7: write
        lw   x12, 4(x5)           # a2: the count, loaded by the instruction just before the ecall
        ecall
        add  x6, x10, x12         # a0 holds the count, used at once
        addi x10, x0, 2           # file descriptor 2, a buffer at an odd address, two bytes
        addi x11, x5, 1
        addi x12, x0, 2
        ecall
        add  x7, x10, x6
        addi x12, x0, 0           # a count of 0
        ecall
        sw   x6, 8(x5)
        sw   x7, 12(x5)
        sw   x10, 16(x5)
        addi x17, x0, 93          # exit
        ecall
        addi x6, x0, 1            # never runs
`,
  },
  {
    id: 'ebreakStop',
    needs: ['ebreak'],
    source: `# ebreak stops the run after the instructions before it have completed
        addi x10, x0, 0x200
        addi x1, x0, 21
        add  x2, x1, x1
        sw   x2, 0(x10)
        lw   x3, 0(x10)
        add  x4, x3, x2
        sw   x4, 4(x10)
        ebreak
        sw   x1, 8(x10)           # never runs
        addi x2, x0, 1            # never runs
`,
  },
]);
