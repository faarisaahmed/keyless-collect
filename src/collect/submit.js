// Upload a finished session to the Keyless database (Neon Postgres via its Data API).
//
// The page can't hold a database password (anyone could read it), so it uses Neon Auth's
// anonymous tokens: the database lets that anonymous role INSERT into two tables and do
// nothing else: no reading, changing or deleting. Sessions land with status 'pending' and
// are reviewed before training.
//
// A session is gzip-compressed JSON, sent in ~1 MB base64 chunks (session_chunks), then one
// row of summary info (sessions) that marks the upload as complete.
import { DB } from './config.js';

const CHUNK = 900_000; // base64 characters per chunk

export const dbConfigured = () => !!(DB && DB.dataApi && DB.auth);

async function gzipBase64(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  const buf = new Uint8Array(await new Response(stream).arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return btoa(s);
}

let cachedToken = null;
async function anonToken(force = false) {
  if (cachedToken && !force && cachedToken.exp > Date.now() + 30_000) return cachedToken.jwt;
  const r = await fetch(`${DB.auth}/token/anonymous`, { credentials: 'omit' });
  if (!r.ok) throw new Error(`sign-in failed (${r.status})`);
  let jwt = r.headers.get('set-auth-jwt');
  if (!jwt) {
    const j = await r.json().catch(() => ({}));
    jwt = j.token || j.access_token || j.jwt || (j.session && (j.session.access_token || j.session.token)) || (j.data && j.data.token);
  }
  if (!jwt) throw new Error('sign-in returned no token');
  let exp = Date.now() + 5 * 60_000;
  try {
    const payload = JSON.parse(atob(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (payload.exp) exp = payload.exp * 1000;
  } catch {}
  cachedToken = { jwt, exp };
  return jwt;
}

async function insert(table, row) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const jwt = await anonToken(attempt > 0);
      const r = await fetch(`${DB.dataApi}/${table}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify(row),
      });
      if (r.ok) return;
      const msg = await r.text().catch(() => '');
      if (r.status === 409) return; // already uploaded (retry after a lost response)
      if (r.status < 500 && r.status !== 401 && r.status !== 429) throw Object.assign(new Error(`${r.status} ${msg.slice(0, 200)}`), { fatal: true });
      throw new Error(`${r.status} ${msg.slice(0, 200)}`);
    } catch (e) {
      if (e.fatal || attempt === 3) throw e;
      await new Promise((res) => setTimeout(res, 800 * 2 ** attempt));
    }
  }
}

/** Upload a session. onProgress(fraction). Resolves when stored; throws on failure. */
export async function submitSession(data, onProgress = () => {}) {
  const b64 = await gzipBase64(JSON.stringify(data));
  const chunks = [];
  for (let i = 0; i < b64.length; i += CHUNK) chunks.push(b64.slice(i, i + CHUNK));
  const id = data.sessionId;
  for (let i = 0; i < chunks.length; i++) {
    await insert('session_chunks', { session_id: id, idx: i, data: chunks[i] });
    onProgress((i + 1) / (chunks.length + 1));
  }
  const p = data.meta.participant || {};
  const s = data.summary || {};
  await insert('sessions', {
    id,
    alias: p.alias || null,
    style: p.style || null,
    hand: p.hand || null,
    keyboard: p.keyboard || null,
    layout: p.layout || null,
    camera: p.camera || null,
    minutes: s.activeMs ? s.activeMs / 60000 : null,
    keys: s.keys ?? null,
    wpm: s.wpm || null,
    both_hands: s.bothHandsFrac ?? null,
    fps: s.meanFps || null,
    passages: s.passages ?? null,
    n_chunks: chunks.length,
    bytes: b64.length,
    user_agent: (data.userAgent || '').slice(0, 300),
  });
  onProgress(1);
  return { id, chunks: chunks.length, bytes: b64.length };
}
