// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
export const LOAD_MAP_ITEM = 0x06;
export const SRAM_LO = 0x20000000;
export const SRAM_HI = 0x20082000;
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
export function checkLoadMap(map, stored) {
 for (const e of map.entries) {
 if (e.size <= 0 || (e.size & 3) || (e.runtime & 3) || (e.storage & 3)) return { code: 'loadMapSize', address: e.runtime };
 if (e.runtime < SRAM_LO || e.runtime + e.size > SRAM_HI) return { code: 'loadMapRuntime', address: e.runtime };
 if (!stored(e.storage, e.storage + e.size)) return { code: 'loadMapStorage', address: e.storage };
 }
 return null;
}
export const inRuntime = (map, a) => map.entries.some((e) => a >= e.runtime && a < e.runtime + e.size);
