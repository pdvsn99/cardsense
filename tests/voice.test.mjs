import test from 'node:test';
import assert from 'node:assert/strict';
import { speak } from '../netlify/lib/voice.mjs';
import { handle } from '../netlify/lib/handle.mjs';
import { localStore } from '../tools/dev-server.mjs';

test('only players get the voice, and each sentence is made once', async () => {
  const { store, stop } = await localStore(), env = { ELEVENLABS_API_KEY: 'k' }, made = [];
  const say = async (text) => { made.push(text); return Buffer.from('sound'); };
  try {
    const { body: { token, game: { code } } } = await handle(store, { do: 'create', name: 'Paul' });
    const ask = (o, e = env, s = say) => speak(store, store, { code, token, seat: 0, ...o }, e, s);
    assert.equal((await ask({}, {})).status, 404);
    assert.equal((await ask({ token: 'guess' })).status, 403);
    assert.equal((await ask({ token: undefined })).status, 403);
    assert.equal((await ask({ seat: 5 })).status, 403);
    assert.equal((await ask({ code: 'ZZZZ' })).status, 403);
    assert.deepEqual(made, []);
    assert.equal((await ask({}, env, async () => { throw new Error('refused'); })).status, 502);
    assert.equal((await ask({})).audio.toString(), 'sound');
    assert.equal((await ask({ text: 'something else' })).audio.toString(), 'sound');
    await ask({ again: true });
    assert.deepEqual(made, ["It's your turn, Paul.", 'Go again, Paul.']);
    await store.setJSON('made-' + new Date().toISOString().slice(0, 10), { n: 100 });
    assert.equal((await ask({ again: true })).status, 200);
    assert.equal((await ask({}, { ...env, ELEVENLABS_VOICE: 'other' })).status, 429);
  } finally { await stop(); }
});
