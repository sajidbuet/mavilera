// hdl-synth-rv32im.mjs -- DS-3b step 6 (HDL Design Studio roadmap §9.5, decision D6): Yosys synthesis for the Tang Nano 9K (GW1NR-LV9QN88PC6/I5, family
// GW1N-9C) and nextpnr-himbaechel place, route and static timing at 27 MHz of the RV32IM processor content/designs/riscv-rv32im.json, in two runs:
//   a  the processor alone: a synthesis-only copy of the design without its instruction and data memories (their nets become ports: the memories'
//      read data in, the address, write data, write enable and byte strobe out), in a harness (inputs from a shift register, outputs captured and
//      folded into one pin, as docs/research/hdl-design-studio/spikes/hazard3-fit.mjs does). Its timing is optimistic: the memory read delay lies
//      outside the processor's paths.
//   b  the whole processor with both memories cut to 128 words (combinational read in the design, byte strobe kept; Yosys maps both to block RAM by merging a register, see the README), the instruction memory loaded
//      from a generated hex file (the emitted ROM needs one; see --imem), in the same kind of harness.
//   c  run b with the divider removed (measurement of a changed copy): the text of the emitted mavilera_muldiv.sv is patched, its four assigns of quotient
//      and remainder (signed and unsigned) each exactly once to constant 0; the multiplier and the rest of the unit stay as emitted. A library variant would
//      need a change in src/hdl/, which this step leaves alone.
//   d  run b without the M unit: in the copy of the design the component md becomes a 32-bit `constant` 0 on md_y_ex.
// The shipped design file and src/hdl/ are not changed: the copies exist in the work directory only. The emitter writes a top module whose only ports are
// the design's input nets (it has no outputs, so Yosys would remove the whole processor); the tool adds output ports and their assigns to the emitted top.
// A development tool: it runs native Yosys, nextpnr-himbaechel and gowin_pack (OSS CAD Suite; PATH or %LOCALAPPDATA%\Programs\oss-cad-suite) and writes
// nothing into src/ or content/. gowin_pack runs only to show that a bitstream can be written; it is not kept and nothing is claimed about a board (C7).
// The level reached is "timing-checked" at most: synthesis, placement, routing and static timing by the open tools; no simulation after synthesis.
//   node tools/hdl-synth-rv32im.mjs [workdir] [--only a,b,c,d] [--imem random|zero] [--reports <dir>] [--summarise]
//     workdir    default <os temp>/mavilera-synth-rv32im; the run directories run-a/ and run-b/ are made inside it
//     --reports  copies the Yosys stat, the nextpnr log (utilisation and timing parts if over 300 kB) and the summary there
//     --seeds <n,n,...>  after run b's nextpnr run, places and routes the same netlist again with each given nextpnr --seed (log pnr-seed-<n>.log), for the spread of Fmax
//     --pnr-timeout <s>  stops nextpnr after that many seconds (default 300) and says so; its log up to then is kept
//     With --only the other runs already in the work directory's summary.json stay in the summary.
//     --summarise  runs no tool: rebuilds summary.json and summary.txt from the files already in the work directory
// Development only, never shipped (tools/ are not among the files of tools/site-files.mjs).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { mkdirSync, writeFileSync, readFileSync, existsSync, statSync, copyFileSync } from 'node:fs';
import { join, delimiter, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

import { emitSystemVerilog } from '../src/hdl/emit-sv.js';
import { LIBRARY } from '../src/hdl/library.js';
import { loadDesign } from '../src/arch/riscv/design-rv32im.js';

export const DEVICE = 'GW1NR-LV9QN88PC6/I5';
export const FAMILY = 'GW1N-9C';
export const FREQ_MHZ = 27;
/** The part's totals (roadmap §6, board facts [SRC]). */
export const TOTALS = Object.freeze({ LUT4: 8640, 'flip-flops': 6480, RAM16SDP4: 270, BSRAM: 26 });
export const CUT_WORDS = 128;
export const LOG_LIMIT = 300 * 1024;

// ---- the synthesis-only copies of the design ---------------------------------------------------------------------------------------------------

/** The nets the memories' ports connect to, read from the design (not assumed): what the processor sends to the memories and what it receives. */
export function memoryNets(design) {
  const hw = design.hardware;
  const out = []; const inn = [];
  for (const id of ['imem', 'dm']) {
    const c = hw.components.find((x) => x.id === id);
    if (!c) throw new Error(`The design has no component ${id}.`);
    for (const p of LIBRARY[c.type].ports(c.params ?? {})) (p.dir === 'in' ? out : inn).push({ port: `${id}.${p.name}`, net: c.connect[p.name], width: p.width });
  }
  return { out, inn };
}

/** Nets that no component reads and that are not inputs (the retirement view of the simulator): observed too, so that nothing of the design is pruned. */
export function deadEndNets(design) {
  const hw = design.hardware; const read = new Set();
  for (const c of hw.components) for (const p of LIBRARY[c.type].ports(c.params ?? {})) if (p.dir === 'in' && c.connect?.[p.name]) read.add(c.connect[p.name]);
  return hw.nets.filter((n) => !n.input && !read.has(n.name)).map((n) => ({ net: n.name, width: n.width }));
}

/**
 * The SystemVerilog of a derived copy of the design. kind 'a': imem and dm removed, their read-data nets are inputs. kind 'b': both memories of
 * `words` words. The top gets one output port `obs_<net>` per observed net (what the memories receive, plus the dead-end nets).
 * @returns {{files: {name: string, text: string}[], top: string, inputs: {net: string, width: number}[], outputs: {net: string, width: number}[], notes: string[]}}
 */
export function deriveAndEmit(design, kind, words = CUT_WORDS) {
  const d = JSON.parse(JSON.stringify(design));
  const hw = d.hardware;
  // Since step 6b-2 the design has a combinational multiplier (md_mul) and the sequential divider (md_div); before it, one combinational muldiv `md`.
  const newUnit = Boolean(hw.components.find((c) => c.id === 'md_div'));
  const { out, inn } = memoryNets(design);
  const outputs = []; const seen = new Set();
  for (const o of [...out.map((x) => ({ net: x.net, width: x.width })), ...deadEndNets(design)]) if (!seen.has(o.net)) { seen.add(o.net); outputs.push(o); }
  const inputs = [];
  const notes = [];
  if (kind === 'a') {
    hw.components = hw.components.filter((c) => c.id !== 'imem' && c.id !== 'dm');
    for (const id of ['imem', 'dm']) delete d.layout?.blocks?.[id]; // the layout record may name only components that exist
    for (const i of inn) { hw.nets.find((n) => n.name === i.net).input = true; inputs.push({ net: i.net, width: i.width }); }
    notes.push('components imem and dm removed; nets ' + inn.map((i) => i.net).join(', ') + ' made input nets');
  } else if (kind === 'b' || kind === 'c' || kind === 'd') {
    for (const id of ['imem', 'dm']) hw.components.find((c) => c.id === id).params.words = words;
    notes.push(`params.words of imem and dm set to ${words}`);
    const zero = (c, y, width) => { c.type = 'constant'; c.params = { value: 0, width }; c.connect = { y }; }; // the id stays, so the layout record still names an existing component
    if (kind === 'c' && newUnit) {
      // no divider: md_div becomes constants (its result 0, busy and done 0); the control that waits for it stays, so its cost stays in the measurement
      zero(hw.components.find((c) => c.id === 'md_div'), 'div_y_ex', 32);
      hw.components.push({ id: 'x_div_busy', type: 'constant', params: { value: 0, width: 1 }, connect: { y: 'div_busy' } }, { id: 'x_div_done', type: 'constant', params: { value: 0, width: 1 }, connect: { y: 'div_done' } });
      notes.push('component md_div (divider) replaced by constants: result 0 of 32 bits, busy 0, done 0: the divider is removed');
    }
    if (kind === 'd') {
      if (newUnit) {
        // no M unit: the multiplier and the divider become constants
        zero(hw.components.find((c) => c.id === 'md_mul'), 'mul_y_ex', 32);
        zero(hw.components.find((c) => c.id === 'md_div'), 'div_y_ex', 32);
        hw.components.push({ id: 'x_div_busy', type: 'constant', params: { value: 0, width: 1 }, connect: { y: 'div_busy' } }, { id: 'x_div_done', type: 'constant', params: { value: 0, width: 1 }, connect: { y: 'div_done' } });
        notes.push('components md_mul (multiplier) and md_div (divider) replaced by constants: results 0 of 32 bits, busy 0, done 0: the M unit is removed');
      } else {
        // no M unit: the component md becomes a 32-bit constant 0 driving md_y_ex
        const md = hw.components.find((c) => c.id === 'md');
        if (!md || md.type !== 'muldiv' || md.connect.y !== 'md_y_ex') throw new Error('The design has no muldiv component md driving md_y_ex.');
        zero(md, 'md_y_ex', 32);
        notes.push('component md (muldiv) replaced by a constant 0 of 32 bits on md_y_ex: the M unit is removed');
      }
    }
  } else throw new Error(`kind ${kind}`);
  const e = emitSystemVerilog(d, LIBRARY, { initFile: 'program.hex' });
  if (kind === 'c' && !newUnit) {
    // (the design before step 6b-2) no divider: the emitted text of the unit's module is patched, each of the four divide and remainder assigns exactly once; the multiplier,
    // the division-by-zero and overflow logic and the result mux stay as emitted (the operations keep their cases; their quotient and remainder are 0)
    const mf = e.files.find((f) => f.name === 'mavilera_muldiv.sv');
    for (const [from, to] of [['assign quot_s = $signed(a) / $signed(b);', 'quot_s'], ['assign rem_s = $signed(a) % $signed(b);', 'rem_s'], ['assign quot_u = a / b;', 'quot_u'], ['assign rem_u = a % b;', 'rem_u']]) {
      if (mf.text.split(from).length !== 2) throw new Error(`mavilera_muldiv.sv: "${from}" is not there exactly once; the divider patch does not apply.`);
      mf.text = mf.text.replace(from, `assign ${to} = '0; // synthesis-only (tools/hdl-synth-rv32im.mjs): divide and remainder removed`);
    }
    notes.push('mavilera_muldiv.sv patched: the four assigns of quotient and remainder (signed and unsigned) are constant 0; the 64-bit multiplier is kept');
  }
  const topFile = e.files.find((f) => f.name === `${e.top}.sv`);
  const close = /\n\);\n\n {2}\/\/ nets\n/g;
  if ([...topFile.text.matchAll(close)].length !== 1) throw new Error('The emitted top module has an unexpected port list end; the patch for the observation ports does not apply.');
  const range = (w) => (w > 1 ? `[${w - 1}:0] ` : '');
  const ports = outputs.map((o) => `  output logic ${range(o.width)}obs_${o.net}`).join(',\n');
  const assigns = outputs.map((o) => `  assign obs_${o.net} = ${o.net};`).join('\n');
  topFile.text = topFile.text.replace(close, `,\n${ports}\n);\n\n  // nets\n`).replace(/\nendmodule\n$/, `\n  // observation ports added by tools/hdl-synth-rv32im.mjs (synthesis only)\n${assigns}\n\nendmodule\n`);
  if (!topFile.text.includes('observation ports added')) throw new Error('The observation assigns were not added.');
  notes.push(`output ports added to the top: ${outputs.map((o) => `obs_${o.net}[${o.width}]`).join(', ')}`);
  return { files: e.files, top: e.top, inputs, outputs, notes };
}

// ---- the harness ------------------------------------------------------------------------------------------------------------------------------

/**
 * The harness top: a shift register feeds reset, both ready inputs and the processor's inputs; the outputs are captured in registers and folded by
 * XOR into one flip-flop and one pin. A fit and timing harness: it computes nothing and no simulation of it is run.
 */
export function harness(proc, topName = 'top', procName = proc.top) {
  const ni = 3 + proc.inputs.reduce((s, i) => s + i.width, 0);
  const no = proc.outputs.reduce((s, o) => s + o.width, 0);
  let k = 3; const conn = ['.clk(clk)', '.reset(sr[0])', '.imem_ready(sr[1])', '.dmem_ready(sr[2])'];
  for (const i of proc.inputs) { conn.push(`.${i.net}(sr[${k + i.width - 1}:${k}])`); k += i.width; }
  let j = 0;
  for (const o of proc.outputs) { conn.push(`.obs_${o.net}(o[${j + o.width - 1}:${j}])`); j += o.width; }
  const text = `// harness written by tools/hdl-synth-rv32im.mjs (synthesis only): ${ni} input bits from a shift register, ${no} output bits captured and folded into one pin
module ${topName}(input wire clk, input wire sin, output wire sout);
  reg [${ni - 1}:0] sr; wire [${no - 1}:0] o; reg [${no - 1}:0] cap; reg so;
  always @(posedge clk) begin sr <= {sr[${ni - 2}:0], sin}; cap <= o; so <= ^cap; end
  assign sout = so;
  ${procName} u (${conn.join(', ')});
endmodule
`;
  const stub = `(* blackbox *) module ${procName}(input wire clk, input wire reset, input wire imem_ready, input wire dmem_ready${proc.inputs.map((i) => `, input wire ${range0(i.width)}${i.net}`).join('')}${proc.outputs.map((o) => `, output wire ${range0(o.width)}obs_${o.net}`).join('')});
endmodule
`;
  return { text, stub, inputBits: ni, outputBits: no, flipFlops: ni + no + 1 };
}
const range0 = (w) => (w > 1 ? `[${w - 1}:0] ` : '');
export const CST = 'IO_LOC "clk" 52;\nIO_LOC "sin" 3;\nIO_LOC "sout" 10;\n';

/** `count` pseudo-random 32-bit words (xorshift32, fixed seed), one hexadecimal word per line. */
export function randomHex(count, seed = 0x2545f491) {
  let x = seed >>> 0; const out = [];
  for (let i = 0; i < count; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; out.push(x.toString(16).padStart(8, '0')); }
  return `${out.join('\n')}\n`;
}

// ---- parsers of the tools' own reports --------------------------------------------------------------------------------------------------------

/** The cell counts of Yosys's `stat` output (top module, or the design hierarchy's total if there is one): {cellType: count}. */
export function parseYosysStat(text) {
  const lines = text.split(/\r?\n/);
  let start = lines.findIndex((l) => /design hierarchy/i.test(l));
  if (start < 0) start = lines.findLastIndex((l) => /^=== .* ===$/.test(l));
  const cells = {};
  for (const l of lines.slice(Math.max(start, 0))) {
    const m = /^\s+(\d+)\s+(?:[\d.]+\s+)?(\$?[A-Za-z_][\w$]*)\s*$/.exec(l);
    if (m) cells[m[2]] = (cells[m[2]] ?? 0) + Number(m[1]);
  }
  return cells;
}

/** The device utilisation block of a nextpnr log (the last one): {kind: {used, total, percent}}. */
export function parseUtilisation(text) {
  const lines = text.split(/\r?\n/);
  const u = lines.findLastIndex((l) => l.includes('Device utilisation'));
  const out = {};
  if (u < 0) return out;
  for (const l of lines.slice(u + 1, u + 40)) {
    const m = /^Info:\s+([\w ]+?):\s+(\d+)\/\s*(\d+)\s+(\d+)%\s*$/.exec(l);
    if (m) out[m[1].trim()] = { used: Number(m[2]), total: Number(m[3]), percent: Number(m[4]) };
    else if (!/^Info:\s*$/.test(l) && Object.keys(out).length) break;
  }
  return out;
}

/** The maximum frequency per clock of the last `Max frequency` lines of a nextpnr log (after routing): [{clock, mhz, target, pass}]. */
export function parseFmax(text) {
  const byClock = new Map();
  for (const l of text.split(/\r?\n/)) {
    const m = /Max frequency for clock\s+'([^']+)':\s+([\d.]+)\s+MHz\s+\((PASS|FAIL) at ([\d.]+)\s+MHz\)/.exec(l);
    if (m) byClock.set(m[1], { clock: m[1], mhz: Number(m[2]), target: Number(m[4]), pass: m[3] === 'PASS' });
  }
  return [...byClock.values()];
}

/**
 * The last critical path report of a nextpnr log: {header, source, sink, totalNs, logicNs, routingNs, hops, lines}, or null. Format (nextpnr 0.11): a header line, then per
 * hop a line `type curr total name` (clk-to-q, routing, logic, setup; the name is `Source <cell.port>` or `Net <net> (x,y) -> (x,y)`), each net followed by its
 * `Sink`/`Defined in` lines, and the end line `<a> ns logic, <b> ns routing`. `source` is the start point (the clk-to-q line), `sink` the end point (the setup line);
 * `lines` are the hop lines only (the stored log has the whole report).
 */
export function parseCriticalPath(text) {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/^Info:\s?/, ''));
  const i = lines.findLastIndex((l) => /Critical path report for clock/.test(l));
  if (i < 0) return null;
  const hops = []; let end = null;
  for (let k = i + 1; k < lines.length; k++) {
    const m = /^\s*(clk-to-q|routing|logic|setup)\s+([\d.]+)\s+([\d.]+)\s+(.*)$/.exec(lines[k]);
    if (m) { hops.push({ type: m[1], delay: Number(m[2]), total: Number(m[3]), name: m[4].trim(), line: lines[k].trim() }); continue; }
    const e = /^\s*([\d.]+) ns logic, ([\d.]+) ns routing/.exec(lines[k]);
    if (e) { end = { logicNs: Number(e[1]), routingNs: Number(e[2]) }; break; }
    if (/Max frequency|Slack histogram|Critical path report for/.test(lines[k])) break;
  }
  const first = hops.find((h) => h.type === 'clk-to-q'); const last = [...hops].reverse().find((h) => h.type === 'setup');
  return {
    header: lines[i].trim(),
    source: first ? first.name.replace(/^Source\s+/, '') : null,
    sink: last ? last.name.replace(/^Source\s+/, '') : null,
    totalNs: hops.length ? hops[hops.length - 1].total : null,
    logicNs: end?.logicNs ?? null, routingNs: end?.routingNs ?? null,
    hops: hops.length,
    lines: [...hops.map((h) => h.line), ...(end ? [`${end.logicNs} ns logic, ${end.routingNs} ns routing`] : [])],
  };
}

/** Flip-flop cells of a Gowin netlist from Yosys's stat: {kind: count} (cell types DFF, DFFE, DFFR, DFFRE, DFFS, ... and latches). */
export const flipFlopsOf = (cells) => Object.fromEntries(Object.entries(cells).filter(([k]) => /^(DFF|DLA|DLN)/.test(k)));
export const sum = (o) => Object.values(o).reduce((s, v) => s + v, 0);

/** The resource table of one run from its two reports: per kind, the Yosys count (cells before placement) and nextpnr's used/total. */
export function resourcesOf(yosysCells, util) {
  const nx = (k) => util[k] ?? null;
  const ff = flipFlopsOf(yosysCells);
  return {
    LUT4: { yosys: yosysCells.LUT4 ?? 0, nextpnr: nx('LUT4'), total: TOTALS.LUT4 },
    'flip-flops': { yosys: sum(ff), byKind: ff, nextpnr: nx('DFF') ?? nx('DFFS') ?? null, total: TOTALS['flip-flops'] },
    RAM16SDP4: { yosys: yosysCells.RAM16SDP4 ?? 0, nextpnr: nx('RAM16SDP4'), total: TOTALS.RAM16SDP4 },
    BSRAM: { yosys: (yosysCells.SP ?? 0) + (yosysCells.SDP ?? 0) + (yosysCells.DPB ?? 0) + (yosysCells.pROM ?? 0) + (yosysCells.SPX9 ?? 0) + (yosysCells.SDPX9 ?? 0) + (yosysCells.DPX9B ?? 0) + (yosysCells.pROMX9 ?? 0), nextpnr: nx('BSRAM'), total: TOTALS.BSRAM },
    ALU: { yosys: yosysCells.ALU ?? 0, nextpnr: nx('ALU') },
    IOB: { yosys: (yosysCells.IBUF ?? 0) + (yosysCells.OBUF ?? 0) + (yosysCells.TBUF ?? 0) + (yosysCells.IOBUF ?? 0), nextpnr: nx('IOB') },
    otherYosysCells: Object.fromEntries(Object.entries(yosysCells).filter(([k]) => !/^(LUT4|DFF|DLA|DLN|RAM16SDP4|ALU|IBUF|OBUF|TBUF|IOBUF|SP|SDP|DPB|pROM|SPX9|SDPX9|DPX9B|pROMX9)/.test(k))),
  };
}

/** A log kept under the size limit: the whole file, or its first lines plus the utilisation and timing parts, saying what was left out. */
export function trimLog(text, limit = LOG_LIMIT) {
  if (Buffer.byteLength(text) <= limit) return text;
  const lines = text.split(/\r?\n/);
  const keep = (re) => lines.map((l, i) => (re.test(l) ? i : -1)).filter((i) => i >= 0);
  const marks = keep(/Device utilisation|Max frequency|Critical path report|Checksum|Routing .* done|Program finished/);
  const picks = new Set();
  for (let i = 0; i < Math.min(60, lines.length); i++) picks.add(i);
  for (const m of marks) for (let i = m - 1; i < m + 45 && i < lines.length; i++) if (i >= 0) picks.add(i);
  const out = []; let last = -1;
  for (const i of [...picks].sort((a, b) => a - b)) { if (i !== last + 1) out.push(`[... ${i - last - 1} lines left out ...]`); out.push(lines[i]); last = i; }
  return `[trimmed by tools/hdl-synth-rv32im.mjs: ${lines.length} lines, ${Buffer.byteLength(text)} bytes in the original; the lines of device utilisation, frequency and critical path reports are kept]\n${out.join('\n')}\n`;
}

// ---- the tools ----------------------------------------------------------------------------------------------------------------------------------

export function findSuiteTool(name) {
  const env = { ...process.env };
  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
  const works = (exe, e, arg) => { try { return spawnSync(exe, [arg], { env: e, encoding: 'utf8' }).status === 0; } catch { return false; } };
  const arg = name === 'gowin_pack' ? '-h' : name === 'yosys' ? '-V' : '--version';
  if (works(name, env, arg)) return { exe: name, env };
  const suite = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Programs', 'oss-cad-suite') : null;
  const exe = suite ? join(suite, 'bin', `${name}.exe`) : null;
  if (exe && existsSync(exe)) {
    const e = { ...env, [pathKey]: [join(suite, 'bin'), join(suite, 'lib'), env[pathKey] ?? ''].join(delimiter) };
    if (works(exe, e, arg)) return { exe, env: e };
  }
  return null;
}

const fmtS = (ms) => `${(ms / 1000).toFixed(1)} s`;
function run(tool, args, cwd, label, log, timeoutS = 0) {
  const t0 = Date.now();
  log.push({ label, command: `${tool.exe.replace(/^.*[\\/]/, '').replace(/\.exe$/, '')} ${args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}`, cwd });
  const r = spawnSync(tool.exe, args, { cwd, env: tool.env, encoding: 'utf8', maxBuffer: 1 << 29, timeout: timeoutS * 1000 });
  const ms = Date.now() - t0;
  const timedOut = timeoutS > 0 && r.status === null && ms >= timeoutS * 1000 - 500;
  log[log.length - 1].seconds = Math.round(ms / 100) / 10;
  log[log.length - 1].exit = r.status;
  if (timedOut) log[log.length - 1].timedOut = `stopped by the tool after the limit of ${timeoutS} s`;
  process.stdout.write(`  ${label}: exit ${r.status}, ${fmtS(ms)}${timedOut ? ` (stopped at the limit of ${timeoutS} s)` : ''}\n`);
  return { ...r, ms, timedOut };
}

/** The Yosys commands of one flow variant. `files` are read with -sv; the stat is written to stat.txt, the netlist to out.json. */
export function yosysScript(files, top, variant, extra = '') {
  const read = `read_verilog -sv ${files.join(' ')}`;
  const tail = `write_json out.json; tee -o stat.txt stat`;
  if (variant === 'default') return `${read}; synth_gowin -top ${top}${extra}; ${tail}`;
  // the spikes' fallback (this Yosys has no -noabc9 option): the same script with `abc -lut 4` in place of its abc9 step
  if (variant === 'abc-lut4') return `${read}; synth_gowin -top ${top}${extra} -run :map_luts; abc -lut 4; clean; synth_gowin -top ${top}${extra} -run map_cells:; ${tail}`;
  throw new Error(`variant ${variant}`);
}

export const KIND_TEXT = Object.freeze({
  a: 'processor alone (memories outside; timing optimistic: the memory read delay is outside the processor paths)',
  b: `whole processor, memories cut to ${CUT_WORDS} words`,
  c: `run b without the divider: the multiplier stays, the divider's result, busy and done are constant 0 (a measurement of a changed copy, not of the shipped design; of the design before step 6b-2, the combinational divider's quotient and remainder)`,
  d: `run b without the M unit: the multiplier's and the divider's results are constant 0 (a measurement of a changed copy, not of the shipped design; of the design before step 6b-2, md_y_ex)`,
});

function runOne(id, kind, ctx) {
  const { tools, work, design, imem } = ctx;
  const dir = join(work, `run-${id}`);
  mkdirSync(dir, { recursive: true });
  const log = [];
  const proc = deriveAndEmit(design, kind);
  for (const f of proc.files) writeFileSync(join(dir, f.name), f.text);
  const h = harness(proc);
  writeFileSync(join(dir, 'top.sv'), h.text);
  writeFileSync(join(dir, 'top.cst'), CST);
  if (kind !== 'a') writeFileSync(join(dir, 'program.hex'), imem === 'zero' ? `${'00000000\n'.repeat(CUT_WORDS)}` : randomHex(CUT_WORDS));
  const files = [...proc.files.map((f) => f.name), 'top.sv'];
  const result = { id, kind, dir, notes: proc.notes, harness: { inputBits: h.inputBits, outputBits: h.outputBits, flipFlops: h.flipFlops }, commands: log };
  console.log(`\nRun ${id}: ${KIND_TEXT[kind]} (${files.length} files; harness ${h.inputBits} in, ${h.outputBits} out bits)`);

  // synthesis: the default flow (abc9) first; the fallback only if abc9 fails the known way (assertion in write_xaiger2)
  let variant = 'default';
  console.log('  announced: synthesis, expected about 30 s to 3 min');
  let r = run(tools.yosys, ['-q', '-l', 'synth.log', '-p', yosysScript(files, 'top', variant)], dir, 'yosys synth_gowin (default, abc9)', log);
  result.synthesis = { variantTried: ['default'], exit: r.status };
  if (r.status !== 0) {
    const text = `${r.stdout}\n${r.stderr}\n${existsSync(join(dir, 'synth.log')) ? readFileSync(join(dir, 'synth.log'), 'utf8').slice(-4000) : ''}`;
    result.synthesis.defaultFailure = text.trim().split(/\r?\n/).filter(Boolean).slice(-6).join('\n');
    if (!/write_xaiger2|abc9/i.test(text)) { result.error = 'synthesis failed (not the abc9 failure)'; return result; }
    variant = 'abc-lut4';
    console.log('  abc9 failed (write_xaiger2); announced: fallback abc -lut 4 (the sequence of the spikes), expected about 30 s to 3 min');
    r = run(tools.yosys, ['-q', '-l', 'synth.log', '-p', yosysScript(files, 'top', variant)], dir, 'yosys synth_gowin with abc -lut 4', log);
    result.synthesis.variantTried.push('abc-lut4'); result.synthesis.exit = r.status;
    if (r.status !== 0) { result.error = `synthesis failed: ${`${r.stdout}${r.stderr}`.slice(-1500)}`; return result; }
  }
  result.synthesis.variant = variant; result.synthesis.seconds = log.filter((l) => /^yosys synth_gowin/.test(l.label)).reduce((s, l) => s + l.seconds, 0);

  // the harness alone (the processor as a black box), same flow variant
  writeFileSync(join(dir, 'harness-only.sv'), `${h.stub}${h.text}`);
  r = run(tools.yosys, ['-q', '-p', yosysScript(['harness-only.sv'], 'top', variant).replace('write_json out.json; tee -o stat.txt stat', 'tee -o harness-stat.txt stat')], dir, 'yosys harness alone (processor as black box)', log);

  // informational: the RV32M unit alone (one combinational module with four dividers and a 64-bit product), same flow variant
  // (since step 6b-2 the design's unit is the combinational multiplier, with the divider a sequential part counted in the whole; the file keeps the name muldiv-stat.txt)
  const alone = existsSync(join(dir, 'mavilera_muldiv.sv')) ? 'mavilera_muldiv' : 'mavilera_multiplier';
  result.aloneModule = alone;
  if (kind === 'a' || kind === 'b') r = run(tools.yosys, ['-q', '-p', yosysScript([`${alone}.sv`], alone, variant).replace('write_json out.json; tee -o stat.txt stat', 'tee -o muldiv-stat.txt stat')], dir, `yosys RV32M unit alone (${alone})`, log);
  console.log(`  announced: place and route, expected about 1 to 4 min if the design fits; stopped at ${ctx.pnrTimeout} s otherwise`);
  r = run(tools.nextpnr, ['--json', 'out.json', '--write', 'pnr.json', '--device', DEVICE, '--vopt', `family=${FAMILY}`, '--vopt', 'cst=top.cst', '--freq', String(FREQ_MHZ), '-l', 'pnr.log', '-q'], dir, 'nextpnr-himbaechel', log, ctx.pnrTimeout);
  result.pnr = { exit: r.status, seconds: log[log.length - 1].seconds, timedOut: r.timedOut, limitSeconds: ctx.pnrTimeout };
  if (r.status !== 0) { result.error = r.timedOut ? `nextpnr did not finish within ${ctx.pnrTimeout} s and was stopped by the tool; its log up to that point is kept` : `nextpnr failed: ${`${r.stdout}${r.stderr}`.slice(-1500)}`; return result; }

  r = run(tools.gowin_pack, ['-d', FAMILY, '-o', 'pack.fs', 'pnr.json'], dir, 'gowin_pack (a bitstream written, not kept)', log);
  result.pack = { exit: r.status, wroteFile: existsSync(join(dir, 'pack.fs')) && statSync(join(dir, 'pack.fs')).size > 0, message: r.status === 0 ? null : `${r.stdout}${r.stderr}`.slice(-600) };

  // more placer seeds (run b only, if --seeds was given): the same netlist placed and routed again, only the seed of nextpnr's random number generator differs
  if (kind === 'b' && ctx.seeds?.length) {
    result.seedRuns = [];
    console.log(`  announced: ${ctx.seeds.length} more nextpnr runs with --seed ${ctx.seeds.join(', ')}, each as long as the first (stopped at ${ctx.pnrTimeout} s)`);
    for (const seed of ctx.seeds) {
      r = run(tools.nextpnr, ['--json', 'out.json', '--device', DEVICE, '--vopt', `family=${FAMILY}`, '--vopt', 'cst=top.cst', '--freq', String(FREQ_MHZ), '--seed', String(seed), '-l', `pnr-seed-${seed}.log`, '-q'], dir, `nextpnr-himbaechel --seed ${seed}`, log, ctx.pnrTimeout);
      result.seedRuns.push({ seed, exit: r.status, seconds: log[log.length - 1].seconds, timedOut: r.timedOut });
    }
  }
  return result;
}

/** Fills the parsed parts of a run's result from the files in its directory. */
export function summariseRun(result) {
  const dir = result.dir;
  const rd = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : null);
  const stat = rd('stat.txt'); const pnr = rd('pnr.log'); const hstat = rd('harness-stat.txt');
  if (stat) result.yosysCells = parseYosysStat(stat);
  const mstat = rd('muldiv-stat.txt');
  if (mstat) { const mc = parseYosysStat(mstat); result.muldivAlone = { LUT4: mc.LUT4 ?? 0, LUT3: mc.LUT3 ?? 0, LUT2: mc.LUT2 ?? 0, ALU: mc.ALU ?? 0, MULT36X36: mc.MULT36X36 ?? 0, cells: mc }; }
  if (hstat) {
    const hc = parseYosysStat(hstat);
    result.harness.synthesised = { LUT4: hc.LUT4 ?? 0, flipFlops: sum(flipFlopsOf(hc)), byKind: flipFlopsOf(hc), cells: hc };
  }
  if (pnr) {
    result.utilisation = parseUtilisation(pnr);
    result.fmax = parseFmax(pnr);
    result.criticalPath = parseCriticalPath(pnr);
    result.overUse = Object.entries(result.utilisation).filter(([, v]) => v.used > v.total).map(([k, v]) => `${k} ${v.used}/${v.total} (${v.percent}%)`);
    if (stat) result.resources = resourcesOf(result.yosysCells, result.utilisation);
    const f = result.fmax;
    result.timing = f.length ? { pass: f.every((x) => x.pass), clocks: f.map((x) => `${x.clock}: ${x.mhz} MHz (${x.pass ? 'PASS' : 'FAIL'} at ${x.target} MHz)`) } : null;
  }
  for (const s of result.seedRuns ?? []) { // one log per extra seed
    const t = rd(`pnr-seed-${s.seed}.log`);
    s.fmax = t ? parseFmax(t) : [];
    s.minMhz = s.fmax.length ? Math.min(...s.fmax.map((x) => x.mhz)) : null;
    s.pass = s.fmax.length ? s.fmax.every((x) => x.pass) : null;
  }
  return result;
}

export function summaryText(S) {
  const L = [];
  L.push(`MAVILERA Design Studio, DS-3b step 6: RV32IM processor, Yosys + nextpnr-himbaechel for ${DEVICE} (${FAMILY}) at ${FREQ_MHZ} MHz`);
  L.push(`Tools: ${S.tools.yosys}; ${S.tools.nextpnr}`);
  L.push('Level: timing-checked by the open tools at most; nothing simulated after synthesis; nothing run on a board (C7).');
  for (const r of S.runs) {
    L.push('', `== Run ${r.id}: ${KIND_TEXT[r.kind]}`);
    if (r.designNote) L.push(`  NOTE: ${r.designNote}`);
    for (const n of r.notes ?? []) L.push(`  copy: ${n}`);
    if (r.error) { L.push(`  ERROR: ${r.error}`); }
    L.push(`  flow: ${r.synthesis?.variant ?? 'not reached'}${r.synthesis?.defaultFailure ? ` (default abc9 failed: ${r.synthesis.defaultFailure.split('\n').slice(-2).join(' | ')})` : ''}`);
    L.push(`  harness: ${r.harness.inputBits} input bits (shift register), ${r.harness.outputBits} output bits captured, ${r.harness.flipFlops} flip-flops by construction${r.harness.synthesised ? `; synthesised alone (processor a black box): LUT4 ${r.harness.synthesised.LUT4}, flip-flops ${r.harness.synthesised.flipFlops}` : ''}`);
    L.push(`  run times: ${r.commands.map((c) => `${c.label} ${c.seconds} s${c.timedOut ? ' (stopped at the limit)' : ''}`).join('; ')}`);
    if (r.muldivAlone) L.push(`  RV32M unit alone (${r.aloneModule ?? 'mavilera_muldiv'}, Yosys cells): LUT4 ${r.muldivAlone.LUT4}, LUT3 ${r.muldivAlone.LUT3}, LUT2 ${r.muldivAlone.LUT2}, ALU ${r.muldivAlone.ALU}, MULT36X36 ${r.muldivAlone.MULT36X36}`);
    if (r.overUse?.length) L.push(`  DOES NOT FIT: nextpnr's own utilisation block lists more than the device has: ${r.overUse.join('; ')}. Timing was not reached.`);
    if (r.resources) {
      L.push('  resources (Yosys cells | nextpnr used/total | part total):');
      for (const k of ['LUT4', 'flip-flops', 'RAM16SDP4', 'BSRAM', 'ALU', 'IOB']) {
        const v = r.resources[k]; const n = v.nextpnr;
        L.push(`    ${k.padEnd(11)} ${String(v.yosys).padStart(6)} | ${n ? `${n.used}/${n.total} (${n.percent}%)` : 'not listed'} | ${v.total ?? 'Not stated'}`);
      }
      L.push(`    flip-flops by kind (Yosys): ${Object.entries(r.resources['flip-flops'].byKind).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`);
      L.push(`    other Yosys cells: ${Object.entries(r.resources.otherYosysCells).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`);
      const ut = Object.entries(r.utilisation).map(([k, v]) => `${k} ${v.used}/${v.total}`).join(', ');
      L.push(`    nextpnr utilisation block: ${ut}`);
    }
    if (r.fmax) {
      for (const f of r.fmax) L.push(`  Fmax after routing, clock '${f.clock}': ${f.mhz} MHz, ${f.pass ? 'PASS' : 'FAIL'} against ${f.target} MHz`);
      if (r.criticalPath) {
        L.push(`  critical path (${r.criticalPath.header}): from ${r.criticalPath.source ?? 'not found'} to ${r.criticalPath.sink ?? 'not found'}; ${r.criticalPath.totalNs} ns in ${r.criticalPath.hops} hops (${r.criticalPath.logicNs} ns logic, ${r.criticalPath.routingNs} ns routing)`);
        L.push('  hops as nextpnr prints them (type, delay, total, name; the whole report is in the stored nextpnr log):');
        for (const l of r.criticalPath.lines) L.push(`    ${l}`);
      }
    }
    if (r.seedRuns?.length) {
      L.push('  more nextpnr seeds (same netlist; only --seed differs from the run above):');
      for (const s of r.seedRuns) L.push(`    seed ${s.seed}: ${s.fmax?.length ? s.fmax.map((x) => `'${x.clock}' ${x.mhz} MHz (${x.pass ? 'PASS' : 'FAIL'} at ${x.target} MHz)`).join('; ') : 'no frequency report'}${s.timedOut ? ' (stopped at the limit)' : ''}; exit ${s.exit}, ${s.seconds} s`);
      const all = [...(r.fmax ?? []).map((x) => x.mhz), ...r.seedRuns.map((s) => s.minMhz).filter((v) => v !== null)];
      if (all.length) L.push(`    minimum over the default seed and these ${r.seedRuns.length}: ${Math.min(...all)} MHz`);
    }
    if (r.pack) L.push(`  gowin_pack: exit ${r.pack.exit}, bitstream ${r.pack.wroteFile ? 'written (not kept, not claimed to work)' : 'not written'}${r.pack.message ? `: ${r.pack.message}` : ''}`);
    L.push('  commands:');
    for (const c of r.commands) L.push(`    [${c.label}] ${c.command}`);
  }
  return `${L.join('\n')}\n`;
}

// ---- main ----------------------------------------------------------------------------------------------------------------------------------

async function main() {
  const args = process.argv.slice(2);
  const opt = (name) => { const i = args.indexOf(name); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
  const only = opt('--only'); const imem = opt('--imem') ?? 'random'; const reports = opt('--reports'); const pnrTimeout = Number(opt('--pnr-timeout') ?? 300);
  const seeds = (opt('--seeds') ?? '').split(',').filter(Boolean).map(Number);
  const summariseOnly = args.includes('--summarise'); if (summariseOnly) args.splice(args.indexOf('--summarise'), 1);
  const work = resolve(args[0] ?? join(tmpdir(), 'mavilera-synth-rv32im'));
  if (/[\\/](src|content)([\\/]|$)/.test(work.replace(resolve(fileURLToPath(new URL('..', import.meta.url))), ''))) throw new Error('The work directory must not be inside src/ or content/.');
  mkdirSync(work, { recursive: true });
  const ids = only ? only.split(',') : ['a', 'b', 'c', 'd'];
  const kinds = { a: 'a', b: 'b', c: 'c', d: 'd' };

  let S;
  if (summariseOnly) {
    S = JSON.parse(readFileSync(join(work, 'summary.json'), 'utf8'));
    S.runs = S.runs.map((r) => summariseRun(r));
  } else {
    const tools = { yosys: findSuiteTool('yosys'), nextpnr: findSuiteTool('nextpnr-himbaechel'), gowin_pack: findSuiteTool('gowin_pack') };
    for (const [k, v] of Object.entries(tools)) if (!v) throw new Error(`${k} not found (PATH or %LOCALAPPDATA%\\Programs\\oss-cad-suite)`);
    const ver = (t, a) => { const r = spawnSync(t.exe, [a], { env: t.env, encoding: 'utf8' }); return `${r.stdout}${r.stderr}`.split(/\r?\n/).find((l) => l.trim())?.trim() ?? 'version not reported'; };
    const rootUrl = new URL('..', import.meta.url);
    const fsFetch = async (u) => { try { const text = readFileSync(fileURLToPath(u), 'utf8'); return { ok: true, status: 200, json: async () => JSON.parse(text) }; } catch { return { ok: false, status: 404, json: async () => { throw new Error('not found'); } }; } };
    const design = (await loadDesign('riscv-rv32im', rootUrl, fsFetch)).design;
    S = { generated: new Date().toISOString(), design: 'content/designs/riscv-rv32im.json', device: DEVICE, family: FAMILY, targetMHz: FREQ_MHZ, imemContent: imem, totals: TOTALS, tools: { yosys: ver(tools.yosys, '-V'), nextpnr: ver(tools.nextpnr, '--version') }, runs: [] };
    console.log(`${S.tools.yosys}\n${S.tools.nextpnr}\nwork directory: ${work}`);
    const kept = existsSync(join(work, 'summary.json')) ? JSON.parse(readFileSync(join(work, 'summary.json'), 'utf8')).runs.filter((r) => !ids.includes(r.id)) : [];
    for (const id of ids) { const r = runOne(id, kinds[id], { tools, work, design, imem, pnrTimeout, seeds }); r.measuredDesign = 'with the sequential divider (step 6b-2, commit 9b50adf)'; S.runs.push(summariseRun(r)); }
    // runs of earlier invocations that this one did not repeat stay in the summary (their directories are read again); a run that has no
    // `measuredDesign` field was made before step 6b-2 and says so
    for (const r of kept) if (!r.measuredDesign) r.designNote = 'measurement of the design before commit 9b50adf (combinational divider in the M unit); not rerun for the design with the sequential divider';
    S.runs = [...kept.map((r) => summariseRun(r)), ...S.runs].sort((x, y) => x.id.localeCompare(y.id));
  }
  writeFileSync(join(work, 'summary.json'), `${JSON.stringify(S, null, 2)}\n`);
  const text = summaryText(S);
  writeFileSync(join(work, 'summary.txt'), text);
  console.log(`\n${text}`);
  if (reports) {
    mkdirSync(reports, { recursive: true });
    for (const r of S.runs) {
      const rd = (f) => (existsSync(join(r.dir, f)) ? readFileSync(join(r.dir, f), 'utf8') : null);
      for (const [src, dst, trim] of [['stat.txt', `run-${r.id}-yosys-stat.txt`, false], ['harness-stat.txt', `run-${r.id}-yosys-harness-stat.txt`, false], ['muldiv-stat.txt', `run-${r.id}-yosys-muldiv-stat.txt`, false], ['pnr.log', `run-${r.id}-nextpnr.log`, true]]) {
        const t = rd(src); if (t !== null) writeFileSync(join(reports, dst), trim ? trimLog(t) : t);
      }
      for (const s of r.seedRuns ?? []) { const t = rd(`pnr-seed-${s.seed}.log`); if (t !== null) writeFileSync(join(reports, `run-${r.id}-nextpnr-seed-${s.seed}.log`), trimLog(t)); }
    }
    copyFileSync(join(work, 'summary.txt'), join(reports, 'summary.txt'));
    const portable = JSON.parse(JSON.stringify(S));
    for (const r of portable.runs) { r.dir = `run-${r.id}`; for (const c of r.commands) c.cwd = `run-${r.id}`; }
    writeFileSync(join(reports, 'summary.json'), `${JSON.stringify(portable, null, 2)}\n`);
    console.log(`reports copied to ${reports}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
