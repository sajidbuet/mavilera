// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { el, store, download } from '../../../ui/dom.js';
import { infoButton } from '../../../ui/info-button.js';
import { PROFILES } from '../../../core/profiles.js';
import { RISCV_STRINGS as RV } from '../strings.js';
const R = RV.designRun;
export const RUN_VIEWS = Object.freeze({
 multi: { prefix: 'mc', profile: 'ch07', module: () => import('../design-multi.js'), reasons: RV.multi.designUnavailable,
 choices: [{ value: 'design', entry: 'riscv-multi', label: R.runDesign }, { value: 'design-m', entry: 'riscv-multi-m', label: R.runDesignM }] },
 pipe: { prefix: 'pp', profile: 'ch08', module: () => import('../design-pipe.js'), reasons: RV.pipe.designUnavailable,
 choices: [{ value: 'design', entry: 'riscv-pipe', label: R.runDesign }, { value: 'design-m', entry: 'riscv-pipe-m', label: R.runDesignM }] },
 rv32i: { prefix: 'rv', profile: 'rv32im', module: () => import('../design-rv32im.js'), reasons: {}, only: true,
 choices: [{ value: 'design', entry: 'riscv-rv32im', label: R.runDesign }] },
});
export class RunSource {
 constructor({ view, unavailable, apply, onSource = null, onEntry = null, message = null, design = null }) {
 const v = RUN_VIEWS[view];
 this.view = view;
 this.v = v;
 this.only = Boolean(v.only);
 this.unavailable = unavailable;
 this.apply = apply;
 this.onSource = onSource;
 this.onEntry = onEntry;
 this.message = message;
 this.key = `pips.${view}.source`;
 const stored = store.get(this.key);
 this.pref = this.only ? 'design' : v.choices.some((c) => c.value === stored) ? stored : 'model';
 this.design = this.only ? design : null;
 this.working = null;
 this.rev = 0;
 this.using = false;
 this.modelDesign = null;
 this.loading = false;
 this.failed = null;
 this.noteKey = null;
 const id = `${v.prefix}-run-note`;
 this.select = el('select', { 'aria-label': R.runFrom, 'aria-describedby': id, disabled: this.only, onchange: (e) => this.setSource(e.target.value) },
 this.only ? null : el('option', { value: 'model', text: R.runModel }), v.choices.map((c) => el('option', { value: c.value, text: c.label })));
 this.note = el('p.note.sc-run-note', { id, role: 'note', hidden: true });
 this.field = el('label.toggle', {}, `${R.runFrom} `, this.select);
 }
 entryId() {
 return (this.v.choices.find((c) => c.value === this.pref) ?? this.v.choices[0]).entry;
 }
 choiceOf(entry) {
 return this.v.choices.find((c) => c.entry === entry)?.value ?? null;
 }
 canUse() {
 return this.pref !== 'model' && Boolean(this.design) && this.unavailable() === null;
 }
 refresh() {
 const next = this.canUse();
 const changed = next !== this.using || (next && this.modelDesign !== this.design);
 this.using = next;
 this.modelDesign = next ? this.design : null;
 return changed;
 }
 isa() {
 const d = this.using ? this.working?.design ?? this.design?.design : null;
 const isa = d?.hardware?.isa;
 if (!Array.isArray(isa)) return null;
 const own = PROFILES[this.v.profile].isa;
 return isa.length === own.size && isa.every((m) => own.has(m)) ? null : [...isa].sort();
 }
 get tag() {
 return this.using ? this.pref : null;
 }
 statusSuffix() {
 if (!this.using) return '';
 if (this.rtlIds().length) return R.statusRtl;
 return this.working ? R.statusEdited : R.status[this.pref];
 }
 rtlIds() {
 return this.using && this.working ? Object.keys(this.working.design?.hardware?.sources ?? {}).sort() : [];
 }
 sync() {
 const why = this.unavailable();
 const reason = why ? this.v.reasons[why] : null;
 this.select.value = this.only || this.using || this.loading ? this.pref : 'model';
 for (const o of this.select.querySelectorAll('option[value^="design"]')) {
 o.disabled = Boolean(why);
 o.title = reason ?? '';
 }
 this.select.title = reason ?? (this.only ? R.onlyDesign : '');
 let text = '';
 let info = null;
 if (this.loading) text = R.runLoading;
 else if (this.failed) text = this.only ? R.failedOnly(this.failed) : R.failed(this.failed);
 else if (this.using) {
 const rtl = this.rtlIds();
 text = rtl.length ? R.noteRtl(this.working.name, rtl) : this.working ? R.noteEdited(this.working.name) : R.note[this.pref];
 info = rtl.length ? R.infoRtl(this.working.name, rtl) : this.working ? R.infoEdited(this.working.name) : R.info[this.view][this.pref];
 } else if (this.pref !== 'model' && reason) text = R.fallback(reason);
 else if (reason) text = reason;
 const hint = Boolean(this.working) && this.pref === 'model' && !this.loading;
 const hintText = hint ? R.editedHint(this.working.name, this.v.choices[0].label) : '';
 if (hint && !text) text = hintText;
 const key = JSON.stringify([text, info]);
 if (key !== this.noteKey) {
 this.noteKey = key;
 this.note.replaceChildren(...[el('span.sc-run-text', { text }), info ? infoButton(info, R.infoLabel, { glyph: '?' }) : null].filter(Boolean));
 }
 this.note.hidden = !(this.loading || this.failed || this.using || (this.pref !== 'model' && reason) || (hint && text === hintText));
 }
 start() {
 if (this.pref !== 'model' && !(this.only && this.design)) this.setSource(this.pref);
 }
 async setSource(value) {
 this.pref = this.v.choices.some((c) => c.value === value) ? value : this.only ? 'design' : 'model';
 store.set(this.key, this.pref);
 const rev = (this.rev += 1);
 this.failed = null;
 this.design = null;
 this.working = null;
 if (this.onEntry) {
 this.sync();
 if ((await this.onEntry()) === true) return;
 if (rev !== this.rev) return;
 }
 if (this.pref !== 'model' && (await this.ensureDesign()) === false) return;
 this.applySource();
 }
 async ensureDesign() {
 if (this.design) return true;
 const rev = this.rev;
 const working = this.working;
 const entry = this.entryId();
 this.loading = true;
 this.sync();
 let design = null;
 let failure = null;
 try {
 const m = await this.v.module();
 design = working ? m.designFrom(working.design) : await m.loadDesign(entry);
 } catch (e) {
 failure = e?.message ?? String(e);
 }
 if (rev !== this.rev) return false;
 this.loading = false;
 if (failure === null) { this.design = design; return true; }
 this.failed = failure;
 if (!working && !this.only) {
 this.pref = 'model';
 store.set(this.key, 'model');
 }
 return true;
 }
 async useDesign(working, { run = false } = {}) {
 const rev = (this.rev += 1);
 if (run && working && this.choiceOf(working.id) && this.unavailable() === null) {
 this.pref = this.choiceOf(working.id);
 store.set(this.key, this.pref);
 }
 this.working = working?.edited && (working.id === undefined || working.id === this.entryId()) ? working : null;
 this.design = null;
 this.failed = null;
 this.loading = false;
 if (this.pref !== 'model') {
 if ((await this.ensureDesign()) === false || rev !== this.rev) return;
 this.applySource();
 } else if (this.using) this.applySource();
 else this.sync();
 }
 applySource() {
 this.apply();
 this.sync();
 this.onSource?.();
 }
 async exportSv() {
 const S = RV.single;
 try {
 const m = await this.v.module();
 const design = this.design ?? (this.working ? m.designFrom(this.working.design) : await m.loadDesign(this.entryId()));
 const version = document.querySelector('meta[name="risc-vista-version"]')?.content ?? '';
 const { systemVerilogFile } = await import('../design-single.js');
 download(`${design.name}.sv`, systemVerilogFile(design.emit(), S.svHeader(design.name, version, Boolean(this.working))), 'text/plain');
 } catch (e) {
 this.message?.(S.exportSvFailed(e?.message ?? String(e)));
 }
 }
}
