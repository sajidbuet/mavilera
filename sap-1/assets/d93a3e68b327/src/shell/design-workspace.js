// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
export const DESIGN_EXTENSION = '.design.json';
export const UNDO_LIMIT = 100;
export const workingKey = (entry) => `pips.design.working.${entry.id}`;
export const switchKey = (entry) => `pips.design.workspace.${entry.id}`;
export const previousKey = (entry) => `pips.design.previous.${entry.id}`;
export function isDesignFile(designs, json) {
 const f = json?.format;
 return typeof f === 'string' && (f === designs.fileKind || f.startsWith(`${designs.fileKind}/`));
}
export class DesignWorkspace {
 constructor(entry, kit, base, storage, fileKind) {
 this.entry = entry;
 this.fileKind = fileKind;
 this.kit = kit;
 this.base = base;
 this.baseText = kit.serialise(base);
 this.storage = storage;
 this.design = base;
 this.problems = kit.validate(base);
 this.previous = null;
 this.past = [];
 this.future = [];
 this.onChange = null;
 }
 static async create(entry, { storage, fileKind }) {
 const kit = await entry.load();
 const ws = new DesignWorkspace(entry, kit, await kit.shipped(), storage, fileKind);
 const kept = storage.get(workingKey(entry));
 if (kept) {
 try {
 ws.design = kit.migrate(JSON.parse(kept));
 } catch { }
 ws.problems = kit.validate(ws.design);
 }
 ws.previous = storage.get(previousKey(entry)) || null;
 return ws;
 }
 get edited() { return this.kit.serialise(this.design) !== this.baseText; }
 get name() { return this.kit.name(this.design); }
 get errors() { return this.problems.filter((p) => p.severity === 'error'); }
 working() { return { design: this.design, edited: this.edited, name: this.name, id: this.entry.id }; }
 get hasPrevious() { return Boolean(this.previous); }
 setDesign(design, opts = {}) {
 const before = this.kit.serialise(this.design);
 if (before !== this.kit.serialise(design)) {
 this.past.push(before);
 if (this.past.length > UNDO_LIMIT) this.past.shift();
 this.future = [];
 }
 this.apply(design, opts);
 }
 apply(design, opts = {}) {
 this.design = design;
 this.problems = this.kit.validate(design);
 const text = this.kit.serialise(design);
 this.storage.set(workingKey(this.entry), text !== this.baseText ? text : '');
 this.onChange?.(opts);
 }
 get canEdit() { return typeof this.kit.tables === 'function' && typeof this.kit.edit === 'function'; }
 tables() { return this.canEdit ? this.kit.tables(this.design) : []; }
 fields() { return typeof this.kit.fields === 'function' ? this.kit.fields(this.design) : null; }
 isaChoices() { return typeof this.kit.isaChoices === 'function' ? this.kit.isaChoices() : []; }
 edit(op, opts = {}) {
 if (!this.canEdit) return { ok: false, message: 'This design cannot be edited here.' };
 let next;
 try { next = this.kit.edit(this.design, op); } catch (e) { return { ok: false, message: e?.message ?? String(e) }; }
 this.setDesign(next, opts);
 return { ok: true };
 }
 graph() {
 if (typeof this.kit.graph !== 'function') return null;
 if (this.graphOf !== this.design) {
 this.graphOf = this.design;
 try { this.graphCache = this.kit.graph(this.design); } catch (e) { this.graphCache = { error: e?.message ?? String(e) }; }
 }
 return this.graphCache;
 }
 rtl() {
 if (typeof this.kit.rtl !== 'function') return null;
 if (this.rtlOf !== this.design) {
 this.rtlOf = this.design;
 try { this.rtlCache = this.kit.rtl(this.design); } catch (e) { this.rtlCache = { error: e?.message ?? String(e) }; }
 }
 return this.rtlCache;
 }
 get canSource() { return typeof this.kit.sources?.compile === 'function'; }
 sourceCan(id) { return this.canSource ? this.kit.sources.can(this.design, id) : { ok: false, code: 'no-compiler', message: '' }; }
 sourceIds() { return this.canSource ? this.kit.sources.ids(this.design) : []; }
 sourceText(id) { return this.canSource ? this.kit.sources.text(this.design, id) : null; }
 sourceCompiled(id) { return this.canSource && this.kit.sources.compiled(this.design, id); }
 sourcePack() { return this.kit.sources.probe(); }
 async compileSource(id, opts = {}) {
 const design = this.design;
 const r = await this.kit.sources.compile(design, id, opts);
 if (r.ok && this.design === design) this.apply(design, {});
 return r;
 }
 async compileAllSources(opts = {}) {
 const design = this.design;
 const all = await this.kit.sources.compileAll(design, opts);
 const any = Object.values(all).some((r) => r.ok && !r.cached);
 if (any && this.design === design) this.apply(design, {});
 return all;
 }
 cancelCompile() { this.kit.sources?.cancel?.(); }
 importer() { return (this.importerCache ??= this.kit.sources?.importer?.() ?? null); }
 get canUndo() { return this.past.length > 0; }
 get canRedo() { return this.future.length > 0; }
 undo(opts = {}) {
 if (!this.past.length) return false;
 this.future.push(this.kit.serialise(this.design));
 if (this.future.length > UNDO_LIMIT) this.future.shift();
 this.apply(this.fromText(this.past.pop()), opts);
 return true;
 }
 redo(opts = {}) {
 if (!this.future.length) return false;
 this.past.push(this.kit.serialise(this.design));
 if (this.past.length > UNDO_LIMIT) this.past.shift();
 this.apply(this.fromText(this.future.pop()), opts);
 return true;
 }
 fromText(text) { return this.kit.migrate(JSON.parse(text)); }
 setPrevious(text) {
 this.previous = text || null;
 this.storage.set(previousKey(this.entry), text || '');
 }
 adopt(design, opts = {}) {
 const kept = this.edited && this.kit.serialise(design) !== this.kit.serialise(this.design);
 if (kept) this.setPrevious(this.kit.serialise(this.design));
 this.setDesign(design, opts);
 return kept;
 }
 revert() { return this.adopt(structuredClone(this.base)); }
 restorePrevious(opts = {}) {
 if (!this.previous) return { ok: false, code: 'none' };
 let json;
 try { json = JSON.parse(this.previous); } catch (e) { return { ok: false, code: 'json', detail: e.message }; }
 const r = this.read(json);
 if (!r.ok) return r;
 const current = this.edited ? this.kit.serialise(this.design) : null;
 this.setPrevious(current);
 this.setDesign(r.design, opts);
 return { ...r, kept: current !== null };
 }
 openText(text, opts = {}) {
 let json;
 try { json = JSON.parse(text); } catch (e) { return { ok: false, code: 'json', detail: e.message }; }
 const r = this.read(json);
 if (r.ok) r.kept = this.adopt(r.design, opts);
 return r;
 }
 read(json) {
 if (!isDesignFile({ fileKind: this.fileKind }, json)) return { ok: false, code: 'format' };
 let design;
 try { design = this.kit.migrate(json); } catch (e) { return { ok: false, code: 'migrate', detail: e.message }; }
 const problems = this.kit.validate(design);
 if (problems.some((p) => p.severity === 'error' && !p.pending)) return { ok: false, code: 'invalid', problems: problems.filter((p) => p.severity === 'error') };
 return { ok: true, design, warnings: problems.filter((p) => p.severity !== 'error') };
 }
 saveFile() {
 const stem = this.name.replace(/[^\w.-]+/g, '-').replace(/^[.-]+/, '').slice(0, 64) || 'design';
 return { name: `${stem}${DESIGN_EXTENSION}`, text: this.kit.serialise(this.design) };
 }
 overlay() {
 if (!this.edited) return null;
 const o = this.kit.overlay(this.design, this.base);
 return o ? { base: this.entry.id, ...o } : false;
 }
 fromOverlay(overlay) {
 let design;
 try { design = this.kit.rebuild(structuredClone(this.base), overlay); } catch (e) { return { ok: false, code: 'overlay', detail: e.message }; }
 const problems = this.kit.validate(design);
 if (problems.some((p) => p.severity === 'error' && !p.pending) && overlay?.incomplete !== true) return { ok: false, code: 'invalid', problems: problems.filter((p) => p.severity === 'error') };
 return { ok: true, design, warnings: problems.filter((p) => p.severity !== 'error') };
 }
}
