// site/lab-menu/lab-menu.js -- closes the lab's menu (lab-menu.mjs): Escape, with the focus back on its button, a click outside it, and
// the focus leaving it. Opening and closing by its button is the browser's own (<details>).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0. Rights class: code.
(() => {
  const menu = document.getElementById('lab-menu');
  document.addEventListener('click', (e) => { if (menu.open && !menu.contains(e.target)) menu.open = false; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menu.open) { menu.open = false; menu.querySelector('summary').focus(); } });
  menu.addEventListener('focusout', (e) => { if (e.relatedTarget && !menu.contains(e.relatedTarget)) menu.open = false; });
})();
