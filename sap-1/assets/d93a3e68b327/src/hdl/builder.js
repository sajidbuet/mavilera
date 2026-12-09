// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { outputPortsOf } from './netlist.js';
export const bitsOf = (value, width) => {
 let v = BigInt.asUintN(width, BigInt(value));
 const out = [];
 for (let i = 0; i < width; i++) { out.push(v & 1n ? '1' : '0'); v >>= 1n; }
 return out;
};
const isConst = (b) => b === '0' || b === '1';
const key = (bits) => bits.join(',');
export class NetlistBuilder {
 constructor() {
 this.next = 2;
 this.cells = {};
 this.serial = 0;
 this.owner = 'top';
 this.memo = new Map();
 }
 alloc(n) { return Array.from({ length: n }, () => this.next++); }
 constant(value, width) { return bitsOf(value, width); }
 cell(type, parameters, connections) {
 this.serial += 1;
 const name = `$${type.slice(1)}$${this.owner}$${this.serial}`;
 const port_directions = {};
 for (const p of Object.keys(connections)) port_directions[p] = outputPortsOf(type).includes(p) ? 'output' : 'input';
 this.cells[name] = { hide_name: 1, type, parameters, attributes: {}, port_directions, connections };
 return name;
 }
 un(type, a, yw = a.length) {
 const y = this.alloc(yw);
 this.cell(type, { A_SIGNED: 0, A_WIDTH: a.length, Y_WIDTH: yw }, { A: a, Y: y });
 return y;
 }
 bin(type, a, b, yw, { signed = false, aSigned = signed, bSigned = signed } = {}) {
 const y = this.alloc(yw);
 this.cell(type, { A_SIGNED: aSigned ? 1 : 0, B_SIGNED: bSigned ? 1 : 0, A_WIDTH: a.length, B_WIDTH: b.length, Y_WIDTH: yw }, { A: a, B: b, Y: y });
 return y;
 }
 mux(s, a, b) {
 const y = this.alloc(a.length);
 this.cell('$mux', { WIDTH: a.length }, { A: a, B: b, S: [s], Y: y });
 return y;
 }
 pmux(a, values, selects) {
 const y = this.alloc(a.length);
 this.cell('$pmux', { WIDTH: a.length, S_WIDTH: selects.length }, { A: a, B: values.flat(), S: selects, Y: y });
 return y;
 }
 dff(clk, d, q) {
 this.cell('$dff', { WIDTH: d.length, CLK_POLARITY: 1 }, { CLK: [clk], D: d, Q: q });
 }
 memory({ id, width, size, abits, reads, writes }) {
 const rp = reads.length; const wp = writes.length;
 const rep = (c, n) => c.repeat(n);
 this.cell('$mem_v2', {
 MEMID: `\\${id}`, SIZE: size, OFFSET: 0, ABITS: abits, WIDTH: width, RD_PORTS: rp, WR_PORTS: wp,
 RD_CLK_ENABLE: rep('0', rp), RD_CLK_POLARITY: rep('0', rp), RD_TRANSPARENCY_MASK: rep('0', rp * wp), RD_COLLISION_X_MASK: rep('0', rp * wp),
 WR_CLK_ENABLE: rep('1', wp), WR_CLK_POLARITY: rep('1', wp), WR_PRIORITY_MASK: rep('0', wp * wp),
 }, {
 RD_CLK: rep('x', rp).split(''), RD_EN: rep('1', rp).split(''), RD_ARST: rep('0', rp).split(''), RD_SRST: rep('0', rp).split(''),
 RD_ADDR: reads.flatMap((r) => r.addr), RD_DATA: reads.flatMap((r) => r.data),
 WR_CLK: writes.map((w) => w.clk), WR_EN: writes.flatMap((w) => w.en), WR_ADDR: writes.flatMap((w) => w.addr), WR_DATA: writes.flatMap((w) => w.data),
 });
 }
 not1(a) {
 if (a === '0') return '1';
 if (a === '1') return '0';
 const k = `not:${a}`;
 if (!this.memo.has(k)) this.memo.set(k, this.un('$not', [a], 1)[0]);
 return this.memo.get(k);
 }
 and1(a, b) {
 if (a === '0' || b === '0') return '0';
 if (a === '1') return b;
 if (b === '1') return a;
 return this.bin('$and', [a], [b], 1)[0];
 }
 or1(a, b) {
 if (a === '1' || b === '1') return '1';
 if (a === '0') return b;
 if (b === '0') return a;
 return this.bin('$or', [a], [b], 1)[0];
 }
 lt(a, b, signed) {
 const k = `lt:${signed ? 's' : 'u'}:${key(a)}:${key(b)}`;
 if (!this.memo.has(k)) this.memo.set(k, this.bin('$lt', a, b, 1, { signed })[0]);
 return this.memo.get(k);
 }
 equals(bits, want) {
 if (bits.length === 0) return '1';
 if (bits.every(isConst)) return bits.every((b, i) => b === want[i]) ? '1' : '0';
 if (bits.length === 1) return want[0] === '1' ? bits[0] : this.not1(bits[0]);
 return this.bin('$eq', bits, want, 1)[0];
 }
}
