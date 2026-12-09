// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { el } from './dom.js';
import { STRINGS } from './strings.js';
import { infoButton } from './info-button.js';
import { markTags, tagNodes } from './design-fields.js';
export function problemCell(problem, tables) {
 if (problem?.table === undefined) return null;
 const t = tables.find((x) => x.id === problem.table);
 if (!t) return null;
 const item = t.orientation === 'columns' ? problem.column : problem.row;
 if (!Number.isInteger(item) || item < 0 || item >= t.items.length) return null;
 return { table: t.id, item, field: typeof problem.field === 'string' && t.fields.some((f) => f.key === problem.field) ? problem.field : null };
}
const markKey = (table, item, field) => `${table}\u0000${item}\u0000${field ?? ''}`;
const isIsaProblem = (p) => p?.field === 'isa' && p.table === undefined;
export class DesignTableEditor {
 constructor() {
 const ED = STRINGS.designWs.editor;
 this.model = null;
 this.tables = [];
 this.sections = new Map();
 this.cursor = new Map();
 this.want = null;
 this.editing = null;
 this.status = el('p.dte-status', { role: 'status' });
 this.list = el('div.dte-tables');
 this.isaBoxes = new Map();
 this.isaSummary = el('summary', {});
 this.isaList = el('div.dte-isa-list', { role: 'group', 'aria-label': ED.isaTitle });
 this.isa = el('details.dte-sec.dte-isa', {}, this.isaSummary, this.isaList);
 this.root = el('div.dte', { role: 'group', 'aria-label': ED.region, hidden: true },
 this.status, this.list, this.isa);
 this.map = null;
 this.sel = { focus: null, hover: null };
 this.onSelect = null;
 this.root.addEventListener('keydown', (e) => this.onKey(e));
 this.root.addEventListener('focusin', (e) => { this.onFocusIn(e); this.select('focus', this.selectionOf(e.target)); });
 this.root.addEventListener('focusout', (e) => { if (!this.root.contains(e.relatedTarget)) this.select('focus', null); });
 this.root.addEventListener('mouseover', (e) => { const s = this.selectionOf(e.target); this.select('hover', s?.field ? { ...s, item: null } : null); });
 this.root.addEventListener('mouseleave', () => this.select('hover', null));
 this.root.addEventListener('dblclick', (e) => { const c = e.target.closest?.('td[data-item]'); if (c) this.startEdit(c); });
 }
 update(model) {
 this.model = model;
 this.root.hidden = !model.canEdit;
 if (!model.canEdit) return;
 if (this.editing) { this.editing.done = true; this.editing = null; }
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
 canLocate(problem) {
 return Boolean(problemCell(problem, this.tables)) || (isIsaProblem(problem) && this.isaBoxes.size > 0);
 }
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
 say(text) {
 this.status.textContent = this.status.textContent === text ? `${text} ` : text;
 }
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
 if (t.locked?.length) {
 if (!sec.lock) { sec.lock = el('p.dte-locked', {}); sec.details.insertBefore(sec.lock, sec.holder); }
 sec.lock.textContent = ED.lockedBySource(t.locked);
 } else { sec.lock?.remove(); sec.lock = null; }
 sec.bar.hidden = !tooled && !sec.help;
 const stranded = this.syncTools(sec, cur.item, focused);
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
 syncTools(sec, item, focused = null) {
 const t = sec.t;
 const N = t.items.length;
 const states = { add: !t.canAdd, remove: !t.canRemove || N <= 1, back: !t.canMove || item <= 0, forward: !t.canMove || item >= N - 1 };
 const stranded = Object.entries(states).some(([k, off]) => off && focused === sec.tools[k]);
 for (const [k, off] of Object.entries(states)) sec.tools[k].disabled = off;
 return stranded;
 }
 clamp(t) {
 const c = this.cursor.get(t.id) ?? { item: 0, f: 0 };
 const out = { item: Math.max(0, Math.min(t.items.length - 1, c.item)), f: Math.max(-1, Math.min(t.fields.length - 1, c.f)) };
 this.cursor.set(t.id, out);
 return out;
 }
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
 change(sec, what) {
 const ED = STRINGS.designWs.editor;
 const t = sec.t;
 const unit = ED.units[t.orientation];
 const { item, f } = this.cursor.get(t.id) ?? { item: 0, f: 0 };
 let op;
 let after = { table: t.id, item, f: Math.max(f, 0) };
 let said;
 if (what === 'add') {
 const at = t.items.length ? Math.min(item + 1, t.items.length) : 0;
 op = { type: 'add', table: t.id, at }; after = { table: t.id, item: at, f: 0 }; said = ED.added(unit, at);
 }
 else if (what === 'remove') { op = { type: 'remove', table: t.id, item }; after = { table: t.id, item: Math.min(item, t.items.length - 2), f: Math.max(f, 0) }; said = ED.removed(unit, item); }
 else {
 const to = what === 'back' ? item - 1 : item + 1;
 op = { type: 'move', table: t.id, item, to };
 said = ED.moved(unit, item, to);
 this.cursor.set(t.id, { item: to, f });
 after = null;
 }
 this.want = after;
 const r = this.model.edit(op);
 this.want = null;
 if (!r.ok) { this.cursor.set(t.id, { item, f }); this.say(r.message); return; }
 this.say(said);
 }
 selectionOf(node) {
 const c = node?.closest?.('[data-item], [data-fh]');
 const sec = c && this.sections.get(c.closest('details')?.dataset.table);
 if (!sec) return null;
 const f = sec.t.fields[Number(c.dataset.fh ?? c.dataset.f)];
 return { table: sec.t.id, item: c.dataset.item === undefined ? null : Number(c.dataset.item), field: f?.key ?? null, label: f?.label ?? null };
 }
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
 void this.root.offsetWidth;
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
 onFocusIn(e) {
 const c = e.target.closest?.('[data-item]');
 const sec = c && this.sections.get(c.closest('details')?.dataset.table);
 if (!sec || this.editing?.input === e.target) return;
 this.rove(sec, Number(c.dataset.item), Number(c.dataset.f));
 }
 onKey(e) {
 if (e.target.closest?.('.dte-input')) return;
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
 startEdit(td) {
 const ED = STRINGS.designWs.editor;
 if (this.editing || !this.model) return;
 const sec = this.sections.get(td.closest('details')?.dataset.table);
 const item = Number(td.dataset.item);
 const fi = Number(td.dataset.f);
 const field = sec?.t.fields[fi];
 if (!field || fi < 0) return;
 const t = sec.t;
 if (t.locked?.length) { this.say(ED.lockedBySource(t.locked)); return; }
 const original = t.items[item].cells[field.key] ?? '';
 const itemName = ED.itemName(ED.units[t.orientation], item, t.items[item].label);
 const listId = field.kind === 'choice' ? `dte-choices-${t.id}-${field.key}`.replace(/[^\w-]/g, '_') : null;
 const input = el('input.dte-input', { type: 'text', value: original, spellcheck: 'false', autocomplete: 'off', ...(listId ? { list: listId } : {}),
 'aria-label': ED.editLabel(field.label, itemName), ...(field.kind === 'bits' ? { maxlength: String(field.width), size: String(Math.max(field.width, 2)) } : { size: '12' }) });
 const choices = listId ? el('datalist', { id: listId }, ...(field.choices ?? []).map((c) => el('option', { value: c }))) : null;
 const e = { sec, td, input, item, f: fi, field, original, done: false, itemName, tabindex: td.getAttribute('tabindex'), flag: td.querySelector('.dte-flag') };
 this.editing = e;
 td.removeAttribute('tabindex');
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
 finish(e, focus) {
 if (e.done) return;
 e.done = true;
 if (this.editing === e) this.editing = null;
 const { sec, item, f, original } = e;
 e.td.replaceChildren(...(e.flag ? [e.flag] : []), el('span.dte-val', { text: original }));
 if (e.tabindex !== null) e.td.setAttribute('tabindex', e.tabindex);
 if (focus) this.rove(sec, item, f, true);
 }
 commit(e, viaEnter) {
 const ED = STRINGS.designWs.editor;
 const value = e.input.value;
 if (value === e.original) { this.finish(e, viaEnter); return; }
 e.done = true;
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
