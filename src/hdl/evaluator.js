// evaluator.js -- a levelised, two-valued, single-clock evaluator for the word-level netlist form of netlist.js
// (HDL Design Studio roadmap §5.2, §5.5, §9.2 step 1). It runs the JSON that Yosys `write_json` writes after
// `hierarchy -check -top <top>; proc; flatten; memory_collect; async2sync; dffunmap` for the cells netlist.js accepts.
//
// Semantics are those of Yosys's own simulation library (share/yosys/simlib.v), cell by cell:
//  - Binary operators ($and $or $xor $xnor $add $sub $mul $div $mod and the comparisons): both operands are extended to the width
//    of the operation (the widest of A, B and Y; for the comparisons the wider of A and B) and the result is cut to
//    Y_WIDTH. The extension is a sign extension only when BOTH A_SIGNED and B_SIGNED are 1; otherwise both operands are
//    zero-extended, as in Verilog. Comparisons compare signed only when both are signed. A result of one bit is
//    zero-extended to Y_WIDTH. $div and $mod truncate towards zero (the remainder has the sign of A); a divisor of 0 is
//    x in simlib.v and is read as 0 here, as every x is (see Limits).
//  - Unary operators ($not $pos $neg): A is extended to Y_WIDTH by A_SIGNED first. Reductions and $logic_* see A (and B)
//    at their own widths; signedness is irrelevant.
//  - Shifts ($shl $shr $sshl $sshr): B is always unsigned (B_SIGNED is ignored). A is extended to max(A_WIDTH, Y_WIDTH)
//    by A_SIGNED, then shifted, then cut to Y_WIDTH. $shr is a logical shift of that extended value (so a signed A is
//    sign-extended first and zeros enter at the top of the extended width); $sshr is an arithmetic shift only when
//    A_SIGNED is 1 (otherwise logical); $shl and $sshl are the same. A shift amount of at least the width gives 0
//    (or all sign bits for a signed $sshr).
//  - $shiftx (a part-select with a variable offset, `A[B +: Y_WIDTH]`; DS-7 step 0, Hazard3's CSR file): Y bit i is A bit
//    B + i; B is signed when B_SIGNED is 1 (a negative offset reaches below A), A is never extended (A_SIGNED plays no
//    part). The offset is then taken as a 32-bit signed integer, as Yosys's own evaluation does (`eval` of the own
//    WebAssembly build and simlib.v under Icarus both give offset -1 for an unsigned 32-bit B of ffffffff). Bits outside A
//    are x in simlib.v and read as 0 here.
//  - $mux: S ? B : A. $pmux: Y is A when no bit of S is set, B slice i when exactly bit i is set. With several bits set
//    simlib.v gives all-x; this evaluator reads that as 0. (Yosys's `eval` command keeps the bits on which the selected
//    inputs agree; this evaluator follows simlib.v, as instructed.)
//  - $dff: Q takes D at the rising edge of the one clock. $mem_v2: asynchronous read ports (data = word at ADDR - OFFSET,
//    0 outside SIZE), clocked write ports with a per-bit enable, applied in port order at the edge (a later port wins on
//    the same word). RD_EN, RD_ARST, RD_SRST, the transparency and priority masks and the wide-port continuation flags
//    play no part for asynchronous read ports and are ignored.
//
// Limits (stated, not hidden):
//  - TWO-VALUED. `x` and `z` constant bits read as 0, an unset memory bit is 0, and every flip-flop starts at 0 unless
//    its net has an `init` attribute. The evaluator cannot show that a value is undefined.
//  - One clock, rising edge, no asynchronous reset (async2sync has turned it into logic), no latches, no tri-state.
//  - Combinational loops are an error (netlist.js). The loop test works on cells, not on bits.
//  - `clock()` is an edge, not a level: the clock net itself keeps whatever `poke` last gave it.
//  - `read` does not settle. After `poke`, a memory `set`/`fill` or `restore`, call `settle()` (or `clock()`, which
//    settles first when needed) before reading combinational signals.
//
// Values: a signal of 32 bits or fewer is an unsigned Number (0 .. 2^32-1); a wider signal is a BigInt. Internally the
// nets are bits packed in a Uint32Array and every operand is read through a precomputed accessor; cells whose ports are
// all 32 bits or fewer run on 32-bit Number arithmetic (`>>> 0`, Math.imul), the others on BigInt.
// No DOM, no Node-only API, no architecture imports: it runs in a browser, a Worker and Node.js.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { validate, findTop, levelise, combinationalNodes, paramInt, paramBit } from './netlist.js';

const isNet = (b) => typeof b === 'number';
const maskN = (w) => (w >= 32 ? 0xFFFFFFFF : (1 << w) - 1);
const STATE_FORMAT = 'mavilera-hdl-state/1';

// ---- packed net store: accessors over contiguous runs of bit ids -------------------------------------------------

/** Splits a list of bits into runs of at most 32: consecutive net ids, or constants. */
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

/** A function returning the bits as an unsigned Number (32 bits or fewer) or a BigInt (more). */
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

/** A function storing a Number (32 bits or fewer; any integer, cut to the width) or a BigInt (more) into the bits.
 *  Constant bits in the list are skipped. */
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

// ---- cells -------------------------------------------------------------------------------------------------------

const flag = (p, k) => paramInt(p?.[k]) === 1;
const parity = (x) => { x ^= x >>> 16; x ^= x >>> 8; x ^= x >>> 4; x ^= x >>> 2; x ^= x >>> 1; return x & 1; };

/** A cell all of whose ports are 32 bits or fewer, on Number arithmetic. */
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
        else wr(0); // several select bits: all-x in simlib.v, read as 0
      };
    }
    default: break;
  }
  const fa = rd(c.A);
  const fb = c.B ? rd(c.B) : null;
  const ga = both ? () => (fa() << sa) >> sa : fa; // operand extension of the binary operators
  const gb = both ? () => (fb() << sb) >> sb : fb;
  const ea = aS ? () => (fa() << sa) >> sa : fa; // operand extension by A_SIGNED alone (unary operators, shifts)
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
    // truncating division and remainder (the remainder takes the sign of A); a zero divisor is x in simlib.v, read as 0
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
      const off = bS ? () => (fb() << sb) >> sb : bw >= 32 ? () => fb() | 0 : fb; // a 32-bit signed integer (see the header)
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

/** Any cell, on BigInt arithmetic (used when a port is wider than 32 bits, and by the tests as a second path). */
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
    case '$div': return () => { const d = gb(); wr(d === 0n ? 0n : ga() / d); }; // BigInt / and % truncate towards zero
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
      wr(ea() >> (n > wc ? wc : n)); // BigInt >> is arithmetic
    };
    case '$shiftx': {
      const awB = BigInt(aw); const ywB = BigInt(yw);
      return () => {
        const o = BigInt.asIntN(32, sgn(fb(), bw, bS)); // a 32-bit signed integer (see the header)
        if (o >= awB || o <= -ywB) wr(0n);
        else wr(o >= 0n ? fa() >> o : fa() << -o); // fa() holds A's bits only: zeros enter from outside A
      };
    }
    default: throw new Error(`cell type ${type} is not implemented`);
  }
}

const widthsOk = (c) => Object.values(c).every((b) => b.length <= 32);

// ---- the evaluator -----------------------------------------------------------------------------------------------

export class Evaluator {
  /**
   * @param {object} netlist the parsed JSON of Yosys `write_json`
   * @param {string} [top] the top module (default: the only or the marked one)
   * @param {{wide?: boolean}} [options] `wide: true` runs every cell on the BigInt path (a test hook; slower)
   * @throws {Error} with the messages of the error-level problems of validate() (`error.problems` holds them all)
   */
  constructor(netlist, top, options = {}) {
    const problems = validate(netlist, top);
    const errors = problems.filter((q) => q.severity === 'error');
    if (errors.length) {
      const e = new Error(errors.map((q) => q.message).join('\n'));
      e.problems = problems;
      throw e;
    }
    /** Warning-level problems of the netlist. */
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

    // names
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

    // memories
    this._mems = new Map(); // public name -> handle
    this._memList = []; // internal records, in cell order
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
        /** the word at storage index `index` (0 .. size-1; the address is index + offset) */
        get: (i) => data[at(i)],
        set: (i, v) => { data[at(i)] = norm(v); this._dirty = true; },
        fill: (v) => { data.fill(norm(v)); this._dirty = true; },
      };
      this._mems.set(pub, rec.handle);
      this._memList.push(rec);
      memByCell.set(cname, rec);
    }

    // combinational program, levelised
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

    // flip-flops and memory write ports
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

    // initial values (the `init` attribute of a net), then the first settle
    for (const d of Object.values(netnames)) {
      const init = d.attributes?.init;
      if (typeof init !== 'string') continue;
      const bits = d.bits ?? [];
      for (let i = 0; i < bits.length; i++) {
        if (isNet(bits[i]) && paramBit(init, i)) W[bits[i] >>> 5] |= 1 << (bits[i] & 31);
      }
    }

    // the clock net, for the caller to find
    this.clockSignal = null;
    if (isNet(clkBit)) {
      for (const [n, bits] of this._nets) if (bits.length === 1 && bits[0] === clkBit && !this._hidden.has(n)) { this.clockSignal = n; break; }
    }

    /** Counts, for reports and tests. */
    this.info = {
      top: topName, combinationalCells: program.length, flipFlopCells: this._ffs.length, flipFlopBits: ffBits,
      memories: this._memList.map((m) => ({ name: m.name, width: m.width, size: m.size, offset: m.offset })),
    };
    this.settle();
  }

  /** Evaluates every combinational cell once, in dependency order. */
  settle() {
    const p = this._program;
    for (let i = 0; i < p.length; i++) p[i]();
    this._dirty = false;
  }

  /** One rising edge of the clock: every flip-flop and every memory write takes the settled values at the same
   *  instant, then the logic settles. Settles first if an input or memory was changed since the last settle. */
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

  /** Sets a module input (any integer, cut to the port's width; a BigInt for a port wider than 32 bits). Call
   *  settle() afterwards before reading combinational signals. */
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

  /** The value of a named net: an unsigned Number for widths up to 32, a BigInt above. Does not settle. */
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

  /** The module's inputs: [{name, width}]. */
  inputs() { return [...this._inputs].map(([name, { width }]) => ({ name, width })); }

  /** The named (not compiler-generated) nets: [{name, width}]. `read` also accepts the generated names. */
  signals() {
    const out = [];
    for (const [name, bits] of this._nets) if (!this._hidden.has(name)) out.push({ name, width: bits.length });
    return out;
  }

  /** Memories by name: {name, width, size, offset, get(index), set(index, value), fill(value)}. `index` counts words
   *  from 0; the address of word `index` is `index + offset`. A word is a Number up to 32 bits, a BigInt above. */
  get memories() { return this._mems; }

  /** The state a step back needs, as plain data a structured clone can carry: flip-flop bits, input values and memory
   *  contents. `restore` then `settle()` reproduces every signal. */
  snapshot() {
    return {
      format: STATE_FORMAT,
      flipFlops: this._ffs.map((f) => f.q()),
      inputs: [...this._inputs.values()].map((i) => i.rd()),
      memories: this._memList.map((m) => m.data.slice()),
    };
  }

  /** Restores a snapshot of this same netlist. Call settle() afterwards. */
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

/** Builds an evaluator (the function form of `new Evaluator`). */
export function compile(netlist, top, options) { return new Evaluator(netlist, top, options); }
