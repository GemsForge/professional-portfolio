import assert from 'node:assert/strict';
import test from 'node:test';
import { SCOPES, authUrl, missingScopes, pkcePair, readClient } from '../scripts/google-consent.mjs';
import { createHash } from 'node:crypto';

/**
 * The one-time consent helper (#212). Only the pure parts are tested; the
 * browser, loopback server and clipboard are exercised by the owner once.
 * Client values are fictional.
 */

test('only a Desktop client file is accepted', () => {
  assert.deepEqual(readClient(JSON.stringify({ installed: { client_id: 'id.apps.example', client_secret: 's-test' } })), { clientId: 'id.apps.example', clientSecret: 's-test' });
  assert.throws(() => readClient(JSON.stringify({ web: { client_id: 'x', client_secret: 'y' } })), /Desktop app/);
  assert.throws(() => readClient('not json'), /not valid JSON/);
});

test('the consent URL asks offline for exactly the read-only scopes, with PKCE and state', () => {
  const { verifier, challenge } = pkcePair();
  assert.equal(createHash('sha256').update(verifier).digest('base64url'), challenge);
  const url = new URL(authUrl({ clientId: 'id.apps.example', redirectUri: 'http://127.0.0.1:5555/callback', state: 'st', challenge }));
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  const p = url.searchParams;
  assert.deepEqual([p.get('access_type'), p.get('prompt'), p.get('state'), p.get('code_challenge_method'), p.get('redirect_uri')], ['offline', 'consent', 'st', 'S256', 'http://127.0.0.1:5555/callback']);
  assert.deepEqual(p.get('scope').split(' '), SCOPES);
  assert.ok(SCOPES.every((scope) => /readonly$|metadata$/.test(scope)), 'no write scopes');
});

test('a partial grant is reported instead of saved', () => {
  assert.deepEqual(missingScopes(SCOPES.join(' ')), []);
  assert.deepEqual(missingScopes(SCOPES.slice(1).join(' ')), [SCOPES[0]]);
  assert.deepEqual(missingScopes(undefined), SCOPES);
});
