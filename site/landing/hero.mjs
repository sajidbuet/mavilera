// site/landing/hero.mjs -- the landing page's hero for tools/release.mjs: the headline and the browser window with its five tabs
// (the welcome with the animated logo, Armv7, the RISC-V pipeline, the design editor, the Pico 2 board). The pictures
// (site/landing/pictures/) are the laboratories' own drawings, exported from release 1.7.1; landing.js shows them.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

/** A brand SVG file's text as inline SVG, without its style and title: the page's .mv-* rules colour it, so it follows the theme. */
export const brandSvg = (text, cls, label) => text.replace(/<!--[\s\S]*?-->|<title[\s\S]*?<\/title>|<style>[\s\S]*?<\/style>/g, '')
  .replace(/<svg [^>]*viewBox="([^"]+)"[^>]*>/, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="$1"${cls ? ` class="${cls}"` : ''} ${label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"'}>`).replace(/\r?\n\s*/g, '').trim();

const cap = (what, to, label) => `${what} The drawing is the laboratory's own, from release 1.7.1; the view around it is simplified. <a href="${to}">Open the ${label}</a>`;
const stage = (x) => x.map((s, i) => [['IF', 'ID', 'EX', 'MEM', 'WB'][i], s, s === 'bubble' ? 'bub' : /^lw/.test(s) ? 'on' : '']);
const arm = ['ADD R0,R0,R1', 'ADD R1,R1,#1', 'SUBS R3,R2,R1', 'BGE loop'];
const armState = (i, say) => ({ strip: arm.map((c, k) => [k ? `0x${(12 + 4 * k).toString(16).padStart(2, '0')}` : 'loop: 0x0c', c, k === i ? 'on' : '']), at: `Cycle ${i + 3}`, say });
/** Per tab: the address, the caption and, per state, what the window says beside the picture (site/landing/landing.js). */
export const HERO_TEXT = {
  welcome: { path: '', caption: 'The MAVILERA logo: an instruction runs through a pipeline. Select it to play it again.' },
  armv7: { path: 'armv7/', caption: cap('A loop that adds the numbers 1 to 10 on the single-cycle processor.', 'armv7/', 'Armv7 Laboratory'), states: [
    armState(0, 'Both operands come from the register file.'),
    armState(1, 'The immediate 1 reaches the ALU through Extend.'),
    armState(2, 'The S bit: the flags of the subtraction are stored.'),
    armState(3, 'The condition GE holds, so the branch target goes to the PC.')] },
  riscv: { path: 'riscv/', caption: cap('A load-use hazard on the five-stage pipeline, cycle by cycle.', 'riscv/', 'RISC-V Laboratory'), states: [
    { strip: stage(['add x10,x10,x7', 'lw x7,0(x5)', 'addi x10,x0,0', 'addi x6,x0,6', 'addi x5,x5,0']), line: 0, tags: ['ID', 'IF'], at: 'Cycle 5', say: 'The load is decoded; the add behind it needs the loaded value.' },
    { strip: stage(['addi x5,x5,4', 'add x10,x10,x7', 'lw x7,0(x5)', 'addi x10,x0,0', 'addi x6,x0,6']), line: 0, tags: ['EX', 'ID held', 'IF held'], at: 'Cycle 6', say: 'The value is not read from memory yet, so the add is held.' },
    { strip: stage(['addi x5,x5,4', 'add x10,x10,x7', 'bubble', 'lw x7,0(x5)', 'addi x10,x0,0']), line: 0, tags: ['MEM', 'ID', 'IF'], at: 'Cycle 7', say: 'The load reads memory; a bubble fills the EX stage.' },
    { strip: stage(['addi x6,x6,-1', 'addi x5,x5,4', 'add x10,x10,x7', 'bubble', 'lw x7,0(x5)']), line: 1, tags: ['WB', 'EX', 'ID', 'IF'], at: 'Cycle 8', say: 'The loaded value is forwarded to the ALU (the orange path).' },
    { strip: stage(['bne x6,x0,10', 'addi x6,x6,-1', 'addi x5,x5,4', 'add x10,x10,x7', 'bubble']), line: 1, tags: ['', 'MEM', 'EX', 'ID', 'IF'], at: 'Cycle 9', say: 'The add moves on. The hazard cost one cycle.' }] },
  design: { path: 'riscv/', caption: cap('The Design Studio: a multiplexer is added and wired.', 'riscv/', 'RISC-V Laboratory'), states: [
    ['2 errors', '—', '—', '—', '—', 'The path for jalr is missing: the target adder has no input.'],
    ['5 errors · 1 warning', '—', '—', '—', '—', 'Add a multiplexer in front of the adder.', { add: 'M86,62L110,74V118L86,130Z' }],
    ['4 errors · 1 warning', 'pc', '—', '—', '—', 'Wire the PC to input 0.', { wire: 'M82,0V54H80V86H86' }],
    ['3 errors · 1 warning', 'pc', 'rs1_val', '—', '—', 'Wire the register value to input 1.', { wire: 'M66,106H86' }],
    ['2 errors', 'pc', 'rs1_val', 'target_base', '—', 'Wire the output to the adder.', { wire: 'M110,96H132' }],
    ['No problems', 'pc', 'rs1_val', 'target_base', 'TargetSrc', 'Connect the select signal. The checks find no problems.', { wire: 'M98,144V124' }],
  ].map(([chip, a, b, y, sel, sayIt, draw], i) => ({ chips: ['Edited', chip], at: i ? `Step ${i} of 5` : 'Start', say: sayIt, draw,
    strip: [['input 0', a, 2], ['input 1', b, 3], ['output', y, 4], ['select', sel, 5]].map(([h, v, on]) => [h, v, on === i ? 'on' : v === '—' ? 'bub' : '']) })) },
  pico2: { path: 'pico2/', caption: cap('A traffic light: a C program lights three LEDs wired to the board, here slowed down.', 'pico2/', 'Pico 2 Laboratory'),
    states: ['red', 'red and yellow', 'green', 'yellow'].map((_, i, a) => ({ line: i, out: a.slice(0, i + 1).join('\n') })) },
};
const lst = (rows) => `<div class="lst" aria-hidden="true">${rows.map((r) => `<div>${r}</div>`).join('')}</div>`;
const strip = (n) => `<div class="strip" aria-hidden="true">${'<div><b></b><code></code></div>'.repeat(n)}</div>`;
const say = '<p class="say"><b></b><span></span></p>';
const pic = (alt) => `<div class="pic" data-alt="${alt}"></div>`;
const panel = (k, body) => `<div class="pn off" id="p-${k}" role="tabpanel" aria-labelledby="t-${k}">${body}</div>`;
const code = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const LABELS = [['welcome', 'Welcome to MAVILERA', 'Welcome'], ['armv7', 'Armv7', 'Armv7'], ['riscv', 'RISC-V pipeline', 'Pipeline'], ['design', 'Design editor', 'Design'], ['pico2', 'Pico 2 board', 'Pico 2']];
/** The hero. `logo`: the animated lockup; `expansion`: the full name; `nameLogo(id)`: a name lockup's inline SVG; `pictures`: their folder. */
export function heroHtml({ logo, expansion, nameLogo, pictures }) {
  const bar = (id, views, on) => `<div class="lb" aria-hidden="true">${nameLogo(id)}<span class="vw">${views.map((v) => `<span${v === on ? ' class="on"' : ''}>${v}</span>`).join('')}</span></div>`;
  return `<div class="hero" id="hero"><div class="wrap hero-grid">
  <div class="hero-text">
    <h1>Microprocessor Architecture and Embedded Systems laboratories in your browser</h1>
    <p class="lede">Write a program and watch each instruction move through the processor, cycle by cycle. For computer architecture courses, and for anyone curious.</p>
    <div class="cta"><a class="btn btn-primary" href="#laboratories">Choose a laboratory</a><a class="btn btn-secondary" href="#learn">Start learning</a></div>
    <p class="small">Free and open source. No account and no installation; no program or data is uploaded. Also as a <a href="download/">download</a> for use offline.</p>
  </div>
  <figure class="stage"><div class="bw" id="bw" data-pictures="${pictures}">
    <div class="bw-tabs" role="tablist" aria-label="Views of the laboratories">${LABELS.map(([k, l, s]) => `<button type="button" role="tab" id="t-${k}" aria-controls="p-${k}" aria-label="${l}"><i></i><span class="l-long" data-l="${l}">${l}</span><span class="l-short" data-l="${s}">${s}</span></button>`).join('')}</div>
    <div class="bw-bar"><span class="bw-nav" aria-hidden="true">←→</span><span class="bw-url" aria-hidden="true">sajidlab.org<b>/mavilera/<span id="bw-path"></span></b></span><button type="button" class="bw-btn" id="bw-step" aria-label="Step to the next state">Step</button><button type="button" class="bw-btn" id="bw-play" hidden>Pause</button></div>
    <div class="bw-body">
      <div class="pn mvh-play" id="p-welcome" role="tabpanel" aria-labelledby="t-welcome"><h2>Welcome to MAVILERA</h2>${logo}<p class="hero-expansion">${expansion}</p></div>
      ${panel('armv7', bar('armv7', ['Instructions', 'Single-cycle', 'Multicycle', 'Pipelined'], 'Single-cycle') + strip(4) + pic('The single-cycle datapath of the Armv7 Laboratory with the path of the current instruction lit.') + say)}
      ${panel('riscv', bar('riscv', ['ISA', 'Single-cycle', 'Multicycle', 'Pipelined', 'Compare'], 'Pipelined') + strip(5) + pic('The five-stage pipelined datapath of the RISC-V Laboratory with its active and forwarding paths lit.')
    + lst([['loop:', 'lw', 't2, 0(t0)'], ['', 'add', 'a0, a0, t2'], ['', 'addi', 't0, t0, 4'], ['', 'addi', 't1, t1, -1'], ['', 'bnez', 't1, loop']].map(([l, o, a]) => `<span>${l}</span><span><em>${o.padEnd(6)}</em>${a}</span><i></i>`)) + say)}
      ${panel('design', bar('riscv', ['Single-cycle', 'Design workspace'], 'Design workspace') + '<div class="dt" aria-hidden="true"><span class="t on">Datapath</span><span class="t">Tables</span><span class="t">RTL</span><span class="t">Checks</span><span class="sp"></span><span class="c"></span><span class="c"></span></div>' + strip(4) + pic('The datapath editor of the Design Studio: a multiplexer is added to the single-cycle processor and wired.') + say)}
      ${panel('pico2', bar('pico2', ['Instructions', 'Core', 'Board'], 'Board') + pic('The Raspberry Pi Pico 2 with three LEDs wired to its pins GP16, GP17 and GP18, each through a resistor, and back to its ground pin.')
    + '<div class="p2"><div><p class="pt">traffic-light.c</p>' + lst(['lights(1, 0, 0); print("red\\n"); delay_ms(400);', 'lights(1, 1, 0); print("red and yellow\\n"); delay_ms(150);', 'lights(0, 0, 1); print("green\\n"); delay_ms(400);', 'lights(0, 1, 0); print("yellow\\n"); delay_ms(150);'].map(code)) + '</div><div><p class="pt">Console</p><pre class="con" aria-hidden="true"></pre></div></div>')}
    </div></div><figcaption class="cap" id="cap">${HERO_TEXT.welcome.caption}</figcaption></figure>
</div></div>`;
}
