// three-stage-view.js -- the Hazard3 module's three-stage view (HDL Design Studio DS-7 step 3, roadmap §9.9; decisions F2, G1 of 2026-11-26):
// Hazard3 v1.1.1's RTL (the pack's netlist, model.js) clock cycle by clock cycle, drawn as its three stages F, X and M with what the nets of
// the signal map (signals.js) hold: the fetch, the instruction in X and in M with their PCs, a stall and why, an empty stage, the operand
// bypass from M or from the write-back register, a jump or a trap redirecting the fetch, the register file's write. The drawing is the
// application's own (C4: not Hazard3's documentation figures). Tabs: what happens in this cycle, the stages cycle by cycle, every signal.
// Loaded with its tab (WS-N-011); the netlist with it (index.js, pack.js). Explanations behind "?" buttons.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { STOP } from '../../contract.js';
import { el } from '../../../ui/dom.js';
import { infoButton } from '../../../ui/info-button.js';
import { disassembleAlias } from '../../../asm/disassembler.js';
import { H3Model, CYCLE_LIMIT } from '../model.js';
import { ALL_SIGNALS, WAVE_DEFAULTS } from '../signals.js';
import { CAUSES, MEM_WORDS } from '../soc.js';
import { HAZARD3_STRINGS as H } from '../strings.js';

const S = H.stages;
const NS = 'http://www.w3.org/2000/svg';
function s(tag, attrs = {}, ...children) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) n.setAttribute(k, v);
  for (const c of children.flat()) if (c !== null && c !== undefined) n.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return n;
}
const hex = (v) => `0x${(v >>> 0).toString(16).padStart(8, '0')}`;
const dis = (w, pc) => disassembleAlias(w >>> 0, pc >>> 0, 'abi');
const REG_IDS = Array.from({ length: 32 }, (_, i) => `x${i}`);

const STYLE = `
.h3-view { flex: 1 1 0; min-height: 10rem; display: flex; flex-direction: column; position: relative; overflow: hidden; }
.h3-svg { width: 100%; height: auto; max-height: 100%; font-family: var(--font-code); }
.h3-bg { fill: var(--surface); }
.h3-stage { fill: var(--fig-fill); stroke: var(--text); stroke-width: 1.2; }
.h3-st.h3-stall .h3-stage { stroke: var(--warning); stroke-width: 2.6; }
.h3-st.h3-empty .h3-stage { fill: var(--surface-2); stroke-dasharray: 5 3; }
.h3-name { font: 600 13px var(--font-ui); fill: var(--text); }
.h3-instr { font-size: 15px; fill: var(--text); }
.h3-st.h3-empty .h3-instr { fill: var(--muted); }
.h3-pc { font-size: 11.5px; fill: var(--muted); }
.h3-badge { font: 600 11px var(--font-ui); fill: var(--accent); }
.h3-st.h3-stall .h3-badge { fill: var(--warning); }
.h3-st.h3-empty .h3-badge { fill: var(--muted); }
.h3-small { font: 10.5px var(--font-ui); fill: var(--muted); }
.h3-reg { fill: var(--surface-3); stroke: var(--border-strong); }
.h3-reg-t { font-size: 10px; fill: var(--text); }
.h3-flow { fill: none; stroke: var(--border-strong); stroke-width: 2; }
.h3-head { fill: var(--border-strong); }
.h3-path .h3-line { fill: none; stroke: var(--border-strong); stroke-width: 1.4; stroke-dasharray: 4 3; }
.h3-path .h3-arrow { fill: var(--border-strong); }
.h3-path .h3-lbl { font: 10.5px var(--font-ui); fill: var(--muted); }
.h3-path.h3-on .h3-line { stroke: var(--accent); stroke-width: 2.6; stroke-dasharray: none; }
.h3-path.h3-on .h3-arrow { fill: var(--accent); }
.h3-path.h3-on .h3-lbl { fill: var(--text); font-weight: 600; }
.h3-path.h3-redirect.h3-on .h3-line { stroke: var(--warning); } .h3-path.h3-redirect.h3-on .h3-arrow { fill: var(--warning); }
.h3-rf { fill: var(--surface-2); stroke: var(--text); stroke-width: 1.1; }
.h3-rf.h3-on { stroke: var(--accent); stroke-width: 2.4; }
.h3-caption { font: 11px var(--font-ui); fill: var(--text); }
.h3-tab table { border-collapse: collapse; } .h3-tab td, .h3-tab th { padding: 2px 8px; text-align: left; vertical-align: top; }
.h3-tab tr.h3-now td { background: var(--changed-bg); }
.h3-tab .h3-stall-c { color: var(--warning); font-weight: 600; }
.h3-tab p { margin: 0.4em 0; }
.h3-tab .h3-grid td { white-space: nowrap; font-size: 0.9em; }
.h3-tab h3 { font-size: 1em; margin: 0.6em 0 0.3em; }
.h3-note-row { display: flex; gap: 0.5em; align-items: center; }
`;

// the drawing's frame: three stage boxes, the pipeline registers between them, the register file under M
const VIEW = { w: 960, h: 380 };
const BOX = { F: { x: 20, y: 90, w: 270, h: 150 }, X: { x: 345, y: 90, w: 270, h: 150 }, M: { x: 670, y: 90, w: 270, h: 150 } };
const REGS = { cir: { x: 298, y: 120, w: 38, h: 90 }, xm: { x: 623, y: 120, w: 38, h: 90 } };
const RF = { x: 670, y: 300, w: 270, h: 54 };

/** An arrow path with its head and label; `cls` adds a kind (h3-redirect). */
function arrow(d, end, dir, label, lx, ly, cls = '') {
  const [ex, ey] = end;
  const head = dir === 'left' ? `M${ex} ${ey} l9 -5 v10 z` : dir === 'right' ? `M${ex} ${ey} l-9 -5 v10 z` : dir === 'up' ? `M${ex} ${ey} l-5 9 h10 z` : `M${ex} ${ey} l-5 -9 h10 z`;
  const lbl = s('text', { class: 'h3-lbl', x: lx, y: ly, 'text-anchor': 'middle' }, label);
  const g = s('g', { class: `h3-path ${cls}` }, s('path', { class: 'h3-line', d }), s('path', { class: 'h3-arrow', d: head }), lbl);
  return { g, lbl };
}

export class ThreeStageView {
  /**
   * @param {object | null} netlist the pack's netlist (pack.js loadNetlist), or null when it could not be loaded
   * @param {Error | null} [failed] why it could not
   */
  constructor(netlist, failed = null) {
    this.failed = failed;
    this.model = netlist ? new H3Model(netlist) : null;
    this.netlist = netlist;
    this.program = null;
    this.loaded = false;
    this.svg = s('svg', { class: 'h3-svg', viewBox: `0 0 ${VIEW.w} ${VIEW.h}`, role: 'img', 'aria-label': S.drawingName, focusable: 'false' });
    this.status = el('span.dp-status.mono');
    this.stagesBox = el('div.h3-tab.scroll');
    this.diagramBox = el('div.h3-tab.scroll');
    this.signalsBox = el('div.h3-tab.scroll');
    this.headerTools = el('span.h3-note-row', {}, infoButton(S.about, S.aboutLabel, { glyph: '?' }));
    this.root = el('div.h3-view', {}, el('style', { text: STYLE }), this.svg);
    this.build();
    this.render();
  }

  build() {
    const p = this.parts = {};
    const kids = [s('rect', { class: 'h3-bg', x: 0, y: 0, width: VIEW.w, height: VIEW.h })];
    // the flow F -> fd_cir -> X -> xm -> M
    const mid = BOX.F.y + BOX.F.h / 2;
    for (const [x0, x1] of [[BOX.F.x + BOX.F.w, REGS.cir.x], [REGS.cir.x + REGS.cir.w, BOX.X.x], [BOX.X.x + BOX.X.w, REGS.xm.x], [REGS.xm.x + REGS.xm.w, BOX.M.x]]) {
      kids.push(s('path', { class: 'h3-flow', d: `M${x0} ${mid} H${x1 - 8}` }), s('path', { class: 'h3-head', d: `M${x1} ${mid} l-9 -5 v10 z` }));
    }
    for (const [id, r] of Object.entries(REGS)) {
      kids.push(s('rect', { class: 'h3-reg', x: r.x, y: r.y, width: r.w, height: r.h, rx: 2 }),
        s('text', { class: 'h3-reg-t', x: r.x + r.w / 2, y: r.y + r.h + 13, 'text-anchor': 'middle' }, S[id]));
    }
    // the stages
    for (const [id, b] of Object.entries(BOX)) {
      const g = s('g', { class: 'h3-st' });
      const instr = s('text', { class: 'h3-instr', x: b.x + 12, y: b.y + 58 });
      const pc = s('text', { class: 'h3-pc', x: b.x + 12, y: b.y + 80 });
      const badge = s('text', { class: 'h3-badge', x: b.x + 12, y: b.y + 106 });
      const note = s('text', { class: 'h3-small', x: b.x + 12, y: b.y + 128 });
      g.append(s('rect', { class: 'h3-stage', x: b.x, y: b.y, width: b.w, height: b.h, rx: 6 }),
        s('text', { class: 'h3-name', x: b.x + 12, y: b.y + 24 }, S.names[id]), instr, pc, badge, note);
      kids.push(g);
      p[id] = { g, instr, pc, badge, note };
    }
    // the register file under M, and the write-back into it
    p.rf = s('rect', { class: 'h3-rf', x: RF.x, y: RF.y, width: RF.w, height: RF.h, rx: 4 });
    p.rfText = s('text', { class: 'h3-instr', x: RF.x + 12, y: RF.y + 36 });
    kids.push(p.rf, s('text', { class: 'h3-small', x: RF.x + 12, y: RF.y + 16 }, S.regfile), p.rfText);
    const wbx = BOX.M.x + BOX.M.w / 2;
    p.wb = arrow(`M${wbx} ${BOX.M.y + BOX.M.h} V${RF.y - 9}`, [wbx, RF.y], 'down', '', wbx + 60, RF.y - 22);
    // the bypass into X's operands: from xm (M) and from the write-back register (mw)
    const bx = BOX.X.x + 70; const by = BOX.X.y + BOX.X.h;
    p.byXm = arrow(`M${BOX.M.x + 40} ${BOX.M.y + BOX.M.h} V${by + 30} H${bx + 50} V${by + 9}`, [bx + 50, by], 'up', S.bypassXm, (BOX.M.x + 40 + bx + 50) / 2, by + 24);
    p.byMw = arrow(`M${RF.x + 20} ${RF.y + RF.h / 2} H${bx} V${by + 9}`, [bx, by], 'up', S.bypassMw, (RF.x + bx) / 2 + 40, RF.y + RF.h / 2 - 6);
    // the redirect of the fetch: a jump from X, a trap from M
    const fy = BOX.F.y; const fx = BOX.F.x + BOX.F.w / 2;
    p.jump = arrow(`M${BOX.X.x + BOX.X.w / 2} ${fy} V${fy - 26} H${fx + 20} V${fy - 9}`, [fx + 20, fy], 'down', '', (BOX.X.x + fx) / 2 + 60, fy - 32, 'h3-redirect');
    p.trap = arrow(`M${BOX.M.x + BOX.M.w / 2} ${fy} V${fy - 56} H${fx - 20} V${fy - 9}`, [fx - 20, fy], 'down', '', (BOX.M.x + fx) / 2 + 40, fy - 62, 'h3-redirect');
    kids.push(p.wb.g, p.byXm.g, p.byMw.g, p.jump.g, p.trap.g);
    p.caption = s('text', { class: 'h3-caption', x: 20, y: VIEW.h - 10 });
    kids.push(p.caption);
    this.svg.replaceChildren(...kids);
  }

  // --- the contract's view ----------------------------------------------------------------------------------------------
  load(program) {
    this.program = program;
    this.loaded = Boolean(program && this.model);
    if (this.model) this.model.load(program ?? null);
  }

  reset() { this.load(this.program); }

  step() {
    if (!this.loaded) return STOP.HALT;
    const r = this.model.step();
    return r === 'step' ? STOP.NONE : r === 'halt' ? STOP.HALT : STOP.ERROR;
  }

  back() { return this.loaded && this.model.back(); }

  /** One instruction: cycles until one more instruction has left X (x_instr_ret), or a stop. */
  stepInstruction() {
    if (!this.loaded) return STOP.HALT;
    const m = this.model; const n = m.retired;
    let r = STOP.NONE;
    while (r === STOP.NONE && m.retired === n) r = this.step();
    return r;
  }

  /** Back to the cycle at which the last instruction left X. */
  backInstruction() {
    if (!this.loaded || this.model.cycle === 0) return false;
    const m = this.model; const now = m.retired;
    let k = m.cycle - 1;
    while (k > 0 && (m.retiredAt[k] ?? 0) >= now) k -= 1;
    return m.goTo(k);
  }

  state() {
    if (!this.loaded) return null;
    const m = this.model; const c = m.evaluate().signals; const last = m.last;
    const out = String.fromCharCode(...m.output);
    return {
      pc: c.d_pc >>> 0, instruction: c.d_starved ? (c['view.m_valid'] ? c['view.m_pc'] : c.d_pc) >>> 0 : c.d_pc >>> 0,
      cycle: m.cycle, retired: m.retired, halted: m.halted, error: m.error, dropped: 0,
      registers: Object.fromEntries(REG_IDS.map((r, i) => [r, m.x[i]])),
      changed: last?.reg ? [REG_IDS[last.reg.rd]] : [],
      written: last?.store ? { address: last.store.addr, size: 4 } : null,
      output: out, outputDropped: 0,
    };
  }

  stopMessage(stop) {
    if (stop === STOP.ERROR && this.model?.error) return S.stopped.limit(CYCLE_LIMIT);
    if (stop !== STOP.HALT || !this.model?.stop) return null;
    const m = this.model; const st = m.stop;
    if (st.kind === 'exit') return S.stopped.exit(st.code, m.cycle, m.retired);
    if (st.kind === 'trap') return S.stopped.trap(CAUSES[st.cause] ?? `cause ${st.cause}`, hex(st.pc), m.cycle);
    return S.stopped.halt(hex(st.pc ?? 0), m.cycle, m.retired);
  }

  counters() {
    if (!this.loaded) return [];
    const m = this.model; const k = m.cycle; const C = S.counters;
    return [[C.stalls, m.stallsAt[k] ?? 0], [C.bubbles, m.bubblesAt[k] ?? 0], [C.jumps, m.jumpsAt[k] ?? 0]];
  }

  /** The load or store X starts in this cycle (its address phase). */
  dataAccess() {
    if (!this.loaded || this.model.halted) return null;
    const c = this.model.evaluate().signals;
    if (!c.bus_aph_req_d) return null;
    const f3 = (c.fd_cir >>> 12) & 3;
    return { address: c.bus_haddr_d >>> 0, size: f3 === 0 ? 1 : f3 === 1 ? 2 : 4, write: Boolean(c.bus_hwrite_d) };
  }

  /** The address at which a breakpoint stops a run: an instruction's first cycle in X. */
  breakAt() {
    if (!this.loaded) return null;
    const m = this.model; const c = m.evaluate().signals;
    if (c.d_starved) return null;
    const prev = m.cycle ? m.at[m.cycle - 1]?.x : null;
    return prev && prev.pc === c.d_pc >>> 0 && prev.instr === c.fd_cir ? null : c.d_pc >>> 0;
  }

  /** The SRAM as the memory panel reads it. */
  memoryPort() {
    if (!this.loaded) return null;
    const sram = this.model.run.sram;
    const byte = (a) => (a >>> 2 < MEM_WORDS ? (sram.get(a >>> 2) >>> ((a & 3) * 8)) & 0xff : 0);
    return { read: (address, size) => { let v = 0; for (let i = size - 1; i >= 0; i--) v = v * 256 + byte((address + i) >>> 0); return v >>> 0; } };
  }

  /** A fresh model of the program for the waveform and the VCD export. */
  exportModel() {
    const m = this.netlist ? new H3Model(this.netlist) : null;
    if (m) m.load(this.program ?? { segments: [] });
    return { model: m ?? { step: () => 'halt', evaluate: () => ({ signals: {} }) }, signals: ALL_SIGNALS, module: 'h3_soc', label: S.label };
  }

  // --- drawing --------------------------------------------------------------------------------------------------------
  render() {
    const p = this.parts;
    if (!this.model || !this.loaded) {
      for (const id of ['F', 'X', 'M']) {
        p[id].g.setAttribute('class', 'h3-st h3-empty');
        p[id].instr.textContent = id === 'X' && this.failed ? '' : S.empty; p[id].pc.textContent = ''; p[id].badge.textContent = ''; p[id].note.textContent = '';
      }
      p.caption.textContent = this.failed ? S.packFailed(this.failed.message) : S.reasons.noProgram;
      for (const a of [p.wb, p.byXm, p.byMw, p.jump, p.trap]) a.g.classList.remove('h3-on');
      p.rfText.textContent = S.noWrite;
      this.status.textContent = '';
      this.renderTabs(null);
      return;
    }
    const m = this.model; const c = m.evaluate().signals;
    const stage = (id, cls, instr, pc, badge, note) => {
      const q = p[id];
      q.g.setAttribute('class', `h3-st ${cls}`);
      q.instr.textContent = instr; q.pc.textContent = pc; q.badge.textContent = badge; q.note.textContent = note;
    };
    // F: the fetch's address phase, the FIFO and the buffer
    const fifo = c['frontend.fifo_full'] ? S.fifoState.full : c['frontend.fifo_empty'] ? S.fifoState.empty : S.fifoState.partly;
    stage('F', c.bus_aph_req_i ? '' : 'h3-empty', c.bus_aph_req_i ? S.fetching(hex(c.bus_haddr_i)) : S.noFetch, '',
      c.bus_aph_req_i && !c.bus_aph_ready_i ? S.state.stalled : c.bus_aph_req_i ? S.state.running : S.state.held, S.fifo(fifo, c['frontend.buf_level']));
    // X
    const xWhy = this.stallWhy(c);
    if (c.d_starved) stage('X', 'h3-empty', S.empty, '', S.state.bubble, '');
    else stage('X', c.x_stall ? 'h3-stall' : '', dis(c.fd_cir, c.d_pc), `PC ${hex(c.d_pc)}`, c.x_stall ? S.state.stalled : S.state.running, c.x_stall ? xWhy : '');
    // M (derived: Hazard3 keeps no instruction in M)
    if (!c['view.m_valid']) stage('M', 'h3-empty', S.empty, '', S.state.bubble, '');
    else stage('M', c.m_stall ? 'h3-stall' : '', dis(c['view.m_instr'], c['view.m_pc']), `PC ${hex(c['view.m_pc'])}`, c.m_stall ? S.state.stalled : S.state.running, c.m_stall ? S.why.memory : '');
    // paths
    const on = (a, yes, label = null) => { a.g.classList.toggle('h3-on', Boolean(yes)); if (label !== null) a.lbl.textContent = label; };
    const sel = (b) => (c.x_rs1_select_regs_xm_mw & b) || (c.x_rs2_select_regs_xm_mw & b);
    on(p.byXm, !c.d_starved && sel(2));
    on(p.byMw, !c.d_starved && sel(1));
    on(p.jump, c.x_jump_req && !c.m_trap_enter_vld, c.x_jump_req ? S.jump(hex(c.x_jump_target)) : '');
    on(p.trap, c.m_trap_enter_vld, c.m_trap_enter_vld ? S.trap(hex(c.m_trap_addr)) : '');
    on(p.wb, c['regs.wen'] && c['regs.waddr']);
    p.rf.classList.toggle('h3-on', Boolean(c['regs.wen'] && c['regs.waddr']));
    p.rfText.textContent = c['regs.wen'] && c['regs.waddr'] ? S.write(c['regs.waddr'], hex(c['regs.wdata'])) : S.noWrite;
    p.caption.textContent = S.caption(m.cycle);
    this.status.textContent = S.caption(m.cycle);
    this.renderTabs(c);
  }

  /** Why X is stalled, from the stall nets. */
  stallWhy(c) {
    if (c.x_stall_on_raw) return S.why.raw;
    if (c.x_stall_muldiv) return S.why.muldiv;
    if (c.x_stall_on_fence) return S.why.fence;
    if (c.x_stall_on_trap) return S.why.trap;
    if (c.m_stall) return S.why.memory;
    return S.why.bus;
  }

  renderTabs(c) {
    const R = S.reasons; const C = S.cols;
    if (!c) {
      this.stagesBox.replaceChildren(el('p', { text: this.failed ? S.packFailed(this.failed.message) : R.noProgram }), infoButton([S.packNote], S.aboutLabel, { glyph: '?' }));
      this.diagramBox.replaceChildren(); this.signalsBox.replaceChildren();
      return;
    }
    // what happens in this cycle
    const x = c.d_starved ? null : dis(c.fd_cir, c.d_pc);
    const mName = c['view.m_valid'] ? dis(c['view.m_instr'], c['view.m_pc']) : null;
    const lines = [];
    if (x && c.x_stall) lines.push(R.stall(x, this.stallWhy(c)));
    if (mName && c.m_stall) lines.push(R.mstall(mName));
    if (x) {
      for (const [k, op] of [['x_rs1_select_regs_xm_mw', 'rs1'], ['x_rs2_select_regs_xm_mw', 'rs2']]) {
        if (c[k] & 2) lines.push(R.bypass(op, S.bypassXm, mName ?? S.empty));
        else if (c[k] & 1) lines.push(R.bypass(op, S.bypassMw, `x${c.mw_rd}`));
      }
    }
    if (c.m_trap_enter_vld) lines.push(R.trap(hex(c.m_trap_addr)));
    else if (c.x_jump_req && x) lines.push(R.jump(x, hex(c.x_jump_target)));
    if (c['regs.wen'] && c['regs.waddr']) lines.push(R.write(c['regs.waddr'], hex(c['regs.wdata'])));
    const row = (id, instr, pc, st, cls = '') => el('tr', {}, el('td', { text: S.names[id] }), el('td.mono', { text: instr }), el('td.mono', { text: pc }), el(`td${cls}`, { text: st }));
    this.stagesBox.replaceChildren(
      el('h3', { text: R.caption }),
      el('ul', {}, (lines.length ? lines : [R.nothing]).map((t) => el('li', { text: t }))),
      el('table.listing', {}, el('thead', {}, el('tr', {}, [C.stage, C.instruction, C.pc, C.state].map((t) => el('th', { text: t })))),
        el('tbody', {},
          row('F', c.bus_aph_req_i ? S.fetching(hex(c.bus_haddr_i)) : S.noFetch, '', ''),
          x ? row('X', x, hex(c.d_pc), c.x_stall ? `${S.state.stalled}: ${this.stallWhy(c)}` : S.state.running, c.x_stall ? '.h3-stall-c' : '') : row('X', S.empty, '', S.state.bubble),
          mName ? row('M', mName, hex(c['view.m_pc']), c.m_stall ? S.state.stalled : S.state.running, c.m_stall ? '.h3-stall-c' : '') : row('M', S.empty, '', S.state.bubble))),
      el('div.h3-note-row', {}, el('span.h3-small', { text: `M: ${S.derived}` }), infoButton([S.derivedNote], S.aboutLabel, { glyph: '?' })));
    // the stages cycle by cycle: the last 12 cycles and this one
    const m = this.model; const now = m.cycle; const from = Math.max(0, now - 12);
    const cell = (v) => (v ? `${hex(v.pc).slice(6)} ${dis(v.instr, v.pc).split(' ')[0]}` : '—');
    const cols = []; for (let k = from; k <= now; k++) cols.push(k);
    const at = (k) => (k < now ? m.at[k] : { x: c.d_starved ? null : { pc: c.d_pc, instr: c.fd_cir }, m: { pc: c['view.m_pc'], instr: c['view.m_instr'], valid: c['view.m_valid'] }, fetch: c.bus_aph_req_i ? c.bus_haddr_i : null });
    const line = (id, f) => el('tr', {}, el('th', { text: id }), cols.map((k) => el(`td.mono${k === now ? '.h3-now' : ''}`, { text: f(at(k) ?? {}) })));
    this.diagramBox.replaceChildren(el('table.listing.h3-grid', {},
      el('thead', {}, el('tr', {}, el('th', { text: C.cycle }), cols.map((k) => el('th', { text: String(k) })))),
      el('tbody', {},
        line('F', (a) => (a.fetch !== null && a.fetch !== undefined ? hex(a.fetch).slice(6) : '—')),
        line('X', (a) => cell(a.x)),
        line('M', (a) => cell(a.m?.valid ? a.m : null)))));
    // every signal
    const fmt = (sg, v) => (sg.width === 1 ? String(v) : sg.width >= 8 ? hex(v) : `${v}`);
    const groups = ['F', 'X', 'M'].map((st) => [st, ALL_SIGNALS.filter((sg) => sg.stage === st)]);
    this.signalsBox.replaceChildren(...groups.map(([st, list]) => el('table.listing', {},
      el('caption', { text: S.names[st] }),
      el('thead', {}, el('tr', {}, [C.signal, C.value].map((t) => el('th', { text: t })))),
      el('tbody', {}, list.map((sg) => el('tr', {}, el('td.mono', { text: sg.rtl ? sg.name : `${sg.name} (${S.derived})` }), el('td.mono', { text: fmt(sg, c[sg.name] ?? 0) })))))));
  }
}

/** The view as the contract's ViewInstance. */
export function threeStageInstance(v, ctx) {
  if (v.failed) ctx.message?.(S.packFailed(v.failed.message), 'error');
  return {
    root: v.root, title: S.panel, infoTitle: S.info, status: v.status, headerTools: v.headerTools,
    tabs: [[S.tabStages, v.stagesBox], [S.tabDiagram, v.diagramBox], [S.tabSignals, v.signalsBox]],
    diagrams: [v.svg],
    load: (p) => v.load(p), reset: () => v.reset(), step: () => v.step(), back: () => v.back(), render: () => v.render(),
    state: () => v.state(), stopMessage: (st) => v.stopMessage(st), counters: () => v.counters(), dataAccess: () => v.dataAccess(),
    breakAt: () => v.breakAt(), memoryPort: () => v.memoryPort(),
    unit: { label: S.stepInstr, step: () => v.stepInstruction(), back: () => v.backInstruction() },
    exportModel: () => v.exportModel(),
    waveform: { defaults: [...WAVE_DEFAULTS] },
  };
}

