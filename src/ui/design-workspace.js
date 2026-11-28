// design-workspace.js -- the panel of the design workspace (Design Studio DS-2 step 3; WS-U-049): the working design's name and
// whether it is the book's design or edited, its checks (validation problems with their code and where they are; a problem that
// has a cell in a table is a button that moves focus to the cell), and the actions Open design file…, Save design file, Undo, Redo
// (step 4), Revert to the book's design (confirmed in place, as the project explorer confirms a delete) and Restore previous
// design (the edited design that a file, a link or a revert replaced; enabled only while one is kept); then the table editor
// (src/ui/design-table-editor.js). Compact since 2026-11-20: a head with the name, a state chip, a checks chip and one "?" button
// that holds the explanations; the actions in three groups with short labels whose accessible names are the full ones; the
// problems listed only when there are some. Since DS-4 step 5 the datapath editor (src/ui/design-graph-editor.js) comes before the tables, for a kit with `graph`. Two toggle buttons in the head (Workspace, Datapath) enlarge either to the whole pane
// (the page applies the layout; this panel raises `onLayout` and shows `aria-pressed`). While a design exercise is open (DS-2 step 5) it also shows the exercise's task and `Check design`,
// with the result (agreement, or the first difference, per check program; what is compared is said with every result). Without an exercise (DS-3 step 4) it offers
// `Check design` alone, on the architecture's standard check programs, its explanation behind a "?" button. It holds no design: the model (src/shell/design-workspace.js) does, and `update(model)`
// redraws from it. Since 2026-11-22 (the author's request: tabs and buttons in place of one long scrolling column) the panel fills its
// holder: the head, the toolbar (icons with short words) and the exercise bar (its title and Check design) stay; below them three tabs,
// Datapath (the editor; only for a kit with `graph`), Tables (the table editor and the strip of fields) and Checks (the task, the check
// result and the problems, their count on the tab), each scrolling on its own. A problem's button opens the tab of the place it names.
// DS-5 step 1: a fourth tab, RTL (src/ui/design-rtl.js; only for a kit with `rtl`), the generated SystemVerilog, read-only.
// Loaded with the model, on demand (WS-N-011).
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

/** A toolbar button: an icon and its short word; `attrs` gives its accessible name and title. */
// `text` null: the icon alone (Undo, Redo, Revert, Restore since 2026-11-23, the author: no horizontal scroll); the name stays in
// aria-label and the tooltip
const toolBtn = (name, text, attrs) => el(`button.dws-tool${text ? '' : '.dws-tool-icon'}`, { type: 'button', ...attrs }, icon(name, { size: 16 }), text ? el('span', { text }) : null);

/** Where a validation problem is, in words: its component, net, table, row, column and field, as the problem names them. */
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
  /**
   * @param {{title: string, onOpenFile: (file: File) => void, onSave: () => void, onRevert: () => void, onRestore: () => void,
   *   onLayout?: (layout: 'split' | 'workspace' | 'drawing') => void}} o
   *   title: the design file entry's title (resolved from the architecture's strings); onLayout: the student chose how the pane is shared
   */
  constructor({ title, onOpenFile, onSave, onRevert, onRestore, onLayout }) {
    const W = STRINGS.designWs;
    this.title = title;
    this.onRevert = onRevert;
    this.input = el('input', { type: 'file', accept: '.json,application/json', hidden: true, 'aria-label': W.open,
      onchange: (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) onOpenFile(f); } });
    // short visible labels; the accessible name of each is the longer one (it begins with the visible word), and the title says what it does
    this.openBtn = toolBtn('folder', W.short.open, { 'aria-label': W.open, title: W.openTitle, onclick: () => this.input.click() });
    this.saveBtn = toolBtn('save', W.short.save, { 'aria-label': W.save, title: W.saveTitle, onclick: () => onSave() });
    this.revertBtn = toolBtn('reset', null, { 'aria-label': W.revert, title: W.revertTitle, onclick: () => this.askRevert() });
    this.restoreBtn = toolBtn('restore', null, { 'aria-label': W.restore, title: W.restoreTitle, onclick: () => onRestore() });
    // Undo and redo take back (and do again) every change of the working design: an edit of a table, an opened file, a link, a
    // revert (the model's history, src/shell/design-workspace.js); the table editor's Ctrl+Z does the same
    this.undoBtn = toolBtn('undo', null, { 'aria-label': W.undo, title: W.undoTitle, 'aria-keyshortcuts': 'Control+Z', onclick: () => this.step('undo') });
    this.redoBtn = toolBtn('redo', null, { 'aria-label': W.redo, title: W.redoTitle, 'aria-keyshortcuts': 'Control+Y', onclick: () => this.step('redo') });
    this.confirm = el('div.dws-confirm', { role: 'group', 'aria-label': W.revert, hidden: true });
    this.line = el('span.dws-line', {});
    // the state chip: the short word is what is seen; the sentence is its name for a screen reader and its title
    this.stateShort = el('span.dws-state-label', { 'aria-hidden': 'true' });
    this.stateFull = el('span.sr-only', {});
    this.state = el('span.dws-state.dws-chip', {}, this.stateShort, this.stateFull);
    this.problems = el('ul.dws-problems', { 'aria-label': W.checks, hidden: true });
    this.summary = el('span.dws-checks.dws-chip', { role: 'status' });
    // the datapath editor (DS-4 step 5), shown only for a kit with `graph`; then the table editor
    this.graph = new DesignGraphEditor();
    this.editor = new DesignTableEditor();
    // a double-click on a control signal (or a decoder) in the drawing opens its table here, at its column
    this.graph.onOpenTable = (table, field) => {
      if (!this.editor.sections.has(table)) return false;
      this.tabs.select('tables');
      if (this.editor.focusField(table, field)) return true;
      this.tabs.select('datapath'); // no such column: the editor shows the net instead
      return false;
    };
    // the strip of instruction fields below the tables (step 4b): it outlines what the cell or header in focus, or under the pointer, reads
    this.strip = new DesignFieldStrip();
    this.editor.onSelect = (sel) => this.strip.show(sel);
    this.strip.onFlash = (ids, field) => this.editor.flash(ids, field); // activating a field box flashes the tables that read it
    // the explanations that need not stay on the page: one "?" button (src/ui/info-button.js)
    // (since 2026-11-22 also what Check design does without an exercise: its own "?" left the head row)
    this.help = infoButton([W.note, W.editor.note, W.editor.isaNote, W.checksRunBlocked, `${W.exercise.check}: ${W.exercise.standardNote}`], W.helpLabel, { glyph: '?' });
    // the two buttons that share the pane between the workspace and the drawing (the page owns the pane: they only raise onLayout)
    this.onLayout = onLayout ?? (() => {});
    this.layoutBtns = { workspace: el('button.dws-layout-btn', { type: 'button', onclick: () => this.pickLayout('workspace') }),
      drawing: el('button.dws-layout-btn', { type: 'button', onclick: () => this.pickLayout('drawing') }) };
    this.layoutBox = el('span.dws-layout', { role: 'group', 'aria-label': W.layout.group }, this.layoutBtns.workspace, this.layoutBtns.drawing);
    this.layout = 'split';
    this.setLayout('split');
    this.model = null;
    this.exerciseKey = null; // the open design exercise the block shows (setExercise)
    // Check design sits in the head row (the author, 2026-11-22: one row for the name, the chips, the actions and the layout); the exercise
    // block below it shows the exercise's title and task, and nothing for the standard check. A check's result is shown in the Checks tab,
    // which Check design opens (the author, 2026-11-23: less on the page)
    this.checkSlot = el('span.dws-check', { hidden: true });
    this.exBox = el('section.dws-exercise', { 'aria-label': W.exercise.region, hidden: true });
    this.resultSlot = el('section.dws-result-slot', { 'aria-label': W.exercise.standardRegion });
    // Esc inside the result closes it (the author, 2026-11-23: a result could not be closed)
    this.resultSlot.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || !this.hasResult()) return; // an open "?" pop-up takes its Esc first
      e.preventDefault(); e.stopPropagation(); // the page's Esc (layout restore) is not also applied
      this.closeCheck();
    });
    this.checked = null; // the design text a shown check result is of
    this.checkRun = 0; // counts the checks pressed: a result that a later one superseded is not shown
    this.problemsNone = el('p.dws-none', { text: W.problemsNone });
    const T = W.tabs;
    // DS-5 step 1: the generated RTL, read-only (only for a kit with `rtl`; generated while its tab is shown)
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
    this.tabs.show('datapath', false); // until the model says the kit has a drawing
    this.tabs.show('rtl', false); // until the model says the kit generates RTL
    this.tabInit = false; // the first update chooses the first tab: Datapath where there is one, else Tables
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

  /** A layout button pressed: the one that is on returns to the split; the page applies the choice and calls setLayout. */
  pickLayout(which) { this.onLayout(this.layout === which ? 'split' : which); }

  /** Show the layout the page has set ('split', 'workspace' or 'drawing'): each button's icon, name and pressed state. */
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

  /**
   * Show the task and "Check design" of the open design exercise, or (null) nothing. Called again with the same `key` (the exercise),
   * it changes nothing: a result shown stays.
   * @param {{title: string, task: string} | {standard: true} | null} info `standard`: no exercise, the architecture's standard check programs
   * @param {() => Promise<object>} onCheck runs the check and gives the architecture's result (contract DesignCheck)
   * @param {*} key identifies the exercise
   */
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
    // the standard check's heading is the button's tooltip (and the block's heading for a screen reader)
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
    this.exBox.classList.toggle('dws-ex-quiet', this.standard); // the standard check has no task: nothing below the head
    this.exBox.hidden = false;
  }

  /** Whether a check result (or its running note or failure) is shown. */
  hasResult() { return Boolean(this.result?.firstChild); }

  /** The ✕ that closes a check result. */
  closeButton() {
    const label = STRINGS.designWs.exercise.closeResult;
    return el('button.dws-result-close', { type: 'button', 'aria-label': label, title: `${label} (Esc)`, onclick: () => this.closeCheck() }, icon('close', { size: 14 }));
  }

  /**
   * Close the check result (the Checks tab keeps its list of problems); a check still running is not shown when it ends. Focus goes
   * back to Check design.
   */
  closeCheck() {
    if (!this.result) return;
    const hadFocus = this.resultSlot.contains(this.root.ownerDocument.activeElement);
    this.checkRun += 1;
    this.checked = null;
    this.stale = null;
    this.result.replaceChildren();
    if (hadFocus || this.root.ownerDocument.activeElement === this.root.ownerDocument.body) this.checkBtn?.focus();
  }

  /** Press Check design: the Checks tab opens, and the result (or the reason it could not run) replaces what was shown there. */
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

  /** Draw a check result (contract DesignCheck): the summary, what was compared, and each program with its first difference. */
  showCheck(r) {
    const EX = STRINGS.designWs.exercise;
    const passed = r.programs.filter((p) => p.pass).length;
    this.stale = el('p.note.dws-stale', { role: 'status', hidden: true, text: EX.stale });
    // the summary stays; what was compared (the count and the statement of the check) is behind a "?" beside it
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

  /** Undo or redo one step of the model's history; the table editor says so. */
  step(which) {
    if (!this.model?.[which]()) return;
    const ED = STRINGS.designWs.editor;
    this.editor.say(which === 'undo' ? ED.undone : ED.redone);
  }

  /** Redraw from the model (src/shell/design-workspace.js DesignWorkspace). */
  update(model) {
    const W = STRINGS.designWs;
    this.line.textContent = W.designLine(this.title, model.name);
    this.line.title = this.line.textContent; // shown in full when the head is narrow and the name is cut
    this.stateShort.textContent = model.edited ? W.stateEdited : W.stateBook;
    this.stateFull.textContent = model.edited ? W.isEdited : W.isBook;
    this.state.title = model.edited ? W.isEdited : W.isBook;
    this.state.classList.toggle('dws-edited', model.edited);
    this.revertBtn.disabled = !model.edited;
    this.revertBtn.title = model.edited ? W.revertTitle : W.revertDisabled;
    this.model = model;
    if (this.stale) this.stale.hidden = this.checked === null || model.kit.serialise(model.design) === this.checked; // a result is of the design checked
    const active = this.root.ownerDocument.activeElement;
    this.restoreBtn.disabled = !model.hasPrevious;
    this.restoreBtn.title = model.hasPrevious ? W.restoreTitle : W.restoreDisabled;
    this.undoBtn.disabled = !model.canUndo;
    this.undoBtn.title = model.canUndo ? W.undoTitle : W.undoDisabled;
    this.redoBtn.disabled = !model.canRedo;
    this.redoBtn.title = model.canRedo ? W.redoTitle : W.redoDisabled;
    // the button the student used is now disabled: focus stays in the panel (the other of undo and redo, else Open)
    if (active === this.restoreBtn && !model.hasPrevious) this.openBtn.focus();
    else if (active === this.undoBtn && !model.canUndo) (model.canRedo ? this.redoBtn : this.openBtn).focus();
    else if (active === this.redoBtn && !model.canRedo) (model.canUndo ? this.undoBtn : this.openBtn).focus();
    if (!model.edited) this.cancelConfirm();
    const errors = model.problems.filter((p) => p.severity === 'error').length;
    const warnings = model.problems.length - errors;
    // a compact chip, announced as a status; "Checks: " is for a screen reader; with an error the title says what it means (the "?" holds the same)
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
    this.editor.update(model); // before the list: it says which problems have a cell to go to
    this.strip.update(this.editor.map, this.editor.sel);
    this.problems.replaceChildren(...model.problems.map((p) => {
      const where = problemWhere(p);
      const body = [el('span.dws-sev', { text: p.severity === 'error' ? W.error : W.warning }), ' ',
        el('code', { text: p.code }), where ? ` (${where})` : '', ': ', p.message];
      // a problem with a cell in a table is a button: it moves focus to the cell (the cell is marked, and says the problem)
      const go = this.editor.canLocate(p);
      // DS-4 step 5: a problem about a component without a cell goes to the component in the datapath editor
      const toComp = !go && p.component !== undefined && this.graph.has(p.component);
      return el('li', { class: `dws-problem dws-${p.severity}` },
        go ? el('button.dws-goto', { type: 'button', title: W.problemGoto, onclick: () => { this.tabs.select('tables'); this.editor.focusProblem(p); } }, ...body)
          : toComp ? el('button.dws-goto', { type: 'button', title: W.problemGotoComponent, onclick: () => { this.tabs.select('datapath'); this.graph.locate(p.component); } }, ...body) : body);
    }));
  }

  /** The confirmation of Revert, in place; focus goes to the safe choice. */
  askRevert() {
    const W = STRINGS.designWs;
    const yes = el('button', { type: 'button', text: W.confirmYes, onclick: () => { this.cancelConfirm(false); this.onRevert(); } });
    const no = el('button', { type: 'button', text: W.confirmNo, onclick: () => this.cancelConfirm() });
    this.confirm.replaceChildren(el('span', { text: W.confirmRevert }), ' ', yes, ' ', no);
    this.confirm.hidden = false;
    no.focus();
  }

  /** Close the confirmation; focus returns to Revert unless the action went ahead (the button is then disabled). */
  cancelConfirm(focus = true) {
    if (this.confirm.hidden) return;
    this.confirm.hidden = true;
    this.confirm.replaceChildren();
    if (focus && !this.revertBtn.disabled) this.revertBtn.focus();
    else if (focus) this.openBtn.focus();
  }
}
