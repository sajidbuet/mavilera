// site/theme-head.js -- in each site page's <head>, before the first paint: the stored theme, else the system's (tools/release.mjs, THEME_HEAD).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0. Rights class: code.
(() => {
  let t = null;
  try { t = localStorage.getItem('mavilera.site.theme'); } catch { /* no storage */ }
  document.documentElement.dataset.theme = t === 'light' || t === 'dark' ? t : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
})();