// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { el, download } from './dom.js';
import { STRINGS } from './strings.js';
import { Editor } from './editor.js';
import { infoButton } from './info-button.js';
import { icon } from './icons.js';
import { designTabs } from './design-tabs.js';
import { ImportedRtlView } from './design-imported.js';
const NO_WORDS = Object.freeze({ editor: { mnemonics: [], registers: [], help: {}, detail: {} }, comment: '//' });
const allInOne = (rtl, header) => `${header.join('\n')}\n\n${rtl.files.map((f) => `// ---- file: ${f.name} ----\n${f.text}`).join('\n')}`;
const kB = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`;
export class DesignRtlView {
 constructor() {
 const R = STRINGS.designWs.rtl;
 this.list = el('ul.drtl-list', {});
 this.editor = new Editor({ language: NO_WORDS, listId: 'drtl-complete', label: R.editor(''), onChange: (text) => this.typed(text) });
 this.editor.setLanguage('verilog');
 this.editor.setReadOnly(true);
 this.oneBtn = el('button.dws-tool', { type: 'button', onclick: () => this.exportOne() }, icon('file', { size: 16 }), el('span', { text: R.exportOne }));
 this.allBtn = el('button.dws-tool', { type: 'button', title: R.exportAllTitle, onclick: () => this.exportAll() }, icon('download', { size: 16 }), el('span', { text: R.exportAll }));
 this.editSel = el('select.drtl-which', { 'aria-label': R.editWhich, hidden: true });
 this.editBtn = el('button.dws-tool', { type: 'button', title: R.editTitle, hidden: true, onclick: () => this.startSource() }, icon('rename', { size: 16 }), el('span', {}));
 this.compileBtn = el('button.primary.drtl-compile', { type: 'button', text: R.compile, title: R.compileTitle, hidden: true, onclick: () => this.compile() });
 this.cancelBtn = el('button.dws-tool', { type: 'button', hidden: true, onclick: () => this.model?.cancelCompile() }, el('span', { text: R.cancel }));
 this.backBtn = el('button.dws-tool', { type: 'button', title: R.backTitle, hidden: true, onclick: () => this.askBack() }, icon('reset', { size: 16 }), el('span', { text: R.back }));
 this.status = el('p.drtl-status', { role: 'status', 'aria-live': 'polite', hidden: true });
 this.progress = el('progress.drtl-progress', { max: 1, value: 0, hidden: true });
 this.confirm = el('div.dws-confirm.drtl-confirm', { role: 'group', hidden: true });
 this.diags = el('section.drtl-diags', { 'aria-label': R.diagnostics, hidden: true });
 this.error = el('p.exd-error.drtl-error', { role: 'status', hidden: true });
 this.body = el('div.drtl-body', {},
 el('nav.drtl-nav', { 'aria-label': R.modules }, this.list),
 el('div.drtl-text', {}, this.editor.root));
 this.imported = new ImportedRtlView({ agree: (size) => this.agree(size, this.imported.compileBtn) });
 this.designPart = el('div.drtl-part', {},
 el('div.drtl-bar', {}, this.editSel, this.editBtn, this.compileBtn, this.cancelBtn, this.backBtn, this.oneBtn, this.allBtn,
 infoButton([R.note, R.sourceNote], R.helpLabel, { glyph: '?' })),
 this.status, this.progress, this.diags, this.error, this.body);
 this.importPart = el('div.drtl-part.drtl-part-imp', {}, this.imported.root);
 this.parts = designTabs({ label: R.parts.label, cls: 'drtl-parts', selected: 'design',
 onSelect: (k) => { if (k === 'imported' && this.model) this.imported.update(this.model); },
 tabs: [{ key: 'design', label: R.parts.design, panel: this.designPart }, { key: 'imported', label: R.parts.imported, panel: this.importPart }] });
 this.parts.show('imported', false);
 this.root = el('div.drtl', {}, this.parts.bar, this.confirm, this.designPart, this.importPart);
 this.rtl = null;
 this.chosen = null;
 this.model = null;
 this.drafts = new Map();
 this.results = new Map();
 this.busy = null;
 this.autoDone = null;
 }
 update(model) {
 this.model = model;
 const canImport = Boolean(model.importer?.());
 this.parts.show('imported', canImport);
 this.parts.bar.hidden = !canImport;
 if (this.parts.current() === 'imported') this.imported.update(model);
 this.autoCompile();
 const rtl = model.rtl();
 if (rtl === this.rtl) { this.syncSource(); return; }
 this.rtl = rtl;
 const R = STRINGS.designWs.rtl;
 const failed = !rtl || Boolean(rtl.error);
 this.error.hidden = !failed;
 this.error.textContent = failed ? R.error(rtl?.error ?? '') : '';
 this.body.hidden = failed;
 this.oneBtn.disabled = failed;
 this.allBtn.disabled = failed;
 if (failed) { this.syncSource(); return; }
 if (!rtl.modules.some((m) => m.name === this.chosen)) this.chosen = rtl.top;
 const hadFocus = this.list.contains(this.root.ownerDocument.activeElement);
 this.list.replaceChildren(...rtl.modules.map((m) => el('li', {},
 el('button.drtl-module', { type: 'button', 'data-module': m.name, 'aria-current': m.name === this.chosen ? 'true' : null,
 title: m.top ? R.topTitle : m.source ? R.sourceTitle(m.components[0]) : R.usedBy(m.components), onclick: () => this.choose(m.name) },
 el('span.drtl-name', { text: m.file }),
 m.top ? el('span.drtl-top', { text: R.top }) : el('span.drtl-users', {}, m.source ? el('span.drtl-src', { text: R.source }) : null, m.components.join(', '))))));
 this.show(hadFocus);
 }
 choose(name) {
 this.chosen = name;
 for (const b of this.list.querySelectorAll('.drtl-module')) {
 if (b.dataset.module === name) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
 }
 this.confirm.hidden = true;
 this.show(false);
 }
 current() {
 const m = this.rtl?.modules?.find((x) => x.name === this.chosen);
 const f = m && this.rtl.files.find((x) => x.name === m.file);
 return m ? { m, f, id: m.source ? m.components[0] : null } : null;
 }
 show(focusList) {
 const R = STRINGS.designWs.rtl;
 const c = this.current();
 if (!c) return;
 const { f, id } = c;
 const text = id && this.drafts.has(id) ? this.drafts.get(id) : f.text;
 if (this.editor.area.value !== text || this.shownFile !== f.name) this.editor.setText(text);
 this.shownFile = f.name;
 this.editor.setReadOnly(!id);
 this.editor.area.setAttribute('aria-label', id ? R.editorEditable(f.name) : R.editor(f.name));
 this.oneBtn.title = R.exportOneTitle(f.name);
 this.oneBtn.setAttribute('aria-label', `${R.exportOne}: ${f.name}`);
 this.syncSource();
 if (focusList) this.list.querySelector(`.drtl-module[data-module="${CSS.escape(this.chosen)}"]`)?.focus();
 }
 text() { return this.editor.area.value; }
 typed(text) {
 const c = this.current();
 if (!c?.id) return;
 if (text === c.f.text) this.drafts.delete(c.id); else this.drafts.set(c.id, text);
 this.syncSource();
 }
 syncSource() {
 const R = STRINGS.designWs.rtl;
 const c = this.rtl && !this.rtl.error ? this.current() : null;
 const can = Boolean(this.model?.canSource);
 const id = c?.id ?? null;
 const offer = can && c && !c.m.top && !id ? c.m.components : [];
 const allowed = offer.filter((x) => this.model.sourceCan(x).ok);
 this.editSel.hidden = allowed.length < 2;
 if (allowed.length > 1) {
 const keep = allowed.includes(this.editSel.value) ? this.editSel.value : allowed[0];
 this.editSel.replaceChildren(...allowed.map((x) => el('option', { value: x, text: x })));
 this.editSel.value = keep;
 }
 this.editBtn.hidden = !offer.length;
 if (offer.length) {
 const target = allowed.length > 1 ? this.editSel.value : allowed[0] ?? offer[0];
 this.editBtn.querySelector('span').textContent = allowed.length > 1 ? R.editChosen : R.editOne(target);
 this.editBtn.disabled = !allowed.length;
 this.editBtn.title = allowed.length ? R.editTitle : R.cannotEdit(this.model.sourceCan(offer[0]).message);
 }
 this.compileBtn.hidden = !id;
 this.backBtn.hidden = !id;
 this.cancelBtn.hidden = !id || this.busy !== id;
 this.compileBtn.disabled = Boolean(this.busy);
 this.backBtn.disabled = Boolean(this.busy);
 let state = null;
 if (id) {
 if (this.busy === id) state = this.downloading ? R.state.downloading(kB(this.downloading.loaded), kB(this.downloading.total)) : R.state.compiling;
 else if (this.drafts.has(id)) state = R.state.changed;
 else state = this.model.sourceCompiled(id) ? R.state.compiled : R.state.notCompiled;
 }
 const failure = id && !this.busy && !this.drafts.has(id) ? this.failureOf(id) : null;
 this.status.hidden = !state;
 this.status.textContent = failure ? `${state} ${failure}` : state ?? '';
 this.status.classList.toggle('bad', Boolean(failure) || state === R.state.notCompiled);
 this.progress.hidden = !(id && this.busy === id && this.downloading);
 if (!this.progress.hidden) { this.progress.max = this.downloading.total || 1; this.progress.value = this.downloading.loaded; }
 this.showDiagnostics(id);
 }
 failureOf(id) {
 const last = this.results.get(id);
 const text = this.model.sourceText(id);
 if (!last || last.text !== text || last.result.ok) return null;
 const F = STRINGS.designWs.rtl.failed;
 const r = last.result;
 if (r.code === 'network') return F.network(r.detail ?? '');
 if (r.code === 'integrity') return F.integrity;
 return typeof F[r.reason] === 'function' ? F[r.reason](r.detail ?? '') : F[r.reason] ?? F.failed(r.detail ?? r.reason ?? '');
 }
 showDiagnostics(id) {
 const R = STRINGS.designWs.rtl;
 const last = id ? this.results.get(id) : null;
 const text = id ? this.model.sourceText(id) : null;
 const diags = last && last.text === text && !this.drafts.has(id) ? last.result.diagnostics ?? [] : [];
 const file = `${this.chosen}.sv`;
 const mine = diags.filter((d) => d.file === file && d.line);
 this.editor.setErrors(mine.filter((d) => d.severity === 'error').map((d) => ({ line: d.line, column: d.column ?? 1, length: d.column ? 1 : 0, message: d.message })));
 this.diags.hidden = !diags.length;
 this.diags.replaceChildren(...(diags.length ? [el('h4', { text: R.diagnostics }), el('ul', {}, diags.map((d) => {
 const where = d.file ? R.diagAt(d.file, d.line, d.column) : '';
 const body = [el('span.dws-sev', { text: d.severity === 'error' ? STRINGS.designWs.error : STRINGS.designWs.warning }), ' ', where ? `${where}: ` : '', d.message];
 return el(`li.dws-problem.dws-${d.severity}`, {}, d.file === file && d.line
 ? el('button.dws-goto', { type: 'button', title: R.diagGoto, onclick: () => this.editor.selectAt(d.line, d.column ?? 1, 0) }, ...body) : body);
 }))] : []));
 }
 startSource() {
 const c = this.current();
 if (!c) return;
 const allowed = c.m.components.filter((x) => this.model.sourceCan(x).ok);
 const id = allowed.length > 1 ? this.editSel.value : allowed[0];
 if (!id) return;
 const r = this.model.edit({ type: 'source-start', component: id });
 if (!r.ok) { this.error.hidden = false; this.error.textContent = r.message; return; }
 this.update(this.model);
 this.choose(`${id}_rtl`);
 this.editor.area.focus();
 }
 async compile() {
 const c = this.current();
 if (!c?.id || this.busy) return;
 const id = c.id;
 let pack;
 try { pack = await this.model.sourcePack(); } catch (e) {
 this.results.set(id, { text: this.model.sourceText(id), result: { ok: false, code: 'network', detail: e.message, diagnostics: [] } });
 this.syncSource();
 return;
 }
 if (pack.toDownload > 0 && !(await this.agree(kB(pack.toDownload)))) return;
 this.busy = id;
 this.downloading = null;
 if (this.drafts.has(id)) {
 const draft = this.drafts.get(id);
 this.drafts.delete(id);
 const r = this.model.edit({ type: 'source-set', component: id, text: draft });
 if (!r.ok) { this.busy = null; this.drafts.set(id, draft); this.status.hidden = false; this.status.textContent = r.message; return; }
 }
 this.syncSource();
 const text = this.model.sourceText(id);
 let result;
 try {
 result = await this.model.compileSource(id, { onProgress: (p) => { this.downloading = p.done ? null : p; this.syncSource(); } });
 } catch (e) {
 result = { ok: false, code: e.code ?? 'failed', reason: 'failed', detail: e.message, diagnostics: [] };
 }
 this.busy = null;
 this.downloading = null;
 this.results.set(id, { text, result });
 this.update(this.model);
 if (!result.ok && result.reason === 'errors') this.diags.querySelector('button')?.focus();
 }
 agree(size, back = this.compileBtn) {
 const R = STRINGS.designWs.rtl;
 return new Promise((resolve) => {
 const done = (v) => { this.confirm.hidden = true; this.confirm.replaceChildren(); back?.focus(); resolve(v); };
 const yes = el('button.primary', { type: 'button', text: R.consentYes, onclick: () => done(true) });
 const no = el('button', { type: 'button', text: R.consentNo, onclick: () => done(false) });
 this.confirm.setAttribute('aria-label', R.compile);
 this.confirm.replaceChildren(el('span', { text: R.consent(size) }), ' ', yes, ' ', no);
 this.confirm.hidden = false;
 yes.focus();
 });
 }
 askBack() {
 const c = this.current();
 if (!c?.id) return;
 const R = STRINGS.designWs.rtl;
 const close = (focus) => { this.confirm.hidden = true; this.confirm.replaceChildren(); focus?.focus(); };
 const yes = el('button', { type: 'button', text: R.confirmYes, onclick: () => {
 close();
 this.drafts.delete(c.id);
 this.results.delete(c.id);
 const r = this.model.edit({ type: 'source-stop', component: c.id });
 if (r.ok) {
 this.update(this.model);
 if (this.rtl && !this.rtl.error) this.choose(this.rtl.top);
 this.list.querySelector('.drtl-module')?.focus();
 }
 } });
 const no = el('button', { type: 'button', text: R.confirmNo, onclick: () => close(this.backBtn) });
 this.confirm.setAttribute('aria-label', R.back);
 this.confirm.replaceChildren(el('span', { text: R.confirmBack(c.id) }), ' ', yes, ' ', no);
 this.confirm.hidden = false;
 no.focus();
 }
 async autoCompile() {
 const m = this.model;
 if (!m?.canSource || this.busy || this.autoDone === m.design) return;
 const ids = m.sourceIds().filter((id) => !m.sourceCompiled(id));
 if (!ids.length) return;
 this.autoDone = m.design;
 let pack;
 try { pack = await m.sourcePack(); } catch { return; }
 if (pack.toDownload > 0 || this.busy) return;
 this.busy = ids[0];
 this.syncSource();
 try { await m.compileAllSources(); } catch { }
 this.busy = null;
 this.update(m);
 }
 exportOne() {
 const c = this.current();
 if (c) download(c.f.name, c.id && this.drafts.has(c.id) ? this.drafts.get(c.id) : c.f.text, 'text/plain');
 }
 exportAll() {
 if (!this.rtl || this.rtl.error) return;
 const name = this.model.name;
 download(`${String(name).replace(/[^\w.-]+/g, '_')}.sv`, allInOne(this.rtl, STRINGS.designWs.rtl.header(name, this.model.edited)), 'text/plain');
 }
}
