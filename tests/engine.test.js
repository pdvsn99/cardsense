// Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const E = require('../public/engine.js');
const S = require('../tools/simulate.js');
const state = (hand, top, others = [7, 7, 7], color = top[0]) => ({ hand, top, color, others });

test('a deck is the official 108 cards', () => assert.equal(E.fullDeck().length, 108));

test('matches by colour, number or symbol', () => {
  assert(E.canPlay('r5', ['r5'], 'r9', 'r'));
  assert(E.canPlay('b9', ['b9'], 'r9', 'r'));
  assert(E.canPlay('bS', ['bS'], 'rS', 'r'));
  assert(!E.canPlay('b5', ['b5'], 'r9', 'r'));
});

test('after a wild only the called colour counts', () => {
  assert(E.canPlay('g1', ['g1'], 'wW', 'g'));
  assert(!E.canPlay('r1', ['r1'], 'wW', 'g'));
});

test('wild draw four needs no card of the colour in play', () => {
  assert(!E.canPlay('wF', ['wF', 'r1'], 'r9', 'r'));
  assert(E.canPlay('wF', ['wF', 'b9'], 'r9', 'r'));
});

test('says nothing when you must draw', () => assert.deepEqual(E.advise(state(['b5', 'g1'], 'r9')), []));

test('playing the last card is a certain win', () => assert.equal(E.advise(state(['r5'], 'r9'))[0].chance, 1));

test('stops a next player who has one card left', () =>
  assert.equal(E.advise(state(['r5', 'rD', 'r7', 'b1'], 'r9', [1, 7, 7]))[0].card, 'rD'));

test('with two cards left, keeps the wild for the finish', () =>
  assert.equal(E.advise(state(['r5', 'wW'], 'r9'))[0].card, 'r5'));

test('the fast rules agree with the readable ones, and advice is always legal', () => {
  const rnd = E.random(3);
  for (let i = 0; i < 3000; i++) {
    const deck = E.shuffle(E.fullDeck(), rnd);
    const top = deck.pop(), hand = deck.splice(0, 1 + Math.floor(rnd() * 9));
    const others = Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => 1 + Math.floor(rnd() * 7));
    const s = state(hand, top, others, E.isWild(top) ? 'g' : top[0]);
    const slow = E.suggest(s), fast = E.quick(s);
    assert.equal(!!fast, slow.length > 0);
    if (!fast) continue;
    const same = slow.find(p => p.card === fast.card && p.color === fast.color);
    assert.equal(same.score, slow[0].score);
    if (i < 100) for (const p of E.advise(s, 20)) assert(E.canPlay(p.card, hand, top, s.color));
  }
});

test('rounds finish and no cards are lost', () => {
  const rnd = E.random(1), quick = s => E.quick(s);
  for (let i = 0; i < 300; i++) {
    const deck = E.shuffle(E.fullDeck(), rnd);
    const g = { hands: [0, 1, 2].map(() => deck.splice(0, 7)), discard: ['r5'], color: 'r', turn: 0, dir: 1 };
    deck.splice(deck.indexOf('r5') >= 0 ? deck.indexOf('r5') : 0, 1);
    g.deck = deck;
    const total = deck.length + 22;
    assert.notEqual(E.finish(g, [quick, quick, quick], rnd), -1);
    assert.equal(g.deck.length + g.discard.length + g.hands.flat().length, total);
  }
  assert(S.playRound([quick, quick], rnd) >= 0);
});
