// loadmap.js -- the LOAD_MAP item of an RP2350 IMAGE_DEF block (P1-H3, ADR-0013 §7): reading it, and the checks the strict validator
// makes on it. A packaged binary is stored in the flash and copied into the SRAM by the bootrom, which then enters the image
// [RP-001 §5.1.10 p.331; §5.9.3.2 p.384; §5.10.3 p.393]. Layout (pico-sdk boot/picobin.h `picobin_load_map`): the item's first word
// holds the type 0x06 in bits 7:0, the item's size in words in bits 15:8, the number of entries in bits 30:24 and, in bit 31, 1 for
// an absolute map; each entry is three words: storage address, runtime address and size. In an absolute map the storage address is
// absolute and the third word is the END of the runtime region; in a relative map the storage address is relative to the address of
// the item and the third word is the region's size in bytes. Pure: no DOM. The simulator's own code (C4).
// What is NOT modelled (no board yet): the bootrom's treatment of an entry whose storage address is zero, and of an erratum other
// than RP2350-E25 (sizes that are not multiples of 4 are refused here, as ADR-0013 says).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

export const LOAD_MAP_ITEM = 0x06;
export const SRAM_LO = 0x20000000;
export const SRAM_HI = 0x20082000;

/**
 * Read one LOAD_MAP item at `at` (`word(a)` gives the word at a, or null): `{absolute, entries: [{storage, runtime, size}]}` with
 * each entry already in bytes (the absolute form's end turned into a size), or null when the item is not well formed.
 */
export function parseLoadMap(word, at) {
  const head = word(at);
  if (head === null || (head & 0xff) !== LOAD_MAP_ITEM) return null;
  const words = (head >>> 8) & 0xff, count = (head >>> 24) & 0x7f, absolute = (head >>> 31) === 1;
  if (count === 0 || words !== 1 + 3 * count) return null;
  const entries = [];
  for (let i = 0; i < count; i++) {
    const a = at + 4 + 12 * i, s = word(a), r = word(a + 4), z = word(a + 8);
    if (s === null || r === null || z === null) return null;
    entries.push(absolute
      ? { storage: s, runtime: r, size: (z - r) | 0 }
      : { storage: (at + (s | 0)) >>> 0, runtime: r, size: z });
  }
  return { absolute, entries };
}

/**
 * The validator's checks on a parsed map. `stored(lo, hi)` says whether the file supplies every byte of [lo, hi).
 * @returns {{code: string, address: number} | null} the first refusal, or null
 */
export function checkLoadMap(map, stored) {
  for (const e of map.entries) {
    if (e.size <= 0 || (e.size & 3) || (e.runtime & 3) || (e.storage & 3)) return { code: 'loadMapSize', address: e.runtime };
    if (e.runtime < SRAM_LO || e.runtime + e.size > SRAM_HI) return { code: 'loadMapRuntime', address: e.runtime };
    if (!stored(e.storage, e.storage + e.size)) return { code: 'loadMapStorage', address: e.storage };
  }
  return null;
}

/** Whether `a` lies inside a runtime range of the map. */
export const inRuntime = (map, a) => map.entries.some((e) => a >= e.runtime && a < e.runtime + e.size);
