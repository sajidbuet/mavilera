// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { GRID } from './symbols.js';
const H = 1; const V = 2; const P = 4;
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
export const COST = Object.freeze({ bend: 0.3, cross: 0.8, branch: 0.02 });
class Heap {
 constructor() { this.a = []; }
 get size() { return this.a.length; }
 push(p, v) {
 const a = this.a; a.push([p, v]);
 let i = a.length - 1;
 while (i > 0) { const j = (i - 1) >> 1; if (a[j][0] <= a[i][0]) break; [a[i], a[j]] = [a[j], a[i]]; i = j; }
 }
 pop() {
 const a = this.a; const top = a[0]; const last = a.pop();
 if (a.length) {
 a[0] = last;
 let i = 0;
 for (;;) {
 const l = 2 * i + 1; const rr = l + 1; let m = i;
 if (l < a.length && a[l][0] < a[m][0]) m = l;
 if (rr < a.length && a[rr][0] < a[m][0]) m = rr;
 if (m === i) break;
 [a[i], a[m]] = [a[m], a[i]]; i = m;
 }
 }
 return top;
 }
}
export class Router {
 constructor(box, step = GRID) {
 this.step = step;
 this.x0 = Math.floor(box[0] / step); this.y0 = Math.floor(box[1] / step);
 this.w = Math.ceil(box[2] / step) - this.x0 + 1; this.h = Math.ceil(box[3] / step) - this.y0 + 1;
 this.blocked = new Uint8Array(this.w * this.h);
 this.flags = new Map();
 }
 cell([x, y]) {
 const i = Math.round(x / this.step) - this.x0; const j = Math.round(y / this.step) - this.y0;
 return i < 0 || j < 0 || i >= this.w || j >= this.h ? -1 : j * this.w + i;
 }
 point(c) { const i = c % this.w; const j = (c - i) / this.w; return [+((i + this.x0) * this.step).toFixed(4), +((j + this.y0) * this.step).toFixed(4)]; }
 block([xa, ya, xb, yb]) {
 const s = this.step;
 for (let j = Math.ceil(ya / s - 1e-9); j <= Math.floor(yb / s + 1e-9); j++) {
 for (let i = Math.ceil(xa / s - 1e-9); i <= Math.floor(xb / s + 1e-9); i++) {
 const c = this.cell([i * s, j * s]);
 if (c >= 0) this.blocked[c] = 1;
 }
 }
 }
 open(p) { const c = this.cell(p); if (c >= 0) this.blocked[c] = 0; }
 mark(c, net, f) {
 if (c < 0) return;
 if (!this.flags.has(c)) this.flags.set(c, new Map());
 const m = this.flags.get(c);
 m.set(net, (m.get(net) ?? 0) | f);
 }
 lay(points, net) {
 points.forEach((p, k) => {
 this.mark(this.cell(p), net, P);
 if (k === 0) return;
 const [a, b] = [points[k - 1], p];
 const horizontal = Math.abs(a[1] - b[1]) < 1e-9;
 const n = Math.round(Math.abs(horizontal ? b[0] - a[0] : b[1] - a[1]) / this.step);
 for (let t = 1; t < n; t++) {
 const q = horizontal ? [a[0] + Math.sign(b[0] - a[0]) * t * this.step, a[1]] : [a[0], a[1] + Math.sign(b[1] - a[1]) * t * this.step];
 this.mark(this.cell(q), net, horizontal ? H : V);
 }
 });
 }
 cellsOf(net) {
 const out = [];
 for (const [c, m] of this.flags) if (m.has(net)) out.push(c);
 return out;
 }
 others(c, net) {
 const m = this.flags.get(c);
 if (!m) return 0;
 let f = 0;
 for (const [n, v] of m) if (n !== net) f |= v;
 return f;
 }
 route({ starts, goals, net, limit = Infinity }) {
 const { w, h, step } = this;
 const n = w * h;
 const goalDir = new Int8Array(n).fill(-2);
 const dirIndex = (v) => DIRS.findIndex(([a, b]) => a === v[0] && b === v[1]);
 const gi = []; const gj = [];
 for (const g of goals) {
 const c = this.cell(g.at);
 if (c < 0) continue;
 goalDir[c] = g.dir ? dirIndex(g.dir) : -1;
 gi.push(c % w); gj.push((c - (c % w)) / w);
 }
 if (!gi.length) return null;
 const heur = gi.length <= 16
 ? (c) => { const i = c % w; const j = (c - i) / w; let m = Infinity; for (let k = 0; k < gi.length; k++) { const v = Math.abs(gi[k] - i) + Math.abs(gj[k] - j); if (v < m) m = v; } return m * step; }
 : () => 0;
 const oth = new Uint8Array(n);
 for (const [c, m] of this.flags) for (const [nn, v] of m) if (nn !== net) oth[c] |= v;
 const dist = new Float64Array(n * 4).fill(Infinity);
 const prev = new Int32Array(n * 4).fill(-1);
 const isStart = new Uint8Array(n * 4);
 const heap = new Heap();
 for (const s of starts) {
 const c = this.cell(s.at);
 if (c < 0) continue;
 const s0 = s.dir || (this.flags.get(c)?.get(net) ?? 0) & P ? 0 : COST.branch;
 for (const d of (s.dir ? [dirIndex(s.dir)] : [0, 1, 2, 3])) { const k = c * 4 + d; dist[k] = s0; isStart[k] = 1; heap.push(s0 + heur(c), k); }
 }
 const maxCost = limit + 4 * COST.bend;
 const stepOf = [1, -1, w, -w];
 while (heap.size) {
 const [pri, k] = heap.pop();
 const c = k >> 2; const d = k & 3;
 const g = dist[k];
 if (pri > g + heur(c) + 1e-9) continue;
 if (g > maxCost) break;
 const first = isStart[k] === 1;
 if (goalDir[c] !== -2 && !first && (goalDir[c] === -1 || goalDir[c] === d)) return this.trace(prev, k);
 const i = c % w;
 for (let nd = 0; nd < 4; nd++) {
 if (first && nd !== d) continue;
 if (!first && (nd ^ 1) === d) continue;
 if ((nd === 0 && i === w - 1) || (nd === 1 && i === 0)) continue;
 const nc = c + stepOf[nd];
 if (nc < 0 || nc >= n || this.blocked[nc]) continue;
 const f = oth[nc];
 const horizontal = nd < 2;
 if (f & P) continue;
 if (f & (horizontal ? H : V)) continue;
 const bend = nd !== d && !first;
 if (bend && (oth[c] & (H | V))) continue;
 const ng = g + step + (bend ? COST.bend : 0) + (f & (horizontal ? V : H) ? COST.cross : 0);
 const nk = nc * 4 + nd;
 if (ng < dist[nk]) { dist[nk] = ng; prev[nk] = k; heap.push(ng + heur(nc), nk); }
 }
 }
 return null;
 }
 trace(prev, k) {
 const cells = [];
 for (let at = k; at !== -1; at = prev[at]) cells.push(at >> 2);
 cells.reverse();
 const pts = cells.map((c) => this.point(c));
 const out = [pts[0]];
 for (let i = 1; i < pts.length - 1; i++) {
 const [a, b, c] = [out[out.length - 1], pts[i], pts[i + 1]];
 const straight = (Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(b[0] - c[0]) < 1e-9) || (Math.abs(a[1] - b[1]) < 1e-9 && Math.abs(b[1] - c[1]) < 1e-9);
 if (!straight) out.push(b);
 }
 if (pts.length > 1) out.push(pts[pts.length - 1]);
 return out;
 }
}
