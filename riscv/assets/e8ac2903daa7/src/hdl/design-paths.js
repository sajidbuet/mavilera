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
export function designPaths(design, library, geometry, { elementOf = null } = {}) {
 const hw = design.hardware;
 const comps = hw.components.filter((c) => library[c.type]);
 const byId = new Map(comps.map((c) => [c.id, c]));
 const portsOf = new Map(comps.map((c) => { let p = []; try { p = library[c.type].ports(c.params ?? {}); } catch { p = []; } return [c.id, p]; }));
 const driver = new Map();
 for (const c of comps) for (const p of portsOf.get(c.id)) if (p.dir === 'out' && c.connect?.[p.name]) driver.set(c.connect[p.name], { comp: c, port: p.name });
 const implicit = new Set([hw.clock, hw.reset].filter(Boolean));
 const elementIds = new Set(geometry.elements.map((e) => e.id));
 const drawnBy = new Map();
 for (const c of comps) {
 const e = elementOf?.[c.id] ?? design.layout?.blocks?.[c.id] ?? (elementIds.has(c.id) ? c.id : null);
 if (e && elementIds.has(e)) drawnBy.set(c.id, e);
 }
 const undrawn = new Set(Array.isArray(design.layout?.undrawn) ? design.layout.undrawn.filter((id) => byId.has(id)) : comps.filter((c) => !drawnBy.has(c.id)).map((c) => c.id));
 const compsOfElement = new Map();
 for (const [cid, e] of drawnBy) { if (!compsOfElement.has(e)) compsOfElement.set(e, []); compsOfElement.get(e).push(cid); }
 const inside = new Map();
 for (const [e, own] of compsOfElement) {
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
 if (c.type === 'register_file') {
 const ra = outPort === 'rd1' ? 'ra1' : 'ra2';
 const a = num(val(conn[ra]));
 const bypass = p.writeFirst && conn.we !== undefined && num(val(conn.we)) !== 0 && a !== 0 && num(val(conn.wa)) === a;
 return bypass ? [ra, 'we', 'wa', 'wd'] : [ra];
 }
 if (def.deferred) return (def.paths?.(p) ?? []).filter(([, o]) => o === outPort).map(([i]) => i);
 if (def.paths) return def.paths(p).filter(([, o]) => o === outPort).map(([i]) => i);
 return ins;
 }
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
 if (c.type === 'divider') return on('start') ? portsOf.get(c.id).filter((q) => q.dir === 'in').map((q) => q.name) : [];
 return portsOf.get(c.id).filter((q) => q.dir === 'in').map((q) => q.name);
 }
 function analyse(valueOf, nextNets, last = false) {
 {
 const cache = new Map();
 const val = (net) => { if (!cache.has(net)) { let v; try { v = valueOf(net); } catch { v = 0; } cache.set(net, v ?? 0); } return cache.get(net); };
 const usedIn = new Set(); const usedComp = new Set(); const usedNets = new Set();
 const why = new Map();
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
 active: (valueOf) => analyse(valueOf, null),
 activeAhead(cycles) {
 let next = null; let r = null;
 for (let k = cycles.length - 1; k >= 0; k--) { r = analyse(cycles[k], next, k === cycles.length - 1 && k > 0); next = r.nets; }
 return r;
 },
 };
}
export function valuesAhead(ev, nets, ahead = 4) {
 const snap = ev.snapshot();
 const out = [];
 try {
 for (let k = 0; k <= ahead; k++) {
 if (k) ev.clock();
 const m = new Map();
 for (const n of nets) { try { m.set(n, ev.read(n)); } catch { } }
 out.push((n) => m.get(n) ?? 0);
 }
 } finally { ev.restore(snap); }
 return out;
}
