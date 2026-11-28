// design-tabs.js -- the tabs of the design workspace and of its datapath editor's inspector (2026-11-22, the author's request: tabs
// and buttons in place of one long scrolling column). A tab bar over panels that already exist: each panel becomes a tabpanel, the
// one chosen shown and the others hidden. Keyboard (WAI-ARIA tabs, automatic activation): the bar is one Tab stop (roving tabindex);
// Left/Right, Home and End move between the tabs shown and select them at once. A tab can be hidden (a part the design has not got)
// and its label changed (a count). Loaded with the design workspace, on demand (WS-N-011).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { el } from './dom.js';
import { icon } from './icons.js';

let next = 0;

/**
 * @param {{tabs: {key: string, label: string, panel: HTMLElement, icon?: string}[], label: string, selected?: string,
 *   onSelect?: (key: string) => void, cls?: string}} o
 * @returns {{bar: HTMLElement, select: (key: string, focus?: boolean) => void, current: () => string,
 *   show: (key: string, on: boolean) => void, setLabel: (key: string, text: string, badge?: string) => void}}
 */
export function designTabs({ tabs, label, selected, onSelect = () => {}, cls = '' }) {
  const id = `dtab${++next}`;
  const keys = tabs.map((t) => t.key);
  const buttons = {};
  const panels = {};
  for (const t of tabs) {
    const text = el('span.dtab-text', { text: t.label });
    const badge = el('span.dtab-badge', { hidden: true });
    buttons[t.key] = el('button.dtab', { type: 'button', role: 'tab', id: `${id}-${t.key}`, 'data-tab': t.key, 'aria-controls': `${id}-p-${t.key}`,
      onclick: () => select(t.key, false, true) }, t.icon ? icon(t.icon, { size: 16 }) : null, text, badge);
    buttons[t.key].textEl = text;
    buttons[t.key].badgeEl = badge;
    panels[t.key] = t.panel;
    t.panel.setAttribute('role', 'tabpanel');
    t.panel.id = `${id}-p-${t.key}`;
    t.panel.setAttribute('aria-labelledby', `${id}-${t.key}`);
  }
  const bar = el(`div.dtabs${cls ? `.${cls}` : ''}`, { role: 'tablist', 'aria-label': label, onkeydown: (e) => key(e) }, Object.values(buttons));
  let cur = null;
  const shown = () => keys.filter((k) => !buttons[k].hidden);

  function select(k, focus = false, byUser = false) {
    const list = shown();
    if (!list.includes(k)) k = list[0];
    if (k === undefined) return;
    const changed = k !== cur;
    cur = k;
    for (const x of keys) {
      const on = x === k;
      buttons[x].setAttribute('aria-selected', String(on));
      buttons[x].tabIndex = on ? 0 : -1;
      panels[x].hidden = !on;
    }
    if (focus) buttons[k].focus();
    if (byUser || changed) onSelect(k);
  }

  function key(e) {
    const list = shown();
    const i = list.indexOf(cur);
    const j = e.key === 'ArrowRight' ? (i + 1) % list.length : e.key === 'ArrowLeft' ? (i - 1 + list.length) % list.length
      : e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : -1;
    if (j < 0 || !list.length) return;
    e.preventDefault();
    e.stopPropagation();
    select(list[j], true, true);
  }

  /** Show or hide a tab; the one selected, hidden, gives way to the first shown. */
  function show(k, on) {
    if (!buttons[k] || buttons[k].hidden === !on) return;
    buttons[k].hidden = !on;
    if (!on) panels[k].hidden = true;
    if (!on && cur === k) select(shown()[0]);
    else if (on && cur === null) select(k);
  }

  /** The tab's visible label, and a small badge after it (a count; '' for none). */
  function setLabel(k, text, badge = '') {
    const b = buttons[k];
    if (!b) return;
    if (b.textEl.textContent !== text) b.textEl.textContent = text;
    b.badgeEl.textContent = badge;
    b.badgeEl.hidden = !badge;
  }

  select(selected ?? keys[0]);
  return { bar, select, current: () => cur, show, setLabel, buttons };
}
