import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { handle } from '../netlify/lib/handle.mjs';
import { finishedRound } from '../netlify/lib/history.mjs';
import { newTable, join, act } from '../netlify/lib/table.mjs';
import { localStore } from '../tools/dev-server.mjs';
const need = createRequire(import.meta.url), { follow, topCard, steady } = need('../public/holder.js'), lines = need('../public/lines.js');

const HAND = ['r7', 'b2', 'g5', 'wW'], without = (...gone) => HAND.filter((c) => !gone.includes(c));
const game = (o = {}) => ({ hand: HAND, count: (o.hand ?? HAND).length, mine: true, top: 'r3', color: 'r', due: 0, drew: false, drawn: null, rules: {}, v: 9, undone: false, ...o });
const pile = (card, o = {}) => ({ card, sure: true, v: 9, ...o });
const what = (n) => n && [n.type, n.why ?? n.card ?? n.cards, !!n.auto];

test('a card that leaves the holder and lands on the pile is played without asking', () => {
  assert.deepEqual(what(follow(game(), without('r7'), pile('r7'))), ['play', 'r7', true]);
  assert.deepEqual(what(follow(game({ undone: true }), without('r7'), pile('r7'))), ['play', 'r7', false]);
  assert.deepEqual(what(follow(game(), without('b2'), pile('b2'))), ['hint', 'illegal', false]);
  assert.equal(follow(game({ mine: false }), without('r7'), pile('r7')), null);
  assert.equal(follow(game(), HAND, pile('r3')), null);
});

test('with only one camera to go on, it asks', () => {
  // In the player's fingers, or the pile was misread: give it time.
  assert.deepEqual(follow(game(), without('r7'), pile('r3')), { type: 'play', card: 'r7', auto: false, slow: true });
  assert.deepEqual(follow(game(), without('r7'), pile('r1')), { type: 'play', card: 'r7', auto: false, slow: false });
  assert.deepEqual(follow(game(), without('r7'), null), { type: 'play', card: 'r7', auto: false, slow: false });
  // The same card again looks no different from above.
  assert.equal(follow(game({ top: 'r7' }), without('r7'), pile('r7')).slow, false);
  // A player without a holder.
  assert.deepEqual(what(follow(game(), null, pile('r7'))), ['play', 'r7', false]);
  assert.deepEqual(what(follow(game(), null, pile('r1'))), ['drawplay', 'r1', false]);
});

test('a card drawn and put straight on the pile never has to be in the holder', () => {
  assert.deepEqual(what(follow(game(), HAND, pile('r1'))), ['drawplay', 'r1', true]);
  assert.deepEqual(what(follow(game(), HAND, pile('r1', { v: 8 }))), ['drawplay', 'r1', false]);   // was there before this turn
  for (const p of [pile('b1'), pile('r1', { sure: false }), pile('wF')]) assert.equal(follow(game({ hand: ['r7', 'b2'] }), ['r7', 'b2'], p), null);
  assert.equal(follow(game({ due: 2, top: 'rD', rules: { two: true } }), HAND, pile('gD')), null);
  // Draw until one fits: the others went into the holder first.
  assert.deepEqual(follow(game({ rules: { until: true } }), [...HAND, 'b9'], pile('r1')).cards, ['b9', 'r1']);
});

test('new cards in the holder were drawn, taken or picked up', () => {
  assert.deepEqual(what(follow(game(), [...HAND, 'b9'], pile('r3'))), ['draw', ['b9'], true]);
  assert.deepEqual(what(follow(game(), [...HAND, 'b9', 'b8'], pile('r3'))), ['hint', 'many', false]);
  assert.deepEqual(what(follow(game({ due: 2, top: 'rD', rules: { two: true } }), [...HAND, 'b9', 'b8'], null)), ['take', ['b8', 'b9'].reverse(), true]);
  assert.deepEqual(what(follow(game({ due: 2, top: 'rD', rules: { two: true } }), [...HAND, 'b9'], null)), ['hint', 'owed', false]);
  assert.deepEqual(what(follow(game({ mine: false, count: 6 }), [...HAND, 'b9', 'b8'], null)), ['add', ['b9', 'b8'], true]);
  assert.deepEqual(what(follow(game({ hand: [], count: 4, mine: false }), HAND, null)), ['add', HAND, true]);
  assert.deepEqual(what(follow(game({ hand: [], count: 7 }), HAND, null)), ['hint', 'owed', false]);
  assert.deepEqual(follow(game({ rules: { until: true } }), [...HAND, 'r9', 'b8'], null).cards, ['b8', 'r9']);
});

test('a misread card, a covered card or the wrong card after drawing changes nothing', () => {
  assert.equal(follow(game(), [...without('r7'), 'r1'], pile('r3')), null);
  assert.equal(follow(game(), without('r7', 'b2', 'g5'), pile('r3')), null);
  assert.equal(follow(game({ drew: true, drawn: 'g5' }), without('r7'), pile('r3')), null);
  const r = (...cards) => ({ w: 9, h: 9, cards: cards.map((card) => ({ card, x: 1, y: 1 })) });
  assert.deepEqual(steady([r('r7', 'b2'), r('r7'), r('r7', 'b2', 'g1')]), ['b2', 'r7']);
});

test('the top of the pile is the card that just appeared', () => {
  assert.deepEqual(topCard(['r3'], [], null, []), { card: 'r3', sure: true });
  assert.deepEqual(topCard(['r3', 'r7'], ['r3'], 'r3', ['r3']), { card: 'r7', sure: true });
  assert.equal(topCard(['r3', 'b1'], ['r3'], 'r3', ['b1', 'r3']), null);   // an older card showing again
  assert.deepEqual(topCard(['b1'], ['r3'], 'r3', ['b1', 'r3']), { card: 'b1', sure: false });
  assert.equal(topCard(['r3', 'g4'], [], null, []), null);
});

test('the pile camera joins without a seat, and only the newest one counts', async () => {
  const { store, stop } = await localStore();
  try {
    const say = async (o) => { const { status, body } = await handle(store, o); return { status, ...body }; };
    const a = await say({ do: 'create', name: 'Ann' }), code = a.game.code;
    const b = await say({ do: 'join', code, name: 'Bo' });
    assert.equal((await say({ do: 'above', code: 'ZZZZ' })).status, 404);
    assert.equal((await say({ do: 'pile', code, card: 'r5' })).status, 403);
    const old = await say({ do: 'above', code }), cam = await say({ do: 'above', code });
    assert.equal((await say({ do: 'pile', code, token: old.token, card: 'r5' })).status, 403);
    assert.equal(cam.game.players.length, 2);
    assert.equal(cam.game.me, -1);
    await say({ do: 'pile', code, token: cam.token, card: 'r5', sure: true, n: 1 });
    const see = async () => (await say({ do: 'see', code, token: a.token })).game;
    assert.deepEqual((await see()).pile, { card: 'r5', sure: true, v: b.game.v });
    await say({ do: 'start', code, token: a.token, v: b.game.v, top: 'r5', color: 'r', turn: 0 });
    // Still the same card, so it doesn't look new. The same card again does.
    await say({ do: 'pile', code, token: cam.token, card: 'r5', sure: true, n: 1 });
    assert.equal((await see()).pile.v, b.game.v);
    await say({ do: 'pile', code, token: cam.token, card: 'r5', sure: true, n: 2 });
    assert.equal((await see()).pile.v, b.game.v + 1);
    // It can't play, and never learns a hand.
    assert.equal((await say({ do: 'draw', code, token: cam.token, v: b.game.v + 1 })).status, 403);
    await say({ do: 'hand', code, token: a.token, v: b.game.v + 1, hand: ['r7', 'r1', 'b2', 'b3', 'g4', 'g5', 'y6'], at: 1 });
    const { game: shown } = await say({ do: 'pile', code, token: cam.token, card: 'r5', sure: true, n: 2 });
    assert.equal(shown.hand, null);
    assert.ok(!JSON.stringify(shown).includes('y6'));
  } finally { await stop(); }
});

test('what the cameras thought is kept with the round, and an undone guess is marked', () => {
  let t = join(join(newTable('ABCD', 'Ann', 't0'), 'Bo', 't1'), 'Cy', 't2');
  t = act(t, 0, { do: 'start', top: 'r5', color: 'r', turn: 2 });
  const saw = (type, card, answer = 'yes') => ({ v: t.v, type, guessed: [card], answer, actual: answer === 'yes' ? [card] : null, likeness: 0.9, margin: 0.2 });
  t = act(t, 2, { do: 'play', card: 'r1', color: 'r', saw: [saw('play', 'r7', 'no'), saw('play', 'r1')] });
  t = act(t, 2, { do: 'undo' });
  t = act(t, 2, { do: 'play', card: 'r2', color: 'r', saw: [saw('play', 'r2'), { type: 'nonsense' }, null] });
  t = act(t, 0, { do: 'end' });
  const round = finishedRound(t, 't1', { id: t.done[0].id });
  assert.deepEqual(round.guesses.map((g) => [g.seat, g.guessed[0], g.answer]), [[2, 'r7', 'no'], [2, 'r1', 'undone'], [2, 'r2', 'yes']]);
});

test('comments fit the last move, name the right player and leave turns to the phones', () => {
  const players = [{ name: 'Ann', count: 5 }, { name: 'Bo', count: 9 }, { name: 'Cy', count: 1 }], r = (last) => lines.remark({ last, players });
  assert.deepEqual(r({ type: 'play', seat: 0, hit: 'Bo', drew: 2 }), [1, 'ouch']);
  assert.deepEqual(r({ type: 'play', seat: 0, hit: 'Bo' }), [1, 'skipped']);
  assert.deepEqual(r({ type: 'play', seat: 2 }), [2, 'uno']);
  assert.deepEqual(r({ type: 'take', seat: 0 }), [0, 'lot']);
  assert.equal(r({ type: 'play', seat: 0 }), null);
  assert.equal(r(null), null);
  for (const kind of lines.COMMENTS) for (const text of lines.LINES[kind]) assert.doesNotMatch(text, /your turn/i);
});
