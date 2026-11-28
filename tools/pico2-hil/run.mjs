// run.mjs -- unattended pico2 P1-F3 board-load checks on the book rig (Pico 2 W as device under test, the Tang Nano 9K tester
// as the instrument). MAVILERA's own Hardware tab drives the board in a visible Chrome window over real WebUSB and Web Serial;
// the tester (tools/pico2-hil/rig.py) measures GP15 and pulses RUN; picotool (PICOTOOL) returns the board to BOOTSEL through the
// USB reset interface of the test images (tools/pico2-hil/firmware) and verifies flash independently of the page.
// Device choosers are answered once per test profile by UI Automation (chooser.ps1); the grant then persists in that profile.
// Each check appends to <out>/results.json and <out>/LOG.md and, with --commit, commits those files (and pushes with --push).
//
//   node tools/pico2-hil/run.mjs --out docs/hardware/p1-f3-runs/<date> [--only T01,T02] [--browser chrome|edge] [--commit] [--push]
//   --browser edge runs Microsoft Edge (also Chromium, same DevTools protocol) with its own test profile C:/pico/edge-hil-profile
//   env: PICOTOOL, HIL_PY (python with pyserial), HIL_UF2 (folder of the built images), HIL_PROFILE (Chrome profile folder),
//        HIL_URL (default http://127.0.0.1:8000/, the dev server must run), CHROME_PATH
//
// Development only. Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, rmSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { copyFileSync } from 'node:fs';
import { writeAll as h3WriteAll, blinkUart, assemble as h3Assemble, image as h3Image, PROBE_REGS } from './h3-programs.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');
const args = process.argv.slice(2);
const opt = (k, d = null) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const OUT = resolve(REPO, opt('--out', `docs/hardware/p1-f3-runs/${new Date().toISOString().slice(0, 10)}`));
const ONLY = opt('--only') ? new Set(opt('--only').split(',')) : null;
const COMMIT = args.includes('--commit'), PUSH = args.includes('--push');
const PICOTOOL = process.env.PICOTOOL ?? 'C:/pico/picotool/picotool/picotool.exe';
const PY = process.env.HIL_PY ?? 'C:/pico/venv/Scripts/python.exe';
const UF2 = process.env.HIL_UF2 ?? 'C:/pico/mavilera-hil/uf2';
const BROWSER = opt('--browser', 'chrome');
if (!['chrome', 'edge'].includes(BROWSER)) throw new Error(`--browser chrome|edge, not ${BROWSER}`);
const PROFILE = process.env.HIL_PROFILE ?? (BROWSER === 'edge' ? 'C:/pico/edge-hil-profile' : 'C:/pico/chrome-hil-profile');
const URL0 = process.env.HIL_URL ?? 'http://127.0.0.1:8000/';
const CHROME = process.env.CHROME_PATH ?? (BROWSER === 'edge' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : 'C:/Program Files/Google/Chrome/Application/chrome.exe');
const J = JSON.stringify;
/** Board serial numbers (16 hex digits) shortened to their last four in every record, as the page's own report does. */
const mask = (t) => t.replace(/\b(?:0x)?[0-9A-Fa-f]{12}([0-9A-Fa-f]{4})\b/g, '…$1');
mkdirSync(OUT, { recursive: true });
const RESULTS = join(OUT, 'results.json'), LOG = join(OUT, 'LOG.md');
const results = existsSync(RESULTS) ? JSON.parse(readFileSync(RESULTS, 'utf8')) : { checks: [] };
const stamp = () => { const d = new Date(); const z = -d.getTimezoneOffset(); return new Date(d.getTime() + z * 60000).toISOString().replace('T', ' ').slice(0, 19) + (z >= 0 ? ' +' : ' -') + String(Math.floor(Math.abs(z) / 60)).padStart(2, '0') + String(Math.abs(z) % 60).padStart(2, '0'); };
const log = (line) => { appendFileSync(LOG, `${line}\n`); console.log(line); };

// ---- rig, picotool, git --------------------------------------------------------------------------------------------------
function rig(...a) {
  const r = spawnSync(PY, ['-I', join(HERE, 'rig.py'), ...a.map(String)], { encoding: 'utf8', timeout: 60000 });
  try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch { return { ok: false, error: (r.stderr || r.stdout || 'no output').slice(-300) }; }
}
/** The tester opened in advance (rig.py armed): fire() pulses RUN at once and resolves to the rig's JSON. */
async function armRig(ms) {
  const p = spawn(PY, ['-I', join(HERE, 'rig.py'), 'armed', String(ms)], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  const ready = new Promise((ok) => p.stdout.on('data', (d) => { out += d; if (/armed/.test(out)) ok(true); }));
  const done = new Promise((ok) => p.on('exit', () => { try { ok(JSON.parse(out.trim().split(/\r?\n/).pop())); } catch { ok({ ok: false, error: out.slice(-200) }); } }));
  await Promise.race([ready, sleep(15000)]);
  return { fire() { p.stdin.write('go\n'); return done; }, cancel() { p.kill(); } };
}
function picotool(...a) {
  const r = spawnSync(PICOTOOL, a, { encoding: 'utf8', timeout: 120000 });
  return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.replace(/[^\n]*\r(?!\n)/g, '').trim() };
}
async function inBootsel(ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const r = picotool('info'); if (r.code === 0) return true; await sleep(700); }
  return false;
}
/** Bring the board to BOOTSEL: already there, or the USB reset interface of a running test image. */
const BOOTSEL_RETRIES = [];
async function toBootsel() {
  if (picotool('info').code === 0) return 'already in BOOTSEL';
  let r = picotool('reboot', '-f', '-u');
  if (await inBootsel()) return `picotool reboot -f -u: ${r.out.split('\n').pop()}`;
  // Edge T24, 2026-11-24 (twice, route A, after 80 and 29 good loads): picotool reboot printed nothing and the board stayed on
  // its program, on USB; the same command worked a minute later. Two more tries, each recorded (BOOTSEL_RETRIES).
  for (let k = 1; k <= 2; k++) {
    await sleep(3000);
    r = picotool('reboot', '-f', '-u');
    const ok = await inBootsel();
    BOOTSEL_RETRIES.push({ at: new Date().toISOString(), attempt: k + 1, ok, out: r.out.slice(0, 160), code: r.code });
    if (ok) return `picotool reboot -f -u (try ${k + 1})`;
  }
  // a board running MicroPython: machine.bootloader() through mpremote
  const com = picoCom();
  if (com) { mpremote('connect', com, 'bootloader'); if (await inBootsel()) return `mpremote bootloader on ${com}`; }
  throw new Error(`board not in BOOTSEL after picotool reboot -f -u${com ? ' and mpremote bootloader' : ''}: ${r.out}`);
}
function git(...a) { return execFileSync('git', ['-C', REPO, ...a], { encoding: 'utf8' }).trim(); }
function commit(msg) {
  if (!COMMIT) return 'not committed (no --commit)';
  try {
    git('add', '--', OUT);
    if (!git('diff', '--cached', '--name-only')) return 'nothing to commit';
    git('commit', '-q', '-m', `${msg}\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`);
    if (!PUSH) return 'committed';
    for (let i = 0; i < 3; i++) {
      try { git('push', '-q', 'origin', 'HEAD:hdl/ds-6-hardware'); return 'committed and pushed'; } catch (e) { if (i === 2) return `committed; push failed: ${String(e.message).slice(0, 200)}`; }
    }
  } catch (e) { return `commit failed: ${String(e.message).slice(0, 200)}`; }
  return 'committed';
}

// ---- Chrome over the DevTools protocol, a persistent test profile -------------------------------------------------------
let browser = null;
async function launchChrome() {
  mkdirSync(PROFILE, { recursive: true });
  rmSync(join(PROFILE, 'DevToolsActivePort'), { force: true });
  const proc = spawn(CHROME, [`--user-data-dir=${PROFILE}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-sync', '--disable-background-networking', '--disable-component-update', '--window-size=1400,950', 'about:blank'], { stdio: 'ignore' });
  const pf = join(PROFILE, 'DevToolsActivePort');
  let lines = [];
  for (let i = 0; i < 300 && lines.length < 2; i++) { await sleep(100); try { lines = readFileSync(pf, 'utf8').trim().split('\n'); } catch { lines = []; } }
  if (lines.length < 2) { proc.kill(); throw new Error('Chrome: no DevTools port'); }
  const ws = new WebSocket(`ws://127.0.0.1:${lines[0].trim()}${lines[1].trim()}`);
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = () => fail(new Error('DevTools connect failed')); });
  let id = 0; const pend = new Map(); const listeners = new Set();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.fail(new Error(m.error.message)) : p.ok(m.result); } else for (const f of listeners) f(m); };
  const send = (method, params = {}, sessionId) => new Promise((ok, fail) => { const i = ++id; pend.set(i, { ok, fail }); ws.send(J({ id: i, method, params, sessionId })); });
  const version = (await send('Browser.getVersion')).product;
  async function newPage() {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const s = (m, p) => send(m, p, sessionId);
    const errors = [];
    listeners.add((m) => { if (m.sessionId === sessionId && m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text); });
    await s('Page.enable'); await s('Runtime.enable');
    const page = {
      errors, targetId, cdp: s,
      async goto(url) { await s('Page.navigate', { url }); await sleep(500); await page.waitFor(`document.readyState === 'complete'`, 30000); await sleep(1500); },
      async eval(expression) {
        const r = await s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
        return r.result.value;
      },
      async waitFor(expr, ms = 15000) {
        const t0 = Date.now();
        while (Date.now() - t0 < ms) { try { if (await page.eval(`Boolean(${expr})`)) return true; } catch { /* page navigating */ } await sleep(200); }
        throw new Error(`timeout (${ms} ms): ${expr.slice(0, 120)}`);
      },
      async key(key, keyCode, text) {
        await s('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode: keyCode, text, unmodifiedText: text });
        await s('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: keyCode });
      },
      async screenshot(file) { const d = (await s('Page.captureScreenshot', { format: 'jpeg', quality: 55 })).data; writeFileSync(file, Buffer.from(d, 'base64')); },
      async close() { await send('Target.closeTarget', { targetId }); },
    };
    return page;
  }
  return {
    version, newPage,
    async close() { try { await send('Browser.close'); } catch { /* gone */ } ws.close(); await new Promise((ok) => { if (proc.exitCode !== null) ok(); else { proc.once('exit', ok); setTimeout(() => { proc.kill(); ok(); }, 4000); } }); },
  };
}

/** Answer a native device chooser (USB or serial) by UI Automation; resolves to the script's output. */
function answerChooser(device, timeoutSec = 20) {
  return new Promise((ok) => {
    const p = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(HERE, 'chooser.ps1'), '-Device', device, '-TimeoutSec', String(timeoutSec)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    p.on('exit', (code) => ok({ code, out: out.trim() }));
  });
}

function cancelChooser() {
  return new Promise((ok) => {
    const p = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(HERE, 'chooser.ps1'), '-Cancel', '-TimeoutSec', '5'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    p.on('exit', (code) => ok({ code, out: out.trim() }));
  });
}

// ---- the page --------------------------------------------------------------------------------------------------------
const PAGE_URL = `${URL0}?arch=pico2&edition=full`;
const tab = (name) => `(() => { const t = [...document.querySelectorAll('[role=tab], .mode-btn')].find((x) => x.textContent.trim() === ${J(name)}); t?.click(); return Boolean(t); })()`;
const visibleError = `(() => { const e = document.querySelector('.hw-view .hw-error') ?? document.querySelector('.hw-error'); return e && !e.hidden && e.textContent.trim() ? { code: e.dataset.code ?? '', text: e.textContent.trim() } : null; })()`;
const stateText = `(document.querySelector('.hw-view .hw-state') ?? document.querySelector('.hw-state'))?.textContent ?? ''`;
const badgeText = `(document.querySelector('.hw-view .hw-badge') ?? document.querySelector('.hw-badge'))?.textContent ?? ''`;
let page = null;
async function openPage() {
  if (!browser) browser = await launchChrome();
  if (page) { try { await page.close(); } catch { /* closed */ } }
  page = await browser.newPage();
  await page.goto(PAGE_URL);
  await page.waitFor(`document.querySelector('.toolbar')`, 30000);
  // the project is restored and its editor open (the status line is written): an import before that raced the restore in
  // Edge's first start after a power failure (editor-stack 'area' of null, the import lost; 2026-11-24)
  try { await page.waitFor(`Boolean(document.querySelector('.ed-pos')?.textContent.trim())`, 30000); } catch { /* the check reports what follows */ }
  return page;
}
async function importFile(name) {
  const bytes = readFileSync(join(UF2, name));
  const b64 = bytes.toString('base64');
  await page.eval(`(() => { const i = [...document.querySelectorAll('input[type=file]')].find((x) => /\\.uf2/.test(x.accept)); const bin = atob(${J(b64)}); const u = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) u[k] = bin.charCodeAt(k);
    const dt = new DataTransfer(); dt.items.add(new File([u], ${J(name)})); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await sleep(1200);
}
/** Press Load (toolbar), answer the chooser if one opens, confirm, wait for the end. Options: onProgress(fraction) hook. */
async function load({ onProgress = null, timeoutMs = 90000, confirmMs = 25000, chooserName = 'RP2350' } = {}) {
  const t0 = Date.now();
  await page.eval(`(() => { document.querySelector('.tool-load').click(); return true; })()`);
  let chooser = null, confirmText = null;
  const until = Date.now() + confirmMs; // a Full project is built first (Q4 A): longer
  while (Date.now() < until) {
    if (await page.eval(`Boolean(document.querySelector('dialog.hw-dialog')?.open)`)) { confirmText = await page.eval(`document.querySelector('#hw-confirm-text')?.textContent ?? ''`); break; }
    const err = await page.eval(visibleError);
    if (err) return { ok: false, error: err, chooser, ms: Date.now() - t0, hwLog: await hwLog() };
    if (!chooser && Date.now() - t0 > 4000) chooser = await answerChooser(chooserName, 10);
    await sleep(250);
  }
  if (confirmText === null) return { ok: false, error: { code: 'no-confirmation', text: await page.eval(stateText) }, chooser, ms: Date.now() - t0 };
  await page.key('Enter', 13, '\r');
  const tLoad = Date.now();
  let fired = false;
  while (Date.now() - tLoad < timeoutMs) {
    const st = await page.eval(stateText);
    const err = await page.eval(visibleError);
    if (err) return { ok: false, error: err, confirmText, chooser, state: st, ms: Date.now() - t0, hwLog: await hwLog() };
    if (/Done/.test(st)) {
      const badge = await page.eval(badgeText);
      return { ok: true, confirmText, chooser, state: st, badge, ms: Date.now() - t0, loadMs: Date.now() - tLoad };
    }
    if (onProgress && !fired) {
      const f = await page.eval(`(() => { const b = document.querySelector('.hw-bar'); return b && b.max > 1 ? b.value / b.max : 0; })()`);
      if (f > 0) { const r = await onProgress(f); if (r) fired = true; }
    }
    await sleep(onProgress && !fired ? 30 : 250);
  }
  return { ok: false, error: { code: 'timeout', text: await page.eval(stateText) }, confirmText, chooser, ms: Date.now() - t0 };
}
/** The last entries of the Hardware tab's log (the failing command and its detail), for the evidence of a failed load. */
async function hwLog(n = 8) {
  try { return await page.eval(`[...document.querySelectorAll('.hw-log-list li')].slice(-${n}).map((li) => li.textContent.trim().slice(0, 300))`); } catch { return null; }
}
const near = (x, want, tol) => x !== null && Math.abs(x - want) <= tol;

// ---- the checks --------------------------------------------------------------------------------------------------------
const CHECKS = [];
const check = (id, title, fn) => CHECKS.push({ id, title, fn });

check('T00', 'Rig ready: tester identifies as HIL1, RUN high; the board reaches BOOTSEL; picotool reads it', async () => {
  const id = rig('id');
  if (!id.ok) return { status: 'fail', evidence: id };
  const bs = await toBootsel();
  const info = picotool('info', '-d');
  return { status: id.run === 1 && info.code === 0 ? 'pass' : 'fail', evidence: { tester: id, bootsel: bs, device: info.out.split('\n').filter((l) => /type|package|chipid|flash size|current cpu/.test(l)).map((l) => l.trim().replace(/6fc86925bf98/i, '…')) } };
});

check('T01', `E-USB-1: ${BROWSER === 'edge' ? 'Edge' : 'Chrome'} on Windows 11 opens PICOBOOT without a driver; Hardware tab > Probe board shows the board facts`, async () => {
  await toBootsel();
  await openPage();
  await page.eval(tab('Hardware'));
  await page.waitFor(`document.querySelector('.hw-view .hw-probe')`, 20000);
  await page.eval(`(() => { document.querySelector('.hw-view .hw-probe').click(); return true; })()`);
  let chooser = null;
  const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    if (await page.eval(`(() => { const f = document.querySelector('.hw-view .hw-facts'); return f && !f.hidden; })()`)) break;
    const err = await page.eval(visibleError); if (err) return { status: 'fail', evidence: { error: err, chooser } };
    if (!chooser && Date.now() - t0 > 4000) chooser = await answerChooser('RP2350', 10);
    await sleep(300);
  }
  const facts = await page.eval(`document.querySelector('.hw-view .hw-facts')?.innerText ?? ''`);
  await page.screenshot(join(OUT, 'T01-probe.jpg'));
  const ok = /RP2350/.test(facts) && /ROM version/i.test(facts);
  return { status: ok ? 'pass' : 'fail', evidence: { facts: facts.replace(/6FC86925BF98/g, '…').split('\n').filter(Boolean), chooserUsed: Boolean(chooser), chooser, screenshot: 'T01-probe.jpg' } };
});

check('T02', 'HIL-01: an imported RISC-V UF2 (blink1, 100 ms) loads, verifies and runs; GP15 measured by the tester; MAVILERA Check and picotool verify agree', async () => {
  await toBootsel();
  await openPage();
  await importFile('blink1-100ms.uf2');
  const r = await load();
  if (!r.ok) return { status: 'fail', evidence: r };
  await sleep(1500);
  const m = rig('measure', 2);
  await toBootsel();
  // MAVILERA's Check (read back, no write) from the Hardware tab
  await page.eval(tab('Hardware'));
  await page.eval(`(() => { document.querySelector('.hw-view .hw-check').click(); return true; })()`);
  await sleep(6000);
  const checkState = await page.eval(`(() => { const e = document.querySelector('.hw-view .hw-error'); return { state: ${stateText}, error: e && !e.hidden ? e.textContent.trim() : null, badge: ${badgeText} }; })()`);
  await page.screenshot(join(OUT, 'T02-check.jpg'));
  const v = picotool('verify', join(UF2, 'blink1-100ms.uf2'));
  const ok = near(m.high_ms, 100, 6) && near(m.low_ms, 100, 6) && /OK/.test(v.out) && v.code === 0;
  return { status: ok ? 'pass' : 'fail', evidence: { load: r, tester: m, mavileraCheck: checkState, picotoolVerify: v.out.split('\n').slice(-2), screenshot: 'T02-check.jpg' } };
});

check('T03', 'HIL-02: repeated loads blink2..blink5 (200..500 ms); no chooser after the first grant; each period measured', async () => {
  const runs = [];
  await openPage();
  for (const [file, half] of [['blink2-200ms.uf2', 200], ['blink3-300ms.uf2', 300], ['blink4-400ms.uf2', 400], ['blink5-500ms.uf2', 500]]) {
    await toBootsel();
    await importFile(file);
    const r = await load();
    await sleep(1500);
    const m = r.ok ? rig('measure', Math.max(2, half * 6 / 1000)) : null;
    runs.push({ file, ok: r.ok, chooserUsed: Boolean(r.chooser), badge: r.badge, confirm: r.confirmText, loadMs: r.loadMs, error: r.error, high_ms: m?.high_ms, low_ms: m?.low_ms, pass: r.ok && near(m?.high_ms, half, 8) && near(m?.low_ms, half, 8) });
  }
  const ok = runs.every((x) => x.pass && !x.chooserUsed);
  return { status: ok ? 'pass' : 'fail', evidence: { runs } };
});

check('T04', 'Grant persistence: after a page reload and after a browser restart, Probe board reaches the board with no chooser', async () => {
  await toBootsel();
  const probe = async () => {
    await page.eval(tab('Hardware'));
    await page.waitFor(`document.querySelector('.hw-view .hw-probe')`, 20000);
    await page.eval(`(() => { document.querySelector('.hw-view .hw-probe').click(); return true; })()`);
    try { await page.waitFor(`(() => { const f = document.querySelector('.hw-view .hw-facts'); return f && !f.hidden && /RP2350/.test(f.textContent); })()`, 12000); return true; } catch { return false; }
  };
  await openPage();
  const afterReload = await probe();
  await browser.close(); browser = null; page = null;
  await openPage();
  const afterRestart = await probe();
  return { status: afterReload && afterRestart ? 'pass' : 'fail', evidence: { afterReload, afterRestart, note: 'no chooser was answered in this check; a chooser would have timed the probe out' } };
});

check('T05', 'HIL-04: RP2040 and Arm UF2 imports are refused with a named reason; Load does not reach the board; the running program (blink5) keeps running', async () => {
  // the board runs blink5 from T03 (or is put back to it)
  if (picotool('info').code === 0) picotool('reboot');
  await sleep(1500);
  const before = rig('measure', 3);
  await openPage();
  const out = [];
  for (const f of ['refuse-rp2040-family.uf2', 'refuse-arm-family.uf2']) {
    await importFile(f);
    const text = await page.eval(`(() => { const c = document.querySelector('.console'); const d = [...document.querySelectorAll('dialog[open], [role=alert]')].map((x) => x.textContent.trim()).filter(Boolean); return { alerts: d, console: (c?.textContent ?? '').slice(-400) }; })()`);
    const loadState = await page.eval(`(() => { const b = document.querySelector('.tool-load'); return { disabled: b?.disabled ?? null, ariaDisabled: b?.getAttribute('aria-disabled') ?? null, summary: document.querySelector('.hw-summary')?.textContent ?? '' }; })()`);
    out.push({ file: f, ...text, loadState });
    await page.screenshot(join(OUT, `T05-${f.replace('.uf2', '')}.jpg`));
  }
  const after = rig('measure', 3);
  const named = out.every((x) => /RP2040|Arm/.test(J(x.alerts) + x.console));
  const unchanged = near(before.high_ms, 500, 10) && near(after.high_ms, 500, 10);
  return { status: named && unchanged ? 'pass' : 'fail', evidence: { before, after, refusals: out, noUsbTraffic: 'inferred: the board kept running blink5 (no BOOTSEL entry, no write); USB traffic itself is not observed' } };
});

check('T06', 'RAM image (REBOOT2 RAM_IMAGE): ramblink loads to SRAM and runs (double flash); after a RUN reset the flash program (blink5) runs again', async () => {
  await toBootsel();
  await openPage();
  await importFile('ramblink.uf2');
  const r = await load();
  if (!r.ok) return { status: 'fail', evidence: r };
  await sleep(1500);
  const p = rig('pulses', 4);
  const reset = rig('runpulse', 20);
  await sleep(2500);
  const m = rig('measure', 3);
  const pattern = p.widths_ms?.length >= 4 && p.widths_ms.slice(0, 4).every((w) => near(w, 50, 5));
  return { status: pattern && near(m.high_ms, 500, 10) ? 'pass' : 'fail', evidence: { load: r, pulses: p, reset, afterReset: m } };
});

check('T07', "Debug > Run the board's program (REBOOT2 normal) leaves BOOTSEL and starts the flash program (blink5)", async () => {
  await toBootsel();
  await openPage();
  await page.eval(tab('Hardware'));
  await page.waitFor(`document.querySelector('.hw-view .hw-run-board')`, 20000);
  await page.eval(`(() => { document.querySelector('.hw-view .hw-run-board').click(); return true; })()`);
  await sleep(3000);
  const m = rig('measure', 3);
  const err = await page.eval(visibleError);
  return { status: !err && near(m.high_ms, 500, 10) ? 'pass' : 'fail', evidence: { tester: m, error: err } };
});

check('T08', 'HIL-06: usbhello loads; the serial monitor connects to its USB port (2E8A:0009) at 115200 with DTR, shows its lines, sends a line and the board echoes it; reconnect after a reload', async () => {
  await toBootsel();
  await openPage();
  await importFile('usbhello.uf2');
  const r = await load();
  if (!r.ok) return { status: 'fail', evidence: r };
  await sleep(3000);
  const connect = async () => {
    await page.eval(tab('Hardware'));
    await page.waitFor(`document.querySelector('.hw-view .sp-connect-pico')`, 20000);
    await page.eval(`(() => { document.querySelector('.hw-view .sp-connect-pico').click(); return true; })()`);
    let chooser = null; const t0 = Date.now();
    while (Date.now() - t0 < 30000) {
      if (await page.eval(`/Connected/.test(document.querySelector('.hw-view .sp-state')?.textContent ?? '')`)) return { connected: true, chooser };
      if (!chooser && Date.now() - t0 > 3000) chooser = await answerChooser(`(${(await waitCom(5000)) ?? 'COM'})`, 10);
      await sleep(300);
    }
    return { connected: false, chooser, state: await page.eval(`document.querySelector('.hw-view .sp-state')?.textContent ?? ''`) };
  };
  const c1 = await connect();
  let lines = [], echo = null;
  if (c1.connected) {
    await sleep(3500);
    lines = await page.eval(`[...document.querySelectorAll('.hw-view .sp-line')].map((x) => x.textContent).slice(-6)`);
    await page.eval(`(() => { const i = document.querySelector('.hw-view .sp-input'); i.value = 'hi'; document.querySelector('.hw-view .sp-send').click(); return true; })()`);
    await sleep(2500);
    echo = await page.eval(`(document.querySelector('.hw-view .sp-log')?.textContent ?? '').slice(-300)`);
  }
  await page.screenshot(join(OUT, 'T08-monitor.jpg'));
  await openPage();
  const c2 = await connect();
  await sleep(2500);
  const lines2 = c2.connected ? await page.eval(`[...document.querySelectorAll('.hw-view .sp-line')].map((x) => x.textContent).slice(-3)`) : [];
  const ok = c1.connected && lines.some((l) => /usbhello \d+/.test(l)) && /\[h\]\[i\]/.test(echo ?? '') && c2.connected && lines2.some((l) => /usbhello \d+/.test(l));
  return { status: ok ? 'pass' : 'fail', evidence: { load: r, first: { ...c1, lines, echoTail: echo }, afterReload: { ...c2, lines: lines2 }, screenshot: 'T08-monitor.jpg' } };
});

check('T09', 'HIL-09: another tab holds the PICOBOOT interface; Load names the board as busy and writes nothing; after release a load succeeds', async () => {
  await toBootsel();
  await openPage();
  const holder = await browser.newPage();
  await holder.goto(URL0);
  const held = await holder.eval(`(async () => { const d = (await navigator.usb.getDevices()).find((x) => x.productId === 0x000f); if (!d) return 'no device'; await d.open(); if (!d.configuration) await d.selectConfiguration(1);
    const i = d.configuration.interfaces.find((x) => x.alternate.interfaceClass === 0xff); await d.claimInterface(i.interfaceNumber); window.__held = d; return 'claimed interface ' + i.interfaceNumber; })().catch((e) => 'error ' + e.name + ': ' + e.message)`);
  await importFile('blink3-300ms.uf2');
  const r = await load({ timeoutMs: 30000 });
  await holder.eval(`(async () => { try { await window.__held?.close(); } catch {} return true; })()`);
  await holder.close();
  await sleep(1000);
  await openPage();
  await importFile('blink3-300ms.uf2');
  const r2 = await load();
  await sleep(1500);
  const m = r2.ok ? rig('measure', 2) : null;
  const busyNamed = !r.ok && /busy|in use|another/i.test(`${r.error?.code} ${r.error?.text}`);
  return { status: /claimed/.test(held) && busyNamed && r2.ok && near(m?.high_ms, 300, 8) ? 'pass' : 'fail', evidence: { holder: held, whileHeld: r, afterRelease: r2, tester: m } };
});

check('T10', 'HIL-05 and HIL-10: a RUN reset by the tester during the write; the page names the failure; the board is in BOOTSEL (incomplete image refused by the bootrom); a new load recovers it', async () => {
  await toBootsel();
  await openPage();
  await importFile('blink1-100ms.uf2');
  let pulse = null;
  const r = await load({ timeoutMs: 40000, onProgress: async (f) => { if (f >= 0.3) { pulse = { atFraction: Math.round(f * 100) / 100, ...rig('runpulse', 30) }; return true; } return false; } });
  await sleep(3000);
  const afterInfo = picotool('info');
  const blinking = rig('measure', 2);
  const recovered = afterInfo.code === 0 || (await inBootsel(8000));
  let r2 = null, m = null;
  if (recovered) {
    await openPage();
    await importFile('blink1-100ms.uf2');
    r2 = await load();
    await sleep(1500);
    m = r2.ok ? rig('measure', 2) : null;
  }
  const ok = pulse?.ok && !r.ok && recovered && r2?.ok && near(m?.high_ms, 100, 6);
  return { status: ok ? 'pass' : 'fail', evidence: { pulse, interrupted: r, bootselAfter: recovered, gp15AfterReset: blinking, reload: r2, tester: m } };
});

check('T12', 'HIL-10 after T10: whatever the interrupted load left, the board returns to BOOTSEL (reset interface) and a full load of blink1 runs; picotool verify agrees', async () => {
  const before = rig('measure', 2);
  const bs = await toBootsel();
  await openPage();
  await importFile('blink1-100ms.uf2');
  const r = await load();
  await sleep(1500);
  const m = r.ok ? rig('measure', 2) : null;
  await toBootsel();
  const v = picotool('verify', join(UF2, 'blink1-100ms.uf2'));
  picotool('reboot');
  const ok = r.ok && near(m?.high_ms, 100, 6) && v.code === 0;
  return { status: ok ? 'pass' : 'fail', evidence: { runningBefore: before, bootsel: bs, load: r, tester: m, picotoolVerify: v.out.split('\n').slice(-2) } };
});

/** T13 step: blink1 loaded and running, then bigblink3 (blink3 padded to about 550 KB, a load of several seconds, so that 90 % still
 *  leaves sectors to write) loaded and the board reset by RUN at `frac` of the write. */
async function interruptAt(frac) {
  await toBootsel();
  await openPage();
  await importFile('blink1-100ms.uf2');
  const base = await load();
  await sleep(1200);
  await toBootsel();
  await openPage();
  await importFile('bigblink3-300ms.uf2');
  let pulse = null, fired = null;
  const arm = await armRig(30); // the tester is opened before the load: the pulse follows the progress within a few ms
  const r = await load({ timeoutMs: 40000, onProgress: async (f) => { if (f >= frac) { pulse = { atFraction: Math.round(f * 100) / 100 }; fired = arm.fire(); return true; } return false; } });
  if (fired) pulse = { ...pulse, ...(await fired) }; else arm.cancel();
  await sleep(3000);
  const inBs = picotool('info').code === 0 || (await inBootsel(6000));
  const m = rig('measure', 2.5);
  const what = inBs ? 'BOOTSEL' : near(m.high_ms, 100, 6) ? 'old program (blink1, 100 ms)' : near(m.high_ms, 300, 8) ? 'new program (blink3, 300 ms)' : m.edges === 0 ? 'no GP15 activity (not BOOTSEL)' : 'other GP15 pattern';
  // recovery: a full load of blink1 from BOOTSEL (the state the erase-first programmer should leave)
  let reload = null, after = null;
  if (inBs) { await openPage(); await importFile('blink1-100ms.uf2'); reload = await load(); await sleep(1500); after = reload.ok ? rig('measure', 2) : null; }
  // a pulse that came after the load had finished (the page said Done and the new program runs) shows nothing about an
  // interruption: inconclusive, not a failure of the programmer
  if (r.ok && what === 'new program (blink3, 300 ms)') return { status: 'inconclusive', evidence: { requested: frac, pulse, page: 'Done', boardAfter: what, gp15: m, note: 'the RUN pulse came after the load had finished' } };
  const ok = Boolean(pulse?.ok) && !r.ok && what === 'BOOTSEL' && reload?.ok && near(after?.high_ms, 100, 6);
  return { status: ok ? 'pass' : 'fail', evidence: { requested: frac, baseLoad: base.ok, pulse, page: r.ok ? 'Done' : r.error, boardAfter: what, gp15: m, reload, tester: after,
    expected: 'erase-first programmer (2026-11-23): after an interruption the flash holds no bootable image and the board starts in BOOTSEL', needsHand: !inBs && m.edges === 0 } };
}
check('T13a', 'T10 at 10 % of the write (bigblink3 over blink1): the board starts in BOOTSEL (erase-first programmer); a full load recovers it', () => interruptAt(0.1));
check('T13b', 'T10 at 50 % of the write (bigblink3 over blink1): the board starts in BOOTSEL (erase-first programmer); a full load recovers it', () => interruptAt(0.5));
check('T13c', 'T10 at 90 % of the write (bigblink3 over blink1): the board starts in BOOTSEL (erase-first programmer); a full load recovers it', () => interruptAt(0.9));

check('T17', 'HIL-05 as worded (attended): the USB cable pulled during a load of hugeblink3 (about 3 MB, about half a minute) over blink1; the page names the failure; plugged in again WITHOUT BOOTSEL, the board starts in BOOTSEL by itself; a full load recovers it', async () => {
  await toBootsel();
  await openPage();
  await importFile('blink1-100ms.uf2');
  const base = await load();
  await sleep(1200);
  await toBootsel();
  await openPage();
  await importFile('hugeblink3-300ms.uf2');
  console.log(">>> T17: the load starts now. Pull the Pico's USB cable while the progress bar runs, then plug it back in WITHOUT holding BOOTSEL.");
  const r = await load({ timeoutMs: 180000 });
  const t0 = Date.now();
  const back = await inBootsel(120000); // the person plugs the cable back in
  const m = rig('measure', 2);
  let reload = null, after = null;
  if (back) { await openPage(); await importFile('blink1-100ms.uf2'); reload = await load(); await sleep(1500); after = reload.ok ? rig('measure', 2) : null; }
  const ok = base.ok && !r.ok && r.error?.code === 'disconnected' && back && reload?.ok && near(after?.high_ms, 100, 6);
  return { status: ok ? 'pass' : 'fail', evidence: { baseLoad: base.ok, page: r.ok ? 'Done (the cable was not pulled during the write)' : r.error, bootselAfterReplug: back, secondsToBootsel: Math.round((Date.now() - t0) / 1000), gp15InBootsel: m, reload, tester: after } };
});

check('T18', 'HIL-06 UART variant: blink2 loaded from the page prints over UART0 (GP0) at 115200; the tester decodes the line (DP0, book rig link) as the program text', async () => {
  await toBootsel();
  await openPage();
  await importFile('blink2-200ms.uf2');
  const r = await load();
  if (!r.ok) return { status: 'fail', evidence: r };
  await sleep(1500);
  const u = rig('uart', 2.5, 115200);
  const lines = (u.text ?? '').split(/\r?\n/).filter((l) => /^build 2 half 200 ms tick \d+$/.test(l));
  const ticks = lines.map((l) => Number(l.split(' ').pop()));
  const ok = u.ok && lines.length >= 5 && ticks.every((t, i) => i === 0 || t === ticks[i - 1] + 1);
  return { status: ok ? 'pass' : 'fail', evidence: { load: r, uart: { bytes: u.bytes, firstLines: lines.slice(0, 4), lines: lines.length }, note: 'observed on the wire by the tester, not through a USB-UART adapter and the page monitor (no adapter on the rig)' } };
});

check('T19', 'Nothing runnable (a fresh C project, not built): Download .uf2 shows the reason in the Program card, not only in the console (no board needed)', async () => {
  await openPage();
  await page.eval(`localStorage.clear(); new Promise((r) => { const d = indexedDB.deleteDatabase('mavilera-projects'); d.onsuccess = d.onerror = d.onblocked = () => r(true); })`);
  await openPage();
  await page.eval(tab('Hardware'));
  await page.waitFor(`document.querySelector('.hw-view .hw-download')`, 10000);
  await page.eval(`(() => { document.querySelector('.hw-view .hw-download').click(); return true; })()`);
  const shown = await page.waitFor(`(() => { const e = document.querySelector('.hw-view .hw-error'); return e && !e.hidden && e.dataset.code === 'not-bootable'; })()`, 8000).then(() => true, () => false);
  const text = await page.eval(`document.querySelector('.hw-view .hw-error')?.textContent ?? ''`);
  await page.screenshot(join(OUT, 'T19-not-bootable.jpg'));
  return { status: shown ? 'pass' : 'fail', evidence: { shown, text, screenshot: 'T19-not-bootable.jpg' } };
});

/** A Pico SDK C program for T20: GP15 high and low for `half` ms each; USB stdio, so the build carries the reset interface. */
const blinkC = (half) => ['#include "pico/stdlib.h"', '', '#define LED 15', `#define HALF_MS ${half}`, '', 'int main(void) {',
  '    stdio_init_all();', '    gpio_init(LED);', '    gpio_set_dir(LED, GPIO_OUT);', '    for (;;) {',
  '        gpio_put(LED, 1); sleep_ms(HALF_MS);', '        gpio_put(LED, 0); sleep_ms(HALF_MS);', '    }', '}', ''].join('\n');

check('T20', 'HIL-01 and HIL-02 from a Full project: a Pico SDK C blink built in the page (Load builds first) is loaded, verified and runs; five builds (GP15 100..500 ms), the build number follows, no chooser after the first grant', async () => {
  await toBootsel();
  await openPage();
  await page.eval(`localStorage.clear(); new Promise((r) => { const d = indexedDB.deleteDatabase('mavilera-projects'); d.onsuccess = d.onerror = d.onblocked = () => r(true); })`);
  await openPage();
  const fc = await page.eval(`(async () => { const { FullCompiler } = await import('/src/arch/pico2/full/client.js'); const f = new FullCompiler(); await f.load(); return { ready: Boolean(f.ready) }; })()`);
  await page.eval(`(() => { document.querySelector('.proj-ibtn[data-act=new]').click(); return true; })()`);
  await page.waitFor(`document.querySelector('.proj-form input')`);
  await page.eval(`(() => { document.querySelector('.proj-form input').value = 'main.c'; document.querySelector('.proj-form button[type=submit]').click(); return true; })()`);
  await page.waitFor(`document.querySelector('.proj-file[data-name="main.c"]')`);
  await page.eval(`(() => { document.querySelector('.proj-file[data-name="main.c"]').click(); return true; })()`);
  await sleep(300);
  await page.eval(`(() => { document.querySelector('.proj-ibtn[data-act=entry]').click(); return true; })()`);
  await sleep(300);
  await page.eval(`(() => { document.querySelector('.proj-choice[data-option="stdio"][data-value="usb"]').click(); return true; })()`);
  await sleep(500);
  const runs = [];
  for (const half of [100, 200, 300, 400, 500]) {
    await toBootsel();
    const src = J(blinkC(half));
    await page.eval(`(() => { const a = document.querySelector('.ed-panel:not([hidden]) textarea.ed-input'); a.value = ${src}; a.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await sleep(700);
    const r = await load({ confirmMs: 180000, timeoutMs: 120000 });
    await sleep(1800);
    const m = r.ok ? rig('measure', Math.max(2, (half * 6) / 1000)) : null;
    runs.push({ half, ok: r.ok, confirm: r.confirmText ?? null, chooser: /^chosen/.test(r.chooser?.out ?? ''), badge: r.badge ?? null, error: r.error ?? null, high_ms: m?.high_ms ?? null, low_ms: m?.low_ms ?? null });
    if (!r.ok) break;
  }
  try { await toBootsel(); } catch { /* the last program is left running */ }
  const ns = runs.map((x) => Number(/build (\d+)/.exec(x.confirm ?? '')?.[1]));
  const ok = runs.length === 5 && runs.every((x) => x.ok && near(x.high_ms, x.half, 6) && near(x.low_ms, x.half, 6))
    && ns.every((n, i) => i === 0 || n === ns[i - 1] + 1) && runs.slice(1).every((x) => !x.chooser);
  return { status: ok ? 'pass' : 'fail', evidence: { compiler: fc, runs, buildNumbers: ns } };
});

/** A Pico SDK C program for T29: prints `tag n` every 500 ms over USB stdio and echoes each received character as [c]. */
const helloC = (tag) => ['#include <stdio.h>', '#include "pico/stdlib.h"', '', 'int main(void) {', '    stdio_init_all();',
  '    unsigned n = 0;', '    absolute_time_t next = make_timeout_time_ms(500);', '    for (;;) {',
  '        int c = getchar_timeout_us(10000);', '        if (c >= 0 && c != 13 && c != 10) printf("[%c]", c);',
  `        if (time_reached(next)) { printf("${tag} %u\\n", n++); next = make_timeout_time_ms(500); }`, '    }', '}', ''].join('\n');

check('T29', 'Build and monitor in one flow (Pico Full): a fresh C project (USB stdio) whose program prints a per-run token is built in the page, loaded and run; the serial monitor shows that token, a line sent from the monitor comes back as the board echoes it', async () => {
  const tag = `t29-${Date.now().toString(36)}`;
  await toBootsel();
  await openPage();
  await page.eval(`localStorage.clear(); new Promise((r) => { const d = indexedDB.deleteDatabase('mavilera-projects'); d.onsuccess = d.onerror = d.onblocked = () => r(true); })`);
  await openPage();
  await page.eval(`(() => { document.querySelector('.proj-ibtn[data-act=new]').click(); return true; })()`);
  await page.waitFor(`document.querySelector('.proj-form input')`);
  await page.eval(`(() => { document.querySelector('.proj-form input').value = 'main.c'; document.querySelector('.proj-form button[type=submit]').click(); return true; })()`);
  await page.waitFor(`document.querySelector('.proj-file[data-name="main.c"]')`);
  await page.eval(`(() => { document.querySelector('.proj-file[data-name="main.c"]').click(); return true; })()`);
  await sleep(300);
  await page.eval(`(() => { document.querySelector('.proj-ibtn[data-act=entry]').click(); return true; })()`);
  await sleep(300);
  await page.eval(`(() => { document.querySelector('.proj-choice[data-option="stdio"][data-value="usb"]').click(); return true; })()`);
  await sleep(500);
  await page.eval(`(() => { const a = document.querySelector('.ed-panel:not([hidden]) textarea.ed-input'); a.value = ${J(helloC(tag))}; a.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await sleep(700);
  const r = await load({ confirmMs: 180000, timeoutMs: 120000 });
  if (!r.ok) return { status: 'fail', evidence: { tag, load: r } };
  await sleep(3000);
  await page.eval(tab('Hardware'));
  await page.waitFor(`document.querySelector('.hw-view .sp-connect-pico')`, 20000);
  await page.eval(`(() => { document.querySelector('.hw-view .sp-connect-pico').click(); return true; })()`);
  let chooser = null, connected = false; const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    if (await page.eval(`/Connected/.test(document.querySelector('.hw-view .sp-state')?.textContent ?? '')`)) { connected = true; break; }
    if (!chooser && Date.now() - t0 > 3000) chooser = await answerChooser(`(${(await waitCom(5000)) ?? 'COM'})`, 10);
    await sleep(300);
  }
  let lines = [], echo = null;
  if (connected) {
    await sleep(3500);
    lines = await page.eval(`[...document.querySelectorAll('.hw-view .sp-line')].map((x) => x.textContent).slice(-6)`);
    await page.eval(`(() => { const i = document.querySelector('.hw-view .sp-input'); i.value = 'ok'; document.querySelector('.hw-view .sp-send').click(); return true; })()`);
    await sleep(2500);
    echo = await page.eval(`(document.querySelector('.hw-view .sp-log')?.textContent ?? '').slice(-300)`);
  }
  await page.screenshot(join(OUT, 'T29-build-monitor.jpg'));
  const re = new RegExp(`${tag} \\d+`);
  const ok = connected && lines.some((l) => re.test(l)) && /\[o\]\[k\]/.test(echo ?? '');
  return { status: ok ? 'pass' : 'fail', evidence: { tag, load: r, connected, chooser, lines, echoTail: echo, screenshot: 'T29-build-monitor.jpg' } };
});

// ---- P1-H3 board checks B1-B6 (R-USB-02 §8.3; docs/hardware/p1-h3/) --------------------------------------------------------
// Programs: tools/pico2-hil/h3-programs.mjs (the templates' start-up; GP15 and a UART line per change). A MAVILERA image has no
// USB, so every RAM check ends with a RUN reset by the tester: the flash program (blink1, USB reset interface) runs again, which
// also shows that the RAM image left the flash alone.
const H3DIR = process.env.HIL_H3 ?? 'C:/pico/mavilera-hil/h3';
let h3facts = null;
const h3 = (name) => { h3facts ??= h3WriteAll(H3DIR); return { file: join(H3DIR, name), facts: h3facts[name] }; };
// rp2350Drive(): defined with T15 below ("X:\\" or null)
/** The board in BOOTSEL, then `file` copied to its drive (the bootrom's own UF2 path). */
async function toDrive(file, before = null) {
  await toBootsel();
  let d = null; const t0 = Date.now();
  while (!d && Date.now() - t0 < 15000) { d = rp2350Drive(); if (!d) await sleep(700); }
  if (!d) throw new Error('no RP2350 drive');
  const cap = before ? await before() : null;
  copyFileSync(file, `${d}${file.split(/[\\/]/).pop()}`);
  return { drive: d, cap };
}
/** A UART capture started in the background (the tester port is then busy until it ends). */
function uartCapture(seconds, baud = 115200) {
  const p = spawn(PY, ['-I', join(HERE, 'rig.py'), 'uart', String(seconds), String(baud)], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; p.stdout.on('data', (d) => { out += d; });
  return new Promise((ok) => p.on('exit', () => { try { ok(JSON.parse(out.trim().split(/\r?\n/).pop())); } catch { ok({ ok: false, error: out.slice(-200) }); } }));
}
/** RUN reset: the flash program runs again (blink1, GP15 100 ms). */
async function backToFlash() { const p = rig('runpulse', 30); await sleep(2500); const m = rig('measure', 1.5); return { pulse: p.ok, gp15: m, flashProgram: near(m.high_ms, 100, 6) ? 'blink1 (100 ms)' : 'other' }; }
/** Lines "<tag> <hex>" in a capture: how many, and whether they count up by one. */
function tagLines(text, tag) {
  const ns = [...(text ?? '').matchAll(new RegExp(`${tag} ([0-9a-f]{8})\\n`, 'g'))].map((m) => parseInt(m[1], 16));
  return { count: ns.length, consecutive: ns.length > 1 && ns.every((n, i) => i === 0 || n === ns[i - 1] + 1) };
}
/** A MAVILERA assembly program built in the page (Full, a clean project), the form chosen by the tick box; then Load. */
async function pageAsmLoad(text, { keep = false } = {}) {
  await openPage();
  await page.eval(`localStorage.clear(); new Promise((r) => { const d = indexedDB.deleteDatabase('mavilera-projects'); d.onsuccess = d.onerror = d.onblocked = () => r(true); })`);
  await openPage();
  await page.waitFor(`document.querySelector('textarea.ed-input')`, 15000);
  await page.eval(`(() => { const a = document.querySelector('.ed-panel:not([hidden]) textarea.ed-input') ?? document.querySelector('textarea.ed-input'); a.value = ${J(text)}; a.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await sleep(500);
  await page.eval(`(document.querySelector('.tool-build').click(), true)`);
  await sleep(2000);
  await page.eval(tab('Hardware'));
  await page.waitFor(`/image/.test(document.querySelector('.hw-summary')?.textContent ?? '')`, 15000);
  const box = `document.querySelector('.hw-program label.hw-toggle input')`;
  if (await page.eval(`${box}.checked`) !== keep) await page.eval(`(${box}.click(), true)`);
  await sleep(500);
  const summary = await page.eval(`document.querySelector('.hw-summary').textContent`);
  const r = await load({ confirmMs: 30000 });
  return { summary, ...r };
}
const armMode = async () => { await toBootsel(); const r = picotool('reboot', '-u', '-c', 'arm'); await sleep(3000); return { reboot: r.out.split('\n').pop(), inBootsel: await inBootsel(10000) }; };

check('B1a', 'P1-H3 B1 (page): a MAVILERA assembly program loaded as the RAM image (PICOBOOT write + REBOOT2 RAM_IMAGE) runs: GP15 120 ms, its UART lines (strings in .data at 0x20040000); after a RUN reset the flash program runs again', async () => {
  const r = await pageAsmLoad(blinkUart({ tag: 'b1-page', half: 120000 }), { keep: false });
  await sleep(1500);
  const m = rig('measure', 2), u = rig('uart', 2), t = tagLines(u.text, 'b1-page');
  const back = await backToFlash();
  const ok = r.ok && /RAM image/.test(r.summary) && /gone at the next reset/.test(r.confirmText ?? '') && near(m.high_ms, 120, 1) && near(m.low_ms, 120, 1) && t.count >= 10 && t.consecutive && back.flashProgram !== 'other';
  return { status: ok ? 'pass' : 'fail', evidence: { load: r, gp15: m, uart: { ...t, head: u.text?.slice(0, 60) }, afterRunReset: back } };
});
check('B1b', 'P1-H3 B1 (drive): the RAM UF2 of the same builder copied to the RP2350 drive runs (GP15 150 ms, UART lines from .data); after a RUN reset the flash program runs again', async () => {
  const { file, facts } = h3('h3-b1-ram.uf2');
  const d = await toDrive(file); await sleep(2500);
  const m = rig('measure', 2), u = rig('uart', 2), t = tagLines(u.text, 'b1-ram');
  const back = await backToFlash();
  const ok = near(m.high_ms, 150, 1) && near(m.low_ms, 150, 1) && t.count >= 8 && t.consecutive && back.flashProgram !== 'other';
  return { status: ok ? 'pass' : 'fail', evidence: { image: facts, drive: d.drive, gp15: m, uart: { ...t, head: u.text?.slice(0, 60) }, afterRunReset: back } };
});
check('B2a', 'P1-H3 B2 (page, RAM): BOOTSEL entered on the Arm cores (picotool reboot -u -c arm); the page loads the RAM image (REBOOT2 RAM_IMAGE): does it run (the bootrom switches to RISC-V by itself)?', async () => {
  const arm = await armMode();
  const r = await pageAsmLoad(blinkUart({ tag: 'b2-page', half: 200000 }), { keep: false });
  await sleep(2500);
  const m = rig('measure', 2), u = rig('uart', 2), t = tagLines(u.text, 'b2-page');
  const bs = picotool('info').code === 0;
  const back = await backToFlash();
  const runs = near(m.high_ms, 200, 1) && t.count >= 5;
  return { status: r.ok && runs ? 'pass' : 'fail', evidence: { arm, load: r, gp15: m, uart: { ...t, head: u.text?.slice(0, 60) }, inBootselAfter: bs, finding: runs ? 'switched to RISC-V by itself' : 'did not run', afterRunReset: back } };
});
check('B2b', 'P1-H3 B2 (drive, RAM): BOOTSEL on the Arm cores; the RAM UF2 copied to the drive: does it run?', async () => {
  const arm = await armMode();
  const { file, facts } = h3('h3-b2-ram.uf2');
  let d = null; const t0 = Date.now();
  while (!d && Date.now() - t0 < 15000) { d = rp2350Drive(); if (!d) await sleep(700); }
  copyFileSync(file, `${d}h3-b2-ram.uf2`); await sleep(3000);
  const m = rig('measure', 2), u = rig('uart', 2), t = tagLines(u.text, 'b2-ram');
  const back = await backToFlash();
  const runs = near(m.high_ms, 250, 1) && t.count >= 4;
  return { status: runs ? 'pass' : 'fail', evidence: { arm, image: facts, drive: d, gp15: m, uart: { ...t, head: u.text?.slice(0, 60) }, finding: runs ? 'switched to RISC-V by itself' : 'did not run', afterRunReset: back } };
});
/** The probe's lines "NAME=xxxxxxxx" of its last complete block. */
function probeValues(text, tag) {
  const blocks = (text ?? '').split(`${tag}\n`).slice(1).filter((b) => PROBE_REGS.every(([n]) => new RegExp(`${n}=[0-9a-f]{8}`).test(b)));
  if (!blocks.length) return null;
  return Object.fromEntries(PROBE_REGS.map(([n]) => [n, `0x${new RegExp(`${n}=([0-9a-f]{8})`).exec(blocks[0])[1]}`]));
}
check('B3r', 'P1-H3 B3 (RAM_IMAGE after BOOTSEL): the entry-state probe (ENTRY_POINT = its _start, no board entry code) copied as a RAM UF2 prints what the bootrom left', async () => {
  const { file, facts } = h3('h3-b3-ram.uf2');
  await toDrive(file); await sleep(1500);
  const u = rig('uart', 3.5);
  const v = probeValues(u.text, 'b3-probe-ram');
  const back = await backToFlash();
  return { status: v ? 'pass' : 'fail', evidence: { image: facts, values: v, raw: u.text?.slice(0, 400), afterRunReset: back } };
});
check('B5', 'P1-H3 B5: the programs at 1, 4 and 12 MHz (RAM UF2): GP15 100 ms each (TIMER0 from the 12 MHz crystal), UART text right at the clock\'s baud (57600 at 1 MHz, else 115200); hello-uart.s unchanged prints its line at each clock', async () => {
  const runs = [];
  for (const c of ['1', '4', '12']) {
    const baud = c === '1' ? 57600 : 115200;
    const { file, facts } = h3(`h3-b5-${c}mhz.uf2`);
    await toDrive(file); await sleep(2500);
    const m = rig('measure', 2), u = rig('uart', 2, baud), t = tagLines(u.text, `b5-${c}mhz`);
    await backToFlash();
    // the template itself (prints once, then ebreak): the capture runs while the image starts
    const hello = h3Image(h3Assemble(readFileSync(new URL('../../content/pico2/templates/hello-uart.s', import.meta.url), 'utf8'), c, 'hello-uart.s'), 'ram');
    const hf = join(H3DIR, `hello-uart-${c}mhz.uf2`); writeFileSync(hf, hello.uf2);
    const d = await toDrive(hf, async () => { const p = uartCapture(10, baud); await sleep(2000); return { p }; }); // a drive copy starts the image some seconds later
    const hu = await d.cap.p;
    await backToFlash();
    const helloOk = /Hello from Hazard3 on the Pico 2!\n/.test(hu.text ?? '');
    runs.push({ clock: c, baud, gp15: { high_ms: m.high_ms, low_ms: m.low_ms, edges: m.edges }, uart: t, hello: helloOk, helloText: hu.text?.slice(0, 60), image: facts?.entry });
  }
  const ok = runs.every((x) => near(x.gp15.high_ms, 100, 0.5) && near(x.gp15.low_ms, 100, 0.5) && x.uart.count >= 8 && x.uart.consecutive && x.hello);
  return { status: ok ? 'pass' : 'fail', evidence: { runs, simulator: 'the same program waits 100000 TIMER0 ticks of 1 us (12 clk_ref cycles from the 12 MHz crystal) at every clock: 100 ms in the simulator by construction' } };
});
for (const [id, name, tag, what] of [['B6a', 'h3-b6-ebreak.uf2', 'b6-ebreak', 'ebreak'], ['B6b', 'h3-b6-illegal.uf2', 'b6-illegal', 'an illegal instruction (all-zero word)']]) {
  check(id, `P1-H3 B6: after six changes and "<tag> end", ${what} traps to the end handler H1 and the program parks: no further GP15 edges or UART bytes, no reboot (not in BOOTSEL); a RUN reset recovers`, async () => {
    const { file, facts } = h3(name);
    const d = await toDrive(file, async () => { const p = uartCapture(10); await sleep(2000); return { p }; });
    const u = await d.cap.p;
    const t = tagLines(u.text, tag);
    const ended = new RegExp(`${tag} end\\n$`).test(u.text ?? '');
    const m = rig('measure', 2), u2 = rig('uart', 2);
    const bs = picotool('info').code === 0;
    const back = await backToFlash();
    const ok = t.count === 6 && t.consecutive && ended && m.edges === 0 && (u2.bytes ?? 1) === 0 && !bs && back.flashProgram !== 'other';
    return { status: ok ? 'pass' : 'fail', evidence: { image: facts, uartDuringRun: { ...t, ended, tail: u.text?.slice(-40), capture: u.ok ? 'ok' : u.error }, afterEnd: { gp15: m, uartBytes: u2.bytes, inBootsel: bs }, afterRunReset: back } };
  });
}

// Attended (flash images have no USB: BOOTSEL by hand before each). Run one at a time with --only.
check('B4a', 'P1-H3 B4: with the board in BOOTSEL (by hand), the page loads a MAVILERA program as the packaged flash image ("Keep after a reset"): it runs (GP15 175 ms, its lines); the old flash program (the B3 probe) is gone; a RUN reset runs it again from flash', async () => {
  const r = await pageAsmLoad(blinkUart({ tag: 'b4-flash', half: 175000 }), { keep: true });
  await sleep(2500);
  const m = rig('measure', 2), u = rig('uart', 2), t = tagLines(u.text, 'b4-flash');
  rig('runpulse', 30); await sleep(2500);
  const m2 = rig('measure', 2), u2 = rig('uart', 2), t2 = tagLines(u2.text, 'b4-flash');
  const oldGone = !/b3-probe/.test(`${u.text}${u2.text}`);
  const ok = r.ok && /flash image/.test(r.summary) && near(m.high_ms, 175, 1) && t.count >= 5 && t.consecutive && near(m2.high_ms, 175, 1) && t2.count >= 5 && oldGone;
  return { status: ok ? 'pass' : 'fail', evidence: { load: r, gp15: m, uart: { ...t, head: u.text?.slice(0, 60) }, afterRunReset: { gp15: m2, uart: t2 }, oldProgramGone: oldGone } };
});
check('B4b', 'P1-H3 B4 after a power cycle (by hand): the packaged flash image runs again (GP15 175 ms, its lines counting up)', async () => {
  const m = rig('measure', 2), u = rig('uart', 2), t = tagLines(u.text, 'b4-flash');
  const ok = near(m.high_ms, 175, 1) && t.count >= 5 && t.consecutive;
  return { status: ok ? 'pass' : 'fail', evidence: { gp15: m, uart: { ...t, head: u.text?.slice(0, 60) } } };
});
check('B2c', 'P1-H3 B2 (page, flash): from BOOTSEL (by hand) the chip is put into BOOTSEL on the Arm cores (picotool reboot -u -c arm); the page loads the packaged flash image (FLASH_UPDATE reboot): does it run?', async () => {
  const r0 = picotool('reboot', '-u', '-c', 'arm'); await sleep(3000);
  const arm = { reboot: r0.out.split('\n').pop(), inBootsel: await inBootsel(10000) };
  const r = await pageAsmLoad(blinkUart({ tag: 'b2-flash', half: 225000 }), { keep: true });
  await sleep(2500);
  const m = rig('measure', 2), u = rig('uart', 2), t = tagLines(u.text, 'b2-flash');
  const runs = near(m.high_ms, 225, 1) && t.count >= 4;
  return { status: r.ok && runs ? 'pass' : 'fail', evidence: { arm, load: r, gp15: m, uart: { ...t, head: u.text?.slice(0, 60) }, finding: runs ? 'switched to RISC-V by itself' : 'did not run' } };
});
check('B6c', 'P1-H3 B6 (stuck): from BOOTSEL (by hand) the page loads a flash image that ends in a loop (after six changes and "b6-stuck end"): nothing more happens, a RUN reset only starts it again (still stuck, no USB); recovery then needs BOOTSEL by hand (next step, B6d)', async () => {
  const r = await pageAsmLoad(blinkUart({ tag: 'b6-stuck', half: 50000, end: 'stuck', count: 6 }), { keep: true });
  await sleep(3000);
  const m = rig('measure', 2);
  rig('runpulse', 30); await sleep(1500);
  const m2 = rig('measure', 2);
  const usb = picotool('info').code === 0 || Boolean(picoCom());
  const ok = r.ok && m.edges === 0 && m2.edges === 0 && !usb;
  return { status: ok ? 'pass' : 'fail', evidence: { load: r, gp15AfterEnd: m, gp15AfterRunReset: m2, onUsb: usb } };
});
check('B6d', 'P1-H3 B6 recovery: after BOOTSEL by hand the board is in BOOTSEL (picotool sees it) and a load of blink1 recovers it (GP15 100 ms)', async () => {
  const bs = await inBootsel(10000);
  const l = bs ? picotool('load', '-x', join(UF2, 'blink1-100ms.uf2')) : null;
  await sleep(3000);
  const m = rig('measure', 2);
  const ok = bs && l?.code === 0 && near(m.high_ms, 100, 6);
  return { status: ok ? 'pass' : 'fail', evidence: { inBootsel: bs, load: l?.out.split('\n').slice(-2), gp15: m } };
});

check('T21', 'E-USB-1 descriptors: the BOOTSEL device as the browser sees it (WebUSB getDevices, read only): vendor and product, serial number, interfaces with class, subclass, protocol and endpoints; the serial equals the one of every earlier record', async () => {
  await toBootsel();
  await openPage();
  const d = await page.eval(`(async () => {
    const all = await navigator.usb.getDevices();
    const dev = all.find((x) => x.vendorId === 0x2e8a && x.productId === 0x000f);
    if (!dev) return null;
    const c = dev.configuration ?? dev.configurations?.[0] ?? null;
    return { vendorId: dev.vendorId, productId: dev.productId, serial: dev.serialNumber, product: dev.productName, manufacturer: dev.manufacturerName,
      usbVersion: [dev.usbVersionMajor, dev.usbVersionMinor], config: c && c.configurationValue,
      interfaces: (c?.interfaces ?? []).map((i) => ({ n: i.interfaceNumber, alt: i.alternate.alternateSetting, cls: i.alternate.interfaceClass, sub: i.alternate.interfaceSubclass, proto: i.alternate.interfaceProtocol,
        endpoints: i.alternate.endpoints.map((e) => ({ n: e.endpointNumber, dir: e.direction, type: e.type, size: e.packetSize })) })) };
  })()`);
  const picoboot = d?.interfaces?.find((i) => i.cls === 0xff);
  const ok = Boolean(d) && d.serial === '6FC86925BF983634' && Boolean(picoboot) && picoboot.endpoints.length === 2;
  return { status: ok ? 'pass' : 'fail', evidence: { device: d, picobootInterface: picoboot ?? null } };
});

check('T22', 'HIL-03 (P1-H2): with a program running (usbhello, USB stdio with the reset interface), Load restarts the board into BOOTSEL by itself, finds it by its serial and loads blink3; a second Load (blink2) from the running blink3 needs no chooser and no hand', async () => {
  await toBootsel();
  // a clean project: Load builds the project's sources first, so a C project left by T20 would be built instead of the import
  await openPage();
  await page.eval(`localStorage.clear(); new Promise((r) => { const d = indexedDB.deleteDatabase('mavilera-projects'); d.onsuccess = d.onerror = d.onblocked = () => r(true); })`);
  let base;
  if (process.env.HIL_T22_BASE === 'picotool') { const l = picotool('load', '-x', join(UF2, 'usbhello.uf2')); base = { ok: l.code === 0, by: 'picotool load -x' }; }
  else { await openPage(); await importFile('usbhello.uf2'); base = await load(); }
  await sleep(2500);
  const runningCom = await waitCom(10000);
  const loads = [];
  for (const [file, half] of [['blink3-300ms.uf2', 300], ['blink2-200ms.uf2', 200]]) {
    await openPage();
    await importFile(file);
    const inBsBefore = picotool('info').code === 0;
    const phases = [];
    const watch = setInterval(async () => { try { const t = await page.eval(stateText); if (phases.at(-1) !== t) phases.push(t); } catch { /* navigating */ } }, 150);
    const r = await load({ chooserName: 'Pico', timeoutMs: 120000, confirmMs: 40000 });
    clearInterval(watch);
    const detail = r.ok ? null : await page.eval(`import('/src/arch/pico2/hw/session.js').then(({ hardwareSession }) => JSON.stringify(hardwareSession().state.error))`).catch((e) => String(e));
    await sleep(1800);
    const m = r.ok ? rig('measure', 2.5) : null;
    loads.push({ file, wasInBootsel: inBsBefore, ok: r.ok, chooser: r.chooser?.out ?? null, error: r.error ?? null, detail, phases, high_ms: m?.high_ms ?? null, low_ms: m?.low_ms ?? null });
    if (!r.ok) break;
    await sleep(2500); // the new program's USB (with its reset interface) enumerates
  }
  const ok = base.ok && loads.length === 2 && loads.every((x, i) => x.ok && !x.wasInBootsel && near(x.high_ms, [300, 200][i], 6) && x.phases.some((t) => /Restarting the Pico 2 into BOOTSEL/.test(t)))
    && !/^chosen/.test(loads[1].chooser ?? '');
  return { status: ok ? 'pass' : 'fail', evidence: { baseLoad: base.ok, runningCom, loads } };
});

check('T11','Hardware tab > Log: Copy report gives the board test report (serial number shortened)', async () => {
  await page.eval(tab('Hardware'));
  await page.eval(tab('Log'));
  await page.eval(`(() => { window.__copied = null; const w = (t) => { window.__copied = t; return Promise.resolve(); }; try { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: w } }); } catch { navigator.clipboard.writeText = w; } return true; })()`);
  await page.eval(`(() => { document.querySelector('.hw-report-copy')?.click(); return true; })()`);
  await sleep(1500);
  const rep = await page.eval(`window.__copied`);
  if (rep) writeFileSync(join(OUT, 'T11-report.txt'), rep);
  const ok = Boolean(rep) && /board test report/i.test(rep) && !/6FC86925BF983634/.test(rep);
  return { status: ok ? 'pass' : 'fail', evidence: { firstLines: rep?.split('\n').slice(0, 12), file: rep ? 'T11-report.txt' : null } };
});

check('T14', 'HIL-07 (C and assembly, SDK-built part): casm.uf2 imported and loaded; GP15 high 100, 200, 300 ms in turn (from the assembly function), low 100 ms; its USB lines show the assembly called back into C once per pulse', async () => {
  await toBootsel();
  await openPage();
  await importFile('casm.uf2');
  const r = await load();
  if (!r.ok) return { status: 'fail', evidence: r };
  await sleep(1500);
  const p = rig('pulses', 4);
  const com = await waitCom();
  const ser = com ? spawnSync(PY, ['-I', '-c', `import serial,time\ns=serial.Serial('${com}',115200,timeout=0.3);s.dtr=True\nt=time.time();b=b''\nwhile time.time()-t<3: b+=s.read(256)\nprint(b.decode('utf-8','replace'))`], { encoding: 'utf8', timeout: 20000 }) : null;
  const lines = (ser?.stdout ?? '').split(/\r?\n/).filter((l) => /^casm k \d+/.test(l));
  const parsed = lines.map((l) => /casm k (\d+) high (\d+) calls (\d+)/.exec(l)).filter(Boolean).map((m) => ({ k: +m[1], high: +m[2], calls: +m[3] }));
  const linesOk = parsed.length >= 2 && parsed.every((x) => x.high === 100 * (x.k % 3 + 1) && x.calls === x.k + 1);
  const w = p.widths_ms ?? [];
  // three consecutive full pulses must be 100, 200, 300 ms in some rotation (the capture may start anywhere in the cycle)
  const cyc = [100, 200, 300];
  const widthsOk = w.length >= 4 && w.slice(1, -1).every((x, i, a) => { const j = cyc.findIndex((c) => Math.abs(c - x) <= 6); const prev = i ? cyc.findIndex((c) => Math.abs(c - a[i - 1]) <= 6) : -1; return j >= 0 && (prev < 0 || j === (prev + 1) % 3); });
  const gapsOk = (p.gaps_ms ?? []).length >= 2 && p.gaps_ms.every((g) => Math.abs(g - 100) <= 6);
  await toBootsel();
  return { status: widthsOk && gapsOk && linesOk ? 'pass' : 'fail', evidence: { load: r, tester: p, com, usbLines: lines.slice(0, 6), checked: { widthsOk, gapsOk, linesOk }, note: 'UART0 text on GP0 not checked: no USB-UART adapter on the rig' } };
});

/** The RP2350 drive's root (the board in BOOTSEL), e.g. "E:\\", or null. */
function rp2350Drive() {
  const r = spawnSync('powershell', ['-NoProfile', '-Command', "Get-Volume | Where-Object { $_.FileSystemLabel -eq 'RP2350' -and $_.DriveLetter } | ForEach-Object { $_.DriveLetter }"], { encoding: 'utf8', timeout: 30000 });
  const l = (r.stdout ?? '').trim().slice(0, 1);
  return /[A-Z]/.test(l) ? `${l}:\\` : null;
}

check('T15', "Copy to the Pico's drive (HIL-01 variant, Chromium folder picker): blink2 written to the RP2350 drive through showDirectoryPicker; the bootrom takes it and the board runs it (200 ms)", async () => {
  await toBootsel();
  let drive = null;
  for (let i = 0; i < 20 && !drive; i++) { drive = rp2350Drive(); if (!drive) await sleep(700); }
  if (!drive) return { status: 'fail', evidence: { error: 'no RP2350 drive while in BOOTSEL' } };
  await openPage();
  await importFile('blink2-200ms.uf2');
  await page.eval(tab('Hardware'));
  await page.waitFor(`document.querySelector('.hw-view .hw-drive')`, 10000);
  const before = (await page.eval(messages)).length;
  await page.eval(`(() => { document.querySelector('.hw-view .hw-drive').click(); return true; })()`);
  const picker = await new Promise((ok) => {
    const p = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(HERE, 'folder-picker.ps1'), '-Path', drive, '-TimeoutSec', '25'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    p.on('exit', (code) => ok({ code, out: out.trim() }));
  });
  // the page's own outcome: "… copied to the drive" or "The file could not be copied to the drive: …"
  const said = await page.waitFor(`/copied to the drive|could not be copied/.test(${messages}.slice(${before}))`, 30000).then(() => true, () => false);
  const msg = (await page.eval(messages)).slice(before).split('\n').filter(Boolean).slice(-3);
  await page.screenshot(join(OUT, 'T15-drive.jpg'));
  await sleep(4000); // the bootrom takes the UF2, writes it and restarts the board
  const m = rig('measure', 2.5);
  const runs = picker.code === 0 && near(m.high_ms, 200, 8) && near(m.low_ms, 200, 8);
  const pageOk = msg.some((l) => /copied to the drive/.test(l)), pageErr = msg.some((l) => /could not be copied/.test(l));
  await toBootsel();
  const finding = runs && pageErr ? 'the board took the file and runs it, but the page reports that the copy failed (inference: the bootrom restarts the board when the UF2 is complete, so the drive is gone when the browser finishes the file)' : null;
  return { status: runs ? (pageOk ? 'pass' : 'pass-with-finding') : 'fail', evidence: { drive, picker, pageSaid: said, console: msg, tester: m, finding, screenshot: 'T15-drive.jpg' } };
});

// ---- phase mpy: the MicroPython view (P1-P1a) on the board's own MicroPython firmware ------------------------------------------
const MPREMOTE = process.env.HIL_MPREMOTE ?? 'C:/pico/venv/Scripts/mpremote.exe';
const BACKUP = process.env.HIL_BACKUP ?? 'C:/pico/backup/pico2w-flash-before-p1f3.bin';
/** The COM port of the Pico (VID 2E8A) as Windows names it, or null. */
function picoCom() {
  const r = spawnSync('powershell', ['-NoProfile', '-Command', "Get-PnpDevice -PresentOnly -Class Ports | Where-Object { $_.InstanceId -match 'VID_2E8A' } | ForEach-Object { $_.FriendlyName }"], { encoding: 'utf8', timeout: 30000 });
  const m = /\((COM\d+)\)/.exec(r.stdout ?? '');
  return m ? m[1] : null;
}
async function waitCom(ms = 20000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const c = picoCom(); if (c) return c; await sleep(700); } return null; }
function mpremote(...a) {
  const r = spawnSync(MPREMOTE, a, { encoding: 'utf8', timeout: 60000 });
  return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
}
const activeTab = `document.querySelector('.ed-tabs [role=tab][aria-selected=true]')?.dataset.name`;
const activeArea = `document.querySelector('.ed-panel:not([hidden]) textarea.ed-input')`;
const setText = (text) => `(() => { const a = ${activeArea}; a.value = ${J(text)}; a.dispatchEvent(new Event('input')); return true; })()`;
const messages = `[...document.querySelectorAll('.messages li')].map((l) => l.textContent).join('\\n')`;
const mode = (name) => `(() => { const b = [...document.querySelectorAll('.mode-btn')].find((x) => x.textContent.trim() === ${J(name)}); b?.click(); return Boolean(b); })()`;
const firstMode = `(() => { [...document.querySelectorAll('.mode-btn')][0].click(); return true; })()`;
async function openPy({ fresh = false } = {}) {
  if (!browser) browser = await launchChrome();
  if (page) { try { await page.close(); } catch { /* closed */ } }
  page = await browser.newPage();
  const u = `${URL0}?arch=pico2&tool=py&edition=full`;
  await page.goto(u);
  if (fresh) { await page.eval(`localStorage.clear(); new Promise((r) => { const d = indexedDB.deleteDatabase('mavilera-projects'); d.onsuccess = d.onerror = d.onblocked = () => r(true); })`); await page.goto(u); }
  await page.waitFor(`document.querySelector('.toolbar') && document.querySelector('.proj-file')`, 30000);
}
/** Connect the MicroPython view's monitor: the "Pico 2 USB" shortcut first, then the general port chooser (every port). */
async function mpyConnect(com) {
  await page.eval(mode('MicroPython'));
  await page.waitFor(`document.querySelector('.mpy-view .sp-connect-pico')`, 15000);
  const tries = [];
  for (const [sel, label] of [['.mpy-view .sp-connect-pico', 'Pico 2 USB (2E8A:0009 filter)'], ['.mpy-view .sp-connect', 'Port (all ports)']]) {
    await page.eval(`(() => { document.querySelector(${J(sel)}).click(); return true; })()`);
    const ch = await answerChooser(com, 8);
    const ok = await page.waitFor(`/^Connected/.test(document.querySelector('.mpy-view .sp-state')?.textContent ?? '')`, 6000).then(() => true, () => false);
    tries.push({ button: label, chooser: ch.out, connected: ok, state: await page.eval(`document.querySelector('.mpy-view .sp-state')?.textContent ?? ''`) });
    if (ok) break;
    // a chooser left open (nothing matched) would block the next request: press its Cancel, recording what it listed
    if (ch.code !== 0) tries.at(-1).cancel = (await cancelChooser()).out;
    await sleep(800);
  }
  return tries;
}
async function newPyFile(name, text) {
  await page.eval(`(() => { document.querySelector('.proj-acts [data-act="new"]').click(); return true; })()`);
  await page.eval(`(() => { const i = document.querySelector('.proj-form input'); i.value = ${J(name)}; document.querySelector('.proj-form button[type=submit]').click(); return true; })()`);
  await page.waitFor(`${activeTab} === ${J(name)}`, 8000);
  await page.eval(setText(text));
  await sleep(400);
}
async function runOnBoard(name, untilRe, ms = 20000) {
  await page.eval(firstMode);
  await page.waitFor(`document.querySelector('.tool-script-run')?.getAttribute('aria-disabled') === 'false'`, 10000);
  const before = (await page.eval(messages)).length;
  await page.eval(`(() => { document.querySelector('.tool-script-run').click(); return true; })()`);
  const ok = await page.waitFor(`${untilRe}.test(${messages}.slice(${before}))`, ms).then(() => true, () => false);
  return { ok, console: (await page.eval(messages)).slice(before).split('\n').slice(-12) };
}
// T23: the start-up race seen in Edge on 2026-11-24 (an import before the project was restored: editor-stack 'area' of null).
check('T23', 'Import during start-up (page only): with the CPU slowed 20 times, a UF2 imported as soon as the toolbar exists, before the editor is ready; no page error; the import is still the program once the project is restored', async () => {
  if (page) { try { await page.close(); } catch { /* closed */ } }
  if (!browser) browser = await launchChrome();
  page = await browser.newPage();
  await page.cdp('Emulation.setCPUThrottlingRate', { rate: 20 });
  await page.cdp('Page.navigate', { url: PAGE_URL });
  await page.waitFor(`document.querySelector('.toolbar') && [...document.querySelectorAll('input[type=file]')].some((x) => /\.uf2/.test(x.accept))`, 90000);
  if (process.env.HIL_T23_CONTROL) await page.waitFor(`Boolean(document.querySelector('.ed-pos')?.textContent.trim())`, 90000); // control: import after start-up
  const editorReadyAtImport = await page.eval(`Boolean(document.querySelector('.ed-pos')?.textContent.trim())`);
  await importFile('blink1-100ms.uf2');
  let ready = true;
  try { await page.waitFor(`Boolean(document.querySelector('.ed-pos')?.textContent.trim())`, 90000); } catch { ready = false; }
  await page.cdp('Emulation.setCPUThrottlingRate', { rate: 1 });
  await sleep(2500);
  await page.eval(tab('Hardware')); await sleep(1000);
  const kept = await page.eval(`(document.querySelector('.hw-view')?.textContent ?? '').includes('blink1-100ms.uf2')`); // the Program card
  const imported = await page.eval(`/Program imported/.test(document.body.textContent)`);
  const errs = [...page.errors];
  const ok = !editorReadyAtImport && ready && errs.length === 0 && kept && imported;
  return { status: ok ? 'pass' : (editorReadyAtImport ? 'inconclusive' : 'fail'), evidence: { editorReadyAtImport, editorReadyAfter: ready, pageErrors: errs.map((e) => e.slice(0, 300)), programCardNamesImport: kept, importedMessage: imported } };
});

// T24: the intermittent load timeout of 2026-11-24 (Chrome T12, Edge T10: "stopped answering" in the preflight, before the
// confirmation, on a board `picotool reboot -f -u` had just put into BOOTSEL). Three routes, HIL_SOAK_N loads each (default 15):
//   A as T12: picotool reboot -f -u, then a new page, import, Load (a few seconds after the board enumerated);
//   B the page restarts the running board itself (P1-H2), same page, alternate images;
//   C the file imported first, then picotool reboot -f -u and Load at once (as soon as picotool sees the board).
// Per load: route, result, error code, the failing step (Hardware log), ms from BOOTSEL to the Load click; after a failure,
// whether the bootrom still answers picotool (board or host side) and the recovery.
check('T24', 'Soak for the intermittent load timeout: routes A (picotool reboot, new page, as T12), B (the page restarts the board, P1-H2) and C (Load at once after picotool reboot); every failure with its PICOBOOT step and whether the bootrom still answers', async () => {
  const N = Number(process.env.HIL_SOAK_N ?? 15);
  const ROUTES = process.env.HIL_SOAK_ROUTES ?? 'ABC'; // e.g. BC: fewer picotool restarts (Edge, 2026-11-24, after USB port latches)
  // Pacing (2026-11-25, after five USB port latches during soaks of one restart every ~6 s): HIL_SOAK_GAP_MS between loads
  // (default 10 s), and a rest of HIL_SOAK_REST_MS (default 60 s) after every HIL_SOAK_REST_EVERY loads (default 20). Whether
  // pacing prevents the latch is not known; the run records the pacing it used.
  const GAP = Number(process.env.HIL_SOAK_GAP_MS ?? 10000);
  const REST_EVERY = Number(process.env.HIL_SOAK_REST_EVERY ?? 20), REST = Number(process.env.HIL_SOAK_REST_MS ?? 60000);
  let paced = 0;
  const pace = async () => { paced++; await sleep(GAP); if (REST_EVERY > 0 && paced % REST_EVERY === 0) await sleep(REST); };
  const files = ['blink1-100ms.uf2', 'blink2-200ms.uf2'];
  const runs = [];
  const after = async (r) => {
    if (r.ok) return null;
    const info = picotool('info');
    let recovered = null;
    try { recovered = await toBootsel(); } catch (e) { recovered = `not recovered: ${String(e.message).slice(0, 200)}`; }
    return { picotoolAnswers: info.code === 0, recovered };
  };
  const one = (route, i, file, r, tB) => ({ route, i, file, ok: r.ok, code: r.error?.code ?? null, confirmed: r.confirmText != null,
    ms: r.ms, fromBootselMs: tB, hwLog: r.ok ? undefined : r.hwLog ?? null });
  // the loads done so far are kept when the soak stops early (2026-11-24: the PC's USB port stopped carrying data in route C
  // after 26 min of a 300-load soak, and the exception discarded every result)
  let stopped = null;
  try {
  await toBootsel();
  for (let i = 0; i < (ROUTES.includes('A') ? N : 0); i++) { // A
    const file = files[i % 2];
    await toBootsel(); const tB0 = Date.now();
    await openPage(); await importFile(file);
    const tB = Date.now() - tB0;
    const r = await load();
    const e = one('A', i, file, r, tB); e.after = await after(r); runs.push(e);
    await pace();
  }
  await openPage();
  for (let i = 0; i < (ROUTES.includes('B') ? N : 0); i++) { // B: the board runs the last image (USB stdio and the reset interface)
    const file = files[(i + 1) % 2];
    await importFile(file);
    const r = await load();
    const e = one('B', i, file, r, null); e.after = await after(r); runs.push(e);
    await pace();
  }
  for (let i = 0; i < (ROUTES.includes('C') ? N : 0); i++) { // C
    const file = files[i % 2];
    await openPage(); await importFile(file);
    const tB0 = Date.now();
    await toBootsel();
    const bootselTookMs = Date.now() - tB0;
    const r = await load(); // clicked as soon as picotool sees the board in BOOTSEL: fromBootselMs about 0
    const e = one('C', i, file, r, 0); e.bootselTookMs = bootselTookMs; e.after = await after(r); runs.push(e);
    await pace();
  }
  } catch (err) {
    const last = runs.at(-1);
    stopped = { after: last ? `${last.route}${last.i}` : 'before the first load', at: new Date().toISOString(), error: String(err?.message ?? err).slice(0, 300) };
  }
  const by = Object.fromEntries(['A', 'B', 'C'].map((k) => { const x = runs.filter((r) => r.route === k); return [k, { loads: x.length, failed: x.filter((r) => !r.ok).length }]; }));
  writeFileSync(join(OUT, 'T24-soak.json'), `${mask(J({ stopped, runs }, null, 1))}\n`);
  return { status: !stopped && runs.every((r) => r.ok) ? 'pass' : 'fail', evidence: { byRoute: by, pacing: { gapMs: GAP, restEvery: REST_EVERY, restMs: REST }, stopped, failures: runs.filter((r) => !r.ok), bootselRetries: BOOTSEL_RETRIES, file: "T24-soak.json" } };
});

// T25, T26: the author's decisions of 2026-11-24 (H2-5: MicroPython restarted by machine.bootloader(); every board action restarts a
// running board; the Board section's tick box "Run program after reading").
check('T25', 'H2-5: with MicroPython running, Load restarts it into BOOTSEL by machine.bootloader() through its serial port, the confirmation says it replaces MicroPython, blink1 is loaded and runs; MicroPython is restored after (M00)', async () => {
  const mpyBefore = mpremote('connect', (await waitCom(5000)) ?? 'auto', 'exec', 'import sys; print(sys.implementation.name)');
  if (!/micropython/.test(mpyBefore.out)) { const m = await CHECKS.find((c) => c.id === 'M00').fn(); if (m.status !== 'pass') return { status: 'fail', evidence: { restoreFirst: m } }; }
  await openPage();
  await importFile('blink1-100ms.uf2');
  const r = await load({ chooserName: 'COM' });
  await sleep(1500);
  const m = r.ok ? rig('measure', 2) : null;
  const restore = await CHECKS.find((c) => c.id === 'M00').fn();
  const ok = r.ok && /replaces MicroPython/.test(r.confirmText ?? '') && near(m?.high_ms, 100, 6);
  return { status: ok ? 'pass' : 'fail', evidence: { load: r, tester: m, restoredMicroPython: restore.status } };
});

check('T26', 'Every board action (2026-11-24): Probe board on a running program (blink1) restarts it, probes, and with "Run program after reading" ticked the program runs again (GP15 100 ms); unticked the board stays in BOOTSEL (no GP15 edges, picotool sees it)', async () => {
  await toBootsel();
  await openPage();
  await importFile('blink1-100ms.uf2');
  const base = await load();
  if (!base.ok) return { status: 'fail', evidence: { baseLoad: base } };
  await sleep(1500);
  await page.eval(tab('Hardware'));
  await page.waitFor(`document.querySelector('.hw-view .hw-probe')`, 20000);
  const box = `document.querySelector('.hw-view .hw-board label.hw-toggle input')`;
  const probeOnce = async (tick) => {
    await page.eval(`(() => { const b = ${box}; if (b.checked !== ${tick}) b.click(); return b.checked; })()`);
    await page.eval(`(() => { document.querySelector('.hw-view .hw-probe').click(); return true; })()`);
    const t0 = Date.now(); let state = '';
    while (Date.now() - t0 < 30000) {
      state = await page.eval(stateText);
      const err = await page.eval(visibleError); if (err) return { error: err, hwLog: await hwLog() };
      if (/Done/.test(state)) break;
      await sleep(300);
    }
    await sleep(2000);
    const log = await hwLog(4);
    return { state, log, gp15: rig('measure', 2), picotoolSeesBootsel: picotool('info').code === 0 };
  };
  const on = await probeOnce(true);
  const off = await probeOnce(false);
  await page.eval(`(() => { const b = ${box}; if (!b.checked) b.click(); return true; })()`); // leave the default (ticked) in the profile
  const ok = near(on.gp15?.high_ms, 100, 6) && !on.picotoolSeesBootsel && off.gp15?.edges === 0 && off.picotoolSeesBootsel;
  picotool('reboot');
  // the next check must not meet a board still rebooting (M00 after T26 failed in both browsers: "returned an error: rebooting")
  for (let i = 0; i < 20 && picotool('info').code === 0; i++) await sleep(500);
  await sleep(2000);
  return { status: ok ? 'pass' : 'fail', evidence: { ticked: on, unticked: off } };
});

// T27, T28: the remaining items of P1-H2's exit (research roadmap/usb-flashing-milestone.md Stage B: "second-selection prompt the
// first time; reconnection"), 2026-11-24.
check('T27', 'H2-5 first grant: MicroPython running, every USB and serial permission of the page forgotten; Load: the USB list (nothing to choose) is closed, the serial port list is asked, the Pico 2 chosen; restarted by machine.bootloader(); a click that ends in "press again" makes the next one open the serial list first; the BOOTSEL board granted; at most three clicks for this first grant; blink1 loaded and runs', async () => {
  // a true first grant: the BOOTSEL board's permission is forgotten while it is connected (getDevices lists connected devices
  // only), then MicroPython is restored and its serial permission forgotten
  await toBootsel();
  await openPage();
  const forgotBootsel = await page.eval(`(async () => { const u = await navigator.usb.getDevices(); for (const d of u) await d.forget(); return { forgotten: u.map((d) => d.productId.toString(16)), left: (await navigator.usb.getDevices()).length }; })()`);
  const m0 = await CHECKS.find((c) => c.id === 'M00').fn();
  if (m0.status !== 'pass') return { status: 'fail', evidence: { forgotBootsel, restoreFirst: m0 } };
  const com = await waitCom(10000);
  await openPage();
  const forgot = await page.eval(`(async () => { const u = await navigator.usb.getDevices(); for (const d of u) await d.forget(); const s = await navigator.serial.getPorts(); for (const p of s) await p.forget();
    return { usbForgotten: u.length, serialForgotten: s.length, usbLeft: (await navigator.usb.getDevices()).length, serialLeft: (await navigator.serial.getPorts()).length }; })()`);
  await importFile('blink1-100ms.uf2');
  const clicks = [];
  let done = null;
  for (let click = 1; click <= 4 && !done; click++) {
    const t0 = Date.now(); const steps = [];
    await page.eval(`(() => { document.querySelector('.tool-load').click(); return true; })()`);
    let confirmText = null, err = null;
    while (Date.now() - t0 < 60000) {
      if (await page.eval(`Boolean(document.querySelector('dialog.hw-dialog')?.open)`)) { confirmText = await page.eval(`document.querySelector('#hw-confirm-text')?.textContent ?? ''`); break; }
      err = await page.eval(visibleError); if (err) break;
      // whichever list is open: the Pico 2's serial port, the BOOTSEL board, or a USB list with nothing to choose (closed)
      const a = await answerChooser(`(${com ?? 'COM'})`, 2);
      if (a.code === 0) { steps.push({ at: Date.now() - t0, serialList: a.out }); continue; }
      const b = await answerChooser('RP2350', 1);
      if (b.code === 0) { steps.push({ at: Date.now() - t0, usbList: b.out }); continue; }
      // a person reads the empty list before closing it: close it after the click's activation (5 s in Chrome) has gone, as the
      // first T27 run did by chance (the USB list closed at 5.1 s: "mpy-needs-click" on every click before the fix)
      const elapsed = Date.now() - t0;
      if (!steps.length && elapsed < 7000) await sleep(7000 - elapsed);
      const c = await cancelChooser();
      if (c.code === 0) steps.push({ at: Date.now() - t0, closed: c.out.replace(/; the chooser showed:.*/, '') });
      await sleep(250);
    }
    const rec = { click, steps, confirmText, error: err, ms: Date.now() - t0 };
    clicks.push(rec);
    if (err) { rec.hwLog = await hwLog(); await sleep(1500); continue; }
    if (confirmText === null) break;
    await page.key('Enter', 13, '\r');
    const tl = Date.now();
    while (Date.now() - tl < 60000) {
      const e = await page.eval(visibleError); if (e) { rec.loadError = e; rec.hwLog = await hwLog(); break; }
      if (/Done/.test(await page.eval(stateText))) { done = rec; rec.badge = await page.eval(badgeText); break; }
      await sleep(250);
    }
    if (!done) break;
  }
  await sleep(1500);
  const m = done ? rig('measure', 2) : null;
  // the grant persists: a second Load from the running blink1 (SDK program without USB: hold-BOOTSEL case avoided by loading over BOOTSEL)
  const afterGrant = await page.eval(`(async () => ({ usb: (await navigator.usb.getDevices()).map((d) => d.productId.toString(16)), serial: (await navigator.serial.getPorts()).map((p) => p.getInfo().usbProductId?.toString(16)) }))()`);
  const restore = await CHECKS.find((c) => c.id === 'M00').fn();
  const sawSerialList = clicks.some((c) => c.steps.some((s) => s.serialList));
  const onlyNeedsClick = clicks.filter((c) => c.error).every((c) => /needs-click/.test(c.error.code));
  const ok = forgot.usbLeft === 0 && forgot.serialLeft === 0 && sawSerialList && Boolean(done) && /replaces MicroPython/.test(done?.confirmText ?? '') && onlyNeedsClick && clicks.length <= 3 && near(m?.high_ms, 100, 6);
  return { status: ok && forgotBootsel.left === 0 && forgotBootsel.forgotten.includes("f") ? "pass" : "fail", evidence: { forgotBootsel, forgot, clicks, tester: m, grantsAfter: afterGrant, restoredMicroPython: restore.status } };
});

check('T28', 'Reconnection (P1-H2 Stage B): the monitor connected to a running usbhello; Load (usbhello again) restarts the board by itself and loads it; the monitor reconnects by itself and shows the new program\'s lines; no list opens', async () => {
  await toBootsel();
  await openPage();
  await importFile('usbhello.uf2');
  const base = await load();
  if (!base.ok) return { status: 'fail', evidence: { baseLoad: base } };
  await sleep(3000);
  await page.eval(tab('Hardware'));
  await page.waitFor(`document.querySelector('.hw-view .sp-connect-pico')`, 20000);
  await page.eval(`(() => { document.querySelector('.hw-view .sp-connect-pico').click(); return true; })()`);
  let chooser = null; const t0 = Date.now(); let connected = false;
  while (Date.now() - t0 < 30000) {
    if (await page.eval(`/Connected/.test(document.querySelector('.hw-view .sp-state')?.textContent ?? '')`)) { connected = true; break; }
    if (!chooser && Date.now() - t0 > 3000) chooser = await answerChooser(`(${(await waitCom(5000)) ?? 'COM'})`, 10);
    await sleep(300);
  }
  if (!connected) return { status: 'fail', evidence: { baseLoad: base, monitor: 'not connected', chooser } };
  await sleep(3000);
  const before = await page.eval(`[...document.querySelectorAll('.hw-view .sp-line')].map((x) => x.textContent).filter((l) => /usbhello \\d+/.test(l)).slice(-2)`);
  const r = await load({ chooserName: 'no list expected' });
  const t1 = Date.now(); let back = false, states = [];
  while (r.ok && Date.now() - t1 < 30000) {
    const s = await page.eval(`document.querySelector('.hw-view .sp-state')?.textContent ?? ''`);
    if (states.at(-1) !== s) states.push(s);
    const n = await page.eval(`[...document.querySelectorAll('.hw-view .sp-line')].map((x) => x.textContent).filter((l) => /usbhello \\d+/.test(l)).length`);
    if (/Connected/.test(s) && n > 0) { back = true; break; }
    await sleep(300);
  }
  await sleep(4000);
  const after = await page.eval(`[...document.querySelectorAll('.hw-view .sp-line')].map((x) => x.textContent).filter((l) => /usbhello \\d+/.test(l)).slice(-3)`);
  // the counter starts again after the load: a line numbered lower than the last one before it
  const num = (l) => Number(/usbhello (\d+)/.exec(l)?.[1] ?? NaN);
  const restarted = after.length > 0 && before.length > 0 && after.some((l) => num(l) < num(before.at(-1)));
  await page.screenshot(join(OUT, 'T28-monitor.jpg'));
  const ok = r.ok && !r.chooser?.out?.startsWith('chosen') && back && restarted;
  return { status: ok ? 'pass' : 'fail', evidence: { baseLoad: base.ok, before, load: r, monitorStates: states, after, screenshot: 'T28-monitor.jpg' } };
});

const PHASES = { p1f3: /^T/, mpy: /^M/ };
const PHASE = PHASES[opt('--phase', 'p1f3')] ?? PHASES.p1f3;

check('M00', 'Restore the MicroPython firmware and file system saved before the run (picotool load of the 4 MiB image); MicroPython 1.29 answers on its USB port', async () => {
  await toBootsel();
  const ld = picotool('load', '-v', BACKUP, '-o', '0x10000000');
  const rb = picotool('reboot');
  const com = await waitCom(25000);
  await sleep(1500);
  const v = com ? mpremote('connect', com, 'exec', 'import sys,os;print(sys.implementation.version, os.listdir())') : { code: -1, out: 'no COM port' };
  const ok = ld.code === 0 && /1, 29, 0/.test(v.out) && /boot\.py/.test(v.out);
  return { status: ok ? 'pass' : 'fail', evidence: { load: ld.out.split('\n').slice(-3), reboot: rb.out.split('\n').pop(), com, micropython: v.out.split('\n').slice(-2) } };
});

check('M01', 'MicroPython view: the monitor connects to the board running stock MicroPython (USB 2E8A:0005)', async () => {
  const com = await waitCom();
  await openPy({ fresh: true });
  const tries = await mpyConnect(com);
  await page.screenshot(join(OUT, 'M01-connect.jpg'));
  // the granted port must be the board's (2E8A:0005), not another port the chooser listed (2026-11-23: COM2 was granted)
  await sleep(2000);
  const info = await page.eval(`import('/src/arch/pico2/hw/mpy-link.js').then(({ mpyLink }) => mpyLink().monitor.port?.getInfo?.() ?? null)`);
  const board = info?.usbVendorId === 0x2e8a && info?.usbProductId === 0x0005;
  const viaShortcut = tries[0]?.connected === true, any = board && tries.some((x) => x.connected || /^chosen:/.test(x.chooser));
  return { status: any ? (viaShortcut ? 'pass' : 'pass-with-finding') : 'fail', evidence: { com, port: info, tries, finding: viaShortcut ? null : 'the "Pico 2 USB" shortcut filters to 2E8A:0009 (Pico SDK USB stdio); stock MicroPython enumerates as 2E8A:0005, so the shortcut offers no port; the general Port chooser reaches it' } };
});

check('M02', 'Run on board: a script prints and toggles GP15; the console shows its output and "finished"; the tester sees GP15 toggle during the run', async () => {
  const code = "from machine import Pin\nimport time\nled = Pin(15, Pin.OUT)\nfor i in range(10):\n    led.toggle()\n    print('tick', i)\n    time.sleep(0.15)\nled.value(0)\nprint('done on board')\n";
  await newPyFile('hil_tick.py', code);
  const cap = new Promise((ok) => setTimeout(() => ok(rig('measure', 4)), 100)); // 10 toggles of 150 ms after the raw REPL handshake: 4 s holds them all
  const r = await runOnBoard('hil_tick.py', /hil_tick\.py finished|finished/);
  const m = await cap;
  const ok = r.ok && r.console.join('\n').includes('done on board') && m.edges >= 8 && near(m.high_ms, 150, 15);
  return { status: ok ? 'pass' : 'fail', evidence: { run: r, tester: m } };
});

check('M03', 'Interrupt: an endless loop runs until Interrupt; the board stops and the next Run on board works', async () => {
  await newPyFile('hil_loop.py', "import time\nn = 0\nwhile True:\n    print('loop', n)\n    n += 1\n    time.sleep(0.2)\n");
  await page.eval(firstMode);
  await page.waitFor(`document.querySelector('.tool-script-run')?.getAttribute('aria-disabled') === 'false'`, 10000);
  const before = (await page.eval(messages)).length;
  await page.eval(`(() => { document.querySelector('.tool-script-run').click(); return true; })()`);
  // the console keeps its last lines only, so a character offset taken before the run can point past them: look for the loop's lines themselves
  const running = await page.waitFor(`/loop [3-9]\\b|loop \\d{2,}/.test(${messages})`, 15000).then(() => true, () => false);
  await page.eval(`(() => { document.querySelector('.tool-script-stop').click(); return true; })()`);
  const stopped = await page.waitFor(`/interrupt|stopped|KeyboardInterrupt/i.test(${messages}.slice(${before}))`, 10000).then(() => true, () => false);
  const afterStop = (await page.eval(messages)).slice(before).split('\n').slice(-6);
  await sleep(1000);
  const n1 = (await page.eval(messages)).length; await sleep(1500);
  const quiet = !/loop \d+/.test((await page.eval(messages)).slice(n1));
  await page.eval(`(() => { const f = [...document.querySelectorAll('.proj-file')].find((x) => x.querySelector('.proj-file-name')?.textContent === 'hil_tick.py'); f?.click(); return true; })()`);
  await page.waitFor(`${activeTab} === 'hil_tick.py'`, 8000).catch(() => {});
  const again = await runOnBoard('hil_tick.py', /done on board/);
  return { status: running && stopped && quiet && again.ok ? 'pass' : 'fail', evidence: { running, stopped, afterStop, quietAfter: quiet, nextRun: again } };
});

check('M04', 'An error on the board (ZeroDivisionError) is shown with its traceback and the run ends as failed', async () => {
  await newPyFile('hil_err.py', "print('before')\nx = 1 / 0\n");
  const r = await runOnBoard('hil_err.py', /ZeroDivisionError/, 15000);
  return { status: r.ok ? 'pass' : 'fail', evidence: r };
});

check('M05', 'Copy to board writes mavilera-program.py; mpremote reads back the same text; the file is removed afterwards (the board file system as before)', async () => {
  const text = "# hil copy test\nprint('copied program')\n";
  await newPyFile('hil_copy.py', text);
  await page.eval(firstMode);
  const before = (await page.eval(messages)).length;
  await page.eval(`(() => { const b = [...document.querySelectorAll('.menu-list button')].find((x) => x.textContent === 'Copy to board'); b.click(); return true; })()`);
  const copied = await page.waitFor(`/Copied hil_copy\\.py to the board/.test(${messages}.slice(${before}))`, 15000).then(() => true, () => false);
  const msg = (await page.eval(messages)).slice(before).split('\n').slice(-3);
  await page.close(); page = null; await browser.close(); browser = null; // free the port for mpremote
  await sleep(1500);
  const com = await waitCom();
  const cat = mpremote('connect', com, 'fs', 'cat', ':mavilera-program.py');
  const rm = mpremote('connect', com, 'fs', 'rm', ':mavilera-program.py');
  const ls = mpremote('connect', com, 'fs', 'ls');
  const same = cat.out.replace(/\r/g, '').includes(text.trim());
  return { status: copied && same ? 'pass' : 'fail', evidence: { copied, message: msg, readBack: cat.out.split('\n').slice(-3), removed: rm.code === 0, lsAfter: ls.out.split('\n').slice(-4) } };
});

check('M06', 'The six MicroPython samples run on the board (each interrupted after 6 s if still running); outputs recorded', async () => {
  const com = await waitCom();
  await openPy({ fresh: true });
  const tries = await mpyConnect(com);
  if (!tries.some((x) => x.connected)) return { status: 'fail', evidence: { tries } };
  const open = `(() => { const m = [...document.querySelectorAll('details.menu')].find((d) => d.querySelector('summary .tool-label')?.textContent.trim() === 'Sample projects'); m.open = true; return true; })()`;
  await page.eval(firstMode);
  await page.eval(open);
  await page.waitFor(`document.querySelector('.smp-tab[data-tab="micropython"]')`, 8000);
  await page.eval(`(() => { document.querySelector('.smp-tab[data-tab="micropython"]').click(); return true; })()`);
  const titles = await page.eval(`[...document.querySelectorAll('.smp-panel:not([hidden]) button')].map((b) => b.textContent.trim())`);
  const out = [];
  for (const t of titles) {
    await page.eval(open);
    await page.waitFor(`document.querySelector('.smp-tab[data-tab="micropython"]')`, 8000);
    await page.eval(`(() => { document.querySelector('.smp-tab[data-tab="micropython"]').click(); const b = [...document.querySelectorAll('.smp-panel:not([hidden]) button')].find((x) => x.textContent.trim() === ${J(t)}); b.click(); return true; })()`);
    await sleep(1500);
    // a sample's project may replace the page's project: the connection may need to be made again
    const conn = await page.eval(`/^Connected/.test(document.querySelector('.sp-state')?.textContent ?? '')`);
    if (!conn) await mpyConnect(com);
    const file = await page.eval(activeTab);
    const r = await runOnBoard(file, /finished|Error|Traceback/, 6000);
    let interrupted = false;
    if (!r.ok) { await page.eval(`(() => { const s = document.querySelector('.tool-script-stop'); if (s && !s.disabled) s.click(); return true; })()`); interrupted = true; await sleep(2000); }
    const tail = (await page.eval(messages)).split('\n').slice(-6);
    out.push({ sample: t, file, ended: r.ok, interrupted, consoleTail: tail });
  }
  const protocolOk = out.every((x) => !/raw REPL|protocol|timed out/i.test(x.consoleTail.join(' ')));
  return { status: titles.length === 6 && protocolOk ? 'pass' : 'fail', evidence: { samples: out, note: 'a sample that needs a part the rig lacks (I2C device etc.) may raise an error; that is recorded, not judged' } };
});

// ---- run ---------------------------------------------------------------------------------------------------------------
if (!existsSync(LOG)) {
  writeFileSync(LOG, `# P1-F3 board-load checks on the book rig: run log\n\nCopyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0. Rights class: code (test record).\n\n`
    + 'Unattended run by `tools/pico2-hil/run.mjs` (see the README in this folder for the setup). One entry per check; evidence in `results.json`.\n\n');
}
const pageErrorsSeen = new Set();
for (const c of CHECKS) {
  if (ONLY ? !ONLY.has(c.id) : !PHASE.test(c.id)) continue;
  const t0 = Date.now();
  let r;
  // every board-load check starts from a cleared project: Load builds the project's sources first, so a C project left by T20
  // in the test profile would be built and loaded instead of the imported file (seen in Edge, 2026-11-23). USB grants stay.
  if (/^T/.test(c.id)) {
    try { await openPage(); await page.eval(`localStorage.clear(); new Promise((r) => { const d = indexedDB.deleteDatabase('mavilera-projects'); d.onsuccess = d.onerror = d.onblocked = () => r(true); })`); } catch { /* the check opens its own page */ }
  }
  try { r = await c.fn(); } catch (e) { r = { status: 'fail', evidence: { exception: String(e.stack ?? e).slice(0, 800) } }; }
  const errs = page ? page.errors.filter((e) => !pageErrorsSeen.has(e)) : [];
  errs.forEach((e) => pageErrorsSeen.add(e));
  const entry = { id: c.id, title: c.title, status: r.status, at: stamp(), seconds: Math.round((Date.now() - t0) / 1000), browser: browser?.version ?? null, evidence: r.evidence, pageErrors: errs };
  results.checks = results.checks.filter((x) => x.id !== c.id).concat(entry).sort((a, b) => a.id.localeCompare(b.id));
  writeFileSync(RESULTS, `${mask(J(results, null, 1))}\n`);
  log(mask(`## ${c.id} ${r.status.toUpperCase()}: ${c.title}\n\n- ${entry.at}, ${entry.seconds} s, ${entry.browser ?? 'no browser'}\n- evidence: \`${J(r.evidence).slice(0, 1500)}\`${errs.length ? `\n- page errors: ${J(errs).slice(0, 500)}` : ''}\n`));
  const g = commit(`hil P1-F3 ${c.id} ${r.status}: ${c.title.slice(0, 90)}`);
  console.log(`   git: ${g}`);
}
if (browser) await browser.close();
