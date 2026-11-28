// design-table-editor.js -- the table editor of the design workspace (Design Studio DS-2 step 4; WS-F-156 tier 1; contract v16 DRAFT,
// DesignKit.tables / edit / isaChoices): the design's tables as grids a student edits without HDL, with the keyboard and a screen
// reader (W-D5), and the instruction set as a list of checkboxes. One generic grid draws every table the kit describes; the editor
// reads no design and no form: it shows `model.tables()` (src/shell/design-workspace.js) and sends each change to `model.edit(op)`,
// which is one undoable step and runs the edited design (the shell's `onChange`).
//   - ARIA grid pattern: a table of role grid with row and column headers; one cell is the tab stop (roving tabindex); the arrow keys,
//     Home, End, Ctrl+Home and Ctrl+End move; Enter or F2 (or a double click) edits a cell, Enter saves it, Escape cancels, leaving
//     the cell saves it; Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z undo and redo outside a cell being edited.
//   - What is typed is checked as it is typed (only 0, 1 and x in a bit field, and its width); what the kit still refuses at saving
//     (a short bit string, a number out of range) is said and the cell stays in edit. What only the design check can say (a conflict
//     between rows, a duplicate opcode) is shown at the cell as a problem: aria-invalid and aria-describedby for an error, a mark
//     that is a character and a dashed border, not a colour, and a click on the problem in the panel's list moves focus there.
//   - Add, remove and move a row (a column in the main decoder), each a named button; a removal is undone with Undo.
//   - A field of kind `choice` (DS-3 step 4: a state of the controller; `field.choices`) is typed in a text input with the names offered as
//     suggestions (a datalist); the kit refuses any other name, and the cell stays in edit with the reason.
// Loaded with the panel (src/ui/design-workspace.js), on demand (WS-N-011); nothing here loads with the page. No design is held.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { el } from './dom.js';
import { STRINGS } from './strings.js';
import { infoButton } from './info-button.js';
import { markTags, tagNodes } from './design-fields.js';

/**
 * Where a validation problem is in the editable tables: {table, item, field} (`field` null: the whole row or column) or null for a
 * problem that names no cell. `tables` is DesignKit.tables(design); a problem's `row` is an item of a table whose items are rows,
 * its `column` of one whose items are columns.
 */
export function problemCell(problem, tables) {
  if (problem?.table === undefined) return null;
  const t = tables.find((x) => x.id === problem.table);
  if (!t) return null;
  const item = t.orientation === 'columns' ? problem.column : problem.row;
  if (!Number.isInteger(item) || item < 0 || item >= t.items.length) return null;
  return { table: t.id, item, field: typeof problem.field === 'string' && t.fields.some((f) => f.key === problem.field) ? problem.field : null };
}

const markKey = (table, item, field) => `${table}\u0000${item}\u0000${field ?? ''}`;
/** A problem about the instruction set as a whole (the kit gives it `field: 'isa'` and no table). */
const isIsaProblem = (p) => p?.field === 'isa' && p.table === undefined;

export class DesignTableEditor {
  constructor() {
    const ED = STRINGS.designWs.editor;
    this.model = null;
    this.tables = [];
    this.sections = new Map(); // table id -> {t, details, summary, tools, holder, msgs, help, helpKey, grid, cells: Map('item,f' -> element)}
    this.cursor = new Map(); // table id -> {item, f} (f -1: the item's header)
    this.want = null; // {table, item, f}: focus this cell once the table is drawn again
    this.editing = null; // {sec, td, input, item, f, field, original, done}
    this.status = el('p.dte-status', { role: 'status' });
    this.list = el('div.dte-tables');
    this.isaBoxes = new Map();
    this.isaSummary = el('summary', {});
    this.isaList = el('div.dte-isa-list', { role: 'group', 'aria-label': ED.isaTitle });
    // the keyboard note and the note on the instruction set are in the panel's "?" button (design-workspace.js)
    this.isa = el('details.dte-sec.dte-isa', {}, this.isaSummary, this.isaList);
    this.root = el('div.dte', { role: 'group', 'aria-label': ED.region, hidden: true },
      this.status, this.list, this.isa);
    this.map = null; // DesignKit.fields of the working design: the tags of the column headers (src/ui/design-fields.js)
    this.sel = { focus: null, hover: null }; // the cell or header in focus, the one under the pointer: what the strip of fields outlines
    this.onSelect = null;
    this.root.addEventListener('keydown', (e) => this.onKey(e));
    this.root.addEventListener('focusin', (e) => { this.onFocusIn(e); this.select('focus', this.selectionOf(e.target)); });
    this.root.addEventListener('focusout', (e) => { if (!this.root.contains(e.relatedTarget)) this.select('focus', null); });
    this.root.addEventListener('mouseover', (e) => { const s = this.selectionOf(e.target); this.select('hover', s?.field ? { ...s, item: null } : null); });
    this.root.addEventListener('mouseleave', () => this.select('hover', null));
    this.root.addEventListener('dblclick', (e) => { const c = e.target.closest?.('td[data-item]'); if (c) this.startEdit(c); });
  }

  /** Redraw from the model: the tables (kept: which are open, the cell each grid is at, focus in a grid) and the instruction set. */
  update(model) {
    this.model = model;
    this.root.hidden = !model.canEdit;
    if (!model.canEdit) return;
    if (this.editing) { this.editing.done = true; this.editing = null; } // a change from elsewhere (undo, a file): the cell being edited is drawn again
    this.tables = model.tables();
    this.map = model.fields?.() ?? null;
    const marks = new Map();
    for (const p of model.problems) {
      const c = problemCell(p, this.tables);
      if (c) { const k = markKey(c.table, c.item, c.field); marks.set(k, [...(marks.get(k) ?? []), p]); }
    }
    const ids = new Set(this.tables.map((t) => t.id));
    for (const id of [...this.sections.keys()]) if (!ids.has(id)) { this.sections.get(id).details.remove(); this.sections.delete(id); this.cursor.delete(id); }
    const order = [];
    for (const t of this.tables) {
      const sec = this.sections.get(t.id) ?? this.makeSection(t);
      sec.t = t;
      this.drawSection(sec, marks);
      order.push(sec.details);
    }
    if (order.some((d, i) => this.list.children[i] !== d) || this.list.children.length !== order.length) this.list.replaceChildren(...order);
    this.drawIsa(model);
  }

  /** Whether a problem points at something this editor can move focus to. */
  canLocate(problem) {
    return Boolean(problemCell(problem, this.tables)) || (isIsaProblem(problem) && this.isaBoxes.size > 0);
  }

  /** Move focus to the cell (or the row or column header, or the instruction set) that a problem is about. @returns {boolean} whether it could */
  focusProblem(problem) {
    if (isIsaProblem(problem) && this.isaBoxes.size) {
      this.isa.open = true;
      [...this.isaBoxes.values()][0].focus();
      return true;
    }
    const c = problemCell(problem, this.tables);
    const sec = c && this.sections.get(c.table);
    if (!sec) return false;
    sec.details.open = true;
    const fi = c.field === null ? -1 : sec.t.fields.findIndex((f) => f.key === c.field);
    this.moveTo(sec, c.item, fi, true);
    return true;
  }

  /**
   * Open table `table` and move focus into it: to the field `field` (its key; a control signal's column) in the item the cursor is in,
   * the field's header marked for a moment; with no field, to the cell the cursor is in. @returns {boolean} whether there is such a table
   * and field (the datapath editor's double-click on a wire or a decoder)
   */
  focusField(table, field = null) {
    const sec = this.sections.get(table);
    if (!sec) return false;
    const fi = field === null ? null : sec.t.fields.findIndex((f) => f.key === field);
    if (fi === -1) return false;
    sec.details.open = true;
    const cur = this.clamp(sec.t);
    this.moveTo(sec, cur.item, fi ?? cur.f, true);
    if (fi === null) { sec.summary.scrollIntoView?.({ block: 'nearest' }); return true; }
    const th = sec.grid?.querySelector(`[data-fh="${fi}"]`);
    clearTimeout(this.hitTimer);
    for (const n of this.root.querySelectorAll('.dte-hit')) n.classList.remove('dte-hit');
    th?.classList.add('dte-hit');
    this.hitTimer = setTimeout(() => th?.classList.remove('dte-hit'), 2000);
    this.say(STRINGS.designWs.editor.fieldShown(sec.t.fields[fi].label, sec.t.title));
    return true;
  }

  /** Say something to a screen reader and to the eye (the status line of the editor). */
  say(text) {
    this.status.textContent = this.status.textContent === text ? `${text} ` : text;
  }

  // --- tables --------------------------------------------------------------------------------------------------------------
  makeSection(t) {
    const ED = STRINGS.designWs.editor;
    const unit = ED.units[t.orientation];
    const sec = { t, cells: new Map(), grid: null };
    const act = (label, title, onclick) => el('button', { type: 'button', text: label, title, onclick });
    sec.tools = {
      add: act(ED.add(unit), ED.addTitle(unit), () => this.change(sec, 'add')),
      remove: act(ED.remove(unit), ED.removeTitle(unit), () => this.change(sec, 'remove')),
      back: act(ED.moveBack(unit), ED.moveTitle(unit), () => this.change(sec, 'back')),
      forward: act(ED.moveForward(unit), ED.moveTitle(unit), () => this.change(sec, 'forward')),
    };
    sec.summary = el('summary', {});
    // the table's note and its field notes are behind one "?" button at the end of the toolbar (not in the summary: no interactive
    // content there); drawn again only when the text changes, so that an open pop-up stays open
    sec.bar = el('div.dte-tools', { role: 'group', 'aria-label': ED.toolbar(t.title) }, ...Object.values(sec.tools));
    sec.help = null;
    sec.helpKey = '';
    sec.holder = el('div.dte-scroll', {});
    sec.msgs = el('div.dte-msgs', { hidden: true });
    sec.details = el('details.dte-sec', { 'data-table': t.id }, sec.summary, sec.bar, sec.holder, sec.msgs);
    this.sections.set(t.id, sec);
    return sec;
  }

  drawSection(sec, marks) {
    const ED = STRINGS.designWs.editor;
    const t = sec.t;
    const doc = this.root.ownerDocument;
    const cols = t.orientation === 'columns';
    const unit = ED.units[t.orientation];
    const F = t.fields.length;
    const N = t.items.length;
    const focused = doc.activeElement;
    const hadFocus = Boolean(focused && sec.holder.contains(focused));
    const cur = this.clamp(t);
    sec.summary.textContent = ED.tableCount(t.title, N, unit);
    const help = [...(t.note ? [t.note] : []), ...t.fields.filter((f) => f.note).map((f) => `${f.label}: ${f.note}`)];
    const helpKey = JSON.stringify(help);
    if (helpKey !== sec.helpKey) {
      sec.helpKey = helpKey;
      sec.help?.remove();
      sec.help = help.length ? infoButton(help, ED.tableHelp(t.title), { glyph: '?' }) : null;
      if (sec.help) sec.bar.append(sec.help);
    }
    const tooled = Boolean(t.canAdd || t.canRemove || t.canMove) && !t.locked?.length;
    for (const b of Object.values(sec.tools)) b.hidden = !tooled;
    // DS-5 step 3 (WS-F-157): a table that only components running their own RTL read is shown, not edited, and says why
    if (t.locked?.length) {
      if (!sec.lock) { sec.lock = el('p.dte-locked', {}); sec.details.insertBefore(sec.lock, sec.holder); }
      sec.lock.textContent = ED.lockedBySource(t.locked);
    } else { sec.lock?.remove(); sec.lock = null; }
    sec.bar.hidden = !tooled && !sec.help;
    const stranded = this.syncTools(sec, cur.item, focused);

    // the problems of this table: a message for each, referred to by aria-describedby from its cell
    const msgs = [];
    let n = 0;
    const mark = (node, ps, header) => {
      if (!ps.length) return;
      const ids = ps.map((p) => {
        const id = `dte-${t.id}-m${n++}`;
        msgs.push(el('span', { id, text: `${p.severity === 'error' ? STRINGS.designWs.error : STRINGS.designWs.warning}: ${p.message}` }));
        return id;
      });
      const error = ps.some((p) => p.severity === 'error');
      node.classList.add('dte-bad', error ? 'dte-err' : 'dte-warn');
      node.setAttribute('aria-describedby', ids.join(' '));
      if (error && !header) node.setAttribute('aria-invalid', 'true');
      node.prepend(el('span.dte-flag', { 'aria-hidden': 'true', text: error ? '!' : '?' }));
    };
    sec.cells.clear();
    const reg = (node, item, fi) => { node.dataset.item = String(item); node.dataset.f = String(fi); node.tabIndex = -1; sec.cells.set(`${item},${fi}`, node); return node; };
    const itemHead = (i) => {
      const it = t.items[i];
      const th = reg(el('th.dte-item', { scope: cols ? 'col' : 'row' }, el('span.dte-idx', { text: String(i) }), it.label ? ` ${it.label}` : ''), i, -1);
      mark(th, marks.get(markKey(t.id, i, null)) ?? [], true);
      return th;
    };
    const cell = (i, fi) => {
      const f = t.fields[fi];
      const td = reg(el(`td.dte-cell.dte-k-${f.kind}`, {}, el('span.dte-val', { text: t.items[i].cells[f.key] ?? '' })), i, fi);
      mark(td, marks.get(markKey(t.id, i, f.key)) ?? [], false);
      return td;
    };
    // a header whose column reads instruction bits (the kit's fields) carries tags and is described by the sentence (step 4b)
    const fieldHead = (fi) => {
      const f = t.fields[fi];
      const m = this.map?.columns[t.id]?.[f.key];
      const th = el('th.dte-field', { scope: cols ? 'row' : 'col', tabindex: '-1', 'data-fh': String(fi) }, f.label, m ? [' ', tagNodes(m)] : null);
      if (m) {
        const id = `dte-${t.id}-f${fi}`;
        msgs.push(el('span', { id, text: markTags(m).desc }));
        th.setAttribute('aria-describedby', id);
      }
      return th;
    };
    const range = (k) => Array.from({ length: k }, (_, i) => i);
    const corner = el('th.dte-corner', { scope: 'col', text: ED.corner[t.orientation] });
    let head;
    let body;
    if (cols) {
      head = el('tr', {}, corner, ...range(N).map(itemHead));
      body = range(F).map((fi) => el('tr', {}, fieldHead(fi), ...range(N).map((i) => cell(i, fi))));
    } else {
      head = el('tr', {}, corner, ...range(F).map(fieldHead));
      body = range(N).map((i) => el('tr', {}, itemHead(i), ...range(F).map((fi) => cell(i, fi))));
    }
    const grid = el('table.dte-table', { role: 'grid', 'aria-label': t.title }, el('thead', {}, head), el('tbody', {}, ...body));
    sec.grid = grid;
    sec.holder.replaceChildren(grid);
    sec.msgs.replaceChildren(...msgs);
    this.rove(sec, cur.item, cur.f);
    const w = this.want;
    if (w && w.table === t.id) { this.want = null; this.moveTo(sec, w.item, w.f, true); } else if (hadFocus || stranded) this.rove(sec, cur.item, cur.f, true);
  }

  /**
   * The toolbar acts on the item the cursor is in: Remove needs two items, Move up or left an item before it, Move down or right one
   * after it. @returns {boolean} whether `focused` was one of the buttons that is now disabled (its focus must go to the grid)
   */
  syncTools(sec, item, focused = null) {
    const t = sec.t;
    const N = t.items.length;
    const states = { add: !t.canAdd, remove: !t.canRemove || N <= 1, back: !t.canMove || item <= 0, forward: !t.canMove || item >= N - 1 };
    const stranded = Object.entries(states).some(([k, off]) => off && focused === sec.tools[k]);
    for (const [k, off] of Object.entries(states)) sec.tools[k].disabled = off;
    return stranded;
  }

  /** The cursor of a table, within it. */
  clamp(t) {
    const c = this.cursor.get(t.id) ?? { item: 0, f: 0 };
    const out = { item: Math.max(0, Math.min(t.items.length - 1, c.item)), f: Math.max(-1, Math.min(t.fields.length - 1, c.f)) };
    this.cursor.set(t.id, out);
    return out;
  }

  /** Make (item, f) the cell that is the tab stop of the grid, and focus it. */
  rove(sec, item, f, focus = false) {
    const prev = sec.cells.get(sec.rovingKey);
    if (prev) prev.tabIndex = -1;
    const node = sec.cells.get(`${item},${f}`);
    if (!node) return;
    node.tabIndex = 0;
    sec.rovingKey = `${item},${f}`;
    this.cursor.set(sec.t.id, { item, f });
    this.syncTools(sec, item);
    if (focus) node.focus();
  }

  moveTo(sec, item, f, focus) {
    this.rove(sec, item, f, focus);
    if (focus) sec.cells.get(`${item},${f}`)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  /** A toolbar action on the item the cursor is in. */
  change(sec, what) {
    const ED = STRINGS.designWs.editor;
    const t = sec.t;
    const unit = ED.units[t.orientation];
    const { item, f } = this.cursor.get(t.id) ?? { item: 0, f: 0 };
    let op;
    let after = { table: t.id, item, f: Math.max(f, 0) };
    let said;
    if (what === 'add') { // after the item the cursor is in; in an empty table (an exercise may start from one) the first
      const at = t.items.length ? Math.min(item + 1, t.items.length) : 0;
      op = { type: 'add', table: t.id, at }; after = { table: t.id, item: at, f: 0 }; said = ED.added(unit, at);
    }
    else if (what === 'remove') { op = { type: 'remove', table: t.id, item }; after = { table: t.id, item: Math.min(item, t.items.length - 2), f: Math.max(f, 0) }; said = ED.removed(unit, item); }
    else {
      const to = what === 'back' ? item - 1 : item + 1;
      op = { type: 'move', table: t.id, item, to };
      said = ED.moved(unit, item, to);
      this.cursor.set(t.id, { item: to, f }); // the buttons stay where they are: only the cursor follows the item
      after = null;
    }
    this.want = after;
    const r = this.model.edit(op);
    this.want = null;
    if (!r.ok) { this.cursor.set(t.id, { item, f }); this.say(r.message); return; }
    this.say(said);
  }

  /** What a node of a grid is: {table, item (null for a field header), field (null for an item header), label}, or null. */
  selectionOf(node) {
    const c = node?.closest?.('[data-item], [data-fh]');
    const sec = c && this.sections.get(c.closest('details')?.dataset.table);
    if (!sec) return null;
    const f = sec.t.fields[Number(c.dataset.fh ?? c.dataset.f)];
    return { table: sec.t.id, item: c.dataset.item === undefined ? null : Number(c.dataset.item), field: f?.key ?? null, label: f?.label ?? null };
  }

  /**
   * Flash the titles (the `summary`, whether the table is open or not: it is not expanded) of the tables `ids`, and the chips of their headers that
   * read bits of field `f` ({hi, lo, role}), for 1.2 s, in the field's colour with a 3 px outline; a later flash replaces this one. The first title
   * is scrolled into view if it is outside the pane (`nearest`; not smoothly where the student asks for reduced motion). Returns the titles.
   */
  flash(ids, f) {
    clearTimeout(this.flashTimer);
    for (const n of this.root.querySelectorAll('.dfs-flash')) n.classList.remove('dfs-flash');
    const hit = [];
    const titles = [];
    for (const t of this.tables) {
      const sec = this.sections.get(t.id);
      if (!ids.includes(t.id) || !sec) continue;
      titles.push(t.title);
      hit.push(sec.summary, ...[...sec.details.querySelectorAll('.dte-ftag[data-r]')].filter((c) => c.dataset.r.split(' ').some((r) => {
        const [hi, lo] = r.split(':').map(Number);
        return hi >= f.lo && lo <= f.hi;
      })));
    }
    void this.root.offsetWidth; // the animation starts again for an element that is flashed twice
    for (const n of hit) { n.style.setProperty('--flash', `var(--f-${f.role}-line)`); n.classList.add('dfs-flash'); }
    hit[0]?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    this.flashTimer = setTimeout(() => hit.forEach((n) => n.classList.remove('dfs-flash')), 1200);
    return titles;
  }

  select(which, s) {
    if (JSON.stringify(this.sel[which]) === JSON.stringify(s)) return;
    this.sel = { ...this.sel, [which]: s };
    this.onSelect?.(this.sel);
  }

  // --- keyboard and editing --------------------------------------------------------------------------------------------------
  onFocusIn(e) {
    const c = e.target.closest?.('[data-item]');
    const sec = c && this.sections.get(c.closest('details')?.dataset.table);
    if (!sec || this.editing?.input === e.target) return;
    this.rove(sec, Number(c.dataset.item), Number(c.dataset.f));
  }

  onKey(e) {
    if (e.target.closest?.('.dte-input')) return; // the input handles its own keys
    const c = e.target.closest?.('[data-item]');
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.altKey && (e.key === 'z' || e.key === 'Z' || e.key === 'y' || e.key === 'Y') && this.model && !e.target.closest?.('input, textarea')) {
      e.preventDefault();
      e.stopPropagation();
      const redo = e.key === 'y' || e.key === 'Y' || e.shiftKey;
      if (redo ? this.model.redo() : this.model.undo()) this.say(redo ? STRINGS.designWs.editor.redone : STRINGS.designWs.editor.undone);
      return;
    }
    const sec = c && this.sections.get(c.closest('details')?.dataset.table);
    if (!sec || e.altKey) return;
    const t = sec.t;
    const cols = t.orientation === 'columns';
    const item = Number(c.dataset.item);
    const f = Number(c.dataset.f);
    // grid coordinates: the item runs down in a table of rows and across in one of columns; the header is at -1 on the field axis
    const g = cols ? { r: f, c: item } : { r: item, c: f };
    const lim = cols ? { rMin: -1, rMax: t.fields.length - 1, cMin: 0, cMax: t.items.length - 1 } : { rMin: 0, rMax: t.items.length - 1, cMin: -1, cMax: t.fields.length - 1 };
    const to = (r, k) => {
      const rr = Math.max(lim.rMin, Math.min(lim.rMax, r));
      const kk = Math.max(lim.cMin, Math.min(lim.cMax, k));
      e.preventDefault();
      e.stopPropagation();
      this.moveTo(sec, cols ? kk : rr, cols ? rr : kk, true);
    };
    switch (e.key) {
      case 'ArrowRight': to(g.r, g.c + 1); break;
      case 'ArrowLeft': to(g.r, g.c - 1); break;
      case 'ArrowDown': to(g.r + 1, g.c); break;
      case 'ArrowUp': to(g.r - 1, g.c); break;
      case 'Home': if (e.ctrlKey || e.metaKey) to(lim.rMin, lim.cMin); else to(g.r, lim.cMin); break;
      case 'End': if (e.ctrlKey || e.metaKey) to(lim.rMax, lim.cMax); else to(g.r, lim.cMax); break;
      case 'Enter': case 'F2':
        if (c.tagName === 'TD') { e.preventDefault(); e.stopPropagation(); this.startEdit(c); }
        break;
      default:
    }
  }

  /** Edit a cell: its text becomes an input that checks what is typed; Enter saves, Escape cancels, leaving it saves. */
  startEdit(td) {
    const ED = STRINGS.designWs.editor;
    if (this.editing || !this.model) return;
    const sec = this.sections.get(td.closest('details')?.dataset.table);
    const item = Number(td.dataset.item);
    const fi = Number(td.dataset.f);
    const field = sec?.t.fields[fi];
    if (!field || fi < 0) return;
    const t = sec.t;
    if (t.locked?.length) { this.say(ED.lockedBySource(t.locked)); return; } // DS-5 step 3: read only by components that run their own RTL
    const original = t.items[item].cells[field.key] ?? '';
    const itemName = ED.itemName(ED.units[t.orientation], item, t.items[item].label);
    // a field of kind `choice` (a state of the controller) is typed with the names offered as suggestions; the kit refuses any other name
    const listId = field.kind === 'choice' ? `dte-choices-${t.id}-${field.key}`.replace(/[^\w-]/g, '_') : null;
    const input = el('input.dte-input', { type: 'text', value: original, spellcheck: 'false', autocomplete: 'off', ...(listId ? { list: listId } : {}),
      'aria-label': ED.editLabel(field.label, itemName), ...(field.kind === 'bits' ? { maxlength: String(field.width), size: String(Math.max(field.width, 2)) } : { size: '12' }) });
    const choices = listId ? el('datalist', { id: listId }, ...(field.choices ?? []).map((c) => el('option', { value: c }))) : null;
    const e = { sec, td, input, item, f: fi, field, original, done: false, itemName, tabindex: td.getAttribute('tabindex'), flag: td.querySelector('.dte-flag') };
    this.editing = e;
    td.removeAttribute('tabindex'); // the input is the widget while the cell is edited (a focusable cell around it is a target it obscures)
    const valid = field.kind === 'bits' ? (field.allowX ? /[^01x]/g : /[^01]/g) : field.kind === 'number' ? /[^0-9a-fxA-FX]/g : null;
    input.addEventListener('input', () => {
      if (!valid) return;
      const v = field.kind === 'bits' ? input.value.toLowerCase() : input.value;
      const clean = v.replace(valid, '');
      if (clean !== input.value) { input.value = clean; this.say(ED.bitsOnly(Boolean(field.allowX))); }
    });
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); this.commit(e, true); }
      else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); this.finish(e, true); }
      else if (!(ev.ctrlKey || ev.metaKey) || ev.key === 'a') ev.stopPropagation();
    });
    input.addEventListener('blur', () => { if (!e.done && this.editing === e) this.commit(e, false); });
    td.replaceChildren(input, ...(choices ? [choices] : []));
    this.say(ED.editing(field.label));
    input.focus();
    input.select();
  }

  /** Leave edit mode, the cell as it was drawn; focus returns to the cell if asked. */
  finish(e, focus) {
    if (e.done) return;
    e.done = true;
    if (this.editing === e) this.editing = null;
    const { sec, item, f, original } = e;
    e.td.replaceChildren(...(e.flag ? [e.flag] : []), el('span.dte-val', { text: original }));
    if (e.tabindex !== null) e.td.setAttribute('tabindex', e.tabindex);
    if (focus) this.rove(sec, item, f, true);
  }

  /** Save the input's text as one edit. Enter that the kit refuses stays in edit with the reason; leaving the cell with one cancels. */
  commit(e, viaEnter) {
    const ED = STRINGS.designWs.editor;
    const value = e.input.value;
    if (value === e.original) { this.finish(e, viaEnter); return; }
    e.done = true; // the redraw that follows a saved edit removes the input: its blur is not a second save
    this.editing = null;
    const r = this.model.edit({ type: 'set', table: e.sec.t.id, item: e.item, field: e.field.key, value });
    if (!r.ok) {
      e.done = false;
      this.say(r.message);
      if (viaEnter) {
        this.editing = e;
        e.input.setAttribute('aria-invalid', 'true');
        e.input.focus();
        return;
      }
      this.finish(e, false);
      return;
    }
    this.say(ED.saved(e.field.label, e.itemName, value));
  }

  // --- the instruction set -----------------------------------------------------------------------------------------------------
  drawIsa(model) {
    const ED = STRINGS.designWs.editor;
    const declared = Array.isArray(model.design?.hardware?.isa) ? model.design.hardware.isa.filter((m) => typeof m === 'string') : [];
    const choices = model.isaChoices();
    this.isa.hidden = choices.length === 0;
    if (!choices.length) return;
    const all = [...new Set([...choices, ...declared])].sort();
    if (all.length !== this.isaBoxes.size || all.some((m) => !this.isaBoxes.has(m))) {
      this.isaBoxes.clear();
      this.isaList.replaceChildren(...all.map((m) => {
        const box = el('input', { type: 'checkbox', value: m, onchange: () => this.toggleIsa(m, box) });
        this.isaBoxes.set(m, box);
        return el('label.dte-isa-item', {}, box, ' ', el('code', { text: m }));
      }));
    }
    const on = new Set(declared);
    for (const [m, box] of this.isaBoxes) box.checked = on.has(m);
    this.isaSummary.textContent = ED.isaCount(on.size);
  }

  toggleIsa(m, box) {
    const ED = STRINGS.designWs.editor;
    const next = [...this.isaBoxes].filter(([, b]) => b.checked).map(([k]) => k);
    const r = this.model.edit({ type: 'isa', isa: next });
    if (!r.ok) { box.checked = !box.checked; this.say(r.message); return; }
    this.say(ED.isaToggled(m, box.checked));
  }
}
