# CardSense

An UNO assistant. Everyone joins the same game on their own phone, and each phone suggests the best card from its own hand.

## Playing with card holders

This is the main way to play, and what the home screen leads with. The older version, one camera over two face-up hands (`table.html`), is kept as a backup under **Other ways to play**.

Each player's phone sits in their holder with its back camera facing the cards. A tablet lies above the discard pile.

1. Start a game on one phone and join it on the others, then tap **Read my cards in a holder** on each phone.
2. Open `pile.html` on the tablet and type the game code. It isn't a player and never sees a hand.
3. Deal, then tap **Start the round** on any phone. The first discard is filled in from the tablet.

`public/holder.js` runs on the phone of whoever's turn it is, and compares their holder with the pile. If a card left the holder and the same one is on the pile, it was played. If a new card is on the pile and nothing left the holder, it was drawn and played. New cards in the holder were drawn or picked up. When only one camera has seen something, the phone asks its player. After an undo it always asks. Wilds always ask for the colour, and with more than two players a hand-swapping 7 asks who with. Everything can still be tapped in by hand.

Only card names leave the devices. The tablet's report is kept apart from the table (`-pile` in `netlify/lib/handle.mjs`), with the table's version when that card appeared, so an old card isn't taken for a new move. Each phone says when it is its player's turn, and the tablet makes the comments, using only what everyone can see.

Known gap: if someone draws a card and plays it straight onto an identical one, neither camera can tell. They tap it in.

## Playing without cameras

1. One person types their name and taps **Start a game**. They get a four-letter code.
2. Everyone else opens the invite link, or taps **Join a game** and types the code.
3. Anyone sets the first discard and who goes first.
4. Each person enters their own 7 cards, then taps what they do on their turn.

The phones share the top discard, whose turn it is, the direction and how many cards each player holds. The server also knows each hand, so the advice can use it, but it never sends anyone's cards to another phone. Games disappear from use a day after the last tap.

## Saved rounds

When a round ends, it is saved in Supabase: player names, every move, the hands, what the app advised and who won. With a camera, it also saves each thing the camera noticed, whether the players agreed, and what it really was (`camera_guesses`); never pictures. The website can add rounds but not read them. Rounds are not saved in one-phone mode, or if someone leaves partway through.

The server needs `ROUND_SECRET` set in Netlify. Only its fingerprint is stored in Supabase.

The camera page can also read overlapping cards held upright in rows, from their top left corners (`public/corners.js`). Choose "Cards in a holder" on the phone to try it out without a game.

The winner of each round gets the points left in the other hand, and the table screen keeps a running score to 500.

The table screen says whose turn it is, with a joke from `public/lines.js` that fits the game. It uses the device's own voice. For a nicer one, set `ELEVENLABS_API_KEY` in Netlify, and `ELEVENLABS_VOICE` to a voice ID to choose another voice. Player names are then sent to ElevenLabs. Each sentence is made once and kept (`netlify/lib/voice.mjs`). After changing either voice setting, publish the site again for it to take effect.

To run it on a computer: `npm install`, then `npm run dev`.

## The parts

| Part | What it does | Status |
| --- | --- | --- |
| Advice engine (`public/engine.js`) | Picks the best card | Working |
| Screens (`public/index.html`, `public/app.js`) | Where you join a game, tap in cards and read the advice | Working |
| Card recognition (`public/reader.js`, `public/camera.html`) | A phone camera names the cards it sees | Being tried out |
| Table screen (`public/table.html`) | A shared tablet follows the camera and suggests the best move | Being tried out |
| Holder reading (`public/corners.js`, `public/holder.js`) | Each phone reads its own player's cards | Being tried out |
| Pile camera (`public/pile.html`) | A tablet above the discard pile sees what is played | Being tried out |
| Phone stand | 3D printed holder facing a player's hand | Being printed |
| Pile stand | Taller holder so a spare phone looks down at the piles | Not started |
| Shared table (`netlify/`) | Keeps every phone in a game in step, without anyone's hand | Working |
| Round history (`supabase/`) | Saves finished rounds, so there is something to learn from | Working |
| Learning | Uses saved rounds to improve the advice | Not started |

## How the advice works

It plays out thousands of imaginary rounds for each card you could play and each colour you could call, and picks what wins most often.

In a shared game the server uses everyone's real cards, so it knows which colour hurts the other players. The phone only gets the suggestion and reasons based on what everyone can see. If the server can't be reached, or on one phone, it falls back on your hand and the cards already played.

If someone still has cards to enter, it guesses only the missing ones, and the phone says the advice is weaker.

In a shared game it can suggest drawing on purpose when that is clearly better, but not again until you have played three more cards. If everyone does it all the time, rounds drag on and nobody gains. In `turns`, that shows as an `advice_chance` with no `advice_card`.

Measured at a few hundred mid-game moments, compared with the first version: using everyone's cards made each choice about 4 to 5% more likely to win the round, and 4 to 8% for wilds.

Tried and dropped: looking ahead with a search tree (Monte Carlo tree search). Over 1,071 two-player deals, each played twice with the sides swapped, it won 50.0% (+/- 1.8) against the current engine and took longer.

Official rules, plus house rules chosen when a round is set up: stacking (+2 on +2, +4 on +4, +4 on +2), everyone passing hands on a 0, picking who to swap hands with on a 7, and drawing until a card fits. A stacked +4 can be played whatever else you hold. When hands are swapped, the server moves the cards already entered, so nobody types them in again. One-phone mode has no house rules. In `turns`, someone taking a stack is a `take`. It does not cover challenging a wild draw four.

## Updates

Phones reload themselves when the site changes, at a quiet moment. After changing anything in `public`, run `npm run stamp`, or the tests will fail.

## Checks

    npm test
    node tools/simulate.js
    node tools/simulate.js --tune

## Reading cards with a camera (in progress)

`camera.html` reads the cards. Open it on the phone above the table and start the camera, then open it on another screen and type the code. The phone reads the cards itself with `public/reader.js` (colour areas, tilted ovals, and comparing symbols with `public/symbols.js`; no AI service). The picture goes straight from the phone to the watching screen. The server only keeps the card names and places, and passes on the two devices' connection details (`netlify/lib/camera.mjs`).

`table.html` is the shared screen for two players with their cards face up, one hand on each side of the picture and the discard pile in the middle. `public/watcher.js` compares several readings in a row with the game and suggests what happened (played, drew, picked up), and the players confirm with a tap. It holds both players' places in an ordinary game, so rules, advice, undo and saving use the same server code. It also says whose turn it is out loud.

This version has the hands face up. To keep them hidden, see Playing with card holders.
