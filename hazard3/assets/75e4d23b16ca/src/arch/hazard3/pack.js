// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
export const PACK_FORMAT = 'mavilera-hazard3-pack-1';
export const SOURCES_FORMAT = 'mavilera-hazard3-sources-1';
export const CACHE_NAME = 'mavilera-hazard3-v1';
export const SOC_PATH = 'src/arch/hazard3/rtl/h3_soc.v';
export const PACK_DIR = 'hazard3-rtl/';
export class Hazard3PackError extends Error {
 constructor(code, message) { super(message); this.code = code; }
}
async function openCache() {
 try { return typeof caches === 'undefined' ? null : await caches.open(CACHE_NAME); } catch { return null; }
}
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
const SHA = /^[0-9a-f]{64}$/;
const entryOk = (e) => e && typeof e.file === 'string' && /^[\w.-]+$/.test(e.file) && Number.isInteger(e.bytes) && SHA.test(e.sha256 ?? '');
async function json(url, cache) {
 try {
 const res = await fetch(url, { cache: 'no-store' });
 if (!res.ok) throw new Hazard3PackError('network', `${url}: HTTP ${res.status}`);
 const text = await res.text();
 const value = JSON.parse(text);
 if (cache) await cache.put(url, new Response(text, { headers: { 'content-type': 'application/json' } })).catch(() => {});
 return value;
 } catch (e) {
 const hit = cache && await cache.match(url).catch(() => null);
 if (hit) return hit.json();
 throw e instanceof Hazard3PackError ? e : new Hazard3PackError('network', `${url}: ${e.message}`);
 }
}
export async function probe(base, { keep = [] } = {}) {
 const cache = await openCache();
 const current = await json(new URL('current.json', base).href, cache);
 if (current?.format !== PACK_FORMAT || typeof current.manifest !== 'string') throw new Hazard3PackError('manifest', 'current.json is not a Hazard3 pack pointer');
 const manifestUrl = new URL(current.manifest, base).href;
 const m = await json(manifestUrl, cache);
 if (m?.format !== PACK_FORMAT || !entryOk(m.netlist) || !entryOk(m.sources) || typeof m.top !== 'string' || !Array.isArray(m.keep)) {
 throw new Hazard3PackError('manifest', 'the Hazard3 pack manifest is incomplete');
 }
 const missing = keep.filter((n) => !m.keep.includes(n));
 if (missing.length) throw new Hazard3PackError('manifest', `the Hazard3 netlist does not keep ${missing.join(', ')}: the pack is older than the module`);
 const entry = async (e) => {
 const url = new URL(e.file, manifestUrl).href;
 return { ...e, url, cached: Boolean(cache && await cache.match(url).catch(() => null)) };
 };
 const netlist = await entry(m.netlist); const sources = await entry(m.sources);
 const size = (e) => (e.cached ? 0 : e.transferBytes ?? e.bytes);
 return { version: m.version, manifest: m, netlist, sources, licencesUrl: m.licences ? new URL(m.licences, manifestUrl).href : null,
 toDownload: size(netlist), toDownloadSources: size(sources), cacheAvailable: Boolean(cache) };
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
export async function loadText(entry, { onProgress = () => {} } = {}) {
 const cache = await openCache();
 const hit = cache && await cache.match(entry.url).catch(() => null);
 let buf;
 if (hit) {
 buf = await hit.arrayBuffer();
 const n = entry.transferBytes ?? entry.bytes;
 onProgress({ loaded: n, total: n, done: true, fromCache: true });
 } else {
 let res;
 try { res = await fetch(entry.url); } catch (e) { throw new Hazard3PackError('network', `${entry.file}: ${e.message}`); }
 if (!res.ok) throw new Hazard3PackError('network', `${entry.file}: HTTP ${res.status}`);
 const blob = await readCounted(res, entry.transferBytes ?? entry.bytes, onProgress);
 let stream = blob.stream();
 if (entry.encoding === 'gzip') stream = stream.pipeThrough(new DecompressionStream('gzip'));
 try { buf = await new Response(stream).arrayBuffer(); } catch (e) { throw new Hazard3PackError('integrity', `${entry.file} cannot be decoded (${e.message})`); }
 }
 const digest = hex(await crypto.subtle.digest('SHA-256', buf));
 if (buf.byteLength !== entry.bytes || digest !== entry.sha256) {
 if (hit) await cache.delete(entry.url).catch(() => {});
 throw new Hazard3PackError('integrity', `${entry.file} does not match its manifest (${buf.byteLength} bytes, SHA-256 ${digest.slice(0, 12)}…)`);
 }
 if (!hit && cache) await cache.put(entry.url, new Response(buf, { headers: { 'content-type': 'application/json' } })).catch(() => {});
 return new TextDecoder().decode(buf);
}
export async function loadNetlist(p, options) {
 const netlist = JSON.parse(await loadText(p.netlist, options));
 if (!netlist?.modules?.[p.manifest.top]) throw new Hazard3PackError('manifest', `the Hazard3 netlist has no module ${p.manifest.top}`);
 return netlist;
}
export async function loadSources(p, options) {
 const bundle = JSON.parse(await loadText(p.sources, options));
 if (bundle?.format !== SOURCES_FORMAT || !Array.isArray(bundle.files)) throw new Hazard3PackError('manifest', 'the Hazard3 sources are not a sources bundle');
 for (const f of bundle.files) {
 const d = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(f.text)));
 if (d !== f.sha256) throw new Hazard3PackError('integrity', `${f.path} does not match its SHA-256`);
 }
 return bundle.files;
}
export async function forget() {
 try { return typeof caches !== 'undefined' && await caches.delete(CACHE_NAME); } catch { return false; }
}
