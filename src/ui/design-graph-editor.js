// design-graph-editor.js -- the datapath editor of the design workspace (Design Studio DS-4 step 5; WS-F-156 tier 2): the drawing of the
// working design and the forms that change it without HDL: add a component from the palette, select one (in the list, or by clicking it in
// the drawing), rename it, move it (by its place, the arrow buttons, or by dragging it), change its parameters, connect and disconnect its
// ports, add and remove control signals of a decoder table, remove it. It reads nothing of a design's form: the model's `graph()`
// (src/shell/design-workspace.js -> DesignKit.graph) gives the drawing, the components and nets and the palette, and every change is an
// operation sent to `model.edit(op)` (src/hdl/graph-edit.js through the kit), one undoable step. The keyboard and screen-reader path is the
// forms, which do everything the drawing does: native lists, inputs and buttons, each named; a polite live region says what each change did,
// or why it was refused. The drawing is drawn by src/ui/datapath.js from the geometry the kit computes (src/hdl/design-geometry.js).
// Since 2026-11-22 (the author's request: zoom, pan, tabs, no long scroll): the drawing fills the space beside an inspector and has the
// shared pan and zoom of the processor drawings (src/ui/pan-zoom.js: the wheel, the toolbar, + - 0 and the arrows; a drag on the empty
// canvas pans); the inspector is a component list and four tabs (Add, Properties, Connections, Controls), each scrolling on its own.
// Later the same day (the author: Undo and Redo in the editor; a double-click on a wire opens its table entry): Undo and Redo in the
// drawing's bar and Ctrl+Z, Ctrl+Y in the editor; a click on a wire shows its net (marked in the drawing; in the Ports tab, its driver
// and readers, each a button); a double-click on a control signal opens its column in the table that gives it (the workspace's
// `onOpenTable`), on another wire the port that drives it, on a decoder's block its table, on any other block its connections.
// Loaded with the workspace panel, on demand (WS-N-011), only for an architecture whose kit has `graph`.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { el } from './dom.js';
import { STRINGS } from './strings.js';
import { DatapathView } from './datapath.js';
import { infoButton } from './info-button.js';
import { icon } from './icons.js';
import { PanZoom, drawnRect } from './pan-zoom.js';
import { designTabs } from './design-tabs.js';

const STEP = 0.25; // cm, a move by an arrow button and the grid of a drag
const SCALE = 40; // the drawing's user units per cm (datapath.js)
const round = (v) => +(Math.round(v / 0.05) * 0.05).toFixed(2);
// cm between the drawing's right edge and a new component's centre: room for the names of the stubs on its left pins (an ordinary net
// name and its stub, about 1.8 cm), so that they do not run into the texts at the drawing's edge (DS-4 follow-up; it was 1.5)
export const ADD_GAP = 2.5;
const iconBtn = (name, label, attrs = {}) => el('button.dge-icon', { type: 'button', 'aria-label': label, title: label, ...attrs }, icon(name, { size: 16 }));

export class DesignGraphEditor {
  constructor() {
    const G = STRINGS.designWs.graph;
    this.model = null;
    this.sel = null; // the selected component's id
    this.drawingOf = null; // the drawing object the canvas shows
    this.available = false; // whether the model's kit has a drawing (the workspace shows the tab only then)
    this.pzShared = { pan: false }; // the editor's own Pan toggle (not the processor drawing's)
    this.live = el('p.sr-only', { 'aria-live': 'polite' });

    // the drawing: a title bar (the count, a status line, Centre on selected, "?") over the canvas, which fills the rest
    this.title = el('h3.dge-title', { text: G.summary(0) });
    this.note = el('span.dge-note', {});
    this.centreBtn = iconBtn('inspect', G.centre, { 'data-dge': 'centre', disabled: true, onclick: () => this.centreOnSel(true) });
    this.canvas = el('div.dge-canvas', {});
    // the Wires switch: the drawing with its connections, or the blocks alone (kept over redraws: a class of the canvas)
    this.wiresBox = el('input', { type: 'checkbox', role: 'switch', checked: true, 'data-dge': 'wires',
      onchange: (e) => this.canvas.classList.toggle('dge-nowires', !e.target.checked) });
    // Undo and Redo of the model's history (the same as the workspace's), here too so that they stay at hand with the drawing enlarged
    const W = STRINGS.designWs;
    this.undoBtn = iconBtn('undo', W.undo, { title: W.undoTitle, 'aria-keyshortcuts': 'Control+Z', 'data-dge': 'undo', disabled: true, onclick: () => this.step('undo') });
    this.redoBtn = iconBtn('redo', W.redo, { title: W.redoTitle, 'aria-keyshortcuts': 'Control+Y', 'data-dge': 'redo', disabled: true, onclick: () => this.step('redo') });
    this.net = null; // the net shown (a wire clicked): its wires are marked and the Ports tab says where it comes from and goes
    this.onOpenTable = null; // (table, field | null) => boolean: the workspace opens a table of the design at a column (DesignWorkspacePanel)
    this.stage = el('div.dge-stage', {},
      el('div.dge-bar', {}, this.title, this.note,
        el('div.dge-hist', { role: 'group', 'aria-label': W.groups.history }, this.undoBtn, this.redoBtn),
        el('label.toggle.dge-wires', { title: G.wiresTitle }, this.wiresBox, G.wires),
        this.centreBtn, infoButton([G.note, G.navNote, G.wireNote], G.region, { glyph: '?' })),
      this.canvas);

    // the inspector: the component list, then the tabs
    this.pick = el('select.dge-list', { 'aria-label': G.components, 'data-dge': 'list', onchange: (e) => this.select(e.target.value || null, { centre: true }) });
    this.panels = { add: el('div.dge-panel', {}), props: el('div.dge-panel', {}), ports: el('div.dge-panel', {}), controls: el('div.dge-panel', {}) };
    this.tabs = designTabs({ label: G.tabs.label, cls: 'dge-tabs', selected: 'props',
      tabs: ['add', 'props', 'ports', 'controls'].map((key) => ({ key, label: G.tabs[key], panel: this.panels[key] })) });
    this.inspector = el('div.dge-inspector', {},
      el('label.dge-pick', {}, el('span', { text: G.pick }), this.pick),
      this.tabs.bar, ...Object.values(this.panels));

    this.root = el('section.dge', { 'aria-label': G.region, hidden: true }, el('div.dge-body', {}, this.stage, this.inspector), this.live);
    // Ctrl+Z undoes and Ctrl+Y (or Ctrl+Shift+Z) redoes anywhere in the editor but in a text box (which keeps its own undo)
    this.root.addEventListener('keydown', (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || !/^[zy]$/i.test(e.key) || e.target.closest?.('textarea, input:not([type=checkbox])')) return;
      e.preventDefault();
      e.stopPropagation();
      this.step(e.key.toLowerCase() === 'y' || e.shiftKey ? 'redo' : 'undo');
    });
  }

  say(text) { this.live.textContent = ''; this.live.textContent = text; }

  /** Undo or redo one step of the model's history. */
  step(which) {
    if (!this.model?.[which]?.()) return;
    this.say(which === 'undo' ? STRINGS.designWs.editor.undone : STRINGS.designWs.editor.redone);
  }

  /** Apply one operation through the model; say what it did or why not. Keeps the selection on `select` (an id) after the change. */
  edit(op, said, select = this.sel) {
    // the selection is set first: the model redraws the editor during the edit (a renamed or added component is selected in that redraw)
    const before = this.sel;
    this.sel = select;
    const r = this.model.edit(op);
    if (!r.ok) { this.sel = before; this.say(STRINGS.designWs.graph.refused(r.message)); return false; }
    this.say(said);
    return true;
  }

  /** Redraw from the model. */
  update(model) {
    this.model = model;
    const g = model.graph?.();
    this.available = Boolean(g);
    this.root.hidden = !g;
    if (!g) return;
    const G = STRINGS.designWs.graph;
    const W = STRINGS.designWs;
    const active = this.root.ownerDocument.activeElement;
    this.undoBtn.disabled = !model.canUndo;
    this.undoBtn.title = model.canUndo ? W.undoTitle : W.undoDisabled;
    this.redoBtn.disabled = !model.canRedo;
    this.redoBtn.title = model.canRedo ? W.redoTitle : W.redoDisabled;
    // the button used is now disabled: focus goes to the other one, else to the component list
    if (active === this.undoBtn && !model.canUndo) (model.canRedo ? this.redoBtn : this.pick).focus();
    else if (active === this.redoBtn && !model.canRedo) (model.canUndo ? this.undoBtn : this.pick).focus();
    if (g.error) { this.note.textContent = G.failed(g.error); return; }
    this.g = g;
    const comps = g.structure.components;
    if (this.sel && !comps.some((c) => c.id === this.sel)) this.sel = null;
    if (this.net && !g.structure.nets.some((n) => n.name === this.net)) this.net = null;
    this.title.textContent = G.summary(comps.length - (g.undrawn?.length ?? 0));
    this.note.textContent = [g.undrawn?.length ? G.undrawnNote(g.undrawn.length) : '', g.drawing.stubs.length ? G.stubs(g.drawing.stubs.length) : ''].filter(Boolean).join(' ');
    this.note.title = this.note.textContent; // the line is cut when the pane is narrow
    if (this.drawingOf !== g.drawing) { this.drawingOf = g.drawing; this.drawCanvas(g); }
    this.markSelected();
    const focusKey = this.root.ownerDocument.activeElement?.dataset?.dge ?? null;
    this.drawSide(g);
    if (focusKey && focusKey !== 'list') this.inspector.querySelector(`[data-dge="${CSS.escape(focusKey)}"]`)?.focus();
  }

  // --- the drawing -----------------------------------------------------------------------------------------------------------------
  drawCanvas(g) {
    const G = STRINGS.designWs.graph;
    const kept = this.pz ? this.viewState() : null; // the zoom and centre stay over a redraw (an edit changes the drawing)
    this.view = new DatapathView(g.drawing.geometry, { title: G.canvasTitle, description: G.canvasDesc, ids: 'dge' });
    this.compOf = new Map(); // element id -> the first component it draws
    this.compsOf = new Map(); // element id -> every component it draws (the controller block of SAP-1 draws the decoder and the ring counter)
    for (const [cid, eid] of Object.entries(g.drawing.elementOf)) {
      if (!this.compOf.has(eid)) this.compOf.set(eid, cid);
      this.compsOf.set(eid, [...(this.compsOf.get(eid) ?? []), cid]);
    }
    // its own class, not `dp`: the page's checks and styles that mean the view's drawing select `svg.dp`; the parts keep their dp-* classes
    this.view.svg.classList.replace('dp', 'dge-dp');
    // focus in the drawing stays there (Delete, then Ctrl+Z, then Ctrl+Y, each redraws it)
    const hadFocus = this.canvas.contains(this.root.ownerDocument.activeElement);
    this.canvas.replaceChildren(this.view.root);
    this.view.svg.addEventListener('pointerdown', (ev) => this.pointerDown(ev));
    // a click on a wire shows its net; a double-click opens what gives it (a column of a table) or the connections; on the empty canvas
    // a click lets the net go
    this.view.svg.addEventListener('click', (ev) => {
      const w = ev.target.closest?.('.dp-wire, .dp-stub');
      if (w) this.showNet(this.netOfWire(w));
      else if (!ev.target.closest?.('.dp-el') && this.net) this.showNet(null);
    });
    this.view.svg.addEventListener('dblclick', (ev) => this.open(ev));
    if (this.pz) this.pzShared.all?.delete(this.pz);
    // a left drag on the empty canvas pans; on a component it selects (and moves one that is not locked)
    this.pz = new PanZoom(this.view.svg, { name: G.canvasTitle, shared: this.pzShared, panOn: (e) => !e.target.closest?.('.dp-el') });
    this.pz.view.addEventListener('keydown', (e) => this.canvasKey(e));
    if (kept) this.restoreView(kept);
    if (hadFocus) this.pz.view.focus({ preventScroll: true });
  }

  /** The view of the drawing: a fit ('fit', 'width', 'height'), or the zoom (pixels per unit) and the drawing point at the centre. */
  viewState() {
    const pz = this.pz;
    if (pz.mode !== 'manual') return { mode: pz.mode };
    const g = pz.geometry();
    if (!(g.pane.w > 0 && g.pane.h > 0)) return { mode: 'fit' };
    const vb = pz.svg.viewBox.baseVal;
    const d = drawnRect(g.pane, g.box);
    return { mode: 'manual', z: pz.t.k * g.f,
      ux: ((g.pane.w / 2 - pz.t.x) / pz.t.k - d.x) / g.f + vb.x, uy: ((g.pane.h / 2 - pz.t.y) / pz.t.k - d.y) / g.f + vb.y };
  }

  restoreView(s) {
    if (s.mode === 'fit') this.pz.fit();
    else if (s.mode !== 'manual') this.pz.fitTo(s.mode);
    else this.centreAt(s.ux, s.uy, s.z, false);
  }

  /** Put the drawing point (ux, uy), in the drawing's units, at the canvas centre, at `z` pixels per unit. */
  centreAt(ux, uy, z, animate) {
    const pz = this.pz;
    const g = pz.geometry();
    if (!(g.pane.w > 0 && g.pane.h > 0)) return;
    const vb = pz.svg.viewBox.baseVal;
    const d = drawnRect(g.pane, g.box);
    const k = z / g.f;
    pz.setMode('manual');
    pz.apply({ k, x: g.pane.w / 2 - k * (d.x + (ux - vb.x) * g.f), y: g.pane.h / 2 - k * (d.y + (uy - vb.y) * g.f) }, animate);
  }

  /** Centre the drawing on the selected component, zoomed to at least twice the whole drawing. */
  centreOnSel(animate) {
    const eid = this.sel ? this.g?.drawing.elementOf[this.sel] : null;
    const node = eid ? this.view?.elements.get(eid) : null;
    if (!node || !this.pz) return;
    const b = node.getBBox();
    const g = this.pz.geometry();
    this.centreAt(b.x + b.width / 2, b.y + b.height / 2, Math.max(this.pz.t.k * g.f, 2 * g.f), animate);
  }

  markSelected() {
    if (!this.view) return;
    const eid = this.sel ? this.g.drawing.elementOf[this.sel] : null;
    for (const [id, node] of this.view.elements) node.classList.toggle('dge-selected', id === eid);
    this.centreBtn.disabled = !eid;
    // the wires and stubs of the net shown
    for (const w of this.view.svg.querySelectorAll('.dp-wire, .dp-stub')) w.classList.toggle('dge-net', Boolean(this.net) && netsOf(w).includes(this.net));
  }

  /** The net a wire or stub carries: of the names in its signal (one may carry several, comma-separated), the first the design has. */
  netOfWire(node) {
    const names = netsOf(node);
    return names.find((n) => this.g.structure.nets.some((x) => x.name === n)) ?? names[0] ?? null;
  }

  /**
   * Show a net (null: none): its wires are marked, the component that drives it (else the first that reads it) is selected and the Ports
   * tab shows where it comes from and where it goes. `open` (a double-click): a control signal opens its column in the table that gives
   * it; any other net moves focus to the port of the selected component on it.
   */
  showNet(name, { open = false } = {}) {
    const G = STRINGS.designWs.graph;
    const n = name ? this.g.structure.nets.find((x) => x.name === name) : null;
    this.net = n ? n.name : null;
    if (!n) {
      this.markSelected();
      this.drawSide(this.g);
      if (name) this.say(G.netUnknown(name));
      return;
    }
    const [dcid, dport] = n.driver && n.driver !== 'input' ? n.driver.split('.') : [];
    const driver = dcid ? this.g.structure.components.find((c) => c.id === dcid) : null;
    if (open && driver?.decoder && driver.params.table && this.onOpenTable?.(driver.params.table, dport)) {
      this.markSelected();
      return;
    }
    const end = driver ? n.driver : n.readers[0] ?? null;
    if (end) this.sel = end.split('.')[0];
    this.markSelected();
    if (this.tabs.current() !== 'ports') this.tabs.select('ports');
    this.drawSide(this.g);
    this.say(G.netSaid(n.name, n.driver === 'input' ? G.netInput : n.driver ?? G.netNothing, n.readers.length));
    if (open && end) this.inspector.querySelector(`[data-dge="net-${CSS.escape(end.split('.')[1])}"]`)?.focus();
  }

  /** A double-click in the drawing: on a wire, its net opened (showNet); on a block, a decoder's table, else the block's connections. */
  open(ev) {
    const w = ev.target.closest?.('.dp-wire, .dp-stub');
    if (w) { ev.preventDefault(); this.showNet(this.netOfWire(w), { open: true }); return; }
    const node = ev.target.closest?.('.dp-el');
    const cids = node ? this.compsOf.get(node.dataset.id) ?? [] : [];
    if (!cids.length) return;
    ev.preventDefault();
    const comps = cids.map((id) => this.g.structure.components.find((c) => c.id === id)).filter(Boolean);
    const dec = comps.find((c) => c.decoder && c.params.table);
    if (dec && this.onOpenTable?.(dec.params.table, null)) return;
    const c = comps.find((x) => x.id === this.sel) ?? comps[0];
    if (!c) return;
    this.select(c.id);
    this.tabs.select('ports');
    const port = c.ports.find((p) => !p.net) ?? c.ports[0];
    if (port) this.inspector.querySelector(`[data-dge="net-${CSS.escape(port.name)}"]`)?.focus();
  }

  /** Delete on the focused drawing removes the selected component (Undo brings it back); Escape clears the selection and the net. */
  canvasKey(e) {
    if (e.defaultPrevented || e.target.closest?.('input, select, textarea, button')) return;
    if (e.key === 'Escape' && (this.sel || this.net)) { e.preventDefault(); this.net = null; this.select(null); return; }
    if (e.key !== 'Delete' || !this.sel) return;
    e.preventDefault();
    this.edit({ type: 'remove-component', id: this.sel }, STRINGS.designWs.graph.removed(this.sel), null);
  }

  pointerDown(ev) {
    if (ev.button !== 0 || this.pzShared.pan) return; // the right button, or Pan on: the drawing pans
    const node = ev.target.closest?.('.dp-el');
    if (!node) return;
    const cid = this.compOf.get(node.dataset.id);
    if (!cid) return;
    this.select(cid);
    if (this.g.locked.includes(cid)) return; // a block of the processor drawing keeps its place
    const svgEl = this.view.svg;
    // screen pixels per drawing unit, as drawn now (the pan and zoom included: the box is the transformed one)
    const r = svgEl.getBoundingClientRect();
    const vb = svgEl.viewBox.baseVal;
    const s = Math.min(r.width / vb.width, r.height / vb.height);
    if (!(s > 0)) return;
    const start = { x: ev.clientX, y: ev.clientY };
    const comp = this.g.structure.components.find((c) => c.id === cid);
    const el0 = this.g.drawing.geometry.elements.find((e) => e.id === node.dataset.id);
    const from = comp.placed ?? el0.at;
    svgEl.setPointerCapture?.(ev.pointerId);
    node.classList.add('dge-dragging');
    const move = (e) => { node.setAttribute('transform', `translate(${(e.clientX - start.x) / s} ${(e.clientY - start.y) / s})`); };
    const up = (e) => {
      svgEl.removeEventListener('pointermove', move); svgEl.removeEventListener('pointerup', up); svgEl.removeEventListener('pointercancel', up);
      node.removeAttribute('transform');
      node.classList.remove('dge-dragging');
      const dx = (e.clientX - start.x) / s / SCALE; const dy = -(e.clientY - start.y) / s / SCALE;
      if (e.type === 'pointercancel' || Math.hypot(dx, dy) < 0.1) return; // a click, not a drag
      const at = [round(Math.round((from[0] + dx) / STEP) * STEP), round(Math.round((from[1] + dy) / STEP) * STEP)];
      this.edit({ type: 'place', id: cid, at }, STRINGS.designWs.graph.moved(cid, at[0], at[1]), cid);
    };
    svgEl.addEventListener('pointermove', move); svgEl.addEventListener('pointerup', up); svgEl.addEventListener('pointercancel', up);
  }

  /** Select a component (null: none). From the list, `centre` brings it into view; from the Add tab, the Properties tab opens. */
  select(cid, { centre = false } = {}) {
    this.sel = cid;
    // the net shown stays while the component selected is on it
    const c = cid ? this.g?.structure.components.find((x) => x.id === cid) : null;
    if (this.net && !c?.ports.some((p) => p.net === this.net)) this.net = null;
    this.markSelected();
    if (cid && this.tabs.current() === 'add') this.tabs.select('props');
    this.drawSide(this.g);
    if (centre && cid) this.centreOnSel(true);
  }

  // --- the inspector -----------------------------------------------------------------------------------------------------------------
  drawSide(g) {
    const G = STRINGS.designWs.graph;
    // every component, the parts the drawing does not show (inside a drawn block) marked so
    const inside = new Set(g.undrawn ?? []);
    // DS-5 step 3 (WS-F-157): a component that runs its own RTL keeps its block and ports here; its inside (parameters, control columns)
    // is its RTL's, so it is not offered: the inspector says so
    const rtl = new Set(this.model?.sourceIds?.() ?? []);
    this.pick.replaceChildren(el('option', { value: '', text: G.pickNone, selected: !this.sel }),
      ...g.structure.components.map((c) => el('option', { value: c.id, selected: c.id === this.sel,
        text: `${c.id} — ${G.types[c.type] ?? c.type}${inside.has(c.id) ? ` · ${G.insideTag}` : ''}${rtl.has(c.id) ? ` · ${G.rtlTag}` : ''}` })));
    const c = g.structure.components.find((x) => x.id === this.sel);
    const own = c && rtl.has(c.id) ? [el('p.dte-locked', { text: G.rtlNote(c.id) })] : null;
    this.panels.add.replaceChildren(...this.addForm(g));
    this.panels.props.replaceChildren(...(own ?? (c ? this.propsForm(g, c) : this.noneNote())));
    const net = this.net ? g.structure.nets.find((n) => n.name === this.net) : null;
    this.panels.ports.replaceChildren(...(net ? [this.netCard(g, net)] : []), ...(c ? this.portsForm(g, c) : net ? [] : this.noneNote()));
    this.panels.controls.replaceChildren(...(own ?? (c?.controls ? this.controlsForm(c) : [])));
    this.tabs.show('controls', Boolean(c?.controls));
    const linked = c ? c.ports.filter((p) => p.net).length : 0;
    this.tabs.setLabel('ports', G.tabs.ports, c ? G.portsCount(linked, c.ports.length) : '');
    this.tabs.setLabel('controls', G.tabs.controls, c?.controls ? String(c.ports.filter((p) => p.dir === 'out').length) : '');
  }

  /** The net shown: its width, what drives it and what reads it (each a button to that port), and, for a control signal, its column. */
  netCard(g, n) {
    const G = STRINGS.designWs.graph;
    const go = (end) => {
      const [cid, port] = end.split('.');
      return el('button.dge-end', { type: 'button', text: end, title: G.goEnd(end), onclick: () => {
        this.select(cid, { centre: true });
        this.tabs.select('ports');
        this.inspector.querySelector(`[data-dge="net-${CSS.escape(port)}"]`)?.focus();
      } });
    };
    const [dcid, dport] = n.driver && n.driver !== 'input' ? n.driver.split('.') : [];
    const driver = dcid ? g.structure.components.find((c) => c.id === dcid) : null;
    const table = driver?.decoder && driver.params.table ? driver.params.table : null;
    return el('div.dge-netcard', { role: 'group', 'aria-label': G.netHeading(n.name, n.width), 'data-net': n.name },
      el('div.dge-nethead', {}, el('strong', { text: G.netHeading(n.name, n.width) }),
        iconBtn('close', G.netClose, { 'data-dge': 'net-close', onclick: () => { this.showNet(null); this.pick.focus(); } })),
      el('dl.dge-ends', {},
        el('dt', { text: G.netFrom }), el('dd', {}, n.driver === 'input' ? G.netInput : n.driver ? go(n.driver) : G.netNothing),
        el('dt', { text: G.netTo }), el('dd', {}, ...(n.readers.length ? n.readers.map(go) : [G.netNothing]))),
      table ? el('div.dge-actions', {}, el('button', { type: 'button', 'data-dge': 'net-table', title: G.openColumnTitle(dport, table),
        onclick: () => this.onOpenTable?.(table, dport) }, icon('list', { size: 16 }), G.openColumn)) : null);
  }

  noneNote() {
    const G = STRINGS.designWs.graph;
    return [el('p.dge-empty', {}, el('strong', { text: G.none }), ' ', G.noneHint)];
  }

  addForm(g) {
    const G = STRINGS.designWs.graph;
    const taken = new Set(g.structure.components.map((c) => c.id));
    const type = el('select', { 'aria-label': G.type, 'data-dge': 'add-type' }, g.palette.map((p) => el('option', { value: p.key ?? p.type, text: p.label ?? G.types[p.type] ?? p.type })));
    const id = el('input', { type: 'text', 'aria-label': G.id, 'data-dge': 'add-id', size: 8, spellcheck: false });
    const params = el('div.dge-params', {});
    const fill = () => {
      const p = g.palette.find((x) => (x.key ?? x.type) === type.value);
      id.value = suggest(p.type, taken);
      params.replaceChildren(...p.params.map((s) => paramInput(s, s.default, `add-${s.key}`)));
    };
    type.addEventListener('change', fill);
    fill();
    const add = el('button.dge-primary', { type: 'button', title: G.addTitle, 'data-dge': 'add', onclick: () => {
      const p = g.palette.find((x) => (x.key ?? x.type) === type.value);
      const values = readParams(p.params, params);
      if (values instanceof Error) { this.say(values.message); return; }
      const box = bbox(g.drawing.geometry);
      const at = [round(box[2] + ADD_GAP), round((box[1] + box[3]) / 2)];
      const name = id.value.trim();
      if (this.edit({ type: 'add-component', id: name, componentType: p.type, params: { ...(p.fixed ?? {}), ...values }, ...(p.tables ? { tables: p.tables } : {}), at },
        G.added(name), name)) {
        this.tabs.select('ports'); // the next step: connect it
        this.centreOnSel(true);
      }
    } }, G.add);
    return [el('h4', { text: G.addHeading }),
      el('div.dge-grid', {}, el('label', {}, el('span', { text: G.type }), type), el('label', {}, el('span', { text: G.id }), id)),
      params, el('div.dge-actions', {}, add), el('p.dge-hint', { text: G.addHint })];
  }

  propsForm(g, c) {
    const G = STRINGS.designWs.graph;
    const locked = g.locked.includes(c.id) || (g.undrawn ?? []).includes(c.id);
    const parts = [el('h4', { text: G.selected(c.id, G.types[c.type] ?? c.type) })];
    if (locked) parts.push(el('p.dge-hint', { text: (g.undrawn ?? []).includes(c.id) ? G.insideNote : G.lockedNote }));

    // rename
    const name = el('input', { type: 'text', value: c.id, 'aria-label': G.newName(c.id), 'data-dge': 'rename-id', size: 10, spellcheck: false });
    const rename = () => { const to = name.value.trim(); if (to !== c.id) this.edit({ type: 'rename-component', id: c.id, to }, G.renamed(c.id, to), to); };
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); rename(); } });
    parts.push(el('div.dge-field', {}, el('span.dge-label', { text: G.id }),
      el('div.dge-inline', {}, name, el('button', { type: 'button', text: G.rename, 'data-dge': 'rename', onclick: rename }))));

    // place (not for a block of the locked drawing): x and y, Move, and a pad of four arrows
    if (!locked) {
      const at = c.placed ?? g.drawing.geometry.elements.find((e) => e.id === g.drawing.elementOf[c.id])?.at ?? [0, 0];
      const x = el('input', { type: 'number', step: STEP, value: at[0], 'aria-label': G.x, 'data-dge': 'x', size: 6 });
      const y = el('input', { type: 'number', step: STEP, value: at[1], 'aria-label': G.y, 'data-dge': 'y', size: 6 });
      const go = (nx, ny) => this.edit({ type: 'place', id: c.id, at: [round(nx), round(ny)] }, G.moved(c.id, round(nx), round(ny)), c.id);
      const arrow = (key, dx, dy, glyph) => el(`button.dge-arrow.dge-${key}`, { type: 'button', text: glyph, 'aria-label': G.move[key], title: G.move[key], 'data-dge': `move-${key}`,
        onclick: () => go(at[0] + dx, at[1] + dy) });
      parts.push(el('fieldset.dge-place', {}, el('legend', { text: G.place }),
        el('div.dge-xy', {}, el('label', {}, el('span', { text: G.x }), x), el('label', {}, el('span', { text: G.y }), y),
          el('button', { type: 'button', text: G.moveTo, 'data-dge': 'move', onclick: () => go(Number(x.value), Number(y.value)) })),
        el('div.dge-pad', { role: 'group', 'aria-label': G.place },
          arrow('up', 0, STEP, '↑'), arrow('left', -STEP, 0, '←'), arrow('right', STEP, 0, '→'), arrow('down', 0, -STEP, '↓'))));
    }

    // parameters
    const entry = g.palette.find((p) => p.type === c.type);
    if (entry) {
      const box = el('div.dge-params', {}, entry.params.map((s) => paramInput(s, c.params[s.key] ?? s.default, `p-${s.key}`)));
      parts.push(el('fieldset', {}, el('legend', { text: G.params }), box,
        el('div.dge-actions', {}, el('button', { type: 'button', text: G.apply, title: G.applyTitle, 'data-dge': 'apply', onclick: () => {
          const values = readParams(entry.params, box);
          if (values instanceof Error) { this.say(values.message); return; }
          const changed = Object.entries(values).filter(([k, v]) => JSON.stringify(c.params[k]) !== JSON.stringify(v));
          for (const [k, v] of changed) if (!this.edit({ type: 'set-param', id: c.id, param: k, value: v }, G.paramsSet(c.id), c.id)) return;
        } }))));
    }

    parts.push(el('div.dge-actions', {}, el('button.dge-remove', { type: 'button', title: G.removeTitle, 'data-dge': 'remove', onclick: () => {
      this.edit({ type: 'remove-component', id: c.id }, G.removed(c.id), null);
      this.pick.focus();
    } }, icon('trash', { size: 16 }), G.remove)));
    return parts;
  }

  portsForm(g, c) {
    const G = STRINGS.designWs.graph;
    const nets = g.structure.nets;
    const listId = `dge-nets-${c.id}`;
    const rows = c.ports.map((p) => {
      const input = el('input', { type: 'text', value: p.net ?? '', list: `${listId}-${p.width}`, size: 10, spellcheck: false,
        'aria-label': G.netLabel(p.name), 'data-dge': `net-${p.name}` });
      const connect = () => {
        const net = input.value.trim();
        this.edit({ type: 'connect', id: c.id, port: p.name, net, create: true }, G.connected(`${c.id}.${p.name}`, net), c.id);
      };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); connect(); } });
      return el(`tr${p.net ? '' : '.dge-open'}${p.net && p.net === this.net ? '.dge-on' : ''}`, {},
        el('th', { scope: 'row' }, el('span.dge-port', { text: p.name }), el('span.dge-dir', { text: ` ${G.dirShort[p.dir]}` })),
        el('td.dge-num', { text: String(p.width) }),
        el('td', {}, input),
        el('td.dge-ops', {},
          iconBtn('wire', G.connectPort(p.name), { 'data-dge': `connect-${p.name}`, onclick: connect }),
          iconBtn('deleteWire', G.disconnectPort(p.name), { disabled: !p.net, 'data-dge': `disconnect-${p.name}`,
            onclick: () => this.edit({ type: 'disconnect', id: c.id, port: p.name }, G.disconnected(`${c.id}.${p.name}`), c.id) })));
    });
    const widths = [...new Set(c.ports.map((p) => p.width))];
    return [el('h4', { text: G.selected(c.id, G.types[c.type] ?? c.type) }),
      el('table.dge-table', {}, el('caption.sr-only', { text: G.ports }),
        el('thead', {}, el('tr', {}, [G.port, G.width, G.net, ''].map((t, i) => el('th', { scope: 'col', text: t, ...(i === 3 ? { 'aria-label': G.actions } : {}) })))),
        el('tbody', {}, rows)),
      ...widths.map((w) => el('datalist', { id: `${listId}-${w}` }, nets.filter((n) => n.width === w).map((n) => el('option', { value: n.name })))),
      el('p.dge-hint', { text: G.connectTitle })];
  }

  controlsForm(c) {
    const G = STRINGS.designWs.graph;
    const cname = el('input', { type: 'text', 'aria-label': G.controlName, 'data-dge': 'ctl-name', size: 10, spellcheck: false });
    const cwidth = el('input', { type: 'number', min: 1, max: 32, value: 1, 'aria-label': G.controlWidth, 'data-dge': 'ctl-width', size: 3 });
    const outs = c.ports.filter((p) => p.dir === 'out');
    return [el('h4', { text: G.controls }),
      el('ul.dge-controls', {}, outs.map((p) => el('li', {}, el('code', { text: p.name }), el('span.dge-num', { text: ` (${p.width})` }),
        outs.length > 1 ? iconBtn('trash', G.removeControl(p.name), { 'data-dge': `ctl-remove-${p.name}`,
          onclick: () => this.edit({ type: 'remove-control', id: c.id, name: p.name }, G.controlRemoved(p.name), c.id) }) : null))),
      el('fieldset', {}, el('legend', { text: G.addControl }),
        el('div.dge-grid', {}, el('label', {}, el('span', { text: G.controlName }), cname), el('label', {}, el('span', { text: G.controlWidth }), cwidth)),
        el('div.dge-actions', {}, el('button', { type: 'button', text: G.addControl, title: G.addControlTitle, 'data-dge': 'ctl-add', onclick: () => {
          const n = cname.value.trim();
          this.edit({ type: 'add-control', id: c.id, name: n, width: Number(cwidth.value), net: n }, G.controlAdded(n), c.id);
        } })))];
  }

  /** Whether a component is in the editor's list (a problem about it can go there). */
  has(id) { return Boolean(this.g?.structure.components.some((c) => c.id === id)); }

  /** Select a component and move focus to its form (a problem's button). */
  locate(id) {
    this.select(id);
    this.tabs.select('props');
    this.centreOnSel(false);
    this.inspector.querySelector('[data-dge="rename-id"]')?.focus();
  }
}

/** The names in a wire's or stub's signal. */
function netsOf(node) {
  return (node.dataset.signal ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

function suggest(type, taken) {
  const stem = { mux: 'mux', register: 'reg', adder: 'add', constant: 'k', gate: 'g', slice: 's', comparator: 'cmp', bus: 'bus' }[type] ?? type;
  for (let k = 1; ; k++) if (!taken.has(`${stem}${k}`)) return `${stem}${k}`;
}

function bbox(geom) {
  const pts = [...geom.wires.flatMap((w) => w.points), ...geom.elements.map((e) => e.at)];
  if (!pts.length) return [0, 0, 0, 0];
  return [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
}

/** One parameter's input, labelled. */
function paramInput(spec, value, key) {
  const label = STRINGS.designWs.graph.paramNames[spec.key] ?? spec.key;
  let input;
  if (spec.kind === 'flag') input = el('input', { type: 'checkbox', checked: Boolean(value), 'data-param': spec.key, 'data-dge': key });
  else if (spec.kind === 'choice') input = el('select', { 'data-param': spec.key, 'data-dge': key }, spec.choices.map((c) => el('option', { value: c, text: c, selected: c === value })));
  else input = el('input', { type: 'number', value: String(value), min: spec.min, max: spec.max, step: 1, size: 4, 'data-param': spec.key, 'data-dge': key });
  return el(`label.dge-param${spec.kind === 'flag' ? '.dge-flag' : ''}`, {}, el('span', { text: label }), input);
}

/** The values of the parameter inputs in `box`, or an Error saying which is wrong. */
function readParams(specs, box) {
  const out = {};
  for (const s of specs) {
    const input = box.querySelector(`[data-param="${s.key}"]`);
    if (!input) continue;
    if (s.kind === 'flag') { out[s.key] = input.checked; continue; }
    if (s.kind === 'choice') { out[s.key] = input.value; continue; }
    const t = input.value.trim();
    const v = Number(t);
    const label = STRINGS.designWs.graph.paramNames[s.key] ?? s.key;
    const G = STRINGS.designWs.graph;
    if (!/^-?\d+$/.test(t)) return new Error(G.badParam(label, G.whole));
    if (s.min !== undefined && v < s.min) return new Error(G.badParam(label, G.atLeast(s.min)));
    if (s.max !== undefined && v > s.max) return new Error(G.badParam(label, G.atMost(s.max)));
    out[s.key] = v;
  }
  return out;
}
