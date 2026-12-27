{
const E = CardSense, $ = id => document.getElementById(id);
const cap = s => s[0].toUpperCase() + s.slice(1);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const cards = n => n + (n === 1 ? ' card' : ' cards');
const remember = (k, v) => { try { v ? localStorage.setItem(k, JSON.stringify(v)) : localStorage.removeItem(k); } catch {} };
const recall = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };

// ---------- Drawing cards ----------
const ICON = {
  S: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M6 18 18 6"/></svg>',
  R: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 20V5M3 9l4-5 4 5M17 4v15M13 15l4 5 4-5"/></svg>',
};
const face = c => c === 'wW' ? '<small>Wild</small>' : c === 'wF' ? '+4' : c[1] === 'D' ? '+2' : ICON[c[1]] || c[1];
const card = (c, extra = '', data = '') => `<button class="card ${c[0]} ${extra}" aria-label="${E.name(c)}" ${data}>${face(c)}</button>`;
const picture = c => `<span class="card big ${c[0]}" role="img" aria-label="${E.name(c)}">${face(c)}</span>`;
const order = c => 'rygbw'.indexOf(c[0]) * 20 + '0123456789SRDWF'.indexOf(c[1]);
const sorted = hand => hand.slice().sort((a, b) => order(a) - order(b));
const colours = (attr, on, off = '') => `<div class="swatches">${E.COLORS.map(c =>
  `<button class="${c}" ${attr}="${c}" aria-pressed="${on === c}" ${off}>${cap(E.COLOR_NAMES[c])}</button>`).join('')}</div>`;
// A phone shows one colour at a time, with the wilds always beside it. A wide screen
// has room for every card, so there the colour buttons are hidden (see index.html).
const picker = () => `<div class="tabs-c">${colours('data-c', ui.pick)}</div><div id="keys">${
  [...E.COLORS.map(k => [k, [...'0123456789SRD'].map(v => k + v)]), ['w', ['wW', 'wF']]].map(([k, list]) =>
    `<div class="suit ${k === ui.pick || k === 'w' ? '' : 'other'}">${list.map(c => card(c, '', `data-k="${c}"`)).join('')}</div>`).join('')}</div>`;

// ---------- What this phone knows ----------
// seat: how this phone gets back into its game. hand never leaves this phone.
let seat = recall('cardsense-seat');   // { code, token, name, round, hand, last }
let game = null;                       // the shared table, as the server last told us
let solo = null;                       // one-phone mode, see below
let busy = false, lost = false, message = '', error = '';
const ui = { pick: 'r', mode: 'hand', sel: null, setup: null, menu: false };
const invited = (new URLSearchParams(location.search).get('game') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
let joining = invited && invited !== seat?.code ? invited : '';

// ---------- Talking to the table ----------
async function send(msg) {
  const res = await fetch('/api/game', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(msg) });
  const body = await res.json().catch(() => null);
  if (!body) throw new Error('no answer');
  return { ok: res.ok, status: res.status, ...body };
}

async function tell(msg, after) {
  if (busy) return;
  busy = true; error = ''; draw();
  try {
    const r = await send({ code: seat?.code, token: seat?.token, v: game?.v, ...(saw.length && { saw }), ...msg });
    if (r.ok) {
      saw = []; after?.(r); if (r.game && seat) receive(r.game); }
    else {
      error = r.error || 'That did not work. Tap again.';
      if (r.game) receive(r.game);
      if (seat && [403, 404].includes(r.status)) forget();
    }
  } catch { error = 'Could not reach the game. Check your signal and tap again.'; }
  busy = false; draw();
}

function forget() { eyeOff(); seat = game = null; ui.setup = ui.sel = null; remember('cardsense-seat'); }
// Any change I make to my cards. The server gets it once the hand is complete.
const editHand = hand => saveSeat({ hand, dirty: true, handAt: Date.now() });
function saveSeat(change) { seat = { ...seat, ...change }; remember('cardsense-seat', seat); }

// Take in a newer table, and keep this phone's hand in step with it.
function receive(g) {
  if (game && g.v < game.v) return;
  // Only some answers say what the camera above the pile sees.
  if (g.pile === undefined) g.pile = game?.pile ?? null;
  if (game?.v !== g.v) { readings = []; refused = ''; }
  game = g;
  if (g.round !== seat.round) {
    // The next round began before this phone saw the last one end.
    if (seat.open) queueRound();
    saveSeat({ round: g.round, hand: [], last: 0, turns: [], id: g.id, open: false, dirty: false, handAt: 0, swaps: g.swaps ?? 0 }); ui.setup = ui.sel = null; ui.mode = 'hand'; message = '';
  }
  if (g.status === 'playing' && !seat.open) saveSeat({ open: true, id: g.id });
  if (g.status === 'over' && seat.open) { queueRound(); saveSeat({ open: false }); }
  const l = g.last;
  if (l && l.id > (seat.last || 0)) {
    // My own play was undone, so the card comes back to my hand.
    if (l.type === 'undo' && l.undone?.type === 'play' && l.undone.seat === g.me)
      if (!g.hand) saveSeat({ hand: sorted([...seat.hand, l.undone.card]) });
    saveSeat({ last: l.id });
    ui.sel = null;
  }
  // Hands were swapped, so mine is now whatever the server says I was given.
  if ((g.swaps ?? 0) !== (seat.swaps ?? 0)) {
    saveSeat({ swaps: g.swaps ?? 0, hand: sorted(g.hand || []), dirty: false, handAt: g.handAt });
    ui.sel = null;
    message = l?.type === 'undo' ? 'The swap was undone, so you have your old cards back.' : `Hands were swapped. ${g.hand ? 'These are the cards you hold now.' : 'Add the cards you hold now.'}`;
  }
  // The server's copy of my hand wins, unless I am in the middle of changing it.
  if (g.hand && !seat.dirty && g.handAt >= (seat.handAt || 0) && sorted(g.hand).join() !== seat.hand.join()) {
    saveSeat({ hand: sorted(g.hand), handAt: g.handAt });
    ui.sel = null;
  }
}

// Which players' cards the server knows, which changes the advice.
const ready = () => game.players.map(p => +!!p.ready).join('');
// The site has been updated since this page was opened, so fetch the new one. Waits
// for a quiet moment, and tries once per version so it can't go round in circles.
let tapped = 0;
function update() {
  if (!game?.app || game.app === E.VERSION || busy || sending || solo || eyeOn || ui.setup || ui.sel !== null || Date.now() - tapped < 5000) return;
  try {
    if (sessionStorage.getItem('cardsense-updated') === game.app) return;
    sessionStorage.setItem('cardsense-updated', game.app);
  } catch { return; }
  location.reload();
}

async function poll() {
  if (seat && !busy && !document.hidden) {
    const { code, token } = seat;
    try {
      const r = await send({ do: 'see', code, token });
      if (!busy && seat?.token === token) {
        const was = game?.v, wasLost = lost, held = seat.hand.join(), known = game && ready(), above = !!game?.pile;
        lost = false;
        if (r.ok && r.game.me < 0 || r.status === 404) { error = r.error || 'You are not in this game any more.'; forget(); draw(); }
        else if (r.ok) { receive(r.game); if (was !== game.v || wasLost || held !== seat.hand.join() || known !== ready() || above !== !!game.pile) draw(); pileTop(); look(); callTurn(); update(); }
      }
    } catch { if (!lost) { lost = true; draw(); } }
  }
}
const loop = async () => { await poll(); if (!document.hidden) await sendRounds(); setTimeout(loop, eyeOn && game?.status === 'playing' && game.turn === game.me ? 1000 : 2500); };
document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });

// ---------- Saving finished rounds ----------
// Hands stay on this phone until the round is over, then wait here until they are saved.
let unsent = recall('cardsense-unsent') || [], sending = false, retryAt = 0;
function queueRound() {
  const { code, token, id, turns } = seat;
  if (!id) return;
  unsent = [...unsent.filter(r => r.id !== id), { code, token, id, turns: turns || [] }].slice(-5);
  remember('cardsense-unsent', unsent);
  retryAt = 0;
}
async function sendRounds() {
  if (sending || !unsent.length || Date.now() < retryAt) return;
  sending = true;
  const r = unsent[0];
  try {
    const { status } = await send({ do: 'log', ...r });
    if (status >= 500) retryAt = Date.now() + 30000;
    else {
      // Saved, or too old to save. Undo may have queued a newer copy meanwhile.
      unsent = unsent.filter(x => x !== r);
      remember('cardsense-unsent', unsent.length ? unsent : null);
      if (status === 200 && game?.status === 'over' && game.id === r.id) { message = 'Round saved.'; draw(); }
    }
  } catch { retryAt = Date.now() + 30000; }
  sending = false;
}
// What I held and was told, noted just before I tap a move.
function noteTurn() {
  const p = tableAdvice();
  return { v: game.v, hand: seat.hand.slice(), advice: p?.chance !== undefined ? { card: p.card, color: p.color, chance: p.chance } : null };
}
const keepTurn = note => saveSeat({ turns: [...(seat.turns || []), note] });

// ---------- Advice from the server ----------
// The server knows everyone's cards and only sends back what to play.
let told = { key: '' };
const handKey = () => [game.id, game.v, game.turn === game.me ? ready() : '', ...seat.hand].join();
async function sendHand() {
  if (!seat || !game || game.status !== 'playing' || game.players[game.me].count !== seat.hand.length) return;
  const key = handKey();
  if (told.key === key) return;
  // Someone's cards just arrived, so the suggestion may change under my finger.
  const again = told.v === game.v;
  told = { key, v: game.v, waiting: true };
  let r = null;
  try { r = await send({ do: 'hand', code: seat.code, token: seat.token, v: game.v, hand: seat.hand, at: seat.handAt || 0 }); } catch {}
  if (told.key !== key) return;
  if (r?.status === 409) { told = { key: '' }; if (r.game) receive(r.game); draw(); return; }
  // If the server can't be reached, the phone works it out from what it can see.
  if (r?.ok) saveSeat({ dirty: false });
  told = { key, v: game.v, ...(r?.ok ? { play: r.advice } : { alone: true }) };
  if (again) { ui.hold = Date.now() + 1000; setTimeout(draw, 1050); }
  draw();
}
// The play to suggest, null to draw, or undefined while waiting.
function tableAdvice() {
  if (told.key !== handKey() || told.waiting) return undefined;
  return told.alone ? advice(myState())[0] ?? null : told.play;
}

// ---------- Reading my cards in a holder ----------
// This phone's own camera reads the holder. holder.js compares it with the game and with
// the camera above the discard pile, and either does what just happened or asks about it.
const frame = document.createElement('canvas');
let brought = '', eyeOn = false, eyeBusy = false, readings = [], sight = null, notice = null, noticeAt = 0, refused = '', saw = [];
const eye = CardEye({ video: $('video'), frame, held: () => true, seen: r => {
  readings = [...readings, { ...r, got: Date.now() }].slice(-5);
  sight = r;
  if (!document.hidden) CameraLink.draw({ stage: $('stage'), video: $('video'), marks: $('marks'), frame }, r);
  look();
} });
async function eyeStart() {
  voice.unlock();
  if (eyeOn || eyeBusy) return;
  eyeBusy = true; error = ''; draw();
  try { await eye.start(); eyeOn = true; saveSeat({ eye: true }); } catch (e) { error = e.message; }
  eyeBusy = false; draw(); callTurn();
}
function eyeOff() { if (eyeOn) eye.stop(); eyeOn = false; readings = []; sight = notice = null; }

// What the holder shows, once a few readings in a row agree.
function holding() {
  const now = readings.filter(r => Date.now() - r.got < 6000);
  return eyeOn && now.length > 2 ? CardHolder.steady(now) : null;
}
// The card on the pile fills in the first discard, unless someone picked it by hand.
function pileTop() {
  const d = ui.setup, c = game.pile?.card;
  if (d && !d.fix && !d.chosen && c && c !== d.top) { Object.assign(d, { top: c, color: E.isWild(c) ? null : c[0] }); draw(); }
}
function look() {
  if (!seat || !game) return;
  const held = holding(), me = game.players[game.me];
  const text = !eyeOn ? '' : !sight ? 'Looking for your cards.' : !held ? 'Reading your cards.' : `I can see ${cards(held.length)}.` + (game.status === 'playing' && held.length < me.count ? ` You hold ${me.count}, so check that every top left corner shows.` : '');
  if ($('sees').textContent !== text) $('sees').textContent = text;
  if (busy || ui.setup || game.status !== 'playing' || (eyeOn && !held) || drawn.length) return;
  const n = CardHolder.follow({ hand: seat.hand, count: me.count, mine: game.turn === game.me, top: game.top, color: game.color, due: game.due, drew: game.drew, drawn: game.drawn, rules: game.rules, v: game.v, undone: game.last?.type === 'undo' }, held, game.pile);
  const key = JSON.stringify(n && { ...n, auto: 0, slow: 0 });
  if (key !== notice?.key) {
    const shown = notice?.shown;
    notice = n && { ...n, key }; noticeAt = Date.now();
    if (shown) draw();
  } else if (n) Object.assign(notice, n);
  if (!notice || notice.shown || key === refused) return;
  // Wilds need a colour and a 7 may need a name, so those are always asked.
  const c = notice.type === 'play' || notice.type === 'drawplay' ? notice.card : null, choose = c && (E.isWild(c) || pickWho(c));
  if (Date.now() - noticeAt < (notice.slow ? 5000 : notice.auto ? 600 : 1500)) return;
  if (notice.auto && !choose) return doIt('yes');
  notice.shown = true; draw();
}
const pickWho = c => c[1] === '7' && game.rules.seven && game.players.length > 2 && seat.hand.length > 1;

// How sure the camera was, for the least sure of these cards. Saved with the round.
function noted(n, answer) {
  const list = n.cards || [n.card], hits = list.map(c => readings.flatMap(r => r.cards).filter(x => x.card === c)).filter(l => l.length)
    .map(l => [l.reduce((t, x) => t + x.like, 0) / l.length, l.reduce((t, x) => t + x.lead, 0) / l.length]).sort((a, b) => a[1] - b[1])[0];
  return { v: game.v, type: { add: seat.hand.length ? 'pick' : 'start', drawplay: 'draw' }[n.type] || n.type, guessed: list, answer, actual: answer === 'yes' ? list : null, ...(hits && { likeness: hits[0], margin: hits[1] }) };
}
// One message to the table, and this phone brought in step with the answer.
async function step(msg, before) {
  const r = await send({ code: seat.code, token: seat.token, v: game.v, ...msg });
  if (!r.ok) { if (r.game) receive(r.game); throw Object.assign(new Error(r.error || 'That did not work. Tap again.'), { status: r.status }); }
  before?.();
  if (r.game) receive(r.game);
}
const giveHand = async () => { await step({ do: 'hand', hand: seat.hand, at: seat.handAt || 0 }); saveSeat({ dirty: false }); };
// Tells the table what the cameras saw. color: called for a wild. other: who to swap with on a 7.
async function doIt(answer, color, other) {
  if (busy || !notice) return;
  const n = notice, key = n.key;
  if (answer === 'no') { saw.push(noted(n, 'no')); refused = key; notice = null; return draw(); }
  saw.push(noted(n, 'yes'));
  const sent = note => () => { keepTurn(note); saw = []; };
  busy = true; error = ''; notice = null; draw();
  try {
    if (n.type === 'add') { editHand(sorted([...seat.hand, ...n.cards])); message = `Added ${n.cards.length > 3 ? cards(n.cards.length) : n.cards.map(E.name).join(' and ')} from your holder.`; }
    if (n.type === 'take') { await step({ do: 'take', saw }, sent(noteTurn())); editHand(sorted([...seat.hand, ...n.cards])); message = `Counted you as taking ${cards(n.cards.length)}.`; }
    if (n.type === 'draw' || n.type === 'drawplay') for (const c of n.cards) {
      await step({ do: 'draw', saw }, sent(noteTurn()));
      editHand(sorted([...seat.hand, c]));
      await giveHand();
      message = `You drew ${E.name(c)}.`;
      if (!E.canPlay(c, seat.hand, game.top, game.color) && !game.rules.until) { const kept = noteTurn(); await step({ do: 'pass' }, () => keepTurn(kept)); message += ' It does not fit, so your turn is over.'; }
    }
    if (n.type === 'play' || n.type === 'drawplay') {
      const note = noteTurn(), c = n.card, hand = seat.hand.slice();
      hand.splice(hand.indexOf(c), 1);
      await step({ do: 'play', card: c, color: color || c[0], with: other ?? undefined, saw }, () => { sent(note)(); saveSeat({ hand }); });
      message = `${n.type === 'play' ? 'You played' : 'You drew and played'} ${E.name(c)}.${hand.length === 1 ? ' One card left: say UNO!' : ''}`;
    }
  } catch (e) {
    // If the table moved on first, the cameras simply look again.
    if (e.status !== 409) { error = e.status ? e.message : 'Could not reach the game. Check your signal.'; if (e.status) refused = key; }
  }
  readings = []; busy = false; draw(); callTurn();
}
function question() {
  const n = notice;
  if (!n?.shown) return '';
  if (n.type === 'hint') {
    const text = n.why === 'owed' ? (game.players[game.me].count === 7 && !seat.hand.length ? `I can see ${n.got} of your 7 cards. Check that every top left corner shows, or tap the missing ones in below.` : `I can see ${n.got} of your ${cards(n.need)} to pick up. Put them in your holder.`)
      : n.why === 'illegal' ? `${cap(E.name(n.card))} does not go on ${E.name(game.top)}. Take it back.`
      : `I can see ${cards(n.got)} that ${n.got === 1 ? 'is' : 'are'} not in your hand${n.need ? `, but you only pick up ${n.need}` : ''}. Check your holder.`;
    return `<p class="again">${text}</p>`;
  }
  const c = n.card, wild = c && E.isWild(c), what = c ? (wild ? 'a ' : '') + E.name(c) : n.cards.map(E.name).join(' and ');
  const ask = n.type === 'play' ? `Did you play ${what}?` : n.type === 'drawplay' ? `Did you draw and play ${what}?` : n.type === 'take' ? `Did you take ${what}?` : `Did you draw ${what}?`;
  return `<div class="again" id="ask"><h3>${ask}</h3>${wild ? `<p>Tap the colour you call:</p>${colours('data-saw')}` : c && pickWho(c) ? `<p>Tap who you swap with:</p>${swapWith('data-sawwith', -1)}` : ''}<div class="row gap">${wild || (c && pickWho(c)) ? '' : '<button class="main" data-do="sawyes">Yes</button>'}<button data-do="sawno">No</button></div></div>`;
}
const eyeButton = () => (eyeOn ? '' : `<button data-do="eye" ${eyeBusy ? 'disabled' : ''}>${seat.eye ? 'Start reading my holder again' : 'Read my cards in a holder'}</button>`);

// ---------- Saying it is my turn ----------
// Each phone calls its own player. The jokes come from the device above the pile.
let called = '';
const voice = CardVoice({ ask: ([kind]) => ({ code: seat.code, token: seat.token, seat: game.me, kind, n: 0 }), text: ([kind]) => CardLines.line(kind, 0, game.players[game.me].name, '') });
const speaks = () => seat.voice ?? !!seat.eye;
function callTurn() {
  if (!seat || busy || game?.status !== 'playing' || game.turn !== game.me) { if (!busy) called = ''; return; }
  // A move that gives me another turn is worth calling again, but drawing a card isn't.
  const l = game.last, mine = l?.seat === game.me, again = mine && l.type === 'play', key = [game.id, l?.id].join();
  if (called === key || (called && mine && !again)) return;
  called = key;
  if (speaks()) voice.talk([again ? 'again' : 'turn']);
}

// ---------- Screens ----------
function draw() {
  // Redrawing replaces everything, so keep typing and keyboard focus.
  const typed = [...document.querySelectorAll('input')].map(i => [i.id, i.value]);
  const f = document.activeElement, focus = f?.id ? '#' + f.id : ['k', 'c', 'i', 'bestcall', 'call', 'color', 'first', 'rule', 'n', 'do'].filter(k => f?.dataset?.[k] !== undefined)
    .map(k => `[data-${k}="${f.dataset[k]}"]`).join('') + (f?.dataset?.d ? `[data-d="${f.dataset.d}"]` : '');
  const text = lost && seat ? 'No connection. Trying again…' : error;
  $('error').hidden = !text;
  $('error').textContent = text;
  const [top, main, colour] = solo ? drawSolo() : seat ? (!game ? drawOpening() : game.status === 'playing' ? drawTable() : drawLobby()) : drawHome();
  $('top').className = colour || 'plain';
  $('top').style.setProperty('--play', `var(--${colour || 'r'})`);
  $('top').innerHTML = top;
  $('main').innerHTML = main;
  for (const [id, value] of typed) if ($(id)) $(id).value = value;
  if (focus) document.querySelector(focus)?.focus({ preventScroll: true });
  if (!game?.drew && !drawn.length) ui.got = null;
  $('eye').hidden = !eyeOn;
  // Nobody wants to reach into a holder to scroll, so bring a new turn or question into view.
  const now = eyeOn && game?.status === 'playing' ? [game.round, game.turn === game.me, notice?.shown && notice.key].join() : '';
  if (now && now !== brought) scrollTo(0, 0);
  brought = now;
  document.body.classList.toggle('held', eyeOn && game?.status === 'playing' && !ui.setup);
  if (!busy) sendHand();
}

const bar = (buttons = '') => `<div class="row between"><h1>CardSense</h1><span class="row">${buttons}</span></div>`;
const drawOpening = () => [bar('<button data-do="home">Leave</button>') + `<p class="hero">Game ${seat.code}</p><p>Opening your game…</p>`, ''];

function drawHome() {
  const name = esc(recall('cardsense-name') || '');
  const nameBox = `<div><label for="name">Your name</label><input id="name" maxlength="16" autocomplete="given-name" value="${name}"></div>`;
  if (joining) return [bar() + `<p class="hero">Join game ${joining}</p><p>Your phone reads your cards from your holder and shows only you the best move.</p>`,
    `<section class="stack">${nameBox}<div class="row"><button class="main" data-do="join" ${busy ? 'disabled' : ''}>Join game</button><button data-do="nojoin">Not this game</button></div>${SAVED}</section>`];
  return [bar() + '<p class="hero">Play UNO, a phone each</p><p>Your phone sits in your card holder, reads your cards and shows only you the best move. A tablet above the discard pile sees what everyone plays.</p>',
    `<section class="stack">${nameBox}
      <div class="ways"><div><h2>Start a game</h2><p class="quiet">You get a code to share.</p><button class="main gap" data-do="create" ${busy ? 'disabled' : ''}>Start a game</button></div>
      <div><h2>Join a game</h2><label for="codebox" class="quiet">The four-letter code on the first phone</label><div class="row"><input id="codebox" maxlength="4" autocapitalize="characters" autocomplete="off" spellcheck="false"><button class="main" data-do="join" ${busy ? 'disabled' : ''}>Join game</button></div></div></div>
      <div class="note"><h2>On the tablet above the pile?</h2><p>It needs no name. Start the game on a phone first, then type its code here.</p><a class="button" href="pile.html">Watch the discard pile</a></div></section>
    <section><button data-do="other" aria-expanded="${!!ui.other}">Other ways to play</button>${ui.other ? `<div class="stack gap">
      <div><h2>One camera over the whole table</h2><p class="quiet">The backup if you have no holders. For two players with their cards face up: a phone above the table reads every card, and a tablet or computer shows the best move.</p><div class="row gap"><a class="button" href="camera.html">This is the camera phone</a><a class="button" href="table.html">This is the shared screen</a></div></div>
      <div><h2>One phone, no camera</h2><p class="quiet">Get advice for your own hand and tap everything in yourself.</p><button class="gap" data-do="solo">Use one phone</button></div></div>` : ''}</section>`];
}

const SAVED = '<p class="quiet gap">The app uses everyone\'s cards to work out its advice, but never shows yours to anyone else. When a round ends, it is saved with player names and everyone\'s cards.</p>';
const inviteButton = () => '<button data-do="copy">Copy invite link</button>';
const names = () => game.players.map((p, i) => esc(p.name) + (i === game.me ? ' (you)' : ''));

function drawLobby() {
  if (ui.setup) return drawSetup();
  const over = game.status === 'over', enough = game.players.length > 1;
  const title = !over ? '' : game.winner ? `${esc(game.winner)} wins the round!` : 'Round ended';
  const top = bar('<button data-do="leave">Leave game</button>') + (over ? `<p class="hero">${title}</p>` : '') +
    `<p>${over ? 'Same game, same code:' : 'Your game code'}</p><p class="code">${game.code}</p>
    <div class="row">${inviteButton()}${over && game.canUndo ? '<button data-do="undo">Undo last card</button>' : ''}</div><p id="say" role="status">${message}</p>`;
  // What is left to set up, in order. Only the players are essential: cards can also be tapped in.
  const steps = [
    [enough, 'Get everyone in', `<ul class="people">${names().map(n => `<li class="now">${n}</li>`).join('')}</ul><p class="quiet gap">${enough ? 'Anyone else can still join with the code.' : 'On the other phones, open the invite link or type the code.'}</p>`],
    [eyeOn, 'Put this phone in your holder', eyeOn ? '<p class="quiet">It is reading your cards. Everyone does this on their own phone.</p>' : `<p class="quiet">The back camera faces your cards. No holder? Skip this and tap your cards in instead.</p><div class="row gap">${eyeButton().replace('<button', '<button class="main"')}</div>`],
    [!!game.pile, 'Put the tablet above the pile', game.pile ? '<p class="quiet">It is watching the discard pile.</p>' : `<p class="quiet">On the tablet, open ${location.host}, tap Watch the discard pile and type ${game.code}. Without it, each phone asks what was played.</p>`],
    [false, over ? 'Deal the next round' : 'Deal and start', `<p class="quiet">Deal 7 cards each and turn over the first discard. Then any one of you taps the button.</p><button class="main gap" data-do="setup" ${enough ? '' : 'disabled'}>${over ? 'Start next round' : 'Start the round'}</button>`]];
  return [top, `<section><ol class="steps">${steps.map(([done, title, body], i) => `<li class="${done ? 'done' : ''}"><i aria-hidden="true">${done ? '✓' : i + 1}</i><div><h2>${title}${done ? '<span class="sr"> (done)</span>' : ''}</h2>${body}</div></li>`).join('')}</ol>${SAVED}</section>`];
}

const RULES = { two: 'Stack +2 on +2', four: 'Stack +4 on +4', mix: 'Stack +4 on +2', zero: 'Everyone passes hands on a 0', seven: 'Pick who to swap hands with on a 7', until: 'Draw until you can play' };
const rulesOn = r => Object.keys(RULES).filter(k => r?.[k]).map(k => RULES[k]);

// Used to start a round, and to put the table right if someone forgot to tap.
function drawSetup() {
  const d = ui.setup, fix = d.fix, ready = d.top && d.color && d.turn !== null;
  const top = bar('<button data-do="cancel">Cancel</button>') + `<div class="table"><div class="pile">${d.top ? picture(d.top) + `<span>${!fix && !d.chosen && game.pile?.card === d.top ? 'Seen on the pile' : 'Top discard'}</span>` : '<span>No discard yet</span>'}</div>
    <div><h2>${fix ? 'Fix the table' : 'Set up the round'}</h2><p>${fix ? 'Make this match the real table. Every phone will update.' : 'Match the real table: the first discard, and who goes first.'}</p>
    <button class="main gap" data-do="${fix ? 'savefix' : 'start'}" ${ready && !busy ? '' : 'disabled'}>${fix ? 'Save for everyone' : 'Start for everyone'}</button></div></div>`;
  return [top, `<section><h2>${fix ? 'Whose turn is it?' : 'Who goes first?'}</h2><div class="row gap">${names().map((n, i) => `<button data-first="${i}" class="${d.turn === i ? 'main' : ''}" aria-pressed="${d.turn === i}">${n}</button>`).join('')}</div>
    ${fix && game.players.length > 2 ? `<div class="row gap"><button data-do="dir">Swap direction</button><span class="quiet">Next after ${esc(game.players[d.turn].name)}: ${esc(game.players[(d.turn + d.dir + game.players.length) % game.players.length].name)}</span></div>` : ''}</section>
    ${fix ? '' : `<section><h2>House rules</h2><p class="quiet">Tap to turn on. With all of them off, you play the official rules.</p><div class="row gap">${Object.keys(RULES).map(k =>
      `<button data-rule="${k}" class="${d.rules[k] ? 'main' : ''}" aria-pressed="${!!d.rules[k]}">${RULES[k]}: ${d.rules[k] ? 'on' : 'off'}</button>`).join('')}</div></section>`}
    <section><h2>Top discard</h2><p class="quiet">Tap the card on top of the pile.</p>${d.top && E.isWild(d.top) ? `<div class="note"><h3>Which colour was called?</h3>${colours('data-color', d.color)}</div>` : ''}<div class="gap">${picker()}</div></section>`, d.top ? d.color || '' : ''];
}

const inOrder = () => { const n = game.players.length; return Array.from({ length: n - 1 }, (_, k) => game.players[(((game.me + game.dir * (k + 1)) % n) + n) % n]); };
const myState = () => ({ hand: seat.hand, top: game.top, color: game.color, others: inOrder().map(p => p.count), seen: game.seen, only: game.drawn || undefined, due: game.due, rules: game.rules });

function lastMove() {
  const l = game.last;
  if (!l) return game.players.some(p => p.count !== 7) ? '' : `${game.turn === game.me ? 'You go' : esc(game.players[game.turn].name) + ' goes'} first. ${rulesOn(game.rules).length ? `House rules: ${rulesOn(game.rules).join('. ')}.` : 'Official rules.'}`;
  const who = l.seat === game.me ? 'You' : esc(l.by);
  const hit = l.hit && (game.players[game.me].name === l.hit ? 'You' : esc(l.hit));
  if (l.type === 'play') return `${who} played ${E.name(l.card)}${E.isWild(l.card) ? ' and called ' + E.COLOR_NAMES[l.color] : ''}.` +
    (l.swap === 'all' ? ' Everyone passed their hand on.' : l.swap ? ` ${who === 'You' ? 'You' : 'They'} swapped hands with ${game.players[game.me].name === l.swap ? 'you' : esc(l.swap)}.` : '') +
    (l.due ? ` The next player must stack or take ${l.due}.` : l.drew ? ` ${hit} must draw ${l.drew} and miss a turn.` : l.hit ? ` ${hit} ${hit === 'You' ? 'miss' : 'misses'} a turn.` : '');
  return { draw: `${who} drew a card.`, take: `${who} took ${cards(l.drew)} and ${who === 'You' ? 'miss' : 'misses'} a turn.`, pass: `${who} passed.`, fix: `${who} fixed the table.`, count: `${who} corrected how many cards they hold.`, undo: `${who} undid the last move.` }[l.type] || '';
}

let thought = {};
// The advice takes a moment, so only work it out when something changed.
function advice(state) {
  const key = JSON.stringify(state);
  if (thought.key !== key) thought = { key, plays: E.advise(state) };
  return thought.plays;
}

const reasons = p => `<h2>${p.move === 'draw' ? 'Draw instead of playing' : p.move === 'take' ? `Take the ${cards(game.due)}` : `${solo || !game.due ? 'Play' : 'Stack your'} ${E.name(p.card)}`}${!p.card ? '' : E.isWild(p.card) ? ', call ' + E.COLOR_NAMES[p.color] : ''}${p.with >= 0 ? `, swap with ${esc(game.players[p.with].name)}` : ''}</h2><ul class="why">${p.why.map(w => `<li>${w}</li>`).join('')}</ul>`;
// Everyone else, to pick who to swap hands with on a 7.
const swapWith = (attr, on, off = '', more = '') => `<div class="row gap">${game.players.map((p, i) => (i === game.me ? '' :
  `<button class="${i === on ? 'main' : ''}" ${attr}="${i}" ${more} ${off}>${esc(p.name)} (${p.count})</button>`)).join('')}</div>`;
// The button under the advice. A wild asks which colour was called instead.
const playIt = (p, name, off = '') => E.isWild(p.card)
  ? `<p>Tap the colour you call:</p><div class="gap">${colours('data-bestcall', p.color, off)}</div>`
  : p.with >= 0 && game.players.length > 2 ? `<p>Tap who you swap with:</p>${swapWith('data-bestwith', p.with, off)}`
  : `<button class="main" data-do="${name}" ${off}>I played it</button>`;
function compare(plays) {
  const rows = plays.filter((p, i) => plays.findIndex(q => q.card === p.card) === i);
  return rows.length < 2 ? '' : `<section><h2>How your options compare</h2><p class="quiet">Estimated chance of winning this round, from quick imaginary rounds. Luck plays a big part, so close numbers are a toss-up.</p>${
    rows.map(p => `<div class="bar"><span>${cap(E.name(p.card))}</span><i style="width:${p.chance * 100}%"></i><span>${Math.round(p.chance * 100)}%</span></div>`).join('')}</section>`;
}

// What has gone, and what could still turn up. It can't say which unseen cards are in
// the draw pile and which are in someone's hand, as that would give hands away.
function piles() {
  const played = [...game.seen, game.top], gone = [...played, ...seat.hand];
  const rows = [...'rygbw'].map(k => {
    const list = sorted(played.filter(c => c[0] === k)), left = (k === 'w' ? 8 : 25) - gone.filter(c => c[0] === k).length;
    return `<div class="gone"><h3>${k === 'w' ? 'Wild' : cap(E.COLOR_NAMES[k])}<small>${left} unseen</small></h3><div class="row">${[...new Set(list)].map(c => {
      const n = list.filter(x => x === c).length;
      return `<span class="card mini ${k}" role="img" aria-label="${n > 1 ? n + ' of ' : ''}${E.name(c)}">${face(c)}${n > 1 ? `<i>${n}</i>` : ''}</span>`;
    }).join('') || '<span class="quiet">None played</span>'}</div></div>`;
  }).join('');
  return `<h2>Draw pile: ${cards(game.deck)}</h2><p class="quiet">Unseen cards are in the draw pile or someone else's hand.</p><h2 class="gap">Discard pile: ${cards(played.length)}</h2>${rows}`;
}

function drawTable() {
  if (ui.setup) return drawSetup();
  const me = game.players[game.me], mine = game.turn === game.me, short = me.count - seat.hand.length;
  const best = mine && !short ? tableAdvice() : null, off = busy || Date.now() < (ui.hold || 0) ? 'disabled' : '';
  const l = game.last, hitMe = l?.hit === me.name, turnName = esc(game.players[game.turn].name);
  const takeThem = `<button class="main" data-do="take" ${off}>I took ${cards(game.due)}</button>`;
  let say;
  if (hitMe && !mine) say = `<h2>${l.drew ? `Draw ${l.drew} cards` : 'You miss a turn'}</h2><p>${esc(l.by)} played ${E.name(l.card)}${E.isWild(l.card) ? ' and called ' + E.COLOR_NAMES[l.color] : ''}. ${l.drew ? 'You miss this turn, so do not play a card.' : 'Do not play a card.'} ${turnName} plays ${game.players[game.turn].name === l.by ? 'again' : 'next'}.</p>${short > 0 ? `<p>Then add ${short === l.drew ? `those ${cards(short)}` : cards(short)} to your hand below.</p>` : ''}`;
  else if (short > 0) say = `<h2>${mine ? 'Your turn' : esc(game.players[game.turn].name) + "'s turn"}</h2><p>Add ${cards(short)} to your hand below${mine ? ' to get your advice' : ' while you wait'}.</p>`;
  else if (short < 0) say = `<h2>Check your hand</h2><p>You should hold ${cards(me.count)}, but ${seat.hand.length} are entered.${mine && game.drew && !game.rules.until ? ' You only draw one card a turn.' : ''}</p>`;
  else if (!mine) say = `<h2>${esc(game.players[game.turn].name)}'s turn</h2><p>${game.due ? `They must stack or take ${cards(game.due)}. ` : ''}Your phone updates by itself.</p>`;
  else if (best === undefined) say = '<h2>Your turn</h2><p>Working out your best card…</p>';
  else if (best?.move === 'draw') say = reasons(best) + `<button class="main" data-do="draw" ${off}>I drew a card</button>`;
  else if (best?.move) say = reasons(best) + takeThem;
  else if (game.due && best) say = reasons(best) + playIt(best, 'best', off) + takeThem.replace('main', 'gap');
  else if (game.due) say = `<h2>Take ${cards(game.due)}</h2><p>You have nothing to stack, so you miss this turn.</p>` + takeThem;
  else if (best) say = reasons(best) + playIt(best, 'best', off) + (game.drew && !game.rules.until ? `<button class="gap" data-do="pass" ${off}>Pass instead</button>` : '');
  else if (game.rules.until && game.deck + game.seen.length) say = `<h2>${game.drew ? 'Draw another card' : 'Draw until one fits'}</h2><p>${game.drew ? 'That one does not fit.' : 'Nothing in your hand can go on this.'} Tap in each card you draw.</p><button class="main gap" data-do="draw" ${off}>I drew a card</button>`;
  else if (game.drew) say = `<h2>Pass</h2><p>The card you drew does not fit.</p><button class="main gap" data-do="pass" ${off}>I passed</button>`;
  else say = `<h2>Draw one card</h2><p>Nothing in your hand can go on this.</p><button class="main gap" data-do="draw" ${off}>I drew a card</button>`;

  const waiting = !mine || !best && best !== undefined || short ? [] : told.alone ? null : game.players.filter((p, i) => i !== game.me && !p.ready).map(p => esc(p.name));
  if (waiting === null) say += '<p class="again gap"><b>Advice is weaker.</b> The server could not be reached, so it only uses your own cards.</p>';
  else if (waiting.length) say += `<p class="again gap"><b>Advice is weaker.</b> Waiting for ${waiting.join(' and ')} to enter their cards.</p>`;
  // My last card gave me another turn, so say so before suggesting the next one.
  if (mine && l?.type === 'play' && l.seat === game.me) say = `<p class="again"><b>Go again.</b> ${l.hit ? `${esc(l.hit)} ${l.drew ? `draws ${l.drew} and ` : ''}misses a turn.` : 'With two players, a reverse skips the other player.'}</p>` + say;
  say = question() + (seat.eye && !eyeOn ? `<div class="again"><div class="row">${eyeButton()}</div></div>` : '') + (notice?.shown && notice.type !== 'hint' ? '' : say);
  const n = game.players.length;
  const strip = Array.from({ length: n }, (_, k) => (((game.me + game.dir * k) % n) + n) % n).map(i =>
    `<li class="${i === game.turn ? 'now' : ''}">${i === game.me ? 'You' : esc(game.players[i].name)}<b>${game.players[i].count}</b></li>`).join('');
  const top = bar(`<button data-do="menu" aria-expanded="${ui.menu}">Game ${game.code}</button>`) +
    (ui.menu ? `<div class="row gap">${inviteButton()}${eyeOn ? '<button data-do="eyeoff">Stop reading my holder</button>' : eyeButton()}<button data-do="voice">Say when it's my turn: ${speaks() ? 'on' : 'off'}</button><button data-do="fix">Fix the table</button><button data-do="end">End round</button><button data-do="leave">Leave game</button></div>` : '') +
    `<ul class="people" aria-label="Cards each player holds, in turn order">${strip}</ul>
    <div class="table"><div class="pile">${picture(game.top)}<span>Top discard</span>${E.isWild(game.top) ? `<b>${cap(E.COLOR_NAMES[game.color])} called</b>` : ''}<span>Draw pile: ${game.deck}</span></div><div aria-live="polite">${say}</div></div>
    <div class="row gap"><span>${hitMe && !mine ? '' : lastMove()}</span>${game.canUndo ? `<button data-do="undo" ${off}>Undo</button>` : ''}</div><div class="piles">${piles()}</div>`;

  const c = ui.sel !== null ? seat.hand[ui.sel] : null;
  const notDrawn = c && game.drawn && c !== game.drawn;
  const fits = c && mine && !short && !notDrawn && E.legal(c, myState());
  const blocked = !c || !mine || short || fits ? '' : game.due ? `You can't stack this. Stack a card that is allowed, or take the ${cards(game.due)}.` : notDrawn ? 'After drawing, you can only play the card you drew.' : c === 'wF' ? `You can only play this when you have no ${E.COLOR_NAMES[game.color]} cards.` : 'This does not go on the top discard.';
  const swaps = c && c[1] === '7' && game.rules.seven && game.players.length > 2 && seat.hand.length > 1;
  const chosen = !c ? '' : `<div class="note"><h3>${cap(E.name(c))}</h3>${blocked && `<p>${blocked}</p>`}${fits && E.isWild(c) ? `<p>Play it and call a colour:</p>${colours('data-call', '', off)}` : ''}${fits && swaps ? `<p>Play it and swap hands with:</p>${swapWith('data-with', -1, off, `data-call="${c[0]}"`)}` : ''}
    <div class="row gap">${fits && !E.isWild(c) && !swaps ? `<button class="main" data-call="${c[0]}" ${off}>I played this</button>` : ''}<button data-do="remove">Take it out of my hand</button></div></div>`;
  const wrong = short && seat.hand.length ? `<p class="quiet gap">Is what you entered right? <button data-do="count" ${off}>I really hold ${cards(seat.hand.length)}</button></p>` : '';
  const hand = `<section><h2>Your hand</h2><p class="quiet">${short > 0 ? `${seat.hand.length} of ${me.count} cards entered.` : 'Only you can see this. Tap a card to play it or take it out.'}</p>
    <div class="row" id="hand">${seat.hand.map((x, i) => card(x, (ui.sel ?? (best?.card ? seat.hand.indexOf(best.card) : -1)) === i ? 'best' : '', `data-i="${i}"`)).join('')}</div>${chosen}${wrong}<p id="say" role="status">${message}</p></section>`;
  const add = `<section><h2>${short > 0 ? `Add ${cards(short)}` : 'Add a card'}</h2><div class="gap">${picker()}</div></section>`;
  return [top, hand + add + `<section class="piles-phone">${piles()}</section>`, game.color];
}

// ---------- One phone, no shared game ----------
const FRESH = { hand: [], top: null, color: 'r', others: [7], seats: ['Player 2'], waiting: false };
let past = [];
function change(next, text = '') {
  past.push(solo);
  if (past.length > 50) past.shift();
  solo = { ...solo, ...next };
  message = text;
}
const flipped = () => ({ others: solo.others.slice().reverse(), seats: solo.seats.slice().reverse() });

function drawSolo() {
  const s = solo, plays = s.hand.length && s.top && !s.waiting ? advice({ hand: s.hand, top: s.top, color: s.color, others: s.others }) : [], best = plays[0];
  remember('cardsense', s);
  let say;
  if (!s.top) say = '<h2>Set the top discard</h2><p>Then add the cards in your hand.</p>';
  else if (s.waiting) say = '<h2>Wait for your turn</h2><p>When it comes round again, set the top discard and update how many cards the others hold.</p>';
  else if (!s.hand.length) say = past.at(-1)?.hand.length === 1 && s.top !== past.at(-1).top ? '<h2>You win the round</h2><p>Tap New round to play again.</p>' : '<h2>Add your cards</h2><p>Tap them in below to get advice.</p>';
  else if (!best) say = '<h2>Draw one card</h2><p>Nothing in your hand can go on this. Add the card you draw: if it fits, you can play it straight away.</p>';
  else say = reasons(best) + playIt(best, 'sbest');
  const top = bar(`<button data-do="sundo" ${past.length ? '' : 'disabled'}>Undo</button><button data-do="snew">New round</button><button data-do="home">Back</button>`) +
    `<div class="table"><div class="pile">${s.top ? picture(s.top) + '<span>Top discard</span>' + (E.isWild(s.top) ? `<b>${cap(E.COLOR_NAMES[s.color])} called</b>` : '') : '<span>No discard yet</span>'}</div><div aria-live="polite">${say}</div></div>`;
  return [top, `<section><h2>Your hand</h2><p class="quiet">${s.hand.length ? 'Tap a card to take it out.' : 'No cards yet.'}</p>
      <div class="row" id="hand">${s.hand.map((c, i) => card(c, best && s.hand.indexOf(best.card) === i ? 'best' : '', `data-i="${i}"`)).join('')}</div><p id="say" role="status">${message}</p>
      <div class="tabs"><button data-do="tohand" aria-pressed="${ui.mode === 'hand'}">Add to my hand</button><button data-do="totop" aria-pressed="${ui.mode === 'top'}">Set top discard</button></div>
      ${ui.mode === 'top' && s.top && E.isWild(s.top) ? `<div class="note"><h3>Which colour did they call?</h3>${colours('data-color', s.color)}</div>` : ''}${picker()}</section>
    <section><h2>Other players</h2><p class="quiet">Cards each one holds, in turn order.</p>
      ${s.others.map((n, i) => `<div class="seat"><span>${esc(s.seats[i])}${i ? '' : ' (plays next)'}</span><span><button data-n="${i}" data-d="-1" aria-label="${esc(s.seats[i])}: one card fewer" ${n < 2 ? 'disabled' : ''}>−</button> <b>${n}</b> <button data-n="${i}" data-d="1" aria-label="${esc(s.seats[i])}: one card more">+</button></span></div>`).join('')}
      <div class="row"><button data-do="more" ${s.others.length > 8 ? 'disabled' : ''}>Add player</button><button data-do="fewer" ${s.others.length < 2 ? 'disabled' : ''}>Remove player</button><button data-do="flip" ${s.others.length < 2 ? 'disabled' : ''}>Swap direction</button></div></section>` + compare(plays), s.top ? s.color : ''];
}

const SOLO = {
  sbest(called) {
    const p = advice({ hand: solo.hand, top: solo.top, color: solo.color, others: solo.others })[0], c = p.card, color = called || p.color, v = c[1], hand = solo.hand.slice();
    hand.splice(hand.indexOf(c), 1);
    // With two players, a skip of any kind gives me another turn at once.
    const again = solo.others.length === 1 && 'SRDF'.includes(v), add = v === 'D' ? 2 : v === 'F' ? 4 : 0;
    const next = { hand, top: c, color, waiting: !again && hand.length > 0 };
    if (add) next.others = solo.others.map((n, i) => (i ? n : n + add));
    if (v === 'R' && solo.others.length > 1) Object.assign(next, flipped());
    ui.mode = again ? 'hand' : 'top';
    change(next, (add ? `Added ${add} cards to ${esc(solo.seats[0])}. ` : '') + (hand.length === 1 ? 'One card left: say UNO!' : ''));
  },
  sundo() { if (past.length) { solo = past.pop(); message = 'Undone.'; } },
  snew() { ui.mode = 'top'; change({ hand: [], top: null, waiting: false, color: 'r', others: solo.others.map(() => 7) }); },
  tohand() { ui.mode = 'hand'; },
  totop() { ui.mode = 'top'; },
  more() { let n = 2; while (solo.seats.includes('Player ' + n)) n++; change({ others: [...solo.others, 7], seats: [...solo.seats, 'Player ' + n] }); },
  fewer() { change({ others: solo.others.slice(0, -1), seats: solo.seats.slice(0, -1) }); },
  flip() { change(flipped()); },
};

// ---------- Taps ----------
function myName() {
  const name = $('name').value.trim();
  if (!name) { error = 'Type your name first.'; draw(); $('name').focus(); return ''; }
  remember('cardsense-name', name);
  return name;
}
function enter(r) {
  seat = { code: r.game.code, token: r.token, round: r.game.round, hand: [], last: r.game.last?.id || 0, swaps: r.game.swaps ?? 0 };
  game = null; joining = ''; message = '';
  remember('cardsense-seat', seat);
  history.replaceState(null, '', location.pathname);
}
function playCard(c, color, other) {
  const note = noteTurn();
  tell({ do: 'play', card: c, color, with: other }, () => {
    keepTurn(note);
    const hand = seat.hand.slice();
    hand.splice(hand.indexOf(c), 1);
    saveSeat({ hand });
    // A +2, +4, skip or reverse can make it my turn again. Pause the buttons, so a
    // second tap on the same spot can't play another card by accident.
    ui.hold = Date.now() + 1200;
    setTimeout(draw, 1250);
    ui.sel = null;
    message = hand.length === 1 ? 'One card left: say UNO!' : '';
  });
}

const GAME = {
  create() { const name = myName(); if (name) tell({ do: 'create', name }, enter); },
  join() { const name = myName(); if (name) tell({ do: 'join', name, code: joining || $('codebox').value }, enter); },
  nojoin() { joining = ''; history.replaceState(null, '', location.pathname); },
  solo() { const old = recall('cardsense'); solo = old?.seats && !old.example ? old : FRESH; past = []; message = ''; ui.mode = solo.top ? 'hand' : 'top'; },
  home() { if (solo) solo = null; else forget(); message = ''; },
  other() { ui.other = !ui.other; },
  menu() { ui.menu = !ui.menu; },
  async copy() {
    const link = `${location.origin}/?game=${game.code}`;
    try { await navigator.clipboard.writeText(link); message = 'Link copied. Send it to the other players.'; } catch { message = 'Send this link: ' + link; }
    draw();
  },
  setup() { ui.setup = { rules: { ...game.rules }, top: null, color: 'r', turn: null }; ui.pick = 'r'; pileTop(); },
  eye() { ui.menu = false; eyeStart(); },
  eyeoff() { ui.menu = false; eyeOff(); saveSeat({ eye: false }); },
  voice() { saveSeat({ voice: !speaks() }); if (speaks()) voice.talk(['turn']); else voice.shush(); },
  sawyes() { doIt('yes'); },
  sawno() { doIt('no'); },
  fix() { ui.menu = false; ui.setup = { fix: true, top: game.top, color: game.color, turn: game.turn, dir: game.dir }; },
  cancel() { ui.setup = null; },
  dir() { ui.setup.dir = -ui.setup.dir; },
  start() { const { top, color, turn, rules } = ui.setup; tell({ do: 'start', top, color, turn, rules }, () => { ui.setup = null; }); },
  savefix() { const { top, color, turn, dir } = ui.setup; tell({ do: 'fix', top, color, turn, dir }, () => { ui.setup = null; }); },
  best(called, other) { const p = tableAdvice(); if (p?.card) playCard(p.card, called || p.color, other ?? p.with); },
  draw() { const note = noteTurn(); tell({ do: 'draw' }, () => keepTurn(note)); },
  take() { const note = noteTurn(); tell({ do: 'take' }, () => keepTurn(note)); },
  pass() { const note = noteTurn(); tell({ do: 'pass' }, () => keepTurn(note)); },
  undo() { tell({ do: 'undo' }); },
  end() { ui.menu = false; tell({ do: 'end' }); },
  leave() { ui.menu = false; tell({ do: 'leave' }, () => { forget(); message = ''; }); },
  count() { tell({ do: 'count', count: seat.hand.length }); },
  remove() { const hand = seat.hand.slice(); hand.splice(ui.sel, 1); ui.sel = null; editHand(hand); },
};

// Cards I tapped in as drawn that the table hasn't counted yet. Tapping quickly can
// get ahead of it, so they are counted one at a time.
let drawn = [];
function countDraws() {
  if (busy || !drawn.length) return;
  const k = drawn[0], due = game.due, note = noteTurn(), v = game.v;
  tell({ do: due ? 'take' : 'draw' }, () => {
    if (due) drawn = []; else drawn.shift();
    keepTurn(note);
    message = due ? `Counted you as taking ${cards(due)}. Add the rest.` : `Counted ${E.name(k)} as ${game.rules.until ? 'a' : 'the'} card you drew.`;
  }).then(() => { if (game?.v === v) drawn = []; countDraws(); });
}

function addCard(k) {
  const hand = solo ? solo.hand : seat.hand;
  if (hand.filter(c => c === k).length >= E.copies(k)) { message = `A deck only has ${E.copies(k)} of ${E.name(k)}.`; return; }
  const next = sorted([...hand, k]);
  if (solo) change({ hand: next }); else {
    // Picking up a card when I hold the right number, on my turn, means I drew it.
    // With "draw until you can play", so does the next one, if the last did not fit.
    const last = drawn.at(-1) || game.drawn || ui.got, more = game.rules.until && last && !E.canPlay(last, hand, game.top, game.color);
    const drew = game.turn === game.me && (!game.drew && !drawn.length || more) && hand.length === game.players[game.me].count + drawn.length;
    editHand(next);
    ui.sel = null;
    message = '';
    if (drew) { ui.got = k; drawn.push(k); countDraws(); }
  }
}

document.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  const d = b.dataset;
  tapped = Date.now();
  voice.unlock();
  error = '';
  if (d.do) (solo && SOLO[d.do] || GAME[d.do])();
  else if (d.c) ui.pick = d.c;
  else if (d.k) {
    if (ui.setup) Object.assign(ui.setup, { chosen: true, top: d.k, color: E.isWild(d.k) ? null : d.k[0] });
    else if (solo && ui.mode === 'top') change({ top: d.k, color: E.isWild(d.k) ? solo.color : d.k[0], waiting: false }, d.k[1] === 'R' && solo.others.length > 1 ? 'If someone just played this reverse, tap Swap direction.' : '');
    else addCard(d.k);
  }
  else if (d.color) { if (ui.setup) ui.setup.color = d.color; else change({ color: d.color }); }
  else if (d.saw) doIt('yes', d.saw);
  else if (d.sawwith) doIt('yes', '', +d.sawwith);
  else if (d.bestcall) (solo ? SOLO.sbest : GAME.best)(d.bestcall);
  else if (d.bestwith) GAME.best('', +d.bestwith);
  else if (d.call) playCard(seat.hand[ui.sel], d.call, d.with && +d.with);
  else if (d.rule) ui.setup.rules[d.rule] = !ui.setup.rules[d.rule];
  else if (d.first) ui.setup.turn = +d.first;
  else if (d.n) change({ others: solo.others.map((n, i) => (i === +d.n ? Math.max(1, n + +d.d) : n)) });
  else if (d.i) {
    if (solo) { const hand = solo.hand.slice(), [c] = hand.splice(+d.i, 1); change({ hand }, `Took out ${E.name(c)}.`); }
    else ui.sel = ui.sel === +d.i ? null : +d.i;
  }
  draw();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && (e.target.id === 'codebox' || (e.target.id === 'name' && joining))) GAME.join();
});

draw();
loop();
}
