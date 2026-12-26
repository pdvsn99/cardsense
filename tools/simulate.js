// Plays whole rounds between computer players to measure the advice.
//   node tools/simulate.js            compare the advice with simpler players (several minutes)
//   node tools/simulate.js 4 casual   just one comparison (a minute or two)
//   node tools/simulate.js --tune   search for better weights, then check them
const E = require('../public/engine.js');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const cores = require('os').availableParallelism();

// A player takes (state, rnd) and returns { card, color }, or nothing to draw.
const rules = w => s => E.quick(s, w);
const advised = s => s.hand.length && legal(s).length > 1 ? E.advise(s, workerData.depth)[0] : E.quick(s)
const legal = s => [...new Set(s.hand)].filter(c => E.canPlay(c, s.hand, s.top, s.color));
const bestColor = hand => E.COLORS.map(c => [hand.filter(x => x[0] === c).length, c]).sort((a, b) => b[0] - a[0])[0][1];
const anyCard = (s, rnd) => {
  const l = legal(s);
  if (!l.length) return;
  const card = l[Math.floor(rnd() * l.length)];
  return { card, color: E.isWild(card) ? E.COLORS[Math.floor(rnd() * 4)] : card[0] };
};
// Like a casual person: any normal card first, wilds last, calls their commonest colour.
const casual = (s, rnd) => {
  const l = legal(s), plain = l.filter(c => !E.isWild(c)), from = plain.length ? plain : l;
  if (!from.length) return;
  const card = from[Math.floor(rnd() * from.length)];
  return { card, color: E.isWild(card) ? bestColor(s.hand) : card[0] };
};

// remember: keep track of played cards and draws, which only the full advice uses.
function playRound(players, rnd, remember = false) {
  const deck = E.shuffle(E.fullDeck(), rnd);
  const hands = players.map(() => deck.splice(0, 7));
  // Simplification: always start on a number card.
  const discard = deck.splice(deck.findIndex(c => /\d/.test(c[1])), 1);
  return E.finish({ hands, deck, discard, lack: remember ? players.map(() => ({})) : null, color: discard[0][0], dir: 1, turn: Math.floor(rnd() * players.length) }, players, rnd);
}

// Share of rounds won by one `hero` against `n - 1` rivals.
function winRate(hero, rival, n, rounds, seed, remember) {
  let wins = 0;
  const rnd = E.random(seed);
  for (let i = 0; i < rounds; i++)
    if (playRound([hero, ...Array(n - 1).fill(rival)], rnd, remember) === 0) wins++;
  return wins / rounds;
}

// n: how many players to find the best numbers for.
function tune(n) {
  const start = n === 2 ? E.DUEL : E.WEIGHTS;
  let best = { ...start };
  // Try them on a casual player and on the current rules, so as not to suit only one.
  const score = (w, seed, r = 10000) => (winRate(rules(w), casual, n, r, seed) + winRate(rules(w), rules(start), n, r, seed)) * n / 2;
  for (let pass = 1; pass <= 2; pass++) {
    for (const k of Object.keys(best)) {
      const tries = [0, 0.5, 1, 2].map(m => ({ ...best, [k]: +(best[k] * m).toFixed(3) }));
      best = tries.map(w => [score(w, pass), w]).sort((a, b) => b[0] - a[0])[0][1];
    }
  }
  console.log(n, 'players', JSON.stringify(best), 'Fresh rounds, old weights:', score(start, 999, 100000).toFixed(3), 'new:', score(best, 999, 100000).toFixed(3), '(1 = no better than chance)');
}

const PLAYERS = { rules: rules(), advised, anyCard, casual };
const job = d => new Promise((ok, no) => new Worker(__filename, { workerData: d }).on('message', ok).on('error', no));

// depth: imaginary rounds per decision. The app uses more, so it is a little stronger.
async function compare(sizes, rivals, depth = 200, rounds = 6000) {
  const each = Math.ceil(rounds / cores);
  for (const n of sizes) for (const rival of rivals) {
    const shares = await Promise.all(Array.from({ length: cores }, (_, i) => job({ hero: 'advised', rival, n, rounds: each, depth, seed: 1000 * n + i })));
    const p = shares.reduce((a, b) => a + b) / cores;
    const margin = 1.96 * Math.sqrt(p * (1 - p) / (each * cores));
    console.log(`${n} players, rivals ${rival}: advice wins ${(100 * p).toFixed(1)}% (+/- ${(100 * margin).toFixed(1)}), an even share is ${100 / n}%`);
  }
}

if (!isMainThread) {
  const d = workerData;
  parentPort.postMessage(winRate(PLAYERS[d.hero], PLAYERS[d.rival], d.n, d.rounds, d.seed, true));
} else if (require.main === module) {
  if (process.argv.includes('--tune')) tune(+process.argv[3] || 4);
  else {
    const [size, rival] = process.argv.slice(2);
    compare(size ? [+size] : [2, 4], rival ? [rival] : ['anyCard', 'casual']);
  }
}
module.exports = { playRound, winRate };
