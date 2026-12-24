// site/lab-menu/lab-menu.mjs -- the header's "Developed by SAJID Lab" menu (design approved by the author, 2026-12-24): the lab's
// website and its tools, for the header of every site of the lab. This folder is the whole component and needs nothing outside it:
//   lab-menu.mjs   the list of tools and the markup (this file)
//   lab-menu.css   its styles; they take the site's colour tokens (named there)
//   lab-menu.js    Escape, a click outside and leaving with Tab close it; without scripts it still opens and closes
//   logos/         the logos, written into the page (no request)
// Here tools/release.mjs writes it into the three pages (LAB_MENU, LAB_MENU_CSS, LAB_MENU_JS). To use it on another site, copy the
// folder and give `here`, the id of that site's own item; only that and, on DE-FLA, the words before the logo (LAB_BY)
// change from site to site. As one fragment (style, markup, script):
//   node lab-menu.mjs similera > lab-menu.html
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0. The logos are not (logos/, TRADEMARKS.md).
// Rights class: code.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');

/** The menu's groups. A tool without `href` has no page yet and says so (`tag`). */
export const LAB_GROUPS = [
  { title: 'Learn', tools: [
    { id: 'mavilera', name: 'MAVILERA', what: 'Microprocessor and embedded systems laboratories', href: 'https://sajidlab.org/mavilera/' },
    { id: 'similera', name: 'SIMILERA', what: 'FPGA lab for digital design courses', href: 'https://sajidlab.org/similera/' },
    { id: 'de-fla', name: 'DE-FLA', what: 'Free textbook: Digital Electronics, From Logic to Architecture', href: 'https://sajidlab.org/DE-FLA/' }] },
  { title: 'Run exams', tools: [
    { id: 'omrflow', name: 'OMRFlow', what: 'Bubble-sheet scanning and exam grading', href: 'https://sajidlab.org/OMRFlow/' },
    { id: 'absenteeflow', name: 'AbsenteeFlow', what: 'Exam attendance from scanned registers', tag: 'In development' }] },
];

/** The words before the lab's logo where they are not "Developed by" (author, 2026-12-24). */
export const LAB_BY = { 'de-fla': 'An Initiative of' };

export const labMenuCss = () => read('lab-menu.css');
export const labMenuJs = () => read('lab-menu.js');

// the lab's logo is drawn twice (button and panel): one symbol, inside the button's picture, and two uses of it
const logo = (symbol = '') => `<svg class="lm-logo" viewBox="0 0 755 119" aria-hidden="true">${symbol}<use href="#lm-logo"/></svg>`;
const symbol = () => {
  const svg = read('logos/sajidlab.svg').replace(/<!--[\s\S]*?-->|<style>[\s\S]*?<\/style>/g, '').replace(/>\s+</g, '><').trim();
  return svg.replace(/^<svg [^>]*viewBox="([^"]+)"[^>]*>/, '<symbol id="lm-logo" viewBox="$1">').replace(/<\/svg>$/, '</symbol>');
};
const icon = (id) => `data:image/svg+xml;base64,${Buffer.from(read(`logos/${id}.svg`).replace(/\r\n/g, '\n')).toString('base64')}`;

/**
 * The menu's markup, for the end of the header's row.
 * @param {string} here     the id of the site's own item: "You are here", without a link
 * @param {string} current  its aria-current: 'page' on the page the item stands for, 'true' on the site's other pages
 */
export function labMenuHtml(here, current = 'page') {
  if (!LAB_GROUPS.some((g) => g.tools.some((t) => t.id === here))) throw new Error(`lab menu: no tool "${here}"`);
  const by = LAB_BY[here] ?? 'Developed by';
  const item = (t) => {
    const own = t.id === here, tag = own ? 'You are here' : t.tag;
    const body = `<span class="lm-i lm-${t.id}"><img src="${icon(t.id)}" alt=""></span><span class="lm-t"><b>${t.name}${tag ? ` <em>${tag}</em>` : ''}</b><span>${t.what}</span></span>`;
    return `<li>${t.href && !own ? `<a href="${t.href}">${body}</a>` : `<span${own ? ` aria-current="${current}"` : ''}>${body}</span>`}</li>`;
  };
  return `<details class="lm" id="lab-menu">
        <summary aria-label="${by} SAJID Lab: the lab and its other tools"><span class="lm-by">${by}</span>${logo(symbol())}<svg class="lm-v" viewBox="0 0 12 8" aria-hidden="true"><path d="M1.5 1.5 6 6l4.5-4.5"/></svg></summary>
        <div class="lm-p">
          <a class="lm-home" href="https://sajidlab.org/">${logo()}<span>Smart &amp; Advanced Junction of Intelligent Devices</span><b>Go to sajidlab.org <span aria-hidden="true">→</span></b></a>
${LAB_GROUPS.map((g, i) => `          <p class="lm-h" id="lm-h${i}">${g.title}</p>
          <ul aria-labelledby="lm-h${i}">
${g.tools.map((t) => `            ${item(t)}`).join('\n')}
          </ul>`).join('\n')}
          <a class="lm-all" href="https://sajidlab.org/projects/">All projects of the lab</a>
        </div>
      </details>`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(`<style>\n${labMenuCss()}</style>\n${labMenuHtml(process.argv[2])}\n<script>\n${labMenuJs()}</script>`);
}
