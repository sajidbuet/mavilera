// wasi.js -- a small WASI (preview 1) host for the own WebAssembly build of Yosys (HDL Design Studio DS-5, decisions E1
// and E2 of 2026-11-22): an in-memory file system with one preopened directory "/", arguments, environment, stdout and
// stderr collected as text, clocks and proc_exit. It implements the 21 imports that build uses and nothing more; any other
// call is not linked. Written for DS-5 (not taken from pico2's host, which this module does not import, spec section 5.6).
// No file of the computer is reachable: the guest sees only the files given to it.
//
//   const host = new WasiHost({ args: ['yosys', '-q', 'run.ys'], files: { 'run.ys': text } });
//   const instance = await WebAssembly.instantiate(module, host.imports());
//   const code = host.start(instance);           // the exit status
//   host.stdout, host.stderr, host.readFile('out.json')
//
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

const E = Object.freeze({ SUCCESS: 0, BADF: 8, EXIST: 20, INVAL: 28, ISDIR: 31, NOENT: 44, NOSYS: 52, NOTDIR: 54, NOTEMPTY: 55, SPIPE: 70 });
const FT = Object.freeze({ UNKNOWN: 0, CHAR: 2, DIR: 3, FILE: 4 });
const O = Object.freeze({ CREAT: 1, DIRECTORY: 2, EXCL: 4, TRUNC: 8 });
const APPEND = 1;
const ALL_RIGHTS = 0xffffffffffffffffn;

/** Thrown by proc_exit to leave _start; carries the exit status. */
class Exit extends Error {
  constructor(code) { super(`exit ${code}`); this.code = code; }
}

const enc = new TextEncoder();
const dec = new TextDecoder();

const dir = () => ({ type: FT.DIR, entries: new Map(), ino: 0 });
const file = (data = new Uint8Array(0)) => ({ type: FT.FILE, data, size: data.length, ino: 0 });

export class WasiHost {
  /**
   * @param {object} o
   * @param {string[]} [o.args] argv, argv[0] included
   * @param {Record<string,string>} [o.env]
   * @param {Record<string, string|Uint8Array>} [o.files] relative paths under "/" and their contents
   * @param {() => bigint} [o.now] wall-clock time in nanoseconds (default Date.now)
   */
  constructor({ args = ['wasm'], env = {}, files = {}, now } = {}) {
    this.args = args;
    this.env = Object.entries(env).map(([k, v]) => `${k}=${v}`);
    this.root = dir();
    this.nextIno = 1;
    this.root.ino = this.nextIno++;
    this.now = now ?? (() => BigInt(Date.now()) * 1000000n);
    this.t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    this.out = [[], []]; // stdout, stderr chunks
    this.memory = null;
    // fd 0-2: stdin (empty), stdout, stderr; fd 3: the preopened "/"
    this.fds = [{ kind: 'stdin' }, { kind: 'out', n: 0 }, { kind: 'out', n: 1 }, { kind: 'node', node: this.root, pre: '/', pos: 0 }];
    for (const [p, v] of Object.entries(files)) this.writeFile(p, v);
  }

  /** Put a file at a relative path (folders made as needed). */
  writeFile(path, content) {
    const parts = split(path);
    const name = parts.pop();
    let d = this.root;
    for (const p of parts) {
      let n = d.entries.get(p);
      if (!n) { n = dir(); n.ino = this.nextIno++; d.entries.set(p, n); }
      if (n.type !== FT.DIR) throw new Error(`${path}: not a folder`);
      d = n;
    }
    const f = file(typeof content === 'string' ? enc.encode(content) : new Uint8Array(content));
    f.ino = this.nextIno++;
    d.entries.set(name, f);
  }

  /** The bytes of a file at a relative path, or null. */
  readFile(path) {
    const n = this.lookup(this.root, path);
    return n && n.type === FT.FILE ? n.data.slice(0, n.size) : null;
  }

  get stdout() { return joinText(this.out[0]); }
  get stderr() { return joinText(this.out[1]); }

  /** Run the module's _start; returns the exit status (0 if it returns normally). */
  start(instance) {
    this.memory = instance.exports.memory;
    try {
      instance.exports._start();
      return 0;
    } catch (e) {
      if (e instanceof Exit) return e.code;
      throw e;
    }
  }

  lookup(base, path) {
    let n = base;
    const stack = [];
    for (const p of path.split('/')) {
      if (p === '' || p === '.') continue;
      if (p === '..') { n = stack.pop() ?? this.root; continue; }
      if (n.type !== FT.DIR) return null;
      const c = n.entries.get(p);
      if (!c) return null;
      stack.push(n);
      n = c;
    }
    return n;
  }

  /** The parent folder and the last name of a path, or null if the parent is missing. */
  parentOf(base, path) {
    const parts = path.split('/').filter((p) => p !== '' && p !== '.');
    const name = parts.pop();
    if (name === undefined || name === '..') return null;
    const parent = this.lookup(base, parts.join('/'));
    return parent && parent.type === FT.DIR ? { parent, name } : null;
  }

  imports() {
    const h = this;
    const v = () => new DataView(h.memory.buffer);
    const u8 = () => new Uint8Array(h.memory.buffer);
    const str = (ptr, len) => dec.decode(u8().subarray(ptr, ptr + len));
    const fdNode = (fd) => { const f = h.fds[fd]; return f && f.kind === 'node' ? f : null; };
    const iovs = (ptr, n) => {
      const d = v();
      const r = [];
      for (let i = 0; i < n; i++) r.push([d.getUint32(ptr + 8 * i, true), d.getUint32(ptr + 8 * i + 4, true)]);
      return r;
    };
    const putStrings = (list, ptrs, buf) => {
      const d = v();
      const m = u8();
      for (const s of list) {
        const b = enc.encode(s);
        d.setUint32(ptrs, buf, true); ptrs += 4;
        m.set(b, buf); m[buf + b.length] = 0; buf += b.length + 1;
      }
      return E.SUCCESS;
    };
    const sizes = (list, countPtr, sizePtr) => {
      const d = v();
      d.setUint32(countPtr, list.length, true);
      d.setUint32(sizePtr, list.reduce((s, x) => s + enc.encode(x).length + 1, 0), true);
      return E.SUCCESS;
    };
    const filestat = (ptr, n, type) => {
      const d = v();
      for (let i = 0; i < 64; i += 8) d.setBigUint64(ptr + i, 0n, true);
      d.setBigUint64(ptr + 8, BigInt(n?.ino ?? 0), true);
      d.setUint8(ptr + 16, type);
      d.setBigUint64(ptr + 24, 1n, true);
      d.setBigUint64(ptr + 32, BigInt(n && n.type === FT.FILE ? n.size : 0), true);
    };
    const grow = (n, need) => {
      if (need <= n.data.length) return;
      const b = new Uint8Array(Math.max(need, n.data.length * 2, 4096));
      b.set(n.data.subarray(0, n.size));
      n.data = b;
    };

    return {
      wasi_snapshot_preview1: {
        args_get: (argv, buf) => putStrings(h.args, argv, buf),
        args_sizes_get: (c, s) => sizes(h.args, c, s),
        environ_get: (env, buf) => putStrings(h.env, env, buf),
        environ_sizes_get: (c, s) => sizes(h.env, c, s),
        clock_time_get: (id, _precision, ptr) => {
          // 0 realtime; 1 monotonic, 2 and 3 CPU time: all from the page's clocks
          const t = id === 0 ? h.now() : BigInt(Math.round(((typeof performance !== 'undefined' ? performance.now() : 0) - h.t0) * 1e6));
          v().setBigUint64(ptr, t, true);
          return E.SUCCESS;
        },
        fd_close: (fd) => {
          if (!h.fds[fd] || fd < 4) return fd < 4 && h.fds[fd] ? E.SUCCESS : E.BADF;
          h.fds[fd] = undefined;
          return E.SUCCESS;
        },
        fd_fdstat_get: (fd, ptr) => {
          const f = h.fds[fd];
          if (!f) return E.BADF;
          const d = v();
          const type = f.kind === 'node' ? f.node.type : FT.CHAR;
          d.setUint8(ptr, type);
          d.setUint16(ptr + 2, f.append ? APPEND : 0, true);
          d.setBigUint64(ptr + 8, ALL_RIGHTS, true);
          d.setBigUint64(ptr + 16, ALL_RIGHTS, true);
          return E.SUCCESS;
        },
        fd_fdstat_set_flags: (fd, flags) => {
          const f = h.fds[fd];
          if (!f) return E.BADF;
          f.append = (flags & APPEND) !== 0;
          return E.SUCCESS;
        },
        fd_prestat_get: (fd, ptr) => {
          const f = h.fds[fd];
          if (!f || !f.pre) return E.BADF;
          const d = v();
          d.setUint8(ptr, 0);
          d.setUint32(ptr + 4, enc.encode(f.pre).length, true);
          return E.SUCCESS;
        },
        fd_prestat_dir_name: (fd, ptr, len) => {
          const f = h.fds[fd];
          if (!f || !f.pre) return E.BADF;
          u8().set(enc.encode(f.pre).subarray(0, len), ptr);
          return E.SUCCESS;
        },
        fd_read: (fd, iov, n, nreadPtr) => {
          const f = h.fds[fd];
          if (!f) return E.BADF;
          let total = 0;
          if (f.kind === 'node') {
            if (f.node.type !== FT.FILE) return E.ISDIR;
            const m = u8();
            for (const [buf, len] of iovs(iov, n)) {
              const k = Math.max(0, Math.min(len, f.node.size - f.pos));
              m.set(f.node.data.subarray(f.pos, f.pos + k), buf);
              f.pos += k; total += k;
              if (k < len) break;
            }
          } else if (f.kind !== 'stdin') return E.BADF;
          v().setUint32(nreadPtr, total, true);
          return E.SUCCESS;
        },
        fd_write: (fd, iov, n, nwrittenPtr) => {
          const f = h.fds[fd];
          if (!f) return E.BADF;
          let total = 0;
          const m = u8();
          if (f.kind === 'out') {
            for (const [buf, len] of iovs(iov, n)) { h.out[f.n].push(m.slice(buf, buf + len)); total += len; }
          } else if (f.kind === 'node' && f.node.type === FT.FILE) {
            const node = f.node;
            if (f.append) f.pos = node.size;
            for (const [buf, len] of iovs(iov, n)) {
              grow(node, f.pos + len);
              node.data.set(m.subarray(buf, buf + len), f.pos);
              f.pos += len; total += len;
              if (f.pos > node.size) node.size = f.pos;
            }
          } else return f.kind === 'node' ? E.ISDIR : E.BADF;
          v().setUint32(nwrittenPtr, total, true);
          return E.SUCCESS;
        },
        fd_readdir: (fd, buf, bufLen, cookie, usedPtr) => {
          const f = fdNode(fd);
          if (!f) return E.BADF;
          if (f.node.type !== FT.DIR) return E.NOTDIR;
          const list = [['.', f.node], ['..', f.node], ...f.node.entries];
          const m = u8();
          const d = v();
          let used = 0;
          for (let i = Number(cookie); i < list.length && used < bufLen; i++) {
            const [name, node] = list[i];
            const nb = enc.encode(name);
            const ent = new Uint8Array(24 + nb.length);
            const ed = new DataView(ent.buffer);
            ed.setBigUint64(0, BigInt(i + 1), true);
            ed.setBigUint64(8, BigInt(node.ino), true);
            ed.setUint32(16, nb.length, true);
            ed.setUint8(20, node.type);
            ent.set(nb, 24);
            const k = Math.min(ent.length, bufLen - used);
            m.set(ent.subarray(0, k), buf + used);
            used += k;
          }
          d.setUint32(usedPtr, used, true);
          return E.SUCCESS;
        },
        fd_seek: (fd, offset, whence, newPtr) => {
          const f = h.fds[fd];
          if (!f) return E.BADF;
          if (f.kind !== 'node' || f.node.type !== FT.FILE) return E.SPIPE;
          const base = whence === 0 ? 0 : whence === 1 ? f.pos : whence === 2 ? f.node.size : NaN;
          const p = base + Number(offset);
          if (!(p >= 0)) return E.INVAL;
          f.pos = p;
          v().setBigUint64(newPtr, BigInt(p), true);
          return E.SUCCESS;
        },
        path_create_directory: (fd, ptr, len) => {
          const f = fdNode(fd);
          if (!f) return E.BADF;
          const r = h.parentOf(f.node, str(ptr, len));
          if (!r) return E.NOENT;
          if (r.parent.entries.has(r.name)) return E.EXIST;
          const n = dir(); n.ino = h.nextIno++;
          r.parent.entries.set(r.name, n);
          return E.SUCCESS;
        },
        path_filestat_get: (fd, _flags, ptr, len, out) => {
          const f = fdNode(fd);
          if (!f) return E.BADF;
          const n = h.lookup(f.node, str(ptr, len));
          if (!n) return E.NOENT;
          filestat(out, n, n.type);
          return E.SUCCESS;
        },
        path_open: (fd, _dirflags, ptr, len, oflags, _rb, _ri, fdflags, outPtr) => {
          const f = fdNode(fd);
          if (!f) return E.BADF;
          const path = str(ptr, len);
          let n = h.lookup(f.node, path);
          if (n && (oflags & O.CREAT) && (oflags & O.EXCL)) return E.EXIST;
          if (!n) {
            if (!(oflags & O.CREAT)) return E.NOENT;
            const r = h.parentOf(f.node, path);
            if (!r) return E.NOENT;
            n = file(); n.ino = h.nextIno++;
            r.parent.entries.set(r.name, n);
          }
          if ((oflags & O.DIRECTORY) && n.type !== FT.DIR) return E.NOTDIR;
          if ((oflags & O.TRUNC) && n.type === FT.FILE) n.size = 0;
          const nfd = h.fds.length;
          h.fds.push({ kind: 'node', node: n, pos: 0, append: (fdflags & APPEND) !== 0 });
          v().setUint32(outPtr, nfd, true);
          return E.SUCCESS;
        },
        path_readlink: () => E.INVAL, // no symbolic links in this file system
        path_remove_directory: (fd, ptr, len) => {
          const f = fdNode(fd);
          if (!f) return E.BADF;
          const r = h.parentOf(f.node, str(ptr, len));
          const n = r && r.parent.entries.get(r.name);
          if (!n) return E.NOENT;
          if (n.type !== FT.DIR) return E.NOTDIR;
          if (n.entries.size) return E.NOTEMPTY;
          r.parent.entries.delete(r.name);
          return E.SUCCESS;
        },
        path_unlink_file: (fd, ptr, len) => {
          const f = fdNode(fd);
          if (!f) return E.BADF;
          const r = h.parentOf(f.node, str(ptr, len));
          const n = r && r.parent.entries.get(r.name);
          if (!n) return E.NOENT;
          if (n.type === FT.DIR) return E.ISDIR;
          r.parent.entries.delete(r.name);
          return E.SUCCESS;
        },
        proc_exit: (code) => { throw new Exit(code); },
      },
    };
  }
}

function split(path) {
  const parts = path.split('/').filter((p) => p !== '' && p !== '.');
  if (!parts.length || parts.includes('..')) throw new Error(`${path}: not a plain relative path`);
  return parts;
}

function joinText(chunks) {
  const n = chunks.reduce((s, c) => s + c.length, 0);
  const b = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) { b.set(c, o); o += c.length; }
  return dec.decode(b);
}
