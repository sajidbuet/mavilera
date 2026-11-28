// hazard3/index.js -- the Hazard3 module on the contract (spec W-D29; HDL Design Studio DS-7 step 2, decisions F2, F12, G1, G3 of
// 2026-11-26): RV32IM programs for Hazard3 v1.1.1 (Luke Wren) in the application's own system h3_soc (soc.js, rtl/h3_soc.v). Its engine
// is the shared instruction-level simulator set up as that system (system.js, engine.js); Hazard3 itself, from the pack (pack.js), runs
// in the three-stage view (step 3). The assembler is the shared RISC-V assembler with the module's profile; the start-up (startup.js)
// is placed before the student's files. On the landing page after the Pico 2 since its lockup was approved (G2, 2026-11-26).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { CONTRACT_VERSION } from '../contract.js';
import { assemble as rvAssemble, usage, PSEUDOS, DIRECTIVES } from '../../asm/assembler.js';
import { disassemble, disassembleAlias } from '../../asm/disassembler.js';
import { ABI_NAMES, INSTRUCTIONS, decodeMnemonic, formatOf, fields as rvFields } from '../../isa/encoding.js';
import { create, REG_IDS } from './engine.js';
import { H3_ISS_PROFILE, SRAM_BYTES, STACK_TOP } from './system.js';
import { CONSOLE, STOP_BASE } from './soc.js';
import { startupSource, STARTUP_NAME } from './startup.js';
import { HAZARD3_STRINGS as S } from './strings.js';

export const DEFAULT_SOURCE = `# Hazard3: print a line and exit with a code
        .data
msg:    .string "Hello from Hazard3\\n"

        .text
main:   li    a0, 1           # file 1: the console
        la    a1, msg         # the bytes
        li    a2, 19          # how many
        li    a7, 64          # write
        ecall
        li    a0, 0           # exit code
        li    a7, 93          # exit
        ecall
`;

/**
 * The program of the student's files: the start-up first (at 0, where Hazard3 starts), continuing at the program's _start or main if it
 * defines one (the assembler's entry rule, decided on the student's files alone), else at its first instruction. The entry is always 0.
 */
function assemble(files) {
  const own = rvAssemble(files, { profile: H3_ISS_PROFILE });
  const entry = ['_start', 'main'].find((l) => own.symbols.has(l)) ?? null;
  const p = rvAssemble([{ name: STARTUP_NAME, text: startupSource(entry) }, ...files], { profile: H3_ISS_PROFILE });
  const at = (e) => ({ severity: 'error', file: e.file, line: e.line, column: e.column, ...(e.length !== undefined ? { length: e.length } : {}) });
  p.diagnostics = [
    ...p.errors.map((e) => ({ ...at(e), message: e.message })),
    ...p.profileErrors.map((e) => ({ ...at(e), kind: 'profile', message: e.message ?? `${e.mnemonic}: not in RV32IM with machine-mode instructions` })),
  ];
  for (const row of p.listing) { row.size = 4; row.text ??= ''; }
  p.data = p.dataListing;
  p.assembled = p.ok;
  p.ok = p.ok && p.profileErrors.length === 0;
  p.entry = 0;
  p.symbols = Object.fromEntries(p.symbols);
  p.files = files;
  p.profile = 'hazard3';
  return p;
}

const SHORT = { funct7: 'funct7', rs2: 'rs2', rs1: 'rs1', funct3: 'f3', rd: 'rd', opcode: 'opcode' };
/** Encoding fields for the inspector. */
function fields(word) {
  const fmt = formatOf(decodeMnemonic(word));
  if (!fmt) return [];
  return rvFields(word, fmt).map((f) => {
    const reg = f.name === 'rd' || f.name === 'rs1' || f.name === 'rs2';
    return { name: f.name, bits: f.hi === f.lo ? `${f.hi}` : `${f.hi}:${f.lo}`, value: f.value, short: SHORT[f.name] ?? 'imm',
      meaning: reg ? `x${f.value} (${ABI_NAMES[f.value]})` : '' };
  });
}

const REGS = [...ABI_NAMES, 'fp', ...REG_IDS];
const editor = {
  mnemonics: [...Object.keys(INSTRUCTIONS), ...PSEUDOS].sort(),
  registers: REGS,
  directives: [...DIRECTIVES],
  detail: (word, kind) => (kind === 'mnemonic' ? usage(word) ?? word : ''),
};

const off = (reason) => ({ enabled: false, reason });

export const descriptor = {
  contract: CONTRACT_VERSION,
  id: 'hazard3',
  name: 'Hazard3',
  strings: S,
  capabilities: {
    ...Object.fromEntries(['assembler', 'backStep', 'breakpoints', 'watchpoints', 'stepOver', 'callStack', 'runToCursor', 'share'].map((k) => [k, true])),
    cLanguage: off('cRiscvOnly'),
    worker: off('noWorker'),
    imageImport: off('noImage'),
    memoryModel: off('noDevices'), cache: off('noDevices'), devices: off('noDevices'), traps: off('noDevices'),
    compare: off('oneProcessor'),
    waveform: true,
    ...Object.fromEntries(['scratch', 'gccImport', 'dataIO', 'uninitCheck', 'exercises', 'exportTrace', 'exportGolden', 'exportImage']
      .map((k) => [k, off('notYet')])),
  },
  language: {
    id: 'asm', extension: '.s', comment: '#', defaultSource: DEFAULT_SOURCE,
    assemble, fields,
    disassemble: (word, address, { aliases = false, names = 'abi' } = {}) => (aliases ? disassembleAlias : disassemble)(word, address, names),
    disassembly: { aliases: true, names: ['abi', 'x'] },
    editor,
  },
  registers: {
    groups: [{ id: 'x', label: S.registerGroup, registers: REG_IDS.map((id, i) => ({
      id, name: id, aliases: i === 8 ? [ABI_NAMES[i], 'fp'] : [ABI_NAMES[i]], width: 32, ...(i === 0 ? { zero: true } : {}),
    })) }],
    pc: 'pc',
    roles: { sp: 'x2', fp: 'x8' },
  },
  addressSpace: {
    addressBits: 32, unitBits: 8, wordBytes: 4, endianness: 'little',
    regions: [
      { name: 'SRAM', base: 0, size: SRAM_BYTES, kind: 'ram' },
      { name: 'CONSOLE, EXIT', base: CONSOLE, size: 8, kind: 'device' },
      { name: 'STOP', base: STOP_BASE, size: 0x10000, kind: 'device' },
    ],
  },
  engine: {
    create,
    profiles: [{ id: 'hazard3', label: S.profileNames.hazard3, memory: 'unified', stackTop: STACK_TOP }],
  },
  views: [
    { id: 'isa', label: S.viewIsa, icon: 'chip', kind: 'isa' },
    // DS-7 step 3: Hazard3's RTL, cycle by cycle; the view and the pack's netlist load with its tab (WS-N-011; decisions F3, F11, G1)
    { id: 'stages', label: S.viewStages, icon: 'pipeline', kind: 'datapath', profile: 'hazard3', load: async () => {
      const [{ ThreeStageView, threeStageInstance }, pack, { H3_MODULE_KEEP }] = await Promise.all([import('./ui/three-stage-view.js'), import('./pack.js'), import('./signals.js')]);
      let netlist = null; let failed = null;
      // the single-file offline build (WS-N-002), opened from the disk, cannot fetch the pack beside it: say so without a request
      // (P1-R4 step 12, 2026-11-28: the module smoke's offline check found the blocked fetch)
      if (location.protocol === 'file:') failed = new pack.Hazard3PackError('network', S.stages.packOffline);
      else {
        try {
          const p = await pack.probe(new URL(pack.PACK_DIR, document.baseURI).href, { keep: H3_MODULE_KEEP });
          netlist = await pack.loadNetlist(p);
        } catch (e) { failed = e; }
      }
      return { create: (ctx) => threeStageInstance(new ThreeStageView(netlist, failed), ctx) };
    } },
  ],
  // the lockup approved by the author, 2026-11-26 (G2); help and documentation, DS-7 step 5
  content: { templates: 'content/hazard3/templates/index.json', logo: 'mavilera-logo-hazard3.svg',
    help: 'content/hazard3/help/help.json', docs: 'content/hazard3/help/docs/index.html' },
};
