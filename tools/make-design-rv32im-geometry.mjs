// make-design-rv32im-geometry.mjs -- writes the drawing of the application's own RV32IM five-stage pipelined processor (HDL Design Studio
// DS-3b step 4, roadmap §9.5, decision D4): content/geometry/rv32i.json, in the geometry schema of content/geometry/ch08.json
// (docs/ui/datapath-schematics.md). The drawing is MAVILERA's own: every coordinate below is written from this design (the nets and
// components of content/designs/riscv-rv32im.json), in cm with y up, traced from no figure of the book or of any other source and
// derived from no existing geometry file. A wire's `signal` is a net name of the design, so the width of its bus-width marker is the
// width of the net; control signals are dashed stubs named at their destination, as in the other drawings.
//
// Layout: the five stages left to right (IF, ID, EX, MEM, WB) between the pipeline registers r1 (IF/ID) to r4 (MEM/WB). r2, r3 and r4
// are drawn as a data part and a control part above it (r2_c, r3_c, r4_c); between the two parts of ID/EX runs a gap, in which the
// operand feedback of a held EX instruction and the redirect to the PC pass. The control unit (main decoder, ALU decoder, legality) is
// at the top of ID, the operand select, the immediate generator, the event detector and the register file below it. EX has the
// forwarding multiplexers, the operand multiplexer, the ALU with the multiply and divide unit above it, the branch condition and the
// redirect, the target adder (top row), the environment-call decode. MEM has the alignment check, the store alignment, the data memory
// and the event update, WB the load extension, the result multiplexer, the register write enable and the stop detection. Along the
// bottom: the hazard unit and the stall and enable unit with their inputs and outputs as stubs, and the returns of ALU result of MEM
// and of the result of WB to the forwarding multiplexers and the register file.
//
//   node tools/make-design-rv32im-geometry.mjs [--check]     (--check writes nothing and exits 1 where the file differs)
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rv32imDesign } from './make-design-rv32im.mjs';
import { checkJunctions } from '../src/ui/schematic.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const rnd = (v) => +v.toFixed(4);
export const GEOMETRY_FILE = 'content/geometry/rv32i.json';
const COPY = 'Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0. Rights class: content (original to MAVILERA, not book-derived; Apache-2.0).';

/** The geometry as the file holds it (an object), drawn against the nets of the design. */
export function rv32iGeometry(design = rv32imDesign()) {
  const width = new Map(design.hardware.nets.map((n) => [n.name, n.width]));
  const need = (s) => { if (!width.has(s)) throw new Error(`the drawing names the signal ${s}, which is not a net of the design`); return width.get(s); };
  const elements = []; const wires = []; const control = []; const labels = []; const junctions = [];

  // --- the symbols (pics): multiplexers, the ALU, a gate ---------------------------------------------------------------
  const muxLabels = (ys, names) => ys.map((y, i) => ({ text: names[i], at: [0.02, y], anchor: 'west' }));
  const pics = {
    mux2: { outline: [[0, -0.8], [0.6, -0.5], [0.6, 0.5], [0, 0.8]], anchors: { in0: [0, 0.42], in1: [0, -0.42], out: [0.6, 0], sel: [0.3, -0.65], selTop: [0.3, 0.65] },
      labels: muxLabels([0.42, -0.42], ['0', '1']) },
    // the inputs numbered the other way (1 on top), for a multiplexer whose input 1 arrives from above
    mux2f: { outline: [[0, -0.8], [0.6, -0.5], [0.6, 0.5], [0, 0.8]], anchors: { in1: [0, 0.42], in0: [0, -0.42], out: [0.6, 0], sel: [0.3, -0.65], selTop: [0.3, 0.65] },
      labels: muxLabels([0.42, -0.42], ['1', '0']) },
    // three inputs, numbered 2 (top) to 0: the forwarding multiplexers, whose register value is input 0
    mux3f: { outline: [[0, -1.05], [0.6, -0.75], [0.6, 0.75], [0, 1.05]], anchors: { in2: [0, 0.6], in1: [0, 0], in0: [0, -0.6], out: [0.6, 0], sel: [0.3, -0.9], selTop: [0.3, 0.9] },
      labels: muxLabels([0.6, 0, -0.6], ['2', '1', '0']) },
    mux4: { outline: [[0, -1.45], [0.6, -1.15], [0.6, 1.15], [0, 1.45]], anchors: { in0: [0, 0.95], in1: [0, 0.32], in2: [0, -0.32], in3: [0, -0.95], out: [0.6, 0], sel: [0.3, -1.3] },
      labels: muxLabels([0.95, 0.32, -0.32, -0.95], ['0', '1', '2', '3']) },    alu: { outline: [[0, -1.2], [1.1, -0.55], [1.1, 0.55], [0, 1.2], [0, 0.3], [0.24, 0], [0, -0.3]],
      anchors: { a: [0, 0.75], b: [0, -0.75], out: [1.1, 0], ctrl: [0.3, -1.0227], flags: [0.85, -0.6977] }, labels: [{ text: 'ALU', at: [0.7, 0.15], anchor: 'center' }] },
    // a two-input AND gate 0.8 high with its inputs 0.5 apart: the back straight, the front a half circle
    and2: { outline: [[0, -0.4], ...Array.from({ length: 9 }, (_, k) => { const t = -Math.PI / 2 + (k * Math.PI) / 8; return [rnd(0.4 + 0.4 * Math.cos(t)), rnd(0.4 * Math.sin(t))]; }), [0, 0.4]],
      anchors: { a: [0, 0.25], b: [0, -0.25], out: [0.8, 0] }, labels: [] },
  };

  // --- construction helpers --------------------------------------------------------------------------------------------
  const rect = (id, type, x0, y0, x1, y1, text = '') => {
    elements.push({ id, type, at: [rnd((x0 + x1) / 2), rnd((y0 + y1) / 2)], size: [rnd(x1 - x0), rnd(y1 - y0)], text });
    return { x0, y0, x1, y1, l: (y) => [x0, y], r: (y) => [x1, y], t: (x) => [x, y1], b: (x) => [x, y0] };
  };
  const sym = (id, type, x, y) => {
    elements.push({ id, type, at: [x, y] });
    return Object.fromEntries(Object.entries(pics[type].anchors).map(([k, [dx, dy]]) => [k, [rnd(x + dx), rnd(y + dy)]]));
  };
  const ids = new Set();
  const addWire = (id, signal, points, { style, arrow = true, labs = [] } = {}) => {
    if (ids.has(id)) throw new Error(`wire id ${id} twice`);
    ids.add(id);
    const names = signal.split(',');
    const w = names.map(need);
    wires.push({ id, style: style ?? (names.length > 1 ? 'ctrl' : w[0] > 1 ? 'bus' : 'wire'), arrow, points: points.map(([x, y]) => [rnd(x), rnd(y)]), signal, labels: labs });
  };
  const b = (id, signal, points, o = {}) => addWire(id, signal, points, o);
  const c = (id, signal, points, o = {}) => addWire(id, signal, points, { style: 'ctrl', ...o });
  const lab = (text, at, place) => ({ text, at, place });
  const anc = (text, at, anchor) => ({ text, at, anchor });
  const dot = (x, y) => junctions.push([rnd(x), rnd(y)]);
  /** A stub from p0 to p1 (the arrow at p1), named at p0 (or at p1 with `label_at: 'end'`); `where` is a place (above, below, left, right) or an anchor. */
  const stub = (signal, p0, p1, where, more = {}) => {
    need(signal);
    const s = { signal, points: [p0, p1].map(([x, y]) => [rnd(x), rnd(y)]), ...more };
    if (['above', 'below', 'left', 'right'].includes(where)) s.place = where; else s.anchor = where;
    control.push(s);
  };
  const sig = (text, at, anchor) => labels.push({ type: 'label', style: 'sig', at, anchor, text });
  const fig = (text, at, anchor) => labels.push({ type: 'label', style: 'figlabel', at, anchor, text });
  const title = (text, at) => labels.push({ type: 'label', style: 'figtitle', at, text });

  // --- the frame: the pipeline registers --------------------------------------------------------------------------------
  const RW = 0.4;
  const X = { r1: 7.2, r2: 20.6, r3: 38.4, r4: 49.4 }; // the registers' centres
  const BOT = -8.0; // the bottom of the data parts
  const DTOP = 5.9; // the top of the data parts
  const CBOT = 9.0; // the bottom of the control parts
  const LR = 7.6; const LE = 7.0; // the return lanes through the gap between the two parts: result_wb above, exres_mem below
  const reg = (id, k, y0, y1) => rect(id, 'reg', rnd(X[k] - RW / 2), y0, rnd(X[k] + RW / 2), y1, '');
  const r1 = reg('r1', 'r1', BOT, DTOP);
  const r2 = reg('r2', 'r2', BOT, DTOP);
  const r2c = reg('r2_c', 'r2', CBOT, 15.6);
  const r3 = reg('r3', 'r3', BOT, DTOP);
  const r3c = reg('r3_c', 'r3', CBOT, 12.0);
  const r4 = reg('r4', 'r4', BOT, DTOP);
  const r4c = reg('r4_c', 'r4', CBOT, 12.0);

  // ===================================================== IF ==========================================================
  const pcm = sym('pcm', 'mux2', -5.4, 0);
  const pc = rect('pc', 'reg', -4.05, -0.65, -3.35, 0.65, 'PC');
  const imem = rect('imem', 'mem', 0.2, -1.2, 1.9, 1.2, '');
  const add4 = rect('add4', 'comb', -1.8, 3.7, -1.0, 4.3, '+4');
  const im = sym('im', 'mux2', 3.1, 0);
  const fck = rect('fck', 'comb', -0.4, -3.8, 3.8, -2.6, 'Fetch\ncheck');
  const PCL = 3.2; // the PC lane to IF/ID
  const P4L = 4.0; // the PC + 4 lane to IF/ID
  b('pcm_pc', 'pc_next', [pcm.out, pc.l(0)]);
  stub('PCSel_ex', [pcm.sel[0], -1.35], pcm.sel, 'below');
  stub('pc_redirect_ex', [-6.0, pcm.in1[1]], pcm.in1, 'left', { text: 'redirect' });
  stub('pc_en', [-3.7, 1.35], pc.t(-3.7), 'above');
  b('pc_a', 'pc_if', [pc.r(0), [-2.6, 0]], { arrow: false });
  b('pc_imem', 'pc_if', [[-2.6, 0], imem.l(0)]);
  b('pc_up', 'pc_if', [[-2.6, 0], [-2.6, PCL]], { arrow: false });
  b('pc_r1', 'pc_if', [[-2.6, PCL], r1.l(PCL)]);
  b('pc_add4', 'pc_if', [[-2.6, PCL], [-2.6, P4L], add4.l(P4L)]);
  b('pc_fck', 'pc_if', [[-2.6, 0], [-2.6, -3.0], fck.l(-3.0)]);
  b('add4_a', 'pc_plus4_if', [add4.r(P4L), [-0.6, P4L]], { arrow: false });
  b('p4_r1', 'pc_plus4_if', [[-0.6, P4L], r1.l(P4L)]);
  b('p4_pcm', 'pc_plus4_if', [[-0.6, P4L], [-0.6, 5.0], [-6.9, 5.0], [-6.9, pcm.in0[1]], pcm.in0], { labs: [lab('pc_plus4_if', [-3.4, 5.0], 'above')] });
  b('imem_im', 'instr_raw_if', [[imem.x1, -0.42], im.in1]);
  b('zero_im', 'zero32', [[2.5, 0.42], im.in0], { labs: [lab('0', [2.5, 0.42], 'left')] });
  b('im_r1', 'instr_if', [im.out, r1.l(0)], { labs: [lab('instr_if', [5.9, 0], 'above')] });
  b('im_fck', 'instr_if', [[5.0, 0], [5.0, -3.2], fck.r(-3.2)]);
  c('fck_im', 'fetch_ok_if', [fck.t(3.4), im.sel]);
  c('fck_valid', 'valid_if', [fck.b(2.4), [2.4, -5.4], r1.l(-5.4)]);
  c('fck_ifault', 'ifault_if', [fck.b(3.0), [3.0, -4.6], r1.l(-4.6)]);
  stub('imem_ready', [0.4, -4.5], fck.b(0.4), 'below');
  sig('A', [0.2, 0], 'west'); sig('RD', [1.9, -0.42], 'east');
  fig('Instruction\nmemory', [1.05, -1.3], 'north');
  fig('IF/ID', [X.r1, 7.3]);
  stub('id_en', [X.r1, 6.6], r1.t(X.r1), 'above');
  stub('clear_id', [X.r1, BOT - 0.6], r1.b(X.r1), 'below');
  dot(5.0, 0);

  // ===================================================== ID ==========================================================
  const BX = 8.5; // the instruction bus
  const CA0 = 9.7; const CA1 = 12.1; // the column of decoders
  const leg = rect('leg', 'comb', CA0, 9.2, CA1, 10.2, 'Legality');
  const ad = rect('alu_dec', 'comb', CA0, 11.4, CA1, 12.5, 'ALU\ndecoder');
  const dec = rect('dec', 'comb', CA0, 13.6, CA1, 14.6, 'Main\ndecoder');
  const rsel = rect('rsel', 'comb', CA0, 0.2, CA1, 2.5, 'Operand\nselect');
  const imm = rect('imm', 'comb', CA0, -1.9, CA1, -0.9, 'Immediate');
  const evt = rect('evt', 'comb', CA0, -3.8, CA1, -2.6, 'Event\ndetect');
  const rf = rect('rf', 'block', 13.8, -3.0, 15.7, 2.6, '');
  const rca = sym('rca', 'mux2f', 17.6, 1.7);
  const rcb = sym('rcb', 'mux2f', 17.6, -0.5);
  const gmw = sym('gmw', 'and2', 16.0, 13.0);
  // the instruction bus, split at its taps
  const Y = { leg: 9.7, alu: 11.95, dec: 14.1, top: 15.2, imm: -1.4, evt: -3.2 };
  const upTaps = [0.6, 1.1, 1.6, 2.1, Y.leg, Y.alu, Y.dec, Y.top];
  b('instr_in', 'instr_id', [r1.r(0), [BX, 0]], { arrow: false });
  upTaps.forEach((y, i) => b(`bus_u${i}`, 'instr_id', [[BX, i ? upTaps[i - 1] : 0], [BX, y]], { arrow: false }));
  b('bus_d0', 'instr_id', [[BX, 0], [BX, Y.imm]], { arrow: false });
  b('bus_d1', 'instr_id', [[BX, Y.imm], [BX, Y.evt]], { arrow: false });
  for (const y of [0, 0.6, 1.1, 1.6, 2.1, Y.leg, Y.alu, Y.dec, Y.imm]) dot(BX, y);
  b('tap_imm', 'instr_id', [[BX, Y.imm], imm.l(Y.imm)]);
  b('tap_evt', 'instr_id', [[BX, Y.evt], evt.l(Y.evt)]);
  b('tap_rs1', 'rs1_raw', [[BX, 2.1], rsel.l(2.1)], { labs: [anc('19:15', [BX - 0.05, 2.1], 'east')] });
  b('tap_rs2', 'rs2_raw', [[BX, 1.6], rsel.l(1.6)], { labs: [anc('24:20', [BX - 0.05, 1.6], 'east')] });
  b('tap_rd', 'rd_raw', [[BX, 1.1], rsel.l(1.1)], { labs: [anc('11:7', [BX - 0.05, 1.1], 'east')] });
  b('tap_op', 'op_id', [[BX, 0.6], rsel.l(0.6)], { labs: [anc('6:0', [BX - 0.05, 0.6], 'east')] });
  b('tap_dec', 'op_id', [[BX, Y.dec], dec.l(Y.dec)]);
  c('tap_leg', 'op_id,funct3_id,funct7_id', [[BX, Y.leg], leg.l(Y.leg)]);
  c('tap_alu', 'funct3_id,instr30_id,instr25_id', [[BX, Y.alu], ad.l(Y.alu)]);
  c('lane_f3', 'funct3_id', [[BX, Y.top], r2c.l(Y.top)], { labs: [lab('funct3_id', [11.0, Y.top], 'above')] });
  // the control unit's outputs to ID/EX
  c('dec_r2', 'RegWrite_id,ALUSrc_id,Branch_id,Jump_id,TargetSrc_id,ResultSel_id', [dec.r(Y.dec), r2c.l(Y.dec)]);
  c('ad_r2', 'ALUCtrl_id', [ad.r(Y.alu), r2c.l(Y.alu)]);
  c('gmw_r2', 'MemWrite_id', [gmw.out, r2c.l(gmw.out[1])]);
  stub('ALUOp_id', [10.4, 13.0], ad.t(10.4), 'right');
  stub('is_rtype', [10.4, 10.85], ad.b(10.4), 'right');
  stub('sys_ok_id', [10.4, 8.7], leg.b(10.4), 'right');
  stub('MemWrite_dec', [14.2, gmw.a[1]], gmw.a, 'left');
  stub('legal_id', [14.2, gmw.b[1]], gmw.b, 'left');
  stub('is_ecall_id', [10.4, -0.35], rsel.b(10.4), 'right');
  stub('ImmSel_id', [10.4, -2.3], imm.b(10.4), 'right');
  // the operand select: to the register file, and to ID/EX as a bundle of register numbers
  b('rsel_ra1', 'rs1_id', [rsel.r(2.1), rf.l(2.1)]);
  b('rsel_ra2', 'rs2_id', [rsel.r(1.3), rf.l(1.3)]);
  c('rsel_r2', 'rs1_id,rs2_id,rd_id', [rsel.r(0.5), [12.6, 0.5], [12.6, -3.6], r2.l(-3.6)]);
  b('imm_r2', 'imm_id', [imm.r(-1.4), [12.3, -1.4], [12.3, -4.2], r2.l(-4.2)]);
  b('r1_ifault', 'ifault_id', [r1.r(-4.6), [10.2, -4.6], evt.b(10.2)]);
  c('evt_r2', 'event_id', [evt.b(11.4), [11.4, -5.0], r2.l(-5.0)]);
  // the PC and PC + 4 of the instruction pass along the bottom (the register's ports are not at the heights where they enter)
  b('pc_id', 'pc_id', [r1.r(-5.8), r2.l(-5.8)]);
  b('p4_id', 'pc_plus4_id', [r1.r(-6.4), r2.l(-6.4)]);
  // the register file and the multiplexers that hold the operands while EX waits (their other input is named: src_a_ex, fwd_b_ex)
  b('rf_rca', 'rs1_val_id', [[rf.x1, 1.28], rca.in0]);
  b('rf_rcb', 'rs2_val_id', [[rf.x1, -0.92], rcb.in0]);
  b('rca_r2', 'rs1_val_d', [rca.out, r2.l(1.7)]);
  b('rcb_r2', 'rs2_val_d', [rcb.out, r2.l(-0.5)]);
  stub('src_a_ex', [16.6, rca.in1[1]], rca.in1, 'below');
  stub('fwd_b_ex', [16.6, rcb.in1[1]], rcb.in1, 'below');
  stub('ex_hold', [rca.sel[0], 0.4], rca.sel, 'right');
  stub('ex_hold', [rcb.sel[0], -1.7], rcb.sel, 'right');
  stub('reg_we', [16.7, -2.0], [rf.x1, -2.0], 'right');
  stub('rd_wb', [14.3, 3.4], rf.t(14.3), 'left');
  sig('A1', [13.8, 2.1], 'west'); sig('A2', [13.8, 1.3], 'west'); sig('WE3', [15.7, -2.0], 'east');
  sig('RD1', [15.7, 1.28], 'east'); sig('RD2', [15.7, -0.92], 'east'); sig('A3', [14.3, 2.6], 'north'); sig('WD3', [15.1, 2.6], 'north');
  fig('Register\nfile', [14.75, 0.4], 'center');

  // ===================================================== EX ==========================================================
  // the forwarding multiplexers take their feeds from above: the results of WB and of MEM run along the gap (LR, LE) and come down to
  // both of them; their inputs are numbered 2 (top), 1, 0 (the register value)
  const fa = sym('fa', 'mux3f', 22.9, 4.9);
  const fb = sym('fb', 'mux3f', 22.9, 0.6);
  const bm = sym('bm', 'mux2f', 25.3, 2.9);
  const alu = sym('alu', 'alu', 27.3, 3.65);
  const md = rect('md', 'comb', 28.9, 5.2, 30.7, 6.4, 'Multiply\nand divide');
  const exm = sym('exm', 'mux2f', 32.0, 4.2);
  const mdc = rect('mdc', 'comb', 31.0, 2.4, 32.8, 3.0, 'is M');
  const bc = rect('bc', 'comb', 29.4, 1.0, 31.2, 2.2, 'Branch\ncondition');
  const rdr = rect('rdr', 'comb', 32.4, 1.0, 34.4, 2.2, 'Redirect');
  const xm = sym('xm', 'mux4', 36.6, -2.9);
  b('rs1_fa', 'rs1_val_ex', [r2.r(fa.in0[1]), fa.in0]);
  b('rs2_fb', 'rs2_val_ex', [r2.r(fb.in0[1]), fb.in0]);
  const XRB = 21.2; const XRA = 21.6; const XEB = 22.0; const XEA = 22.4; // the risers: result_wb (to fb, to fa), exres_mem (to fb, to fa)
  b('rx_fa', 'result_wb', [[XRA, LR], [XRA, fa.in1[1]], fa.in1]);
  b('rx_fb', 'result_wb', [[XRB, LR], [XRB, fb.in1[1]], fb.in1]);
  b('rx_lane', 'result_wb', [[XRA, LR], [XRB, LR]], { arrow: false });
  b('rx_rf', 'result_wb', [[XRB, LR], [15.1, LR], [15.1, rf.y1]]);
  b('ax_fa', 'exres_mem', [[XEA, LE], [XEA, fa.in2[1]], fa.in2]);
  b('ax_fb', 'exres_mem', [[XEB, LE], [XEB, fb.in2[1]], fb.in2]);
  b('ax_lane', 'exres_mem', [[XEA, LE], [XEB, LE]], { arrow: false });
  stub('fwd_sel_a', [fa.selTop[0], 6.5], fa.selTop, 'right');
  stub('fwd_sel_b', [fb.sel[0], -1.0], fb.sel, 'left');
  // operands: src_a_ex feeds the ALU and the multiply and divide unit (and is named where else it is read); fwd_b_ex the operand multiplexer and the store data
  const TA = 24.3; const TB = 24.5;
  b('fa_a', 'src_a_ex', [fa.out, [TA, fa.out[1]]], { arrow: false });
  b('fa_alu', 'src_a_ex', [[TA, fa.out[1]], [TA, alu.a[1]], alu.a]);
  b('fa_md', 'src_a_ex', [[TA, fa.out[1]], [TA, 6.1], [md.x0, 6.1]]);
  b('fb_a', 'fwd_b_ex', [fb.out, [TB, fb.out[1]]], { arrow: false });
  b('fb_bm', 'fwd_b_ex', [[TB, fb.out[1]], [TB, bm.in0[1]], bm.in0]);
  b('fb_r3', 'fwd_b_ex', [[TB, fb.out[1]], [TB, -0.7], r3.l(-0.7)], { labs: [lab('fwd_b_ex', [30.0, -0.7], 'below')] });
  b('imm_bm', 'imm_ex', [r2.r(bm.in1[1]), bm.in1]);
  b('bm_a', 'src_b_ex', [bm.out, [26.6, bm.out[1]]], { arrow: false });
  b('bm_alu', 'src_b_ex', [[26.6, bm.out[1]], alu.b]);
  b('bm_md', 'src_b_ex', [[26.6, bm.out[1]], [26.6, 5.5], [md.x0, 5.5]]);
  stub('ALUSrc_ex', [bm.selTop[0], 3.9], bm.selTop, 'left', { text: 'ALUSrc' });
  stub('ALUCtrl_ex', [alu.ctrl[0], 1.9], alu.ctrl, 'left');
  stub('funct3_ex', [md.x1 + 1.0, 6.0], [md.x1, 6.0], 'right');
  // results: the ALU or the multiply and divide unit, then the result multiplexer
  b('alu_exm', 'alu_y_ex', [alu.out, [31.4, alu.out[1]], [31.4, exm.in0[1]], exm.in0]);
  b('md_exm', 'md_y_ex', [[md.x1, 5.8], [31.2, 5.8], [31.2, exm.in1[1]], exm.in1]);
  c('mdc_exm', 'is_md_ex', [mdc.t(32.3), exm.sel]);
  stub('ALUCtrl_ex', [30.1, 2.7], mdc.l(2.7), 'left');
  // the unit's request to hold EX while a divide or remainder waits for the sequential divider (the multiplier needs no wait); it goes to the stall and enable unit
  stub('div_stall', [29.6, md.y0], [29.6, md.y0 - 0.7], 'below', { label_at: 'end' });
  const XV = 35.9; // the result of EX comes down to the two upper inputs of the result multiplexer
  b('exm_a', 'ex_y_ex', [exm.out, [XV, exm.out[1]]], { arrow: false });
  b('exm_xm0', 'ex_y_ex', [[XV, exm.out[1]], [XV, xm.in0[1]], xm.in0]);
  b('exm_xm1', 'ex_y_ex', [[XV, xm.in0[1]], [XV, xm.in1[1]], xm.in1]);
  b('xm_r3', 'exres_ex', [xm.out, r3.l(xm.out[1])]);
  stub('ResultSel_ex', [xm.sel[0], -4.9], xm.sel, 'left', { text: 'ResultSel' });
  // the branch condition and the redirect select
  c('alu_bc', 'zero_ex,lt_ex,ltu_ex', [alu.flags, [alu.flags[0], 1.6], bc.l(1.6)]);
  c('bc_rdr', 'BranchTaken_ex', [bc.r(1.6), rdr.l(1.6)]);
  stub('funct3_ex', [30.3, 0.3], bc.b(30.3), 'left');
  stub('Branch_ex', [33.0, 0.3], rdr.b(33.0), 'left');
  stub('Jump_ex', [33.9, 0.3], rdr.b(33.9), 'right');
  stub('PCSel_ex', [rdr.x1, 1.6], [rdr.x1 + 0.6, 1.6], 'right', { label_at: 'end', arrow: false, text: 'PCSel' });
  // the target row, at the bottom with the lanes of pc_ex and pc_plus4_ex: base (PC or src_a_ex) + immediate, bit 0 cleared; the redirect multiplexer
  const tm = sym('tm', 'mux2', 25.4, -4.3);
  const tadd = rect('tadd', 'comb', 26.6, -5.1, 27.4, -3.9, '+');
  const tclr = rect('tclr', 'comb', 28.2, -4.9, 29.6, -4.1, 'Clear\nbit 0');
  const rdm = sym('rdm', 'mux2', 31.2, -4.08);
  b('pc_ex', 'pc_ex', [r2.r(tm.in0[1]), tm.in0]);
  stub('src_a_ex', [24.7, tm.in1[1]], tm.in1, 'left');
  b('tm_tadd', 'target_base_ex', [tm.out, [tadd.x0, tm.out[1]]]);
  b('imm_tadd', 'imm_ex', [r2.r(-6.2), [26.3, -6.2], [26.3, -4.8], [tadd.x0, -4.8]]);
  b('tadd_tclr', 'target_sum_ex', [[tadd.x1, -4.5], [tclr.x0, -4.5]]);
  b('tclr_a', 'pc_target_ex', [[tclr.x1, -4.5], [30.0, -4.5]], { arrow: false });
  b('tclr_rdm', 'pc_target_ex', [[30.0, -4.5], [30.0, rdm.in1[1]], rdm.in1]);
  b('tclr_xm', 'pc_target_ex', [[30.0, -4.5], [30.0, -5.6], [35.0, -5.6], [35.0, xm.in3[1]], xm.in3]);
  b('p4_a', 'pc_plus4_ex', [r2.r(xm.in2[1]), [30.6, xm.in2[1]]], { arrow: false });
  b('p4_xm', 'pc_plus4_ex', [[30.6, xm.in2[1]], xm.in2]);
  b('p4_rdm', 'pc_plus4_ex', [[30.6, xm.in2[1]], [30.6, rdm.in0[1]], rdm.in0]);
  stub('PCSel_ex', [rdm.sel[0], -5.3], rdm.sel, 'right');
  stub('pc_redirect_ex', [rdm.out[0], rdm.out[1]], [rdm.out[0] + 0.9, rdm.out[1]], 'right', { label_at: 'end', arrow: false, text: 'redirect' });
  stub('TargetSrc_ex', [tm.sel[0], -5.5], tm.sel, 'left');
  // the environment call: its events and its register write
  const ecx = rect('ecx', 'comb', 32.0, -7.4, 34.4, -6.2, 'Ecall\ndecode');
  b('r2_ev', 'event_ex', [r2.r(-7.0), ecx.l(-7.0)], { labs: [lab('event_ex', [27.0, -7.0], 'below')] });
  b('ecx_ev', 'event_ex_x', [ecx.r(-7.2), r3.l(-7.2)]);
  stub('src_a_ex', [31.0, -6.6], ecx.l(-6.6), 'left');
  stub('instr_ex', [35.3, -6.5], ecx.r(-6.5), 'right');
  stub('RegWrite_ex', [35.3, -6.85], ecx.r(-6.85), 'right');
  // the instruction's rd travels along the bottom
  b('rd_ex', 'rd_ex', [r2.r(-7.7), r3.l(-7.7)], { labs: [lab('rd_ex', [30.0, -7.7], 'above')] });
  // ID/EX: the register's enables, and the control bundle on to EX/MEM
  stub('adv_en', [r2.x0 + 0.1, BOT - 0.6], r2.b(r2.x0 + 0.1), 'left');
  stub('clear_ex', [r2.x1 - 0.1, BOT - 1.2], r2.b(r2.x1 - 0.1), 'left');
  fig('ID/EX', [X.r2, 16.2]);
  c('r2c_r3c', 'MemWrite_ex,ResultSel_ex', [r2c.r(9.4), r3c.l(9.4)]);
  stub('RegWrite_ex_eff', [r3c.x0 - 1.6, 10.2], r3c.l(10.2), 'above');

  // ===================================================== MEM =========================================================
  const ac = rect('ac', 'comb', 41.8, 2.4, 43.6, 3.6, 'Align\ncheck');
  const evm = rect('evm', 'comb', 44.2, 2.4, 46.0, 3.6, 'Misalign\nevent');
  const sa = rect('sa', 'comb', 41.4, -1.6, 43.2, 0.0, 'Store\nalign');
  const dm = rect('dm', 'mem', 44.2, -1.6, 46.0, 1.7, '');
  const mwe = rect('mwe', 'comb', 42.6, -5.3, 44.8, -3.7, 'Write\nenable');
  const AM = 39.2; // the riser of exres_mem to the gap
  b('x_a', 'exres_mem', [r3.r(1.2), [AM, 1.2]], { arrow: false });
  b('x_b', 'exres_mem', [[AM, 1.2], [42.5, 1.2]], { arrow: false });
  b('x_dm', 'exres_mem', [[42.5, 1.2], dm.l(1.2)]);
  b('x_up', 'exres_mem', [r3.r(5.6), [AM, 5.6], [AM, LE], [XEA, LE]], { arrow: false });
  b('x_r4', 'exres_mem', [r3.r(5.2), r4.l(5.2)]);
  b('off_ac', 'off_mem', [[42.5, 1.2], ac.b(42.5)]);
  b('off_sa', 'off_mem', [[42.5, 1.2], sa.t(42.5)]);
  b('sd_sa', 'store_data_mem', [r3.r(-0.4), sa.l(-0.4)]);
  stub('access_mem', [40.9, 3.2], ac.l(3.2), 'left');
  stub('size_mem', [40.9, 2.7], ac.l(2.7), 'left');
  stub('size_mem', [41.9, -2.4], sa.b(41.9), 'left');
  stub('mem_we', [42.9, -2.4], sa.b(42.9), 'right');
  b('ac_evm', 'misal_mem', [ac.r(3.0), evm.l(3.0)]);
  b('r3_evm', 'event_mem', [r3.r(4.3), [44.6, 4.3], evm.t(44.6)]);
  b('evm_r4', 'event_mem_x', [evm.r(3.0), [46.6, 3.0], [46.6, 4.3], r4.l(4.3)]);
  b('sa_dm', 'dm_wdata_mem', [sa.r(-0.4), dm.l(-0.4)]);
  c('sa_dm_be', 'dm_be_mem', [sa.r(-1.2), dm.l(-1.2)]);
  c('mwe_dm', 'mem_we', [mwe.t(44.4), dm.b(44.4)]);
  b('dm_r4', 'rdata_mem', [dm.r(0.6), r4.l(0.6)]);
  b('rd_mem', 'rd_mem', [r3.r(-7.7), r4.l(-7.7)], { labs: [lab('rd_mem', [43.0, -7.7], 'above')] });
  stub('MemWrite_mem', [41.5, -4.1], mwe.l(-4.1), 'left');
  stub('run', [41.5, -4.5], mwe.l(-4.5), 'left');
  stub('nmisal_mem', [41.5, -4.9], mwe.l(-4.9), 'left');
  stub('dmem_ready', [45.8, -4.1], mwe.r(-4.1), 'right');
  stub('nstop_wb', [45.8, -4.7], mwe.r(-4.7), 'right');
  sig('A', [44.2, 1.2], 'west'); sig('WD', [44.2, -0.4], 'west'); sig('RD', [46.0, 0.6], 'east');
  fig('Data\nmemory', [45.1, 0.2], 'center');
  fig('EX/MEM', [X.r3, 12.6]);
  c('r3c_r4c', 'RegWrite_mem,ResultSel_mem', [r3c.r(9.4), r4c.l(9.4)]);
  stub('adv_en', [r3.x0 + 0.1, BOT - 0.6], r3.b(r3.x0 + 0.1), 'left');
  stub('clear_mem', [r3.x1 - 0.1, BOT - 1.2], r3.b(r3.x1 - 0.1), 'left');

  // ===================================================== WB ==========================================================
  const le = rect('le', 'comb', 51.0, -1.2, 52.8, 0.4, 'Load\nextend');
  const rm = sym('rm', 'mux2', 53.6, 0.7);
  const stp = rect('stp', 'comb', 51.2, 3.8, 53.4, 5.2, 'Stop\ndetect');
  const rwe = rect('rwe', 'comb', 53.0, -5.0, 55.0, -3.8, 'Register\nwrite enable');
  const YEND = 56.4;
  b('r4_xw', 'exres_wb', [r4.r(2.2), [53.0, 2.2], [53.0, rm.in0[1]], rm.in0]);
  b('r4_le', 'rdata_wb', [r4.r(-0.4), le.l(-0.4)]);
  b('le_rm', 'load_val_wb', [le.r(-0.4), [53.2, -0.4], [53.2, rm.in1[1]], rm.in1]);
  b('rm_a', 'result_wb', [rm.out, [YEND, rm.out[1]]], { arrow: false });
  b('rm_up', 'result_wb', [[YEND, rm.out[1]], [YEND, LR], [XRA, LR]], { arrow: false });
  b('r4_ev', 'event_wb', [r4.r(4.5), stp.l(4.5)]);
  stub('valid_wb', [51.7, 6.0], stp.t(51.7), 'left');
  stub('stop_wb', [stp.x1, 4.5], [stp.x1 + 1.2, 4.5], 'right', { label_at: 'end' });
  stub('load_wb', [rm.selTop[0], 2.0], rm.selTop, 'right');
  stub('off_wb', [51.5, 0.9], le.t(51.5), 'left');
  stub('funct3_wb', [52.4, 1.6], le.t(52.4), 'left');
  stub('mem_stall', [r4.x0 + 0.1, BOT - 0.6], r4.b(r4.x0 + 0.1), 'left');
  stub('RegWrite_wb', [52.2, -4.1], rwe.l(-4.1), 'left');
  stub('run', [52.2, -4.5], rwe.l(-4.5), 'left');
  stub('nstop_wb', [52.2, -4.9], rwe.l(-4.9), 'left');
  stub('reg_we', [54.0, rwe.y0], [54.0, rwe.y0 - 0.6], 'below', { label_at: 'end', arrow: false });
  fig('MEM/WB', [X.r4, 12.6]);

  // ===================================================== the hazard unit and the stall and enable unit ===============
  const hz = rect('hz', 'block', 8.0, -12.8, 36.0, -11.4, 'Hazard unit');
  const stl = rect('stl', 'block', 38.6, -12.8, 57.0, -11.4, 'Stall and enable unit');
  const hzIn = (signal, x) => stub(signal, [x, hz.y1 + 0.5], [x, hz.y1], 'left');
  [['rs1_id', 9.6], ['rs2_id', 11.4], ['rs1_ex', 13.2], ['rs2_ex', 15.0], ['rd_ex', 16.8], ['rd_mem', 18.6], ['rd_wb', 20.4], ['ResultSel_ex', 23.0],
    ['RegWrite_mem', 25.8], ['RegWrite_wb', 28.4], ['PCSel_ex', 30.8]].forEach(([s, x]) => hzIn(s, x));
  const hzOut = (box, signal, x) => stub(signal, [x, box.y0], [x, box.y0 - 0.5], 'below', { label_at: 'end' });
  hzOut(hz, 'fwd_sel_a', 12.0); hzOut(hz, 'fwd_sel_b', 14.8);
  c('hz_stl', 'stall_if,stall_id,flush_id,flush_ex', [hz.r(-12.1), stl.l(-12.1)]);
  const stlIn = (signal, x) => stub(signal, [x, stl.y1 + 0.5], [x, stl.y1], 'left');
  [['ResultSel_mem', 41.6], ['MemWrite_mem', 44.2], ['dmem_ready', 46.6], ['imem_ready', 49.0], ['PCSel_ex', 51.2], ['div_stall', 53.6]].forEach(([s, x]) => stlIn(s, x));
  [['pc_en', 40.2], ['id_en', 42.2], ['clear_id', 44.2], ['adv_en', 46.2], ['clear_ex', 48.2], ['clear_mem', 50.2], ['mem_stall', 52.2], ['ex_hold', 54.2], ['access_mem', 56.2]].forEach(([s, x]) => hzOut(stl, s, x));

  // --- the stage names
  title('IF', [-1.2, 17.0]); title('ID', [14.0, 17.0]); title('EX', [29.0, 17.0]); title('MEM', [43.8, 17.0]); title('WB', [52.4, 17.0]);

  // --- the junction dots: the branches of a net (found from the connectivity) and the taps of the instruction bus (listed above)
  const found = checkJunctions(wires, junctions, control);
  for (const [x, y] of found.missing) dot(x, y);
  // a point where three or more connections of one net meet (the ends of two and the start of a third, say) is a branch: it has its dot
  const near = (p, q) => Math.abs(p[0] - q[0]) < 1e-6 && Math.abs(p[1] - q[1]) < 1e-6;
  const bySignal = new Map();
  for (const w of wires) bySignal.set(w.signal, [...(bySignal.get(w.signal) ?? []), w]);
  for (const list of bySignal.values()) {
    for (const w of list) {
      for (const p of [w.points[0], w.points.at(-1)]) {
        const meet = list.filter((o) => near(o.points[0], p) || near(o.points.at(-1), p)).length;
        if (meet >= 3 && !junctions.some((j) => near(j, p))) dot(p[0], p[1]);
      }
    }
  }

  return { elements, wires, junctions, control, labels, pics, width };
}

const ALT = 'Five-stage pipelined RV32IM processor, left to right: Fetch (IF) has the next-PC multiplexer (PC + 4 or the redirect from EX), the PC '
  + 'register, a + 4 adder, the instruction memory, a multiplexer that gives a bubble when the fetch is not allowed, and the fetch check (aligned address, '
  + 'instruction memory ready). The IF/ID register is followed by Decode (ID): at the top the main decoder, the ALU decoder and the legality table; below them '
  + 'the operand select (unused source fields read x0, an ecall reads a7 and a2 and writes a0), the immediate generator, the event detector (halt, ebreak, '
  + 'ecall, illegal instruction, misaligned fetch), the register file, and two multiplexers that keep the operands of an instruction held in EX. The ID/EX '
  + 'register is drawn in two parts, control above and data below, with a gap between them in which the held operands and the redirect run. Execute (EX): the '
  + 'two forwarding multiplexers (register value, result of WB, ALU result of MEM), the operand multiplexer, the ALU with the multiply and divide unit beside it '
  + 'and a multiplexer for their results, the branch condition and the redirect select, the target adder with bit 0 cleared, the redirect multiplexer, the result '
  + 'multiplexer (ALU, PC + 4, target), and the decode of the environment call. After EX/MEM, Memory (MEM): the alignment check, the store alignment (byte lanes '
  + 'and strobe), the data memory, the write enable and the misalignment event. After MEM/WB, Writeback (WB): the load extension, the result multiplexer, the '
  + 'register write enable and the stop detection (event_wb to stop_wb). Along the bottom the hazard unit (forwarding selects, load-use stall, flush) and the '
  + 'stall and enable unit (the effect of imem_ready and dmem_ready, and of div_stall, the request of the multiply and divide unit to hold EX while a divide or remainder waits), with the returns of the ALU result of MEM and of the result of WB to the forwarding '
  + 'multiplexers and the register file. Control signals are dashed.';

/** The geometry file's text. */
export function geometryText(design = rv32imDesign()) {
  const g = rv32iGeometry(design);
  const file = {
    _copyright: COPY,
    _source: {
      layout: "MAVILERA's own: written from the nets and components of content/designs/riscv-rv32im.json; not traced from, or derived from, any figure, geometry file or existing simulator",
      generated_by: 'tools/make-design-rv32im-geometry.mjs',
      status: 'draft: for the author\'s approval before the view is built (DS-3b step 4)',
    },
    profile: 'rv32i', units: 'cm', y_up: true, pics: g.pics, elements: g.elements, labels: g.labels, wires: g.wires, junctions: g.junctions, control: g.control, figures: {},
    alt: ALT,
  };
  return `${JSON.stringify(file, null, 1)}\n`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const text = geometryText();
  const path = join(ROOT, GEOMETRY_FILE);
  if (process.argv.includes('--check')) {
    let old = '';
    try { old = readFileSync(path, 'utf8'); } catch { /* missing */ }
    if (old !== text) { console.log(`DIFFERS ${GEOMETRY_FILE}`); process.exitCode = 1; }
  } else {
    writeFileSync(path, text);
    console.log(`written ${GEOMETRY_FILE} (${text.length} bytes)`);
  }
}
