// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { validate, findTop, levelise, combinationalNodes, paramInt, paramBit } from './netlist.js';
const isNet = (b) => typeof b === 'number';
const maskN = (w) => (w >= 32 ? 0xFFFFFFFF : (1 << w) - 1);
const STATE_FORMAT = 'mavilera-hdl-state/1';
function segmentsOf(bits) {
 const segs = [];
 let i = 0;
 while (i < bits.length) {
 const b = bits[i];
 if (isNet(b)) {
 let len = 1;
 while (i + len < bits.length && len < 32 && bits[i + len] === b + len) len++;
 segs.push({ net: true, start: b, len, dst: i });
 i += len;
 } else {
 let len = 0; let value = 0;
 while (i + len < bits.length && len < 32 && !isNet(bits[i + len])) { if (bits[i + len] === '1') value |= 1 << len; len++; }
 segs.push({ net: false, value: value >>> 0, len, dst: i });
 i += len;
 }
 }
 return segs;
}
function prep(s) {
 const sh = s.start & 31; const m = maskN(s.len);
 const spill = sh + s.len > 32;
 return { wi: s.start >>> 5, sh, m, len: s.len, dst: s.dst, dstB: BigInt(s.dst), spill, nm: ~(m << sh), nmh: spill ? ~(m >>> (32 - sh)) : 0 };
}
function makeReader(W, bits) {
 const segs = segmentsOf(bits);
 if (bits.length <= 32) {
 let k = 0; const nets = [];
 for (const s of segs) { if (s.net) nets.push(prep(s)); else k |= s.value << s.dst; }
 k >>>= 0;
 if (nets.length === 0) return () => k;
 if (nets.length === 1 && k === 0 && nets[0].dst === 0) {
 const { wi, sh, m, spill } = nets[0];
 return spill ? () => (((W[wi] >>> sh) | (W[wi + 1] << (32 - sh))) & m) >>> 0 : () => ((W[wi] >>> sh) & m) >>> 0;
 }
 return () => {
 let x = k;
 for (let i = 0; i < nets.length; i++) {
 const s = nets[i];
 let v = W[s.wi] >>> s.sh;
 if (s.spill) v |= W[s.wi + 1] << (32 - s.sh);
 x |= (v & s.m) << s.dst;
 }
 return x >>> 0;
 };
 }
 let k = 0n; const nets = [];
 for (const s of segs) { if (s.net) nets.push(prep(s)); else k |= BigInt(s.value) << BigInt(s.dst); }
 return () => {
 let x = k;
 for (let i = 0; i < nets.length; i++) {
 const s = nets[i];
 let v = W[s.wi] >>> s.sh;
 if (s.spill) v |= W[s.wi + 1] << (32 - s.sh);
 x |= BigInt((v & s.m) >>> 0) << s.dstB;
 }
 return x;
 };
}
function makeWriter(W, bits) {
 const nets = segmentsOf(bits).filter((s) => s.net).map(prep);
 if (bits.length <= 32) {
 if (nets.length === 1 && nets[0].dst === 0 && !nets[0].spill) {
 const { wi, sh, m, nm } = nets[0];
 return (x) => { W[wi] = (W[wi] & nm) | ((x & m) << sh); };
 }
 return (x) => {
 for (let i = 0; i < nets.length; i++) {
 const s = nets[i];
 const c = (x >>> s.dst) & s.m;
 W[s.wi] = (W[s.wi] & s.nm) | (c << s.sh);
 if (s.spill) W[s.wi + 1] = (W[s.wi + 1] & s.nmh) | (c >>> (32 - s.sh));
 }
 };
 }
 return (x) => {
 for (let i = 0; i < nets.length; i++) {
 const s = nets[i];
 const c = Number((x >> s.dstB) & BigInt(s.m));
 W[s.wi] = (W[s.wi] & s.nm) | (c << s.sh);
 if (s.spill) W[s.wi + 1] = (W[s.wi + 1] & s.nmh) | (c >>> (32 - s.sh));
 }
 };
}
const numReader = (W, bits) => { const r = makeReader(W, bits); return bits.length <= 32 ? r : () => Number(r()); };
const bigReader = (W, bits) => { const r = makeReader(W, bits); return bits.length <= 32 ? () => BigInt(r()) : r; };
const bigWriter = (W, bits) => {
 const wr = makeWriter(W, bits);
 return bits.length <= 32 ? (x) => wr(Number(BigInt.asUintN(32, x))) : wr;
};
const flag = (p, k) => paramInt(p?.[k]) === 1;
const parity = (x) => { x ^= x >>> 16; x ^= x >>> 8; x ^= x >>> 4; x ^= x >>> 2; x ^= x >>> 1; return x & 1; };
function narrowCell(W, type, p, c) {
 const rd = (b) => makeReader(W, b);
 const wr = makeWriter(W, c.Y);
 const yw = c.Y.length;
 const aw = c.A ? c.A.length : 0; const bw = c.B ? c.B.length : 0;
 const aS = flag(p, 'A_SIGNED'); const bS = flag(p, 'B_SIGNED');
 const both = aS && bS;
 const sa = 32 - aw; const sb = 32 - bw;
 switch (type) {
 case '$mux': { const fs = rd(c.S); const fa = rd(c.A); const fb = rd(c.B); return () => wr(fs() ? fb() : fa()); }
 case '$pmux': {
 const fs = rd(c.S); const fa = rd(c.A);
 const bs = [];
 for (let i = 0; i < c.S.length; i++) bs.push(rd(c.B.slice(i * yw, (i + 1) * yw)));
 return () => {
 const s = fs();
 if (s === 0) wr(fa());
 else if ((s & (s - 1)) === 0) wr(bs[31 - Math.clz32(s)]());
 else wr(0);
 };
 }
 default: break;
 }
 const fa = rd(c.A);
 const fb = c.B ? rd(c.B) : null;
 const ga = both ? () => (fa() << sa) >> sa : fa;
 const gb = both ? () => (fb() << sb) >> sb : fb;
 const ea = aS ? () => (fa() << sa) >> sa : fa;
 switch (type) {
 case '$not': return () => wr(~ea());
 case '$pos': return () => wr(ea());
 case '$neg': return () => wr(-ea());
 case '$logic_not': return () => wr(fa() === 0 ? 1 : 0);
 case '$reduce_and': { const full = maskN(aw); return () => wr(fa() === full ? 1 : 0); }
 case '$reduce_or': case '$reduce_bool': return () => wr(fa() !== 0 ? 1 : 0);
 case '$reduce_xor': return () => wr(parity(fa()));
 case '$reduce_xnor': return () => wr(parity(fa()) ^ 1);
 case '$and': return () => wr(ga() & gb());
 case '$or': return () => wr(ga() | gb());
 case '$xor': return () => wr(ga() ^ gb());
 case '$xnor': return () => wr(~(ga() ^ gb()));
 case '$add': return () => wr(ga() + gb());
 case '$sub': return () => wr(ga() - gb());
 case '$mul': return () => wr(Math.imul(ga(), gb()));
 case '$div': return () => { const d = gb(); wr(d === 0 ? 0 : Math.trunc(ga() / d)); };
 case '$mod': return () => { const d = gb(); wr(d === 0 ? 0 : ga() % d); };
 case '$eq': return () => wr(ga() === gb() ? 1 : 0);
 case '$ne': return () => wr(ga() !== gb() ? 1 : 0);
 case '$lt': return () => wr(ga() < gb() ? 1 : 0);
 case '$le': return () => wr(ga() <= gb() ? 1 : 0);
 case '$gt': return () => wr(ga() > gb() ? 1 : 0);
 case '$ge': return () => wr(ga() >= gb() ? 1 : 0);
 case '$logic_and': return () => wr(fa() !== 0 && fb() !== 0 ? 1 : 0);
 case '$logic_or': return () => wr(fa() !== 0 || fb() !== 0 ? 1 : 0);
 case '$shl': case '$sshl': return () => { const n = fb(); wr(n > 31 ? 0 : ea() << n); };
 case '$shr': {
 const wc = Math.max(aw, yw); const mc = maskN(wc);
 const ec = aS ? () => ((fa() << sa) >> sa) & mc : fa;
 return () => { const n = fb(); wr(n >= wc ? 0 : ec() >>> n); };
 }
 case '$sshr': {
 if (aS) return () => { const n = fb(); wr(((fa() << sa) >> sa) >> (n > 31 ? 31 : n)); };
 const wc = Math.max(aw, yw);
 return () => { const n = fb(); wr(n >= wc ? 0 : fa() >>> n); };
 }
 case '$shiftx': {
 const off = bS ? () => (fb() << sb) >> sb : bw >= 32 ? () => fb() | 0 : fb;
 return () => {
 const o = off();
 if (o >= aw || o <= -yw) wr(0);
 else wr(o >= 0 ? fa() >>> o : fa() << -o);
 };
 }
 default: throw new Error(`cell type ${type} is not implemented`);
 }
}
const bitCount = (x) => { let n = 0; for (; x; x >>= 1n) n += Number(x & 1n); return n; };
function wideCell(W, type, p, c) {
 const rd = (b) => bigReader(W, b);
 const wr = bigWriter(W, c.Y);
 const yw = c.Y.length;
 const aw = c.A ? c.A.length : 0; const bw = c.B ? c.B.length : 0;
 const aS = flag(p, 'A_SIGNED'); const bS = flag(p, 'B_SIGNED');
 const both = aS && bS;
 const sgn = (x, w, s) => (s && w > 0 && ((x >> BigInt(w - 1)) & 1n) ? x - (1n << BigInt(w)) : x);
 if (type === '$mux') { const fs = rd(c.S); const fa = rd(c.A); const fb = rd(c.B); return () => wr(fs() ? fb() : fa()); }
 if (type === '$pmux') {
 const fs = rd(c.S); const fa = rd(c.A);
 const bs = [];
 for (let i = 0; i < c.S.length; i++) bs.push(rd(c.B.slice(i * yw, (i + 1) * yw)));
 return () => {
 const s = fs();
 const n = bitCount(s);
 if (n === 0) wr(fa());
 else if (n === 1) wr(bs[s.toString(2).length - 1]());
 else wr(0n);
 };
 }
 const fa = rd(c.A);
 const fb = c.B ? rd(c.B) : null;
 const ga = () => sgn(fa(), aw, both);
 const gb = () => sgn(fb(), bw, both);
 const ea = () => sgn(fa(), aw, aS);
 const bool = (t) => (t ? 1n : 0n);
 const wc = BigInt(Math.max(aw, yw));
 switch (type) {
 case '$not': return () => wr(~ea());
 case '$pos': return () => wr(ea());
 case '$neg': return () => wr(-ea());
 case '$logic_not': return () => wr(bool(fa() === 0n));
 case '$reduce_and': { const full = (1n << BigInt(aw)) - 1n; return () => wr(bool(fa() === full)); }
 case '$reduce_or': case '$reduce_bool': return () => wr(bool(fa() !== 0n));
 case '$reduce_xor': return () => wr(BigInt(bitCount(fa()) & 1));
 case '$reduce_xnor': return () => wr(BigInt((bitCount(fa()) & 1) ^ 1));
 case '$and': return () => wr(ga() & gb());
 case '$or': return () => wr(ga() | gb());
 case '$xor': return () => wr(ga() ^ gb());
 case '$xnor': return () => wr(~(ga() ^ gb()));
 case '$add': return () => wr(ga() + gb());
 case '$sub': return () => wr(ga() - gb());
 case '$mul': return () => wr(ga() * gb());
 case '$div': return () => { const d = gb(); wr(d === 0n ? 0n : ga() / d); };
 case '$mod': return () => { const d = gb(); wr(d === 0n ? 0n : ga() % d); };
 case '$eq': return () => wr(bool(ga() === gb()));
 case '$ne': return () => wr(bool(ga() !== gb()));
 case '$lt': return () => wr(bool(ga() < gb()));
 case '$le': return () => wr(bool(ga() <= gb()));
 case '$gt': return () => wr(bool(ga() > gb()));
 case '$ge': return () => wr(bool(ga() >= gb()));
 case '$logic_and': return () => wr(bool(fa() !== 0n && fb() !== 0n));
 case '$logic_or': return () => wr(bool(fa() !== 0n || fb() !== 0n));
 case '$shl': case '$sshl': return () => { const n = fb(); wr(n >= BigInt(yw) ? 0n : ea() << n); };
 case '$shr': return () => { const n = fb(); wr(n >= wc ? 0n : BigInt.asUintN(Number(wc), ea()) >> n); };
 case '$sshr': return () => {
 const n = fb();
 if (!aS) { wr(n >= wc ? 0n : fa() >> n); return; }
 wr(ea() >> (n > wc ? wc : n));
 };
 case '$shiftx': {
 const awB = BigInt(aw); const ywB = BigInt(yw);
 return () => {
 const o = BigInt.asIntN(32, sgn(fb(), bw, bS));
 if (o >= awB || o <= -ywB) wr(0n);
 else wr(o >= 0n ? fa() >> o : fa() << -o);
 };
 }
 default: throw new Error(`cell type ${type} is not implemented`);
 }
}
const widthsOk = (c) => Object.values(c).every((b) => b.length <= 32);
export class Evaluator {
 constructor(netlist, top, options = {}) {
 const problems = validate(netlist, top);
 const errors = problems.filter((q) => q.severity === 'error');
 if (errors.length) {
 const e = new Error(errors.map((q) => q.message).join('\n'));
 e.problems = problems;
 throw e;
 }
 this.warnings = problems;
 const { name: topName, module } = findTop(netlist, top);
 const cells = module.cells ?? {};
 const ports = module.ports ?? {};
 const netnames = module.netnames ?? {};
 let max = 1;
 const note = (bits) => { for (const b of bits) if (isNet(b) && b > max) max = b; };
 for (const d of Object.values(netnames)) note(d.bits ?? []);
 for (const d of Object.values(ports)) note(d.bits ?? []);
 for (const c of Object.values(cells)) for (const bits of Object.values(c.connections ?? {})) note(bits);
 const W = new Uint32Array((max >>> 5) + 2);
 this._W = W;
 this._dirty = true;
 this._nets = new Map();
 this._hidden = new Set();
 for (const [n, d] of Object.entries(netnames)) {
 this._nets.set(n, d.bits ?? []);
 if (d.hide_name) this._hidden.add(n);
 }
 this._readers = new Map();
 this._inputs = new Map();
 for (const [n, d] of Object.entries(ports)) {
 if (d.direction !== 'input' && d.direction !== 'inout') continue;
 const bits = d.bits ?? [];
 this._inputs.set(n, { width: bits.length, wr: makeWriter(W, bits), rd: makeReader(W, bits) });
 if (!this._nets.has(n)) this._nets.set(n, bits);
 }
 this._mems = new Map();
 this._memList = [];
 const memByCell = new Map();
 for (const [cname, c] of Object.entries(cells)) {
 if (c.type !== '$mem_v2') continue;
 const p = c.parameters ?? {};
 const width = paramInt(p.WIDTH); const size = paramInt(p.SIZE); const abits = paramInt(p.ABITS);
 let offset = paramInt(p.OFFSET);
 if (typeof p.OFFSET === 'string' && p.OFFSET.length === 32 && offset >= 2 ** 31) offset -= 2 ** 32;
 const wide = width > 32;
 const data = wide ? new Array(size).fill(0n) : new Uint32Array(size);
 const init = p.INIT;
 if (init !== undefined && init !== null) {
 const s = typeof init === 'number' ? (init >>> 0).toString(2).padStart(32, '0') : String(init);
 for (let i = 0; i < size; i++) {
 let bits = '';
 for (let j = width - 1; j >= 0; j--) { const k = s.length - 1 - (i * width + j); bits += k >= 0 && s[k] === '1' ? '1' : '0'; }
 data[i] = wide ? BigInt(`0b${bits}`) : parseInt(bits, 2);
 }
 }
 let pub = String(p.MEMID ?? cname).replace(/^\\/, '');
 if (pub === '' || this._mems.has(pub)) pub = `${pub}${pub ? '#' : ''}${cname}`;
 const wmask = wide ? (1n << BigInt(width)) - 1n : maskN(width);
 const norm = wide ? (v) => BigInt.asUintN(width, BigInt(v)) : (v) => (((typeof v === 'bigint' ? Number(BigInt.asUintN(32, v)) : v) & wmask) >>> 0);
 const rec = { name: pub, width, size, offset, abits, wide, data, cell: c, handle: null };
 const at = (i) => { if (!Number.isInteger(i) || i < 0 || i >= size) throw new RangeError(`memory ${pub}: word index ${i} outside 0..${size - 1}`); return i; };
 rec.handle = {
 name: pub, width, size, offset,
 get: (i) => data[at(i)],
 set: (i, v) => { data[at(i)] = norm(v); this._dirty = true; },
 fill: (v) => { data.fill(norm(v)); this._dirty = true; },
 };
 this._mems.set(pub, rec.handle);
 this._memList.push(rec);
 memByCell.set(cname, rec);
 }
 const nodes = combinationalNodes(module);
 const lv = levelise(nodes);
 const forceWide = options.wide === true;
 const program = [];
 for (const idx of lv.order) {
 const n = nodes[idx];
 const c = cells[n.name];
 if (c.type === '$mem_v2') {
 const rec = memByCell.get(n.name);
 const rp = paramInt(c.parameters.RD_PORTS);
 const rports = [];
 for (let k = 0; k < rp; k++) {
 const ra = numReader(W, c.connections.RD_ADDR.slice(k * rec.abits, (k + 1) * rec.abits));
 rports.push({ ra, wr: makeWriter(W, c.connections.RD_DATA.slice(k * rec.width, (k + 1) * rec.width)) });
 }
 const { data, size, offset } = rec; const zero = rec.wide ? 0n : 0;
 program.push(() => {
 for (let k = 0; k < rports.length; k++) {
 const a = rports[k].ra() - offset;
 rports[k].wr(a >= 0 && a < size ? data[a] : zero);
 }
 });
 } else {
 program.push(!forceWide && widthsOk(c.connections) ? narrowCell(W, c.type, c.parameters, c.connections) : wideCell(W, c.type, c.parameters, c.connections));
 }
 }
 this._program = program;
 this._ffs = [];
 this._wports = [];
 let ffBits = 0;
 let clkBit = null;
 for (const c of Object.values(cells)) {
 if (c.type === '$dff') {
 this._ffs.push({ d: makeReader(W, c.connections.D), q: makeReader(W, c.connections.Q), wq: makeWriter(W, c.connections.Q), next: 0 });
 ffBits += c.connections.Q.length;
 clkBit ??= c.connections.CLK[0];
 }
 }
 for (const [cname, rec] of memByCell) {
 const c = cells[cname];
 const wp = paramInt(c.parameters.WR_PORTS);
 for (let k = 0; k < wp; k++) {
 const sl = (port, n) => c.connections[port].slice(k * n, (k + 1) * n);
 this._wports.push({
 rec, en: makeReader(W, sl('WR_EN', rec.width)), addr: numReader(W, sl('WR_ADDR', rec.abits)),
 data: makeReader(W, sl('WR_DATA', rec.width)), act: false, a: 0, d: 0, enV: 0,
 });
 clkBit ??= c.connections.WR_CLK[k];
 }
 }
 for (const d of Object.values(netnames)) {
 const init = d.attributes?.init;
 if (typeof init !== 'string') continue;
 const bits = d.bits ?? [];
 for (let i = 0; i < bits.length; i++) {
 if (isNet(bits[i]) && paramBit(init, i)) W[bits[i] >>> 5] |= 1 << (bits[i] & 31);
 }
 }
 this.clockSignal = null;
 if (isNet(clkBit)) {
 for (const [n, bits] of this._nets) if (bits.length === 1 && bits[0] === clkBit && !this._hidden.has(n)) { this.clockSignal = n; break; }
 }
 this.info = {
 top: topName, combinationalCells: program.length, flipFlopCells: this._ffs.length, flipFlopBits: ffBits,
 memories: this._memList.map((m) => ({ name: m.name, width: m.width, size: m.size, offset: m.offset })),
 };
 this.settle();
 }
 settle() {
 const p = this._program;
 for (let i = 0; i < p.length; i++) p[i]();
 this._dirty = false;
 }
 clock() {
 if (this._dirty) this.settle();
 const ffs = this._ffs;
 for (let i = 0; i < ffs.length; i++) ffs[i].next = ffs[i].d();
 const wps = this._wports;
 for (let i = 0; i < wps.length; i++) {
 const w = wps[i];
 const en = w.en();
 if (w.rec.wide ? en === 0n : en === 0) { w.act = false; continue; }
 w.act = true;
 w.enV = en;
 w.a = Number(w.addr()) - w.rec.offset;
 w.d = w.data();
 }
 for (let i = 0; i < ffs.length; i++) ffs[i].wq(ffs[i].next);
 for (let i = 0; i < wps.length; i++) {
 const w = wps[i];
 if (!w.act || w.a < 0 || w.a >= w.rec.size) continue;
 const { data } = w.rec;
 if (w.rec.wide) data[w.a] = (data[w.a] & ~w.enV) | (w.d & w.enV);
 else data[w.a] = ((data[w.a] & ~w.enV) | (w.d & w.enV)) >>> 0;
 }
 this.settle();
 }
 poke(name, value) {
 const port = this._inputs.get(name);
 if (!port) throw new Error(`"${name}" is not an input of the module (inputs: ${[...this._inputs.keys()].join(', ')}).`);
 if (port.width > 32) {
 port.wr(BigInt.asUintN(port.width, BigInt(value)));
 } else if (typeof value === 'bigint') {
 port.wr(Number(BigInt.asUintN(32, value)));
 } else {
 if (!Number.isInteger(value)) throw new TypeError(`poke ${name}: ${value} is not an integer`);
 port.wr(value);
 }
 this._dirty = true;
 }
 read(name) {
 let r = this._readers.get(name);
 if (!r) {
 const bits = this._nets.get(name);
 if (!bits) throw new Error(`No signal named "${name}".`);
 r = makeReader(this._W, bits);
 this._readers.set(name, r);
 }
 return r();
 }
 inputs() { return [...this._inputs].map(([name, { width }]) => ({ name, width })); }
 signals() {
 const out = [];
 for (const [name, bits] of this._nets) if (!this._hidden.has(name)) out.push({ name, width: bits.length });
 return out;
 }
 get memories() { return this._mems; }
 snapshot() {
 return {
 format: STATE_FORMAT,
 flipFlops: this._ffs.map((f) => f.q()),
 inputs: [...this._inputs.values()].map((i) => i.rd()),
 memories: this._memList.map((m) => m.data.slice()),
 };
 }
 restore(s) {
 if (!s || s.format !== STATE_FORMAT || s.flipFlops.length !== this._ffs.length || s.inputs.length !== this._inputs.size || s.memories.length !== this._memList.length) {
 throw new Error('The snapshot does not belong to this netlist.');
 }
 this._memList.forEach((m, i) => { if (s.memories[i].length !== m.size) throw new Error(`The snapshot's memory ${m.name} has the wrong size.`); });
 this._ffs.forEach((f, i) => f.wq(s.flipFlops[i]));
 [...this._inputs.values()].forEach((inp, i) => inp.wr(s.inputs[i]));
 this._memList.forEach((m, i) => { for (let j = 0; j < m.size; j++) m.data[j] = s.memories[i][j]; });
 this._dirty = true;
 }
}
export function compile(netlist, top, options) { return new Evaluator(netlist, top, options); }
