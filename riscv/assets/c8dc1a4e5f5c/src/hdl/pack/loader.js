// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
export const CACHE_NAME = 'mavilera-yosys-v1';
export const PACK_FORMAT = 'mavilera-yosys-pack-1';
export class PackError extends Error {
 constructor(code, message) { super(message); this.code = code; }
}
async function openCache() {
 try { return typeof caches === 'undefined' ? null : await caches.open(CACHE_NAME); } catch { return null; }
}
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
async function json(url, cache) {
 try {
 const res = await fetch(url, { cache: 'no-store' });
 if (!res.ok) throw new PackError('network', `${url}: HTTP ${res.status}`);
 const text = await res.text();
 const value = JSON.parse(text);
 if (cache) await cache.put(url, new Response(text, { headers: { 'content-type': 'application/json' } })).catch(() => {});
 return value;
 } catch (e) {
 const hit = cache && await cache.match(url).catch(() => null);
 if (hit) return hit.json();
 throw e instanceof PackError ? e : new PackError('network', `${url}: ${e.message}`);
 }
}
export async function probe(base) {
 const cache = await openCache();
 const current = await json(new URL('current.json', base).href, cache);
 if (current?.format !== PACK_FORMAT || typeof current.manifest !== 'string') throw new PackError('manifest', 'current.json is not a Yosys pack pointer');
 const manifestUrl = new URL(current.manifest, base).href;
 const m = await json(manifestUrl, cache);
 const c = m?.core;
 if (m?.format !== PACK_FORMAT || !c || typeof c.file !== 'string' || !Number.isInteger(c.bytes) || !/^[0-9a-f]{64}$/.test(c.sha256 ?? '')) {
 throw new PackError('manifest', 'the Yosys pack manifest is incomplete');
 }
 const core = { ...c, url: new URL(c.file, manifestUrl).href };
 core.cached = Boolean(cache && await cache.match(core.url).catch(() => null));
 const transfer = core.transferBytes ?? core.bytes;
 return { version: m.version, yosys: m.yosys ?? null, core, licencesUrl: m.licences ? new URL(m.licences, manifestUrl).href : null,
 toDownload: core.cached ? 0 : transfer, cacheAvailable: Boolean(cache) };
}
async function readCounted(res, total, onProgress) {
 const reader = res.body.getReader();
 const chunks = [];
 let loaded = 0, last = -Infinity;
 onProgress({ loaded, total, done: false });
 for (;;) {
 const { done, value } = await reader.read();
 if (done) break;
 chunks.push(value); loaded += value.byteLength;
 const now = performance.now();
 if (now - last > 100) { last = now; onProgress({ loaded, total, done: false }); }
 }
 onProgress({ loaded, total, done: true });
 return new Blob(chunks);
}
export async function loadCore(core, { onProgress = () => {} } = {}) {
 const cache = await openCache();
 const hit = cache && await cache.match(core.url).catch(() => null);
 let buf;
 if (hit) {
 buf = await hit.arrayBuffer();
 const n = core.transferBytes ?? core.bytes;
 onProgress({ loaded: n, total: n, done: true, fromCache: true });
 } else {
 let res;
 try { res = await fetch(core.url); } catch (e) { throw new PackError('network', `${core.file}: ${e.message}`); }
 if (!res.ok) throw new PackError('network', `${core.file}: HTTP ${res.status}`);
 const blob = await readCounted(res, core.transferBytes ?? core.bytes, onProgress);
 let stream = blob.stream();
 if (core.encoding === 'gzip') stream = stream.pipeThrough(new DecompressionStream('gzip'));
 try { buf = await new Response(stream).arrayBuffer(); } catch (e) { throw new PackError('integrity', `${core.file} cannot be decoded (${e.message})`); }
 }
 const digest = hex(await crypto.subtle.digest('SHA-256', buf));
 if (buf.byteLength !== core.bytes || digest !== core.sha256) {
 if (hit) await cache.delete(core.url).catch(() => {});
 throw new PackError('integrity', `${core.file} does not match its manifest (${buf.byteLength} bytes, SHA-256 ${digest.slice(0, 12)}…)`);
 }
 const module = await WebAssembly.compile(buf);
 if (!hit && cache) await cache.put(core.url, new Response(buf, { headers: { 'content-type': 'application/wasm' } })).catch(() => {});
 return module;
}
export async function forget() {
 try { return typeof caches !== 'undefined' && await caches.delete(CACHE_NAME); } catch { return false; }
}
