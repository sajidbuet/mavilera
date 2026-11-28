// design-exercise.js -- the design part of an exercise file (Design Studio DS-2 step 5; DS-4 step 6 for `ops` and `incomplete`; contract v16
// draft): the design the student starts from and the check programs of "Check design". Shared by the exercise parsers of the architectures
// with designs (src/core/exercise.js for RISC-V, src/arch/sap-1/exercise.js), so it imports nothing.
//   design: {base, incomplete?, ops?, tables?, isa?, sources?}   base: the id of a design file of the architecture (Descriptor.designs); ops:
//           datapath operations (src/hdl/graph-edit.js) applied to the base first; tables, isa: what differs from it then; incomplete: true when
//           the starting design has errors by intent (parts to be built; it is opened all the same and runs once they are mended); sources
//           (DS-5 step 5): the RTL of the components that start source-authoritative, {component: {text}} (compiled once opened)
//   checks: [{name, source, limit?}]   assembly programs; limit: instructions at most (default 20 000)
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

/** The design and the check programs of a design exercise: {design: null | {base, incomplete?, ops?, tables?, isa?}, checks: [{name, source, limit}]}. */
export function parseDesignPart(o, fail) {
  if (o.design === undefined) {
    if (o.checks !== undefined) fail('the exercise has checks but no design to check them on (no "design")');
    return { design: null, checks: [] };
  }
  const d = o.design;
  if (!d || typeof d !== 'object' || Array.isArray(d)) fail('"design" must be an object: {base, tables, isa}');
  if (typeof d.base !== 'string' || !/^[A-Za-z][\w-]{0,63}$/.test(d.base)) fail('"design" needs "base", the id of a design file');
  if (d.tables !== undefined && (!d.tables || typeof d.tables !== 'object' || Array.isArray(d.tables))) fail('"design": the tables must be an object');
  if (d.isa !== undefined && !(Array.isArray(d.isa) && d.isa.every((m) => typeof m === 'string'))) fail('"design": the instruction set must be a list of mnemonics');
  if (d.ops !== undefined && !(Array.isArray(d.ops) && d.ops.every((x) => x && typeof x === 'object' && !Array.isArray(x) && typeof x.type === 'string'))) fail('"design": the operations must be a list of {type, ...}');
  if (d.incomplete !== undefined && d.incomplete !== true) fail('"design": incomplete is true or absent');
  // DS-5 step 5: the RTL of source-authoritative components the exercise starts with ({component: {text}})
  const plain = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (d.sources !== undefined && !(plain(d.sources) && Object.values(d.sources).every((s) => plain(s) && typeof s.text === 'string'))) fail('"design": the sources must be an object of {text} records by component');
  if (o.lang !== undefined && o.lang !== 'asm') fail('a design exercise takes assembly programs only');
  if (o.checks !== undefined && !Array.isArray(o.checks)) fail('"checks" must be a list of {name, source}');
  const checks = (o.checks ?? []).map((c, i) => {
    if (!c || typeof c !== 'object' || typeof c.source !== 'string' || !c.source.trim()) fail(`check ${i + 1} needs a "source", an assembly program`);
    if (c.limit !== undefined && !(Number.isInteger(c.limit) && c.limit > 0)) fail(`check ${i + 1}: the limit must be a whole number above 0`);
    return { name: String(c.name ?? `Check ${i + 1}`), source: c.source, limit: c.limit ?? 20_000 };
  });
  return { design: { base: d.base, ...(d.incomplete ? { incomplete: true } : {}), ...(d.ops !== undefined ? { ops: d.ops.map((x) => ({ ...x })) } : {}),
    ...(d.tables !== undefined ? { tables: d.tables } : {}), ...(d.isa !== undefined ? { isa: [...d.isa] } : {}),
    ...(d.sources !== undefined ? { sources: Object.fromEntries(Object.entries(d.sources).map(([k, s]) => [k, { text: s.text }])) } : {}) }, checks };
}
