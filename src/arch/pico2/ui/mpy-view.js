// pico2/ui/mpy-view.js -- the MicroPython view of the Pico 2 Py tool (P1-P1a phase 4; Pico Full, development page): the board's
// side of a MicroPython program. The program is edited, run and copied in the shell's own editor and toolbar (the script language,
// contract v15 draft); this view holds what belongs to the board: the connection (the Hardware tab's UART monitor, ui/serial-panel.js,
// whose SerialMonitor the REPL client is wired to, hw/mpy-repl.js bindRepl), the state, Interrupt, and the output of every run, also
// of a run started from the toolbar (MpyLink.onResult). A page view (contract v11 View.engine 'page'): the simulator is not touched.
// Nothing here has been checked on a real board.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { el } from '../../../ui/dom.js';
import { icon } from '../../../ui/icons.js';
import { STOP } from '../../contract.js';
import { PICO2_STRINGS } from '../strings.js';
import { SerialPanel } from './serial-panel.js';
import { card } from './hardware-panel.js';
import { infoButton } from '../../../ui/info-button.js';
import { MpyLink, mpyLink } from '../hw/mpy-link.js';

const M = PICO2_STRINGS.mpy;
const OUT_MAX = 2000; // output lines kept

export class MpyView {
  /** @param {object} ctx the shell's ViewContext (message)  @param {{serial?: object, link?: MpyLink}} o */
  constructor(ctx, { serial, link = null } = {}) {
    this.ctx = ctx;
    const message = (text, kind) => ctx.message?.(text, kind);
    // one connection for the view and the shell's script language (hw/mpy-link.js)
    this.link = link ?? (serial ? new MpyLink({ serial }) : mpyLink());
    this.monitor = new SerialPanel({ message, log: () => {} }, { head: PICO2_STRINGS.hw.view.monitorHead, monitor: this.link.monitor });
    this.session = this.link.session;
    this.link.runner().onStatus(() => this.stateChanged(this.session.state));
    this.link.onResult((kind, name, r) => this.report(r, name));
    this.live = null; // the file whose output lines are being shown while it runs (its heading already shown)
    this.liveLines = 0;
    this.link.onOutput((line, name) => {
      if (this.live !== name) { this.say(M.ran(name), '.mpy-head'); this.live = name; this.liveLines = 0; }
      this.say(line); this.liveLines++;
    });

    const btn = (cls, iconName, text, title, onclick) => el(`button.hw-btn.${cls}`, { type: 'button', title, onclick }, icon(iconName, { size: 16 }), el('span', { text }));
    this.stopBtn = btn('mpy-interrupt', 'stop', M.interrupt, M.interruptTitle, () => this.session.interrupt());
    this.clearBtn = btn('mpy-clear', 'trash', M.clear, M.clear, () => this.clearOut());
    this.status = el('p.hw-status.mpy-status', { role: 'status', 'aria-live': 'polite', text: M.state.offline });
    this.out = el('div.sp-log.mpy-out.mono', { role: 'log', 'aria-label': M.outHead, 'aria-live': 'off', tabindex: '0' });
    this.notices = el('ul.mpy-notices', {},
      el('li', { text: M.triedOn }), el('li', { text: M.needFirmware }),
      ...(this.monitor.m.supported ? [] : [el('li.mpy-bad', { text: M.needBrowser })]));
    const left = card('mpy-program', 'code', M.head, M.help,
      el('p.note.mpy-where', { text: M.where }),
      el('div.hw-acts.mpy-acts', { role: 'group', 'aria-label': M.head }, this.stopBtn, el('span.hw-acts-gap'), this.clearBtn),
      this.status, this.out, this.notices);
    this.headerTools = infoButton([M.intro, ...M.help, M.triedOn], M.infoTitle, { glyph: '?' });
    this.root = el('div.hw-view.mpy-view', { role: 'region', 'aria-label': M.title },
      el('div.hw-cols', {}, el('div.hw-left', {}, left), el('div.hw-right', {}, this.monitor.root)));
    this.boxes = { help: el('div.hw-help', {}, ...M.help.map((t) => el('p', { text: t })), el('p.note', { text: M.needFirmware })) };
    this.stateChanged('offline', {});
  }

  stateChanged(state) {
    this.stopBtn.disabled = !(state === 'running' || state === 'entering');
    this.status.textContent = M.state[state] ?? '';
  }

  say(text, cls = '') {
    this.out.append(el(`div.sp-line${cls}`, { text }));
    while (this.out.childElementCount > OUT_MAX) this.out.firstElementChild.remove();
    this.out.scrollTop = this.out.scrollHeight;
  }

  clearOut() { this.out.replaceChildren(); }

  /** Show a run's or a copy's result (from the toolbar's Runner). */
  report(r, name) {
    if (r.state === 'error') { const [what, next] = M.errors[r.error.code] ?? M.errors.failed; this.status.textContent = `${what} ${next}`; this.ctx.message?.(`${what} ${next}`, 'error'); return; }
    if (r.state === 'copied') { this.status.textContent = M.state.copied(r.bytes); return; }
    const lines = (t) => t.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
    const shown = r.streamed && this.live === name; // the lines came while it ran
    const count = shown ? this.liveLines : 0;
    this.live = null; this.liveLines = 0;
    if (name && !shown) this.say(M.ran(name), '.mpy-head');
    if (r.stdout && !r.streamed) for (const l of lines(r.stdout)) this.say(l);
    else if (r.state === 'done' && !(r.streamed ? count : r.stdout)) this.say(M.noOutput, '.mpy-none');
    if (r.stderr) { this.say(M.stderr, '.mpy-errhead'); for (const l of lines(r.stderr)) this.say(l, '.mpy-err'); }
    this.status.textContent = M.state[r.state] ?? '';
  }

  render() {}
}

/** The ViewInstance of the shell's contract (a page view: the model fields are not called). */
export function mpyInstance(v) {
  return {
    root: v.root, title: M.title, infoTitle: M.infoTitle, headerTools: v.headerTools,
    tabs: [[PICO2_STRINGS.hw.view.tabHelp, v.boxes.help]],
    load: () => {}, step: () => STOP.ERROR, back: () => false, state: () => null, render: () => v.render(),
    mpy: v,
  };
}
