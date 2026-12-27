import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const need = createRequire(import.meta.url), corners = need('../public/corners.js'), known = need('../public/corner-symbols.js');

// Draws overlapping cards: a white border, the colour, and the symbol in the corner.
const INK = { r: [205, 30, 35], y: [240, 205, 30], g: [75, 140, 35], b: [20, 70, 165], w: [18, 18, 18] };
const look = new Map([...known].reverse());
function draw(list, { light = 1, step = 120 } = {}) {
  const w = 1200, h = 800, data = new Uint8ClampedArray(w * h * 4).fill(255);
  const dot = (x, y, c, a = 1) => { const p = (y * w + x) * 4; for (let j = 0; j < 3; j++) data[p + j] = (data[p + j] / light * (1 - a) + c[j] * a) * light; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) dot(x, y, [196, 184, 170]);
  list.forEach((row, r) => row.forEach((card, n) => {
    const X = 80 + n * step, Y = 80 + r * 150, ink = INK[card[0]];
    for (let y = 0; y < 330; y++) for (let x = 0; x < 210; x++) dot(X + x, Y + y, x < 14 || y < 14 || x > 195 || y > 315 ? [255, 255, 255] : ink);
    if (card === 'wW') { // four colours in a small oval
      for (let y = -24; y < 24; y++) for (let x = -18; x < 18; x++) { const d = Math.hypot(x / 18, y / 24); if (d < 1) dot(X + 46 + x, Y + 52 + y, d > 0.86 ? [255, 255, 255] : INK[x < 0 ? (y < 0 ? 'r' : 'y') : (y < 0 ? 'b' : 'g')]); }
      return;
    }
    const g = look.get(card === 'wF' ? '4' : card[1]);
    // Every symbol is about as tall as the others on a real card, even the wide +2.
    const on = [...g.keys()].filter((i) => g[i] > 0.5), left = Math.min(...on.map((i) => i % 24)), top = Math.floor(on[0] / 24), tall = Math.floor(on.at(-1) / 24) - top + 1, k = 50 / tall;
    for (let y = 0; y < 50; y++) for (let x = 0; x < 24 * k; x++) {
      const i = left + Math.floor(x / k);
      if (i < 24) dot(X + 30 + x, Y + 28 + y, [255, 255, 255], g[(top + Math.floor(y / k)) * 24 + i]);
    }
  }));
  return { width: w, height: h, data };
}
const names = (img) => corners.rows(corners.read(img, known)).map((row) => row.map((c) => c.card ?? c.color + '?').join(' '));

test('overlapping cards are read from their corners, row by row', () => {
  const hand = [['r0', 'y1', 'g2', 'b3', 'r4', 'y5', 'wW'], ['g6', 'b7', 'r8', 'y9', 'gS', 'bR', 'rD', 'wF']];
  const want = hand.map((row) => row.join(' '));
  assert.deepEqual(names(draw(hand)), want);
  assert.deepEqual(names(draw(hand, { light: 0.45 })), want);
});

test('a covered corner is never given a name, and an empty table has no cards', () => {
  for (const card of names(draw([['r8', 'g2', 'b6', 'y4', 'r9']], { step: 48 })).join(' ').split(' ').slice(0, -1)) assert.match(card, /^([rygbw]\?)?$/);
  assert.deepEqual(names(draw([])), []);
});

test('cards on their side are turned the right way up', () => {
  const hand = [['r3', 'y1', 'g2', 'b9', 'wW']], img = draw(hand), w = img.width, h = img.height;
  // The same picture turned clockwise by some quarters.
  const spin = (t) => {
    const W = t % 2 ? h : w, H = t % 2 ? w : h, data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [X, Y] = [[x, y], [h - 1 - y, x], [w - 1 - x, h - 1 - y], [y, w - 1 - x]][t]; for (let j = 0; j < 4; j++) data[(Y * W + X) * 4 + j] = img.data[(y * w + x) * 4 + j]; }
    return { width: W, height: H, data };
  };
  for (const lying of [0, 1, 2, 3]) {
    const got = corners.upright((t) => spin((lying + t) % 4), known);
    assert.equal((lying + got.turn) % 4, 0);
    assert.deepEqual(corners.rows(got.cards)[0].map((c) => c.card), hand[0]);
  }
});
