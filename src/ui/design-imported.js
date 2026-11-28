// design-imported.js -- imported RTL in the RTL tab of the design workspace (HDL Design Studio DS-5 step 4; draft WS-F-157: "Imported RTL
// is shown as a hierarchy with signal bindings, never as an editable teaching diagram"; WS-U-048: its runs are labelled RTL). The student
// opens SystemVerilog or Verilog files (with the header and memory files they read), chooses the top module and compiles it with the Yosys
// pack (the download notice of the RTL tab first); the instance hierarchy is listed; a signal-binding manifest (src/hdl/imported.js) names
// the signals shown, their names and formats, the clock, the reset and its active level: it starts with the top's ports, can be changed
// here, saved and opened as a file, and is checked against the compiled netlist (a stale signal is an error that stops the run). Run resets
// the design and records the chosen number of cycles into the waveform panel (src/ui/waveform.js), which Export VCD saves
// (src/shell/vcd.js). The files stay in this page (not in storage, not in links). The importer comes from the kit through the model
// (`model.importer()`): this module imports nothing of src/hdl/. Loaded with the design workspace, on demand (WS-N-011).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { el, download } from './dom.js';
import { STRINGS } from './strings.js';
import { WaveformPanel } from './waveform.js';
import { vcd } from '../shell/vcd.js';
import { icon } from './icons.js';

const MAX_FILE = 2 * 1024 * 1024;
const SAFE = /^[A-Za-z_][\w.-]*$/;

export class ImportedRtlView {
  /** @param {{agree: (size: string) => Promise<boolean>}} o the RTL tab's download notice */
  constructor({ agree }) {
    const I = STRINGS.designWs.rtl.imp;
    this.agree = agree;
    this.model = null;
    this.files = new Map(); // name -> text
    this.result = null; // the last compile: {ok, netlist, top, ...} or the failure
    this.compiledKey = null; // the files and top the result is of
    this.bindings = null;
    this.frames = null;
    this.input = el('input', { type: 'file', multiple: true, hidden: true, accept: '.sv,.v,.vh,.svh,.hex,.mem,.txt', 'aria-label': I.open,
      onchange: (e) => { const list = [...e.target.files]; e.target.value = ''; this.addFiles(list); } });
    this.manifestInput = el('input', { type: 'file', hidden: true, accept: '.json,application/json', 'aria-label': I.openManifest,
      onchange: (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) this.openManifest(f); } });
    this.fileList = el('ul.dimp-files', { 'aria-label': I.files });
    this.msg = el('p.drtl-status', { role: 'status', 'aria-live': 'polite' });
    this.topSel = el('select.dimp-top', { 'aria-label': I.top, onchange: () => this.sync() });
    this.compileBtn = el('button.primary', { type: 'button', text: I.compile, onclick: () => this.compile() });
    this.diags = el('ul.dimp-diags', { hidden: true });
    this.hier = el('ul.dimp-hier', { 'aria-label': I.hierarchy, tabindex: '0' }); // it scrolls: the arrow keys need it focusable (WS-U-030)
    this.netSel = el('select.dimp-net', { 'aria-label': I.signal });
    this.bindBtn = el('button', { type: 'button', text: I.bind, title: I.bindTitle, onclick: () => this.bind() });
    this.clockSel = el('select', { 'aria-label': I.clock, onchange: () => { this.bindings.clock = this.clockSel.value || null; this.checked(); } });
    this.resetSel = el('select', { 'aria-label': I.reset, onchange: () => this.setReset() });
    this.lowBox = el('input', { type: 'checkbox', onchange: () => this.setReset() });
    this.bindTable = el('table.dimp-binds');
    this.problems = el('ul.dimp-problems', { 'aria-label': I.problems, hidden: true });
    this.cyclesIn = el('input.dimp-cycles', { type: 'number', min: 1, max: 100000, value: 50, 'aria-label': I.cycles });
    this.runBtn = el('button.primary', { type: 'button', text: I.run, title: I.runTitle, onclick: () => this.run() });
    this.vcdBtn = el('button', { type: 'button', text: I.vcd, disabled: true, onclick: () => this.exportVcd() });
    this.waveHolder = el('div.dimp-wave');
    this.after = el('div.dimp-after', { hidden: true },
      el('h4', { text: I.hierarchy }), this.hier,
      el('h4', { text: I.bindings }),
      el('div.dimp-row', {}, el('label', {}, `${I.clock} `, this.clockSel), el('label', {}, `${I.reset} `, this.resetSel), el('label', {}, this.lowBox, ` ${I.activeLow}`)),
      el('div.dimp-row', {}, this.netSel, this.bindBtn,
        el('button', { type: 'button', text: I.openManifest, onclick: () => this.manifestInput.click() }),
        el('button', { type: 'button', text: I.saveManifest, onclick: () => this.saveManifest() }), this.manifestInput),
      el('div.dimp-scroll', {}, this.bindTable), this.problems,
      el('div.dimp-row', {}, el('label', {}, `${I.cycles} `, this.cyclesIn), this.runBtn, this.vcdBtn, el('span.dimp-src', { text: I.source })),
      this.waveHolder);
    this.root = el('section.dimp', { 'aria-label': I.region },
      el('div.drtl-bar', {},
        el('button.dws-tool', { type: 'button', title: I.openTitle, onclick: () => this.input.click() }, icon('folder', { size: 16 }), el('span', { text: I.open })),
        el('button.dws-tool', { type: 'button', title: I.clearTitle, onclick: () => this.clear() }, icon('trash', { size: 16 }), el('span', { text: I.clear })),
        this.input),
      el('p.dimp-note', { text: I.note }),
      this.fileList,
      el('div.dimp-row', {}, el('label', {}, `${I.top} `, this.topSel), this.compileBtn),
      this.msg, this.diags, this.after);
    this.sync();
  }

  update(model) { this.model = model; this.sync(); }

  key() { return JSON.stringify([[...this.files].sort(), this.topSel.value]); }

  async addFiles(list) {
    const I = STRINGS.designWs.rtl.imp;
    const notes = [];
    for (const f of list) {
      if (!SAFE.test(f.name)) { notes.push(I.badName(f.name)); continue; }
      if (f.size > MAX_FILE) { notes.push(I.tooBig(f.name)); continue; }
      this.files.set(f.name, await f.text());
    }
    this.msg.textContent = notes.join(' ');
    this.sync();
  }

  clear() { this.files.clear(); this.result = null; this.bindings = null; this.frames = null; this.msg.textContent = ''; this.sync(); }

  /** The file list, the modules to choose the top from, and what the last compile left. */
  sync() {
    const I = STRINGS.designWs.rtl.imp;
    const imp = this.model?.importer?.();
    this.fileList.replaceChildren(...(this.files.size ? [...this.files.keys()].sort().map((name) => el('li', {},
      el('span.drtl-name', { text: name }), imp && !imp.isSourceFile(name) ? el('span.drtl-users', { text: ` ${I.data}` }) : null, ' ',
      el('button.dws-tool.dws-tool-icon', { type: 'button', 'aria-label': I.remove(name), title: I.remove(name), onclick: () => { this.files.delete(name); this.sync(); } }, icon('close', { size: 14 })))) : [el('li.dws-none', { text: I.none })]));
    const mods = imp ? [...this.files].filter(([n]) => imp.isSourceFile(n)).flatMap(([, t]) => imp.modulesIn(t)) : [];
    const keep = mods.includes(this.topSel.value) ? this.topSel.value : this.result?.top && mods.includes(this.result.top) ? this.result.top : mods.at(-1);
    this.topSel.replaceChildren(...(mods.length ? [...new Set(mods)].map((m) => el('option', { value: m, text: m })) : [el('option', { value: '', text: I.noTop })]));
    if (keep) this.topSel.value = keep;
    this.compileBtn.disabled = !mods.length || !imp || this.busy;
    const ok = this.result?.ok;
    this.after.hidden = !ok;
    if (ok && this.compiledKey !== this.key()) this.msg.textContent = I.stale;
  }

  async compile() {
    const I = STRINGS.designWs.rtl.imp;
    const imp = this.model?.importer?.();
    const top = this.topSel.value;
    if (!imp || !top || this.busy) return;
    let pack;
    try { pack = await this.model.sourcePack(); } catch (e) { this.msg.textContent = STRINGS.designWs.rtl.failed.network(e.message); return; }
    if (pack.toDownload > 0 && !(await this.agree(`${(pack.toDownload / 1048576).toFixed(1)} MB`))) return;
    this.busy = true;
    this.msg.textContent = STRINGS.designWs.rtl.state.compiling;
    this.sync();
    const key = this.key();
    let r;
    try { r = await imp.compile(Object.fromEntries(this.files), top, { onProgress: (p) => { if (!p.done) this.msg.textContent = STRINGS.designWs.rtl.state.downloading(`${(p.loaded / 1048576).toFixed(1)} MB`, `${(p.total / 1048576).toFixed(1)} MB`); } }); } catch (e) {
      r = { ok: false, reason: 'failed', diagnostics: [], detail: e.message, code: e.code };
    }
    this.busy = false;
    this.result = r;
    this.compiledKey = key;
    this.frames = null;
    const F = STRINGS.designWs.rtl.failed;
    this.diags.hidden = !(r.diagnostics ?? r.warnings ?? []).length;
    this.diags.replaceChildren(...(r.ok ? r.warnings : r.diagnostics ?? []).map((d) => el(`li.dws-problem.dws-${d.severity}`, {},
      el('span.dws-sev', { text: d.severity === 'error' ? STRINGS.designWs.error : STRINGS.designWs.warning }), ' ',
      d.file ? `${STRINGS.designWs.rtl.diagAt(d.file, d.line, d.column)}: ` : '', d.message)));
    if (r.ok) {
      this.msg.textContent = I.compiled(r.top, r.cells);
      // the bindings kept when they still fit, else the importer's first manifest
      const keep = this.bindings && this.bindings.top === r.top ? this.bindings : null;
      this.bindings = keep ?? imp.defaultBindings(r.netlist, r.top);
      this.drawAfter(imp, r);
    } else {
      this.msg.textContent = r.code === 'network' ? F.network(r.detail ?? '') : r.code === 'integrity' ? F.integrity
        : typeof F[r.reason] === 'function' ? F[r.reason](r.detail ?? '') : F[r.reason] ?? F.failed(r.detail ?? '');
    }
    this.sync();
  }

  drawAfter(imp, r) {
    const I = STRINGS.designWs.rtl.imp;
    this.hier.replaceChildren(...imp.hierarchyOf(r.netlist, r.top).map((h) => {
      const li = el('li', { 'aria-level': String(h.depth + 1) }, I.hierItem(h.name, h.signals));
      li.style.paddingLeft = `${h.depth}rem`; // the depth, set through the style object (no inline style attribute)
      return li;
    }));
    const { nets, ports } = imp.netsOf(r.netlist, r.top);
    this.netSel.replaceChildren(...nets.filter((n) => n.width <= 32).map((n) => el('option', { value: n.path, text: `${n.path} [${n.width}]` })));
    const ins = ports.filter((p) => p.dir === 'in' && p.width === 1);
    const opts = (sel, value) => { sel.replaceChildren(el('option', { value: '', text: I.noSignal }), ...ins.map((p) => el('option', { value: p.name, text: p.name }))); sel.value = value ?? ''; };
    opts(this.clockSel, this.bindings.clock);
    opts(this.resetSel, this.bindings.reset?.name);
    this.lowBox.checked = this.bindings.reset?.active === 0;
    this.checked();
  }

  setReset() {
    const name = this.resetSel.value;
    this.bindings.reset = name ? { name, active: this.lowBox.checked ? 0 : 1 } : null;
    this.checked();
  }

  bind() {
    const imp = this.model.importer();
    const path = this.netSel.value;
    if (!path || this.bindings.signals.length >= imp.MAX_BOUND) return;
    const n = imp.netsOf(this.result.netlist, this.result.top).nets.find((x) => x.path === path);
    let name = path; let k = 2;
    while (this.bindings.signals.some((s) => s.name === name)) name = `${path}_${k++}`;
    this.bindings.signals.push({ path, width: n.width, name, format: n.width === 1 ? 'unsigned' : 'hex' });
    this.checked();
  }

  /** The bindings table (name and format editable) and the problems of the manifest against the netlist. */
  checked() {
    const I = STRINGS.designWs.rtl.imp;
    const imp = this.model.importer();
    const b = this.bindings;
    this.bindTable.replaceChildren(
      el('thead', {}, el('tr', {}, el('th', { text: I.colName }), el('th', { text: I.colPath }), el('th', { text: I.colWidth }), el('th', { text: I.colFormat }), el('th', {}))),
      el('tbody', {}, b.signals.map((s, k) => el('tr', {},
        el('td', {}, el('input', { type: 'text', value: s.name, 'aria-label': `${I.colName}: ${s.path}`, onchange: (e) => { s.name = e.target.value; this.checked(); } })),
        el('td.mono', { text: s.path }), el('td', { text: String(s.width) }),
        el('td', {}, el('select', { 'aria-label': `${I.colFormat}: ${s.name}`, onchange: (e) => { s.format = e.target.value; this.checked(); } },
          imp.FORMATS.map((f) => el('option', { value: f, text: I.formats[f], selected: f === s.format })))),
        el('td', {}, el('button.dws-tool.dws-tool-icon', { type: 'button', 'aria-label': I.unbind(s.name), title: I.unbind(s.name), onclick: () => { b.signals.splice(k, 1); this.checked(); } }, icon('close', { size: 14 })))))));
    const problems = imp.checkBindings(b, this.result.netlist);
    this.problems.hidden = !problems.length;
    this.problems.replaceChildren(...problems.map((p) => el('li.dws-problem.dws-error', {}, el('span.dws-sev', { text: STRINGS.designWs.error }), ' ', el('code', { text: p.code }), ': ', p.message)));
    this.runBtn.disabled = problems.length > 0;
  }

  async openManifest(file) {
    const I = STRINGS.designWs.rtl.imp;
    try {
      const b = JSON.parse(await file.text());
      if (b?.format !== this.model.importer().BINDINGS_FORMAT) throw new Error(b?.format ?? 'no format');
      this.bindings = b;
      if (this.result?.ok) this.drawAfter(this.model.importer(), this.result);
    } catch (e) { this.msg.textContent = I.manifestBad(e.message); }
  }

  saveManifest() {
    if (!this.bindings) return;
    download(`${this.bindings.top}.bindings.json`, `${JSON.stringify(this.bindings, null, 2)}\n`, 'application/json');
  }

  run() {
    const I = STRINGS.designWs.rtl.imp;
    const imp = this.model.importer();
    let r;
    try { r = imp.run(this.result.netlist, this.bindings); } catch (e) { this.msg.textContent = e.message; return; }
    const n = Math.max(1, Math.min(100000, Number(this.cyclesIn.value) || 50));
    this.frames = r.frames(n);
    this.signals = r.signals();
    const fmt = new Map(this.bindings.signals.map((s) => [s.name, s]));
    const format = (name, v) => {
      const s = fmt.get(name);
      if (!s) return null;
      if (s.format === 'unsigned') return String(v >>> 0);
      if (s.format === 'signed') return String(s.width >= 32 ? v | 0 : v >= 2 ** (s.width - 1) ? v - 2 ** s.width : v);
      if (s.format === 'binary') return (v >>> 0).toString(2).padStart(s.width, '0');
      return (v >>> 0).toString(16).padStart(Math.ceil(s.width / 4), '0');
    };
    this.wave = new WaveformPanel({ id: 'imported-rtl', signals: this.signals, defaults: this.signals.map((s) => s.name), format,
      onGoTo: (k) => this.wave.update(this.frames, k) });
    this.wave.setSignals(this.signals);
    this.wave.chosen = this.signals.map((s) => s.name);
    this.waveHolder.replaceChildren(this.wave.root);
    this.wave.update(this.frames, this.frames.length - 1);
    this.vcdBtn.disabled = false;
    this.msg.textContent = I.ran(this.frames.length);
  }

  exportVcd() {
    if (!this.frames) return;
    download(`${this.bindings.top}.vcd`, vcd(this.frames, this.signals, { module: this.bindings.top, comment: STRINGS.designWs.rtl.imp.source }), 'text/plain');
  }
}
