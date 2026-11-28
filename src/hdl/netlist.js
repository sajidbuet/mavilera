// netlist.js -- the netlist form the Design Studio accepts (HDL Design Studio roadmap §5.2, §9.2 step 1): the JSON that
// Yosys `write_json` writes for one flattened module after
//   hierarchy -check -top <top>; proc; flatten; memory_collect; async2sync; dffunmap
// restricted to the word-level cells listed here, with a validator that reports what the evaluator (evaluator.js)
// cannot run. The semantics of every cell are those of Yosys's own simulation library (share/yosys/simlib.v), which the
// evaluator documents and its tests check.
//
// Accepted: the combinational cells of CELL_TYPES; `$dff` (rising edge only); `$mem_v2` with asynchronous read ports and
// clocked (rising-edge) write ports with a per-bit enable; `$scopeinfo` (ignored). One clock net. No `x` or `z`
// semantics: the evaluator is two-valued (see evaluator.js). A bit in the JSON is an integer net id or one of the strings
// "0", "1", "x", "z". `$div` and `$mod` (truncating division and remainder, signed when both operands are) are accepted
// since DS-3 step 0; simlib.v gives x for a zero divisor and the evaluator reads that as 0, so a design must not let a
// zero divisor reach an output (the library's `muldiv` selects the RISC-V results with multiplexers).
// No DOM, no Node-only API, no architecture imports.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

/** Accepted combinational cells (each has outputs `Y` only). */
export const CELL_TYPES = Object.freeze([
  '$not', '$pos', '$neg', '$and', '$or', '$xor', '$xnor', '$add', '$sub', '$mul', '$div', '$mod',
  '$eq', '$ne', '$lt', '$le', '$gt', '$ge', '$logic_not', '$logic_and', '$logic_or',
  '$reduce_and', '$reduce_or', '$reduce_xor', '$reduce_xnor', '$reduce_bool',
  '$shl', '$shr', '$sshl', '$sshr', '$shiftx', '$mux', '$pmux',
]);
/** Accepted state-holding cells. */
export const SEQUENTIAL_TYPES = Object.freeze(['$dff', '$mem_v2']);
/** Cells that are read and dropped. */
export const IGNORED_TYPES = Object.freeze(['$scopeinfo']);

const UNARY = new Set(['$not', '$pos', '$neg', '$logic_not', '$reduce_and', '$reduce_or', '$reduce_xor', '$reduce_xnor', '$reduce_bool']);
const BINARY = new Set(['$and', '$or', '$xor', '$xnor', '$add', '$sub', '$mul', '$div', '$mod', '$eq', '$ne', '$lt', '$le', '$gt', '$ge',
  '$logic_and', '$logic_or', '$shl', '$shr', '$sshl', '$sshr', '$shiftx']);

/** A parameter as written by write_json: a number, or a binary string (MSB first; `x` and `z` read as 0). */
export function paramInt(p, fallback = 0) {
  if (p === undefined || p === null) return fallback;
  if (typeof p === 'number') return p;
  const s = String(p).replace(/[^01]/g, '0');
  return s === '' ? fallback : parseInt(s, 2);
}

/** Bit `k` (0 = least significant) of a parameter written as a number or a binary string; 0 beyond its length. */
export function paramBit(p, k) {
  if (p === undefined || p === null) return 0;
  if (typeof p === 'number') return k < 32 ? (p >>> k) & 1 : 0;
  const s = String(p);
  return k < s.length && s[s.length - 1 - k] === '1' ? 1 : 0;
}

const isNet = (b) => typeof b === 'number';

/** Names the cell's output ports. */
export const outputPortsOf = (type) => (type === '$dff' ? ['Q'] : type === '$mem_v2' ? ['RD_DATA'] : ['Y']);

/**
 * The module to use. `top` is a module name with or without Yosys's leading backslash; without it the only module, or
 * the one carrying the `top` attribute, is used.
 * @returns {{name: string, module: object}|{error: string}}
 */
export function findTop(netlist, top) {
  const mods = netlist && typeof netlist === 'object' ? netlist.modules : null;
  if (!mods || typeof mods !== 'object' || Object.keys(mods).length === 0) return { error: 'The netlist has no "modules" object.' };
  const names = Object.keys(mods);
  if (top !== undefined) {
    const bare = String(top).replace(/^\\/, '');
    const hit = names.find((n) => n === top || n.replace(/^\\/, '') === bare);
    return hit ? { name: hit, module: mods[hit] } : { error: `The netlist has no module named "${top}" (it has: ${names.join(', ')}).` };
  }
  if (names.length === 1) return { name: names[0], module: mods[names[0]] };
  const marked = names.filter((n) => paramInt(mods[n].attributes?.top) === 1);
  if (marked.length === 1) return { name: marked[0], module: mods[marked[0]] };
  return { error: `The netlist has ${names.length} modules and none is marked "top"; name the top module (${names.join(', ')}).` };
}

/** A cell's width-checked ports, or a message saying what is wrong with it. */
function shapeProblem(type, c) {
  const need = (...ports) => {
    for (const p of ports) if (!Array.isArray(c[p])) return `has no connection for port ${p}`;
    return null;
  };
  let m;
  if (UNARY.has(type)) return need('A', 'Y');
  if (BINARY.has(type)) return need('A', 'B', 'Y');
  if (type === '$mux') {
    if ((m = need('A', 'B', 'S', 'Y'))) return m;
    if (c.A.length !== c.Y.length || c.B.length !== c.Y.length) return 'has ports A, B and Y of different widths';
    return c.S.length === 1 ? null : 'has a select S that is not one bit wide';
  }
  if (type === '$pmux') {
    if ((m = need('A', 'B', 'S', 'Y'))) return m;
    if (c.A.length !== c.Y.length) return 'has ports A and Y of different widths';
    return c.B.length === c.Y.length * c.S.length ? null : 'has a port B whose width is not the width of Y times the width of S';
  }
  if (type === '$dff') {
    if ((m = need('CLK', 'D', 'Q'))) return m;
    if (c.CLK.length !== 1) return 'has a clock CLK that is not one bit wide';
    return c.D.length === c.Q.length ? null : 'has ports D and Q of different widths';
  }
  return null;
}

function memShape(p, c) {
  const w = paramInt(p.WIDTH); const ab = paramInt(p.ABITS); const rp = paramInt(p.RD_PORTS); const wp = paramInt(p.WR_PORTS);
  const size = paramInt(p.SIZE);
  if (!(w > 0) || !(size > 0) || !(ab >= 0) || rp < 0 || wp < 0) return 'has non-positive WIDTH or SIZE';
  const want = { RD_ADDR: rp * ab, RD_DATA: rp * w, WR_EN: wp * w, WR_ADDR: wp * ab, WR_DATA: wp * w, WR_CLK: wp };
  for (const [port, n] of Object.entries(want)) {
    if (!Array.isArray(c[port])) return `has no connection for port ${port}`;
    if (c[port].length !== n) return `has port ${port} ${c[port].length} bits wide where its parameters need ${n}`;
  }
  return null;
}

/**
 * The combinational nodes of a module, in the form `levelise` takes: every accepted combinational cell, and one node for
 * each `$mem_v2` (inputs: the read addresses; outputs: the read data).
 */
export function combinationalNodes(module) {
  const nodes = [];
  for (const [name, c] of Object.entries(module.cells ?? {})) {
    const t = c.type;
    if (CELL_TYPES.includes(t)) {
      nodes.push({ name, type: t, ins: Object.entries(c.connections).filter(([p]) => p !== 'Y').map(([, b]) => b), outs: [c.connections.Y] });
    } else if (t === '$mem_v2') {
      nodes.push({ name, type: t, ins: [c.connections.RD_ADDR], outs: [c.connections.RD_DATA] });
    }
  }
  return nodes;
}

/**
 * Orders nodes so that a node follows the nodes that drive its inputs (iterative depth-first search, so a long chain
 * cannot overflow the call stack).
 * @param {{ins: Array<Array>, outs: Array<Array>}[]} nodes
 * @returns {{order: number[]}|{loop: number}} the node indices in evaluation order, or the index of a node on a loop
 */
export function levelise(nodes) {
  const driver = new Map();
  nodes.forEach((n, i) => { for (const bits of n.outs) for (const b of bits) if (isNet(b)) driver.set(b, i); });
  const deps = nodes.map((n) => {
    const s = new Set();
    for (const bits of n.ins) for (const b of bits) { const d = driver.get(b); if (d !== undefined) s.add(d); }
    return [...s];
  });
  const state = new Uint8Array(nodes.length); // 0 new, 1 on the stack, 2 done
  const ptr = new Int32Array(nodes.length);
  const order = [];
  for (let root = 0; root < nodes.length; root++) {
    if (state[root] !== 0) continue;
    const stack = [root];
    state[root] = 1;
    while (stack.length) {
      const i = stack[stack.length - 1];
      if (ptr[i] < deps[i].length) {
        const d = deps[i][ptr[i]++];
        if (state[d] === 1) return { loop: d };
        if (state[d] === 0) { state[d] = 1; stack.push(d); }
      } else {
        state[i] = 2;
        order.push(i);
        stack.pop();
      }
    }
  }
  return { order };
}

/**
 * Checks a netlist against the accepted form.
 * @param {object} netlist the parsed JSON of Yosys `write_json`
 * @param {string} [top] the top module (see findTop)
 * @returns {{severity: 'error'|'warning', code: string, cell?: string, signal?: string, message: string}[]}
 *   Codes: malformed, no-top, unknown-cell, bad-cell, falling-edge, bad-clock, multiple-clocks, synchronous-read-port,
 *   asynchronous-write-port, multiple-drivers, undriven-input, combinational-loop.
 */
export function validate(netlist, top) {
  const problems = [];
  const add = (severity, code, message, extra = {}) => problems.push({ severity, code, ...extra, message });
  const found = findTop(netlist, top);
  if (found.error) { add('error', netlist && netlist.modules && Object.keys(netlist.modules).length ? 'no-top' : 'malformed', found.error); return problems; }
  const { module } = found;
  const cells = module.cells ?? {};
  const ports = module.ports ?? {};
  const netnames = module.netnames ?? {};

  // a readable name for a bit, for messages: the first public net name that holds it
  let bitNames = null;
  const nameOf = (bit) => {
    if (!bitNames) {
      bitNames = new Map();
      const entries = Object.entries(netnames).sort(([, a], [, b]) => (a.hide_name ? 1 : 0) - (b.hide_name ? 1 : 0));
      for (const [n, d] of entries) (d.bits ?? []).forEach((b, i) => { if (isNet(b) && !bitNames.has(b)) bitNames.set(b, (d.bits.length > 1 ? `${n}[${i}]` : n)); });
    }
    return bitNames.get(bit) ?? `net ${bit}`;
  };

  const drivers = new Map(); // bit -> first driver (cell name or 'input <port>')
  const multi = new Set();
  const claim = (bit, who, signalCell) => {
    if (!isNet(bit)) return;
    if (drivers.has(bit)) {
      const key = `${nameOf(bit).replace(/\[\d+\]$/, '')}|${drivers.get(bit)}|${who}`;
      if (!multi.has(key)) {
        multi.add(key);
        add('error', 'multiple-drivers', `Signal "${nameOf(bit)}" is driven by more than one output (${drivers.get(bit)} and ${who}).`,
          { ...(signalCell ? { cell: signalCell } : {}), signal: nameOf(bit) });
      }
    } else drivers.set(bit, who);
  };
  for (const [pn, p] of Object.entries(ports)) {
    if (p.direction === 'input' || p.direction === 'inout') for (const b of p.bits ?? []) claim(b, `input "${pn}"`);
  }

  const clocks = new Map(); // net id -> [users]
  const useClock = (bit, who, cell) => {
    if (!isNet(bit)) { add('error', 'bad-clock', `${who} has a clock that is the constant ${bit}.`, { cell }); return; }
    if (!clocks.has(bit)) clocks.set(bit, []);
    clocks.get(bit).push(who);
  };

  let shapesOk = true;
  const inputBits = []; // [cell, port, bits] to check for drivers
  for (const [name, c] of Object.entries(cells)) {
    const t = c.type;
    if (IGNORED_TYPES.includes(t)) continue;
    const conns = c.connections ?? {};
    const known = CELL_TYPES.includes(t) || SEQUENTIAL_TYPES.includes(t);
    if (!known) {
      add('error', 'unknown-cell', `Cell "${name}" has the type ${t}, which the simulator does not accept.`, { cell: name });
      for (const [p, dir] of Object.entries(c.port_directions ?? {})) if (dir === 'output') for (const b of conns[p] ?? []) claim(b, `cell "${name}"`, name);
      continue;
    }
    const sp = t === '$mem_v2' ? memShape(c.parameters ?? {}, conns) : shapeProblem(t, conns);
    if (sp) { add('error', 'bad-cell', `Cell "${name}" (${t}) ${sp}.`, { cell: name }); shapesOk = false; continue; }
    for (const o of outputPortsOf(t)) for (const b of conns[o]) claim(b, `cell "${name}"`, name);
    const p = c.parameters ?? {};
    if (t === '$dff') {
      if (paramInt(p.CLK_POLARITY, 1) !== 1) add('error', 'falling-edge', `Flip-flop "${name}" is falling-edge triggered; only rising-edge flip-flops are accepted.`, { cell: name });
      else useClock(conns.CLK[0], `flip-flop "${name}"`, name);
      inputBits.push([name, 'CLK', conns.CLK], [name, 'D', conns.D]);
    } else if (t === '$mem_v2') {
      const rp = paramInt(p.RD_PORTS); const wp = paramInt(p.WR_PORTS);
      for (let k = 0; k < rp; k++) {
        if (paramBit(p.RD_CLK_ENABLE, k)) add('error', 'synchronous-read-port', `Memory "${name}" has a synchronous (clocked) read port ${k}; only asynchronous read ports are accepted.`, { cell: name });
      }
      for (let k = 0; k < wp; k++) {
        if (!paramBit(p.WR_CLK_ENABLE, k)) add('error', 'asynchronous-write-port', `Memory "${name}" has an asynchronous write port ${k}; only clocked write ports are accepted.`, { cell: name });
        else if (!paramBit(p.WR_CLK_POLARITY, k)) add('error', 'falling-edge', `Memory "${name}" has a write port ${k} on the falling clock edge; only the rising edge is accepted.`, { cell: name });
        else useClock(conns.WR_CLK[k], `write port ${k} of memory "${name}"`, name);
      }
      inputBits.push([name, 'RD_ADDR', conns.RD_ADDR], [name, 'WR_ADDR', conns.WR_ADDR], [name, 'WR_EN', conns.WR_EN], [name, 'WR_DATA', conns.WR_DATA]);
    } else {
      for (const [port, bits] of Object.entries(conns)) if (port !== 'Y') inputBits.push([name, port, bits]);
    }
  }

  if (clocks.size > 1) {
    const list = [...clocks.entries()].map(([b, users]) => `"${nameOf(b)}" (${users[0]}${users.length > 1 ? ' and others' : ''})`);
    add('error', 'multiple-clocks', `The design has more than one clock net: ${list.join(', ')}. Only one clock is accepted.`, { signal: nameOf([...clocks.keys()][0]) });
  }

  const reported = new Set();
  for (const [cell, port, bits] of inputBits) {
    for (let i = 0; i < bits.length; i++) {
      const b = bits[i];
      if (!isNet(b) || drivers.has(b)) continue;
      const key = `${cell}|${port}`;
      if (reported.has(key)) continue;
      reported.add(key);
      add('warning', 'undriven-input', `Port ${port} of cell "${cell}" reads ${nameOf(b)}, which nothing drives and which is not a module input; it will read as 0.`, { cell, signal: nameOf(b) });
    }
  }

  if (shapesOk && !problems.some((p) => p.code === 'unknown-cell' || p.code === 'multiple-drivers')) {
    const nodes = combinationalNodes(module);
    const lv = levelise(nodes);
    if (lv.loop !== undefined) {
      const n = nodes[lv.loop];
      add('error', 'combinational-loop', `Combinational loop through cell "${n.name}" (${n.type}): its output feeds back to its own input without a register.`, { cell: n.name });
    }
  }
  return problems;
}
