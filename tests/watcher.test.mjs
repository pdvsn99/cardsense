import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { settle, notice, moved } = createRequire(import.meta.url)('../public/watcher.js');

const layout = { axis: 'x', a: 0.35, b: 0.65 };
const shot = (low, high, mid) => ({ w: 100, h: 100, cards: [...low.map(c => [c, 10]), ...high.map(c => [c, 90]), ...mid.map(c => [c, 50])].map(([card, x]) => ({ card, x, y: 50 })) });
const game = (o = {}) => ({ turn: 0, hands: [['r7', 'b2', 'g4'], ['y1', 'y2']], counts: [3, 2], top: 'r3', color: 'r', due: 0, drew: false, rules: {}, ...o });
const all = (g, o = {}) => [o[0] ?? g.hands[0], o[1] ?? g.hands[1], o[2] ?? [g.top]];

test('settle: ignores one bad reading, and cards it could not name', () => {
  const good = shot(['r7', 'r7'], ['y1'], ['r3']), blocked = shot(['r7'], [], ['r3']);
  assert.deepEqual(settle([good, blocked, good, good, good], layout), [['r7', 'r7'], ['y1'], ['r3']]);
  assert.deepEqual(settle([shot([null], ['y1'], [])], layout), [[], ['y1'], []]);
});

test('settle: sides can also be top and bottom', () => {
  const r = { w: 100, h: 100, cards: [{ card: 'r1', x: 50, y: 5 }, { card: 'b1', x: 50, y: 95 }] };
  assert.deepEqual(settle([r], { ...layout, axis: 'y' }), [['r1'], ['b1'], []]);
});

test('nothing to say when the table matches', () => { const g = game(); assert.equal(notice(g, all(g)), null); });

test('spots a card being played, whether or not the old top card still shows', () => {
  const g = game();
  for (const mid of [['r7'], ['r3', 'r7']]) assert.deepEqual(notice(g, all(g, { 0: ['b2', 'g4'], 2: mid })), { type: 'play', seat: 0, card: 'r7' });
});

test('spots playing a second copy of the top card', () => {
  const g = game({ top: 'r7' });
  assert.equal(notice(g, all(g, { 0: ['b2', 'g4'], 2: ['r7'] })).card, 'r7');
});

test('a hidden card is not a played card', () => {
  const g = game(), got = notice(g, all(g, { 0: ['b2', 'g4'] }));
  assert.deepEqual([got.type, got.why, got.cards], ['hint', 'hidden', ['r7']]);
});

test('says when a card does not fit, or comes from the wrong player', () => {
  const g = game();
  assert.equal(notice(g, all(g, { 0: ['r7', 'g4'], 2: ['b2'] })).why, 'illegal');
  assert.deepEqual(notice(g, all(g, { 1: ['y2'], 2: ['y1'] })), { type: 'hint', why: 'turn', seat: 1, card: 'y1' });
});

test('spots a drawn card, and only one unless the house rule is on', () => {
  const g = game();
  assert.deepEqual(notice(g, all(g, { 0: [...g.hands[0], 'y9'] })), { type: 'draw', seat: 0, cards: ['y9'] });
  assert.equal(notice(g, all(g, { 0: [...g.hands[0], 'y9', 'b9'] })).why, 'many');
  const until = game({ rules: { until: true } });
  assert.deepEqual(notice(until, all(until, { 0: ['r5', ...g.hands[0], 'y9', 'b9'] })).cards, ['y9', 'b9', 'r5']);
});

test('waits for every card that must be picked up', () => {
  const g = game({ counts: [3, 4] });
  assert.deepEqual(notice(g, all(g, { 1: ['y1', 'y2', 'b5'] })), { type: 'hint', why: 'owed', seat: 1, need: 2, got: 1 });
  assert.deepEqual(notice(g, all(g, { 1: ['y1', 'y2', 'b5', 'g1'] })), { type: 'pick', seat: 1, cards: ['b5', 'g1'], tooMany: false });
  // The next card can still be played while the other player picks up.
  assert.equal(notice(g, all(g, { 0: ['b2', 'g4'], 2: ['r7'] })).type, 'play');
});

test('with stacking, spots both stacking and taking', () => {
  const g = game({ hands: [['rD', 'b2'], ['y1']], counts: [2, 1], top: 'bD', color: 'b', due: 2, rules: { two: true } });
  assert.deepEqual(notice(g, all(g, { 0: ['b2'], 2: ['rD'] })), { type: 'play', seat: 0, card: 'rD' });
  assert.deepEqual(notice(g, all(g, { 0: ['rD', 'b2', 'g1', 'g2'] })), { type: 'take', seat: 0, cards: ['g1', 'g2'] });
});

test('an arm hiding most of a hand is not a play, even if a matching card is in the middle', () => {
  const hand = ['r7', 'b2', 'g4', 'y5', 'b9'], g = game({ hands: [hand, ['y1', 'y2']], counts: [5, 2] });
  assert.equal(notice(g, all(g, { 0: ['b9'], 2: ['r3', 'r7'] })).why, 'hidden');
  assert.equal(notice(g, all(g, { 0: hand.slice(1), 2: ['r7'] })).type, 'play');
});

test('the phone notices a card being laid down, but not noise or a change of light', () => {
  const flat = (o = 0) => Uint8ClampedArray.from({ length: 160 * 160 * 4 }, (_, i) => 120 + o + (i * 7919) % 9);
  const card = flat(); for (let y = 50; y < 54; y++) for (let x = 50; x < 53; x++) card[(y * 160 + x) * 4] = 200;
  assert.equal(moved(null, flat()), true);
  assert.equal(moved(flat(), flat()), false);
  assert.equal(moved(flat(), flat(40)), false);
  assert.equal(moved(flat(), card), true);
});
