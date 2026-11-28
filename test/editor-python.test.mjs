// editor-python.test.mjs -- the Python highlighter of the shell's editor (ui/editor.js highlightPython; a script language, contract v15
// draft, pico2 MicroPython): keywords, numbers, strings with prefixes, triple-quoted strings across lines, comments, decorators; the
// text is escaped; and a line is never lost or changed by the highlighting.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { highlightPython } from '../src/ui/editor.js';

const plain = (html) => html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const classes = (html) => [...html.matchAll(/<span class="(tok-\w+)">([^<]*)<\/span>/g)].map((m) => [m[1], m[2]]);

test('keywords, numbers, strings and comments get their classes; other words stay plain', () => {
  const [h, open] = highlightPython("for n in range(3, 0x10):  # count 1.5e3", '');
  assert.equal(open, '');
  assert.deepEqual(classes(h), [['tok-mnemonic', 'for'], ['tok-mnemonic', 'in'], ['tok-immediate', '3'], ['tok-immediate', '0x10'], ['tok-comment', '# count 1.5e3']]);
  assert.ok(h.includes('range'), 'a builtin is plain');
  assert.deepEqual(classes(highlightPython("x = f'a{b}' + b\"c\" + 'it\\'s'", '')[0]).map((c) => c[0]), ['tok-string', 'tok-string', 'tok-string']);
  assert.deepEqual(classes(highlightPython('@micropython.native', '')[0]), [['tok-directive', '@micropython.native']]);
});

test('a # inside a string is not a comment; an unterminated string ends at the end of the line', () => {
  assert.deepEqual(classes(highlightPython("print('a # b')  # c", '')[0]), [['tok-string', "'a # b'"], ['tok-comment', '# c']]);
  const [h, open] = highlightPython("s = 'unclosed", '');
  assert.deepEqual(classes(h), [['tok-string', "'unclosed"]]);
  assert.equal(open, '');
});

test('triple-quoted strings carry across lines, in either quote style, and close', () => {
  let open = '';
  const out = [];
  for (const line of ['d = """first', 'second # not a comment', 'end""" + 1', "e = '''x'''"]) { const [h, o] = highlightPython(line, open); out.push(classes(h)); open = o; }
  assert.deepEqual(out[0], [['tok-string', '"""first']]);
  assert.deepEqual(out[1], [['tok-string', 'second # not a comment']]);
  assert.deepEqual(out[2], [['tok-string', 'end"""'], ['tok-immediate', '1']]);
  assert.deepEqual(out[3], [['tok-string', "'''x'''"]]);
  assert.equal(open, '');
  assert.equal(highlightPython('"""open', '')[1], '"""');
});

test('the text is escaped and never changed: <, > and & survive, and every sample line reads back the same', () => {
  assert.equal(plain(highlightPython('if a < b and c > d & e: pass', '')[0]), 'if a < b and c > d & e: pass');
  assert.ok(!highlightPython('x = "<b>"', '')[0].includes('<b>'));
  const dir = join(fileURLToPath(new URL('..', import.meta.url)), 'content/pico2/templates');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.py'))) {
    let open = '';
    for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) { const [h, o] = highlightPython(line, open); open = o; assert.equal(plain(h), line, `${f}: ${line}`); }
  }
});
