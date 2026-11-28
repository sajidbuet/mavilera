// design-paths.js -- the connections a cycle uses, from the design itself (HDL Design Studio roadmap §9.6 step 3; spec WS-F-030, WS-F-050):
// the path model of any drawing of a design (an edited design drawn by design-geometry.js, the RV32IM drawing rv32i.json), in place of a
// path model written by hand for one drawing (src/uarch/single-paths.js, pipe-paths.js).
// The rule, applied to the values of the design's nets in the cycle (the values the clock edge at its end takes):
//   - what the edge writes is used: a register's input when it is loaded (no enable, or the enable is 1, and no clear), the register
//     file's write address and data when its write enable is 1, a memory's address and data (and byte strobe) when its write enable is 1
//     (a part that writes nothing in the cycle is not used by its writing; a register being cleared uses its clear only);
//     any other clocked part's inputs always (the divider while it runs, for instance);
//   - going back from a used input to the output that drives its net, that output's component is used, and so are the inputs that output
//     depends on: of a multiplexer its select and the input the select picks (a select past the last input picks the last, as the
//     library's multiplexer does); of an AND (NAND) gate whose inputs include a 0 only the first such 0, of an OR (NOR) gate whose inputs
//     include a 1 only the first such 1 (the other inputs make no difference); of a memory's or the register file's read port its
//     address; of a register's output nothing (it is the state); of every other component all its inputs (a type's `paths` narrows them);
//   - a connection of the drawing is used when one of its ends lies on a block whose components (or the parts inside it that the drawing
//     does not show, `layout.undrawn`, each belonging to the block that reads its output) take its signal at a used input, or when a used connection branches off it (a connection whose start
//     lies on it, whatever its signal: the fields taken from the instruction bus); a block is used when a component it draws is used.
// Control stubs are not paths: their values are shown by the views as before. Pure: no DOM, no architecture imports.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

const EPS = 1e-6;

function onSegment(p, a, b) {
  const cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  if (Math.abs(cross) > EPS) return false;
  return p[0] >= Math.min(a[0], b[0]) - EPS && p[0] <= Math.max(a[0], b[0]) + EPS && p[1] >= Math.min(a[1], b[1]) - EPS && p[1] <= Math.max(a[1], b[1]) + EPS;
}
const onPolyline = (p, pts) => pts.slice(1).some((b, k) => onSegment(p, pts[k], b));

function outlineOf(geom, e) {
  if (e.size) {
    const [w, h] = e.size; const [x, y] = e.at;
    return [[x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x + w / 2, y + h / 2], [x - w / 2, y + h / 2]];
  }
  return geom.pics[e.type].outline.map(([a, b]) => [e.at[0] + a, e.at[1] + b]);
}

const num = (v) => (typeof v === 'bigint' ? Number(v & 0xffffffffn) : Number(v));

/**
 * The path model of a drawing of a design.
 * @param {object} design a design of form 2
 * @param {object} library the component library
 * @param {object} geometry the drawing (a geometry file, or designGeometry(...).geometry)
 * @param {{elementOf?: {[component: string]: string}}} [options] which block draws each component (default: the design's layout.blocks,
 *   then each component whose id is an element of the drawing)
 * @returns {{active: (valueOf: (net: string) => number | bigint) => {wires: Set<string>, elements: Set<string>, nets: Set<string>,
 *   inputs: Set<string>}}} `inputs`: the used input ports, "component.port"
 */
export function designPaths(design, library, geometry, { elementOf = null } = {}) {
  const hw = design.hardware;
  const comps = hw.components.filter((c) => library[c.type]);
  const byId = new Map(comps.map((c) => [c.id, c]));
  const portsOf = new Map(comps.map((c) => { let p = []; try { p = library[c.type].ports(c.params ?? {}); } catch { p = []; } return [c.id, p]; }));
  const driver = new Map(); // net -> {comp, port}
  for (const c of comps) for (const p of portsOf.get(c.id)) if (p.dir === 'out' && c.connect?.[p.name]) driver.set(c.connect[p.name], { comp: c, port: p.name });
  const implicit = new Set([hw.clock, hw.reset].filter(Boolean));

  // which block draws each component; the parts not drawn belong to the blocks they reach through nets
  const elementIds = new Set(geometry.elements.map((e) => e.id));
  const drawnBy = new Map();
  for (const c of comps) {
    const e = elementOf?.[c.id] ?? design.layout?.blocks?.[c.id] ?? (elementIds.has(c.id) ? c.id : null);
    if (e && elementIds.has(e)) drawnBy.set(c.id, e);
  }
  // the parts the drawing does not show: the layout's list or, without one, every component the layout maps to no block
  const undrawn = new Set(Array.isArray(design.layout?.undrawn) ? design.layout.undrawn.filter((id) => byId.has(id)) : comps.filter((c) => !drawnBy.has(c.id)).map((c) => c.id));
  const compsOfElement = new Map();
  for (const [cid, e] of drawnBy) { if (!compsOfElement.has(e)) compsOfElement.set(e, []); compsOfElement.get(e).push(cid); }
  const inside = new Map(); // element -> the component ids it stands for: its own, and the undrawn parts reached from them
  for (const [e, own] of compsOfElement) {
    // backwards only: an undrawn part belongs to the block that reads its output (a field slice of the instruction bus belongs to the
    // block that takes the field, not to every block that shares the bus)
    const seen = new Set(own); const queue = [...own];
    while (queue.length) {
      const c = byId.get(queue.shift());
      for (const port of portsOf.get(c.id)) {
        const n = c.connect?.[port.name];
        if (port.dir !== 'in' || n === undefined || implicit.has(n)) continue;
        const d = driver.get(n);
        if (d && undrawn.has(d.comp.id) && !seen.has(d.comp.id)) { seen.add(d.comp.id); queue.push(d.comp.id); }
      }
    }
    inside.set(e, seen);
  }

  // the connections of the drawing: the input ports each end stands for, and the connections that branch off each
  const outlines = geometry.elements.map((e) => ({ id: e.id, poly: outlineOf(geometry, e) }));
  const onOutline = (p, poly) => onPolyline(p, [...poly, poly[0]]);
  const wires = geometry.wires.map((w) => {
    const names = w.signal.split(',').map((s) => s.trim());
    const ends = [];
    for (const p of [w.points[0], w.points.at(-1)]) {
      for (const { id, poly } of outlines) {
        if (!onOutline(p, poly)) continue;
        for (const cid of inside.get(id) ?? []) {
          for (const port of portsOf.get(cid)) if (port.dir === 'in' && names.includes(byId.get(cid).connect?.[port.name])) ends.push(`${cid}.${port.name}`);
        }
      }
    }
    return { id: w.id, points: w.points, ends };
  });
  const feeds = new Map(wires.map((w) => [w.id, wires.filter((o) => o !== w && onPolyline(o.points[0], w.points) && !(o.points[0][0] === w.points[0][0] && o.points[0][1] === w.points[0][1])).map((o) => o.id)]));

  /** The input ports an output depends on in this cycle. */
  function inputsFor(c, outPort, val) {
    const def = library[c.type];
    const p = c.params ?? {};
    const conn = c.connect ?? {};
    const ins = portsOf.get(c.id).filter((q) => q.dir === 'in').map((q) => q.name);
    if (c.type === 'mux') {
      const sel = num(val(conn.sel));
      return ['sel', `in${Math.min(Number.isFinite(sel) ? sel : 0, p.inputs - 1)}`];
    }
    if (c.type === 'gate' && ['and', 'nand', 'or', 'nor'].includes(p.op) && (p.width ?? 1) === 1) {
      const deciding = p.op === 'and' || p.op === 'nand' ? 0 : 1;
      const hit = ins.find((k) => conn[k] !== undefined && num(val(conn[k])) === deciding);
      if (hit) return [hit];
      return ins;
    }
    if (c.type === 'register_file') { // a read port; the write port only while it bypasses (write-first, the register being written)
      const ra = outPort === 'rd1' ? 'ra1' : 'ra2';
      const a = num(val(conn[ra]));
      const bypass = p.writeFirst && conn.we !== undefined && num(val(conn.we)) !== 0 && a !== 0 && num(val(conn.wa)) === a;
      return bypass ? [ra, 'we', 'wa', 'wd'] : [ra];
    }
    if (def.deferred) return (def.paths?.(p) ?? []).filter(([, o]) => o === outPort).map(([i]) => i);
    if (def.paths) return def.paths(p).filter(([, o]) => o === outPort).map(([i]) => i);
    return ins;
  }

  /** The inputs that the clock edge of this cycle writes from. */
  function written(c, val) {
    const def = library[c.type];
    if (!def.deferred && !def.clocked) return [];
    const p = c.params ?? {};
    const conn = c.connect ?? {};
    const on = (port) => conn[port] !== undefined && num(val(conn[port])) !== 0;
    if (c.type === 'register') {
      const ctl = [...(p.enable ? ['en'] : []), ...(p.clear ? ['clear'] : [])];
      if (p.clear && on('clear')) return ['clear'];
      if (p.enable && !on('en')) return [];
      return ['d', ...ctl];
    }
    if (c.type === 'register_file') return on('we') ? ['we', 'wa', 'wd'] : [];
    if (/memory$/.test(c.type)) {
      if (conn.we === undefined) return [];
      return on('we') ? ['we', 'addr', 'wdata', ...(conn.be !== undefined ? ['be'] : [])] : [];
    }
    if (c.type === 'divider') return on('start') ? portsOf.get(c.id).filter((q) => q.dir === 'in').map((q) => q.name) : []; // takes its operands at a start
    return portsOf.get(c.id).filter((q) => q.dir === 'in').map((q) => q.name); // another clocked part: all its inputs
  }

  /** One cycle's analysis; `nextNets`: the nets used in the next cycle (look-ahead), or null; `last`: the last cycle of a look-ahead. */
  function analyse(valueOf, nextNets, last = false) {
    {
      const cache = new Map();
      const val = (net) => { if (!cache.has(net)) { let v; try { v = valueOf(net); } catch { v = 0; } cache.set(net, v ?? 0); } return cache.get(net); };
      const usedIn = new Set(); const usedComp = new Set(); const usedNets = new Set();
      const why = new Map(); // net -> the used input that first needed it
      const queue = [];
      const use = (c, port) => {
        const k = `${c.id}.${port}`;
        if (usedIn.has(k)) return;
        usedIn.add(k); usedComp.add(c.id);
        const net = c.connect?.[port];
        if (net !== undefined && !implicit.has(net)) { queue.push(net); if (!why.has(net)) why.set(net, k); }
      };
      for (const c of comps) {
        let ports = written(c, val);
        // with the look-ahead, a register's input counts only when what it loads is used in the next cycle (a pipeline register's field
        // that the instruction never reads, a bubble's fields); the register file and the memories are state and always count
        if ((last || (nextNets && !nextNets.has(c.connect?.q))) && c.type === 'register' && ports.includes('d')) ports = ports.filter((p) => p !== 'd');
        for (const port of ports) use(c, port);
      }
      while (queue.length) {
        const net = queue.shift();
        if (usedNets.has(net)) continue;
        usedNets.add(net);
        const d = driver.get(net);
        if (!d) continue;
        usedComp.add(d.comp.id);
        for (const port of inputsFor(d.comp, d.port, val)) use(d.comp, port);
      }
      const on = new Set(wires.filter((w) => w.ends.some((k) => usedIn.has(k))).map((w) => w.id));
      for (let changed = true; changed;) {
        changed = false;
        for (const w of wires) if (!on.has(w.id) && feeds.get(w.id).some((o) => on.has(o))) { on.add(w.id); changed = true; }
      }
      const elements = new Set();
      for (const [cid, e] of drawnBy) if (usedComp.has(cid)) elements.add(e);
      return { wires: on, elements, nets: usedNets, inputs: usedIn, why };
    }
  }

  return {
    /** The connections of this cycle from its values alone: every register's input that is loaded counts. */
    active: (valueOf) => analyse(valueOf, null),
    /**
     * With a look-ahead: `cycles[0]` gives the values of this cycle, `cycles[k]` those k cycles later (valuesAhead). Each cycle counts a
     * register's input only when its output is used in the cycle after; the last counts none (what lies beyond the look-ahead is not
     * known, and the register file and the memories, which are state, still count). Six cycles after this one cover a five-stage pipeline
     * with a redirect (the fetch after it reaches write-back five cycles on); a longer stall (the divider) may leave a part unlit.
     */
    activeAhead(cycles) {
      let next = null; let r = null;
      for (let k = cycles.length - 1; k >= 0; k--) { r = analyse(cycles[k], next, k === cycles.length - 1 && k > 0); next = r.nets; }
      return r;
    },
  };
}

/**
 * The values of a design's nets in this cycle and the `ahead` cycles after it, from an evaluator (src/hdl/evaluator.js), which is left
 * as it was (snapshot and restore). The inputs keep their present values over the look-ahead.
 * @returns {((net: string) => number | bigint)[]}
 */
export function valuesAhead(ev, nets, ahead = 4) {
  const snap = ev.snapshot();
  const out = [];
  try {
    for (let k = 0; k <= ahead; k++) {
      if (k) ev.clock();
      const m = new Map();
      for (const n of nets) { try { m.set(n, ev.read(n)); } catch { /* a net the netlist does not keep */ } }
      out.push((n) => m.get(n) ?? 0);
    }
  } finally { ev.restore(snap); }
  return out;
}
