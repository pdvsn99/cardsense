import test from 'node:test';
import assert from 'node:assert';
import E from '../public/engine.js';
import { newTable, join, act, takeHand, view } from '../netlify/lib/table.mjs';
import { handle } from '../netlify/lib/handle.mjs';
import { finishedRound } from '../netlify/lib/history.mjs';
import { check } from '../tools/stamp.mjs';
import { localStore } from '../tools/dev-server.mjs';

const start = () => act(join(newTable('ABCD', 'Ann', 't0'), 'Bo', 't1'), 0, { do: 'start', top: 'r5', color: 'r', turn: 0 });
const play = (t, me, card, color = card[0]) => act(t, me, { do: 'play', card, color });
const ANN = ['wW', 'b1', 'b2', 'g1', 'g2', 'y1', 'y2'], BO = ['b3', 'b4', 'b6', 'b7', 'b8', 'g9', 'g8'];

test('calls the colour the other player does not have', () => {
  const s = { hand: ['wW', 'b1', 'y2'], top: 'r5', color: 'r', others: [2] };
  assert.equal(E.advise({ ...s, known: [['b3', 'b4']] })[0].color, 'y');
  assert.equal(E.advise({ ...s, known: [['y3', 'y4']] })[0].color, 'b');
});

test('the order a hand is listed in does not change a clear choice', () => {
  const hand = ['wW', 'b1', 'g2', 'y4'], s = { top: 'r5', color: 'r', others: [2], known: [['b3', 'g9']] };
  for (const h of [hand, hand.slice().reverse(), ['y4', 'g2', 'b1', 'wW']])
    assert.equal(E.advise({ ...s, hand: h })[0].color, 'y');
});

test('without their cards, uses the colours they had to draw on', () => {
  const s = { hand: ['wW', 'b1', 'y2'], top: 'r5', color: 'r', others: [3] };
  assert.equal(E.advise({ ...s, lack: [{ y: 0, w: 0 }] })[0].color, 'y');
  assert.equal(E.advise({ ...s, lack: [{ b: 0, w: 0 }] })[0].color, 'b');
});

test('nothing sent to a phone contains or describes another hand', () => {
  let t = takeHand(start(), 1, BO).table;
  const r = takeHand(t, 0, ANN);
  assert.deepEqual(Object.keys(r.advice).sort(), ['card', 'color', 'why']);
  const seen = JSON.stringify([view(r.table, 't0'), r.advice]);
  for (const c of BO) assert(!seen.includes(`"${c}"`), c);
  // The same reasons must be given whatever the other player holds.
  const other = takeHand(takeHand(start(), 1, ['r1', 'r2', 'r3', 'r4', 'r6', 'r7', 'r8']).table, 0, ANN);
  if (other.advice.color === r.advice.color) assert.deepEqual(other.advice.why, r.advice.why);
});

test('tracks played cards and what a draw gives away', () => {
  let t = act(start(), 0, { do: 'draw' });
  assert.deepEqual(t.players[0].lack, { r: 1, w: 1 });
  t = act(t, 0, { do: 'pass' });
  assert.deepEqual(t.players[0].lack, { r: 0, w: 0 });
  t = play(t, 1, 'rD');
  assert.deepEqual(t.players[0].lack, { r: 2, w: 2 });
  assert.deepEqual([t.pile, t.deck], [['r5'], 108 - 15 - 3]);
  t = act({ ...t, deck: 0 }, 1, { do: 'draw' });
  assert.deepEqual([t.pile, t.deck], [[], 0]);
  assert.deepEqual(act(t, 0, { do: 'undo' }).pile, ['r5']);
});

test('a hand must match the count, and playing keeps it in step', () => {
  const t = start();
  assert.throws(() => takeHand(t, 0, ['r1']), /does not match/);
  const u = play(takeHand(t, 0, ANN).table, 0, 'wW', 'y');
  assert.deepEqual(u.players[0].hand, ANN.slice(1));
  assert.deepEqual(act(u, 1, { do: 'undo' }).players[0].hand, ANN);
});

test('an old copy of the page cannot overwrite a newer hand, and is given the new one', () => {
  let t = takeHand(start(), 0, ANN, 100).table;
  t = takeHand(t, 0, ['r1', 'r2', 'r3', 'r4', 'r6', 'r7', 'r8'], 50).table;
  assert.deepEqual(view(t, 't0').hand, ANN);
  assert.equal(view(t, 't1').hand, null);
  assert.equal(view(t, 'guess').hand, null);
  t = play(t, 0, 'wW', 'b');
  assert.deepEqual(view(t, 't0').hand, ANN.slice(1));
  assert.deepEqual(view(act(t, 1, { do: 'undo' }), 't0').hand, ANN);
});

test('a round begun on the old version carries on', () => {
  const { pile, deck, ...old } = start();
  old.players = old.players.map(({ name, token, count }) => ({ name, token, count }));
  delete old.rec.advice;
  let t = takeHand(old, 0, ANN).table;
  t = act(play(t, 0, 'wW', 'b'), 1, { do: 'draw' });
  assert(act(t, 0, { do: 'undo' }));
  assert(view(t, 't0'));
});

test('through the server: advice arrives and is kept for the history', async () => {
  const { store, stop } = await localStore();
  try {
    const a = (await handle(store, { do: 'create', name: 'Ann' })).body, code = a.game.code;
    const b = (await handle(store, { do: 'join', code, name: 'Bo' })).body;
    let g = (await handle(store, { do: 'start', code, token: a.token, v: b.game.v, top: 'r5', color: 'r', turn: 0 })).body.game;
    const [x, y] = await Promise.all([handle(store, { do: 'hand', code, token: b.token, v: g.v, hand: BO }), handle(store, { do: 'hand', code, token: a.token, v: g.v, hand: ANN })]);
    assert.deepEqual([x.status, x.body.advice, y.body.advice.card], [200, null, 'wW']);
    const v = g.v;
    g = (await handle(store, { do: 'play', code, token: a.token, v, card: 'wW', color: 'y' })).body.game;
    await handle(store, { do: 'end', code, token: a.token, v: g.v });
    const t = (await store.getWithMetadata(code, { type: 'json' })).data;
    assert.equal(finishedRound(t, a.token, { id: g.id }).turns[0].advice_card, 'wW');
  } finally { await stop(); }
});

test('the version matches the files, so phones know when to update', () => {
  const { now, want } = check();
  assert.equal(now, want, 'run npm run stamp');
  assert.equal(view(start(), 't0').app, E.VERSION);
});

test('after drawing by choice, only the drawn card is suggested', () => {
  let t = takeHand(takeHand(start(), 1, BO).table, 0, ['r1', 'r2', 'g1', 'g2', 'y1', 'y2', 'b1'], 1).table;
  t = act(t, 0, { do: 'draw' });
  assert.deepEqual(t.players[0].lack, {}, 'a draw by choice gives nothing away');
  for (const drew of ['r9', 'g7']) {
    const r = takeHand(t, 0, ['r1', 'r2', 'g1', 'g2', 'y1', 'y2', 'b1', drew], 2);
    assert.equal(r.advice?.card, drew === 'r9' ? drew : undefined);
    assert.equal(view(r.table, 't0').drawn, drew);
    assert.equal(view(r.table, 't1').drawn, null);
  }
});

test('drawing on purpose is not suggested again until three cards have been played', () => {
  const s = { hand: ['r3', 'gD', 'wF'], top: 'g4', color: 'g', others: [6], known: [['r0', 'r2', 'r7', 'r9', 'y9', 'wF']] };
  assert(E.advise({ ...s, mayDraw: true }).some(p => p.move === 'draw'));
  assert(!E.advise(s).some(p => p.move));
  let t = takeHand(start(), 0, ['r1', 'r2', 'r3', 'r4', 'g2', 'y1', 'y2'], 1).table;
  t = act(t, 0, { do: 'draw' });
  assert.equal(t.players[0].wait, 3);
  assert.equal(play(t, 0, 'r1').players[0].wait, 2);
  assert(!JSON.stringify(view(t, 't1')).includes('wait'));
});

const withRules = (rules, top = 'r5', n = 2) => {
  let t = join(newTable('ABCD', 'P0', 't0'), 'P1', 't1');
  if (n > 2) t = join(t, 'P2', 't2');
  return act(t, 0, { do: 'start', top, color: top[0], turn: 0, rules });
};

test('stacking: passes the cards on until someone takes them', () => {
  let t = play(withRules({ two: true, mix: true }, 'r5', 3), 0, 'rD');
  assert.deepEqual([t.turn, t.due, t.players[1].count], [1, 2, 7]);
  assert.throws(() => play(t, 1, 'r7'), /take 2/);
  assert.throws(() => act(t, 1, { do: 'draw' }), /take 2/);
  t = play(t, 1, 'bD');
  assert.deepEqual([t.turn, t.due], [2, 4]);
  const u = act(t, 2, { do: 'take' });
  assert.deepEqual([u.turn, u.due, u.players[2].count, u.last.drew], [0, 0, 11, 4]);
  assert.deepEqual([act(u, 0, { do: 'undo' }).due, act(u, 0, { do: 'undo' }).turn], [4, 2]);
  assert.equal(play(u, 0, 'b3').turn, 1);
  // +4 on +2 is on, but +4 on +4 is off, so the stack ends there.
  const w = play(t, 2, 'wF', 'g');
  assert.deepEqual([w.due, w.players[0].count, w.turn], [0, 6 + 8, 1]);
});

test('stacking: each rule only allows its own cards', () => {
  const can = (rules, top, card) => E.stacks(card, top, rules);
  assert.deepEqual([can({ two: true }, 'rD', 'bD'), can({ two: true }, 'rD', 'wF'), can({ two: true }, 'wF', 'wF')], [true, false, false]);
  assert.deepEqual([can({ four: true }, 'wF', 'wF'), can({ four: true }, 'rD', 'wF'), can({ mix: true }, 'rD', 'wF')], [true, false, true]);
  for (const r of [{ two: true, four: true, mix: true }, {}]) assert.equal(can(r, 'wF', 'rD'), false);
  const off = play(withRules({}), 0, 'rD');
  assert.deepEqual([off.due, off.players[1].count, off.turn], [0, 9, 0]);
});

test('stacking advice: only stacks or taking the cards, and nothing without a stack', () => {
  const s = { top: 'wF', color: 'b', due: 4, rules: { four: true }, others: [5], known: [BO.slice(0, 5)] };
  assert.deepEqual(E.advise({ ...s, hand: ['b1', 'b2', 'wW'] }), []);
  const plays = E.advise({ ...s, hand: ['b1', 'b2', 'wF'] });
  assert(plays.every(p => p.card === 'wF' || p.move === 'take'));
  assert.equal(plays[0].card, 'wF');
});

const HANDS = [['r0', 'r7', 'b1', 'b2', 'g1', 'g2', 'y1'], ['b3', 'b4', 'b6', 'b7', 'b8', 'g9', 'g8'], ['y3', 'y4', 'y6', 'y8', 'y9', 'g3', 'g4']];
const dealt = (rules, n) => HANDS.slice(0, n).reduce((t, h, i) => takeHand(t, i, h, 1000 + i).table, withRules(rules, 'r5', n));

test('a 0 passes every hand on, and undo brings them back', () => {
  const t = play(dealt({ zero: true }, 3), 0, 'r0');
  assert.deepEqual(t.players.map(p => p.hand), [HANDS[2], HANDS[0].slice(1), HANDS[1]]);
  assert.deepEqual([t.players.map(p => p.count), t.turn, t.swaps], [[7, 6, 7], 1, 1]);
  assert.deepEqual(view(t, 't1').hand, HANDS[0].slice(1));
  assert(view(t, 't1').handAt > 1001);
  const u = act(t, 1, { do: 'undo' });
  assert.deepEqual([u.players.map(p => p.hand), u.swaps], [HANDS, 2]);
  assert.deepEqual(play(dealt({}, 3), 0, 'r0').players[1].hand, HANDS[1]);
});

test('a 7 swaps with the person picked, but not on the last card', () => {
  const go = (t, other) => act(t, 0, { do: 'play', card: 'r7', color: 'r', with: other });
  const t = dealt({ seven: true }, 3), left = HANDS[0].filter(c => c !== 'r7');
  assert.throws(() => go(t), /Pick who/);
  assert.throws(() => go(t, 0), /Pick who/);
  assert.deepEqual(go(t, 2).players.map(p => p.hand), [HANDS[2], HANDS[1], left]);
  assert.deepEqual(go(dealt({ seven: true }, 2)).players[1].hand, left);
  const last = takeHand(act(t, 0, { do: 'count', count: 1 }), 0, ['r7'], 3000).table;
  assert.equal(go(last).winner, 'P0');
});

test('advice names who to swap with, and gives nothing else away', () => {
  let t = act(dealt({ seven: true }, 3), 2, { do: 'count', count: 1 });
  t = takeHand(t, 2, ['r9'], 5000).table;
  const { advice, table } = takeHand(t, 0, ['r7', 'y2', 'b1', 'b2', 'g1', 'g2', 'y1'], 5000);
  assert.deepEqual([advice.card, advice.with], ['r7', 2]);
  assert.match(advice.why.join(), /give away 6 cards and get 1 card/);
  assert(!JSON.stringify([advice, view(table, 't0')]).includes('"r9"'));
});

test('draw until a card fits: keep going, then it must be played', () => {
  let t = takeHand(withRules({ until: true }), 0, BO, 1).table;
  t = act(t, 0, { do: 'draw' });
  assert.throws(() => act(t, 0, { do: 'pass' }), /Keep drawing/);
  t = takeHand(t, 0, [...BO, 'g1'], 2);
  assert.equal(t.advice, null);
  t = takeHand(act(t.table, 0, { do: 'draw' }), 0, [...BO, 'g1', 'r9'], 3);
  assert.equal(t.advice.card, 'r9');
  assert.throws(() => act(t.table, 0, { do: 'draw' }), /fits, so play it/);
  assert.equal(play(t.table, 0, 'r9').players[0].count, 8);
  assert.throws(() => act(act(withRules({}), 0, { do: 'draw' }), 0, { do: 'draw' }), /already drew/);
});

test('keeps the card the other player cannot answer, as in a real round', () => {
  // Blue 1 lets them play red 1, then red +2 to win. Blue 2 does not.
  const s = { hand: ['y2', 'y7', 'b1', 'b2'], top: 'b0', color: 'b', others: [2], known: [['r1', 'rD']], seen: ['y3', 'yR', 'y4', 'y5', 'g5', 'g1', 'b1', 'b9', 'bS'] };
  const [best, next] = E.advise(s, 3000);
  assert.equal(best.card, 'b2');
  assert(best.chance > next.chance + 0.1);
});

test('the draw pile count follows draws, corrections and reshuffles', () => {
  let t = start();
  assert.equal(view(t, 't0').deck, 93);
  t = act(t, 0, { do: 'draw' });
  assert.equal(view(t, 't1').deck, 92);
  t = act(t, 0, { do: 'count', count: 10 });
  assert.equal(view(t, 't1').deck, 90);
  t = act({ ...t, deck: 0, pile: ['r1', 'r2', 'r3'], drew: false }, 0, { do: 'draw' });
  assert.deepEqual([view(t, 't1').seen, view(t, 't1').deck], [[], 89 + 0]);
});

test('says whose cards are missing, and uses the ones it has', () => {
  let t = takeHand(start(), 0, ANN).table;
  assert.deepEqual(view(t, 't1').players.map(p => p.ready), [true, false]);
  t = play(takeHand(t, 1, BO).table, 0, 'wF', 'y');
  assert.deepEqual(view(t, 't0').players.map(p => [p.count, p.ready]), [[6, false], [11, false]]);
  const s = { hand: ['wW', 'b1', 'y2'], top: 'r5', color: 'r', others: [6] };
  assert.equal(E.advise({ ...s, known: [['b3', 'b4', 'b6', 'b7']] })[0].color, 'y');
});
