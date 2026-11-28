// design-fields.test.mjs -- the instruction fields each table column reads (HDL Design Studio DS-3 step 4b; contract v16 DRAFT, DesignKit.fields):
// the mapping traced from the wiring of all five shipped designs (main decoder, ALU decoder, branch condition, mext, the multicycle controller,
// the forwarding and hazard inputs with their pipeline stages), a design edited in its wiring mapping to the new bits, a column whose source
// cannot be traced getting no mark, the formats taken from the encoding table, the row's format and bit pattern, and the colour tokens of
// src/ui/theme.css (3:1 against the surfaces). It says nothing about the book's RTL and is not the verification record of spec §15.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createKit } from '../src/arch/riscv/design-kit.js';
import { FORMAT_FIELDS } from '../src/isa/encoding.js';
import { readers } from '../src/ui/design-fields.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BASE = pathToFileURL(`${ROOT}${ROOT.endsWith('/') || ROOT.endsWith('\\') ? '' : '/'}`);
globalThis.fetch = async (u) => { const text = readFileSync(fileURLToPath(u), 'utf8'); return { ok: true, status: 200, json: async () => JSON.parse(text) }; };

const IDS = ['riscv-single', 'riscv-multi', 'riscv-multi-m', 'riscv-pipe', 'riscv-pipe-m'];
const kits = {};
const designs = {};
for (const id of IDS) { kits[id] = await createKit(BASE, id); designs[id] = await kits[id].shipped(); }
const fieldsOf = (id, d = designs[id]) => kits[id].fields(d);
/** The bit chips of a column as text: "name [hi:lo]" with the stage when there is one. */
const bits = (f, table, col) => (f.columns[table]?.[col]?.bits ?? []).map((b) => `${b.name} [${b.hi === b.lo ? b.hi : `${b.hi}:${b.lo}`}]${b.stage ? ` ${b.stage}` : ''}`);
const derived = (f, table, col) => (f.columns[table]?.[col]?.derived ?? []).map((d) => `${d.names.join(',')} <- ${d.unit}${d.stage ? ` ${d.stage}` : ''}`);
const withNet = (d, comp, port, net) => { const o = structuredClone(d); o.hardware.components.find((c) => c.id === comp).connect[port] = net; return o; };

test('the formats come from the encoding table: every format covers bits 31..0 once, and the B and J immediates are split into their pieces', () => {
  const f = fieldsOf('riscv-single');
  assert.equal(f.width, 32);
  assert.equal(f.base, 'R');
  assert.deepEqual(f.formats.map((x) => x.id), Object.keys(FORMAT_FIELDS));
  for (const fmt of f.formats) {
    const covered = fmt.fields.flatMap((x) => Array.from({ length: x.hi - x.lo + 1 }, (_, k) => x.hi - k));
    assert.deepEqual(covered, Array.from({ length: 32 }, (_, k) => 31 - k), `${fmt.id} covers 31..0 in order`);
  }
  const names = (id) => f.formats.find((x) => x.id === id).fields.map((x) => `${x.name}[${x.hi}:${x.lo}]`);
  assert.deepEqual(names('B'), ['imm[12][31:31]', 'imm[10:5][30:25]', 'rs2[24:20]', 'rs1[19:15]', 'funct3[14:12]', 'imm[4:1][11:8]', 'imm[11][7:7]', 'opcode[6:0]']);
  assert.deepEqual(names('J'), ['imm[20][31:31]', 'imm[10:1][30:21]', 'imm[11][20:20]', 'imm[19:12][19:12]', 'rd[11:7]', 'opcode[6:0]']);
  assert.deepEqual(names('R'), ['funct7[31:25]', 'rs2[24:20]', 'rs1[19:15]', 'funct3[14:12]', 'rd[11:7]', 'opcode[6:0]']);
});

for (const id of IDS) {
  test(`${id}: the main decoder reads opcode [6:0]; the ALU decoder funct3 [14:12] and funct7 bit 5 [30]; the branch condition funct3; ALUOp is derived`, () => {
    const f = fieldsOf(id);
    assert.deepEqual(bits(f, 'main_decoder', 'op'), ['opcode [6:0]']);
    assert.deepEqual(bits(f, 'alu_decoder', 'funct3').map((s) => s.replace(/ ID\/EX$/, '')), ['funct3 [14:12]']);
    assert.deepEqual(bits(f, 'alu_decoder', 'instr30'), ['funct7[5] [30]']);
    assert.deepEqual(bits(f, 'alu_decoder', 'is_rtype'), ['opcode[5] [5]']);
    assert.deepEqual(bits(f, 'branch_cond', 'funct3').map((s) => s.replace(/ ID\/EX$/, '')), ['funct3 [14:12]']);
    assert.deepEqual(bits(f, 'alu_decoder', 'ALUOp'), []);
    assert.deepEqual(derived(f, 'alu_decoder', 'ALUOp'), [`ALUOp <- ${id.startsWith('riscv-multi') ? 'State outputs' : 'Main decoder'}`]);
    assert.deepEqual(derived(f, 'branch_cond', 'BranchTaken'), [`zero,lt,ltu <- ALU${id.startsWith('riscv-pipe') ? ' ID/EX' : ''}`]);
  });
}

for (const id of ['riscv-multi-m', 'riscv-pipe-m']) {
  test(`${id}: mext reads instr[25] (funct7 bit 0) and the opcode bit that is_rtype is`, () => {
    assert.deepEqual(bits(fieldsOf(id), 'alu_decoder', 'mext').sort(), ['funct7[0] [25]', 'opcode[5] [5]']);
  });
}
for (const id of ['riscv-single', 'riscv-multi', 'riscv-pipe']) {
  test(`${id}: no mext column`, () => assert.equal(fieldsOf(id).columns.alu_decoder.mext, undefined));
}

for (const id of ['riscv-multi', 'riscv-multi-m']) {
  test(`${id}: the controller's tables: the next-state table reads the opcode and the state register; the state outputs read the state`, () => {
    const f = fieldsOf(id);
    assert.deepEqual(bits(f, 'fsm_next', 'on'), ['opcode [6:0]']);
    assert.deepEqual(bits(f, 'fsm_next.classes', 'op'), ['opcode [6:0]']);
    assert.deepEqual(bits(f, 'fsm_next', 'from'), []);
    assert.deepEqual(derived(f, 'fsm_next', 'from'), ['next <- Next state: transitions']);
    assert.deepEqual(derived(f, 'fsm_outputs', 'code'), ['next <- Next state: transitions']);
    assert.equal(f.columns.fsm_outputs.state, undefined, 'the state name is not an input');
  });
}

for (const id of ['riscv-pipe', 'riscv-pipe-m']) {
  test(`${id}: forwarding and hazard inputs are derived from rd, rs1 and rs2 with the pipeline register that holds each`, () => {
    const f = fieldsOf(id);
    const mem = bits(f, 'forwarding', 'mem_hit');
    assert.ok(mem.includes('rd [11:7] EX/MEM') && mem.includes('rs1 [19:15] ID/EX') && mem.includes('rs2 [24:20] ID/EX'), mem.join('; '));
    assert.ok(!mem.some((s) => s.startsWith('rd') && s.endsWith('MEM/WB')));
    assert.deepEqual(derived(f, 'forwarding', 'mem_hit'), ['RegWrite <- Main decoder EX/MEM']);
    const wb = bits(f, 'forwarding', 'wb_hit');
    assert.ok(wb.includes('rd [11:7] MEM/WB') && wb.includes('rs1 [19:15] ID/EX'), wb.join('; '));
    assert.deepEqual(derived(f, 'forwarding', 'wb_hit'), ['RegWrite <- Main decoder MEM/WB']);
    const lu = bits(f, 'hazard', 'load_use');
    assert.ok(lu.includes('rd [11:7] ID/EX') && lu.includes('rs1 [19:15] IF/ID') && lu.includes('rs2 [24:20] IF/ID'), lu.join('; '));
    assert.deepEqual(derived(f, 'hazard', 'load_use'), ['ResultSel <- Main decoder ID/EX']);
    assert.deepEqual(derived(f, 'hazard', 'redirect').sort(), ['BranchTaken <- Branch condition ID/EX', 'Jump,Branch <- Main decoder ID/EX']);
    assert.deepEqual(bits(f, 'hazard', 'redirect'), [], 'the constant-0 predictor gate leaves no instruction bit under redirect');
    assert.equal(f.columns.hazard.stall_if, undefined, 'an output is not marked');
  });
}

test('an edited design maps to the new bits: funct3 sliced from another place is read there; a column with no source gets no mark', () => {
  const d = designs['riscv-single'];
  const moved = structuredClone(d);
  moved.hardware.components.find((c) => c.id === 's_funct3').params.lsb = 20;
  assert.deepEqual(bits(fieldsOf('riscv-single', moved), 'alu_decoder', 'funct3'), ['rs2[2:0] [22:20]']);
  assert.deepEqual(bits(fieldsOf('riscv-single', moved), 'branch_cond', 'funct3'), ['rs2[2:0] [22:20]'], 'the branch condition shares the net');
  const orphan = withNet(d, 'alu_decoder', 'funct3', 'no_such_net');
  const f = fieldsOf('riscv-single', orphan);
  assert.equal(f.columns.alu_decoder.funct3, undefined);
  assert.deepEqual(bits(f, 'alu_decoder', 'instr30'), ['funct7[5] [30]'], 'the other columns keep their marks');
  const noWord = structuredClone(d);
  noWord.hardware.components = noWord.hardware.components.filter((c) => c.type !== 'immediate_generator');
  assert.equal(fieldsOf('riscv-single', noWord), null, 'no instruction word: no map');
  assert.equal(kits['riscv-single'].fields({}), null);
});

test('a row has a format and a bit pattern: the opcode of a class, funct3 and funct7 bit 5 of an ALU row, a branch row, a state transition', () => {
  const f = fieldsOf('riscv-single');
  const tables = kits['riscv-single'].tables(designs['riscv-single']);
  const col = (t, name, key = 'class') => tables.find((x) => x.id === t).items.findIndex((i) => i.cells[key] === name);
  const pat = (r, lo, hi) => Array.from({ length: hi - lo + 1 }, (_, k) => r.bits[hi - k] ?? '.').join('');
  const br = f.row('main_decoder', col('main_decoder', 'branch'));
  assert.equal(br.format, 'B');
  assert.equal(pat(br, 0, 6), '1100011');
  assert.equal(f.row('main_decoder', col('main_decoder', 'R')).format, 'R');
  assert.equal(f.row('main_decoder', col('main_decoder', 'lw')).format, 'I');
  assert.equal(f.row('main_decoder', col('main_decoder', 'sw')).format, 'S');
  assert.equal(f.row('main_decoder', col('main_decoder', 'jal')).format, 'J');
  assert.equal(f.row('main_decoder', col('main_decoder', 'lui')).format, 'U');
  const sub = tables.find((x) => x.id === 'alu_decoder').items.findIndex((i) => i.cells.used_by === 'sub');
  const r = f.row('alu_decoder', sub);
  assert.equal(r.format, null, 'the ALU decoder does not decode an opcode: the strip keeps its default');
  assert.equal(pat(r, 12, 14), '000');
  assert.equal(r.bits[30], '1');
  const blt = tables.find((x) => x.id === 'branch_cond').items.findIndex((i) => i.cells.instr === 'blt');
  assert.equal(f.row('branch_cond', blt).format, 'B');
  assert.equal(pat(f.row('branch_cond', blt), 12, 14), '100');
  assert.equal(f.row('main_decoder', 99), null);
  const m = fieldsOf('riscv-multi');
  const mt = kits['riscv-multi'].tables(designs['riscv-multi']);
  const tr = mt.find((x) => x.id === 'fsm_next').items;
  assert.equal(m.row('fsm_next', tr.findIndex((i) => i.cells.on === 'branch')).format, 'B');
  assert.equal(m.row('fsm_next', tr.findIndex((i) => i.cells.on === 'lw, sw')).format, null, 'two formats: no format');
  assert.equal(m.row('fsm_next', 0).format, null, 'always: no format');
  const cl = mt.find((x) => x.id === 'fsm_next.classes').items.findIndex((i) => i.cells.class === 'jalr');
  assert.equal(m.row('fsm_next.classes', cl).format, 'I');
  assert.equal(pat(m.row('fsm_next.classes', cl), 0, 6), '1100111');
  assert.equal(m.row('fsm_outputs', 0).format, null);
  // a row whose input is not plain wiring of instruction bits has no pattern: forwarding is derived
  const p = fieldsOf('riscv-pipe');
  assert.deepEqual(p.row('forwarding', 0).bits, {});
});

test('a gate input fixed by a constant is pruned: and with 0 and or with 1 leave nothing, and with 1 and or with 0 keep the other input', () => {
  const redirect = (op, value) => {
    const d = structuredClone(designs['riscv-pipe']);
    d.hardware.components.find((c) => c.id === 'c_no_predictor').params.value = value;
    d.hardware.components.find((c) => c.id === 'g_pred_if').params.op = op;
    return bits(fieldsOf('riscv-pipe', d), 'hazard', 'redirect');
  };
  assert.deepEqual(redirect('and', 0), []);
  assert.deepEqual(redirect('or', 1), []);
  assert.deepEqual(redirect('and', 1), ['opcode [6:0] ID/EX'], 'the branch test reads the opcode in IF; the register carries it to ID/EX');
  assert.deepEqual(redirect('or', 0), ['opcode [6:0] ID/EX']);
});
test('the reverse mapping (step 4c): the tables whose columns read a field, by the bits of the chips; a derived signal does not count; a field no column reads has none', () => {
  const ids = (id, hi, lo, d = designs[id]) => readers(fieldsOf(id, d), hi, lo).sort();
  const titles = (id, list) => list.map((t) => kits[id].tables(designs[id]).find((x) => x.id === t).title);
  assert.deepEqual(titles('riscv-single', ids('riscv-single', 14, 12)).sort(), ['ALU decoder', 'Branch condition'], 'funct3');
  assert.deepEqual(titles('riscv-single', ids('riscv-single', 6, 0)).sort(), ['ALU decoder', 'Main decoder'], 'opcode: the main decoder, and the ALU decoder through is_rtype (opcode bit 5)');
  assert.deepEqual(ids('riscv-single', 31, 25), ['alu_decoder'], 'funct7 through its bit 5 (instr30)');
  assert.deepEqual(ids('riscv-single', 11, 7), [], 'rd: no table reads it');
  assert.deepEqual(ids('riscv-single', 19, 15), [], 'rs1');
  assert.deepEqual(titles('riscv-pipe', ids('riscv-pipe', 11, 7)).sort(), ['Forwarding', 'Hazard unit'], 'rd, through EX/MEM, MEM/WB and ID/EX');
  assert.deepEqual(titles('riscv-pipe', ids('riscv-pipe', 19, 15)).sort(), ['Forwarding', 'Hazard unit']);
  assert.deepEqual(ids('riscv-pipe-m', 25, 25), ['alu_decoder'], 'funct7 bit 0: mext');
  assert.deepEqual(ids('riscv-pipe', 25, 25), [], 'no mext without M');
  assert.deepEqual(ids('riscv-multi', 6, 0), ['alu_decoder', 'fsm_next', 'fsm_next.classes', 'main_decoder']);
  const moved = structuredClone(designs['riscv-single']);
  moved.hardware.components.find((c) => c.id === 's_funct3').params.lsb = 20;
  assert.deepEqual(ids('riscv-single', 14, 12, moved), []);
  assert.deepEqual(ids('riscv-single', 22, 20, moved), ['alu_decoder', 'branch_cond'], 'an edited design: the field it reads now');
});
// --- the colours: tokens in theme.css for light and dark, field boundaries at least 3:1 against the surfaces, text 4.5:1 on the tints ---
const css = readFileSync(new URL('../src/ui/theme.css', import.meta.url), 'utf8');
const ROLES = ['opcode', 'rd', 'rs1', 'rs2', 'funct3', 'funct7', 'imm'];
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lum = (c) => { const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const token = (block, name) => new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(block)?.[1];
const blocks = {
  light: css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')),
  darkSystem: css.slice(css.indexOf(':root:not([data-theme]) {'), css.indexOf('/* View')),
  darkTheme: css.slice(css.indexOf(':root[data-theme="dark"], :root[data-theme="dim"]'), css.indexOf('/* Dim:')),
};
for (const [name, surfaces, text] of [['light', ['#ffffff', '#f7f9fc', '#ecf1f8'], '#0b2a55'], ['darkSystem', ['#101a2b', '#142034', '#1a283e'], '#e3eaf4'], ['darkTheme', ['#101a2b', '#142034', '#1a283e'], '#e3eaf4']]) {
  test(`the field colour tokens of ${name}: a border token for each role, 3:1 against the surfaces`, () => {
    for (const r of ROLES) {
      const line = token(blocks[name], `--f-${r}-line`);
      assert.ok(line, `--f-${r}-line is defined for ${name}`);
      for (const s of surfaces) assert.ok(ratio(rgb(line), rgb(s)) >= 3, `${r} ${line} on ${s}: ${ratio(rgb(line), rgb(s)).toFixed(2)}`);
    }
  });
}
test('the field tints under the text of the strip: 4.5:1 in light', () => {
  for (const r of ROLES) assert.ok(ratio(rgb('#0b2a55'), rgb(token(blocks.light, `--f-${r}`))) >= 4.5, r);
});
