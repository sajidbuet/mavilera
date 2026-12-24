// site/theme.js -- the header's theme button on the site's pages (tools/release.mjs, THEME_JS): it names the theme it switches to,
// stores the choice, and tells the page with a `mavilera-theme` event.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0. Rights class: code.
(() => {
  const root = document.documentElement, b = document.getElementById('theme');
  const paint = () => { const d = root.dataset.theme === 'dark'; b.lastElementChild.textContent = d ? 'Light' : 'Dark'; b.setAttribute('aria-label', d ? 'Light theme' : 'Dark theme'); };
  b.hidden = false;
  b.addEventListener('click', () => {
    root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('mavilera.site.theme', root.dataset.theme); } catch { /* no storage */ }
    paint(); document.dispatchEvent(new Event('mavilera-theme'));
  });
  paint();
})();