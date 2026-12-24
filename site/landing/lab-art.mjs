// lab-art.mjs -- the drawings of the landing page: one per laboratory (what makes that architecture different, drawn after
// the application's own view of it). Drawn by this code; decorative (aria-hidden), so all
// that they say is also in the text. At rest each shows one moment; pointing at a card runs its steps (CSS only).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
const frames = new Map(); // "steps of n" -> keyframes name
/** The class of an element lit in `steps` (of `n`), and lit at rest if `rest` is one of them. */
function lit(steps, n, rest) {
  const key = `${n}-${steps.join('-')}`;
  if (!frames.has(key)) frames.set(key, `a${n}_${steps.join('_')}`);
  return `q ${frames.get(key)}${steps.includes(rest) ? ' on' : ''}`;
}
const box = (x, y, w, h, t = '', cls = '', r = 3) => `<g class="${cls}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"/>${t ? `<text x="${x + w / 2}" y="${y + h / 2 + 3.7}">${t}</text>` : ''}</g>`;
const wire = (d, cls = '', tip = true) => `<path class="w ${cls}" d="${d}"${tip ? ' marker-end="url(#a-tip)"' : ''}/>`;
const label = (x, y, t, cls = '') => `<text class="l ${cls}" x="${x}" y="${y}">${t}</text>`;
const svg = (body) => `<svg class="art" viewBox="0 0 320 140" aria-hidden="true" focusable="false">${body}</svg>`;
const range = (n) => [...Array(n).keys()];

function riscv() { // four instructions on five stages: the pipeline diagram, one column per clock cycle
  const S = ['IF', 'ID', 'EX', 'MEM', 'WB'];
  return svg(range(8).map((c) => label(33 + c * 36.5, 17, c + 1)).join('')
    + range(4).flatMap((i) => S.map((s, k) => box(16 + (i + k) * 36.5, 25 + i * 27, 34, 22, s, lit([i + k], 8, 3)))).join(''));
}
function armv7() { // conditional execution: the ALU sets N Z C V, and the condition decides whether the instruction takes effect
  const n = 4;
  return svg(box(14, 28, 56, 84, 'R0–R15', lit([0], n, 2)) + `<g class="${lit([1], n, 2)}"><path class="s" d="M100,30L142,50V90L100,110V80L110,70L100,60Z"/><text x="127" y="74">ALU</text></g>`
    + range(4).map((i) => box(172 + i * 19, 24, 19, 24, 'NZCV'[i], lit([2], n, 2), 0)).join('') + label(210, 17, 'flags')
    + box(172, 84, 76, 28, 'GE?', lit([3], n, 2)) + box(276, 84, 30, 28, 'PC', lit([3], n, 2))
    + wire('M70,45H97') + wire('M70,95H97') + wire('M142,60H157V36H169') + wire('M210,48V81') + wire('M248,98H273') + wire('M142,80H157V128H42V115'));
}
function i8086() { // segment and offset make a 20-bit address; the bus interface unit fills a six-byte queue for the execution unit
  const n = 6;
  return svg(box(14, 14, 74, 24, 'segment', lit([0], n, 3)) + box(14, 46, 74, 24, 'offset', lit([0], n, 3))
    + `<g class="${lit([1], n, 3)}"><path class="s" d="M112,18L150,28V56L112,66Z"/><text x="130" y="46">Σ</text></g>` + box(176, 29, 130, 26, '20-bit address', lit([2], n, 3))
    + wire('M88,26H109') + wire('M88,58H109') + wire('M150,42H173') + wire('M241,55V74H24V93', '', true)
    + range(6).map((i) => box(14 + i * 30, 96, 30, 28, '', lit([Math.min(5, 3 + Math.floor(i / 2))], n, 3), 0)).join('') + label(104, 89, 'six bytes, fetched ahead') + box(230, 96, 76, 28, 'EU', lit([5], n, 3)) + wire('M194,110H227'));
}
const onBus = (list, y, h, up, n, rest) => list.map(([t, w, steps], i, a) => { // registers on one side of a bus, each with its wire
  const x = 14 + a.slice(0, i).reduce((s, b) => s + b[1] + 8, 0);
  return box(x, y, w, h, t, lit(steps, n, rest)) + `<path class="w ${lit(steps, n, rest)}" d="M${x + w / 2},${up ? y + h : y}V${up ? 80 : 88}"/>`;
}).join('');
function sap1() { // one bus, six timing states: the transfers of LDA (T1 PC to MAR, T3 RAM to IR, T4 IR to MAR, T5 RAM to A)
  const n = 6, r = 0;
  return svg(range(6).map((i) => box(14 + i * 49, 8, 47, 19, `T${i + 1}`, lit([i], n, r), 2)).join('')
    + onBus([['IR', 67, [2, 3]], ['RAM', 67, [2, 4]], ['MAR', 67, [0, 3]], ['PC', 67, [0, 1]]], 39, 27, true, n, r)
    + `<rect class="bus" x="14" y="80" width="292" height="8"/>`
    + onBus([['OUT', 67, [9]], ['B', 67, [9]], ['+ −', 67, [9]], ['A', 67, [4]]], 102, 27, false, n, r));
}
function sap2() { // the wider bus of SAP-2, with ports at both ends: a byte comes in, is computed on, and goes out
  const n = 4, r = 3;
  return svg(onBus([['IN 1', 54, [0]], ['IN 2', 54, [9]], ['64K memory', 116, [9]], ['PC', 44, [9]]], 22, 34, true, n, r)
    + `<rect class="bus" x="14" y="80" width="292" height="8"/>`
    + onBus([['A', 40, [0, 1, 2, 3]], ['ALU', 46, [1, 2]], ['S Z', 38, [2]], ['B', 32, [1]], ['C', 32, [9]]], 104, 27, false, n, r)
    + `<g class="${lit([3], n, r)}"><rect x="244" y="104" width="62" height="27" rx="3"/><text class="seg" x="275" y="124">05</text></g><path class="w ${lit([3], n, r)}" d="M275,104V88"/>`);
}
function gpu() { // one instruction to four lanes; the mask gates which of them write (all, then one side of a branch, then the other)
  const n = 3, r = 1, m = [[0, 1], [0, 2], [0, 1], [0, 2]];
  return svg(box(14, 30, 58, 32, 'warp 0', lit([0, 1, 2], n, r)) + box(14, 78, 58, 32, 'warp 1') + box(94, 54, 56, 32, 'decode', lit([0, 1, 2], n, r))
    + wire('M72,46H82V66H91') + wire('M72,94H82V74H91', '', false) + wire('M150,70H164V22M164,70V118', '', false)
    + m.map((s, i) => { const y = 10 + i * 32; return wire(`M164,${y + 12}H175`) + box(178, y, 64, 24, `lane ${i}`, lit(s, n, r)) + wire(`M242,${y + 12}H253`) + box(256, y, 24, 24, '&amp;', lit(s, n, r), 7) + `<path class="w ${lit(s, n, r)}" d="M280,${y + 12}H306"/>`; }).join(''));
}
function npu() { // inputs enter from the left, a step later in each row, and sums move down: the work crosses the array as a diagonal
  const n = 7, r = 3;
  return svg(range(4).map((y) => box(62 - y * 13, 13 + y * 29, 30, 20, `x${y}`, '', 2) + wire(`M${92 - y * 13},${23 + y * 29}H115`)).join('')
    + range(4).flatMap((y) => range(4).map((x) => box(118 + x * 42, 10 + y * 29, 32, 24, 'PE', lit([x + y], n, r)) + (x < 3 ? `<path class="w" d="M${150 + x * 42},${22 + y * 29}h10"/>` : '') + (y < 3 ? `<path class="w" d="M${134 + x * 42},${34 + y * 29}v5"/>` : wire(`M${134 + x * 42},121v7`)))).join(''));
}
function pico2() { // the board from above: USB, 2 × 20 pins, the RP2350 with its two cores, and the LED, which blinks
  const pins = range(20).map((i) => `<circle class="pin" cx="${34 + i * 13.6}" cy="24" r="3.6"/><circle class="pin" cx="${34 + i * 13.6}" cy="116" r="3.6"/>`).join('');
  return svg(`<rect class="usb" x="12" y="54" width="24" height="32" rx="2"/><rect class="pcb" x="20" y="14" width="286" height="112" rx="7"/>${pins}<circle class="led ${lit([1], 2, 1)}" cx="58" cy="44" r="6.5"/><text class="silk" x="58" y="64">LED</text>`
    + `<rect class="chip" x="118" y="36" width="104" height="68" rx="4"/><text class="die" x="170" y="51">RP2350</text>` + box(125, 60, 43, 36, 'core 0', lit([0, 1], 2, 1), 2) + box(172, 60, 43, 36, 'core 1', '', 2) + `<rect class="chip" x="246" y="58" width="34" height="24" rx="2"/><text class="die" x="263" y="74">flash</text>`);
}
function hazard3() { // the three stages with their registers, the bypass from M back to X and the jump from X back to F
  const n = 3, r = 1;
  return svg([['F', 'fetch'], ['X', 'execute'], ['M', 'memory']].map(([a, t], i) => { const x = 14 + i * 108; return `<g class="${lit([i], n, r)}"><rect x="${x}" y="40" width="76" height="56" rx="3"/><text class="big" x="${x + 38}" y="65">${a}</text><text x="${x + 38}" y="83">${t}</text></g>`; }).join('')
    + range(2).map((i) => `<rect class="bus" x="${101 + i * 108}" y="46" width="9" height="44"/>` + wire(`M${90 + i * 108},68h8`, '', false) + wire(`M${110 + i * 108},68h9`)).join('')
    + wire('M160,40V22H52V37', 'dash') + wire('M268,96V118H160V99', 'hot') + label(106, 17, 'jump') + label(214, 132, 'bypass'));
}
export const ART = { riscv: riscv(), armv7: armv7(), i8086: i8086(), 'sap-1': sap1(), 'sap-2': sap2(), gpu: gpu(), npu: npu(), pico2: pico2(), hazard3: hazard3() };

// --- Start learning: one diagram per topic, of the idea its steps teach (keyed by the topic's title) -------------------------
function cycle() { // fetch, decode, execute, and back with the next address
  const n = 4, r = 0;
  return svg(['Fetch', 'Decode', 'Execute'].map((t, i) => box(14 + i * 108, 26, 76, 40, t, lit([i], n, r))).join('') + wire('M90,46H119') + wire('M198,46H227')
    + box(100, 98, 120, 28, 'next address', lit([3], n, r)) + wire('M268,66V112H223') + wire('M100,112H52V69'));
}
function encoding() { // add x10, x10, x7: where the parts of the text go in the 32-bit word (RV32I, R-type)
  const n = 4, r = 1, F = [['0000000', 62, 'operation', 0], ['00111', 46, 'x7', 3], ['01010', 46, 'x10', 2], ['000', 32, 'operation', 0], ['01010', 46, 'x10', 1], ['0110011', 60, 'operation', 0]];
  let x = 14;
  const cells = F.map(([b, w, t, s]) => { const g = box(x, 84, w, 26, b, lit([s], n, r), 0) + label(x + w / 2, 126, t === 'operation' ? 'op' : t); x += w; return g; }).join('');
  return svg([['add', 62, 0], ['x10', 100 - 40 + 74, 1], ['x10', 196, 2], ['x7', 258, 3]].map(([t, cx, s]) => box(cx - 26, 16, 52, 26, t, lit([s], n, r))).join('') + label(160, 68, 'one instruction, 32 bits') + cells);
}
function timing() { // three instructions on the three processors (not to scale): one long cycle each, several short ones, overlapped
  const n = 7, r = 2, c = 27, X = 86, S = ['IF', 'ID', 'EX', 'M', 'WB'], out = [];
  ['single-cycle', 'multicycle', 'pipelined'].forEach((t, k) => out.push(`<text class="l side" x="78" y="${[25, 59, 89][k]}">${t}</text>`));
  out.push(box(X, 10, 104, 22, 'instruction 1', lit([0, 1, 2, 3], n, r), 2), box(X + 108, 10, 104, 22, 'instruction 2', lit([4, 5, 6], n, r), 2));
  ['IF', 'ID', 'EX', 'WB', 'IF', 'ID', 'EX'].forEach((t, i) => out.push(box(X + i * (c + 3.3), 44, c + 1, 22, t, lit([i], n, r), 2)));
  range(3).forEach((i) => S.forEach((t, k) => out.push(box(X + (i + k) * (c + 3.3), 76 + i * 20, c + 1, 17, t, lit([i + k], n, r), 2))));
  return svg(out.join(''));
}
function parallel() { // eight pieces of work: one unit takes them one after another, four lanes take four at a time
  const n = 8, r = 1;
  return svg(label(52, 18, 'one unit') + range(8).map((i) => box(14 + i * 37, 25, 33, 22, i + 1, lit([i], n, r), 2)).join('') + label(56, 72, 'four lanes')
    + range(8).map((i) => box(14 + Math.floor(i / 4) * 37, 77 + (i % 4) * 15, 33, 13.5, i + 1, lit([Math.floor(i / 4)], n, r), 2)).join('') + `<text class="l side" x="306" y="108">the same work, done in two steps</text>`);
}
function embedded() { // a program sets a pin, the pin's level follows, and the light goes on and off
  const n = 4, r = 1;
  return svg(`<g class="${lit([0, 2], n, r)}"><rect x="14" y="18" width="112" height="26" rx="3"/><text x="70" y="35">pin_write(16, 1)</text></g><g class="${lit([1, 3], n, r)}"><rect x="14" y="52" width="112" height="26" rx="3"/><text x="70" y="69">delay_ms(400)</text></g>`
    + label(70, 100, 'program') + wire('M126,48H157') + `<path class="w wave" d="M164,66V66H176V30H200V66H224V30H236"/>` + label(200, 100, 'pin GP16') + wire('M240,48H259')
    + `<g class="${lit([0, 1], n, r)}"><circle class="lamp" cx="284" cy="48" r="17"/></g>` + label(284, 100, 'LED') + label(160, 126, 'first in the simulator, then on the board'));
}
function design() { // the same change in three forms: a table's row, a wire on the drawing, a line of RTL
  const n = 3, r = 0;
  const T = [['', 'RegW', 'MemW'], ['lw', '1', '0'], ['sw', '0', '1'], ['jalr', '1', '0']], W = [28, 34, 34], at = [10, 38, 72];
  return svg(T.map((row, y) => row.map((t, x) => box(at[x], 22 + y * 20, W[x], 20, t, y === 3 ? lit([0], n, r) : '', 0)).join('')).join('')
    + `<path class="s" d="M132,24L158,38V78L132,92Z"/>` + `<path class="w" d="M114,42H129M114,74H129" marker-end="url(#a-tip)"/><path class="w ${lit([1], n, r)}" d="M158,58H188"/>`
    + `<g class="${lit([2], n, r)}"><rect x="206" y="48" width="100" height="22" rx="3"/><text x="256" y="63">y = s ? b : a;</text></g>` + ['28', '88'].map((y) => `<rect class="line" x="206" y="${y}" width="${y === '28' ? 74 : 52}" height="6"/>`).join('')
    + label(58, 126, 'table') + label(145, 126, 'drawing') + label(256, 126, 'RTL') + wire('M94,122H112') + wire('M176,122H232'));
}
export const TOPICS = { 'How a computer works': cycle(), 'Instruction sets': encoding(), 'Datapaths and pipelining': timing(), 'Parallel hardware': parallel(), 'Embedded systems': embedded(), 'Hardware design': design() };

/** The steps as CSS: an element is amber in its steps, .55 s each; while its card is pointed at or has the focus, and once when it comes into view (.run). */
export function artCss() {
  let css = '';
  for (const [key, name] of frames) {
    const [n, ...s] = key.split('-').map(Number), on = [], off = [];
    for (let i = 0; i < n; i++) (s.includes(i) ? on : off).push(`${(i / n * 100).toFixed(2)}%,${((i + 1) / n * 100 - 0.01).toFixed(2)}%`);
    if (!on.length) continue;
    css += `@keyframes ${name}{${on.join()}{--hit:var(--cta);--ink:var(--cta-on);--wl:var(--cta)}${off.length ? `${off.join()}{--hit:var(--part);--ink:var(--text);--wl:var(--rule)}` : ''}}`
      + `:is(.lab,.path):is(:hover,:focus-within) .${name}{animation:${name} ${(n * 0.55).toFixed(2)}s linear infinite}.run .${name}{animation:${name} ${(n * 0.55).toFixed(2)}s linear 1}`;
  }
  return css;
}
export const ART_DEFS = '<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs><marker id="a-tip" viewBox="0 0 8 8" refX="5" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto"><path d="M0,0L8,4L0,8Z" class="tip"/></marker></defs></svg>';
/** One line of facts under each laboratory's name, from the descriptions of site/architectures.json, by registry id. */
export const SPEC = {
  riscv: '32-bit · five-stage pipeline · assembly and C', gpu: '2 warps × 4 lanes · one instruction, many threads', npu: '16 processing elements · INT8',
  'sap-1': '5 instructions · 16 bytes of memory', 'sap-2': '43 instructions · 64K of memory · ports', armv7: '32-bit · conditional execution · three processors',
  i8086: 'Segmented memory · six-byte queue', pico2: 'Two cores · assembly and C · real board', hazard3: '32-bit · three stages · the real RTL',
};
