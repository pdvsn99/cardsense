import test from 'node:test';
import assert from 'node:assert';
import { newTable, join, act, view } from '../netlify/lib/table.mjs';
import { finishedRound } from '../netlify/lib/history.mjs';

const start = () => act(join(newTable('ABCD', 'Ann', 't0'), 'Bo', 't1'), 0, { do: 'start', top: 'r5', color: 'r', turn: 0 });
const play = (t, me, card, color = card[0]) => act(t, me, { do: 'play', card, color });
const SEVEN = ['r1', 'r2', 'r3', 'r4', 'r6', 'r7', 'r8'];

test('hands are refused until the round is over, and only from its players', () => {
  const t = play(start(), 0, 'r1'), id = t.rec.id, over = act(t, 1, { do: 'end' });
  assert.equal(finishedRound(t, 't0', { id }), null);
  assert.equal(finishedRound(over, 'guess', { id }), null);
  assert.equal(finishedRound(over, '', { id }), null);
  assert(finishedRound(over, 't0', { id }));
});

test('a phone can only add its own hands, and only believable ones', () => {
  const t = start(), v = t.v, id = t.rec.id;
  let u = play(t, 0, 'r1');
  const v2 = u.v;
  u = act(play(u, 1, 'r9'), 0, { do: 'end' });
  const turns = [{ v, hand: SEVEN, advice: { card: 'r1', color: 'r', chance: 0.5 } }, { v: v2, hand: SEVEN }];
  const r = finishedRound(u, 't0', { id, turns });
  assert.deepEqual([r.turns[0].hand, r.turns[0].advice_card, r.turns[1].hand], [SEVEN, 'r1', undefined]);
  assert.equal(finishedRound(u, 't0', { id, turns: [{ v, hand: ['r1'] }] }).turns[0].hand, undefined);
  assert.equal(finishedRound(u, 't0', { id, turns: [{ v, hand: Array(7).fill('<x>') }] }).turns[0].hand, undefined);
  assert(!JSON.stringify(r).includes('t0'));
  assert(!JSON.stringify(view(u, 't0')).includes('moves'));
});

test('undone moves are not in the history, and the previous round can still be saved', () => {
  let t = play(start(), 0, 'r1');
  t = act(t, 0, { do: 'undo' });
  t = act(t, 0, { do: 'count', count: 1 });
  t = play(t, 0, 'r2');
  const id = t.rec.id;
  t = act(t, 1, { do: 'start', top: 'b1', color: 'b', turn: 1 });
  const r = finishedRound(t, 't1', { id });
  assert.deepEqual([r.winner_seat, ...r.turns.map(m => m.card ?? m.type)], [0, 'count', 'r2']);
  assert.equal(finishedRound(t, 't1', { id: t.rec.id }), null);
});

test('a game started before rounds were saved still plays on', () => {
  const { rec, done, ...old } = start();
  const over = act(play(old, 0, 'r1'), 1, { do: 'end' });
  assert.equal(finishedRound(over, 't0', { id: undefined }), null);
});

test('camera guesses are saved with the round, and nonsense is dropped', () => {
  const over = act(play(start(), 0, 'r1'), 1, { do: 'end' }), id = over.done[0].id;
  const good = { v: 3, seat: 0, type: 'play', guessed: ['r6'], answer: 'no', actual: ['r9'], likeness: 0.9, margin: 0.1, open: true };
  const r = finishedRound(over, 't0', { id, guesses: [good, { ...good, guessed: ['<x>'] }, { ...good, type: 'x' }, { ...good, answer: 'maybe' }, null] });
  const { open, ...clean } = good;
  assert.deepEqual(r.guesses, [clean]);
  assert.equal('guesses' in finishedRound(over, 't0', { id }), false);
});
