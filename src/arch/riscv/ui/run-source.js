// run-source.js -- the run source of the multicycle and pipelined views (HDL Design Studio DS-3 step 3), as the single-cycle view has it
// (single-view.js, DS-1 step 4 and DS-2 step 3): "Run from" Teaching model, Generated design, Generated design with M. The run source is
// the teaching model (src/uarch/multi.js, pipe.js, the default) or the netlist generated from a design (design-multi.js, design-pipe.js:
// loaded on demand, WS-N-011). The choice of the generated design also names the design the design workspace follows (contract v16
// draft, ViewInstance.designEntry): "Generated design" is the book's processor (Descriptor.designs entry riscv-multi, riscv-pipe), "with
// M" its extension with a multiply and divide unit (riscv-multi-m, riscv-pipe-m); the teaching model is the base design's entry.
// This class holds what the choice needs and the note beside it; the view asks it (`refresh`, `canUse`) when it makes its model, and gives
// it the callbacks that make a model of the source chosen (`apply`). The design workspace hands it the working design (`useDesign`): an
// edited design is what "Generated design" then runs, and a design from a file or a link selects the source that runs it.
// The source the design cannot serve (a memory system, and for the pipelined view a predictor, early resolution or a hazard mode other
// than the complete one) leaves the option visible and disabled with the reason (W-D29); the note shows a short status and the caveats are
// behind a "?" button (the author's rule: notes go inside a "?" button, statuses stay visible).
// DS-3b step 5b: the application's own RV32IM processor (view `rv32i`, entry riscv-rv32im) has no teaching model, so its view runs the design only: the
// view is made with a design already loaded (`design`), the choice has one entry, the select is shown disabled with the reason, and a design that
// cannot be loaded (an edit with an error) leaves the standard design running, as the note says.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { el, store, download } from '../../../ui/dom.js';
import { infoButton } from '../../../ui/info-button.js';
import { PROFILES } from '../../../core/profiles.js';
import { RISCV_STRINGS as RV } from '../strings.js';

const R = RV.designRun;
/** The views that have the run source, with the entries (design files) their choices name; read by the tests. */
export const RUN_VIEWS = Object.freeze({
  multi: { prefix: 'mc', profile: 'ch07', module: () => import('../design-multi.js'), reasons: RV.multi.designUnavailable,
    choices: [{ value: 'design', entry: 'riscv-multi', label: R.runDesign }, { value: 'design-m', entry: 'riscv-multi-m', label: R.runDesignM }] },
  pipe: { prefix: 'pp', profile: 'ch08', module: () => import('../design-pipe.js'), reasons: RV.pipe.designUnavailable,
    choices: [{ value: 'design', entry: 'riscv-pipe', label: R.runDesign }, { value: 'design-m', entry: 'riscv-pipe-m', label: R.runDesignM }] },
  // no teaching model: the design is the only source (`only`), and nothing makes it unavailable (no reasons)
  rv32i: { prefix: 'rv', profile: 'rv32im', module: () => import('../design-rv32im.js'), reasons: {}, only: true,
    choices: [{ value: 'design', entry: 'riscv-rv32im', label: R.runDesign }] },
});

export class RunSource {
  /**
   * @param {object} o
   * @param {'multi' | 'pipe' | 'rv32i'} o.view
   * @param {object | null} [o.design] a design loaded before (designFrom's record), for a view without a teaching model (RUN_VIEWS `only`)
   * @param {() => string | null} o.unavailable the reason key the generated design cannot run with the view's settings now (design-source.js), or null
   * @param {() => void} o.apply the view makes a model of the source now chosen and restarts its program on it
   * @param {() => void} [o.onSource] called after the source changed, so that the shell redraws its panels and assembles for the design's instruction set
   * @param {() => (Promise<boolean | void> | boolean | void)} [o.onEntry] called when the student chose another "Run from": the shell moves the
   *   design workspace to the design's entry and hands the view the working design (`useDesign`); true when it did, which applies the source
   * @param {(text: string) => void} [o.message] a failure of the export, to the console
   */
  constructor({ view, unavailable, apply, onSource = null, onEntry = null, message = null, design = null }) {
    const v = RUN_VIEWS[view];
    this.view = view;
    this.v = v;
    this.only = Boolean(v.only); // no teaching model: the design is the only source
    this.unavailable = unavailable;
    this.apply = apply;
    this.onSource = onSource;
    this.onEntry = onEntry;
    this.message = message;
    this.key = `pips.${view}.source`;
    const stored = store.get(this.key);
    this.pref = this.only ? 'design' : v.choices.some((c) => c.value === stored) ? stored : 'model'; // as chosen: 'model', 'design' or 'design-m'
    this.design = this.only ? design : null; // the loaded design ({design, netlist, name, create, emit}), once chosen
    this.working = null; // the design workspace's edited design {design, edited, name, id}, when it is open and differs from the book's
    this.rev = 0; // counts the changes of the design and of the choice: a design loaded for an earlier one is never applied
    this.using = false; // the view's model is the generated design's
    this.modelDesign = null; // the design the model was made from (the view makes another model for another one)
    this.loading = false;
    this.failed = null;
    this.noteKey = null;
    const id = `${v.prefix}-run-note`;
    this.select = el('select', { 'aria-label': R.runFrom, 'aria-describedby': id, disabled: this.only, onchange: (e) => this.setSource(e.target.value) },
      this.only ? null : el('option', { value: 'model', text: R.runModel }), v.choices.map((c) => el('option', { value: c.value, text: c.label })));
    this.note = el('p.note.sc-run-note', { id, role: 'note', hidden: true });
    this.field = el('label.toggle', {}, `${R.runFrom} `, this.select);
  }

  /** The id of the `Descriptor.designs` entry the view follows: the design the choice names, the book's (base) design for the teaching model. */
  entryId() {
    return (this.v.choices.find((c) => c.value === this.pref) ?? this.v.choices[0]).entry;
  }

  /** The choice ('design' or 'design-m') that runs the design of an entry, or null for an entry of another view. */
  choiceOf(entry) {
    return this.v.choices.find((c) => c.entry === entry)?.value ?? null;
  }

  /** Whether the generated design is loaded and can run with the view's settings now. */
  canUse() {
    return this.pref !== 'model' && Boolean(this.design) && this.unavailable() === null;
  }

  /**
   * The source for the model the view is about to make: sets `using`. Returns true when it is not the source of the model made last (the
   * other source, or another design object), so that the view makes a new model.
   */
  refresh() {
    const next = this.canUse();
    const changed = next !== this.using || (next && this.modelDesign !== this.design);
    this.using = next;
    this.modelDesign = next ? this.design : null;
    return changed;
  }

  /**
   * The instruction set (`hardware.isa`, sorted) of the design that runs when it differs from the profile's (the design with M, or an edited
   * design that adds or removes an instruction): the assembler accepts these. Null while the teaching model runs and for a design with the
   * profile's own set (the book's processors), so that the program is not assembled again for nothing.
   */
  isa() {
    const d = this.using ? this.working?.design ?? this.design?.design : null;
    const isa = d?.hardware?.isa;
    if (!Array.isArray(isa)) return null;
    const own = PROFILES[this.v.profile].isa;
    return isa.length === own.size && isa.every((m) => own.has(m)) ? null : [...isa].sort();
  }

  /** What the view shows of the design in use: 'design' or 'design-m', or null. */
  get tag() {
    return this.using ? this.pref : null;
  }

  /** The status suffix of the view while the design runs ('' for the teaching model). */
  statusSuffix() {
    if (!this.using) return '';
    if (this.rtlIds().length) return R.statusRtl; // DS-5 step 3, WS-U-048: compiled RTL runs
    return this.working ? R.statusEdited : R.status[this.pref];
  }

  /** The components of the running design that run their own compiled RTL (hardware.sources), sorted; [] for none. */
  rtlIds() {
    return this.using && this.working ? Object.keys(this.working.design?.hardware?.sources ?? {}).sort() : [];
  }

  /** The select and the note as the settings are: the options disabled with their reason, the note naming the running source. */
  sync() {
    const why = this.unavailable();
    const reason = why ? this.v.reasons[why] : null;
    this.select.value = this.only || this.using || this.loading ? this.pref : 'model'; // the source that runs (or is being loaded)
    for (const o of this.select.querySelectorAll('option[value^="design"]')) {
      o.disabled = Boolean(why);
      o.title = reason ?? '';
    }
    this.select.title = reason ?? (this.only ? R.onlyDesign : '');
    let text = '';
    let info = null; // the caveats of a running design, behind a "?" button beside the short status
    if (this.loading) text = R.runLoading;
    else if (this.failed) text = this.only ? R.failedOnly(this.failed) : R.failed(this.failed);
    else if (this.using) {
      const rtl = this.rtlIds();
      text = rtl.length ? R.noteRtl(this.working.name, rtl) : this.working ? R.noteEdited(this.working.name) : R.note[this.pref];
      info = rtl.length ? R.infoRtl(this.working.name, rtl) : this.working ? R.infoEdited(this.working.name) : R.info[this.view][this.pref];
    } else if (this.pref !== 'model' && reason) text = R.fallback(reason);
    else if (reason) text = reason; // described by the select, not shown
    const hint = Boolean(this.working) && this.pref === 'model' && !this.loading; // an edited design waits for "Generated design"
    const hintText = hint ? R.editedHint(this.working.name, this.v.choices[0].label) : '';
    if (hint && !text) text = hintText;
    const key = JSON.stringify([text, info]);
    if (key !== this.noteKey) { // not drawn again while it is the same: an open pop-up stays
      this.noteKey = key;
      this.note.replaceChildren(...[el('span.sc-run-text', { text }), info ? infoButton(info, R.infoLabel, { glyph: '?' }) : null].filter(Boolean));
    }
    this.note.hidden = !(this.loading || this.failed || this.using || (this.pref !== 'model' && reason) || (hint && text === hintText));
  }

  /** A design chosen in an earlier visit is loaded now, off the default path (called by the view once it is built). */
  start() {
    if (this.pref !== 'model' && !(this.only && this.design)) this.setSource(this.pref); // a design loaded before the view was made needs no loading
  }

  /**
   * The student's choice of "Run from": remembered, the shell told (it moves the design workspace to the design's entry and hands over the
   * working design, which applies the source), else the design loaded here on first use; the program restarts on the new source.
   */
  async setSource(value) {
    this.pref = this.v.choices.some((c) => c.value === value) ? value : this.only ? 'design' : 'model';
    store.set(this.key, this.pref);
    const rev = (this.rev += 1);
    this.failed = null;
    this.design = null; // another design (or none): loaded again for the entry
    this.working = null; // the working design of the entry the shell hands over (useDesign) is not known yet
    if (this.onEntry) {
      this.sync();
      if ((await this.onEntry()) === true) return; // the shell called useDesign, which applies the source
      if (rev !== this.rev) return;
    }
    if (this.pref !== 'model' && (await this.ensureDesign()) === false) return; // superseded by a newer call, which applies the source
    this.applySource();
  }

  /**
   * Fetch the design and the modules that run it, the first time for this choice (dynamic import: the default page load does not).
   * @returns {Promise<boolean>} false when another call changed the choice or the working design meanwhile: the caller must not apply this one
   */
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
    if (rev !== this.rev) return false; // a stale design is never applied (useDesign may be called per edit)
    this.loading = false;
    if (failure === null) { this.design = design; return true; }
    this.failed = failure;
    // The shipped design that cannot load is remembered as the student's choice of the teaching model (DS-1). The student's edited design
    // that fails (an error in an edit) falls back for this run only: nothing is stored, and the choice stays, so that the next working
    // design (a fixed edit) is tried again. The design is null, so the model runs and the note says why.
    if (!working && !this.only) {
      this.pref = 'model';
      store.set(this.key, 'model');
    }
    return true;
  }

  /**
   * Contract v16 ViewInstance.useDesign: the design workspace is open with `working` ({design, edited, name, id}: the design of the entry the
   * view follows), or closed (null: the book's design). An edited design is what the generated design runs; the program restarts on it.
   * `opts.run`: the design came from a file or a link, so "Run from" is set to the design it is of, as if the student had chosen it (remembered),
   * unless the design is not available with the settings.
   */
  async useDesign(working, { run = false } = {}) {
    const rev = (this.rev += 1);
    if (run && working && this.choiceOf(working.id) && this.unavailable() === null) {
      this.pref = this.choiceOf(working.id);
      store.set(this.key, this.pref);
    }
    // the working design of another entry than the one the choice names is not this view's to run (the shell follows the choice)
    this.working = working?.edited && (working.id === undefined || working.id === this.entryId()) ? working : null;
    this.design = null;
    this.failed = null;
    this.loading = false; // a load of the design before this call is superseded
    if (this.pref !== 'model') {
      if ((await this.ensureDesign()) === false || rev !== this.rev) return;
      this.applySource();
    } else if (this.using) this.applySource(); // the choice went back to the teaching model
    else this.sync();
  }

  /** Use the source chosen, restarting the program on it (as another memory system does). */
  applySource() {
    this.apply();
    this.sync();
    this.onSource?.();
  }

  /** The generated SystemVerilog as one text file (the emitter's files in order), downloaded; the design is loaded first. */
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
