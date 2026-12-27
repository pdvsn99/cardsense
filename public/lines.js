// What the table says out loud. {me} is the player being spoken to, {them} the other one.
// The first line of each turn list is the plain one, and they all end with the name, because
// computers often swallow the start of a sentence. COMMENTS are asides, said at any time.
(function (root) {
  const LINES = {
    turn: ["It's your turn, {me}.", "No rush. Actually, a bit of rush. Your turn, {me}.", "The cards are waiting, and they are judging you. Your turn, {me}.", "Do something clever. Or don't. Your turn, {me}.",
      "I know what I'd play. Your turn, {me}.", "Try to look confident. Your turn, {me}.", "Any day now. Your turn, {me}."],
    again: ["Go again, {me}.", "{them} can sit this one out. Go again, {me}.", "Turns are for sharing, but not today. Go again, {me}.", "{them}, put the kettle on. Go again, {me}."],
    hit: ["{them} picks up. Go again, {me}.", "Extra cards for {them}. Friendship on hold. Go again, {me}.", "That was cold. Go again, {me}.", "{them} will remember that. Go again, {me}."],
    due: ["Stack it or take the cards, {me}.", "Incoming! Stack it or take the cards, {me}.", "There is a bill to pay. Stack it or take the cards, {me}."],
    took: ["{them} took the cards. Your turn, {me}.", "{them} took the lot. Try not to smile. Your turn, {me}."],
    drew: ["{them} had to draw. Your turn, {me}.", "Nothing from {them}. Awkward. Your turn, {me}.", "The deck was not kind to {them}. Your turn, {me}."],
    danger: ["{them} has one card left. Your turn, {me}.", "{them} has one card left. No pressure, {me}.", "One card left for {them}. This would be a good time to panic, {me}.", "{them} is far too happy. Do something, {me}."],
    last: ["One card left. Your turn, {me}.", "One card left. Don't mess it up, {me}.", "So close I can taste it. Your turn, {me}."],
    big: ["You have a lot of cards. Your turn, {me}.", "That's not a hand, that's a library. Your turn, {me}.", "Are you collecting them? Your turn, {me}.", "At least you have options. Your turn, {me}."],
    swap: ["The hands swapped. Your turn, {me}.", "New hand, same problems. Your turn, {me}.", "Everything you worked for now belongs to someone else. Your turn, {me}."],
    win: ["The winner is {me}.", "It's all over. {them}, you were also there. The winner is {me}.", "Nobody likes a show-off. The winner is {me}.", "{them} demands a rematch. The winner is {me}."],
    slow: ["Take your time, {me}. The rest of us have nowhere to be.", "I've seen glaciers move faster, {me}.", "Is {me} still with us?", "It's a card game, {me}, not a mortgage.", "{them}, wake me when something happens.", "Staring at them won't change the colours, {me}."],
    chat: ["I can hear {me} thinking.", "I'm not saying who I'm rooting for. But it isn't {me}.", "{them} looks nervous.", "This is going to end in an argument.", "I could be running a casino right now.", "{them}, no helping."],
    ignored: ["Not what I said, but fine, {me}.", "Oh, so we're ignoring me now, {me}?", "Bold. Wrong, but bold, {me}.", "I'll just talk to myself then."],
    agreed: ["Good choice, {me}. Mine, actually.", "Finally, someone who listens.", "You're welcome, {me}."],
    refused: ["Fine. I saw nothing.", "My mistake. It won't be the last.", "Are you sure? All right, you're the one with hands."],
    ouch: ["Extra cards for {me}. Friendship on hold.", "That was cold. {me} will remember that.", "Poor {me}. Well, poor-ish."],
    skipped: ["Turns are for sharing, {me}. Just not today.", "{me}, put the kettle on.", "{me} can sit this one out."],
    uno: ["{me} has one card left. This would be a good time to panic.", "One card left. {me} is far too happy.", "One card left for {me}. Somebody do something."],
    lot: ["{me} took the lot. Try not to smile.", "There was a bill to pay, and {me} paid it."],
    stuck: ["Nothing from {me}. Awkward.", "The deck was not kind to {me}."],
    library: ["That's not a hand, {me}, that's a library.", "Are you collecting them, {me}?", "At least you have options, {me}."],
    swapped: ["Everything you worked for now belongs to someone else.", "New hands, same problems."],
    undone: ["Time travel. Very brave.", "We'll pretend that never happened.", "Changed your mind? How surprising."],
  };
  const COMMENTS = ['ouch', 'skipped', 'uno', 'lot', 'stuck', 'library', 'swapped', 'slow', 'chat', 'ignored', 'agreed', 'refused', 'undone'];
  const line = (kind, n, me, them) => { const t = Object.hasOwn(LINES, kind) && LINES[kind][n]; return typeof t === 'string' ? t.replace(/\{(me|them)\}/g, (_, k) => (k === 'me' ? me : them)) : null; };

  // Which list fits the game right now. game is the table as the server sends it.
  function mood(game) {
    if (game.status === 'over') return 'win';
    const { turn, last: l, players, due } = game, me = players[turn].count, them = players[1 - turn].count;
    const again = l?.type === 'play' && l.seat === turn;
    if (due) return 'due';
    if (l?.type === 'play' && l.swap) return 'swap';
    if (them === 1) return 'danger';
    if (me === 1) return 'last';
    if (again) return l.drew ? 'hit' : 'again';
    if (l?.type === 'take') return 'took';
    if (me >= 12) return 'big';
    if (l?.type === 'pass') return 'drew';
    return 'turn';
  }
  // What to say about the last move, for any number of players: [seat, kind] or null.
  // Only from what everyone at the table can see. Each phone calls its own turn, so these don't.
  function remark({ last: l, players }) {
    const seat = (name) => players.findIndex((p) => p.name === name);
    if (!l) return null;
    if (l.type === 'undo') return [l.seat, 'undone'];
    if (l.type === 'play') {
      if (l.swap) return [l.seat, 'swapped'];
      if (players[l.seat]?.count === 1) return [l.seat, 'uno'];
      if (l.drew && l.hit) return [seat(l.hit), players[seat(l.hit)]?.count >= 12 ? 'library' : 'ouch'];
      if (l.hit) return [seat(l.hit), 'skipped'];
    }
    if (l.type === 'take') return [l.seat, players[l.seat]?.count >= 12 ? 'library' : 'lot'];
    if (l.type === 'pass') return [l.seat, 'stuck'];
    return null;
  }
  const api = { LINES, COMMENTS, line, mood, remark };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CardLines = api;
})(typeof self !== 'undefined' ? self : this);
