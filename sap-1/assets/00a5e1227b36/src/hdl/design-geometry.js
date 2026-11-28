// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { symbolOf, SIDE_DIR, GRID } from './symbols.js';
import { Router } from './route.js';
import { labelBoxes, signalBox, outlineBox, overlap, TEXT_GAP } from './label-boxes.js';
const EPS = 1e-6;
const LEAD = 0.2;
const STUB = 0.5;
const MARGIN = 0.1;
const PLACE_OF_SIDE = { left: 'left', right: 'right', bottom: 'below', top: 'above' };
const ANCHORS_OF_SIDE = { left: ['south east', 'north east'], right: ['south west', 'north west'], top: ['south west', 'south east'], bottom: ['north west', 'north east'] };
const ANCHOR_OF_PLACE = { above: 'south', below: 'north', left: 'east', right: 'west' };
const copy = (v) => JSON.parse(JSON.stringify(v));
const snap = (v) => +(Math.round(v / GRID) * GRID).toFixed(4);
const add = (p, d, k) => [snap(p[0] + d[0] * k), snap(p[1] + d[1] * k)];
const same = (p, q) => Math.abs(p[0] - q[0]) < EPS && Math.abs(p[1] - q[1]) < EPS;
const len = (pts) => pts.slice(1).reduce((s, p, k) => s + Math.abs(p[0] - pts[k][0]) + Math.abs(p[1] - pts[k][1]), 0);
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
const boxOf = (poly) => [Math.min(...poly.map((p) => p[0])), Math.min(...poly.map((p) => p[1])), Math.max(...poly.map((p) => p[0])), Math.max(...poly.map((p) => p[1]))];
const onOutline = (p, poly) => onPolyline(p, [...poly, poly[0]]);
function netTable(hw, library) {
 const nets = new Map(hw.nets.map((n) => [n.name, { width: n.width, input: n.input === true, driver: null, sinks: [], control: false }]));
 for (const c of hw.components) {
 let ports = [];
 try { ports = library[c.type]?.ports(c.params ?? {}) ?? []; } catch { ports = []; }
 for (const p of ports) {
 const name = c.connect?.[p.name];
 const n = nets.get(name);
 if (!n) continue;
 if (p.dir === 'out') { n.driver = { comp: c.id, port: p.name }; if (c.type === 'table_decoder') n.control = true; } else n.sinks.push({ comp: c.id, port: p.name });
 }
 }
 return nets;
}
export function designGeometry(design, library, { base = null, routeLimit = 6 } = {}) {
 const hw = design.hardware;
 const comps = new Map(hw.components.map((c) => [c.id, c]));
 const nets = netTable(hw, library);
 const implicit = new Set([hw.clock, hw.reset].filter(Boolean));
 const geom = base ? copy(base) : { profile: 'design', units: 'cm', y_up: true, pics: {}, elements: [], labels: [], wires: [], junctions: [], control: [], figures: {} };
 for (const k of ['elements', 'labels', 'wires', 'junctions', 'control']) geom[k] = geom[k] ?? [];
 geom.pics = geom.pics ?? {};
 const hidden = { elements: [], wires: [], control: [] };
 const blocks = base ? design.layout?.blocks ?? {} : {};
 const undrawn = new Set(base && Array.isArray(design.layout?.undrawn) ? design.layout.undrawn.filter((id) => comps.has(id)) : []);
 const compsOf = new Map();
 for (const [id, b] of Object.entries(blocks)) if (comps.has(id)) { if (!compsOf.has(b)) compsOf.set(b, []); compsOf.get(b).push(comps.get(id)); }
 const pins = [];
 if (base) {
 const gone = new Set(geom.elements.filter((e) => !compsOf.has(e.id)).map((e) => e.id));
 const outlines = new Map(geom.elements.map((e) => [e.id, outlineOf(geom, e)]));
 const elementAt = (p) => geom.elements.find((e) => onOutline(p, outlines.get(e.id)));
 const reach = new Map();
 const netsOfElement = (e) => {
 if (reach.has(e.id)) return reach.get(e.id);
 const out = new Set(); const seenComp = new Set();
 const queue = [...(compsOf.get(e.id) ?? [])];
 while (queue.length) {
 const c = queue.shift();
 if (seenComp.has(c.id)) continue;
 seenComp.add(c.id);
 for (const n of Object.values(c.connect ?? {})) {
 if (out.has(n)) continue;
 out.add(n);
 for (const u of undrawn) { const uc = comps.get(u); if (uc && !seenComp.has(u) && Object.values(uc.connect ?? {}).includes(n)) queue.push(uc); }
 }
 }
 reach.set(e.id, out);
 return out;
 };
 const uses = (e, names) => names.some((n) => netsOfElement(e).has(n));
 const endBad = (p, names) => {
 const e = elementAt(p);
 if (!e) return false;
 if (gone.has(e.id)) return true;
 return compsOf.has(e.id) && !uses(e, names);
 };
 const dead = new Set();
 const endGone = (p) => { const e = elementAt(p); return Boolean(e && gone.has(e.id)); };
 for (const w of geom.wires) {
 const names = w.signal.split(',').map((s) => s.trim());
 if (w.fixed) { if (names.some((n) => !nets.has(n)) || endGone(w.points[0]) || endGone(w.points.at(-1))) dead.add(w); continue; }
 if (names.some((n) => !nets.has(n)) || endBad(w.points[0], names) || endBad(w.points.at(-1), names)) dead.add(w);
 }
 for (let changed = true; changed;) {
 changed = false;
 for (const w of geom.wires) {
 if (dead.has(w)) continue;
 const s = w.points[0];
 const onDead = [...dead].some((o) => o.signal === w.signal && onPolyline(s, o.points));
 const onLive = geom.wires.some((o) => o !== w && !dead.has(o) && o.signal === w.signal && onPolyline(s, o.points));
 if (onDead && !onLive && !elementAt(s)) { dead.add(w); changed = true; }
 }
 }
 for (const w of dead) {
 const names = w.signal.split(',').map((s) => s.trim());
 if (w.fixed || names.length !== 1 || !nets.has(names[0])) continue;
 const [a, b] = [w.points.at(-2), w.points.at(-1)];
 const last = elementAt(b);
 if (last && !gone.has(last.id) && uses(last, names)) pins.push({ net: names[0], at: b, dir: [Math.sign(a[0] - b[0]), Math.sign(a[1] - b[1])], source: false });
 const [c, d] = [w.points[0], w.points[1]];
 const first = elementAt(c);
 if (first && !gone.has(first.id) && uses(first, names)) pins.push({ net: names[0], at: c, dir: [Math.sign(d[0] - c[0]), Math.sign(d[1] - c[1])], source: true });
 }
 const deadStub = (c) => !nets.has(c.signal) || c.points.some((p) => endBad(p, [c.signal]));
 hidden.elements = [...gone].sort();
 hidden.wires = [...dead].map((w) => w.id).sort();
 const deadStubs = new Set(geom.control.filter(deadStub));
 hidden.control = [...deadStubs].map((c) => c.signal).sort();
 const goneBoxes = geom.elements.filter((e) => gone.has(e.id)).map((e) => boxOf(outlines.get(e.id)));
 geom.elements = geom.elements.filter((e) => !gone.has(e.id));
 geom.wires = geom.wires.filter((w) => !dead.has(w));
 geom.control = geom.control.filter((c) => !deadStubs.has(c));
 geom.labels = geom.labels.filter((l) => !goneBoxes.some((b) => l.at[0] > b[0] - 0.3 && l.at[0] < b[2] + 0.3 && l.at[1] > b[1] - 0.3 && l.at[1] < b[3] + 0.3)
 && !(l.style === 'sig' && [...dead].some((w) => onPolyline(l.at, w.points)) && !geom.wires.some((w) => onPolyline(l.at, w.points))));
 }
 const drawnBase = new Set(Object.entries(blocks).filter(([id, b]) => comps.has(id) && geom.elements.some((e) => e.id === b)).map(([id]) => id));
 const fresh = hw.components.filter((c) => !drawnBase.has(c.id) && !undrawn.has(c.id) && library[c.type]);
 const elementOf = Object.fromEntries([...drawnBase].map((id) => [id, blocks[id]]));
 const takenIds = new Set(geom.elements.map((e) => e.id));
 const pts0 = [...geom.elements.flatMap((e) => outlineOf(geom, e)), ...geom.wires.flatMap((w) => w.points)];
 const bb = pts0.length ? boxOf(pts0) : [0, 0, 0, 0];
 let trayX = snap(bb[0]);
 const autoPlaced = [];
 const placed = new Map();
 for (const c of fresh) {
 const sym = symbolOf(c, library);
 let at = design.layout?.placed?.[c.id]?.at;
 if (Array.isArray(at) && at.length === 2 && at.every(Number.isFinite)) at = [snap(at[0]), snap(at[1])];
 else {
 at = [snap(trayX + sym.size[0] / 2), snap(bb[1] - (pts0.length ? 1.6 : 0) - sym.size[1] / 2)];
 trayX = snap(trayX + sym.size[0] + 1.0);
 autoPlaced.push(c.id);
 }
 if (!geom.pics[sym.pic]) geom.pics[sym.pic] = { outline: sym.outline, anchors: sym.anchors, labels: sym.labels.map(({ name: _n, ...l }) => l) };
 const id = takenIds.has(c.id) ? `ds-${c.id}` : c.id;
 takenIds.add(id);
 geom.elements.push({ id, type: sym.pic, at });
 elementOf[c.id] = id;
 placed.set(c.id, { sym, at, element: id });
 }
 const all = [...geom.elements.flatMap((e) => outlineOf(geom, e)), ...geom.wires.flatMap((w) => w.points), ...geom.control.flatMap((c) => c.points)];
 const area = all.length ? boxOf(all) : [0, 0, 1, 1];
 const router = new Router([area[0] - 2, area[1] - 2, area[2] + 2, area[3] + 2]);
 for (const e of geom.elements) { const b = boxOf(outlineOf(geom, e)); router.block([b[0] - MARGIN, b[1] - MARGIN, b[2] + MARGIN, b[3] + MARGIN]); }
 for (const w of geom.wires) router.lay(w.points.map(([x, y]) => [snap(x), snap(y)]), w.signal);
 for (const c of geom.control) router.lay(c.points.map(([x, y]) => [snap(x), snap(y)]), `ctl:${c.signal}`);
 const pinOf = (cid, port) => {
 const p = placed.get(cid);
 const a = p.sym.anchors[port]; const side = p.sym.sides[port];
 const at = [snap(p.at[0] + a[0]), snap(p.at[1] + a[1])];
 return { comp: cid, port, at, side, dir: SIDE_DIR[side], lead: add(at, SIDE_DIR[side], LEAD) };
 };
 const openLead = (pin) => { for (let k = 0; k <= LEAD / GRID + EPS; k++) router.open(add(pin.at, pin.dir, k * GRID)); };
 const allPins = [];
 for (const [cid, p] of placed) for (const port of Object.keys(p.sym.anchors)) if (comps.get(cid).connect?.[port] !== undefined) allPins.push(pinOf(cid, port));
 for (const pin of allPins) openLead(pin);
 const sideOf = ([x, y]) => (x < 0 ? 'left' : x > 0 ? 'right' : y < 0 ? 'bottom' : 'top');
 const basePins = pins.map((b) => ({ ...b, side: sideOf(b.dir), lead: add(b.at, b.dir, LEAD) }));
 for (const b of basePins) openLead(b);
 const stubs = []; const routed = [];
 let wireNo = 0;
 const style = (net) => ((nets.get(net)?.width ?? 1) > 1 ? 'bus' : 'wire');
 const stubLength = (key, pin) => {
 const along = pin.dir[0] ? 1 : 2;
 const own = pin.comp && placed.has(pin.comp) ? (() => { const p = placed.get(pin.comp); const b = boxOf(p.sym.outline.map(([x, y]) => [p.at[0] + x, p.at[1] + y])); return [b[0] - MARGIN - EPS, b[1] - MARGIN - EPS, b[2] + MARGIN + EPS, b[3] + MARGIN + EPS]; })() : null;
 const inOwn = ([x, y]) => own && x >= own[0] && x <= own[2] && y >= own[1] && y <= own[3];
 for (const L of [STUB, 0.35, LEAD]) {
 let ok = true;
 for (let k = 1; k <= Math.round(L / GRID) && ok; k++) {
 const q = add(pin.at, pin.dir, k * GRID);
 const c = router.cell(q);
 if (c >= 0 && ((router.others(c, key) & (4 | along)) || (router.blocked[c] && !inOwn(q)))) ok = false;
 }
 if (ok) return L;
 }
 return LEAD;
 };
 const texts = labelBoxes(geom).map((b) => b.box);
 const blocksPx = geom.elements.map((e) => outlineBox(outlineOf(geom, e)));
 const clash = (box) => {
 let n = 0;
 for (const t of texts) { const [dx, dy] = overlap(box, t); if (dx > -TEXT_GAP && dy > -TEXT_GAP) n += (dx + TEXT_GAP) * (dy + TEXT_GAP); }
 for (const b of blocksPx) { const [dx, dy] = overlap(box, b); if (dx > 0.5 && dy > 0.5) n += dx * dy; }
 return n;
 };
 const nameAt = (text, pin, max, fallback) => {
 const place = PLACE_OF_SIDE[pin.side] ?? fallback;
 const options = [{ place }, ...(ANCHORS_OF_SIDE[pin.side] ?? []).map((anchor) => ({ anchor }))];
 const lengths = [max, ...[0.35, LEAD].filter((L) => L < max - EPS)];
 let best = null;
 search: for (const L of lengths) {
 const outer = add(pin.at, pin.dir, L);
 for (const o of options) {
 const box = signalBox(text, outer, o.anchor ?? ANCHOR_OF_PLACE[o.place]);
 const n = clash(box);
 if (!best || n < best.n - EPS) best = { outer, o, box, n };
 if (n <= EPS) break search;
 }
 }
 texts.push(best.box);
 return best;
 };
 const dataStub = (net, pin, sink) => {
 const { outer, o } = nameAt(net, pin, stubLength(net, pin), 'left');
 const points = sink ? [outer, pin.at] : [pin.at, outer];
 geom.wires.push({ id: `dsw-${net}-${wireNo++}`, style: style(net), arrow: sink, points, signal: net,
 labels: [{ text: net, at: outer, ...o }] });
 router.lay(points, net);
 stubs.push(pin.comp ? { net, comp: pin.comp, port: pin.port } : { net, at: pin.at });
 };
 const ctlStub = (net, pin, sink) => {
 const { outer, o } = nameAt(net, pin, stubLength(`ctl:${net}`, pin), sink ? 'below' : 'right');
 const c = sink ? { signal: net, points: [outer, pin.at], ...o }
 : { signal: net, points: [pin.at, outer], label_at: 'end', arrow: false, ...o };
 geom.control.push(c);
 router.lay(c.points, `ctl:${net}`);
 stubs.push({ net, comp: pin.comp, port: pin.port });
 };
 const plan = [];
 for (const name of [...nets.keys()].sort()) {
 if (implicit.has(name)) continue;
 const n = nets.get(name);
 const mine = allPins.filter((p) => comps.get(p.comp).connect[p.port] === name);
 const bpins = basePins.filter((b) => b.net === name);
 if (!mine.length && !bpins.length) continue;
 const driverPin = mine.find((p) => n.driver && p.comp === n.driver.comp && p.port === n.driver.port)
 ?? bpins.find((b) => b.source);
 const sinkPins = [...mine.filter((p) => p !== driverPin), ...bpins.filter((b) => !b.source)];
 if (n.control) { for (const p of mine) ctlStub(name, p, p !== driverPin); continue; }
 const baseTree = router.cellsOf(name).filter((c) => !router.blocked[c]);
 if (!driverPin && (n.input || !baseTree.length)) { for (const p of sinkPins) dataStub(name, p, true); continue; }
 plan.push({ name, driverPin, sinkPins });
 }
 for (const { name, driverPin, sinkPins } of plan) {
 let first = true;
 let any = false;
 for (const s of sinkPins) {
 const tree = router.cellsOf(name).filter((c) => !router.blocked[c]);
 const fromDriver = driverPin && (first || !tree.length);
 const along = (pin) => Array.from({ length: Math.round(LEAD / GRID) + 1 }, (_, k) => add(pin.at, pin.dir, k * GRID));
 const starts = fromDriver ? along(driverPin).map((at) => ({ at, dir: driverPin.dir })) : tree.map((c) => ({ at: router.point(c) }));
 const path = starts.length ? router.route({ starts, goals: along(s).map((at) => ({ at, dir: [-s.dir[0], -s.dir[1]] })), net: name, limit: routeLimit }) : null;
 if (!path || len(path) > routeLimit) { dataStub(name, s, true); continue; }
 const points = [...(fromDriver ? [driverPin.at] : []), ...path, s.at].filter((p, k, a) => k === 0 || !same(p, a[k - 1]));
 const simple = points.filter((p, k, a) => k === 0 || k === a.length - 1 || !((Math.abs(a[k - 1][0] - p[0]) < EPS && Math.abs(p[0] - a[k + 1][0]) < EPS) || (Math.abs(a[k - 1][1] - p[1]) < EPS && Math.abs(p[1] - a[k + 1][1]) < EPS)));
 geom.wires.push({ id: `dsw-${name}-${wireNo++}`, style: style(name), arrow: true, points: simple, signal: name, labels: [] });
 router.lay(simple, name);
 if (!fromDriver) geom.junctions.push(simple[0]);
 if (fromDriver) first = false;
 any = true;
 routed.push(`${name}:${s.comp ?? 'pin'}${s.port ? `.${s.port}` : ''}`);
 }
 if (driverPin?.comp && !any) dataStub(name, driverPin, false);
 }
 const seen = [];
 geom.junctions = geom.junctions.filter((j) => (seen.some((s) => same(s, j)) ? false : (seen.push(j), true)));
 geom.alt = geom.alt ?? 'Drawing of a design built in the Design Studio.';
 return { geometry: geom, elementOf, autoPlaced, hidden, routed, stubs };
}
