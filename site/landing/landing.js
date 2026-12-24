// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
// site/landing/landing.js -- the landing page's hero: the browser window that shows the laboratories in turn (tools/release.mjs, LANDING_JS). One clock drives the tour, the line on
// the selected tab and the pictures' states, so Pause, hold and stop freeze all of them together.
(() => {
  const root = document.documentElement;
  const $ = (id) => document.getElementById(id);
  const TEXT = JSON.parse($('hero-text').textContent);
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const theme = () => (root.dataset.theme === 'dark' ? 'dark' : 'light');

  // tabs: [key, dwell in ms, number of states]
  const TOUR = [['welcome', 5000, 1], ['armv7', 8000, 4], ['riscv', 10000, 5], ['design', 11400, 6], ['pico2', 8000, 4]];
  const win = $('bw'), tabs = [...win.querySelectorAll('[role=tab]')], playBtn = $('bw-play'), stepBtn = $('bw-step'), svg = win.querySelector('svg.mvh');
  const PICS = win.dataset.pictures; // the folder of the pictures: <tab>-<theme>-<state>.svg
  let at = 0, state = 0, t = 0, mode = 'off', last = 0; // mode: tour (all tabs), tab (this tab once), off
  let over = false, focused = false, seen = true;

  const pictures = (key) => win.querySelectorAll(`#p-${key} .pic`);
  function load(key) { // the pictures of one tab in the current theme; made when first needed
    const n = TOUR.find((x) => x[0] === key)[2];
    pictures(key).forEach((box) => {
      if (box.dataset.theme === theme()) return;
      box.dataset.theme = theme();
      box.replaceChildren(...Array.from({ length: n }, (_, i) => {
        const im = new Image();
        im.alt = i ? '' : box.dataset.alt;
        im.src = `${PICS}${key}-${theme()}-${i}.svg`;
        return im;
      }));
    });
  }
  function show() { // the shown tab's state: picture, strip, listing and sentence
    const key = TOUR[at][0], d = TEXT[key]?.states?.[state];
    pictures(key).forEach((b) => b.querySelectorAll('img').forEach((im, i) => im.classList.toggle('on', i === state)));
    if (!d) return;
    const p = $('p-' + key);
    if (d.strip) p.querySelectorAll('.strip div').forEach((c, i) => {
      const [h, code, cls] = d.strip[i];
      c.className = cls ?? ''; c.firstChild.textContent = h; const [op, ...rest] = code.split(' '); c.lastChild.textContent = op; if (rest.length) { const a = document.createElement('span'); a.textContent = ' ' + rest.join(' '); c.lastChild.append(a); }
    });
    p.querySelectorAll('.lst div').forEach((l, i) => { l.classList.toggle('on', i === d.line); const tag = l.querySelector('i'); if (tag) tag.textContent = d.tags?.[i] ?? ''; });
    if (d.chips) p.querySelectorAll('.c').forEach((c, i) => { c.textContent = d.chips[i]; c.classList.toggle('bad', /error/.test(d.chips[i])); });
    if (d.out !== undefined) p.querySelector('.con').textContent = d.out;
    const say = p.querySelector('.say');
    if (say) { say.firstChild.textContent = d.at; say.lastChild.textContent = d.say; }
  }
  // the edit being made in this state (TEXT.states[].draw): a wire grows from its source to the port, or the part slides in, over the
  // still before it; then the state's own still. It follows the page's clock, so it is held and paused with everything else.
  const NS = 'http://www.w3.org/2000/svg', PART = 0.62;
  function drawEdit() {
    const [key, dwell, n] = TOUR[at], d = TEXT[key]?.states?.[state]?.draw;
    const box = win.querySelector(`#p-${key} .pic`), old = box?.querySelector('svg.draw');
    const f = d && !calm.matches ? (t / (dwell / n) - state) / PART : 1;
    if (f >= 1 || f < 0) { if (old) { old.remove(); show(); } return; }
    let o = old;
    if (!o || o.dataset.state !== String(state)) {
      old?.remove(); o = document.createElementNS(NS, 'svg'); o.setAttribute('class', 'draw'); o.setAttribute('viewBox', '-26 -138 548 306'); o.dataset.state = state;
      const path = document.createElementNS(NS, 'path'); path.setAttribute('d', d.wire ?? d.add); if (d.add) path.setAttribute('class', 'part'); o.append(path);
      if (d.wire) { const dot = document.createElementNS(NS, 'circle'); dot.setAttribute('r', '5'); o.append(dot); }
      box.append(o);
      box.querySelectorAll('img').forEach((im, i) => im.classList.toggle('on', i === state - 1));
      const c = $('p-' + key).querySelectorAll('.c')[1]; c.textContent = TEXT[key].states[state - 1].chips[1];
    }
    const path = o.firstChild, e = 1 - (1 - f) ** 2;
    if (d.wire) {
      const len = path.getTotalLength(), p = path.getPointAtLength(len * e);
      path.style.strokeDasharray = `${len * e} ${len}`; o.lastChild.setAttribute('cx', p.x); o.lastChild.setAttribute('cy', p.y);
    } else path.setAttribute('transform', `translate(${(1 - e) * 330} ${(1 - e) * -20})`);
  }
  const line = () => tabs[at].style.setProperty('--p', mode === 'tour' ? Math.min(1, t / TOUR[at][1]) : 1);
  function select(i) {
    win.querySelector('svg.draw')?.remove();
    at = i; t = 0; state = 0;
    const [key,, n] = TOUR[i];
    load(key);
    tabs.forEach((b, k) => { const on = k === i; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; $(b.getAttribute('aria-controls')).classList.toggle('off', !on); });
    $('bw-path').textContent = TEXT[key].path;
    $('cap').innerHTML = TEXT[key].caption;
    stepBtn.hidden = n < 2;
    show(); line();
    if (TOUR[i + 1]) setTimeout(() => load(TOUR[i + 1][0]), 300);
  }
  function go(m) {
    mode = calm.matches ? 'off' : m;
    playBtn.textContent = mode === 'off' ? '▶ Play' : '❚❚ Pause';
    playBtn.setAttribute('aria-label', mode === 'off' ? 'Play the views in turn' : 'Pause');
    playBtn.hidden = calm.matches;
    line();
  }
  function tick(now) {
    const dt = Math.min(now - last, 100); last = now;
    const held = document.hidden || !seen || (mode === 'tour' && (over || focused));
    if (mode !== 'off' && !held) {
      t += dt;
      const [, dwell, n] = TOUR[at];
      const s = Math.min(n - 1, Math.floor(t / (dwell / n)));
      if (s !== state) { state = s; show(); }
      drawEdit();
      line();
      if (t >= dwell) { if (mode === 'tour' && at < TOUR.length - 1) select(at + 1); else go('off'); }
    }
    requestAnimationFrame(tick);
  }

  tabs.forEach((b, i) => {
    b.addEventListener('click', () => { select(i); go('tab'); if (!i) beat(); });
    b.addEventListener('keydown', (e) => {
      const n = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (n === undefined) return;
      e.preventDefault();
      const k = (n + tabs.length) % tabs.length;
      select(k); go('tab'); tabs[k].focus();
    });
  });
  playBtn.addEventListener('click', () => {
    if (mode !== 'off') { go('off'); return; }
    over = focused = false; // Play overrides the hold until the pointer or the focus comes back
    if (at === TOUR.length - 1 && t >= TOUR[at][1]) { select(0); replay(); }
    go('tour');
  });
  stepBtn.addEventListener('click', () => { go('off'); state = (state + 1) % TOUR[at][2]; t = (state + 0.99) * TOUR[at][1] / TOUR[at][2]; show(); drawEdit(); });
  win.addEventListener('pointerenter', () => { over = true; });
  win.addEventListener('pointerleave', () => { over = false; });
  win.addEventListener('focusin', (e) => { focused = e.target.matches(':focus-visible'); });
  win.addEventListener('focusout', () => { focused = false; });
  new IntersectionObserver((e) => { seen = e[e.length - 1].isIntersecting; }, { threshold: 0.25 }).observe(win);
  calm.addEventListener('change', () => go('off'));

  // the logo: its intro, one pulse on hover, the intro again on a click, Enter or Space (tools/logo/hero-logo.mjs, unchanged)
  const wel = $('p-welcome'); let rest = 0;
  function replay() {
    if (calm.matches) return;
    clearTimeout(rest); svg.classList.remove('mvh-beat'); wel.classList.remove('mvh-play'); svg.getBoundingClientRect();
    wel.classList.add('mvh-play'); rest = setTimeout(() => wel.classList.remove('mvh-play'), 2700);
  }
  function beat() { if (calm.matches || wel.classList.contains('mvh-play')) return; svg.classList.remove('mvh-beat'); svg.getBoundingClientRect(); svg.classList.add('mvh-beat'); }
  svg.setAttribute('tabindex', '0');
  svg.addEventListener('click', () => { go('off'); replay(); });
  svg.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go('off'); replay(); } });
  svg.addEventListener('pointerenter', beat);

  // the diagrams of Start learning run once when they come into view (the cards too where there is no pointer to hover with)
  const once = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('run'); once.unobserve(e.target); } }), { threshold: 0.8 });
  document.querySelectorAll(matchMedia('(hover: none)').matches ? '.path-art, .lab-art' : '.path-art').forEach((x) => once.observe(x));

  document.addEventListener('mavilera-theme', () => { win.querySelector('svg.draw')?.remove(); load(TOUR[at][0]); show(); drawEdit(); });

  select(0); go('tour'); rest = setTimeout(() => wel.classList.remove('mvh-play'), 2700);
  requestAnimationFrame((n) => { last = n; tick(n); });
})();
