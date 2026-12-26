import test from 'node:test';
import assert from 'node:assert';
import { newTable, join, act, view } from '../netlify/lib/table.mjs';
import { handle } from '../netlify/lib/handle.mjs';
import { localStore } from '../tools/dev-server.mjs';

const round = (names, top = 'r5', turn = 0) => {
  let t = newTable('ABCD', names[0], 't0');
  names.slice(1).forEach((n, i) => { t = join(t, n, 't' + (i + 1)); });
  return act(t, 0, { do: 'start', top, color: top[0], turn });
};
const play = (t, me, card, color = card[0]) => act(t, me, { do: 'play', card, color });
const counts = t => t.players.map(p => p.count);

test('two players: skip, reverse and draw two all give another turn', () => {
  for (const card of ['rS', 'rR', 'rD']) assert.equal(play(round(['Ann', 'Bo']), 0, card).turn, 0);
  assert.deepEqual(counts(play(round(['Ann', 'Bo']), 0, 'rD')), [6, 9]);
});

test('three players: reverse and skips land on the right person', () => {
  const t = round(['Ann', 'Bo', 'Cy']);
  assert.equal(play(t, 0, 'r1').turn, 1);
  assert.equal(play(t, 0, 'rR').turn, 2);
  assert.equal(play(t, 0, 'rS').turn, 2);
  const four = play(t, 0, 'wF', 'b');
  assert.deepEqual([four.turn, four.color, ...counts(four)], [2, 'b', 6, 11, 7]);
});

test('only the right player can play, and only a card that fits', () => {
  const t = round(['Ann', 'Bo']);
  assert.throws(() => play(t, 1, 'r1'), /Ann's turn/);
  assert.throws(() => play(t, 0, 'b1'), /does not go/);
});

test('draw then pass', () => {
  const t = round(['Ann', 'Bo']);
  assert.throws(() => act(t, 0, { do: 'pass' }), /Draw a card/);
  const drawn = act(t, 0, { do: 'draw' });
  assert.throws(() => act(drawn, 0, { do: 'draw' }), /already drew/);
  const passed = act(drawn, 0, { do: 'pass' });
  assert.deepEqual([passed.turn, ...counts(passed)], [1, 8, 7]);
});

test('undo puts everything back', () => {
  const t = round(['Ann', 'Bo', 'Cy']);
  const back = act(play(t, 0, 'rD'), 1, { do: 'undo' });
  assert.deepEqual([back.top, back.color, back.turn, back.dir, ...counts(back)], ['r5', 'r', 0, 1, 7, 7, 7]);
  assert.equal(back.last.undone.card, 'rD');
});

test('last card wins, undo reopens the round, and another round can start', () => {
  let t = act(round(['Ann', 'Bo']), 0, { do: 'count', count: 1 });
  t = play(t, 0, 'r9');
  assert.deepEqual([t.status, t.winner], ['over', 'Ann']);
  const back = act(t, 1, { do: 'undo' });
  assert.deepEqual([back.status, back.winner, back.players[0].count], ['playing', null, 1]);
  const again = act(t, 1, { do: 'start', top: 'b2', color: 'b', turn: 1 });
  assert.deepEqual([again.round, again.status, ...counts(again)], [2, 'playing', 7, 7]);
});

test('leaving keeps the turn with the right person', () => {
  const t = round(['Ann', 'Bo', 'Cy'], 'r5', 2);
  const next = x => x.players[x.turn].name;
  assert.equal(next(act(t, 0, { do: 'leave' })), 'Cy');
  assert.equal(next(act(t, 2, { do: 'leave' })), 'Ann');
  assert.equal(next(act({ ...t, dir: -1 }, 2, { do: 'leave' })), 'Bo');
  assert.equal(next(act({ ...t, dir: -1, turn: 0 }, 0, { do: 'leave' })), 'Cy');
});

test('phones never receive anyone\'s secret token', () => {
  const seen = JSON.stringify(view(round(['Ann', 'Bo']), 't1'));
  assert(!seen.includes('t0') && !seen.includes('t1') && seen.includes('"me":1'));
});

test('with real storage: join by code, and two taps at once count only once', async () => {
  const { store, stop } = await localStore();
  try {
    const a = (await handle(store, { do: 'create', name: 'Ann' })).body;
    const code = a.game.code;
    // Three people joining at the same moment must all get in.
    const joined = await Promise.all(['Bo', 'Cy', 'Di'].map(name => handle(store, { do: 'join', code: code.toLowerCase(), name })));
    assert.deepEqual(joined.map(r => r.status), [200, 200, 200]);
    assert.equal((await handle(store, { do: 'join', code, name: 'bo' })).status, 400);
    const see = (await handle(store, { do: 'see', code, token: a.token })).body.game;
    assert.equal(see.players.length, 4);
    const start = (await handle(store, { do: 'start', code, token: a.token, v: see.v, top: 'r5', color: 'r', turn: 0 })).body.game;
    const tap = { do: 'draw', code, token: a.token, v: start.v };
    const both = await Promise.all([handle(store, tap), handle(store, tap)]);
    assert.deepEqual(both.map(r => r.status).sort(), [200, 409]);
    assert.equal((await handle(store, { do: 'see', code })).body.game.players[0].count, 8);
    assert.equal((await handle(store, { do: 'see', code: 'ZZZZ' })).status, 404);
    assert.equal((await handle(store, { ...tap, token: 'guess' })).status, 403);
  } finally { await stop(); }
});
