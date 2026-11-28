// hdl-rv32im-programs.mjs -- the programs written for the RV32IM processor (DS-3b step 2): directed programs for the ten instructions the Chapter 8
// processor lacks (lb lh lbu lhu sb sh fence fence.i ecall ebreak), for M, for every stop and fault, the wrong-path cases that must not stop the
// run, and a seeded generator of random RV32IM programs (the generator is our own: random instructions with seeded register values, loads and
// stores inside the data memory, forward branches and bounded loops so that every program halts). It holds no test.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { asm, xorshift } from './hdl-rv32im-helpers.mjs';
import { OPCODE, packB, packJ, packI, packR, packS } from '../src/isa/encoding.js';

const hex = (v) => `0x${(v >>> 0).toString(16)}`;

// ---- directed programs ---------------------------------------------------------------------------------------------------------------------

/** Words of the data section the load and store programs use: the sign boundaries of a byte, a halfword and a word, and bytes that all differ. */
const DATA = [0x80ff7f01, 0x8000ffff, 0x7fff8001, 0x01020304, 0xdeadbeef, 0x00000000, 0xffffffff, 0x7f80ff00];

function loadProgram() {
  const lines = ['        .data', `buf:    .word ${DATA.map(hex).join(', ')}`, '        .text', '        la   x8, buf'];
  let k = 0;
  const out = () => `        sw   x1, ${0x100 + 4 * k++}(x0)`;
  DATA.forEach((_, w) => {
    for (let off = 0; off < 4; off++) {
      lines.push(`        lb   x1, ${4 * w + off}(x8)`, out(), `        lbu  x1, ${4 * w + off}(x8)`, out());
      if (off % 2 === 0) lines.push(`        lh   x1, ${4 * w + off}(x8)`, out(), `        lhu  x1, ${4 * w + off}(x8)`, out());
    }
    lines.push(`        lw   x1, ${4 * w}(x8)`, out());
  });
  lines.push('halt:   jal  x0, halt');
  return lines.join('\n');
}

function storeProgram() {
  const lines = ['        li   x1, 0x8899aabb', '        li   x2, 0x7f', '        li   x3, 0xfedc8001', '        li   x8, 0x200'];
  for (let w = 0; w < 4; w++) {
    lines.push(`        sw   x0, ${4 * w}(x8)`);
    for (let off = 0; off < 4; off++) lines.push(`        sb   x${1 + ((w + off) % 3)}, ${4 * w + off}(x8)`, `        lw   x5, ${4 * w}(x8)`, `        lb   x6, ${4 * w + off}(x8)`);
  }
  for (let w = 4; w < 8; w++) {
    lines.push(`        li   x4, -1`, `        sw   x4, ${4 * w}(x8)`, `        sh   x3, ${4 * w}(x8)`, `        lw   x5, ${4 * w}(x8)`, `        sh   x1, ${4 * w + 2}(x8)`, `        lw   x6, ${4 * w}(x8)`, `        lhu  x7, ${4 * w + 2}(x8)`, `        lh   x9, ${4 * w}(x8)`);
  }
  // store then load of the same address back to back, byte and halfword lanes, and a store whose data is the result of the instruction before it
  lines.push('        li   x10, 0x300', '        addi x11, x0, 0x55', '        sb   x11, 1(x10)', '        lbu  x12, 1(x10)', '        add  x13, x12, x12', '        sh   x13, 2(x10)', '        lhu  x14, 2(x10)',
    '        lw   x15, 0(x10)', '        sw   x15, 8(x10)', '        lw   x16, 8(x10)', 'halt:   jal  x0, halt');
  return lines.join('\n');
}

/** fence, fence.i and words of the MISC-MEM opcode with other fields set: no-operations; surrounded by dependent instructions. */
const fenceProgram = () => `        li   x1, 5
        li   x2, 7
        fence
        add  x3, x1, x2
        fence.i
        sub  x4, x3, x1
        .word 0x8330000f          # fence with other fields set (rd, rs1, funct3, immediate): a no-operation
        .word 0xfff2f08f
        add  x5, x4, x3
        sw   x5, 0x100(x0)
        lw   x6, 0x100(x0)
        fence
        fence
        mul  x7, x6, x5
        ebreak
`;

/** A forward branch over wrong-path words (a taken branch, jal, jalr), each of which would stop the run if it executed. */
const wrongPath = (label, words) => ({
  label: `wrong path: ${label}`, kind: 'ebreak',
  text: `        li   x1, 1
        li   x17, 93
        beq  x1, x1, t1
${words.map((w) => `        .word ${hex(w)}`).join('\n')}
t1:     bne  x1, x0, t2
${words.map((w) => `        .word ${hex(w)}`).join('\n')}
t2:     jal  x0, t3
${words.map((w) => `        .word ${hex(w)}`).join('\n')}
t3:     la   x2, t4
        jalr x0, 0(x2)
${words.map((w) => `        .word ${hex(w)}`).join('\n')}
t4:     addi x3, x0, 42
        ebreak
`,
});

const ILLEGAL = [
  ['all ones', 0xffffffff], ['opcode 0x7f', 0x0000007f], ['opcode 0x0b (custom-0)', 0x0000000b], ['opcode 0x73 with a nonzero rd (csr-like)', 0x000010f3],
  ['load funct3 011 (ld)', packI(OPCODE.LOAD, 3, 2, 0, 0x70)], ['load funct3 110', packI(OPCODE.LOAD, 6, 2, 0, 0x70)], ['load funct3 111', packI(OPCODE.LOAD, 7, 2, 0, 0x70)],
  ['store funct3 011 (sd)', packS(OPCODE.STORE, 3, 0, 1, 0x80)], ['store funct3 100', packS(OPCODE.STORE, 4, 0, 1, 0x84)], ['store funct3 111', packS(OPCODE.STORE, 7, 0, 1, 0x88)],
  ['branch funct3 010', packB(OPCODE.BRANCH, 2, 0, 0, 8)], ['branch funct3 011', packB(OPCODE.BRANCH, 3, 0, 0, 8)],
  ['jalr funct3 001', packI(OPCODE.JALR, 1, 1, 0, 0)], ['jalr funct3 111', packI(OPCODE.JALR, 7, 1, 0, 0)],
  ['sll with funct7 0100000', packR(OPCODE.OP, 1, 0x20, 1, 2, 3)], ['add with funct7 0000010', packR(OPCODE.OP, 0, 2, 1, 2, 3)], ['sub-like xor with funct7 0100000', packR(OPCODE.OP, 4, 0x20, 1, 2, 3)],
  ['slli with funct7 0000001', packR(OPCODE.OP_IMM, 1, 1, 1, 2, 3)], ['srli with funct7 0010000', packR(OPCODE.OP_IMM, 5, 0x10, 1, 2, 3)], ['srai-like with funct7 0100001', packR(OPCODE.OP_IMM, 5, 0x21, 1, 2, 3)],
  ['wfi', 0x10500073], ['mret', 0x30200073], ['ecall with a nonzero rs1', 0x00008073], ['ecall with a nonzero rd', 0x000000f3], ['funct12 = 2', 0x00200073],
  ['csrrw', 0x30005073], ['csrrs', 0x30002073], ['csrrci', 0x30007073], ['ebreak with a nonzero rs2 bit pattern (funct12 = 0x101)', 0x10100073],
  ['opcode 0x33 with funct7 0x41', packR(OPCODE.OP, 0, 0x41, 1, 2, 3)],
];

/** [{label, text, kind, error?, output?}]: `kind` is how the run ends ('halt', 'ebreak', 'exit', 'error'), `error` a part of the simulator's text. */
export function directedPrograms() {
  const out = [];
  const add = (label, text, kind, extra = {}) => out.push({ label, text, kind, ...extra });
  add('lb lh lbu lhu lw at every offset of eight words', loadProgram(), 'halt');
  add('sb sh sw at every lane, read back by lw lb lh lhu lbu', storeProgram(), 'halt');
  add('fence, fence.i and MISC-MEM words with other fields', fenceProgram(), 'ebreak');
  add('ebreak after older stores and writes', `        li   x1, 11
        sw   x1, 0x40(x0)
        li   x2, 12
        sb   x2, 0x45(x0)
        addi x3, x1, 1
        ebreak
        sw   x3, 0x44(x0)
        addi x4, x0, 4
`, 'ebreak');
  add('halt word after older stores (jal x0, 0)', `        li   x1, 3
        sw   x1, 0x40(x0)
        addi x2, x1, 4
halt:   jal  x0, halt
        sw   x2, 0x44(x0)
`, 'halt');
  // ---- ecall
  add('ecall exit (a7 = 93) with a0 set just before', `        li   a0, 7
        li   a7, 93
        ecall
        li   a0, 9
`, 'exit');
  const str = (n) => `        .data
msg:    .ascii "Hello, RV32IM!\\n"
        .text
`;
  add('ecall write, fd 1: operands forwarded from MEM (a7), WB (a2) and the register file (a1, a0)', `${str()}        la   a1, msg
        li   a0, 1
        li   a2, 15
        li   a7, 64
        ecall
        li   a7, 93
        ecall
`, 'exit', { output: 'Hello, RV32IM!\n' });
  add('ecall write, fd 2, a2 written right before a7: a2 from WB at the ecall, the result x10 = n forwarded to the next instruction', `${str()}        la   a1, msg
        li   a0, 2
        li   a7, 64
        li   a2, 5
        ecall
        addi x5, a0, 100
        sw   x5, 0x100(x0)
        li   a7, 93
        ecall
`, 'exit', { output: 'Hello' });
  add('ecall write of n = 0, then of a buffer that starts inside a word', `${str()}        la   a1, msg
        addi a1, a1, 3
        li   a0, 1
        li   a2, 0
        li   a7, 64
        ecall
        li   a0, 1
        li   a2, 6
        ecall
        li   a0, 1
        ecall
        ebreak
`, 'ebreak', { output: 'lo, RVlo, RV' });
  add('ecall write: a store just before it is visible, a store just after it is not (until the second ecall)', `${str()}        la   a1, msg
        li   a0, 1
        li   a2, 4
        li   a7, 64
        li   x5, 0x58
        sb   x5, 0(a1)
        ecall
        sb   x0, 1(a1)
        li   a0, 1
        ecall
        ebreak
`, 'ebreak', { output: 'XellX\u0000ll' });
  add('ecall write: a7 loaded just before (load-use stall through the forced register read)', `${str()}        la   a1, msg
        li   a0, 1
        li   a2, 3
        li   x5, 64
        sw   x5, 0x80(x0)
        lw   a7, 0x80(x0)
        ecall
        li   a7, 93
        ecall
`, 'exit', { output: 'Hel' });
  add('ecall write: a2 loaded just before, a0 loaded before that', `${str()}        la   a1, msg
        li   x5, 2
        sw   x5, 0x84(x0)
        li   x6, 4
        sw   x6, 0x88(x0)
        lw   a0, 0x84(x0)
        lw   a2, 0x88(x0)
        li   a7, 64
        ecall
        ebreak
`, 'ebreak', { output: 'Hell' });
  add('ecall write, then the written x10 used by a branch, a store and a load address', `${str()}        la   a1, msg
        li   a0, 1
        li   a2, 2
        li   a7, 64
        ecall
        li   x6, 2
        beq  a0, x6, ok
        li   x7, 111
ok:     sw   a0, 0x90(x0)
        lw   x8, 0x90(x0)
        ebreak
`, 'ebreak', { output: 'He' });
  add('ecall write: the buffer wraps past the end of the data memory', `        .data
        .ascii "ab"
        .text
        li   a1, 0xffe
        li   a0, 1
        li   a2, 4
        li   a7, 64
        ecall
        ebreak
`, 'ebreak', { output: '\u0000\u0000ab' });
  add('ecall write on the wrong path (flushed) is not executed', `        li   a0, 1
        li   a2, 1
        li   a7, 64
        li   a1, 0
        beq  x0, x0, over
        ecall
        ecall
over:   li   a7, 93
        ecall
`, 'exit', { output: '' });
  add('ecall write with fd 3: the simulator\'s error', `        li   a0, 3
        li   a2, 1
        li   a7, 64
        li   x5, 77
        ecall
        li   x6, 78
`, 'error', { error: 'write to unsupported file descriptor 3' });
  add('ecall write with fd 0', `        li   a0, 0
        li   a2, 1
        li   a7, 64
        ecall
`, 'error', { error: 'write to unsupported file descriptor 0' });
  add('ecall with an unsupported a7 (999)', `        li   x5, 41
        li   a7, 999
        ecall
        li   x6, 42
`, 'error', { error: 'unsupported ecall a7=999' });
  add('ecall with a7 = 0', `        ecall
`, 'error', { error: 'unsupported ecall a7=0' });
  add('ecall with a7 = 94 and a7 = 63 (neighbours of the two supported)', `        li   a7, 63
        li   x5, 1
        ecall
`, 'error', { error: 'unsupported ecall a7=63' });
  // ---- misaligned accesses: the access does not happen, the run stops with the simulator's text
  for (const [mn, off, kind] of [['lw', 1, 'r'], ['lw', 2, 'r'], ['lw', 3, 'r'], ['lh', 1, 'r'], ['lh', 3, 'r'], ['lhu', 1, 'r'], ['lhu', 3, 'r'], ['sw', 1, 'w'], ['sw', 2, 'w'], ['sw', 3, 'w'], ['sh', 1, 'w'], ['sh', 3, 'w']]) {
    add(`misaligned ${mn} at offset ${off}`, `        li   x1, 0x1111
        li   x8, 0x100
        sw   x1, 0(x8)
        li   x2, 0x7788
        ${kind === 'r' ? `${mn}   x3, ${off}(x8)` : `${mn}   x2, ${off}(x8)`}
        sw   x2, 4(x8)
        addi x4, x1, 1
`, 'error', { error: 'misaligned' });
  }
  add('aligned lb/sb at an odd offset are not faults', `        li   x8, 0x100
        li   x1, 0x81
        sb   x1, 1(x8)
        sb   x1, 3(x8)
        lb   x2, 1(x8)
        lbu  x3, 3(x8)
        ebreak
`, 'ebreak');
  // ---- misaligned instruction fetch
  add('jalr to an address with bit 1 set (6)', `        li   x1, 5
        li   x5, 6
        sw   x1, 0x50(x0)
        jalr x3, 0(x5)
        addi x4, x1, 1
`, 'error', { error: 'misaligned instruction fetch at 0x00000006' });
  add('jalr to 0x103', `        li   x5, 0x103
        jalr x3, 0(x5)
`, 'error', { error: 'misaligned instruction fetch at 0x00000102' });
  add('jal with offset 6', `        li   x1, 9
        .word ${hex(packJ(OPCODE.JAL, 3, 6))}
        addi x4, x1, 1
        addi x5, x1, 2
`, 'error', { error: 'misaligned instruction fetch at 0x0000000a' });
  add('taken branch with offset 6', `        li   x1, 9
        .word ${hex(packB(OPCODE.BRANCH, 0, 0, 0, 6))}
        addi x4, x1, 1
        addi x5, x1, 2
`, 'error', { error: 'misaligned instruction fetch at 0x0000000a' });
  add('not-taken branch with offset 6 is no fault', `        li   x1, 9
        .word ${hex(packB(OPCODE.BRANCH, 1, 0, 0, 6))}
        addi x4, x1, 1
        ebreak
`, 'ebreak');
  add('misaligned target after older instructions still in the pipeline (a load and a store before the jump)', `        li   x1, 0x77
        sw   x1, 0x60(x0)
        lw   x2, 0x60(x0)
        sw   x2, 0x64(x0)
        li   x5, 0x202
        jalr x0, 0(x5)
`, 'error', { error: 'misaligned instruction fetch at 0x00000202' });
  // ---- illegal encodings, each after an older write and store
  ILLEGAL.forEach(([label, word]) => add(`illegal: ${label}`, `        li   x1, 21
        sw   x1, 0x70(x0)
        addi x2, x1, 1
        .word ${hex(word)}
        sw   x2, 0x74(x0)
        addi x3, x2, 1
`, 'error', { error: 'unsupported instruction' }));
  // ---- the wrong path: words that would stop or fault if executed are flushed
  const wrong = [['all ones', [0xffffffff, 0xffffffff]], ['an illegal load funct3', [packI(OPCODE.LOAD, 3, 5, 8, 0), packS(OPCODE.STORE, 3, 8, 5, 0)]],
    ['ebreak and ecall', [0x00100073, 0x00000073]], ['the halt word', [0x0000006f, 0x0000006f]], ['jumps to a misaligned address', [packJ(OPCODE.JAL, 0, 6), packI(OPCODE.JALR, 0, 1, 5, 2)]],
    ['a misaligned store (a7 and the address are x0-based)', [packS(OPCODE.STORE, 2, 0, 1, 1), packS(OPCODE.STORE, 1, 0, 1, 1)]]];
  for (const [label, words] of wrong) out.push(wrongPath(label, words));
  add('a load-use stall just before a taken branch over illegal words', `        li   x1, 0x44
        sw   x1, 0x20(x0)
        lw   x2, 0x20(x0)
        beq  x2, x1, over
        .word 0xffffffff
        .word 0xffffffff
over:   li   x17, 93
        ecall
`, 'exit');
  // a word 0 after the program: the processor takes it as a bubble (Pipeline's rule), the simulator has no such rule: not compared with it
  return out;
}

/** Programs for M: every operation over a matrix of operands that includes the corners (division by zero, the overflow, the extremes). */
export function mPrograms() {
  const pool = [0, 1, -1, 2, 0x7fffffff, -0x80000000, 0x80000001, 12345, -7, 0x10001];
  const out = [];
  const ops = ['mul', 'mulh', 'mulhsu', 'mulhu', 'div', 'divu', 'rem', 'remu'];
  for (let k = 0; k < ops.length; k += 2) {
    const lines = pool.map((v, i) => `        li   x${1 + i}, ${v}`);
    for (const op of ops.slice(k, k + 2)) for (let i = 0; i < pool.length; i++) for (let j = 0; j < pool.length; j++) lines.push(`        ${op}  x20, x${1 + i}, x${1 + j}`);
    lines.push('        sw   x20, 0x100(x0)', 'halt:   jal  x0, halt');
    out.push({ label: `M matrix: ${ops.slice(k, k + 2).join(', ')}`, text: lines.join('\n'), kind: 'halt' });
  }
  out.push({ label: 'M results forwarded back to back, with loads and branches around them', kind: 'halt', text: `        li   x1, 123456789
        li   x2, 987
        mul  x3, x1, x2
        add  x4, x3, x1
        div  x5, x3, x2
        rem  x6, x5, x4
        mulh x7, x6, x3
        mulhu x8, x7, x3
        mulhsu x9, x8, x7
        divu x10, x9, x9
        remu x11, x10, x9
        sw   x3, 0x200(x0)
        lw   x12, 0x200(x0)
        mul  x13, x12, x2
        beq  x13, x3, no
        div  x14, x13, x12
no:     sw   x14, 0x204(x0)
halt:   jal  x0, halt
` });
  return out.map((o) => ({ ...o, text: o.text }));
}

/**
 * Programs dense in div, divu, rem and remu (DS-3b step 6b-2), each written for one way a division meets the rest of the pipeline: back to back (independent,
 * dependent, by zero, the signed overflow), operands forwarded from MEM, from WB, from a load (load-use stall) and from a multiply, the result used at once by
 * an ALU operation, a load address, a store, a taken and a not-taken branch and a jalr, a divide on the wrong path of a taken branch, a loop that branches on a
 * remainder, an ecall write whose count is a quotient, a divide behind and ahead of the instruction that stops the run, a stop and a fault right after a
 * divide, encodings that look like a divide and are illegal, the destination x0 and rd = rs1. [{label, text, kind, error?, output?}].
 */
export function divPrograms() {
  const out = [];
  const add = (label, text, kind, extra = {}) => out.push({ label: `div: ${label}`, text, kind, ...extra });
  add('back to back: independent, dependent, negative, by zero, the signed overflow', `        li   x1, 1000003
        li   x2, 17
        li   x3, -45
        li   x4, 0
        div  x5, x1, x2
        divu x6, x1, x2
        rem  x7, x1, x2
        remu x8, x1, x2
        div  x9, x5, x2
        rem  x10, x9, x2
        div  x11, x3, x2
        rem  x12, x3, x2
        divu x13, x3, x2
        remu x14, x3, x2
        div  x15, x1, x4
        rem  x16, x1, x4
        divu x17, x1, x4
        remu x18, x1, x4
        li   x19, 0x80000000
        li   x20, -1
        div  x21, x19, x20
        rem  x22, x19, x20
        divu x23, x19, x20
        remu x24, x19, x20
        div  x25, x4, x4
        remu x26, x19, x19
        sw   x21, 0x100(x0)
        ebreak
`, 'ebreak');
  add('operands forwarded from MEM, from WB, from a load (load-use), from a multiply, and both operands from the divide before', `        li   x2, 7
        addi x1, x0, 100
        div  x3, x1, x2
        addi x4, x0, 9
        nop
        divu x5, x4, x2
        li   x6, 123
        sw   x6, 0x40(x0)
        lw   x7, 0x40(x0)
        rem  x8, x7, x2
        lw   x9, 0x40(x0)
        nop
        remu x10, x9, x2
        mul  x11, x1, x2
        div  x12, x11, x2
        div  x13, x12, x12
        mul  x14, x13, x3
        rem  x15, x14, x2
        sw   x15, 0x44(x0)
        ebreak
`, 'ebreak');
  add('the result used at once: ALU operation, store, load address, branch taken and not taken, jalr', `        li   x1, 0x300
        li   x2, 3
        li   x20, 0x55
        div  x3, x1, x2
        add  x4, x3, x3
        div  x5, x1, x2
        sw   x20, 0(x5)
        div  x6, x1, x2
        lw   x7, 0(x6)
        div  x8, x1, x2
        sw   x8, 0x108(x0)
        div  x9, x1, x2
        beq  x9, x3, taken
        li   x21, 111
        li   x22, 222
taken:  div  x10, x1, x2
        bne  x10, x3, skip
        li   x23, 5
skip:   la   x11, tgt
        li   x12, 1
        div  x13, x11, x12
        jalr x0, 0(x13)
        li   x24, 77
tgt:    li   x25, 88
        ebreak
`, 'ebreak');
  add('a divide on the wrong path of a taken branch and of a jump is never started', `        li   x1, 100
        li   x2, 7
        beq  x0, x0, over
        div  x3, x1, x2
        rem  x4, x1, x2
over:   jal  x0, past
        div  x5, x1, x2
        divu x6, x1, x2
past:   la   x9, last
        jalr x0, 0(x9)
        div  x7, x1, x2
        rem  x8, x1, x2
last:   div  x10, x1, x2
        ebreak
`, 'ebreak');
  add('a loop that branches on a remainder (gcd of 1071 and 462)', `        li   x1, 1071
        li   x2, 462
loop:   beq  x2, x0, done
        rem  x3, x1, x2
        mv   x1, x2
        mv   x2, x3
        jal  x0, loop
done:   sw   x1, 0x100(x0)
        ebreak
`, 'ebreak');
  add('ecall write whose count is a quotient (a2 from a divide), then exit', `        .data
msg:    .ascii "Hello, RV32IM!\\n"
        .text
        la   a1, msg
        li   a0, 1
        li   t0, 30
        li   t1, 6
        li   a7, 64
        div  a2, t0, t1
        ecall
        li   t2, 100
        remu a7, t2, t1
        addi a7, a7, 89
        ecall
`, 'exit', { output: 'Hello' });
  add('ebreak right after a divide, and a divide behind the ebreak that never executes', `        li   x1, 9
        li   x2, 4
        div  x3, x1, x2
        ebreak
        div  x4, x1, x2
        sw   x4, 0x100(x0)
`, 'ebreak');
  add('ebreak, a nop, then a divide: the divide is in EX when the ebreak is in WB', `        li   x1, 9
        li   x2, 4
        ebreak
        nop
        div  x4, x1, x2
        sw   x4, 0x100(x0)
`, 'ebreak');
  add('the halt word right after a divide, and exit after a remainder', `        li   x1, 9
        li   x2, 4
        rem  x3, x1, x2
halt:   jal  x0, halt
        div  x4, x1, x2
`, 'halt');
  add('a misaligned load right after a divide stops the run after the divide retired', `        li   x1, 9
        li   x2, 4
        div  x3, x1, x2
        lw   x5, 1(x0)
        rem  x6, x1, x2
`, 'error', { error: 'misaligned' });
  add('an illegal word right after a divide, and a divide behind it', `        li   x1, 9
        li   x2, 4
        divu x3, x1, x2
        .word 0xffffffff
        div  x4, x1, x2
`, 'error', { error: 'unsupported instruction' });
  for (const [label, word] of [['funct7 0000011, funct3 100 (div-like)', packR(OPCODE.OP, 4, 3, 1, 2, 3)], ['funct7 0100001, funct3 110 (rem-like)', packR(OPCODE.OP, 6, 0x21, 1, 2, 3)],
    ['funct7 1000001, funct3 101 (divu-like)', packR(OPCODE.OP, 5, 0x41, 1, 2, 3)], ['funct7 0000011, funct3 111 (remu-like)', packR(OPCODE.OP, 7, 3, 1, 2, 3)]]) {
    add(`an illegal encoding that looks like a divide (${label}) starts no division; the run stops at it`, `        li   x1, 9
        li   x2, 4
        addi x5, x1, 1
        .word ${hex(word)}
        div  x4, x1, x2
`, 'error', { error: 'unsupported instruction' });
  }
  add('destination x0, destination = source, and a remainder of the quotient', `        li   x1, 1000
        li   x2, 7
        div  x0, x1, x2
        div  x1, x1, x2
        rem  x2, x1, x2
        div  x0, x0, x2
        divu x1, x1, x2
        sw   x1, 0x100(x0)
        ebreak
`, 'ebreak');
  add('a store, then a divide, then a consumer (the data memory may hold the store while the divide runs)', `        li   x1, 77
        li   x4, 1000
        li   x5, 9
        sw   x1, 0x40(x0)
        div  x3, x4, x5
        add  x6, x3, x3
        sw   x6, 0x44(x0)
        ebreak
`, 'ebreak');
  add('a load, then a divide that uses it, then a store of the result and a load of it back', `        li   x1, 91
        li   x5, 7
        sw   x1, 0x40(x0)
        lw   x2, 0x40(x0)
        div  x3, x2, x5
        sw   x3, 0x44(x0)
        lw   x4, 0x44(x0)
        rem  x6, x4, x5
        ebreak
`, 'ebreak');
  return out;
}

/** Programs for the base ALU operations: each register-register operation over a matrix of operands that includes the shift amounts 0, 31 and 32, the sign boundaries and negative numbers, then the immediate forms, the immediate shifts, lui and auipc. */
export function aluPrograms() {
  const pool = [0, 1, -1, 2, 5, 31, 32, 0x7fffffff, -0x80000000, 0x80000001, 0x12345678, -7, 0xf0f0f0f0 | 0];
  const out = [];
  const setup = pool.map((v, i) => `        li   x${1 + i}, ${v}`);
  for (const ops of [['add', 'sub', 'sll'], ['slt', 'sltu', 'xor'], ['srl', 'sra', 'or'], ['and']]) {
    const lines = [...setup];
    for (const op of ops) for (let i = 0; i < pool.length; i++) for (let j = 0; j < pool.length; j++) lines.push(`        ${op}  x20, x${1 + i}, x${1 + j}`);
    lines.push('        sw   x20, 0x100(x0)', 'halt:   jal  x0, halt');
    out.push({ label: `ALU matrix: ${ops.join(', ')}`, text: lines.join('\n'), kind: 'halt' });
  }
  const lines = [...setup];
  for (const op of ['addi', 'slti', 'sltiu', 'xori', 'ori', 'andi']) for (let i = 0; i < pool.length; i++) for (const imm of [0, 1, -1, 2047, -2048, 0x555, -0x556]) lines.push(`        ${op} x20, x${1 + i}, ${imm}`);
  for (const op of ['slli', 'srli', 'srai']) for (let i = 0; i < pool.length; i++) for (const sh of [0, 1, 5, 16, 31]) lines.push(`        ${op} x20, x${1 + i}, ${sh}`);
  for (const imm of [0, 1, 0x7ffff, 0x80000, 0xfffff, 0x12345]) lines.push(`        lui  x21, ${imm}`, `        auipc x22, ${imm}`);
  lines.push('        sw   x20, 0x100(x0)', 'halt:   jal  x0, halt');
  out.push({ label: 'ALU immediate matrix: addi slti sltiu xori ori andi, slli srli srai, lui, auipc', text: lines.join('\n'), kind: 'halt' });
  return out;
}

/** The directed and M programs assembled: [{label, prog, kind, error?, output?}]. */
export const assembledDirected = () => [...directedPrograms(), ...mPrograms(), ...aluPrograms(), ...divPrograms()].map((p) => ({ ...p, prog: asm(p.text, `${p.label}.s`) }));

// ---- the random programs ---------------------------------------------------------------------------------------------------------------------

const R_OPS = ['add', 'sub', 'sll', 'slt', 'sltu', 'xor', 'srl', 'sra', 'or', 'and', 'mul', 'mulh', 'mulhsu', 'mulhu', 'div', 'divu', 'rem', 'remu'];
const DIVIDE_MIX = ['div', 'divu', 'rem', 'remu', 'div', 'divu', 'rem', 'remu', 'div', 'rem', 'add', 'sub', 'mul', 'xor'];
const I_OPS = ['addi', 'slti', 'sltiu', 'xori', 'ori', 'andi'];
const SH_OPS = ['slli', 'srli', 'srai'];
const BRANCHES = ['beq', 'bne', 'blt', 'bge', 'bltu', 'bgeu'];
const EDGE = [0, 1, -1, 0x7fffffff, -0x80000000, 0x80000001, 0xff, 0x8000, 0xffff, 0x12345678, -2, 31, 32];

/**
 * A random RV32IM program of our own. Value registers x1..x6 and x10..x12 (a small pool, so that dependencies and forwarding are frequent), x8 the
 * data base (0x200), x9 a computed address, x16 the loop counter, x18 the jalr target. Units (one or more instructions): R and I ALU operations,
 * shifts, lui and auipc, loads and stores (at x8 + offset, or at a masked computed address), forward branches over one to four units, jal, jalr
 * over one instruction, bounded loops, fence, an ecall write. With `misaligned`, some loads and stores have an offset that is not a multiple of
 * their size (the run then ends at the first such access that executes).
 * For a machine with one memory for code and data (DS-7: Hazard3), `base` moves the data accesses to base + 0 .. 0x7ff (x7 holds base; it is
 * outside the value pool), `ecallWrite: false` writes a nop for the ecall write unit, `fenceI: false` a fence for fence.i. The defaults give
 * the programs of every seed as before (the same random draws, no line added).
 * @param {number} seed
 * @param {{units?: number, misaligned?: boolean, ending?: 'halt'|'ebreak'|'exit'|'any', divide?: boolean, base?: number, ecallWrite?: boolean, fenceI?: boolean}} [options]
 */
export function randomProgramText(seed, { units = 40, misaligned = false, ending = 'any', divide = false, base = 0, ecallWrite = true, fenceI = true } = {}) {
  const rnd = xorshift((seed * 2654435761) >>> 0 || 1);
  const pick = (a) => a[rnd() % a.length];
  const ROPS = divide ? DIVIDE_MIX : R_OPS; // `divide`: the register-register operations are mostly divides and remainders (DS-3b step 6b-2)
  const V = [1, 2, 3, 4, 5, 6, 10, 11, 12];
  const dst = () => (rnd() % 16 === 0 ? 'x0' : `x${pick(V)}`); // now and then x0: a write that must change nothing and never be forwarded
  const src = () => (rnd() % 12 === 0 ? 'x0' : rnd() % 14 === 0 ? 'x8' : `x${pick(V)}`);
  const imm12 = () => (rnd() % 4 === 0 ? pick([0, 1, -1, 2047, -2048, 0x7ff, 255, -256]) : (rnd() % 4096) - 2048);
  const lines = ['        .data', `buf:    .word ${Array.from({ length: 96 }, () => hex(rnd())).join(', ')}`, '        .text', base ? `        li   x8, ${hex(base + 0x80)}` : '        li   x8, 0x80'];
  if (base) lines.push(`        li   x7, ${hex(base)}`);
  for (const r of V) lines.push(`        li   x${r}, ${rnd() % 3 === 0 ? pick(EDGE) | 0 : rnd() | 0}`);
  const offs = (size) => {
    const base = (rnd() % 128) - 64; // within [-64, 63] bytes of x8
    const a = base - (base % size);
    return misaligned && size > 1 && rnd() % 4 === 0 ? a + 1 + (rnd() % (size - 1)) : a;
  };
  const simple = () => {
    const c = rnd() % 100;
    if (c < 30) return [`        ${pick(ROPS)} ${dst()}, ${src()}, ${src()}`];
    if (c < 42) return [`        ${pick(I_OPS)} ${dst()}, ${src()}, ${imm12()}`];
    if (c < 48) return [`        ${pick(SH_OPS)} ${dst()}, ${src()}, ${rnd() % 32}`];
    if (c < 51) return [`        lui  ${dst()}, ${rnd() % 0x100000}`];
    if (c < 53) return [`        auipc ${dst()}, ${rnd() % 0x100}`];
    if (c < 66) { const m = pick(['lw', 'lh', 'lhu', 'lb', 'lbu']); return [`        ${m}   ${dst()}, ${offs(m === 'lw' ? 4 : m[1] === 'h' ? 2 : 1)}(x8)`]; }
    if (c < 78) { const m = pick(['sw', 'sh', 'sb']); return [`        ${m}   ${src()}, ${offs(m === 'sw' ? 4 : m === 'sh' ? 2 : 1)}(x8)`]; }
    if (c < 86) { // a computed address: the low bits of a register, masked to the size and the data memory
      const m = pick(['lw', 'lh', 'lhu', 'lb', 'lbu', 'sw', 'sh', 'sb']); const size = m.endsWith('w') ? 4 : m[1] === 'h' ? 2 : 1;
      const mask = size === 4 ? 0x7fc : size === 2 ? 0x7fe : 0x7ff;
      return [`        andi x9, ${src()}, ${mask}`, ...(base ? ['        add  x9, x9, x7'] : []), m[0] === 'l' ? `        ${m}   ${dst()}, 0(x9)` : `        ${m}   ${src()}, 0(x9)`];
    }
    if (c < 88) { const f = pick(['        fence', '        fence.i', '        nop']); return [fenceI || !f.includes('fence.i') ? f : '        fence']; }
    if (c < 90) { // an ecall write of a few bytes of the data memory to fd 1 or 2
      const w = [`        li   x11, ${(rnd() % 100) * 4}`, `        li   x10, ${1 + (rnd() % 2)}`, `        li   x12, ${rnd() % 9}`, '        li   x17, 64', '        ecall'];
      return ecallWrite ? w : ['        nop'];
    }
    return [`        ${pick(ROPS)} ${dst()}, ${src()}, ${src()}`];
  };
  const list = []; // units: arrays of lines; a unit that is a forward branch or a jump names its target by the index of a later unit
  for (let u = 0; u < units; u++) {
    const c = rnd() % 100;
    if (c < 12) list.push({ branch: true, mn: pick(BRANCHES), a: src(), b: src(), skip: 1 + (rnd() % 4) });
    else if (c < 15) list.push({ jal: true, rd: pick(['x0', dst()]), skip: 1 + (rnd() % 3) });
    else if (c < 18) list.push({ lines: ['        auipc x18, 0', '        addi x18, x18, 16', `        jalr ${pick(['x0', dst()])}, 0(x18)`, ...simple().slice(0, 1)] });
    else if (c < 22) {
      const body = Array.from({ length: 1 + (rnd() % 3) }, simple).flat();
      list.push({ loop: true, n: 2 + (rnd() % 4), body });
    } else list.push({ lines: simple() });
  }
  let loopId = 0;
  list.forEach((u, i) => {
    const target = (skip) => `u${Math.min(i + 1 + skip, list.length)}`;
    lines.push(`u${i}:`);
    if (u.branch) lines.push(`        ${u.mn}  ${u.a}, ${u.b}, ${target(u.skip)}`);
    else if (u.jal) lines.push(`        jal  ${u.rd}, ${target(u.skip)}`);
    else if (u.loop) { const l = `loop${loopId++}`; lines.push(`        li   x16, ${u.n}`, `${l}:`, ...u.body, '        addi x16, x16, -1', `        bne  x16, x0, ${l}`); } else lines.push(...u.lines);
  });
  lines.push(`u${list.length}:`);
  const end = ending === 'any' ? pick(['halt', 'halt', 'halt', 'ebreak', 'exit']) : ending;
  if (end === 'halt') lines.push('halt:   jal  x0, halt');
  else if (end === 'ebreak') lines.push('        ebreak');
  else lines.push('        li   x17, 93', '        ecall');
  return lines.join('\n');
}

/** An assembled random program (a program that does not assemble is a bug of the generator). */
export const randomProgram = (seed, options) => asm(randomProgramText(seed, options), `random-${seed}.s`);
