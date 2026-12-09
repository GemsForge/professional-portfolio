#!/usr/bin/env node
/**
 * One-time Google consent for the owner dashboard Worker (#212).
 *
 * Run on the owner's Mac with the Desktop OAuth client JSON downloaded from
 * the Google Cloud console (project owner-dashboard-517023):
 *
 *   node scripts/google-consent.mjs ~/Secrets/owner-dashboard-oauth.json
 *
 * It opens Google's consent page for the four read-only scopes, waits for the
 * redirect on 127.0.0.1 (loopback, so no redirect URL is registered), and
 * copies the refresh token to the clipboard. Secrets are never printed. The
 * owner then pastes it with `npx wrangler secret put GOOGLE_REFRESH_TOKEN`.
 *
 *   node scripts/google-consent.mjs <file> --copy client-id
 *   node scripts/google-consent.mjs <file> --copy client-secret
 *
 * copy the client ID or secret the same way, for the other two Worker secrets.
 *
 *   node scripts/google-consent.mjs <file> --messenger
 *
 * asks instead for the Messenger's separate Gmail grant (#251): read mail and
 * save drafts (`MESSENGER_SCOPES`). Its refresh token goes in
 * `MESSENGER_GOOGLE_REFRESH_TOKEN`, so the dashboard grant stays read-only and
 * either grant can be revoked on its own.
 *
 * Uses PKCE (S256) and a random `state`, per Google's installed-app flow.
 * macOS only (`open`, `pbcopy`), matching the owner's machine.
 */
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

/** Read-only scopes; must match GOOGLE_SCOPES in lib/owner-dashboard-google.ts. */
export const SCOPES = [
  'https://www.googleapis.com/auth/gmail.metadata',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
  'https://www.googleapis.com/auth/spreadsheets.readonly',
];
/**
 * Messenger grant (#251): read labelled mail and save reply drafts. Must match
 * MESSENGER_GOOGLE_SCOPES in lib/messenger-gmail.ts. `gmail.compose` would
 * also allow sending; the Worker only creates drafts.
 */
export const MESSENGER_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
];
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const WAIT_MS = 5 * 60 * 1000;

/**
 * Reads the downloaded client file. Only a Desktop ("installed") client is
 * accepted, because the loopback redirect needs no registered URL.
 * @param {string} text the JSON file's contents
 * @returns {{ clientId: string, clientSecret: string }}
 */
export function readClient(text) {
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new Error('The client file is not valid JSON.'); }
  const client = parsed?.installed;
  if (!client) throw new Error('Use the Desktop app client JSON (it has an "installed" section).');
  if (typeof client.client_id !== 'string' || typeof client.client_secret !== 'string') throw new Error('The client file has no client ID or secret.');
  return { clientId: client.client_id, clientSecret: client.client_secret };
}

/** @returns {{ verifier: string, challenge: string }} a PKCE pair (S256). */
export function pkcePair() {
  const verifier = randomBytes(48).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

/**
 * The consent URL. `access_type=offline` asks for a refresh token and
 * `prompt=consent` makes Google issue a new one even after an earlier grant.
 */
export function authUrl({ clientId, redirectUri, state, challenge, scopes = SCOPES }) {
  const params = new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: scopes.join(' '),
    access_type: 'offline', prompt: 'consent', state, code_challenge: challenge, code_challenge_method: 'S256',
  });
  return `${AUTH_URL}?${params}`;
}

/** Scopes from `scopes` that Google did not grant (the owner can untick some on the consent page). */
export function missingScopes(granted, scopes = SCOPES) {
  const have = new Set(String(granted ?? '').split(/\s+/));
  return scopes.filter((scope) => !have.has(scope));
}

/** Copies text to the macOS clipboard without printing it. */
function copy(text) {
  return new Promise((resolve, reject) => {
    const child = spawn('pbcopy');
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error('pbcopy failed.'))));
    child.stdin.end(text);
  });
}

/** Waits for Google's redirect and returns the authorization code. */
function waitForCode(server, state) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('No answer from Google within 5 minutes.')), WAIT_MS);
    server.on('request', (request, response) => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      if (url.pathname !== '/callback') { response.writeHead(404).end(); return; }
      const done = (message, error) => {
        response.writeHead(error ? 400 : 200, { 'Content-Type': 'text/plain; charset=utf-8' }).end(message);
        clearTimeout(timer);
        if (error) reject(error); else resolve(url.searchParams.get('code'));
      };
      if (url.searchParams.get('state') !== state) return done('State mismatch. Close this tab and run the helper again.', new Error('State mismatch.'));
      if (url.searchParams.get('error')) return done('Consent was not given. You can close this tab.', new Error(`Google returned ${url.searchParams.get('error')}.`));
      if (!url.searchParams.get('code')) return done('No authorization code arrived. Close this tab and run the helper again.', new Error('No authorization code arrived from Google.'));
      done('Done. You can close this tab and go back to the terminal.');
    });
  });
}

async function main(argv) {
  const messenger = argv.includes('--messenger');
  const [file, flag, what] = argv.filter((arg) => arg !== '--messenger');
  if (!file) throw new Error('Usage: node scripts/google-consent.mjs <client.json> [--copy client-id|client-secret] [--messenger]');
  const scopes = messenger ? MESSENGER_SCOPES : SCOPES;
  const secretName = messenger ? 'MESSENGER_GOOGLE_REFRESH_TOKEN' : 'GOOGLE_REFRESH_TOKEN';
  const { clientId, clientSecret } = readClient(await readFile(file, 'utf8'));

  if (flag === '--copy') {
    if (what === 'client-id') { await copy(clientId); console.log('Client ID copied to the clipboard.'); return; }
    if (what === 'client-secret') { await copy(clientSecret); console.log('Client secret copied to the clipboard.'); return; }
    throw new Error('--copy takes client-id or client-secret.');
  }

  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const redirectUri = `http://127.0.0.1:${server.address().port}/callback`;
  const state = randomBytes(16).toString('hex');
  const { verifier, challenge } = pkcePair();
  try {
    const url = authUrl({ clientId, redirectUri, state, challenge, scopes });
    console.log(messenger
      ? 'Opening Google consent in your browser. Sign in as forgekeeper@gemsforge.com and allow reading mail and managing drafts for the Messenger.'
      : 'Opening Google consent in your browser. Sign in as the dashboard owner and allow the four read-only permissions.');
    console.log(`If no browser opens, visit:\n${url}\n`);
    spawn('open', [url], { stdio: 'ignore' }).on('error', () => undefined);
    const code = await waitForCode(server, state);

    const response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code', code_verifier: verifier }),
    });
    const token = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`Google refused the code (HTTP ${response.status}${token.error ? `, ${token.error}` : ''}).`);
    const missing = missingScopes(token.scope, scopes);
    if (missing.length) throw new Error(`These permissions were not granted: ${missing.join(', ')}. Run again and allow all of them.`);
    if (!token.refresh_token) throw new Error('Google sent no refresh token. Remove the app at myaccount.google.com/permissions and run again.');
    await copy(token.refresh_token);
    console.log('Refresh token copied to the clipboard. Store it now (paste when asked):');
    console.log(`  npx wrangler secret put ${secretName} --name <worker name>`);
    console.log('Then clear the clipboard: pbcopy < /dev/null');
  } finally {
    server.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
