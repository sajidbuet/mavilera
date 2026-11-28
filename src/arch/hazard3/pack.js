// pack.js -- the Hazard3 pack as a cached download (HDL Design Studio DS-7, roadmap §9.9; decisions F3 and F11 of 2026-11-26): the
// pinned Hazard3 sources with the system h3_soc.v, and the netlist elaborated from them (tools/hazard3/stage.mjs), hosted beside the
// module, loaded when the module needs them and counted apart from its size limit. The module runs the netlist without the Yosys pack;
// the sources are for reading and for compiling a changed copy. Written after src/hdl/pack/loader.js (the Yosys pack), which it does
// not import: that loader compiles WebAssembly, this one decodes JSON.
//
// The site serves `hazard3-rtl/current.json` -> `<version>/manifest.json` -> the content-named files:
//   current.json   {format: 'mavilera-hazard3-pack-1', manifest: '<version>/manifest.json'}
//   manifest.json  {format, version, hazard3: {repository, tag, commit, licence}, soc: {path, sha256}, top, keep: string[],
//                   yosys: {tag, commit, core}, netlist: Entry, sources: Entry, licences}
//   Entry          {file, bytes, sha256, encoding: 'gzip', transferBytes}; bytes and sha256 of the decoded file
// current.json and the manifest are fetched from the network when online and kept in the cache for offline use; a file is taken from
// the cache when present (its name changes with its content). A download is decoded and checked against the manifest before it is
// stored or used: a file that fails the check is never stored. Without the Cache API everything works for the session.
// No DOM; runs on the page, in a Worker and under Node (no Cache API there).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

export const PACK_FORMAT = 'mavilera-hazard3-pack-1';
export const SOURCES_FORMAT = 'mavilera-hazard3-sources-1';
export const CACHE_NAME = 'mavilera-hazard3-v1';
/** The system's source in the repository (the pack's copy is checked against it by the release and the tests). */
export const SOC_PATH = 'src/arch/hazard3/rtl/h3_soc.v';
/** Where the pack is, relative to the module's page. */
export const PACK_DIR = 'hazard3-rtl/';

export class Hazard3PackError extends Error {
  /** @param {'network' | 'integrity' | 'manifest'} code */
  constructor(code, message) { super(message); this.code = code; }
}

async function openCache() {
  try { return typeof caches === 'undefined' ? null : await caches.open(CACHE_NAME); } catch { return null; }
}

const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
const SHA = /^[0-9a-f]{64}$/;
const entryOk = (e) => e && typeof e.file === 'string' && /^[\w.-]+$/.test(e.file) && Number.isInteger(e.bytes) && SHA.test(e.sha256 ?? '');

/** JSON from the network (kept for offline use), else from the cache. */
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

/**
 * The current pack: {version, manifest, netlist: Entry & {url, cached}, sources: Entry & {url, cached}, licencesUrl, toDownload,
 * cacheAvailable}. `base` is the folder that holds current.json (an absolute URL). `keep`: nets the caller reads; a pack whose
 * netlist does not keep every one of them is refused ('manifest': staged for an older module).
 */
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

/** Reads a response body to the end, reporting {loaded, total, done} at most every 100 ms (always the first and the last). */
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

/**
 * One file of the pack as text: from the cache, or downloaded, decoded and checked against its entry, then stored. Throws
 * Hazard3PackError 'network' or 'integrity'; a file that fails the check is neither stored nor returned.
 */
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
    if (hit) await cache.delete(entry.url).catch(() => {}); // a damaged cached copy is dropped; the next load downloads again
    throw new Hazard3PackError('integrity', `${entry.file} does not match its manifest (${buf.byteLength} bytes, SHA-256 ${digest.slice(0, 12)}…)`);
  }
  if (!hit && cache) await cache.put(entry.url, new Response(buf, { headers: { 'content-type': 'application/json' } })).catch(() => {});
  return new TextDecoder().decode(buf);
}

/** The netlist (parsed Yosys JSON) of a probe; its top module must be the manifest's. */
export async function loadNetlist(p, options) {
  const netlist = JSON.parse(await loadText(p.netlist, options));
  if (!netlist?.modules?.[p.manifest.top]) throw new Hazard3PackError('manifest', `the Hazard3 netlist has no module ${p.manifest.top}`);
  return netlist;
}

/** The sources of a probe: [{name, path, origin: 'hazard3' | 'mavilera', sha256, text}], each checked against its own SHA-256. */
export async function loadSources(p, options) {
  const bundle = JSON.parse(await loadText(p.sources, options));
  if (bundle?.format !== SOURCES_FORMAT || !Array.isArray(bundle.files)) throw new Hazard3PackError('manifest', 'the Hazard3 sources are not a sources bundle');
  for (const f of bundle.files) {
    const d = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(f.text)));
    if (d !== f.sha256) throw new Hazard3PackError('integrity', `${f.path} does not match its SHA-256`);
  }
  return bundle.files;
}

/** Removes every cached file of the pack; true when there was a cache to remove. */
export async function forget() {
  try { return typeof caches !== 'undefined' && await caches.delete(CACHE_NAME); } catch { return false; }
}
