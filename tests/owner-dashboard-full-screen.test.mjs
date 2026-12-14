import assert from 'node:assert/strict';
import test from 'node:test';
import { FULL_SCREEN_CLASS, FULL_SCREEN_KEY, applyFullScreen, savedFullScreen } from '../lib/owner-dashboard-full-screen.ts';

/** A fake document and sessionStorage that record what the mode did (#385). */
function fakes({ api = true, refuse = false } = {}) {
  const classes = new Set();
  const calls = [];
  const doc = {
    fullscreenElement: null,
    documentElement: {
      classList: { toggle: (name, force) => { if (force) classes.add(name); else classes.delete(name); return Boolean(force); } },
      ...(api ? { requestFullscreen: async () => { calls.push('request'); if (refuse) throw new Error('denied'); doc.fullscreenElement = {}; } } : {}),
    },
    ...(api ? { exitFullscreen: async () => { calls.push('exit'); doc.fullscreenElement = null; } } : {}),
  };
  const store = new Map();
  const storage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: (key) => store.delete(key) };
  return { doc, classes, calls, storage };
}

test('full screen hides the menu, asks the browser for full screen and remembers it; turning it off undoes all three (#385)', async () => {
  const { doc, classes, calls, storage } = fakes();
  await applyFullScreen(doc, true, storage);
  assert.ok(classes.has(FULL_SCREEN_CLASS));
  assert.deepEqual(calls, ['request']);
  assert.equal(storage.getItem(FULL_SCREEN_KEY), '1');
  assert.equal(savedFullScreen(storage), true);
  await applyFullScreen(doc, false, storage);
  assert.ok(!classes.has(FULL_SCREEN_CLASS));
  assert.deepEqual(calls, ['request', 'exit']);
  assert.equal(savedFullScreen(storage), false);
});

test('without the Fullscreen API, or when the browser refuses, the wider layout still applies (#385)', async () => {
  const phone = fakes({ api: false });
  await applyFullScreen(phone.doc, true, phone.storage);
  assert.ok(phone.classes.has(FULL_SCREEN_CLASS));
  const refused = fakes({ refuse: true });
  await applyFullScreen(refused.doc, true, refused.storage);
  assert.ok(refused.classes.has(FULL_SCREEN_CLASS));
  assert.deepEqual(refused.calls, ['request']);
});

test('restoring after a reload changes only the layout, never asking for browser full screen without a click (#385)', async () => {
  const { doc, classes, calls, storage } = fakes();
  await applyFullScreen(doc, true, storage, false);
  assert.ok(classes.has(FULL_SCREEN_CLASS));
  assert.deepEqual(calls, []);
  assert.equal(savedFullScreen(null), false);
  assert.equal(savedFullScreen({ getItem: () => { throw new Error('blocked'); } }), false, 'blocked storage reads as off');
});
