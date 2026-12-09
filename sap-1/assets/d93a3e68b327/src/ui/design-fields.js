// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { el } from './dom.js';
import { STRINGS } from './strings.js';
import { infoButton } from './info-button.js';
export function markTags(mark) {
 const L = STRINGS.designWs.fields;
 const bits = mark.bits.map((b) => L.tagBits(b.name, L.bit(b.hi, b.lo), b.stage));
 const derived = mark.derived.map((d) => L.tagDerived(d.names, d.unit, d.stage));
 const named = new Map();
 for (const b of mark.bits) named.set(b.name, { role: b.role, text: b.name, ranges: [...(named.get(b.name)?.ranges ?? []), `${b.hi}:${b.lo}`] });
 return {
 chips: [...named.values(), ...mark.derived.map((d) => ({ role: null, text: d.names.join(', ') }))],
 desc: [bits.length ? L.reads(bits.join(', ')) : '', derived.length ? L.derives(derived.join('; ')) : ''].filter(Boolean).join(' '),
 text: [...bits, ...derived].join('; '),
 };
}
export const tagNodes = (mark) => el('span.dte-ftags', { 'aria-hidden': 'true' }, ...markTags(mark).chips.map((c) => el('span.dte-ftag', { 'data-role': c.role ?? 'derived', 'data-r': c.ranges?.join(' '), text: c.text })));
export const readers = (map, hi, lo) => Object.entries(map.columns).filter(([, cols]) => Object.values(cols).some((m) => m.bits.some((b) => b.hi >= lo && b.lo <= hi))).map(([id]) => id);
export class DesignFieldStrip {
 constructor() {
 const L = STRINGS.designWs.fields;
 this.map = null;
 this.sel = { focus: null, hover: null };
 this.items = [];
 this.onFlash = null;
 this.fmt = el('span.dfs-fmt', {});
 this.now = el('p.dfs-now', {});
 this.list = el('ol.dfs-bits', { 'aria-label': L.list });
 this.live = el('p.sr-only.dfs-live', { role: 'status', 'aria-live': 'polite' });
 this.root = el('section.dws-fields', { 'aria-label': L.region, hidden: true },
 el('details', { open: true }, el('summary', {}, L.region, ' ', this.fmt), infoButton(L.help, L.helpLabel, { glyph: '?' }), this.now, this.list), this.live);
 }
 update(map, sel = this.sel) {
 this.map = map;
 this.root.hidden = !map;
 this.show(sel);
 }
 activate(f) {
 const L = STRINGS.designWs.fields;
 const ids = readers(this.map, f.hi, f.lo);
 const titles = this.onFlash?.(ids, f) ?? [];
 const text = L.readBy(`${f.name} ${L.bit(f.hi, f.lo)}`, titles);
 this.live.textContent = this.live.textContent === text ? `${text} ` : text;
 }
 show(sel = this.sel) {
 this.sel = sel;
 const m = this.map;
 if (!m) return;
 const L = STRINGS.designWs.fields;
 const fo = sel.focus;
 const row = fo && fo.item !== null ? m.row(fo.table, fo.item) : null;
 const fmt = m.formats.find((f) => f.id === row?.format) ?? m.formats.find((f) => f.id === m.base);
 const target = sel.hover ?? (fo?.field ? fo : null);
 const mark = target ? m.columns[target.table]?.[target.field] : null;
 this.fmt.textContent = L.format(fmt.id);
 this.now.textContent = mark ? L.now(target.label, markTags(mark).text) : '';
 this.fields = fmt.fields;
 while (this.items.length < fmt.fields.length) {
 const i = this.items.length;
 const name = el('span.dfs-name', {});
 const rng = el('span.dfs-rng', {});
 const box = el('span.dfs-box', {});
 const sr = el('span.sr-only', {});
 const btn = el('button.dfs-btn', { type: 'button', onclick: () => this.activate(this.fields[i]) }, name, ' ', rng, ' ', box, ' ', sr);
 const li = el('li.dfs-f', {}, btn);
 this.items.push({ sr, name, rng, box, li });
 this.list.append(li);
 }
 this.items.length = fmt.fields.length;
 while (this.list.children.length > this.items.length) this.list.lastChild.remove();
 this.items.forEach(({ sr, name, rng, box, li }, i) => {
 const f = fmt.fields[i];
 li.dataset.role = f.role;
 li.style.setProperty('--n', String(f.hi - f.lo + 1));
 name.textContent = f.name;
 rng.textContent = L.bit(f.hi, f.lo);
 const hit = Boolean(mark?.bits.some((b) => b.hi >= f.lo && b.lo <= f.hi));
 let pattern = '';
 for (let k = f.hi; k >= f.lo; k--) pattern += row?.bits[k] ?? (row ? '·' : '');
 const shown = /[01x]/.test(pattern) ? pattern : '';
 li.toggleAttribute('data-hit', hit);
 box.textContent = shown;
 const n = readers(m, f.hi, f.lo).length;
 sr.textContent = `${hit ? `(${L.read}) ` : ''}${L.readByCount(n)}`;
 });
 }
}
