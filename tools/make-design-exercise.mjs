// make-design-exercise.mjs -- writes the design exercises of content/designs/exercises/ (Design Studio DS-2 step 5 and DS-3 step 5, spec
// WS-F-156): a design that is a shipped design with something taken out, which the student restores by editing its tables (the table
// editor), and the check programs that "Check design" runs on it. The design is carried as in a share link, the base design's id and what
// differs (the tables, the instruction set), derived here from the shipped design so that it cannot drift from it. The student edits
// tables only; the answer is the shipped design (the design workspace's "Revert to the standard design" restores it), so the check
// programs and the text hold no solution. All of it is written for MAVILERA.
//   add-sra          single-cycle: sra and srai (one ALU decoder row and two names in the instruction set)             (DS-2)
//   forward-mem      pipelined: no forwarding, no load-use stall; restore the forwarding from MEM                       (DS-3, WS-F-054)
//   forward-wb       pipelined: forwarding from MEM only; restore the forwarding from WB, and its priority            (DS-3, WS-F-054)
//   load-use         pipelined: forwarding from MEM and WB, no load-use stall; restore the stall                       (DS-3, WS-F-054)
//   add-lui-state    multicycle: the LUI state (its outputs and its two transitions) taken out                         (DS-3)
//   route-m          multicycle with M: the ALU decoder row that selects the multiply and divide unit taken out         (DS-3)
//   add-jalr-path    single-cycle: the target multiplexer and its control column taken out, rebuilt in the datapath editor (DS-4)
//   rtl-load-use     pipelined: the load-use detection's gate g_lu_any runs its own RTL, which compares rs1 only; read and correct it (DS-5)
// The three pipelined exercises are the first steps of the specification's hazard-laboratory stages (none, MEM, MEM and WB, plus the
// stall); the flush row stays in every one, so that the check programs may loop. The starting designs are made by removing rows of the
// shipped Forwarding and Hazard unit tables; no file of the book's laboratory is used.
//   node tools/make-design-exercise.mjs [--check]
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { migrateDesign } from '../src/hdl/design.js';
import { PROFILES } from '../src/core/profiles.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIR = join(ROOT, 'content/designs/exercises');
const COPY = 'Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0. Rights class: content (Apache-2.0). A design exercise written for MAVILERA (spec WS-F-156), not taken from the textbook; produced by tools/make-design-exercise.mjs.';
const json = (...p) => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const clone = (v) => JSON.parse(JSON.stringify(v));

/** The standard design, form 2, as the design kit makes it (the tables inline, the instruction set of the Chapter 6 profile). */
export const standardDesign = () => migrateDesign(json('content/designs/riscv-single.json'), json('content/data/ch06-tables.json'), { isa: PROFILES.ch06.isa });

// ---- the check programs (assembly for the design's own instruction set; each stops at `jal x0, 0`, the halt word) ---------------
const CHECKS = [
  {
    name: 'sra: the sign bit is copied in',
    source: `# sra by a register: the bits shifted in are copies of the sign bit
        addi x1, x0, -64          # 0xFFFFFFC0
        addi x2, x0, 1
        addi x3, x0, 5
        addi x4, x0, 31
        sra  x5, x1, x2           # -32
        sra  x6, x1, x3           # -2
        sra  x7, x1, x4           # -1
        srl  x8, x1, x3           # the logical shift, for contrast
        addi x9, x0, 100
        sra  x10, x9, x2          # a positive value: 50
        sra  x11, x9, x0          # a shift by 0 changes nothing
        sw   x5, 0(x0)
        sw   x6, 4(x0)
        sw   x7, 8(x0)
        sw   x8, 12(x0)
        sw   x10, 16(x0)
        sw   x11, 20(x0)
halt:   jal  x0, halt
`,
  },
  {
    name: 'sra: only the low five bits of the shift amount count',
    source: `# the shift amount is bits 4:0 of rs2: 33 shifts by 1, 64 by 0, 2017 (0x7E1) by 1
        addi x1, x0, -8
        addi x2, x0, 33
        addi x3, x0, 64
        addi x6, x0, 2017
        sra  x4, x1, x2           # -4
        sra  x5, x1, x3           # -8
        sra  x7, x1, x6           # -4
        sw   x4, 0(x0)
        sw   x5, 4(x0)
        sw   x7, 8(x0)
halt:   jal  x0, halt
`,
  },
  {
    name: 'srai: the shift amount is in the immediate',
    source: `# srai: the immediate field holds the shift amount and, in bit 30, the same marker that sra has
        addi x1, x0, -1024        # 0xFFFFFC00
        addi x6, x0, 1024
        srai x2, x1, 1            # -512
        srai x3, x1, 10           # -1
        srai x4, x1, 31           # -1
        srai x5, x1, 0            # unchanged
        srai x7, x6, 3            # 128
        srli x8, x1, 28           # logical, for contrast: 15
        srai x9, x1, 28           # -1
        sw   x2, 0(x0)
        sw   x3, 4(x0)
        sw   x4, 8(x0)
        sw   x5, 12(x0)
        sw   x7, 16(x0)
        sw   x8, 20(x0)
        sw   x9, 24(x0)
halt:   jal  x0, halt
`,
  },
  {
    name: 'the most negative number',
    source: `# the smallest signed value, 0x80000000: an arithmetic shift keeps it negative, a logical one does not
        lui  x1, 0x80000
        addi x2, x0, 4
        sra  x3, x1, x2           # 0xF8000000
        srai x4, x1, 31           # -1
        srl  x5, x1, x2           # 0x08000000
        srli x6, x1, 31           # 1
        sub  x7, x3, x5           # the two shifts differ
        sw   x3, 0(x0)
        sw   x4, 4(x0)
        sw   x5, 8(x0)
        sw   x6, 12(x0)
        sw   x7, 16(x0)
halt:   jal  x0, halt
`,
  },
  {
    name: 'a loop, and the other shifts still work',
    source: `# halve -37 until it reaches -1, counting the steps; then every shift once more, so that the neighbouring rows are checked too
        addi x1, x0, -37
        addi x2, x0, 0
        addi x3, x0, -1
loop:   srai x1, x1, 1
        addi x2, x2, 1
        bne  x1, x3, loop         # six steps
        sw   x2, 0(x0)
        addi x4, x0, 3
        sll  x5, x2, x4           # 48
        slli x6, x5, 2            # 192
        srl  x7, x6, x4           # 24
        srli x8, x6, 1            # 96
        sra  x9, x6, x4           # 24
        sub  x10, x7, x9          # 0
        slt  x11, x1, x0          # -1 is below 0: 1
        sltu x12, x1, x0          # but not as an unsigned number: 0
        sw   x5, 4(x0)
        sw   x7, 8(x0)
        sw   x8, 12(x0)
        sw   x9, 16(x0)
        sw   x10, 20(x0)
        sw   x11, 24(x0)
        sw   x12, 28(x0)
halt:   jal  x0, halt
`,
  },
];

const TASK = 'This is the single-cycle processor of the standard design with one thing taken out: the arithmetic right shift. '
  + 'Its instruction set has no sra and no srai, and its ALU decoder has no row that selects the shift for them, so a program that uses them stops with an error '
  + 'or gets a wrong value. Add the two instructions back by editing the design\'s tables, without changing anything else. '
  + 'Press Check design: it runs five short programs on your design and on the instruction-level simulator, and reports the first instruction where they differ. '
  + 'Things to find out: which ALUCtrl value the ALU already gives for an arithmetic right shift (the ALU itself does not change); '
  + 'which inputs the ALU decoder reads (ALUOp, is_rtype, funct3 and instr30) and which of them can be x for these two instructions, '
  + 'since sra is R-type and srai is I-type; where in the table the new row may go; and what the instruction set list is for.';

// ---- the pipelined exercises (programs: a dependence is at distance 1 (the next instruction), 2, or 3 or more; a producer in WB is read ----
// ---- through the write-first register file by an instruction 3 behind it, so distances of 3 and more need no forwarding) ----------------
const NOP = '        addi x0, x0, 0\n';
const PIPE = {
  mem: [
    {
      name: 'A result used by the next instruction',
      source: `# every instruction reads the result of the one just before it; the stores come much later
        addi x10, x0, 0x200
        addi x1, x0, 5
        addi x2, x1, 7            # 12
        add  x3, x2, x2           # both operands: 24
        addi x4, x3, -4           # 20
        slli x5, x4, 2            # 80
        xori x6, x5, 0x55
        sw   x2, 0(x10)
        sw   x3, 4(x10)
        sw   x4, 8(x10)
        sw   x5, 12(x10)
        sw   x6, 16(x10)
halt:   jal  x0, halt
`,
    },
    {
      name: 'A result used as store data, an address and a branch operand',
      source: `# the value stored, the register that holds the address and a register compared by a branch are each the result just before
        addi x10, x0, 0x200
${NOP}${NOP}        addi x1, x0, 77
        sw   x1, 0(x10)           # store data: the result just before
        addi x2, x10, 8
        sw   x1, 0(x2)            # address: the result just before
        addi x3, x0, 3
${NOP}        addi x4, x0, 3
        beq  x3, x4, same         # x4 is the result just before
        addi x5, x0, 99           # skipped when the branch is taken
same:   sw   x5, 8(x10)
halt:   jal  x0, halt
`,
    },
  ],
  wb: [
    {
      name: 'A result used two instructions later',
      source: `# results read by the instruction after next, by the next one, and as store data and a branch operand
        addi x10, x0, 0x200
        addi x1, x0, 9
        addi x2, x0, 4
        add  x3, x1, x2           # x1 is two instructions back, x2 one: 13
        sub  x4, x3, x2           # 9
        xor  x5, x4, x3           # 4
        addi x6, x0, 6
        addi x7, x0, 7
        sw   x6, 0(x10)           # store data from two instructions back
        sw   x7, 4(x10)
        addi x8, x0, 1
        addi x9, x0, 2
        bne  x8, x9, skip         # x8 is two instructions back, x9 one
        addi x5, x0, 99           # skipped when the branch is taken
skip:   sw   x3, 8(x10)
        sw   x5, 12(x10)
halt:   jal  x0, halt
`,
    },
    {
      name: 'The newer result wins',
      source: `# two instructions in flight write the same register: the one nearer the reader must be used
        addi x10, x0, 0x200
        addi x1, x0, 1
        addi x1, x0, 2
        add  x2, x1, x1           # 4, not 2
        addi x3, x0, 7
        addi x3, x3, 1
        addi x3, x3, 1            # 9
        sw   x2, 0(x10)
        lw   x4, 0(x10)
        addi x0, x0, 0
        add  x5, x4, x3           # the loaded value, read two instructions after its load: 4 + 9
        sw   x3, 4(x10)
        sw   x5, 8(x10)
halt:   jal  x0, halt
`,
    },
  ],
  stall: [
    {
      name: 'A loaded value used at once',
      source: `# the instruction after a load reads what the load fetches: as an operand, as both operands, as store data
        addi x10, x0, 0x200
        addi x1, x0, 40
        sw   x1, 0(x10)
        lw   x2, 0(x10)
        addi x3, x2, 2            # 42
        lw   x4, 0(x10)
        add  x5, x4, x4           # 80
        lw   x6, 0(x10)
        sw   x6, 8(x10)           # store data: the loaded value
        sw   x3, 12(x10)
        sw   x5, 16(x10)
halt:   jal  x0, halt
`,
    },
    {
      name: 'A loaded value as an address and as a branch operand',
      source: `# a pointer is loaded and used at once as the base of the next load; a loaded value is compared by the next instruction
        addi x10, x0, 0x200
        addi x1, x10, 4
        sw   x1, 0(x10)           # the word at 0x200 points to 0x204
        addi x2, x0, 21
        sw   x2, 4(x10)
        lw   x3, 0(x10)
        lw   x4, 0(x3)            # the base register is the load just before: 21
        beq  x4, x2, same         # the compared register is the load just before
        addi x5, x0, 99           # skipped when the branch is taken
same:   sw   x4, 8(x10)
        sw   x5, 12(x10)
halt:   jal  x0, halt
`,
    },
  ],
};

// ---- the multicycle exercises ----------------------------------------------------------------------------------------------------------
const LUI = [
  {
    name: 'lui on its own',
    source: `# lui puts its immediate, shifted left by 12, into the destination register
        addi x10, x0, 0x200
        lui  x1, 0x12345
        lui  x2, 0xFFFFF          # the top bit is set
        lui  x3, 1
        lui  x4, 0
        lui  x0, 0x777            # a write to x0 is lost
        add  x5, x1, x0
        sw   x1, 0(x10)
        sw   x2, 4(x10)
        sw   x3, 8(x10)
        sw   x4, 12(x10)
        sw   x5, 16(x10)
halt:   jal  x0, halt
`,
  },
  {
    name: 'lui in a loop, with the neighbouring instructions',
    source: `# lui between other instructions, so that the states around it are checked too
        addi x10, x0, 0x200
        addi x2, x0, 3
        addi x3, x0, 0
loop:   lui  x4, 2
        add  x3, x3, x4
        addi x2, x2, -1
        bne  x2, x0, loop         # three times: 0x6000
        auipc x5, 1
        sw   x3, 0(x10)
        sw   x5, 4(x10)
halt:   jal  x0, halt
`,
  },
];
const MULDIV = [
  {
    name: 'Multiply',
    source: `# the four multiplies on operands of both signs, and the instructions beside them
        addi x10, x0, 0x200
        addi x1, x0, 1234
        addi x2, x0, -567
        lui  x3, 0x80000          # the most negative number
        mul    x4, x1, x2
        mulh   x5, x1, x2
        mulhu  x6, x1, x2
        mulhsu x7, x2, x1
        mul    x8, x3, x3
        mulh   x9, x3, x3
        add    x11, x1, x2        # an ordinary R-type instruction
        sub    x12, x1, x2
        sw   x4, 0(x10)
        sw   x5, 4(x10)
        sw   x6, 8(x10)
        sw   x7, 12(x10)
        sw   x8, 16(x10)
        sw   x9, 20(x10)
        sw   x11, 24(x10)
        sw   x12, 28(x10)
halt:   jal  x0, halt
`,
  },
  {
    name: 'Divide and remainder',
    source: `# the four divides, a divisor of zero and the one overflow
        addi x10, x0, 0x200
        addi x1, x0, 1234
        addi x2, x0, -57
        lui  x3, 0x80000
        addi x4, x0, -1
        div  x5, x1, x2
        divu x6, x1, x2
        rem  x7, x1, x2
        remu x8, x1, x2
        div  x9, x1, x0           # division by zero
        rem  x11, x1, x0
        div  x12, x3, x4          # the most negative number divided by -1
        rem  x13, x3, x4
        sw   x5, 0(x10)
        sw   x6, 4(x10)
        sw   x7, 8(x10)
        sw   x8, 12(x10)
        sw   x9, 16(x10)
        sw   x11, 20(x10)
        sw   x12, 24(x10)
        sw   x13, 28(x10)
halt:   jal  x0, halt
`,
  },
];

// ---- the jalr path (DS-4): the target of jalr is rs1 plus the immediate with bit 0 cleared; branches and jal still add to the PC -------
const JALR = [
  {
    name: 'jalr: a call and a return through a register',
    source: `# a call to f through x1 and the return through x5; each jalr's target is a register, not the PC
        addi x10, x0, 0
        addi x1, x0, 24           # the address of f
        jalr x5, 0(x1)            # call f; x5 = 12
        addi x10, x10, 1          # 12: after the return
        sw   x10, 0(x0)
halt:   jal  x0, halt             # 20
f:      addi x10, x10, 100        # 24
        jalr x0, 0(x5)            # return to 12
`,
    limit: 2000,
  },
  {
    name: 'jalr with an offset and an odd address; a branch and jal still from the PC',
    source: `# jalr clears bit 0 of the sum; the branch and the jal after it add their offsets to the PC
        addi x1, x0, 33
        jalr x2, -1(x1)           # to 32; x2 = 8
        addi x3, x0, 7            # skipped
        addi x3, x0, 9            # skipped
        addi x3, x0, 11           # skipped
        addi x3, x0, 13           # skipped
        addi x3, x0, 15           # skipped
        addi x3, x0, 17           # skipped
        beq  x0, x0, 8            # 32: to 40
        addi x4, x0, 1            # skipped
        jal  x6, 8                # 40: to 48; x6 = 44
        addi x4, x0, 2            # skipped
        sw   x2, 0(x0)            # 48
        sw   x3, 4(x0)
        sw   x6, 8(x0)
halt:   jal  x0, halt
`,
    limit: 2000,
  },
];

// DS-5 step 5 (the exit exercise, decision E4 of 2026-11-23): a loaded value used as the second operand, as store data, and as the first
// operand and a branch operand, each by the instruction right after its load
const RTL_LU = [
  {
    name: 'A loaded value as the second operand and as store data',
    source: `# the instruction right after a load reads the loaded register through its second register field
        addi x10, x0, 0x200
        addi x1, x0, 40
        sw   x1, 0(x10)
        lw   x2, 0(x10)
        sub  x3, x1, x2           # second operand: 0
        lw   x4, 0(x10)
        sw   x4, 8(x10)           # store data: the loaded value
        addi x5, x0, 2
        lw   x6, 0(x10)
        add  x7, x5, x6           # second operand: 42
        sw   x3, 12(x10)
        sw   x7, 16(x10)
halt:   jal  x0, halt
`,
  },
  {
    name: 'A loaded value as the first operand',
    source: `# the instruction right after a load reads the loaded register through its first register field
        addi x10, x0, 0x200
        addi x1, x0, 7
        sw   x1, 0(x10)
        lw   x2, 0(x10)
        addi x3, x2, 1            # first operand: 8
        lw   x4, 0(x10)
        beq  x4, x1, eq           # a branch operand: taken
        addi x5, x0, 99           # skipped
eq:     sw   x3, 4(x10)
        sw   x5, 8(x10)
halt:   jal  x0, halt
`,
  },
];

// ---- the exercises ----------------------------------------------------------------------------------------------------------------------
const FLUSH_ROW = (t) => t.hazard.filter((r) => r.load_use === '0' && r.redirect === '1');
const MEM_ROW = (t) => t.forwarding.filter((r) => r.fwd_sel === '10');
const need = (rows, what) => { if (rows.length !== 1) throw new Error(`the shipped design has no single ${what} row`); return rows; };

/**
 * The exercises after add-sra: {id, base, title, task, start(design) -> the starting design, checks}. `start` changes tables of a copy of
 * the shipped design only; the files carry what differs (kit.overlay).
 */
export const EXERCISES = [
  {
    id: 'forward-mem', base: 'riscv-pipe', group: 'design-pipe', title: 'Forward the result from MEM', checks: PIPE.mem,
    task: 'This is the pipelined processor of the standard design with its forwarding taken out: the Forwarding table has no rows, so an instruction in EX always uses the register value read in ID, '
      + 'even when the instruction just ahead of it has not written that register yet. The load-use stall is out as well. '
      + 'Add the forwarding from MEM by editing the table, without changing anything else. '
      + 'Press Check design: it runs two short programs on your design and on the instruction-level simulator, and reports the first instruction where they differ. '
      + 'The programs read a result in the very next instruction or three or more instructions later, and never a loaded value, so they ask for this row and no other.\n\n'
      + 'Things to find out: what the hit flags mem_hit and wb_hit mean for the instruction in EX; which fwd_sel value gives the result of the instruction in MEM; '
      + 'and which input of the row may be x for this case.',
    start(d) {
      const t = d.hardware.tables;
      t.forwarding = [];
      t.hazard = need(FLUSH_ROW(t), 'flush');
    },
  },
  {
    id: 'forward-wb', base: 'riscv-pipe', group: 'design-pipe', title: 'Forward the result from WB, and decide which result wins', checks: PIPE.wb,
    task: 'This is the pipelined processor with forwarding from MEM only: the Forwarding table has the row for the instruction in MEM and none for the instruction in WB, and the load-use stall is out. '
      + 'An instruction that reads a register written two instructions earlier gets a stale value. Add the forwarding from WB by editing the tables, without changing anything else. '
      + 'Press Check design: it runs two short programs on your design and on the instruction-level simulator, and reports the first instruction where they differ. '
      + 'The programs read results one and two instructions after they are produced, and a loaded value only two instructions after its load.\n\n'
      + 'Things to find out: what the pipeline holds in WB when the reader is in EX; what the right result is when the instructions in MEM and in WB both write the register that an operand reads; '
      + 'and how a table that is read from the top can give that answer.',
    start(d) {
      const t = d.hardware.tables;
      t.forwarding = need(MEM_ROW(t), 'MEM forwarding');
      t.hazard = need(FLUSH_ROW(t), 'flush');
    },
  },
  {
    id: 'load-use', base: 'riscv-pipe', group: 'design-pipe', title: 'Stall for a load that is used at once', checks: PIPE.stall,
    task: 'This is the pipelined processor with forwarding from MEM and from WB and no load-use stall: the Hazard unit table has only the row for a taken branch or jump. '
      + 'The data of a load is not available until the load has been through MEM, so forwarding cannot give it to the instruction right behind the load. '
      + 'Add the row that handles this by editing the table, without changing anything else. '
      + 'Press Check design: it runs two short programs on your design and on the instruction-level simulator, and reports the first instruction where they differ.\n\n'
      + 'Things to find out: when load_use is 1; what each of the four outputs (stall_if, stall_id, flush_id, flush_ex) does to the pipeline, which the other row and the datapath show; '
      + 'what the pipeline has to do for one cycle so that the loaded value can be forwarded afterwards; and what redirect should be for this row.',
    start(d) {
      const t = d.hardware.tables;
      t.hazard = need(FLUSH_ROW(t), 'flush');
    },
  },
  {
    // DS-5 step 5: the exit exercise of DS-5 (decision E4 of 2026-11-23: the load-use detection does not compare rs2; not a book fault)
    id: 'rtl-load-use', base: 'riscv-pipe', group: 'design-pipe', title: 'Find the fault in the RTL of the load-use detection', checks: RTL_LU,
    task: 'This is the pipelined processor of the standard design except for one part: g_lu_any, the gate of the load-use detection that says whether the instruction in ID '
      + 'reads the register a load in EX will write, runs its own RTL (see the RTL tab), and that RTL has a fault. The tables and the drawing are those of the standard design, '
      + 'so the fault is found only by reading the RTL. Open the RTL tab, choose g_lu_any_rtl.sv and compile it first: the design does not run until it is (the first compile '
      + 'downloads Yosys). Press Check design: it runs two short programs on your design and on the instruction-level simulator, and reports the first instruction where they differ. '
      + 'Find the fault, correct the RTL, compile it again and press Check design.\n\n'
      + 'Things to find out: what eq_lu_a and eq_lu_b compare (the datapath editor shows what drives them); when the instruction in ID must wait one cycle for a load in EX; '
      + 'which register fields of that instruction the module looks at; and which instructions read their second register field.',
    sources(design, sourceTextFor, LIBRARY) {
      const text = sourceTextFor(design, LIBRARY, 'g_lu_any');
      const faulty = text
        .replace(/^(\/\/ g_lu_any_rtl: the RTL of component g_lu_any) \([^)]*\)\./m, '$1.') // the generated summary names the answer: left out
        .replace('  input  logic [WIDTH-1:0] in0,', '  input  logic [WIDTH-1:0] in0,  // eq_lu_a')
        .replace('  input  logic [WIDTH-1:0] in1,', '  input  logic [WIDTH-1:0] in1,  // eq_lu_b')
        .replace('  output logic [WIDTH-1:0] y\n', '  output logic [WIDTH-1:0] y     // lu_any\n')
        .replace('  assign y = in0 | in1;', '  assign y = in0;');
      if (faulty === text || !faulty.includes('assign y = in0;\n')) throw new Error('rtl-load-use: the generated text of g_lu_any is not the expected one');
      return { g_lu_any: { text: faulty } };
    },
  },
  {
    id: 'add-lui-state', base: 'riscv-multi', group: 'design-multi', title: 'Add the LUI state to the multicycle controller', checks: LUI,
    task: 'This is the multicycle processor of the standard design with one state taken out: LUI. Its column is not in the State outputs table and no transition leads into it or out of it, '
      + 'so after DECODE a lui instruction goes straight back to FETCH and writes nothing. '
      + 'Add the state back by editing the two controller tables, without changing anything else. '
      + 'Press Check design: it runs two short programs on your design and on the instruction-level simulator, and reports the first instruction where they differ.\n\n'
      + 'Things to find out: what lui must put in its destination register and which operand carries the immediate; which ALUOp the ALU decoder turns into the ALU control that passes operand B through; '
      + 'which state ends an instruction whose result is waiting in the ALU output register; and which state codes are free.',
    start(d) {
      const t = d.hardware.tables;
      if (!t.fsm_outputs.columns.some((c) => c.state === 'LUI')) throw new Error('the shipped design has no LUI state');
      t.fsm_outputs.columns = t.fsm_outputs.columns.filter((c) => c.state !== 'LUI');
      t.fsm_next.transitions = t.fsm_next.transitions.filter((r) => r.from !== 'LUI' && r.to !== 'LUI');
    },
  },
  {
    // DS-4 step 6 (the exit criterion's RISC-V part, decision D3): a datapath path with its control column, built in the datapath editor
    id: 'add-jalr-path', base: 'riscv-single', group: 'design', title: 'Build the jalr path: a target multiplexer and its control signal', checks: JALR,
    task: 'This is the single-cycle processor of the standard design with one datapath path taken out: the multiplexer in front of the target adder, and its control signal. '
      + 'The target adder now always adds the immediate to the PC. That is right for the branches and for jal, but jalr jumps to rs1 plus the immediate, so a program that uses jalr goes astray. '
      + 'Build the path again in the datapath editor: add a multiplexer, connect its inputs and its output, give the target adder its new input, add a control signal to the Main decoder, '
      + 'and set that signal in the decoder table for each instruction class. Press Check design: it runs two short programs on your design and on the instruction-level simulator, '
      + 'and reports the first instruction where they differ.\n\n'
      + 'Things to find out: which two values the target adder must be able to start from; which input of the multiplexer each one should be on, and what the select must be for jalr, for the branches and for jal; '
      + 'which instruction classes do not use the target at all, so that their value does not matter; and where on the drawing the new multiplexer fits.',
    ops: [
      { type: 'remove-component', id: 'tm' },
      { type: 'remove-control', id: 'main_decoder', name: 'TargetSrc' },
      { type: 'remove-net', name: 'TargetSrc' },
      { type: 'connect', id: 'tadd', port: 'a', net: 'pc' },
      { type: 'remove-net', name: 'target_base' },
    ],
  },
  {
    id: 'route-m', base: 'riscv-multi-m', group: 'design-multi', title: 'Route the M instructions to the multiply and divide unit', checks: MULDIV,
    task: 'This is the multicycle processor with a multiply and divide unit, with the row of the ALU decoder that selects the unit taken out. The unit is there, and it is chosen when ALUCtrl is 1110 '
      + '(the table of ALU operations does not list that value, because the unit is not the ALU). No row of the ALU decoder gives 1110, so mul, div and the rest are done as ordinary R-type instructions and give wrong values. '
      + 'Add the row by editing the table, without changing anything else. '
      + 'Press Check design: it runs two short programs on your design and on the instruction-level simulator, and reports the first instruction where they differ.\n\n'
      + 'Things to find out: which input of the ALU decoder tells an M instruction from the other R-type instructions (the instruction-field strip below the tables shows where each input comes from); '
      + 'which of the other inputs can be x; and whether the order of the rows matters for this row.',
    start(d) {
      const t = d.hardware.tables;
      const k = t.alu_decoder.findIndex((r) => r.ALUCtrl === '1110');
      if (k < 0) throw new Error('the shipped design has no ALU decoder row for the multiply and divide unit');
      t.alu_decoder.splice(k, 1);
    },
  },
];

/** Reads the application's files from the repository (the design kit asks for them with `fetch`). */
const fileFetch = async (u) => {
  const text = readFileSync(fileURLToPath(u), 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(text) };
};

/** The exercise files and the index: {file name: object}. */
export async function buildFiles() {
  const std = standardDesign();
  const row = std.hardware.tables.alu_decoder.findIndex((r) => r.ALUCtrl === '1101');
  if (row < 0 || std.hardware.tables.alu_decoder[row].used_by !== 'sra, srai') throw new Error('the standard ALU decoder has no sra, srai row');
  const alu = std.hardware.tables.alu_decoder.filter((_, i) => i !== row);
  const isa = std.hardware.isa.filter((m) => m !== 'sra' && m !== 'srai');
  const id = 'add-sra';
  const files = {
    [`${id}.json`]: {
      _copyright: COPY, format: 'risc-vista-exercise', version: 1, arch: 'riscv', title: 'Add sra and srai to the processor', task: TASK, lang: 'asm',
      design: { base: 'riscv-single', tables: { alu_decoder: alu }, isa },
      checks: CHECKS,
    },
  };
  const index = [{ id, file: `${id}.json`, group: 'design', title: 'Add sra and srai to the processor', lang: 'asm', base: 'riscv-single' }];

  const saved = globalThis.fetch;
  globalThis.fetch = fileFetch;
  try {
    const { createKit } = await import('../src/arch/riscv/design-kit.js');
    const kits = {};
    for (const ex of EXERCISES) {
      kits[ex.base] ??= await createKit(pathToFileURL(ROOT), ex.base);
      const kit = kits[ex.base];
      const shipped = await kit.shipped();
      let design;
      if (ex.sources) { // DS-5 step 5: a component starts with its own (faulty) RTL; the pending error (not compiled yet) is expected
        const { sourceTextFor } = await import('../src/hdl/emit-sv.js');
        const { LIBRARY } = await import('../src/hdl/library.js');
        const sources = ex.sources(shipped, sourceTextFor, LIBRARY);
        const start = kit.rebuild(clone(shipped), { sources });
        if (kit.validate(start).some((p) => p.severity === 'error' && !p.pending)) throw new Error(`${ex.id}: the starting design has an error`);
        design = { base: ex.base, sources };
      } else if (ex.ops) { // DS-4: a datapath taken out, carried as operations on the base design (the kit's rebuild applies them)
        const start = kit.rebuild(clone(shipped), { ops: ex.ops });
        if (kit.validate(start).some((p) => p.severity === 'error')) throw new Error(`${ex.id}: the starting design has an error`);
        design = { base: ex.base, ops: ex.ops };
      } else {
        const start = clone(shipped);
        ex.start(start);
        const overlay = kit.overlay(start, shipped);
        if (!overlay || !Object.keys(overlay.tables).length) throw new Error(`${ex.id}: the starting design does not differ from the shipped one in a table`);
        if (kit.validate(start).some((p) => p.severity === 'error')) throw new Error(`${ex.id}: the starting design has an error`);
        design = { base: ex.base, tables: overlay.tables, ...(overlay.isa ? { isa: overlay.isa } : {}) };
      }
      files[`${ex.id}.json`] = {
        _copyright: COPY, format: 'risc-vista-exercise', version: 1, arch: 'riscv', title: ex.title, task: ex.task, lang: 'asm',
        design,
        checks: ex.checks,
      };
      index.push({ id: ex.id, file: `${ex.id}.json`, group: ex.group, title: ex.title, lang: 'asm', base: ex.base });
    }
  } finally { globalThis.fetch = saved; }
  files['index.json'] = {
    _copyright: COPY,
    groups: {
      design: 'Processor design (opens the design workspace)',
      'design-multi': 'Multicycle processor design (opens the design workspace)',
      'design-pipe': 'Pipelined processor design (opens the design workspace)',
    },
    exercises: index,
  };
  return files;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const check = process.argv.includes('--check');
  let differ = 0;
  if (!check) mkdirSync(DIR, { recursive: true });
  for (const [name, obj] of Object.entries(await buildFiles())) {
    const path = join(DIR, name);
    const text = `${JSON.stringify(obj, null, 1)}\n`;
    if (check) {
      let old = '';
      try { old = readFileSync(path, 'utf8'); } catch { /* missing */ }
      if (old !== text) { console.log(`DIFFERS content/designs/exercises/${name}`); differ++; }
    } else writeFileSync(path, text);
  }
  if (!check) console.log('written content/designs/exercises/');
  process.exitCode = differ ? 1 : 0;
}
