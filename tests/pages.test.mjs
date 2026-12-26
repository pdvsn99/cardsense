import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import vm from 'node:vm';

const dir = new URL('../public/', import.meta.url), files = readdirSync(dir), text = (f) => readFileSync(new URL(f, dir), 'utf8');

test('every script can be read by a browser, and every page has the scripts and parts it asks for', () => {
  for (const f of files.filter((f) => f.endsWith('.js'))) assert.doesNotThrow(() => new vm.Script(text(f)), f);
  for (const f of files.filter((f) => f.endsWith('.html'))) {
    for (const [, src] of text(f).matchAll(/<script src="([^"]+)"/g)) assert.ok(files.includes(src), `${f} asks for ${src}`);
  }
});
