// label-boxes.js -- where the texts of a drawing stand, estimated without a DOM (DS-4 follow-up: text collisions of the generated
// drawings): one box per text of a geometry object (content/geometry/*.json form), in the drawing's pixels as src/ui/datapath.js sets
// them (40 px per cm, y down), from the text's anchor and the font sizes of src/ui/theme.css. The width is an estimate (0.6 em per
// character in the code face, 0.55 em in the sans-serif face, as datapath.js assumes when it fits a name into a box), so a box can be a
// little wider or narrower than the browser's; the tests use it to find texts that run into each other, and design-geometry.js to put a
// stub's name where it runs into nothing. Rotated texts are left out (none of the generated parts rotates a text). No DOM.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

export const SCALE = 40;
const PT = SCALE * 0.03515;
const SEP = 2 * PT;
/** Font size (px) and width per character (em) by text kind, from theme.css (.dp-sig, .dp-pintext, .dp-alutext, .dp-eltext, .dp-tsig). */
const FONTS = Object.freeze({
  sig: { size: 11.25, em: 0.6 }, pin: { size: 9.84, em: 0.55 }, alu: { size: 12.65, em: 0.6 }, el: { size: 12.65, em: 0.55 },
  tsig: { size: 9.84, em: 0.6 }, other: { size: 11.25, em: 0.55 },
});
const PLACE = { above: 'south', below: 'north', left: 'east', right: 'west' };

const X = (x) => x * SCALE;
const Y = (y) => -y * SCALE;

/** The box [x0, y0, x1, y1] (px, y down) of a text set at (x, y) cm with a TikZ anchor and a separation, as datapath.js textAt does. */
export function textBox(text, x, y, anchor, sep, font) {
  const lines = String(text).split('\n');
  const w = Math.max(...lines.map((l) => l.length)) * font.size * font.em;
  const h = lines.length * font.size * 1.2 - font.size * 0.2;
  const hz = anchor.includes('west') ? 'start' : anchor.includes('east') ? 'end' : 'middle';
  const v = anchor.includes('north') ? 'top' : anchor.includes('south') ? 'bottom' : 'centre';
  const px = X(x) + (hz === 'start' ? sep : hz === 'end' ? -sep : 0);
  const py = Y(y) + (v === 'top' ? sep : v === 'bottom' ? -sep : 0);
  const x0 = hz === 'start' ? px : hz === 'end' ? px - w : px - w / 2;
  const y0 = v === 'top' ? py : v === 'bottom' ? py - h : py - h / 2;
  return [x0, y0, x0 + w, y0 + h];
}

/** The box of a signal name (a wire label or a control stub's name: code face, separation 2 pt) set at `at` (cm) with `anchor`. */
export const signalBox = (text, at, anchor) => textBox(text, at[0], at[1], anchor, SEP, FONTS.sig);

/** The anchor of a wire label, a free label or a control stub's name (datapath.js drawLabel, drawStub). */
const anchorOf = (l) => l.anchor ?? PLACE[l.place] ?? 'center';

/**
 * Every text of a geometry with its box.
 * @param {object} geom a geometry object
 * @returns {{text: string, kind: string, owner: string, box: number[]}[]} owner: the element, wire or control signal it belongs to
 */
export function labelBoxes(geom) {
  const out = [];
  for (const e of geom.elements ?? []) {
    if (e.size) {
      if (e.text) {
        const font = FONTS.el;
        const chars = Math.max(...e.text.split('\n').map((l) => l.length));
        const fit = (e.size[0] * SCALE - 4 * PT) / (chars * 0.55); // datapath.js sets a long name in a narrow box smaller
        out.push({ text: e.text, kind: 'element', owner: e.id, box: textBox(e.text, e.at[0], e.at[1], 'center', 0, { ...font, size: Math.min(fit, font.size) }) });
      }
      continue;
    }
    const pic = geom.pics?.[e.type];
    for (const l of pic?.labels ?? []) {
      const font = e.type === 'alu' ? FONTS.alu : FONTS.pin;
      out.push({ text: l.text, kind: 'pin', owner: e.id, box: textBox(l.text, e.at[0] + l.at[0], e.at[1] + l.at[1], l.anchor ?? 'center', PT, font) });
    }
  }
  for (const w of geom.wires ?? []) {
    for (const l of w.labels ?? []) if (!l.rotate) out.push({ text: l.text, kind: 'wire', owner: w.id, box: textBox(l.text, l.at[0], l.at[1], anchorOf(l), SEP, FONTS.sig) });
  }
  for (const l of geom.labels ?? []) {
    if (l.rotate) continue;
    const font = FONTS[l.style] ?? FONTS.other;
    out.push({ text: l.text, kind: 'label', owner: l.style ?? '', box: textBox(l.text, l.at[0], l.at[1], anchorOf(l), l.style === 'sig' ? SEP : PT, font) });
  }
  for (const c of geom.control ?? []) {
    const text = c.text ?? c.signal;
    if (!text || c.rotate) continue;
    const p = c.label_at === 'end' ? c.points.at(-1) : c.points[0];
    out.push({ text, kind: 'control', owner: c.signal, box: textBox(text, p[0], p[1], anchorOf(c), SEP, FONTS.sig) });
  }
  return out;
}

/** The overlap (px) of two boxes in both directions; both positive: they overlap. */
export function overlap(a, b) {
  return [Math.min(a[2], b[2]) - Math.max(a[0], b[0]), Math.min(a[3], b[3]) - Math.max(a[1], b[1])];
}

/** Whether two boxes overlap by more than `tol` px in both directions; a negative `tol` asks for a gap of that many px between them. */
export const collide = (a, b, tol = 0.5) => { const [dx, dy] = overlap(a, b); return dx > tol && dy > tol; };
/** The gap (px) texts keep from each other: two names that touch read as one. */
export const TEXT_GAP = 2;

/** The box of a polygon given in cm (an element's outline), in px. */
export function outlineBox(points) {
  const xs = points.map((p) => X(p[0])); const ys = points.map((p) => Y(p[1]));
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/**
 * The pairs of texts that run into each other or come closer than TEXT_GAP: [{a, b}] (each a labelBoxes entry). Texts of one element (its
 * pin labels) are not compared with each other: the symbol sets them.
 */
export function textCollisions(geom, { tol = -TEXT_GAP } = {}) {
  const boxes = labelBoxes(geom);
  const out = [];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]; const b = boxes[j];
      if (a.kind === 'pin' && b.kind === 'pin' && a.owner === b.owner) continue;
      if (collide(a.box, b.box, tol)) out.push({ a, b });
    }
  }
  return out;
}
