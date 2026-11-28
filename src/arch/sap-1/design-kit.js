// sap-1/design-kit.js -- SAP-1's side of the shell's design workspace (HDL Design Studio DS-4 step 5; contract v16 draft, Descriptor.designs,
// DesignKit): what `DesignFile.load()` resolves to for SAP-1's design (content/sap-1/designs/sap1.json, tools/make-design-sap1.mjs). The shell
// opens, checks, saves and edits a design through these functions and never reads its form; the bus view runs it (design-sap1.js).
//   shipped / migrate / validate / serialise   the design (form 2 only), its check (src/hdl/design.js, plus: a design of another profile is
//             refused, and the nets the runner reads by name must exist: A, B, OUT, PC, IR, MAR, T, bus, the control signals ...);
//   overlay / rebuild   what a link carries (the tables that differ) and an exercise's operations (src/hdl/graph-edit.js) applied first;
//   tables / edit       the control matrix as one editable table (rows: the timing state T one-hot, the opcode, the 12 control signals
//             written asserted = 1, HLT and known); the datapath operations of the datapath editor;
//   graph               the drawing (design-geometry.js over the bus view's own drawing, locked: design-drawing.js; since 2026-11-22), the
//             components and nets, the palette.
// Loaded on demand with src/hdl/ (WS-N-011): nothing here loads with the page.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { validateDesign, serialiseDesign, DESIGN_FORMAT } from '../../hdl/design.js';
import { LIBRARY } from '../../hdl/library.js';
import { emitSystemVerilog } from '../../hdl/emit-sv.js';
import { sourceProblems, lockedTables } from '../../hdl/sources.js';
import { applySourceEdit, isSourceOp, canStartSource, guardGraphOp, pruneSources } from '../../hdl/source-edit.js';
import { sourceCompiler } from '../../hdl/pack/compile.js';
import { applyGraphEdit, isGraphOp, graphStructure } from '../../hdl/graph-edit.js';
import { designGeometry } from '../../hdl/design-geometry.js';
import { PALETTE } from '../../hdl/palette.js';
import { loadDesign, SAP1_NETS } from './design-sap1.js';
import { SAP1_STRINGS } from './strings.js';
import { sap1Geometry, simulatorLayout } from './design-drawing.js';

const BASE = new URL('../../../', import.meta.url);
const copy = (v) => JSON.parse(JSON.stringify(v));
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const D = () => SAP1_STRINGS.design;

/** The design without its tables: what a link cannot carry. */
function structure(design) {
  const { hardware: { tables: _t, ...hw } = {}, ...rest } = design;
  return serialiseDesign({ ...rest, hardware: hw });
}

/** The editable tables: the control matrix of every pattern-rows decoder (SAP-1 has one, `control`). */
function tablesOf(design) {
  const out = [];
  for (const c of design?.hardware?.components ?? []) {
    if (c.type !== 'table_decoder' || c.params?.form !== 'pattern-rows') continue;
    const rows = design.hardware.tables?.[c.params.table];
    if (!Array.isArray(rows)) continue;
    const T = D().tables[c.params.table] ?? {};
    out.push({
      id: c.params.table, title: T.title ?? c.params.table, note: T.note, orientation: 'rows',
      fields: [
        { key: 'used_by', label: D().fields.usedBy, kind: 'text' },
        ...c.params.inputs.map((i) => ({ key: i.name, label: i.name, kind: 'bits', width: i.width, allowX: true })),
        ...c.params.outputs.map((o) => ({ key: o.name, label: o.name, kind: 'bits', width: o.width, allowX: true })),
      ],
      items: rows.map((r, k) => ({ label: String(r.used_by ?? k), cells: Object.fromEntries(Object.entries(r).map(([key, v]) => [key, String(v)])) })),
      canAdd: true, canRemove: true, canMove: true,
      _comp: c,
    });
  }
  return out;
}

const publicTable = ({ _comp, ...t }) => t;

/** The problems of a SAP-1 design: the design check, the profile, and the nets the runner reads. */
export function sap1Problems(design) {
  let problems;
  try { problems = validateDesign(design, LIBRARY); } catch (e) { return [{ severity: 'error', code: 'invalid-design', message: e.message }]; }
  if (design?.profile !== undefined && design.profile !== 'sap1') problems.push({ severity: 'error', code: 'other-processor', message: D().otherProcessor(design.profile) });
  const nets = new Set((design?.hardware?.nets ?? []).map((n) => n.name));
  for (const n of SAP1_NETS) if (!nets.has(n)) problems.push({ severity: 'error', code: 'missing-net', net: n, message: D().missingNet(n) });
  return problems;
}

/**
 * The design kit, once the shipped design is fetched.
 * @param {URL | string} [base] the application root
 */
export async function createKit(base = BASE) {
  const shipped = (await loadDesign('sap1', base)).design;
  // DS-5 step 3: the pack beside the page (not beside a release's assets/<hash>/); nothing is fetched until the student compiles
  const compiler = sourceCompiler(new URL('yosys-wasm/', globalThis.document?.baseURI ?? base));
  return {
    name: (design) => String(design?.hardware?.name ?? design?.name ?? 'design'),
    shipped: async () => copy(shipped),
    migrate(json) {
      if (json?.format !== DESIGN_FORMAT) throw new Error(D().format(String(json?.format)));
      return json;
    },
    validate: (design) => { const p = sap1Problems(design); try { p.push(...sourceProblems(design, LIBRARY)); } catch { /* reported by sap1Problems */ } return p; },
    sources: { can: (design, id) => canStartSource(design, LIBRARY, id), ...compiler }, // DS-5 step 3
    serialise: (design) => serialiseDesign(design),
    rtl: (design) => emitSystemVerilog(design, LIBRARY), // DS-5 step 1: the RTL tab
    overlay(design, from) {
      if (structure(design) !== structure(from)) return null;
      const a = design.hardware.tables ?? {}; const b = from.hardware.tables ?? {};
      const changed = {};
      for (const k of Object.keys(a)) if (serialiseDesign(a[k]) !== serialiseDesign(b[k])) changed[k] = copy(a[k]);
      return { tables: changed };
    },
    rebuild(from, overlay) {
      if (!isPlain(overlay)) throw new Error(D().badOverlay);
      let out = copy(from);
      for (const op of overlay.ops ?? []) {
        if (!isGraphOp(op)) throw new Error(D().badOp(String(op?.type)));
        out = applyGraphEdit(out, op);
      }
      for (const [k, v] of Object.entries(overlay.tables ?? {})) {
        if (!Object.hasOwn(out.hardware.tables ?? {}, k)) throw new Error(D().noTable(k));
        out.hardware.tables[k] = copy(v);
      }
      return out;
    },
    tables: (design) => { const lock = lockedTables(design, LIBRARY); return tablesOf(design).map(publicTable).map((t) => (lock.has(t.id.split('.')[0]) ? { ...t, locked: lock.get(t.id.split('.')[0]) } : t)); },
    isaChoices: () => [],
    edit(design, op) {
      if (!isPlain(op)) throw new Error(D().badOp(String(op)));
      if (isSourceOp(op)) return applySourceEdit(design, op, LIBRARY); // DS-5 step 3
      if (isGraphOp(op)) {
        // a palette entry's tables (the adder-subtracter's) are added only where the design lacks them
        if (op.type === 'add-component' && isPlain(op.tables)) {
          const tables = Object.fromEntries(Object.entries(op.tables).filter(([k]) => !Object.hasOwn(design.hardware?.tables ?? {}, k)));
          return applyGraphEdit(design, { ...op, tables });
        }
        guardGraphOp(design, op); // DS-5 step 3: not the inside of a component that runs its own RTL
        return pruneSources(applyGraphEdit(design, op));
      }
      const out = copy(design);
      const spec = tablesOf(out).find((t) => t.id === op.table);
      if (!spec) throw new Error(D().noTable(String(op.table)));
      const rows = out.hardware.tables[spec.id];
      const at = (v, max) => { if (!Number.isInteger(v) || v < 0 || v > max) throw new Error(D().noRow(String(v))); return v; };
      if (op.type === 'set') {
        const f = spec.fields.find((x) => x.key === op.field);
        if (!f) throw new Error(D().noField(String(op.field)));
        const v = String(op.value ?? '');
        if (f.kind === 'bits' && !new RegExp(`^[01x]{${f.width}}$`).test(v)) throw new Error(D().badBits(f.label, f.width));
        rows[at(op.item, rows.length - 1)][f.key] = v;
      } else if (op.type === 'add') {
        const to = op.at === undefined ? rows.length : at(op.at, rows.length);
        const row = { used_by: '' };
        for (const f of spec.fields) if (f.kind === 'bits') row[f.key] = spec._comp.params.inputs.some((i) => i.name === f.key) ? 'x'.repeat(f.width) : '0'.repeat(f.width);
        rows.splice(to, 0, row);
      } else if (op.type === 'remove') {
        if (rows.length === 1) throw new Error(D().lastRow);
        rows.splice(at(op.item, rows.length - 1), 1);
      } else if (op.type === 'move') {
        const from = at(op.item, rows.length - 1);
        rows.splice(at(op.to, rows.length - 1), 0, ...rows.splice(from, 1));
      } else throw new Error(D().badOp(String(op.type)));
      return out;
    },
    // the datapath editor: SAP-1 is drawn over the bus view's drawing (locked): the units of the shipped design keep its places, the
    // parts inside them are listed but not drawn, and a component of the student's own is drawn by its symbol and may move
    graph(design) {
      const addsub = { key: 'addsub', type: 'alu', label: D().addsub, params: [{ key: 'width', kind: 'width', default: 8, min: 1, max: 64 }],
        fixed: { ctrlWidth: 1, table: 'alu_ops' }, tables: { alu_ops: copy(shipped.hardware.tables.alu_ops) } };
      const drawn = simulatorLayout(design, shipped);
      const drawing = designGeometry(drawn, LIBRARY, { base: sap1Geometry() });
      const locked = Object.keys(drawn.layout.blocks).filter((id) => drawing.elementOf[id] === drawn.layout.blocks[id]);
      return { drawing, structure: graphStructure(design, LIBRARY),
        palette: [...PALETTE.filter((p) => LIBRARY[p.type] && p.type !== 'comparator'), addsub], locked, undrawn: drawn.layout.undrawn };
    },
  };
}
