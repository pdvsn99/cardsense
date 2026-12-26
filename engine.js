// CardSense advice engine. No screen code here, so a camera can feed it later.
// A card is two letters: colour (r y g b, or w for wild) + value.
// Values: 0-9, S skip, R reverse, D draw two, W wild, F wild draw four.
(function (root) {
  const COLORS = ['r', 'y', 'g', 'b'];
  const COLOR_NAMES = { r: 'red', y: 'yellow', g: 'green', b: 'blue' };
  const VALUE_NAMES = { S: 'skip', R: 'reverse', D: 'draw two' };

  // Quick rules of thumb, used for the imaginary players inside advise().
  // tools/simulate.js --tune found these numbers by playing thousands of rounds.
  const WEIGHTS = {
    follow: 0.25,   // more cards left in the colour I leave in play
    match: 0.125,   // more cards left with the same number or symbol
    keepWild: 16,   // cost of spending a wild
    keepFour: 20,   // cost of spending a wild draw four
    action: 0.25,   // skipping someone is mildly good at any time
    danger: 4,      // ...and much better when the next player is nearly out
    reverse: 0.5,   // turn play towards whoever holds more cards
  };

  const isWild = c => c[0] === 'w';
  const copies = c => (isWild(c) ? 4 : c[1] === '0' ? 1 : 2);
  const name = c => c === 'wW' ? 'wild' : c === 'wF' ? 'wild draw four'
    : COLOR_NAMES[c[0]] + ' ' + (VALUE_NAMES[c[1]] || c[1]);

  function fullDeck() {
    const deck = [];
    for (const c of COLORS) for (const v of '0123456789SRD')
      for (let i = 0; i < copies(c + v); i++) deck.push(c + v);
    for (let i = 0; i < 4; i++) deck.push('wW', 'wF');
    return deck;
  }

  // color is the colour in play, which matters after a wild.
  function canPlay(card, hand, top, color) {
    if (card === 'wW') return true;
    if (card === 'wF') return !hand.some(c => c[0] === color);
    return card[0] === color || (!isWild(top) && card[1] === top[1]);
  }

  const threat = n => (n <= 1 ? 3 : n === 2 ? 2 : n === 3 ? 1 : 0);

  // others: how many cards each opponent holds, in turn order, next player first.
  // Returns every legal play, best first, by rules of thumb alone.
  function suggest({ hand, top, color, others }, w = WEIGHTS) {
    const next = others[0], prev = others[others.length - 1];
    const heads = others.length === 1;
    const plays = [];
    for (const card of new Set(hand)) {
      if (!canPlay(card, hand, top, color)) continue;
      const rest = hand.slice();
      rest.splice(rest.indexOf(card), 1);
      for (const c of isWild(card) ? COLORS : [card[0]]) {
        const v = card[1];
        const same = rest.filter(x => x[0] === c).length;
        let s = w.follow * same;
        if (!isWild(card)) s += w.match * rest.filter(x => x[1] === v).length;
        if (v === 'W') s -= w.keepWild;
        if (v === 'F') s -= w.keepFour;
        const skips = 'SDF'.includes(v) || (v === 'R' && heads);
        if (skips) s += w.action + w.danger * threat(next);
        if (v === 'R' && !heads) s += w.reverse * (threat(next) - threat(prev));
        if (!rest.length) s = 1000;
        plays.push({ card, color: c, score: s });
      }
    }
    return plays.sort((a, b) => b.score - a.score);
  }

  // The same choice as suggest()[0], counted in one pass. advise() calls this
  // hundreds of thousands of times, so it avoids building lists.
  function quick({ hand, top, color, others }, w = WEIGHTS) {
    const next = threat(others[0]), prev = threat(others[others.length - 1]);
    const heads = others.length === 1, topWild = isWild(top);
    const inColor = { r: 0, y: 0, g: 0, b: 0, w: 0 }, inValue = {};
    for (const c of hand) { inColor[c[0]]++; inValue[c[1]] = (inValue[c[1]] || 0) + 1; }
    let best, bestScore = -Infinity;
    for (const card of hand) {
      const k = card[0], v = card[1], wild = k === 'w';
      if (wild ? v === 'F' && inColor[color] : k !== color && (topWild || v !== top[1])) continue;
      if (hand.length === 1) return { card, color: wild ? 'r' : k };
      let c = k, s;
      if (wild) {
        c = 'r';
        for (const x of COLORS) if (inColor[x] > inColor[c]) c = x;
        s = w.follow * inColor[c] - (v === 'W' ? w.keepWild : w.keepFour);
      } else s = w.follow * (inColor[k] - 1) + w.match * (inValue[v] - 1);
      if (v === 'S' || v === 'D' || v === 'F' || (v === 'R' && heads)) s += w.action + w.danger * next;
      else if (v === 'R') s += w.reverse * (next - prev);
      if (s > bestScore) { bestScore = s; best = { card, color: c }; }
    }
    return best;
  }

  function explain({ card, color: c }, { hand, others }) {
    const next = others[0], prev = others[others.length - 1], heads = others.length === 1;
    const rest = hand.slice();
    rest.splice(rest.indexOf(card), 1);
    const same = rest.filter(x => x[0] === c).length;
    if (!rest.length) return ['It is your last card, so you win the round.'];
    const why = [], v = card[1];
    const left = n => n + (n === 1 ? ' card' : ' cards');
    const effect = v === 'D' ? 'draw two and miss a turn' : v === 'F' ? 'draw four and miss a turn'
      : v === 'S' || (v === 'R' && heads) ? 'miss a turn' : '';
    if (effect) why.push(next <= 3
      ? `The next player is down to ${left(next)}. This makes them ${effect}.`
      : `It makes the next player ${effect}.`);
    if (v === 'R' && !heads && threat(next) > threat(prev))
      why.push(`It turns play away from the next player, who is down to ${left(next)}.`);
    if (same) why.push(`You have ${left(same).replace('card', COLOR_NAMES[c] + ' card')} left to follow it with.`);
    if (!isWild(card) && rest.some(isWild)) why.push('It saves your wild for when you are stuck.');
    if (isWild(card) && !same) why.push('A wild card gets you out of having nothing better to play.');
    if (!why.length) why.push('It is the best fit for the cards you have left.');
    return why;
  }

  // Repeatable random numbers, so the same hand always gets the same advice.
  function random(seed) {
    return () => {
      seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const shuffle = (a, rnd) => {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };

  // Plays a round to the end and returns the winner's seat, or -1 if it stalls.
  // g: { hands, deck, discard, color, turn, dir }, changed as it goes.
  // players: one function per seat, (state, rnd) => { card, color } or nothing to draw.
  // first: a play the current seat is made to start with.
  function finish(g, players, rnd, first) {
    const n = players.length, { hands, deck, discard } = g;
    const seat = k => (((g.turn + g.dir * k) % n) + n) % n;
    const draw = (who, count) => {
      while (count--) {
        if (!deck.length) deck.push(...shuffle(discard.splice(0, discard.length - 1), rnd));
        if (!deck.length) return;
        hands[who].push(deck.pop());
      }
    };
    for (let t = 0; t < 1000; t++) {
      const hand = hands[g.turn], top = discard[discard.length - 1], others = [];
      for (let k = 1; k < n; k++) others.push(hands[seat(k)].length);
      const state = { hand, top, color: g.color, others };
      let play = first || players[g.turn](state, rnd);
      first = null;
      // Nothing to play: draw one. Only the drawn card can now be legal.
      if (!play) { draw(g.turn, 1); play = players[g.turn](state, rnd); }
      let step = 1;
      if (play) {
        if (!canPlay(play.card, hand, top, g.color)) throw new Error('illegal play ' + play.card);
        hand.splice(hand.indexOf(play.card), 1);
        discard.push(play.card);
        g.color = play.color;
        const v = play.card[1];
        if (!hand.length) return g.turn;
        if (v === 'R') { if (n === 2) step = 2; else g.dir = -g.dir; }
        if (v === 'S' || v === 'D' || v === 'F') step = 2;
        if (v === 'D') draw(seat(1), 2);
        if (v === 'F') draw(seat(1), 4);
      }
      g.turn = seat(step);
    }
    return -1;
  }

  // The main advice. Tries each legal play in many imaginary rounds, dealing the
  // unseen cards at random each time. A few rounds are mostly luck, so it starts
  // from the rules of thumb and trusts the rounds more as they add up. Returns plays, best first, each with
  // chance (estimated chance of winning the round) and why (plain sentences).
  function advise(state, rounds = 1000) {
    const { hand, top, color, others } = state;
    let plays = suggest(state);
    if (!plays.length) return [];
    // Only consider calling a colour I hold, if I hold any.
    const mine = COLORS.filter(c => hand.some(x => x[0] === c));
    if (mine.length) plays = plays.filter(p => !isWild(p.card) || mine.includes(p.color));
    const unseen = fullDeck();
    for (const c of [...hand, top]) {
      const i = unseen.indexOf(c);
      if (i >= 0) unseen.splice(i, 1);
    }
    const everyone = Array(others.length + 1).fill(s => quick(s));
    plays = plays.map(p => ({ ...p, wins: 0, tried: 0 }));
    const deal = random(7);
    let running = plays;
    const TRUST = 600;        // rounds needed before they outweigh the rules
    const PER_POINT = 0.005;  // one rule point is worth about half a percent
    const average = f => plays.reduce((t, p) => t + f(p), 0) / plays.length;
    const estimate = () => {
      const mean = average(p => p.wins / p.tried), middle = average(p => p.score);
      for (const p of plays) {
        const luck = p.wins / p.tried - mean, rule = PER_POINT * (p.score - middle);
        p.chance = Math.min(1, Math.max(0, mean + (p.tried * luck + TRUST * rule) / (p.tried + TRUST)));
      }
    };
    for (let i = 0; i < rounds; i++) {
      // Drop the weaker half at a quarter and at half way, to spend time on close calls.
      if ((i === rounds >> 2 || i === rounds >> 1) && running.length > 2) {
        estimate();
        running = running.slice().sort((a, b) => b.chance - a.chance).slice(0, Math.max(2, Math.ceil(running.length / 2)));
      }
      const deck = shuffle(unseen.slice(), deal);
      const dealt = others.map(k => deck.splice(0, k));
      const seed = Math.floor(deal() * 1e9);
      for (const p of running) {
        const g = { hands: [hand.slice(), ...dealt.map(h => h.slice())], deck: deck.slice(), discard: [top], color, turn: 0, dir: 1 };
        if (finish(g, everyone, random(seed), p) === 0) p.wins++;
        p.tried++;
      }
    }
    if (hand.length === 1) return [{ card: plays[0].card, color: plays[0].color, chance: 1, why: explain(plays[0], state) }];
    estimate();
    return plays
      .sort((a, b) => b.chance - a.chance)
      .map(p => ({ card: p.card, color: p.color, chance: p.chance, why: explain(p, state) }));
  }

  const api = { COLORS, COLOR_NAMES, WEIGHTS, isWild, copies, name, fullDeck, canPlay, suggest, quick, advise, finish, random, shuffle };
  if (typeof module !== 'undefined') module.exports = api;
  else root.CardSense = api;
})(this);
