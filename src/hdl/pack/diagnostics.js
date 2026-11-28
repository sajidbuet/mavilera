// diagnostics.js -- Yosys's messages as diagnostics the RTL editor can mark (HDL Design Studio DS-5 step 2): {severity, file,
// line, column, message}. The forms read are those the own WebAssembly build of Yosys 0.71 writes for the elaboration script
// (collected for seeded faults on 2026-11-23, test/hdl-pack-diagnostics.test.mjs):
//   m.sv:2: ERROR: syntax error, unexpected ';'                       a file and a line
//   m.sv:3: ERROR:Identifier `\bb' is implicitly declared and …       (no space after the colon)
//   m.sv:2: Warning: Identifier `\b' is implicitly declared.         a warning
//   ERROR: Module `\sub' referenced in module `\m' in cell `\u' …     no place
//   ERROR: Latch inferred for signal `\m.\y' from always_comb process `\m.$m.sv:2$proc$1'.   the place inside a process name
// Yosys gives no column. A column is given only for a syntax error whose unexpected token (a quoted character or word) occurs
// exactly once on its line; otherwise `column` is null. Yosys's escaped names (`\b') are shown without the backslash.
// No DOM, no Node-only API.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

const LOCATED = /^(?<file>[^\s:][^:]*?):(?<line>\d+): (?<kind>ERROR|Warning):\s?(?<msg>.*)$/;
const PLAIN = /^(?<kind>ERROR|Warning):\s?(?<msg>.*)$/;
const IN_PROCESS = /\$(?<file>[^$:]+\.s?v):(?<line>\d+)\$proc\$/;

/** Yosys's `\name` written as `name` (escaped identifiers keep their text). */
const plainNames = (s) => s.replace(/`\\([^']*)'/g, '`$1\'').replace(/\.\\/g, '.');

/**
 * @param {string} text Yosys's stderr and stdout together
 * @param {{sources?: Record<string, string>}} [o] the source files by name: a syntax error's column is looked for in them
 * @returns {{severity: 'error' | 'warning', file: string | null, line: number | null, column: number | null, message: string}[]}
 */
export function parseYosysMessages(text, { sources = {} } = {}) {
  const out = [];
  const seen = new Set();
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    let m = LOCATED.exec(line);
    let d = null;
    if (m) {
      const { file, kind, msg } = m.groups;
      d = { severity: kind === 'ERROR' ? 'error' : 'warning', file, line: Number(m.groups.line), column: null, message: plainNames(msg.trim()) };
    } else if ((m = PLAIN.exec(line))) {
      const { kind, msg } = m.groups;
      const at = IN_PROCESS.exec(msg);
      d = { severity: kind === 'ERROR' ? 'error' : 'warning', file: at?.groups.file ?? null, line: at ? Number(at.groups.line) : null, column: null,
        message: plainNames(msg.trim()).replace(/\$[^$\s']+\.s?v:\d+\$proc\$\d+/g, 'process') };
    }
    if (!d) continue;
    if (d.file && d.line && /syntax error, unexpected/.test(d.message)) d.column = tokenColumn(d.message, sources[d.file], d.line);
    const key = `${d.severity}|${d.file}|${d.line}|${d.message}`;
    if (!seen.has(key)) { seen.add(key); out.push(d); }
  }
  return out;
}

/** The 1-based column of the unexpected token of a syntax error, when it occurs exactly once on the line; else null. */
function tokenColumn(message, source, lineNo) {
  if (typeof source !== 'string') return null;
  const tok = /unexpected '([^']+)'/.exec(message)?.[1];
  if (!tok) return null;
  const text = source.split(/\r?\n/)[lineNo - 1];
  if (text === undefined) return null;
  const at = text.indexOf(tok);
  return at >= 0 && text.indexOf(tok, at + 1) < 0 ? at + 1 : null;
}
