// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
const W = (def = 32) => ({ key: 'width', kind: 'width', default: def, min: 1, max: 64 });
export const PALETTE = Object.freeze([
 { type: 'mux', params: [W(), { key: 'inputs', kind: 'count', default: 2, min: 2, max: 9 }] },
 { type: 'register', params: [W(), { key: 'enable', kind: 'flag', default: false }, { key: 'clear', kind: 'flag', default: false }] },
 { type: 'adder', params: [W()] },
 { type: 'constant', params: [W(), { key: 'value', kind: 'int', default: 0 }] },
 { type: 'gate', params: [{ key: 'op', kind: 'choice', default: 'and', choices: ['and', 'or', 'xor', 'nand', 'nor', 'xnor', 'not'] },
 { key: 'inputs', kind: 'count', default: 2, min: 1, max: 8 }, W(1)] },
 { type: 'slice', params: [{ key: 'inWidth', kind: 'width', default: 32, min: 1, max: 64 }, { key: 'lsb', kind: 'count', default: 0, min: 0, max: 63 }, W(1)] },
 { type: 'comparator', params: [W(), { key: 'op', kind: 'choice', default: 'eq', choices: ['eq', 'ne', 'lt', 'ltu', 'ge', 'geu'] }] },
 { type: 'extend', params: [{ key: 'inWidth', kind: 'width', default: 4, min: 1, max: 64 }, { key: 'outWidth', kind: 'width', default: 8, min: 1, max: 64 }] },
 { type: 'bus', params: [W(8), { key: 'inputs', kind: 'count', default: 2, min: 1, max: 8 }] },
]);
