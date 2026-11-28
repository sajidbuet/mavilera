// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { el } from './dom.js';
import { STRINGS } from './strings.js';
import { DesignTableEditor } from './design-table-editor.js';
import { DesignFieldStrip } from './design-fields.js';
import { DesignGraphEditor } from './design-graph-editor.js';
import { infoButton } from './info-button.js';
import { icon } from './icons.js';
import { designTabs } from './design-tabs.js';
import { DesignRtlView } from './design-rtl.js';
const toolBtn = (name, text, attrs) => el(`button.dws-tool${text ? '' : '.dws-tool-icon'}`, { type: 'button', ...attrs }, icon(name, { size: 16 }), text ? el('span', { text }) : null);
export function problemWhere(p, W = STRINGS.designWs.where) {
 const parts = [];
 if (p.component !== undefined) parts.push(W.component(p.component));
 if (p.net !== undefined) parts.push(W.net(p.net));
 if (p.table !== undefined) parts.push(W.table(p.table));
 if (p.row !== undefined) parts.push(W.row(p.row));
 if (p.column !== undefined) parts.push(W.column(p.column));
 if (p.field !== undefined) parts.push(W.field(p.field));
 return parts.join(', ');
}
export class DesignWorkspacePanel {
 constructor({ title, onOpenFile, onSave, onRevert, onRestore, onLayout }) {
 const W = STRINGS.designWs;
 this.title = title;
 this.onRevert = onRevert;
 this.input = el('input', { type: 'file', accept: '.json,application/json', hidden: true, 'aria-label': W.open,
 onchange: (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) onOpenFile(f); } });
 this.openBtn = toolBtn('folder', W.short.open, { 'aria-label': W.open, title: W.openTitle, onclick: () => this.input.click() });
 this.saveBtn = toolBtn('save', W.short.save, { 'aria-label': W.save, title: W.saveTitle, onclick: () => onSave() });
 this.revertBtn = toolBtn('reset', null, { 'aria-label': W.revert, title: W.revertTitle, onclick: () => this.askRevert() });
 this.restoreBtn = toolBtn('restore', null, { 'aria-label': W.restore, title: W.restoreTitle, onclick: () => onRestore() });
 this.undoBtn = toolBtn('undo', null, { 'aria-label': W.undo, title: W.undoTitle, 'aria-keyshortcuts': 'Control+Z', onclick: () => this.step('undo') });
 this.redoBtn = toolBtn('redo', null, { 'aria-label': W.redo, title: W.redoTitle, 'aria-keyshortcuts': 'Control+Y', onclick: () => this.step('redo') });
 this.confirm = el('div.dws-confirm', { role: 'group', 'aria-label': W.revert, hidden: true });
 this.line = el('span.dws-line', {});
 this.stateShort = el('span.dws-state-label', { 'aria-hidden': 'true' });
 this.stateFull = el('span.sr-only', {});
 this.state = el('span.dws-state.dws-chip', {}, this.stateShort, this.stateFull);
 this.problems = el('ul.dws-problems', { 'aria-label': W.checks, hidden: true });
 this.summary = el('span.dws-checks.dws-chip', { role: 'status' });
 this.graph = new DesignGraphEditor();
 this.editor = new DesignTableEditor();
 this.graph.onOpenTable = (table, field) => {
 if (!this.editor.sections.has(table)) return false;
 this.tabs.select('tables');
 if (this.editor.focusField(table, field)) return true;
 this.tabs.select('datapath');
 return false;
 };
 this.strip = new DesignFieldStrip();
 this.editor.onSelect = (sel) => this.strip.show(sel);
 this.strip.onFlash = (ids, field) => this.editor.flash(ids, field);
 this.help = infoButton([W.note, W.editor.note, W.editor.isaNote, W.checksRunBlocked, `${W.exercise.check}: ${W.exercise.standardNote}`], W.helpLabel, { glyph: '?' });
 this.onLayout = onLayout ?? (() => {});
 this.layoutBtns = { workspace: el('button.dws-layout-btn', { type: 'button', onclick: () => this.pickLayout('workspace') }),
 drawing: el('button.dws-layout-btn', { type: 'button', onclick: () => this.pickLayout('drawing') }) };
 this.layoutBox = el('span.dws-layout', { role: 'group', 'aria-label': W.layout.group }, this.layoutBtns.workspace, this.layoutBtns.drawing);
 this.layout = 'split';
 this.setLayout('split');
 this.model = null;
 this.exerciseKey = null;
 this.checkSlot = el('span.dws-check', { hidden: true });
 this.exBox = el('section.dws-exercise', { 'aria-label': W.exercise.region, hidden: true });
 this.resultSlot = el('section.dws-result-slot', { 'aria-label': W.exercise.standardRegion });
 this.resultSlot.addEventListener('keydown', (e) => {
 if (e.key !== 'Escape' || e.defaultPrevented || !this.hasResult()) return;
 e.preventDefault(); e.stopPropagation();
 this.closeCheck();
 });
 this.checked = null;
 this.checkRun = 0;
 this.problemsNone = el('p.dws-none', { text: W.problemsNone });
 const T = W.tabs;
 this.rtl = new DesignRtlView();
 this.panels = {
 datapath: el('div.dws-panel.dws-panel-dp', {}, this.graph.root),
 tables: el('div.dws-panel', {}, this.editor.root, this.strip.root),
 rtl: el('div.dws-panel.dws-panel-rtl', {}, this.rtl.root),
 checks: el('div.dws-panel', {}, this.resultSlot, el('h4.dws-problems-head', { text: W.checks }), this.problems, this.problemsNone),
 };
 this.tabs = designTabs({ label: T.label, cls: 'dws-tabs', selected: 'tables',
 onSelect: (key) => { if (key === 'rtl' && this.model) this.rtl.update(this.model); },
 tabs: [{ key: 'datapath', label: T.datapath, icon: 'chip', panel: this.panels.datapath },
 { key: 'tables', label: T.tables, icon: 'list', panel: this.panels.tables },
 { key: 'rtl', label: T.rtl, icon: 'code', panel: this.panels.rtl },
 { key: 'checks', label: T.checks, icon: 'check', panel: this.panels.checks }] });
 this.tabs.show('datapath', false);
 this.tabs.show('rtl', false);
 this.tabInit = false;
 this.root = el('section.design-ws', { 'aria-label': W.region },
 el('div.dws-head', {}, this.line, this.state, this.summary,
 el('div.dws-toolbar', {},
 el('div.dws-group', { role: 'group', 'aria-label': W.groups.file }, this.openBtn, this.saveBtn),
 el('div.dws-group', { role: 'group', 'aria-label': W.groups.history }, this.undoBtn, this.redoBtn),
 el('div.dws-group', { role: 'group', 'aria-label': W.groups.reset }, this.revertBtn, this.restoreBtn),
 this.input),
 this.checkSlot, this.layoutBox, this.help),
 this.confirm,
 this.exBox,
 this.tabs.bar,
 el('div.dws-panels', {}, ...Object.values(this.panels)));
 }
 pickLayout(which) { this.onLayout(this.layout === which ? 'split' : which); }
 setLayout(layout) {
 const L = STRINGS.designWs.layout;
 this.layout = layout;
 for (const [which, btn] of Object.entries(this.layoutBtns)) {
 const on = layout === which;
 btn.replaceChildren(icon(on ? 'restore' : 'fullscreen', { size: 16 }), el('span.dws-layout-label', { text: L[which].short }));
 btn.setAttribute('aria-label', on ? L[which].restore : L[which].enlarge);
 btn.setAttribute('aria-pressed', String(on));
 btn.title = on ? `${L[which].restore} (Esc)` : L[which].enlarge;
 }
 }
 setExercise(info, onCheck, key = info) {
 if (key === this.exerciseKey && Boolean(info) === !this.exBox.hidden) return;
 this.exerciseKey = key;
 this.checkRun += 1;
 this.checked = null;
 if (!info) {
 this.exBox.hidden = true; this.exBox.replaceChildren(); this.result = null; this.resultSlot.replaceChildren();
 this.checkSlot.hidden = true; this.checkSlot.replaceChildren();
 return;
 }
 const EX = STRINGS.designWs.exercise;
 this.checkBtn = el('button.primary', { type: 'button', text: EX.check, title: info.standard ? `${EX.standardHeading}. ${EX.checkTitleStandard}.` : EX.checkTitle, onclick: () => this.runCheck(onCheck) });
 this.checkSlot.replaceChildren(this.checkBtn);
 this.checkSlot.hidden = false;
 this.result = el('div.dws-check-result', { 'aria-live': 'polite' });
 this.resultSlot.replaceChildren(this.result);
 this.resultSlot.setAttribute('aria-label', info.standard ? EX.standardRegion : EX.heading(info.title));
 this.exBox.setAttribute('aria-label', info.standard ? EX.standardRegion : EX.region);
 const heading = info.standard ? EX.standardHeading : EX.heading(info.title);
 this.exBox.replaceChildren(...[
 el(`h3${info.standard ? '.sr-only' : ''}`, { text: heading, title: heading }),
 info.standard ? null : el('details', { open: true }, el('summary', { text: EX.task }), el('p.exd-task', { text: info.task || STRINGS.exercise.noTask }))].filter(Boolean));
 this.standard = Boolean(info.standard);
 this.exBox.classList.toggle('dws-ex-quiet', this.standard);
 this.exBox.hidden = false;
 }
 hasResult() { return Boolean(this.result?.firstChild); }
 closeButton() {
 const label = STRINGS.designWs.exercise.closeResult;
 return el('button.dws-result-close', { type: 'button', 'aria-label': label, title: `${label} (Esc)`, onclick: () => this.closeCheck() }, icon('close', { size: 14 }));
 }
 closeCheck() {
 if (!this.result) return;
 const hadFocus = this.resultSlot.contains(this.root.ownerDocument.activeElement);
 this.checkRun += 1;
 this.checked = null;
 this.stale = null;
 this.result.replaceChildren();
 if (hadFocus || this.root.ownerDocument.activeElement === this.root.ownerDocument.body) this.checkBtn?.focus();
 }
 async runCheck(onCheck) {
 const EX = STRINGS.designWs.exercise;
 const run = (this.checkRun += 1);
 const key = this.exerciseKey;
 this.tabs.select('checks');
 this.result.replaceChildren(el('div.dws-result-head', {}, el('p.note', { text: EX.running }), this.closeButton()));
 const design = this.model ? this.model.kit.serialise(this.model.design) : null;
 let r;
 try { r = await onCheck(); } catch (e) {
 if (run === this.checkRun) this.result.replaceChildren(el('div.dws-result-head', {}, el('p.exd-error', { text: EX.failed(e?.message ?? String(e)) }), this.closeButton()));
 return;
 }
 if (run !== this.checkRun || key !== this.exerciseKey) return;
 this.checked = design;
 this.showCheck(r);
 }
 showCheck(r) {
 const EX = STRINGS.designWs.exercise;
 const passed = r.programs.filter((p) => p.pass).length;
 this.stale = el('p.note.dws-stale', { role: 'status', hidden: true, text: EX.stale });
 this.result.replaceChildren(
 el('div.dws-result-head', {},
 r.checkable ? el(`p.exd-summary${r.ok ? '.ok' : '.bad'}`, { text: EX.summary(passed, r.programs.length) }) : el('p.exd-error', { text: r.reason }),
 infoButton(r.checkable ? [EX.compared(r.compared), r.what] : [r.what], EX.comparedLabel, { glyph: '?' }),
 this.closeButton()),
 ...(r.checkable ? [] : [el('p.exd-summary.bad', { text: EX.notCheckable })]),
 this.stale,
 ...r.programs.map((p) => el('details.exd-test', { open: !p.pass },
 el('summary', {}, el('span.exd-mark', { text: p.pass ? '✓' : '✗', 'aria-label': p.pass ? EX.pass : EX.fail }), ` ${p.name}`),
 el('p', { text: p.summary }),
 p.rows?.length ? el('table.exd-table', {},
 el('thead', {}, el('tr', {}, el('th', { text: r.columns.what }), el('th', { text: r.columns.expected }), el('th', { text: r.columns.actual }))),
 el('tbody', {}, p.rows.map((row) => el('tr.bad', {}, el('td', { text: row.what }), el('td.mono', { text: row.expected }), el('td.mono', { text: row.actual }))))) : null)));
 }
 step(which) {
 if (!this.model?.[which]()) return;
 const ED = STRINGS.designWs.editor;
 this.editor.say(which === 'undo' ? ED.undone : ED.redone);
 }
 update(model) {
 const W = STRINGS.designWs;
 this.line.textContent = W.designLine(this.title, model.name);
 this.line.title = this.line.textContent;
 this.stateShort.textContent = model.edited ? W.stateEdited : W.stateBook;
 this.stateFull.textContent = model.edited ? W.isEdited : W.isBook;
 this.state.title = model.edited ? W.isEdited : W.isBook;
 this.state.classList.toggle('dws-edited', model.edited);
 this.revertBtn.disabled = !model.edited;
 this.revertBtn.title = model.edited ? W.revertTitle : W.revertDisabled;
 this.model = model;
 if (this.stale) this.stale.hidden = this.checked === null || model.kit.serialise(model.design) === this.checked;
 const active = this.root.ownerDocument.activeElement;
 this.restoreBtn.disabled = !model.hasPrevious;
 this.restoreBtn.title = model.hasPrevious ? W.restoreTitle : W.restoreDisabled;
 this.undoBtn.disabled = !model.canUndo;
 this.undoBtn.title = model.canUndo ? W.undoTitle : W.undoDisabled;
 this.redoBtn.disabled = !model.canRedo;
 this.redoBtn.title = model.canRedo ? W.redoTitle : W.redoDisabled;
 if (active === this.restoreBtn && !model.hasPrevious) this.openBtn.focus();
 else if (active === this.undoBtn && !model.canUndo) (model.canRedo ? this.redoBtn : this.openBtn).focus();
 else if (active === this.redoBtn && !model.canRedo) (model.canUndo ? this.undoBtn : this.openBtn).focus();
 if (!model.edited) this.cancelConfirm();
 const errors = model.problems.filter((p) => p.severity === 'error').length;
 const warnings = model.problems.length - errors;
 this.summary.replaceChildren(el('span.sr-only', { text: `${W.checks}: ` }), model.problems.length ? W.checksCount(errors, warnings) : W.checksNone);
 this.summary.title = errors ? W.checksRunBlocked : '';
 this.summary.classList.toggle('dws-ok', !model.problems.length);
 this.summary.classList.toggle('dws-bad', errors > 0);
 this.summary.classList.toggle('dws-warn', model.problems.length > 0 && errors === 0);
 this.problems.hidden = !model.problems.length;
 this.problemsNone.hidden = model.problems.length > 0;
 this.tabs.setLabel('checks', W.tabs.checks, model.problems.length ? String(model.problems.length) : '');
 this.graph.update(model);
 this.tabs.show('datapath', this.graph.available);
 this.tabs.show('rtl', typeof model.kit.rtl === 'function');
 if (!this.tabInit) { this.tabInit = true; if (this.graph.available) this.tabs.select('datapath'); }
 if (this.tabs.current() === 'rtl') this.rtl.update(model);
 this.editor.update(model);
 this.strip.update(this.editor.map, this.editor.sel);
 this.problems.replaceChildren(...model.problems.map((p) => {
 const where = problemWhere(p);
 const body = [el('span.dws-sev', { text: p.severity === 'error' ? W.error : W.warning }), ' ',
 el('code', { text: p.code }), where ? ` (${where})` : '', ': ', p.message];
 const go = this.editor.canLocate(p);
 const toComp = !go && p.component !== undefined && this.graph.has(p.component);
 return el('li', { class: `dws-problem dws-${p.severity}` },
 go ? el('button.dws-goto', { type: 'button', title: W.problemGoto, onclick: () => { this.tabs.select('tables'); this.editor.focusProblem(p); } }, ...body)
 : toComp ? el('button.dws-goto', { type: 'button', title: W.problemGotoComponent, onclick: () => { this.tabs.select('datapath'); this.graph.locate(p.component); } }, ...body) : body);
 }));
 }
 askRevert() {
 const W = STRINGS.designWs;
 const yes = el('button', { type: 'button', text: W.confirmYes, onclick: () => { this.cancelConfirm(false); this.onRevert(); } });
 const no = el('button', { type: 'button', text: W.confirmNo, onclick: () => this.cancelConfirm() });
 this.confirm.replaceChildren(el('span', { text: W.confirmRevert }), ' ', yes, ' ', no);
 this.confirm.hidden = false;
 no.focus();
 }
 cancelConfirm(focus = true) {
 if (this.confirm.hidden) return;
 this.confirm.hidden = true;
 this.confirm.replaceChildren();
 if (focus && !this.revertBtn.disabled) this.revertBtn.focus();
 else if (focus) this.openBtn.focus();
 }
}
