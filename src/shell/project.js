// project.js -- a project: several named source files of one architecture, one of them the entry, with the tabs
// open in the editor (pico2 P1-F1, docs/architecture/pico2-p1f1-projects.md; research decisions D27, D31). A program
// of one file is a project of one file, so the shell has one model. Pure functions: every change returns a new
// project and leaves its argument untouched; names are flat (no folders) and checked here, so the store, zip import
// and share links all rely on the same rules.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

export const PROJECT_VERSION = 1;
/** A file name: flat, 1-64 characters, letters, digits, '_', '.', '-', not starting with '.' or '-'. */
export const FILE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/;
/** Q7 (D31): what a project may hold, so that zip import and the store are bounded. */
export const LIMITS = Object.freeze({ files: 64, bytes: 2 * 1024 * 1024, projectName: 64 });

export class ProjectError extends Error {
  /** @param {string} code 'name' | 'extension' | 'exists' | 'missing' | 'last' | 'limit' | 'format'  @param {object} data */
  constructor(code, message, data = {}) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

const enc = new TextEncoder();
const extOf = (name) => (name.includes('.') ? name.slice(name.lastIndexOf('.')).toLowerCase() : '');
const stemOf = (name) => (name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name);

/** The bytes of all file texts in UTF-8. */
export const projectBytes = (p) => p.files.reduce((n, f) => n + enc.encode(f.text).length, 0);

/**
 * Throws ProjectError if `name` is not a valid file name or its extension is not one of `extensions` (lower case, with
 * the dot; none given: any). v12 draft (pico2 P1-B2): an entry without a leading dot is a whole file name allowed as well (the view
 * companion's fixed name, `circuit.json`).
 */
export function checkName(name, extensions) {
  if (typeof name !== 'string' || !FILE_NAME.test(name)) throw new ProjectError('name', `not a valid file name: ${JSON.stringify(String(name))}`, { name });
  if (extensions?.length && !extensions.includes(extOf(name)) && !extensions.includes(name.toLowerCase())) {
    throw new ProjectError('extension', `${name}: only ${extensions.join(', ')} files`, { name, extensions });
  }
  return name;
}

function checkLimits(p) {
  if (p.files.length > LIMITS.files) throw new ProjectError('limit', `more than ${LIMITS.files} files`, { limit: 'files' });
  if (projectBytes(p) > LIMITS.bytes) throw new ProjectError('limit', `more than ${LIMITS.bytes / 1024 / 1024} MiB of text`, { limit: 'bytes' });
  return p;
}

/**
 * A new project. `files`: [{name, text}] (at least one); `entry` defaults to the first file. `module` is the
 * architecture id; `extensions` (optional) restricts the file names.
 */
export function createProject({ id, module, name = 'Project', files, entry, extensions, compiler, options, now = Date.now() }) {
  if (!Array.isArray(files) || files.length === 0) throw new ProjectError('missing', 'a project needs at least one file');
  const seen = new Set();
  const list = files.map((f) => {
    checkName(f.name, extensions);
    if (seen.has(f.name)) throw new ProjectError('exists', `two files named ${f.name}`, { name: f.name });
    seen.add(f.name);
    return { name: f.name, text: typeof f.text === 'string' ? f.text : '' };
  });
  const first = list[0].name;
  const e = entry ?? first;
  if (!seen.has(e)) throw new ProjectError('missing', `the entry ${e} is not a file of the project`, { name: e });
  return checkLimits({
    v: PROJECT_VERSION, id: id ?? newId(), module, name: projectName(name), files: list, entry: e,
    open: [e], active: e, created: now, modified: now, ...(COMPILER.test(compiler ?? '') ? { compiler } : {}),
    ...(cleanOptions(options) ? { options: cleanOptions(options) } : {}),
  });
}

// v13 (pico2 P1-R4, research D58): the project's build options ({id: value}, e.g. {stdio: 'usb'}), chosen in the
// Project menu from the compiler's `projectOptions` and passed to its build; ids and values are short words. Unknown or
// malformed entries are dropped (a project from a link or a .zip is never trusted beyond that); none: no field.
const OPTION_ID = /^[a-z][A-Za-z0-9]{0,31}$/, OPTION_VALUE = /^[a-z][a-z0-9_-]{0,31}$/;
export const MAX_OPTIONS = 8;
function cleanOptions(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const e = Object.entries(o).filter(([k, v]) => OPTION_ID.test(k) && typeof v === 'string' && OPTION_VALUE.test(v)).slice(0, MAX_OPTIONS);
  return e.length ? Object.fromEntries(e) : null;
}

/** The project with build option `id` set to `value` (null: back to the compiler's default, the entry removed). */
export function setOption(p, id, value, now) {
  if (!OPTION_ID.test(id)) throw new ProjectError('name', `not an option id: ${id}`);
  if (value !== null && !OPTION_VALUE.test(value)) throw new ProjectError('name', `not an option value: ${value}`);
  const { options: old, ...rest } = p;
  const cur = { ...(old ?? {}) };
  if (value === null) delete cur[id];
  else {
    if (!(id in cur) && Object.keys(cur).length >= MAX_OPTIONS) throw new ProjectError('limit', `more than ${MAX_OPTIONS} options`, { limit: 'options' });
    cur[id] = value;
  }
  const next = cleanOptions(cur);
  return touch(next ? { ...rest, options: next } : rest, {}, now);
}

/** The project's build options with each `projectOptions` entry's default where the project has none: {id: value}. */
export function optionValues(p, projectOptions = []) {
  return Object.fromEntries(projectOptions.map((o) => {
    const v = p?.options?.[o.id];
    return [o.id, o.values.some((x) => x.id === v) ? v : o.default];
  }));
}

// the id of the extra language that compiles the project's C (contract ExtraLanguage.id; pico2 P1-F2, research D33 Q5);
// absent: the module's first
const COMPILER = /^[a-z][a-z0-9-]{0,31}$/;

/** The project with its C compiler chosen (an extra language id); null: the module's first. */
export function setCompiler(p, compiler, now) {
  if (compiler !== null && !COMPILER.test(compiler)) throw new ProjectError('name', `not a compiler id: ${compiler}`);
  const { compiler: _old, ...rest } = p;
  return touch(compiler === null ? rest : { ...rest, compiler }, {}, now);
}

/** A project name: trimmed, at most 64 characters, never empty. */
export function projectName(name) {
  const s = String(name ?? '').trim().slice(0, LIMITS.projectName);
  return s || 'Project';
}

/** An id that is unique in practice (time and randomness); stable once given. */
export function newId() {
  const r = globalThis.crypto?.getRandomValues ? Array.from(globalThis.crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('') : Math.random().toString(16).slice(2, 14);
  return `p${Date.now().toString(36)}-${r}`;
}

const touch = (p, changes, now = Date.now()) => checkLimits({ ...p, ...changes, modified: now });
const has = (p, name) => p.files.some((f) => f.name === name);
const need = (p, name) => { if (!has(p, name)) throw new ProjectError('missing', `no file ${name}`, { name }); };

export const fileText = (p, name) => p.files.find((f) => f.name === name)?.text;

/** The project with the text of one file replaced. */
export function setText(p, name, text, now) {
  need(p, name);
  return touch(p, { files: p.files.map((f) => (f.name === name ? { name, text } : f)) }, now);
}

/** The project with a new file (empty unless `text`), opened and active. */
export function addFile(p, name, text = '', { extensions, now } = {}) {
  checkName(name, extensions);
  if (has(p, name)) throw new ProjectError('exists', `${name} exists`, { name });
  return touch(p, { files: [...p.files, { name, text }], open: [...p.open, name], active: name }, now);
}

/** The project with a file renamed; the entry, tabs and active tab follow the file. */
export function renameFile(p, from, to, { extensions, now } = {}) {
  need(p, from);
  if (from === to) return p;
  checkName(to, extensions);
  if (has(p, to)) throw new ProjectError('exists', `${to} exists`, { name: to });
  const r = (n) => (n === from ? to : n);
  return touch(p, { files: p.files.map((f) => (f.name === from ? { name: to, text: f.text } : f)), entry: r(p.entry), open: p.open.map(r), active: r(p.active) }, now);
}

/** A free name for a copy of `name`: stem-copy.ext, stem-copy2.ext, … */
export function copyName(p, name) {
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.')) : '';
  for (let i = 1; ; i++) {
    const n = `${stemOf(name).slice(0, 50)}-copy${i === 1 ? '' : i}${ext}`;
    if (!has(p, n)) return n;
  }
}

/** The project with a copy of a file after it, opened and active. */
export function duplicateFile(p, name, now) {
  need(p, name);
  const copy = copyName(p, name);
  const i = p.files.findIndex((f) => f.name === name);
  const files = [...p.files.slice(0, i + 1), { name: copy, text: p.files[i].text }, ...p.files.slice(i + 1)];
  return touch(p, { files, open: [...p.open, copy], active: copy }, now);
}

/** The project without a file. The last file cannot be deleted; the entry moves to the first remaining file. */
export function deleteFile(p, name, now) {
  need(p, name);
  if (p.files.length === 1) throw new ProjectError('last', 'a project keeps at least one file', { name });
  const files = p.files.filter((f) => f.name !== name);
  const entry = p.entry === name ? files[0].name : p.entry;
  let open = p.open.filter((n) => n !== name);
  if (open.length === 0) open = [entry];
  const active = p.active === name ? open[Math.max(0, p.open.indexOf(name) - 1)] ?? open[0] : p.active;
  return touch(p, { files, entry, open, active: open.includes(active) ? active : open[0] }, now);
}

export function setEntry(p, name, now) {
  need(p, name);
  return touch(p, { entry: name }, now);
}

/** Tabs: open (and make active), close (another tab becomes active; the last tab stays), activate. Not a content change. */
export function openTab(p, name) {
  need(p, name);
  return { ...p, open: p.open.includes(name) ? p.open : [...p.open, name], active: name };
}

export function closeTab(p, name) {
  if (!p.open.includes(name) || p.open.length === 1) return p;
  const i = p.open.indexOf(name);
  const open = p.open.filter((n) => n !== name);
  return { ...p, open, active: p.active === name ? open[Math.max(0, i - 1)] : p.active };
}

export const renameProject = (p, name, now) => touch(p, { name: projectName(name) }, now);

/**
 * What Build assembles or compiles (Q3, D31): a `.c` entry is compiled alone (the C subset is one unit, D27); otherwise
 * every assembly file (`asmExtensions`), the entry first, then the others in project order, assembled together.
 * Returns {lang: 'c', file} or {lang: 'asm', files: [{name, text}]}; files of other kinds (headers) are not built.
 * v15 draft (pico2 MicroPython): an entry of a script language's extension (`scriptExtension`) is not built at all, it runs on a
 * device: {lang: 'script', file}.
 */
export function buildPlan(p, { asmExtensions = ['.s'], cExtension = '.c', scriptExtension = '\0' } = {}) { // extensions compared in lower case: .S is .s
  if (extOf(p.entry) === scriptExtension) return { lang: 'script', file: p.files.find((f) => f.name === p.entry) };
  if (extOf(p.entry) === cExtension) return { lang: 'c', file: p.files.find((f) => f.name === p.entry) };
  const asm = p.files.filter((f) => asmExtensions.includes(extOf(f.name)));
  const ordered = [...asm.filter((f) => f.name === p.entry), ...asm.filter((f) => f.name !== p.entry)];
  return { lang: 'asm', files: ordered };
}

/** A project for a single program (migration of the stored text, a v1 link, a template). */
export function fromSingle({ module, name, text, projectTitle, now }) {
  return createProject({ module, name: projectTitle ?? stemOf(name), files: [{ name, text }], now });
}

/**
 * A project read back from storage or a file: the fields checked and normalised; throws ProjectError('format') if it
 * is not a project of this version.
 */
export function readProject(obj, { extensions } = {}) {
  if (!obj || obj.v !== PROJECT_VERSION || !Array.isArray(obj.files)) throw new ProjectError('format', 'not a project of this version');
  const p = createProject({ id: obj.id, module: obj.module, name: obj.name, files: obj.files, entry: obj.entry, extensions, compiler: obj.compiler, options: obj.options, now: obj.created ?? Date.now() });
  const open = (Array.isArray(obj.open) ? obj.open : []).filter((n) => has(p, n));
  return { ...p, open: open.length ? open : [p.entry], active: has(p, obj.active) && open.includes(obj.active) ? obj.active : (open[0] ?? p.entry), modified: obj.modified ?? p.created };
}
