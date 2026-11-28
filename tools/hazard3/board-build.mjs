// board-build.mjs -- Hazard3 in h3_soc on the FPGA boards (HDL Design Studio DS-7 step 4, roadmap §9.9; decision F5): a program of the
// Hazard3 module assembled into the SRAM's initial contents, a simulation of the board top with Icarus Verilog (the UART decoded by a
// testbench), and the open flows' builds with the tools' own resource and timing reports:
//   node tools/hazard3/board-build.mjs hex <program.s> [out.hex]       the program, as the module assembles it (start-up first), 8192 words
//   node tools/hazard3/board-build.mjs sim [program.s] [--work dir]    Icarus: the Tang Nano 9K top with the program; prints the console
//   node tools/hazard3/board-build.mjs tangnano9k [program.s] [--work dir] [--reports dir]
//                                     Yosys synth_gowin, nextpnr-himbaechel (GW1NR-LV9QN88PC6/I5 at 27 MHz), gowin_pack (OSS CAD Suite)
// The pinned Hazard3 sources come from HAZARD3_DIR (default <os temp>/mavilera-hazard3/<tag>, tools/hazard3/fetch.mjs), checked by
// SHA-256; the work folder defaults to <os temp>/mavilera-h3-board. The level reached by `tangnano9k` is "timing-checked": nothing is
// claimed about a board until one runs the bitstream (C7). Development only: nothing here is shipped.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { mkdirSync, writeFileSync, readFileSync, copyFileSync, existsSync } from 'node:fs';
import { join, basename, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { pins, pinnedSources, ROOT } from './elaborate.mjs';
import { findSuiteTool, parseFmax, parseUtilisation, parseYosysStat, parseCriticalPath, trimLog, yosysScript } from '../hdl-synth-rv32im.mjs';
import { descriptor } from '../../src/arch/hazard3/index.js';
import { MEM_WORDS } from '../../src/arch/hazard3/soc.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const BOARDS = join(HERE, 'boards');
const argv = process.argv.slice(2);
const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
const plain = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--')));
const [cmd, progArg, outArg] = plain;
const WORK = resolve(opt('--work') ?? join(tmpdir(), 'mavilera-h3-board'));
const H3DIR = process.env.HAZARD3_DIR ?? join(tmpdir(), 'mavilera-hazard3', pins.tag);
const DEFAULT_PROGRAM = join(ROOT, 'content', 'hazard3', 'templates', 'hello.s');

/** The SRAM's initial contents for a program: MEM_WORDS hexadecimal words, one per line (the module's assembler: start-up first). */
export function programHex(text, name = 'main.s') {
  const p = descriptor.language.assemble([{ name, text }]);
  if (!p.ok) throw new Error(`${name}: ${p.diagnostics.map((d) => `${d.line}: ${d.message}`).join('; ')}`);
  const words = new Uint32Array(MEM_WORDS);
  for (const seg of p.segments) {
    seg.bytes.forEach((b, k) => {
      const a = seg.address + k;
      if (a >>> 2 >= MEM_WORDS) throw new RangeError(`${name}: byte at 0x${a.toString(16)} is outside the SRAM`);
      words[a >>> 2] |= b << ((a & 3) * 8);
    });
  }
  return `${Array.from(words, (w) => (w >>> 0).toString(16).padStart(8, '0')).join('\n')}\n`;
}

/** Copies the pinned Hazard3 files (checked), h3_soc.v, the board files and the program into a run folder; returns the Verilog file names. */
function stage(dir, programPath, extra) {
  mkdirSync(dir, { recursive: true });
  const { sources, data } = pinnedSources(H3DIR);
  for (const [n, t] of Object.entries({ ...sources, ...data })) writeFileSync(join(dir, n), t);
  copyFileSync(join(ROOT, 'src', 'arch', 'hazard3', 'rtl', 'h3_soc.v'), join(dir, 'h3_soc.v'));
  for (const f of ['h3_uart_tx.v', ...extra]) copyFileSync(join(BOARDS, f), join(dir, f));
  writeFileSync(join(dir, 'h3_program.hex'), programHex(readFileSync(programPath, 'utf8'), basename(programPath)));
  return [...Object.keys(sources), 'h3_soc.v', 'h3_uart_tx.v', ...extra.filter((f) => f.endsWith('.v') && !f.startsWith('tb_') && !f.startsWith('sim_'))];
}

function tool(name) {
  // Icarus answers neither --version nor -V with exit 0 (findSuiteTool's probe): its two programs are taken from the suite's folder
  const suite = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Programs', 'oss-cad-suite') : null;
  if (['iverilog', 'vvp'].includes(name) && suite && existsSync(join(suite, 'bin', `${name}.exe`))) {
    const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
    return { exe: join(suite, 'bin', `${name}.exe`), env: { ...process.env, [pathKey]: [join(suite, 'bin'), join(suite, 'lib'), process.env[pathKey] ?? ''].join(';') } };
  }
  const t = findSuiteTool(name);
  if (!t) throw new Error(`${name} not found (OSS CAD Suite: PATH or %LOCALAPPDATA%\\Programs\\oss-cad-suite)`);
  return t;
}

function run(t, args, cwd, label, { soft = false } = {}) {
  const t0 = Date.now();
  const r = spawnSync(t.exe, args, { cwd, env: t.env, encoding: 'utf8', maxBuffer: 1 << 29 });
  console.log(`  ${label}: exit ${r.status}, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  if (r.status !== 0 && !soft) { console.error((r.stderr || r.stdout || '').slice(-3000)); throw new Error(`${label} failed`); }
  return r;
}

if (cmd === 'hex') {
  const text = programHex(readFileSync(progArg, 'utf8'), basename(progArg));
  if (outArg) writeFileSync(outArg, text); else process.stdout.write(text);
} else if (cmd === 'sim' && argv.includes('--nexys')) {
  // the Nexys A7 top (display, stepping) with Hazard3's RVFI trace port and models of its clock buffers; run mode, then step mode
  const dir = join(WORK, 'sim-nexys');
  const prog = progArg ?? DEFAULT_PROGRAM;
  const files = stage(dir, prog, ['h3_nexys_a7.v', 'h3_sevenseg.v', 'sim_xilinx.v', 'tb_h3_nexys.v']);
  const p = descriptor.language.assemble([{ name: basename(prog), text: readFileSync(prog, 'utf8') }]);
  const e = descriptor.engine.create(p); const pcs = []; let rec;
  while ((rec = e.step()) && pcs.length < 1024) { if (rec.halt) break; pcs.push(rec.pc); }
  writeFileSync(join(dir, 'expect_pcs.hex'), `${pcs.map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('\n')}\n`);
  const steps = Math.min(Number(opt('--steps') ?? 40), pcs.length);
  for (const step of [0, 1]) {
    run(tool('iverilog'), ['-g2012', '-DHAZARD3_RVFI_STANDALONE', `-Ptb_h3_nexys.STEP=${step}`, `-Ptb_h3_nexys.STEPS=${steps}`, '-o', 'tb.vvp',
      '-s', 'tb_h3_nexys', ...files, 'sim_xilinx.v', 'tb_h3_nexys.v'], dir, `iverilog (step ${step})`);
    const r = run(tool('vvp'), ['-n', 'tb.vvp'], dir, `vvp (step ${step})`);
    process.stdout.write(`${r.stdout.split('\n').filter((l) => !/^VCD|^WARNING|\$finish/.test(l)).join('\n')}\n`);
  }
} else if (cmd === 'sim') {
  const dir = join(WORK, 'sim');
  const files = stage(dir, progArg ?? DEFAULT_PROGRAM, ['h3_tangnano9k.v', 'tb_h3_board.v']);
  run(tool('iverilog'), ['-g2012', '-o', 'tb.vvp', '-s', 'tb_h3_board', ...files, 'tb_h3_board.v'], dir, 'iverilog');
  const r = run(tool('vvp'), ['-n', 'tb.vvp'], dir, 'vvp');
  process.stdout.write(r.stdout.split('\n').filter((l) => !/^VCD|^WARNING|\$finish/.test(l)).join('\n'));
} else if (cmd === 'tangnano9k') {
  const dir = join(WORK, 'tangnano9k');
  const files = stage(dir, progArg ?? DEFAULT_PROGRAM, ['h3_tangnano9k.v', 'h3_tangnano9k.cst']);
  const FREQ = 27;
  // the default script (ABC9), else the DS-3b tool's fallback with `abc -lut 4` (this Yosys build fails an assertion in write_xaiger2 on Hazard3)
  let variant = 'default';
  if (run(tool('yosys'), ['-q', '-l', 'synth.log', '-p', yosysScript(files, 'h3_tangnano9k', 'default')], dir, 'yosys synth_gowin (ABC9)', { soft: true }).status !== 0) {
    variant = 'abc-lut4';
    run(tool('yosys'), ['-q', '-l', 'synth.log', '-p', yosysScript(files, 'h3_tangnano9k', 'abc-lut4')], dir, 'yosys synth_gowin with abc -lut 4');
  }
  run(tool('nextpnr-himbaechel'), ['--json', 'out.json', '--write', 'pnr.json', '--device', 'GW1NR-LV9QN88PC6/I5', '--vopt', 'family=GW1N-9C',
    '--vopt', 'cst=h3_tangnano9k.cst', '--freq', String(FREQ), '-l', 'pnr.log'], dir, 'nextpnr-himbaechel');
  run(tool('gowin_pack'), ['-d', 'GW1N-9C', '-o', 'h3_tangnano9k.fs', 'pnr.json'], dir, 'gowin_pack');
  const pnr = readFileSync(join(dir, 'pnr.log'), 'utf8');
  const summary = { board: 'Tang Nano 9K', device: 'GW1NR-LV9QN88PC6/I5', family: 'GW1N-9C', targetMHz: FREQ, synthesis: variant,
    hazard3: { tag: pins.tag, commit: pins.commit }, cells: parseYosysStat(readFileSync(join(dir, 'stat.txt'), 'utf8')),
    utilisation: parseUtilisation(pnr), fmax: parseFmax(pnr), criticalPath: parseCriticalPath(pnr), bitstream: 'h3_tangnano9k.fs' };
  writeFileSync(join(dir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify({ utilisation: summary.utilisation, fmax: summary.fmax, path: summary.criticalPath && { source: summary.criticalPath.source, sink: summary.criticalPath.sink, ns: summary.criticalPath.totalNs } }, null, 1));
  const rep = opt('--reports');
  if (rep) {
    mkdirSync(rep, { recursive: true });
    copyFileSync(join(dir, 'stat.txt'), join(rep, 'tangnano9k-yosys-stat.txt'));
    writeFileSync(join(rep, 'tangnano9k-nextpnr.log'), trimLog(pnr));
    copyFileSync(join(dir, 'summary.json'), join(rep, 'tangnano9k-summary.json'));
  }
} else if (cmd === 'nexys') {
  // openXC7 in WSL (roadmap §7, DS-8 row: the tools from Nix, as the 2026-11-19 blink): Yosys synth_xilinx, nextpnr-himbaechel's Xilinx
  // back end with a chip database of the xc7a100t made by nextpnr's xilinx_gen.py and bbasm (--chipdb, a Linux path), fpga-as
  const dir = join(WORK, 'nexys');
  const files = stage(dir, progArg ?? DEFAULT_PROGRAM, ['h3_nexys_a7.v', 'h3_sevenseg.v', 'h3_nexys_a7.xdc']);
  const div = Number(opt('--div-log2') ?? 1); // Hazard3 does not meet 100 MHz here (65.22 MHz, 2026-11-26)
  const FREQ = 100 / 2 ** div;
  const chipdb = opt('--chipdb') ?? '~/h3-nexys/chipdb-xc7a100t.bin';
  const N = opt('--nextpnr') ?? '/nix/store/5rji762x1wp9ng350qwa5ydi60ln8mmd-nextpnr-1.0.0';
  const Y = opt('--yosys') ?? '/nix/store/8xp00x56zj0nxqk3h334176g2d25jmvd-yosys-0.67';
  const A = opt('--fpga-as') ?? '/nix/store/wbgvzaipwhpm0nq9g28wix3rg268lgw4-fpga-as-0.0.1';
  const wslDir = `/mnt/${dir[0].toLowerCase()}${dir.slice(2).replace(/\\/g, '/')}`;
  const script = `set -e
cd '${wslDir}'
${Y}/bin/yosys -q -l synth.log -p "read_verilog -D HAZARD3_RVFI_STANDALONE -sv ${files.join(' ')}; chparam -set CLK_DIV_LOG2 ${div} h3_nexys_a7; synth_xilinx -flatten -abc9 -arch xc7 -top h3_nexys_a7; write_json out.json; tee -o stat.txt stat"
${N}/bin/nextpnr-himbaechel --device xc7a100tcsg324-1 --chipdb ${chipdb} --json out.json --vopt xdc=h3_nexys_a7.xdc --vopt fasm=h3_nexys_a7.fasm --freq ${FREQ} -l pnr.log > pnr.out 2>&1
${A}/bin/fpga-as --part xc7a100tcsg324-1 --prjxray_db_path ${N}/share/nextpnr/external/prjxray-db/artix7 < h3_nexys_a7.fasm > h3_nexys_a7.bit
ls -la h3_nexys_a7.bit
`;
  writeFileSync(join(dir, 'build.sh'), script.replace(/\r\n/g, '\n'));
  const t0 = Date.now();
  const r = spawnSync('wsl', ['-e', 'bash', '-lc', `bash '${wslDir}/build.sh'`], { encoding: 'utf8', maxBuffer: 1 << 29 });
  console.log(`  openXC7 in WSL: exit ${r.status}, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  if (r.status !== 0) { console.error(`${r.stdout}\n${r.stderr}`.slice(-4000)); process.exit(1); }
  const pnr = readFileSync(join(dir, 'pnr.log'), 'utf8');
  const summary = { board: 'Nexys A7-100T', part: 'xc7a100tcsg324-1', targetMHz: FREQ, clockDivLog2: div, hazard3: { tag: pins.tag, commit: pins.commit },
    cells: parseYosysStat(readFileSync(join(dir, 'stat.txt'), 'utf8')), utilisation: parseUtilisation(pnr), fmax: parseFmax(pnr),
    criticalPath: parseCriticalPath(pnr), bitstream: 'h3_nexys_a7.bit' };
  writeFileSync(join(dir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify({ utilisation: Object.fromEntries(Object.entries(summary.utilisation).filter(([, v]) => v.used)), fmax: summary.fmax,
    path: summary.criticalPath && { source: summary.criticalPath.source, sink: summary.criticalPath.sink, ns: summary.criticalPath.totalNs } }, null, 1));
  const rep = opt('--reports');
  if (rep) {
    mkdirSync(rep, { recursive: true });
    copyFileSync(join(dir, 'stat.txt'), join(rep, 'nexys-a7-yosys-stat.txt'));
    writeFileSync(join(rep, 'nexys-a7-nextpnr.log'), trimLog(pnr));
    copyFileSync(join(dir, 'summary.json'), join(rep, 'nexys-a7-summary.json'));
  }
} else {
  console.error('usage: node tools/hazard3/board-build.mjs hex|sim|tangnano9k|nexys [program.s] [--work dir] [--reports dir] [--div-log2 n]');
  process.exit(2);
}
