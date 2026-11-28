// design-files-helpers.mjs -- the one way the tests read a shipped design file from the repository (DS-3b step 0): the file of each design
// entry as the application names it (MULTI_DESIGN_FILES, PIPE_DESIGN_FILES), read with the application's own reader
// (fetchDesignFile of src/hdl/design-overlay.js) over the file system, so that a design shipped as an overlay (riscv-multi-m,
// riscv-pipe-m) is derived from its base design here exactly as it is in the browser. It holds no test.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fetchDesignFile } from '../src/hdl/design-overlay.js';
import { serialiseDesign } from '../src/hdl/design.js';
import { MULTI_DESIGN_FILES } from '../src/arch/riscv/design-multi.js';
import { PIPE_DESIGN_FILES } from '../src/arch/riscv/design-pipe.js';

/** The repository root as a directory URL (the application root of the loaders). */
export const ROOT_URL = new URL('..', import.meta.url);
/** A `fetch` that answers from the repository's files. */
export const fsFetch = async (u) => {
  let text;
  try { text = readFileSync(fileURLToPath(u), 'utf8'); } catch { return { ok: false, status: 404, json: async () => { throw new Error('not found'); } }; }
  return { ok: true, status: 200, json: async () => JSON.parse(text) };
};
/** The shipped file of a multicycle or pipelined design entry ('riscv-multi', 'riscv-multi-m', 'riscv-pipe', 'riscv-pipe-m'): a design or an overlay. */
export const designFileOf = (id) => {
  const file = MULTI_DESIGN_FILES[id] ?? PIPE_DESIGN_FILES[id];
  if (!file) throw new Error(`${id}: not a multicycle or pipelined design entry`);
  return file;
};
/** The full design of an entry, derived from its file(s). */
export const shippedDesign = (id) => fetchDesignFile(designFileOf(id), ROOT_URL, fsFetch);
/** The text of that design as serialiseDesign writes it (the bytes the full design file had, before the M designs became overlays). */
export const shippedDesignText = async (id) => serialiseDesign(await shippedDesign(id));
