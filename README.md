# CardSense

An UNO assistant. Enter your hand and the top discard, and it suggests the best card to play.

To try it, open `index.html` in any phone or computer browser. Keep it in the same folder as `engine.js`.

## The parts

| Part | What it does | Status |
| --- | --- | --- |
| Advice engine (`engine.js`) | Picks the best card | Working |
| Advice screen (`index.html`) | Where you tap in cards and read the advice | Working |
| Card recognition | A phone camera names the cards it sees | Not started |
| Phone stand | 3D printed holder facing a player's hand | Not started |
| Pile stand | Taller holder so a spare phone looks down at the piles | Not started |
| Game link | Shares the top card and card counts between phones, but never anyone's hand | Not started |
| Learning | Saves finished rounds and adjusts the strategy | Not started |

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

    node --test tests/*.test.js
    node tools/simulate.js
    node tools/simulate.js --tune
