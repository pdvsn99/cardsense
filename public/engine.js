// CardSense advice engine. No screen code here, so a camera can feed it later.
// A card is two letters: colour (r y g b, or w for wild) + value.
// Values: 0-9, S skip, R reverse, D draw two, W wild, F wild draw four.
(function (root) {
  // Phones compare this with the server's copy and reload themselves when it differs.
  // It is a fingerprint of the files in public. Run  npm run stamp  after changing them.
  const VERSION = 'a2be48d5';
  const COLORS = ['r', 'y', 'g', 'b'];
  const COLOR_NAMES = { r: 'red', y: 'yellow', g: 'green', b: 'blue' };
  const VALUE_NAMES = { S: 'skip', R: 'reverse', D: 'draw two' };

  // Quick rules of thumb, used for the imaginary players inside advise().
  // tools/simulate.js --tune found these numbers by playing thousands of rounds.
  const WEIGHTS = {
    follow: 0.5,    // more cards left in the colour I leave in play
    match: 0.126,   // more cards left with the same number or symbol
    keepWild: 8,    // cost of spending a wild
    keepFour: 20,   // cost of spending a wild draw four
    action: 0,      // skipping someone, at any time
    danger: 2,      // skipping someone who is nearly out
    reverse: 1,     // turn play towards whoever holds more cards
  };
  // With two players a skip or reverse gives another turn, so attack whenever
  // possible and otherwise just save the wilds.
  const DUEL = { follow: 0, match: 0, keepWild: 16, keepFour: 10, action: 0.063, danger: 0, reverse: 0 };
  const rulesFor = others => (others.length === 1 ? DUEL : WEIGHTS);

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

  // House rules: { two: +2 on +2, four: +4 on +4, mix: +4 on +2, zero: a 0 passes every
  // hand on, seven: a 7 swaps hands with someone, until: draw until a card fits }. While cards are due,
  // the next player may only add to the stack or take them all. A stacked +4 can be
  // played whatever else is in the hand.
  const stacks = (card, top, rules) => !!rules && (top[1] === 'D' ? (card[1] === 'D' && !!rules.two) || (card[1] === 'F' && !!rules.mix)
    : top[1] === 'F' && card[1] === 'F' && !!rules.four);
  const stackable = (v, rules) => !!rules && (v === 'D' ? !!(rules.two || rules.mix) : v === 'F' && !!rules.four);
  const legal = (card, s) => (s.due ? stacks(card, s.top, s.rules) : canPlay(card, s.hand, s.top, s.color));

  // How many cards I shed by swapping after playing this, or null if it swaps nothing.
  // k: who to swap with on a 7, counted in seats after me. Left out, it is the best one.
  const shed = (card, { hand, others, rules }, k) => {
    const v = card[1];
    if (!rules || hand.length < 2) return null;
    if (v === '0' && rules.zero) return hand.length - 1 - others[others.length - 1];
    if (v === '7' && rules.seven) return hand.length - 1 - (k ? others[k - 1] : Math.min(...others));
    return null;
  };
  const PER_CARD = 2;   // rule points for each card shed that way

  const threat = n => (n <= 1 ? 3 : n === 2 ? 2 : n === 3 ? 1 : 0);

  // others: how many cards each opponent holds, in turn order, next player first.
  // Returns every legal play, best first, by rules of thumb alone.
  // only: the card just drawn, when that is the only one the rules let me play.
  function suggest({ hand, top, color, others, only, due, rules }, w = rulesFor(others)) {
    const next = others[0], prev = others[others.length - 1];
    const heads = others.length === 1;
    const plays = [];
    for (const card of new Set(hand)) {
      if (only && card !== only || !legal(card, { hand, top, color, due, rules })) continue;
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
        const swaps = shed(card, { hand, others, rules }) !== null;
        // On a 7, each person I could swap with is a different play.
        for (const k of swaps && v === '7' ? others.keys() : [-1]) {
          const extra = swaps ? PER_CARD * shed(card, { hand, others, rules }, k + 1) : 0;
          plays.push({ card, color: c, score: s + extra, ...(k >= 0 && { swap: k + 1 }) });
        }
      }
    }
    return plays.sort((a, b) => b.score - a.score);
  }

  // The same choice as suggest()[0], counted in one pass. advise() calls this
  // hundreds of thousands of times, so it avoids building lists.
  function quick({ hand, top, color, others, only, due, rules }, w = rulesFor(others)) {
    const next = threat(others[0]), prev = threat(others[others.length - 1]);
    const heads = others.length === 1, topWild = isWild(top);
    const inColor = { r: 0, y: 0, g: 0, b: 0, w: 0 }, inValue = {};
    for (const c of hand) { inColor[c[0]]++; inValue[c[1]] = (inValue[c[1]] || 0) + 1; }
    let best, bestScore = -Infinity;
    for (const card of hand) {
      if (only && card !== only) continue;
      const k = card[0], v = card[1], wild = k === 'w';
      if (due ? !stacks(card, top, rules) : wild ? v === 'F' && inColor[color] : k !== color && (topWild || v !== top[1])) continue;
      if (hand.length === 1) return { card, color: wild ? 'r' : k };
      let c = k, s;
      if (wild) {
        c = 'r';
        for (const x of COLORS) if (inColor[x] > inColor[c]) c = x;
        s = w.follow * inColor[c] - (v === 'W' ? w.keepWild : w.keepFour);
      } else s = w.follow * (inColor[k] - 1) + w.match * (inValue[v] - 1);
      if (v === 'S' || v === 'D' || v === 'F' || (v === 'R' && heads)) s += w.action + w.danger * next;
      else if (v === 'R') s += w.reverse * (next - prev);
      if (rules && (v === '0' || v === '7')) s += PER_CARD * shed(card, { hand, others, rules });
      if (s > bestScore) { bestScore = s; best = { card, color: c }; }
    }
    return best;
  }

  // How a player who can see every hand plays: like quick(), but also looks at
  // whether the next player could answer. Used when the real hands are known.
  const OPEN = {
    2: { follow: 0.5, keepWild: 32, keepFour: 12, again: 1.5, block: 3, out: 270 },
    4: { follow: 1.5, keepWild: 8, keepFour: 16, again: 1, block: 1, out: 180 },
  };
  function sharp({ hand, top, color, others, after, only, due, rules }, w = OPEN[others.length === 1 ? 2 : 4]) {
    if (hand.length === 1) return quick({ hand, top, color, others, only, due, rules });
    const heads = others.length === 1, topWild = isWild(top);
    const inColor = { r: 0, y: 0, g: 0, b: 0, w: 0 };
    for (const c of hand) inColor[c[0]]++;
    // Can the player k seats on answer a card of this colour and value?
    const answers = (k, col, v) => {
      for (const c of after(k)) if (c[0] === col || c[0] === 'w' || c[1] === v) return true;
      return false;
    };
    let best, bestScore = -Infinity;
    for (const card of hand) {
      if (only && card !== only) continue;
      const k = card[0], v = card[1], wild = k === 'w';
      if (due ? !stacks(card, top, rules) : wild ? v === 'F' && inColor[color] : k !== color && (topWild || v !== top[1])) continue;
      const skips = v === 'S' || v === 'D' || v === 'F' || (v === 'R' && heads);
      for (const c of wild ? COLORS : [k]) {
        let s = w.follow * (inColor[c] - (wild ? 0 : 1)) - (v === 'W' ? w.keepWild : v === 'F' ? w.keepFour : 0);
        const swap = rules && (v === '0' || v === '7') ? shed(card, { hand, others, rules }) : null;
        if (swap !== null) s += PER_CARD * swap;
        else if (skips && heads) {
          // My turn again: worth it if I have something to go on with.
          s += w.again;
          if (inColor[c] > (wild ? 0 : 1)) s += w.block;
        } else {
          const n = skips ? 2 : v === 'R' ? others.length : 1;
          if (skips) s += w.again * (others[0] < 3 ? 3 : 1);
          if (!answers(n, c, wild ? '' : v)) s += w.block;
          else if (others[n - 1] === 1) s -= w.out;
        }
        // They could send it back with more on top.
        if (stackable(v, rules) && after(1).some(x => stacks(x, card, rules))) s -= 2 * w.again + w.block;
        if (s > bestScore) { bestScore = s; best = { card, color: c }; }
      }
    }
    return best;
  }

  // Only uses what everyone can see, so it never gives away someone's cards.
  function explain({ move, card, color: c, swap }, { hand, others, seen = [], due = 0, rules }) {
    if (move === 'draw') return ['You could play a card, but drawing did better when the app played out the round.', 'If the card you draw fits, you may still play it.'];
    if (move === 'take') return ['You could stack, but keeping your card did better when the app played out the round.'];
    const next = others[0], prev = others[others.length - 1], heads = others.length === 1;
    const rest = hand.slice();
    rest.splice(rest.indexOf(card), 1);
    const same = rest.filter(x => x[0] === c).length;
    if (!rest.length) return ['It is your last card, so you win the round.'];
    const why = [], v = card[1];
    const left = n => n + (n === 1 ? ' card' : ' cards');
    const effect = v === 'D' ? 'draw two and miss a turn' : v === 'F' ? 'draw four and miss a turn'
      : v === 'S' || (v === 'R' && heads) ? 'miss a turn' : '';
    if (stackable(v, rules)) why.push(`The next player must stack on it or take ${due + (v === 'D' ? 2 : 4)} cards and miss a turn.`);
    else if (due) why.push(`The next player must take ${due + (v === 'D' ? 2 : 4)} cards and miss a turn.`);
    else if (effect) why.push(next <= 3
      ? `The next player is down to ${left(next)}. This makes them ${effect}.`
      : `It makes the next player ${effect}.`);
    if (v === 'R' && !heads && threat(next) > threat(prev))
      why.push(`It turns play away from the next player, who is down to ${left(next)}.`);
    // Whatever I have left goes to someone else, so it no longer matters.
    const moved = shed(card, { hand, others, rules }, swap) !== null;
    if (moved) why.push(`You give away ${left(rest.length)} and get ${left(v === '0' ? prev : others[(swap || 1) - 1])}.`);
    if (same && !moved) why.push(`You have ${left(same).replace('card', COLOR_NAMES[c] + ' card')} left to follow it with.`);
    if (!isWild(card) && !moved && rest.some(isWild)) why.push('It saves your wild for when you are stuck.');
    if (isWild(card)) {
      const gone = seen.filter(x => x[0] === c).length;
      if (gone > 5) why.push(`${gone} of the 25 ${COLOR_NAMES[c]} cards have already been played.`);
    }
    if (!why.length) why.push('It did best when the app played out the rest of the round.');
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

  // What everyone can work out about a player's hand. lack.r = 0 means they hold no
  // red, because they had to draw on red. It counts up as they pick up new cards
  // that might be red. lack.w is the same for wilds. No entry means nobody knows.
  const lacks = {
    gain(lack, n) { for (const c in lack) lack[c] += n; },
    draw(lack, color) { lack[color] = 0; lack.w = 0; lacks.gain(lack, 1); },
    pass(lack, color) { lack[color] = 0; lack.w = 0; },
    // Straight after drawing, the only card that can be played is the new one.
    play(lack, drew) { if (drew) for (const c in lack) lack[c] = Math.max(0, lack[c] - 1); },
  };

  // Takes n cards from the end of a shuffled deck, keeping to what is known.
  function dealTo(deck, n, lack) {
    if (!lack || !Object.keys(lack).length) return deck.splice(-n, n);
    const hand = [], held = {};
    for (let i = deck.length - 1; i >= 0 && hand.length < n; i--) {
      const c = deck[i][0];
      if (c in lack && (held[c] || 0) >= lack[c]) continue;
      held[c] = (held[c] || 0) + 1;
      hand.push(deck.splice(i, 1)[0]);
    }
    while (hand.length < n && deck.length) hand.push(deck.pop());
    return hand;
  }

  // On a 0, everyone's hand goes to the next player. On a 7, two players swap.
  // lists: one entry per seat in each, such as the hands and what is known of them.
  function turnHands(n, dir, ...lists) {
    for (const list of lists) if (list) {
      const was = list.slice();
      for (let i = 0; i < n; i++) list[(((i + dir) % n) + n) % n] = was[i];
    }
  }
  function swapHands(a, b, ...lists) {
    for (const list of lists) if (list) [list[a], list[b]] = [list[b], list[a]];
  }

  // Plays a round to the end and returns the winner's seat, or -1 if it stalls.
  // g: { hands, deck, discard, color, turn, dir }, changed as it goes.
  // players: one function per seat, (state, rnd) => { card, color } or nothing to draw.
  // { move: 'draw' } draws on purpose, and { move: 'take' } takes the cards due.
  // g.rules and g.due: stacking, see stacks().
  // first: a play the current seat is made to start with.
  // g.lack: optional, one entry per seat. If given, it is kept up to date.
  function finish(g, players, rnd, first) {
    const n = players.length, { hands, deck, discard } = g;
    const seat = k => (((g.turn + g.dir * k) % n) + n) % n;
    const draw = (who, count) => {
      let c;
      while (count--) {
        if (!deck.length) deck.push(...shuffle(discard.splice(0, discard.length - 1), rnd));
        if (!deck.length) return c;
        hands[who].push(c = deck.pop());
        if (g.lack) lacks.gain(g.lack[who], 1);
      }
      return c;
    };
    // The hand of the player k seats after the current one.
    const after = k => hands[seat(k)];
    for (let t = 0; t < 1000; t++) {
      const hand = hands[g.turn], top = discard[discard.length - 1], others = [];
      for (let k = 1; k < n; k++) others.push(hands[seat(k)].length);
      const state = { hand, top, color: g.color, others, after, due: g.due, rules: g.rules };
      if (g.lack) {
        state.seen = discard.slice(0, -1);
        state.lack = others.map((_, k) => g.lack[seat(k + 1)]);
      }
      let play = first || players[g.turn](state, rnd);
      first = null;
      if (g.due && !play?.card) {
        draw(g.turn, g.due);
        g.due = 0;
        g.turn = seat(1);
        continue;
      }
      // Nothing to play, or drawing on purpose. Only the drawn card may be played now.
      let drew = false;
      if (!play?.card) {
        const lack = !play && g.lack?.[g.turn];
        do {
          if (lack) lacks.pass(lack, g.color);
          state.only = draw(g.turn, 1);
        } while (g.rules?.until && state.only && !canPlay(state.only, hand, top, g.color));
        drew = true;
        play = state.only ? players[g.turn](state, rnd) : null;
        if (lack && !play) lacks.pass(lack, g.color);
      }
      let step = 1;
      if (play) {
        if (!legal(play.card, { hand, top, color: g.color, due: g.due, rules: g.rules })) throw new Error('illegal play ' + play.card);
        hand.splice(hand.indexOf(play.card), 1);
        discard.push(play.card);
        if (g.lack) lacks.play(g.lack[g.turn], drew);
        g.color = play.color;
        const v = play.card[1];
        if (!hand.length) return g.turn;
        if (v === 'R') { if (n === 2) step = 2; else g.dir = -g.dir; }
        if (v === 'S') step = 2;
        if (g.rules?.zero && v === '0') turnHands(n, g.dir, hands, g.lack);
        if (g.rules?.seven && v === '7') {
          let k = play.swap;
          if (!k) { k = 1; for (let i = 2; i < n; i++) if (after(i).length < after(k).length) k = i; }
          swapHands(g.turn, seat(k), hands, g.lack);
        }
        if (v === 'D' || v === 'F') {
          g.due = (g.due || 0) + (v === 'D' ? 2 : 4);
          if (!stackable(v, g.rules)) { draw(seat(1), g.due); g.due = 0; step = 2; }
        }
      }
      g.turn = seat(step);
    }
    return -1;
  }

  // state.seen: cards played since the pile was last shuffled, not counting top.
  // state.lack: what is known about each opponent's hand, in the order of others.
  // state.known: their actual hands, where the server has them. Never on a phone.
  //   A hand can be short, if they still have to enter cards they picked up.
  // state.only: the card I just drew, if I did.
  // state.due, state.rules: cards waiting to be taken, and the stacking rules.
  // state.mayDraw: also consider drawing on purpose. The caller limits how often, as
  //   rounds drag on when everyone does it. That, and taking the cards due instead of
  //   stacking, come back with move and no card.
  // The main advice. Tries each legal play in many imaginary rounds, dealing the
  // unseen cards at random each time. A few rounds are mostly luck, so it starts
  // from the rules of thumb and trusts the rounds more as they add up. Returns plays, best first, each with
  // chance (estimated chance of winning the round) and why (plain sentences).
  function advise(state, rounds = 1000) {
    const { hand, top, color, others, seen = [], lack = [], known = [], rules } = state;
    let plays = suggest(state);
    if (!plays.length) return [];
    // Without everyone's cards, only consider calling a colour I hold, if I hold any.
    const mine = COLORS.filter(c => hand.some(x => x[0] === c));
    const open = others.every((_, i) => known[i]);
    if (mine.length && !open) plays = plays.filter(p => !isWild(p.card) || mine.includes(p.color));
    if (hand.length > 1 && state.due) plays.push({ move: 'take', card: null, color: null, score: plays[0].score - 8 });
    else if (hand.length > 1 && open && state.mayDraw && !state.only && !rules?.until) plays.push({ move: 'draw', card: null, color: null, score: plays[0].score });
    const unseen = fullDeck();
    for (const c of [...hand, top, ...seen, ...known.flatMap(h => h || [])]) {
      const i = unseen.indexOf(c);
      if (i >= 0) unseen.splice(i, 1);
    }
    const everyone = Array(others.length + 1).fill(open ? s => sharp(s) : s => quick(s));
    plays = plays.map(p => ({ ...p, wins: 0, tried: 0 }));
    const deal = random(7);
    let running = plays;
    const TRUST = 600;        // rounds needed before they outweigh the rules
    const PER_POINT = 0.005;  // one rule point is worth about half a percent
    const EDGE = 0.06;        // how much better drawing on purpose must look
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
      const dealt = others.map((k, i) => (known[i]
        ? shuffle([...known[i], ...deck.splice(deck.length - (k - known[i].length))], deal) : dealTo(deck, k, lack[i])));
      // Ties go to the first card, so mix the order or a sorted hand would skew it.
      const mixed = shuffle(hand.slice(), deal);
      const seed = Math.floor(deal() * 1e9);
      for (const p of running) {
        const g = { hands: [mixed.slice(), ...dealt.map(h => h.slice())], deck: deck.slice(), discard: [...seen, top], color, turn: 0, dir: 1, due: state.due, rules: state.rules };
        if (finish(g, everyone, random(seed), p) === 0) p.wins++;
        p.tried++;
      }
    }
    if (hand.length === 1) return [{ card: plays[0].card, color: plays[0].color, chance: 1, why: explain(plays[0], state) }];
    estimate();
    plays.sort((a, b) => b.chance - a.chance);
    // Drawing when I could play is an odd thing to be told, so it must be clearly better.
    if (plays[0].move === 'draw' && plays[0].chance < plays[1].chance + EDGE) [plays[0], plays[1]] = [plays[1], plays[0]];
    return plays.map(p => ({ ...(p.move && { move: p.move }), ...(p.swap && { swap: p.swap }), card: p.card, color: p.color, chance: p.chance, why: explain(p, state) }));
  }

  const api = { VERSION, COLORS, COLOR_NAMES, WEIGHTS, DUEL, lacks, isWild, copies, name, fullDeck, canPlay, stacks, stackable, legal, turnHands, swapHands, suggest, quick, sharp, OPEN, advise, finish, random, shuffle };
  if (typeof module !== 'undefined') module.exports = api;
  else root.CardSense = api;
})(this);
