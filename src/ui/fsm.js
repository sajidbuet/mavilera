// fsm.js -- SVG rendering of a state diagram from its geometry: the RISC-V
// Chapter 7 diagram (content/geometry/ch07.json, `fsm`: FIG-0072 with the
// Guided Self-study states added; spec WS-F-041) and the ARM multicycle
// controller (ARM-A3; moved here from src/arch/riscv/ui/ by the author's
// decision A3-Q1, CROSS-ARCHITECTURE-REUSE.md §5.2). States are circles named in the code face;
// arcs are lines or the bent curve of FIG-0072, labelled with the class that
// selects them. The current state is filled in the highlight colour, the
// transition taken into it drawn heavy and the one the controller takes next
// dashed, so that neither rests on colour alone (WS-U-032). Lengths as in
// datapath.js: 1 cm of the drawing is 40 user units.
// DS-3 step 4 (`setDesign`): the diagram follows a design's controller tables instead of the book's. The book's states and arcs keep their
// places and curves; a state or a transition of the design that the geometry does not have is drawn with the plainest means (a state in a row
// above the diagram, a straight line or a loop for a transition), not by a layout of its own, so such a line may cross other states and
// labels; what the geometry has and the design lacks is hidden. The labels of the arcs are the design's classes.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { groupRole } from './datapath.js';

const NS = 'http://www.w3.org/2000/svg';
const SCALE = 40;
const X = (x) => +(x * SCALE).toFixed(2);
const Y = (y) => +(-y * SCALE).toFixed(2);

function svg(tag, attrs = {}, ...children) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) n.setAttribute(k, v);
  for (const c of children.flat()) if (c !== null && c !== undefined) n.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return n;
}

const ANCHOR = (a) => ({
  'text-anchor': a.includes('west') ? 'start' : a.includes('east') ? 'end' : 'middle',
  'dominant-baseline': a.includes('north') ? 'text-before-edge' : a.includes('south') ? 'text-after-edge' : 'central',
});
const PAD = 3; // user units between a label and its point
const EXTRA_Y = 2.8; // cm: the row of the states of a design that the geometry does not have
const EXTRA_DX = 2.2;

function pathD(a) {
  const p = a.points;
  if (a.curve) {
    const [c1, c2] = a.curve;
    return `M${X(p[0][0])},${Y(p[0][1])} C${X(c1[0])},${Y(c1[1])} ${X(c2[0])},${Y(c2[1])} ${X(p[1][0])},${Y(p[1][1])}`;
  }
  return `M${p.map(([x, y]) => `${X(x)},${Y(y)}`).join(' L')}`;
}

/** Whether the point lies on a segment of the polyline `points` (cm; within a hundredth). */
function onPolyline(points, [x, y]) {
  const eps = 0.01;
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / len2)) : 0;
    if (Math.hypot(x0 + t * dx - x, y0 + t * dy - y) <= eps) return true;
  }
  return false;
}

/**
 * What `FsmView.setDesign` draws, as data (pure; tested without a browser): for a design's controller `spec` ({states: [{id}], arcs: [{from, to, label}]})
 * on the geometry `fsm`,
 *   states      the ids of the geometry's states that the design has (the others are hidden);
 *   extraStates the design's states that the geometry lacks, [{id, at}], in a row above the diagram;
 *   arcs        for each arc of the geometry, in order: {show, label}: shown when the design has that transition (the first arc of a pair only), with the
 *               design's label (the classes the transition takes; none: no label);
 *   extraArcs   the design's transitions that the geometry has no arc for, as arc definitions: a straight line between two circles, or a loop for a
 *               transition from a state to itself.
 */
export function planDesignDiagram(fsm, spec) {
  const names = new Set(spec.states.map((s) => s.id));
  const geometry = new Map(fsm.states.map((s) => [s.id, s]));
  const extraStates = spec.states.filter((s) => !geometry.has(s.id)).map((s, i) => ({ id: s.id, at: [3 + EXTRA_DX * i, EXTRA_Y] }));
  const position = (id) => geometry.get(id)?.at ?? extraStates.find((s) => s.id === id)?.at ?? null;
  const key = (a, b) => `${a}\u0000${b}`;
  const wanted = new Map(spec.arcs.filter((a) => position(a.from) && position(a.to)).map((a) => [key(a.from, a.to), a]));
  const drawn = new Set();
  const arcs = fsm.arcs.map((a) => {
    const w = wanted.get(key(a.from, a.to));
    const show = Boolean(w) && !drawn.has(key(a.from, a.to)) && names.has(a.from) && names.has(a.to);
    if (show) drawn.add(key(a.from, a.to));
    return { show, label: show ? w.label : '' };
  });
  const r = fsm.r;
  const extraArcs = [];
  for (const [k, w] of wanted) {
    if (drawn.has(k)) continue;
    const [x0, y0] = position(w.from);
    const [x1, y1] = position(w.to);
    if (w.from === w.to) {
      extraArcs.push({ from: w.from, to: w.to, points: [[x0 - r * 0.55, y0 + r * 0.84], [x0 + r * 0.55, y0 + r * 0.84]], curve: [[x0 - r * 1.6, y0 + r * 3], [x0 + r * 1.6, y0 + r * 3]],
        ...(w.label ? { label: { text: w.label, at: [x0, y0 + r * 2.5], anchor: 'south' } } : {}) });
    } else {
      const d = Math.hypot(x1 - x0, y1 - y0) || 1;
      const ux = (x1 - x0) / d;
      const uy = (y1 - y0) / d;
      extraArcs.push({ from: w.from, to: w.to, points: [[x0 + ux * r, y0 + uy * r], [x1 - ux * r, y1 - uy * r]],
        ...(w.label ? { label: { text: w.label, at: [(x0 + x1) / 2 - uy * 0.15, (y0 + y1) / 2 + ux * 0.15], anchor: ux * uy > 0 ? 'north west' : 'south west' } } : {}) });
    }
  }
  return { states: names, extraStates, arcs, extraArcs };
}

export class FsmView {
  /**
   * @param {object} fsm the `fsm` part of the geometry
   * @param {{title: string, jalr?: boolean}} opts jalr: draw the JALR state and its arcs
   */
  constructor(fsm, { title, jalr = false }) {
    this.fsm = fsm;
    this.titleNode = svg('title', { id: 'fsm-title' }, title);
    this.descNode = svg('desc', { id: 'fsm-desc' }, '');
    const defs = svg('defs', {}, ['normal', 'active'].map((k) => svg('marker', {
      id: `fsm-arrow-${k}`, class: `dp-arrow dp-arrow-${k}`, markerUnits: 'userSpaceOnUse', markerWidth: 10, markerHeight: 10,
      viewBox: '-8 -4 9 8', refX: 0, refY: 0, orient: 'auto',
    }, svg('path', { d: 'M0,0 L-7,-2.8 L-5.2,0 L-7,2.8 Z' }))));
    this.svg = svg('svg', { class: 'fsm', role: 'img', 'aria-labelledby': 'fsm-title fsm-desc' }, this.titleNode, this.descNode, defs);
    this.gArcs = svg('g', { class: 'fsm-arcs' });
    this.gOver = svg('g', { class: 'fsm-over' }); // the taken and next arcs, drawn again on top
    this.gStates = svg('g', { class: 'fsm-states' });
    this.gLabels = svg('g', { class: 'fsm-labels' });
    // The core return paths share their segments; as in the book, one arrow (LOADWB's) ends them at FETCH. Another
    // diagram marks the return arc that carries the arrow with `arrow: true` (the ARM multicycle controller).
    this.arcs = fsm.arcs.map((a) => this.makeArc(a));
    this.states = new Map();
    for (const s of fsm.states) {
      const g = this.makeState(s, s.selfstudy);
      this.gStates.append(g);
      this.states.set(s.id, { def: s, g });
      if (s.initial === 'above') {
        this.gArcs.append(svg('path', { d: `M${X(s.at[0])},${Y(s.at[1] + 2 * fsm.r)} L${X(s.at[0])},${Y(s.at[1] + fsm.r)}`, class: 'fsm-line', 'marker-end': 'url(#fsm-arrow-normal)' }));
      }
    }
    for (const l of fsm.labels) {
      this.gLabels.append(svg('text', { x: X(l.at[0]), y: Y(l.at[1]), ...ANCHOR(l.anchor), dy: l.anchor === 'south' ? -PAD : 0, class: 'fsm-figlabel' }, l.text));
    }
    this.gJ = svg('g', { class: 'dp-junctions' }, fsm.junctions.map(([x, y]) => svg('circle', { cx: X(x), cy: Y(y), r: 2.25 })));
    this.gJalrJ = svg('g', { class: 'dp-junctions' }, (fsm.junctions_jalr ?? []).map(([x, y]) => svg('circle', { cx: X(x), cy: Y(y), r: 2.25 })));
    this.svg.append(this.gArcs, this.gJ, this.gJalrJ, this.gOver, this.gStates, this.gLabels);
    this.root = document.createElement('div');
    this.root.className = 'fsm-wrap';
    this.root.append(this.svg);
    this.design = null; // the controller of a design (setDesign), or null: the book's
    this.extra = { states: new Map(), arcs: [] }; // what a design has that the geometry does not
    this.link = null;
    this.setJalr(jalr);
  }

  /** The path (and, if it has one, the label) of an arc of the geometry, or of one drawn for a design. */
  makeArc(a) {
    const path = svg('path', { d: pathD(a), class: 'fsm-line' });
    const g = svg('g', { class: 'fsm-arc' }, path);
    this.gArcs.append(g);
    let label = null;
    if (a.label) {
      label = svg('text', { x: X(a.label.at[0]), y: Y(a.label.at[1]), ...ANCHOR(a.label.anchor), class: 'fsm-arclabel',
        dx: a.label.anchor.includes('west') ? PAD : a.label.anchor.includes('east') ? -PAD : 0,
        dy: a.label.anchor.includes('south') ? -PAD : a.label.anchor.includes('north') ? PAD : 0 }, a.label.text);
      this.gLabels.append(label);
    }
    return { def: a, g, path, label };
  }

  /** A state: a circle named in the code face. */
  makeState(s, selfstudy = false) {
    return svg('g', { class: `fsm-state${selfstudy ? ' fsm-selfstudy' : ''}`, 'data-state': s.id },
      svg('circle', { cx: X(s.at[0]), cy: Y(s.at[1]), r: this.fsm.r * SCALE }),
      svg('text', { x: X(s.at[0]), y: Y(s.at[1]), 'text-anchor': 'middle', 'dominant-baseline': 'central' }, s.id));
  }

  /** Make a state a link: a click, Enter or Space calls `onOpen()` (the state-output table). */
  makeLink(g, id) {
    const { onOpen, label } = this.link;
    g.classList.add('dp-link');
    g.setAttribute('tabindex', '0');
    g.setAttribute('role', 'button');
    g.setAttribute('aria-label', label(id));
    g.append(svg('title', {}, label(id)));
    g.addEventListener('click', onOpen);
    g.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onOpen(); } });
  }

  /** Make every state a link: a click, Enter or Space calls `onOpen()` (the state-output table). */
  setLink(onOpen, label) {
    groupRole(this.svg, 'fsm-title', 'fsm-desc');
    this.link = { onOpen, label };
    for (const s of [...this.states.values(), ...this.extra.states.values()]) this.makeLink(s.g, s.def.id);
  }

  /** Show or hide the JALR state, its arcs and junctions (the answer to an exercise). The book's diagram only: a design's is its own. */
  setJalr(on) {
    this.jalr = on;
    if (this.design) return;
    const hidden = (a) => !on && (a.from === 'JALR' || a.to === 'JALR' || (a.from === 'JAL' && a.to === 'FETCH'));
    for (const a of this.arcs) {
      const d = hidden(a.def) ? 'none' : null;
      a.g.style.display = d;
      if (a.label) a.label.style.display = d;
    }
    const j = this.states.get('JALR');
    if (j) j.g.style.display = on ? null : 'none';
    this.gJalrJ.style.display = on ? null : 'none';
    this.syncArrows();
    this.fit();
  }

  /** The state and the arc ends are where the geometry puts them, or in the row above for a state it does not have. */
  position(id) {
    return (this.states.get(id) ?? this.extra.states.get(id))?.def.at ?? null;
  }

  /**
   * The return arcs that go to FETCH share their last segments, so one arrow ends them: LOADWB's when it is drawn, else the first that is. The
   * other arcs keep their own arrow.
   */
  syncArrows() {
    const shown = (a) => a.g.style.display !== 'none';
    const returns = this.arcs.filter((a) => a.def.return && shown(a));
    const carrier = returns.find((a) => a.def.from === 'LOADWB') ?? (this.design ? returns[0] : null) ?? null;
    for (const a of [...this.arcs, ...this.extra.arcs]) {
      const arrow = !a.def.return || a.def.selfstudy || a.def.arrow === true || a === carrier;
      if (arrow) a.path.setAttribute('marker-end', 'url(#fsm-arrow-normal)');
      else a.path.removeAttribute('marker-end');
    }
  }

  /** The view box: everything drawn. */
  fit() {
    const pts = [];
    const shown = (x) => x.g.style.display !== 'none';
    for (const s of [...this.states.values(), ...this.extra.states.values()]) if (shown(s)) pts.push([s.def.at[0] - this.fsm.r, s.def.at[1] - this.fsm.r], [s.def.at[0] + this.fsm.r, s.def.at[1] + this.fsm.r]);
    for (const a of [...this.arcs, ...this.extra.arcs]) if (shown(a)) pts.push(...a.def.points, ...(a.def.label ? [a.def.label.at] : []));
    for (const l of this.fsm.labels) pts.push(l.at);
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const m = 0.45;
    this.svg.setAttribute('viewBox', [X(Math.min(...xs) - m), Y(Math.max(...ys) + m), (Math.max(...xs) - Math.min(...xs) + 2 * m) * SCALE,
      (Math.max(...ys) - Math.min(...ys) + 2 * m) * SCALE].join(' '));
  }

  /**
   * Draw the controller of a design (src/arch/riscv/design-fsm.js `fsmSpec`: {states: [{id}], arcs: [{from, to, label}]}), or (null) the book's.
   * A state or an arc the geometry has keeps its place and its curve; one it lacks is drawn as the header of this file says; what the design
   * lacks is hidden. Called again for another design, it draws that one.
   */
  setDesign(spec) {
    for (const s of this.extra.states.values()) s.g.remove();
    for (const a of this.extra.arcs) { a.g.remove(); a.label?.remove(); }
    this.extra = { states: new Map(), arcs: [] };
    // the labels the book's arcs had
    for (const a of this.arcs) if (a.label) a.label.textContent = a.def.label.text;
    this.design = spec ?? null;
    if (!spec) {
      for (const group of [this.gJ, this.gJalrJ]) { group.style.display = null; for (const c of group.children) c.style.display = null; }
      for (const s of this.states.values()) s.g.style.display = null;
      this.setJalr(this.jalr);
      return;
    }
    const plan = planDesignDiagram(this.fsm, spec);
    for (const [id, s] of this.states) s.g.style.display = plan.states.has(id) ? null : 'none';
    for (const def of plan.extraStates) {
      const g = this.makeState(def);
      this.gStates.append(g);
      if (this.link) this.makeLink(g, def.id);
      this.extra.states.set(def.id, { def, g });
    }
    this.arcs.forEach((a, i) => {
      const p = plan.arcs[i];
      a.g.style.display = p.show ? null : 'none';
      if (a.label) {
        a.label.style.display = p.show && p.label ? null : 'none';
        if (p.show) a.label.textContent = p.label;
      }
    });
    for (const def of plan.extraArcs) this.extra.arcs.push(this.makeArc(def));
    // a junction dot is drawn where two arcs that are drawn meet or run along one another
    const shownDefs = [...this.arcs, ...this.extra.arcs].filter((a) => a.g.style.display !== 'none').map((a) => a.def);
    for (const [group, list] of [[this.gJ, this.fsm.junctions], [this.gJalrJ, this.fsm.junctions_jalr ?? []]]) {
      group.style.display = null;
      [...group.children].forEach((c, i) => { c.style.display = shownDefs.filter((d) => onPolyline(d.points, list[i])).length >= 2 ? null : 'none'; });
    }
    this.syncArrows();
    this.fit();
  }

  /** Mark the current state, the transition taken into it (from `prev`) and the next one. */
  show(state, prev, next, description) {
    const all = [...this.states, ...this.extra.states];
    for (const [id, s] of all) s.g.classList.toggle('fsm-cur', id === state);
    this.gOver.replaceChildren();
    const arcs = [...this.arcs, ...this.extra.arcs];
    const find = (a, b) => arcs.find((x) => x.def.from === a && x.def.to === b && x.g.style.display !== 'none');
    const taken = prev ? find(prev, state) : null;
    const ahead = next ? find(state, next) : null;
    for (const [arc, cls] of [[ahead, 'fsm-next'], [taken, 'fsm-taken']]) {
      if (!arc) continue;
      this.gOver.append(svg('path', { d: pathD(arc.def), class: `fsm-line ${cls}`, 'marker-end': 'url(#fsm-arrow-active)' }));
    }
    for (const a of arcs) a.label?.classList.toggle('fsm-label-on', a === taken || a === ahead);
    this.descNode.textContent = description;
  }
}
