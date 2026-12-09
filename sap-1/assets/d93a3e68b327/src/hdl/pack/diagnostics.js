// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
const LOCATED = /^(?<file>[^\s:][^:]*?):(?<line>\d+): (?<kind>ERROR|Warning):\s?(?<msg>.*)$/;
const PLAIN = /^(?<kind>ERROR|Warning):\s?(?<msg>.*)$/;
const IN_PROCESS = /\$(?<file>[^$:]+\.s?v):(?<line>\d+)\$proc\$/;
const plainNames = (s) => s.replace(/`\\([^']*)'/g, '`$1\'').replace(/\.\\/g, '.');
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
function tokenColumn(message, source, lineNo) {
 if (typeof source !== 'string') return null;
 const tok = /unexpected '([^']+)'/.exec(message)?.[1];
 if (!tok) return null;
 const text = source.split(/\r?\n/)[lineNo - 1];
 if (text === undefined) return null;
 const at = text.indexOf(tok);
 return at >= 0 && text.indexOf(tok, at + 1) < 0 ? at + 1 : null;
}
