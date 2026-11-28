// design-workspace.js -- the shell's design workspace, its model (Design Studio DS-2 step 3; WS-U-049, WS-F-158; contract v16 DRAFT,
// Descriptor.designs): the working design of one design file entry, kept in the browser's storage, opened from a design file
// (any form the architecture's kit migrates), saved as `<name>.design.json`, reverted to the book's design, and carried in a
// share link as the base design's id and what differs (kit.overlay / kit.rebuild). The shell never reads a design's form: the
// architecture's kit (DesignKit, src/arch/contract.js) migrates, validates, serialises and compares it. No DOM; the storage is
// injected (src/ui/dom.js `store` in the page, a Map in the tests). Loaded on demand with the kit (WS-N-011): the page does not
// load it until the workspace is opened, or a design file or a link that carries a design is.
// A design with an error-level problem is never accepted from a file or a link. The working design a student edits (step 4: `edit`,
// DesignKit.tables / edit) may have errors while the student works on it; the view does not run it until they are gone (it says so
// and runs its own model; the problems are shown, not hidden), and it is kept in storage like any other.
// Undo and redo (step 4): every change of the working design (`setDesign`: an edit, an opened file, a link, Revert, Restore previous
// design) is one step of an in-memory history of UNDO_LIMIT steps, kept as file texts; the history is not kept over a reload.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

/** The file name extension of a saved design (the app's other JSON files are `.risc-vista.json`, settings, and exercises). */
export const DESIGN_EXTENSION = '.design.json';
/** How many steps Undo can take back (and Redo forward): the oldest is dropped beyond it. */
export const UNDO_LIMIT = 100;
/** Storage key of the working design of a design file entry (the page's `store` scopes it to the architecture). */
export const workingKey = (entry) => `pips.design.working.${entry.id}`;
/** Storage key of the workspace switch (on / off) of a design file entry. */
export const switchKey = (entry) => `pips.design.workspace.${entry.id}`;
/** Storage key of the edited design that an opened file, a link or a revert replaced (one level, as File > Restore previous text). */
export const previousKey = (entry) => `pips.design.previous.${entry.id}`;

/** Whether a parsed JSON file is a design file of this architecture (`format` is the file kind or the kind and a form number). */
export function isDesignFile(designs, json) {
  const f = json?.format;
  return typeof f === 'string' && (f === designs.fileKind || f.startsWith(`${designs.fileKind}/`));
}

/**
 * The result of reading a design: {ok: true, design, warnings} or {ok: false, code, detail?, problems?} with the code
 * 'json' (not JSON), 'format' (not a design file of this architecture), 'migrate' (the kit refused; detail: its message),
 * 'invalid' (error-level problems; `problems` has them all) or 'overlay' (a link's design does not fit its base; detail).
 * `kept` (only where the read design was made the working design: openText, restorePrevious): true when the edited design it replaced
 * was kept as the previous design.
 * @typedef {{ok: true, design: object, warnings: object[], kept?: boolean} | {ok: false, code: string, detail?: string, problems?: object[]}} DesignRead
 */

export class DesignWorkspace {
  /**
   * @param {{id: string}} entry a Descriptor.designs file
   * @param {object} kit what entry.load() resolved to (DesignKit)
   * @param {object} base the book's design (kit.shipped())
   * @param {{get: (k: string) => string | null, set: (k: string, v: string) => void}} storage
   * @param {string} fileKind Descriptor.designs.fileKind
   */
  constructor(entry, kit, base, storage, fileKind) {
    this.entry = entry;
    this.fileKind = fileKind;
    this.kit = kit;
    this.base = base;
    this.baseText = kit.serialise(base);
    this.storage = storage;
    this.design = base;
    this.problems = kit.validate(base);
    this.previous = null; // the file text of the edited design that the last opened file, link or revert replaced
    this.past = []; // the undo history: file texts of the designs before each step, oldest first (UNDO_LIMIT; not kept over a reload)
    this.future = []; // the redo history
    this.onChange = null; // called with the options of the change: ({run}), see setDesign
  }

  /** The workspace of an entry: loads its kit and the book's design, then takes the working design kept in storage, if it is usable. */
  static async create(entry, { storage, fileKind }) {
    const kit = await entry.load();
    const ws = new DesignWorkspace(entry, kit, await kit.shipped(), storage, fileKind);
    const kept = storage.get(workingKey(entry));
    if (kept) {
      try {
        // an edit in progress may hold errors (step 4): it is kept over a reload and shown with its problems; only a text the kit cannot
        // migrate (damaged, or another format) is the book's design
        ws.design = kit.migrate(JSON.parse(kept));
      } catch { /* an unreadable kept design is the book's */ }
      ws.problems = kit.validate(ws.design);
    }
    ws.previous = storage.get(previousKey(entry)) || null; // checked only when restored
    return ws;
  }

  /** Whether the working design differs from the book's. */
  get edited() { return this.kit.serialise(this.design) !== this.baseText; }

  get name() { return this.kit.name(this.design); }

  get errors() { return this.problems.filter((p) => p.severity === 'error'); }

  /** What the view runs: the working design, whether it is edited, its name, and the id of the design file entry it is the working design of (DS-3). */
  working() { return { design: this.design, edited: this.edited, name: this.name, id: this.entry.id }; }

  /** Whether an edited design that a file, a link or a revert replaced is kept (Restore previous design). */
  get hasPrevious() { return Boolean(this.previous); }

  /**
   * Take `design` as the working design (checked again, kept in storage, `onChange` called with `opts`). Errors are kept and shown.
   * `opts.run` (the shell passes it on to ViewInstance.useDesign): the design came from a file or a link, so the view runs it.
   */
  setDesign(design, opts = {}) {
    const before = this.kit.serialise(this.design);
    if (before !== this.kit.serialise(design)) { // a step of the undo history (every way a design is taken: an edit, a file, a link, Revert, Restore)
      this.past.push(before);
      if (this.past.length > UNDO_LIMIT) this.past.shift();
      this.future = [];
    }
    this.apply(design, opts);
  }

  /** Make `design` the working design: checked, kept in storage, `onChange` called. No history is made here. */
  apply(design, opts = {}) {
    this.design = design;
    this.problems = this.kit.validate(design);
    const text = this.kit.serialise(design);
    this.storage.set(workingKey(this.entry), text !== this.baseText ? text : '');
    this.onChange?.(opts);
  }

  /** Whether the architecture's kit offers the table editor (`tables` and `edit`). */
  get canEdit() { return typeof this.kit.tables === 'function' && typeof this.kit.edit === 'function'; }

  /** The editable tables of the working design (DesignKit.tables), [] where the kit has none. */
  tables() { return this.canEdit ? this.kit.tables(this.design) : []; }

  /** The instruction fields each table column reads (DesignKit.fields, step 4b), or null where the kit has none. */
  fields() { return typeof this.kit.fields === 'function' ? this.kit.fields(this.design) : null; }

  /** The mnemonics the kit lets a design declare ([] without `isaChoices`). */
  isaChoices() { return typeof this.kit.isaChoices === 'function' ? this.kit.isaChoices() : []; }

  /**
   * Apply one edit (DesignKit.edit) to the working design, as one undoable step; the design is checked again and shown with its
   * problems, errors included. Nothing is run here: the shell's `onChange` hands the edited design to the view.
   * @returns {{ok: true} | {ok: false, message: string}} refused (the kit's message), nothing changed
   */
  edit(op, opts = {}) {
    if (!this.canEdit) return { ok: false, message: 'This design cannot be edited here.' };
    let next;
    try { next = this.kit.edit(this.design, op); } catch (e) { return { ok: false, message: e?.message ?? String(e) }; }
    this.setDesign(next, opts);
    return { ok: true };
  }

  /**
   * The datapath editor's view of the working design (DS-4 step 5; contract v16 draft `DesignKit.graph`): the drawing, the components and
   * nets, the palette; null where the kit has none (the editor is then not shown). Computed once per design object.
   */
  graph() {
    if (typeof this.kit.graph !== 'function') return null;
    if (this.graphOf !== this.design) {
      this.graphOf = this.design;
      try { this.graphCache = this.kit.graph(this.design); } catch (e) { this.graphCache = { error: e?.message ?? String(e) }; }
    }
    return this.graphCache;
  }

  /**
   * The generated RTL of the working design (DS-5 step 1; contract v16 draft `DesignKit.rtl`): `{files, top, modules}`, or `{error}`
   * where it cannot be generated (a design with errors); null where the kit has none (no RTL tab). Computed once per design object.
   */
  rtl() {
    if (typeof this.kit.rtl !== 'function') return null;
    if (this.rtlOf !== this.design) {
      this.rtlOf = this.design;
      try { this.rtlCache = this.kit.rtl(this.design); } catch (e) { this.rtlCache = { error: e?.message ?? String(e) }; }
    }
    return this.rtlCache;
  }

  // --- DS-5 step 3: source-authoritative components (contract v16 draft, DesignKit.sources) ----------------------------------------
  // Starting, changing and stopping a component's RTL are edits (`edit({type: 'source-start' | 'source-set' | 'source-stop', ...})`,
  // undoable). Compiling is not: it changes no text; when it succeeds the design is checked again and handed to the view (`apply`).

  /** Whether the kit compiles RTL (the RTL tab then offers to edit a component's module). */
  get canSource() { return typeof this.kit.sources?.compile === 'function'; }

  /** Whether a component may become source-authoritative: {ok} or {ok: false, code, message}. */
  sourceCan(id) { return this.canSource ? this.kit.sources.can(this.design, id) : { ok: false, code: 'no-compiler', message: '' }; }

  /** The components that run their own RTL, sorted ([] without a compiler). */
  sourceIds() { return this.canSource ? this.kit.sources.ids(this.design) : []; }

  /** A component's RTL text in the working design, or null. */
  sourceText(id) { return this.canSource ? this.kit.sources.text(this.design, id) : null; }

  /** Whether the component's current text is compiled. */
  sourceCompiled(id) { return this.canSource && this.kit.sources.compiled(this.design, id); }

  /** The Yosys pack's size and whether it is cached (asked before the first download). */
  sourcePack() { return this.kit.sources.probe(); }

  /**
   * Compile one component's RTL: {ok, reason?, diagnostics}. A compile of a text that is no longer the design's (an edit came meanwhile)
   * changes nothing on the page; one that succeeds makes the design checked again and run (onChange).
   */
  async compileSource(id, opts = {}) {
    const design = this.design;
    const r = await this.kit.sources.compile(design, id, opts);
    if (r.ok && this.design === design) this.apply(design, {});
    return r;
  }

  /** Compile every component whose text has no netlist yet (a design opened from a file, or kept over a reload); true if any compiled. */
  async compileAllSources(opts = {}) {
    const design = this.design;
    const all = await this.kit.sources.compileAll(design, opts);
    const any = Object.values(all).some((r) => r.ok && !r.cached);
    if (any && this.design === design) this.apply(design, {});
    return all;
  }

  /** Stop a compile under way. */
  cancelCompile() { this.kit.sources?.cancel?.(); }

  /** DS-5 step 4: the kit's importer of RTL files (src/hdl/imported.js through the kit), or null; made once. */
  importer() { return (this.importerCache ??= this.kit.sources?.importer?.() ?? null); }

  get canUndo() { return this.past.length > 0; }

  get canRedo() { return this.future.length > 0; }

  /** Take the design as it was before the last step (a step: an edit, an opened file, a link, a revert or a restore). @returns {boolean} whether there was one */
  undo(opts = {}) {
    if (!this.past.length) return false;
    this.future.push(this.kit.serialise(this.design));
    if (this.future.length > UNDO_LIMIT) this.future.shift();
    this.apply(this.fromText(this.past.pop()), opts);
    return true;
  }

  /** Take the design that the last undo undid. @returns {boolean} whether there was one */
  redo(opts = {}) {
    if (!this.future.length) return false;
    this.past.push(this.kit.serialise(this.design));
    if (this.past.length > UNDO_LIMIT) this.past.shift();
    this.apply(this.fromText(this.future.pop()), opts);
    return true;
  }

  /** A design of the history (kept as file text; it may hold errors, so it is migrated, not read). */
  fromText(text) { return this.kit.migrate(JSON.parse(text)); }

  /** Keep `text` (null: nothing) as the previous design, in storage too. */
  setPrevious(text) {
    this.previous = text || null;
    this.storage.set(previousKey(this.entry), text || '');
  }

  /**
   * Make `design` the working design in place of the one held: an edited design that it replaces (and that differs from it) is kept as
   * the previous design, one level (the one kept before is dropped). Used for what a file, a link or a revert brings.
   * @returns {boolean} whether an edited design was kept
   */
  adopt(design, opts = {}) {
    const kept = this.edited && this.kit.serialise(design) !== this.kit.serialise(this.design);
    if (kept) this.setPrevious(this.kit.serialise(this.design));
    this.setDesign(design, opts);
    return kept;
  }

  /** Back to the book's design (the working design in storage is cleared); an edited design is kept as the previous one. @returns {boolean} kept */
  revert() { return this.adopt(structuredClone(this.base)); }

  /**
   * Swap the working design with the previous one (checked as an opened file is: refused, nothing changed, if it has an error). The
   * working design becomes the previous one if it is edited; else nothing is kept.
   * @returns {DesignRead | {ok: false, code: 'none'}}
   */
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

  /**
   * Read the text of a design file and, if it is accepted, make it the working design. A form-1 file is migrated. Refused with a
   * code for a file that is not JSON, not a design file, cannot be migrated, or has an error-level problem; warnings are
   * returned with the accepted design (WS-F-158).
   * @returns {DesignRead}
   */
  openText(text, opts = {}) {
    let json;
    try { json = JSON.parse(text); } catch (e) { return { ok: false, code: 'json', detail: e.message }; }
    const r = this.read(json);
    if (r.ok) r.kept = this.adopt(r.design, opts);
    return r;
  }

  /** @returns {DesignRead} a parsed design file checked (migrated, validated), nothing changed */
  read(json) {
    if (!isDesignFile({ fileKind: this.fileKind }, json)) return { ok: false, code: 'format' };
    let design;
    try { design = this.kit.migrate(json); } catch (e) { return { ok: false, code: 'migrate', detail: e.message }; }
    const problems = this.kit.validate(design);
    // DS-5 step 3: an error marked `pending` (RTL not compiled in this browser yet) is cleared by an action, not by an edit: the file is
    // taken with it, and the RTL is compiled once Yosys is here
    if (problems.some((p) => p.severity === 'error' && !p.pending)) return { ok: false, code: 'invalid', problems: problems.filter((p) => p.severity === 'error') };
    return { ok: true, design, warnings: problems.filter((p) => p.severity !== 'error') };
  }

  /** The file to save: `<name>.design.json` and the text (form of the kit, sorted keys). */
  saveFile() {
    const stem = this.name.replace(/[^\w.-]+/g, '-').replace(/^[.-]+/, '').slice(0, 64) || 'design';
    return { name: `${stem}${DESIGN_EXTENSION}`, text: this.kit.serialise(this.design) };
  }

  /**
   * What a share link carries (WS-F-122): null when the working design is the book's, false when it differs in more than a link can
   * carry (the kit's overlay: only tables and the instruction set), else {base: the entry's id, tables, isa?}.
   */
  overlay() {
    if (!this.edited) return null;
    const o = this.kit.overlay(this.design, this.base);
    return o ? { base: this.entry.id, ...o } : false;
  }

  /**
   * The design a link's overlay makes on the book's design, checked as a file's is. Nothing is changed (setDesign takes it).
   * @returns {DesignRead}
   */
  fromOverlay(overlay) {
    let design;
    try { design = this.kit.rebuild(structuredClone(this.base), overlay); } catch (e) { return { ok: false, code: 'overlay', detail: e.message }; }
    const problems = this.kit.validate(design);
    // DS-4 step 6: a design exercise that starts from an incomplete design (`incomplete: true`, SAP-1 to be built) is taken with its errors;
    // it runs once they are mended, as any edited design with an error
    // DS-5 step 5: an exercise that starts with RTL is taken with its `pending` error (not compiled yet), as a file is
    if (problems.some((p) => p.severity === 'error' && !p.pending) && overlay?.incomplete !== true) return { ok: false, code: 'invalid', problems: problems.filter((p) => p.severity === 'error') };
    return { ok: true, design, warnings: problems.filter((p) => p.severity !== 'error') };
  }
}
