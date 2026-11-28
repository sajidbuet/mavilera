// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { RISCV_STRINGS } from './strings.js';
const F = RISCV_STRINGS.design.fsm;
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export function fsmOf(design) {
 const hw = design?.hardware;
 if (!isPlain(hw) || !Array.isArray(hw.components) || !isPlain(hw.tables)) return null;
 for (const c of hw.components) {
 const p = c?.params;
 if (c?.type !== 'table_decoder' || !isPlain(p) || p.form !== 'next-state' || typeof p.table !== 'string' || typeof p.states !== 'string') continue;
 const next = hw.tables[p.table];
 const moore = hw.tables[p.states];
 if (!isPlain(next) || !Array.isArray(next.classes) || !Array.isArray(next.transitions) || typeof next.default !== 'string') continue;
 if (!isPlain(moore) || !Array.isArray(moore.columns)) continue;
 const m = hw.components.find((x) => x?.type === 'table_decoder' && x.params?.form === 'state-columns' && x.params.table === p.states);
 return { mooreId: p.states, nextId: p.table, moore, next, outputs: Array.isArray(m?.params?.outputs) ? m.params.outputs.map((o) => o.name) : [] };
 }
 return null;
}
const named = (c) => typeof c?.state === 'string' && c.state !== '';
function labelOf(on) {
 if (on === 'other') return 'other';
 if (Array.isArray(on)) return on.join(', ');
 return '';
}
export function nextState(next, from, cls) {
 const rows = next.transitions.map((r, k) => [r, k]).filter(([r]) => r?.from === from);
 const specific = rows.find(([r]) => r.on === null || (Array.isArray(r.on) && cls !== '' && r.on.includes(cls)));
 if (specific) return { to: specific[0].to, row: specific[1] };
 const other = rows.find(([r]) => r.on === 'other');
 if (other) return { to: other[0].to, row: other[1] };
 return { to: next.default, row: -1 };
}
export function fsmSpec(design) {
 const f = fsmOf(design);
 if (!f) return null;
 const cols = f.moore.columns.filter(named);
 const ids = new Set(cols.map((c) => c.state));
 const pairs = new Map();
 for (const r of f.next.transitions) {
 if (!ids.has(r?.from) || !ids.has(r?.to)) continue;
 const key = `${r.from}\u0000${r.to}`;
 const labels = pairs.get(key)?.labels ?? [];
 const l = labelOf(r.on);
 if (l && !labels.includes(l)) labels.push(l);
 pairs.set(key, { from: r.from, to: r.to, labels });
 }
 const signals = f.outputs.length ? f.outputs : [...new Set(cols.flatMap((c) => Object.keys(c.values ?? {})))];
 return {
 states: cols.map((c) => ({ id: c.state, code: c.code })),
 table: { signals, columns: cols.map((c) => ({ state: c.state, values: isPlain(c.values) ? c.values : {} })) },
 arcs: [...pairs.values()].map((a) => ({ from: a.from, to: a.to, label: a.labels.join(', ') })),
 reset: cols.find((c) => c.code === 0)?.state ?? null,
 };
}
export function fsmProblems(design) {
 const f = fsmOf(design);
 if (!f) return [];
 const out = [];
 const cols = f.moore.columns;
 const where = (name) => { const k = cols.findIndex((c) => c?.state === name); return k < 0 ? {} : { table: f.mooreId, column: k, field: 'state' }; };
 for (const name of ['FETCH', 'DECODE']) {
 if (!cols.some((c) => c?.state === name)) out.push({ severity: 'error', code: 'fsm-no-state', table: f.mooreId, message: F.noState(name) });
 }
 const fetch = cols.findIndex((c) => c?.state === 'FETCH');
 if (fetch >= 0 && cols[fetch].code !== 0) out.push({ severity: 'error', code: 'fsm-fetch-code', table: f.mooreId, column: fetch, field: 'code', message: F.fetchCode(cols[fetch].code) });
 const reset = cols.find((c) => c?.code === 0 && named(c))?.state;
 if (!reset) return out;
 const classes = ['', ...f.next.classes.filter((c) => typeof c?.class === 'string').map((c) => c.class)];
 const seen = new Set();
 const queue = classes.map((c) => [reset, c]);
 const byState = new Map();
 while (queue.length) {
 const [s, c] = queue.pop();
 const key = `${s}\u0000${c}`;
 if (seen.has(key)) continue;
 seen.add(key);
 const n = nextState(f.next, s, c);
 if (n.row < 0) byState.set(s, [...new Set([...(byState.get(s) ?? []), c])]);
 if (named(cols.find((x) => x?.state === n.to) ?? {})) queue.push([n.to, c]);
 }
 const reached = new Set([...seen].map((k) => k.split('\u0000')[0]));
 cols.forEach((c, k) => {
 if (named(c) && !reached.has(c.state)) out.push({ severity: 'warning', code: 'state-unreachable', table: f.mooreId, column: k, field: 'state', message: F.unreachable(c.state, reset) });
 });
 for (const [s, cs] of byState) {
 const k = f.next.transitions.findIndex((r) => r?.from === s);
 out.push({ severity: 'warning', code: 'no-next-state', ...(k >= 0 ? { table: f.nextId, row: k } : where(s)),
 message: F.noNext(s, cs.map((c) => c || F.noClass), f.next.default, k < 0) });
 }
 return out;
}
