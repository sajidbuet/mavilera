// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
export const GRID = 0.05;
export const PITCH = 0.4;
const MUX_PITCH = 0.5;
const MUX_W = 0.6;
const MUX_SLANT = 0.3;
const snap = (v) => Math.round(v / GRID) * GRID;
const r = (v) => +snap(v).toFixed(4);
const up = (v, step) => Math.ceil(v / step - 1e-9) * step;
const CONTROL_PORT = /^(sel|en|clear|we|start|ctrl|be|size|unsigned|funct3|op)$/;
export const muxPicName = (n) => (n >= 2 && n <= 9 ? `mux${n}g` : null);
function muxSymbol(n) {
 const h = Math.max(1.5, MUX_PITCH * (n - 1) + 1.2);
 const top = h / 2;
 const ys = Array.from({ length: n }, (_, k) => r(((n - 1) / 2 - k) * MUX_PITCH));
 const anchors = { y: [r(MUX_W / 2), 0], sel: [0, r(-top + MUX_SLANT / 2)] };
 ys.forEach((y, k) => { anchors[`in${k}`] = [r(-MUX_W / 2), y]; });
 return {
 outline: [[r(-MUX_W / 2), r(-top)], [r(MUX_W / 2), r(-top + MUX_SLANT)], [r(MUX_W / 2), r(top - MUX_SLANT)], [r(-MUX_W / 2), r(top)]],
 anchors,
 sides: Object.fromEntries(Object.keys(anchors).map((k) => [k, k === 'y' ? 'right' : k === 'sel' ? 'bottom' : 'left'])),
 labels: ys.map((y, k) => ({ text: String(k), at: [r(-MUX_W / 2 + 0.02), y], anchor: 'west' })),
 size: [MUX_W, h],
 };
}
function busSymbol(comp) {
 const n = comp.params.inputs;
 const top = Math.ceil(n / 2); const bottom = Math.floor(n / 2);
 const slot = 2.4;
 const L = Math.max(4, up(slot * Math.max(top, bottom, 1), 0.1));
 const h = 0.4;
 const anchors = {}; const sides = {};
 for (let k = 0; k < n; k++) {
 const onTop = k % 2 === 0; const j = Math.floor(k / 2); const count = onTop ? top : bottom;
 const x = -L / 2 + (j + 0.5) * (L / count);
 const y = onTop ? h / 2 : -h / 2;
 anchors[`d${k}`] = [r(x - 0.15), r(y)]; sides[`d${k}`] = onTop ? 'top' : 'bottom';
 anchors[`e${k}`] = [r(x + 0.15), r(y)]; sides[`e${k}`] = onTop ? 'top' : 'bottom';
 }
 anchors.y = [r(L / 2), 0]; sides.y = 'right';
 anchors.conflict = [r(-L / 2), 0]; sides.conflict = 'left';
 return {
 pic: `ds-${comp.id}`, shared: false,
 outline: [[r(-L / 2), r(-h / 2)], [r(L / 2), r(-h / 2)], [r(L / 2), r(h / 2)], [r(-L / 2), r(h / 2)]],
 anchors, sides, labels: [{ text: comp.id, at: [0, 0], anchor: 'center', name: true }], size: [r(L), h],
 };
}
export function symbolOf(comp, library) {
 const def = library[comp.type];
 if (!def) throw new Error(`unknown component type ${comp.type}`);
 const ports = def.ports(comp.params ?? {});
 if (comp.type === 'mux' && muxPicName(comp.params?.inputs)) return { pic: muxPicName(comp.params.inputs), shared: true, ...muxSymbol(comp.params.inputs) };
 if (comp.type === 'bus' && Number.isInteger(comp.params?.inputs) && comp.params.inputs >= 1) return busSymbol(comp);
 const left = []; const right = []; const bottom = [];
 for (const p of ports) {
 if (p.dir === 'out') right.push(p);
 else if (comp.type !== 'table_decoder' && CONTROL_PORT.test(p.name)) bottom.push(p);
 else left.push(p);
 }
 const longest = (list) => Math.max(0, ...list.map((p) => p.name.length));
 const charW = 0.13;
 const h = Math.max(0.8, up(PITCH * Math.max(left.length, right.length, 1) + 0.4, 0.1));
 const w = Math.max(1.2, up(PITCH * bottom.length + 0.4, 0.1), up((longest(left) + longest(right)) * charW + comp.id.length * charW + 0.5, 0.1));
 const anchors = {}; const sides = {}; const labels = [];
 const column = (list, x, side, anchor) => list.forEach((p, k) => {
 const y = r(((list.length - 1) / 2 - k) * PITCH);
 anchors[p.name] = [r(x), y]; sides[p.name] = side;
 labels.push({ text: p.name, at: [r(x + (side === 'left' ? 0.06 : -0.06)), y], anchor });
 });
 column(left, -w / 2, 'left', 'west');
 column(right, w / 2, 'right', 'east');
 bottom.forEach((p, k) => {
 const x = r(((k - (bottom.length - 1) / 2)) * PITCH);
 anchors[p.name] = [x, r(-h / 2)]; sides[p.name] = 'bottom';
 labels.push({ text: p.name, at: [x, r(-h / 2 + 0.06)], anchor: 'south' });
 });
 labels.push({ text: comp.id, at: [0, r(bottom.length ? 0.12 : 0)], anchor: 'center', name: true });
 return {
 pic: `ds-${comp.id}`, shared: false,
 outline: [[r(-w / 2), r(-h / 2)], [r(w / 2), r(-h / 2)], [r(w / 2), r(h / 2)], [r(-w / 2), r(h / 2)]],
 anchors, sides, labels, size: [r(w), r(h)],
 };
}
export const SIDE_DIR = Object.freeze({ left: [-1, 0], right: [1, 0], top: [0, 1], bottom: [0, -1] });
