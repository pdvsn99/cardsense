# CardSense

An UNO assistant. Everyone joins the same game on their own phone, and each phone suggests the best card from its own hand.

## Playing together

1. One person types their name and taps **Start a game**. They get a four-letter code.
2. Everyone else opens the invite link, or taps **Join a game** and types the code.
3. Anyone sets the first discard and who goes first.
4. Each person enters their own 7 cards, then taps what they do on their turn.

The phones share the top discard, whose turn it is, the direction and how many cards each player holds. Your cards stay on your phone until the round ends. Games disappear from use a day after the last tap.

## Saved rounds

When a round ends, each phone sends the hands it held, and the round is saved in Supabase: player names, every move, the hands, what the app advised and who won. The website can add rounds but not read them. Rounds are not saved in one-phone mode, or if someone leaves partway through.

The server needs `ROUND_SECRET` set in Netlify. Only its fingerprint is stored in Supabase.

To run it on a computer: `npm install`, then `npm run dev`.

## The parts

| Part | What it does | Status |
| --- | --- | --- |
| Advice engine (`public/engine.js`) | Picks the best card | Working |
| Screens (`public/index.html`, `public/app.js`) | Where you join a game, tap in cards and read the advice | Working |
| Card recognition | A phone camera names the cards it sees | Not started |
| Phone stand | 3D printed holder facing a player's hand | Not started |
| Pile stand | Taller holder so a spare phone looks down at the piles | Not started |
| Shared table (`netlify/`) | Keeps every phone in a game in step, without anyone's hand | Working |
| Round history (`supabase/`) | Saves finished rounds, so there is something to learn from | Working |
| Learning | Uses saved rounds to improve the advice | Not started |

## How the advice works

For each card you could play, it deals the cards you can't see at random and plays out up to 1,000 imaginary rounds. It starts from simple rules, such as saving wilds, and the imaginary rounds overrule them as evidence builds up.

Measured over 6,000 simulated rounds each, against players who play any card that fits and save wilds for last:

| Players | Advice wins | Even share |
| --- | --- | --- |
| 2 | 54.7% (+/- 1.3) | 50% |
| 4 | 26.3% (+/- 1.1) | 25% |

UNO is mostly luck, so the edge is small, especially with more players.

Official rules. It does not cover challenging a wild draw four, and it doesn't yet remember cards played earlier in the round.

## Checks

    npm test
    node tools/simulate.js
    node tools/simulate.js --tune
