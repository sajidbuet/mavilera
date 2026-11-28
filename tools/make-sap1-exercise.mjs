// make-sap1-exercise.mjs -- writes the SAP-1 design exercise of content/sap-1/design-exercises/ (HDL Design Studio DS-4 step 6, decision
// D4; the exit criterion "a student builds SAP-1 from components"): the shipped design (content/sap-1/designs/sap1.json) with every unit but the
// W bus, the memory and the control (the control matrix table, the ring counter and its stop logic) taken out, carried as datapath
// operations on the shipped design, which the student builds again in the datapath editor. The starting design has errors by intent
// (`incomplete: true`: the bus reads nets nothing drives yet); Check design runs once they are mended. The check programs are written for
// MAVILERA; the answer is the shipped design, so nothing here holds a solution beyond the names the bus and the control already read.
//   node tools/make-sap1-exercise.mjs [--check]
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIR = join(ROOT, 'content/sap-1/design-exercises');
const COPY = 'Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0. Rights class: content (Apache-2.0). A design exercise written for MAVILERA (spec WS-F-156), not taken from any textbook; produced by tools/make-sap1-exercise.mjs.';

/** The units the student builds: the program counter and its incrementer, MAR, IR and its fields, A, B, OUT and the adder-subtracter. */
export const TAKEN_OUT = ['pc', 'one4', 'pc_inc', 'pc_w', 'mar', 'ir', 'ir_op', 'ir_addr', 'ir_w', 'a', 'b', 'out', 'alu'];

const CHECKS = [
  {
    name: 'LDA, ADD and OUT: 20 + 22',
    source: `; load, add and show the sum
        LDA x
        ADD y
        OUT
        HLT
        ORG 0EH
x:      DB 20
y:      DB 22
`,
    limit: 50,
  },
  {
    name: 'SUB twice, past zero',
    source: `; subtract 7 from 5 twice: eight-bit numbers wrap around
        LDA x
        SUB y
        OUT
        SUB y
        OUT
        HLT
        ORG 0EH
x:      DB 5
y:      DB 7
`,
    limit: 50,
  },
];

const TASK = 'This is SAP-1 with only its W bus, its memory and its control left: the control matrix table, the ring counter of the timing states and the logic that stops the clock. '
  + 'The program counter, the memory address register, the instruction register, the accumulator A, the register B, the output register and the adder-subtracter are not there. '
  + 'Build them in the datapath editor from the palette and connect them, so that the computer runs programs again. '
  + 'The bus and the control already name the nets they read and drive (A, the ALU result, the control signals such as Lm, La or Ep), and the view reads the registers by their nets A, B, OUT, PC, IR and MAR: '
  + 'the checks list says what is still missing. Press Check design once the checks show no error: it runs two short programs on your design and on the bus model, instruction by instruction, and reports the first instruction where they differ.\n\n'
  + 'Things to find out: which unit drives the bus when each enable is on, and which nets the bus reads for them; how wide each register is (the addresses are 4 bits, the data 8); '
  + 'how the program counter counts on (an adder and a constant); which bits of IR are the opcode the control reads and which are the address that goes back to the bus; '
  + 'and which control signal loads each register.';

export function buildFiles() {
  const id = 'build-sap1';
  const title = 'Build SAP-1 from components';
  return {
    [`${id}.json`]: {
      _copyright: COPY, format: 'risc-vista-exercise', version: 1, arch: 'sap-1', title, task: TASK, lang: 'asm',
      design: { base: 'sap1', incomplete: true, ops: TAKEN_OUT.map((c) => ({ type: 'remove-component', id: c })) },
      checks: CHECKS,
    },
    'index.json': {
      _copyright: COPY,
      groups: { 'design-sap1': 'SAP-1 design (opens the design workspace)' },
      exercises: [{ id, file: `${id}.json`, group: 'design-sap1', title, lang: 'asm', base: 'sap1' }],
    },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const check = process.argv.includes('--check');
  let differ = 0;
  if (!check) mkdirSync(DIR, { recursive: true });
  for (const [name, obj] of Object.entries(buildFiles())) {
    const path = join(DIR, name);
    const text = `${JSON.stringify(obj, null, 1)}\n`;
    if (check) {
      let old = '';
      try { old = readFileSync(path, 'utf8'); } catch { /* missing */ }
      if (old !== text) { console.log(`DIFFERS content/sap-1/design-exercises/${name}`); differ++; }
    } else writeFileSync(path, text);
  }
  if (!check) console.log('written content/sap-1/design-exercises/');
  process.exitCode = differ ? 1 : 0;
}
