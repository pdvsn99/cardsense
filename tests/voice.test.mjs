import test from 'node:test';
import assert from 'node:assert/strict';
import { speak } from '../netlify/lib/voice.mjs';
import { handle } from '../netlify/lib/handle.mjs';
import lines from '../public/lines.js';
import { localStore } from '../tools/dev-server.mjs';

test('only players get the voice, and each sentence is made once', async () => {
  const { store, stop } = await localStore(), env = { ELEVENLABS_API_KEY: 'k' }, made = [];
  const say = async (text) => { made.push(text); return Buffer.from('sound'); };
  try {
    const { body: { token, game: { code } } } = await handle(store, { do: 'create', name: 'Paul' });
    const ask = (o, e = env, s = say) => speak(store, store, { code, token, seat: 0, kind: 'turn', n: 0, ...o }, e, s);
    assert.equal((await ask({}, {})).status, 404);
    assert.equal((await ask({ token: 'guess' })).status, 403);
    assert.equal((await ask({ token: undefined })).status, 403);
    assert.equal((await ask({ seat: 5 })).status, 403);
    assert.equal((await ask({ code: 'ZZZZ' })).status, 403);
    for (const bad of [{ kind: 'x' }, { kind: 'constructor' }, { n: 99 }, { n: 'length' }, { n: 'join' }]) assert.equal((await ask(bad)).status, 400);
    assert.deepEqual(made, []);
    assert.equal((await ask({}, env, async () => { throw new Error('refused'); })).status, 502);
    assert.equal((await ask({})).audio.toString(), 'sound');
    assert.equal((await ask({ text: 'something else' })).audio.toString(), 'sound');
    await ask({ kind: 'win' });
    assert.deepEqual(made, ["It's your turn, Paul.", 'The winner is Paul.']);
    await store.setJSON('made-' + new Date().toISOString().slice(0, 10), { n: 200 });
    assert.equal((await ask({ kind: 'win' })).status, 200);
    assert.equal((await ask({}, { ...env, ELEVENLABS_VOICE: 'other' })).status, 429);
  } finally { await stop(); }
});

test('the line fits what just happened, and always ends by naming the right player', () => {
  const g = (o) => lines.mood({ status: 'playing', turn: 0, due: 0, players: [{ count: 5 }, { count: 5 }], last: null, ...o });
  const play = (o) => ({ last: { type: 'play', seat: 1, ...o } });
  assert.equal(g({}), 'turn');
  assert.equal(g({ status: 'over' }), 'win');
  assert.equal(g({ due: 2 }), 'due');
  assert.equal(g(play({ seat: 0 })), 'again');
  assert.equal(g(play({ seat: 0, drew: 2 })), 'hit');
  assert.equal(g(play({ swap: 'Bo' })), 'swap');
  assert.equal(g({ last: { type: 'take' } }), 'took');
  assert.equal(g({ last: { type: 'pass' } }), 'drew');
  assert.equal(g({ players: [{ count: 5 }, { count: 1 }] }), 'danger');
  assert.equal(g({ players: [{ count: 1 }, { count: 5 }] }), 'last');
  assert.equal(g({ players: [{ count: 12 }, { count: 5 }] }), 'big');
  for (const [kind, list] of Object.entries(lines.LINES)) if (!lines.COMMENTS.includes(kind)) list.forEach((_, n) => assert.match(lines.line(kind, n, 'Paul', 'Taylor'), /Paul\.$/));
});
