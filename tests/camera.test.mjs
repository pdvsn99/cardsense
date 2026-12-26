import test from 'node:test';
import assert from 'node:assert/strict';
import { camera, clean } from '../netlify/lib/camera.mjs';
import { localStore } from '../tools/dev-server.mjs';

test('a screen sees what the phone reads, and only the phone can change it', async () => {
  const { store, stop } = await localStore();
  try {
    const { body: { code, token } } = await camera(store, { do: 'start' });
    assert.match(code, /^[A-Z]{6}$/);
    const seen = { w: 100, h: 80, at: 5, cards: [{ card: 'r7', color: 'r', x: 10, y: 20, size: 30 }] };
    assert.equal((await camera(store, { do: 'show', code, token: 'no', seen })).status, 403);
    await camera(store, { do: 'ask', code, id: 'a', sdp: 'offer' });
    assert.deepEqual((await camera(store, { do: 'show', code, token, seen })).body.ask, { id: 'a', sdp: 'offer' });
    await camera(store, { do: 'answer', code, token, id: 'a', sdp: 'answer' });
    assert.deepEqual((await camera(store, { do: 'see', code: code.toLowerCase(), id: 'a' })).body, { seen, answer: 'answer' });
    assert.equal((await camera(store, { do: 'see', code, id: 'other' })).body.answer, null);
    assert.equal(JSON.stringify((await camera(store, { do: 'see', code, id: 'a' })).body).includes(token), false);
    assert.equal((await camera(store, { do: 'see', code: 'ZZZZZZ' })).status, 404);
  } finally { await stop(); }
});

test('odd readings from a phone are cleaned', () => {
  assert.deepEqual(clean({ cards: [null, { card: '<b>', color: 'x', x: -1, y: 'q', size: 4.4 }] }).cards, [{ card: null, color: 'w', x: 0, y: 0, size: 4 }]);
});
