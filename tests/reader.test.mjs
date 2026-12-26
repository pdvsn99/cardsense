import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { read } = createRequire(import.meta.url)('../public/reader.js');

// A drawn card: a tilted oval of colour in a white ring, holding a white shape.
function picture(cards, light = 1) {
  const width = 600, height = 300, data = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let c = [215, 208, 192];
    for (const k of cards) {
      const s = Math.sin(k.turn), o = Math.cos(k.turn), u = ((x - k.x) * o + (y - k.y) * s) / 60, v = ((y - k.y) * o - (x - k.x) * s) / 31;
      const d = u * u + v * v;
      if (d < 1.25) c = d < 1 ? k.color : [235, 235, 235];
      if (d < 1 && k.shape(u, v)) c = [235, 235, 235];
    }
    data.set(c.map((q, i) => q * (light[i] ?? light)), (y * width + x) * 3);
  }
  return { width, height, data };
}
const L = (u, v) => (Math.abs(u) < 0.45 && v > -0.35 && v < -0.1) || (u > 0.2 && u < 0.45 && Math.abs(v) < 0.35);
const bar = (u, v) => Math.abs(u) < 0.45 && Math.abs(v) < 0.12;
const RED = [200, 35, 25], GREEN = [90, 145, 30], BLUE = [25, 70, 170], YELLOW = [215, 195, 15];
const learn = (shape) => read(picture([{ x: 150, y: 150, turn: 0.4, color: RED, shape }]), [])[0].grid;
const known = [['7', learn(L)], ['1', learn(bar)]];

test('reader finds each card, its colour and its symbol, at any turn', () => {
  const cards = [[100, 0.2, RED, L, 'r7'], [230, 2.1, GREEN, bar, 'g1'], [360, 4, BLUE, L, 'b7'], [490, 5.5, YELLOW, bar, 'y1']];
  // Plain, dim, and the warm light of a lamp, where white paper looks orange.
  for (const light of [1, 0.5, [1, 0.85, 0.55], [0.6, 0.5, 0.3]]) {
    const got = read(picture(cards.map(([x, turn, color, shape]) => ({ x, y: 150, turn, color, shape })), light), known);
    assert.deepEqual(got.sort((a, b) => a.x - b.x).map((c) => c.card), cards.map((c) => c[4]), `light ${light}`);
  }
});

test('reader says it does not know, rather than guess, when a symbol is new', () => {
  const ring = (u, v) => { const d = Math.hypot(u, v * 0.5); return d > 0.1 && d < 0.18; };
  const got = read(picture([{ x: 300, y: 150, turn: 1, color: BLUE, shape: ring }]), known);
  assert.equal(got.length, 1);
  assert.equal(got[0].card, null);
  assert.equal(got[0].color, 'b');
});

test('the learned symbols can be told apart', () => {
  const require = createRequire(import.meta.url), { alike, ENOUGH } = require('../public/reader.js'), known = require('../public/symbols.js');
  for (const [i, [name, grid]] of known.entries()) {
    const best = (list) => Math.max(...list.map(([, t]) => Math.max(alike(grid, t, false), alike(grid, t, true))));
    const others = known.filter(([other]) => other !== name), twins = known.filter(([other], j) => other === name && j !== i);
    assert.ok(best(others) < ENOUGH, `${name} could pass for another symbol`);
    if (twins.length) assert.ok(best(twins) > ENOUGH, `two photos of ${name} do not match`);
  }
});

test('the back of a card is not taken for a wild', () => {
  // Black, with a white border and a big slanted oval that leaves two black corners.
  const card = (middle) => {
    const width = 400, height = 400, data = new Uint8Array(width * height * 3);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const u = x - 200, v = y - 200, p = u * 0.866 + v * 0.5, q = u * 0.5 - v * 0.866, d = (q / 100) ** 2 + (p / 45) ** 2;
      let c = [200, 190, 170];
      if (Math.abs(u) < 64 && Math.abs(v) < 96) c = [235, 235, 235];
      if (Math.abs(u) < 54 && Math.abs(v) < 86) c = d < 0.8 ? middle(u, v) : d < 1 ? [235, 235, 235] : [25, 25, 25];
      data.set(c, (y * width + x) * 3);
    }
    return read({ width, height, data }, known).map((c) => c.card);
  };
  const band = (v) => Math.abs(v) < 16;
  assert.deepEqual(card((u, v) => (band(v) ? [25, 25, 25] : v < 0 ? (u < 0 ? RED : BLUE) : u < 0 ? YELLOW : GREEN)), ['wW']);
  assert.deepEqual(card((u, v) => (band(v) ? YELLOW : RED)).filter((c) => c), []);
});
