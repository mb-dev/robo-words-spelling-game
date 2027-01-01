// Pairing for the iPad app: one-time codes, one token per iPad, and the few requests a paired iPad may make.
// Used by server.mjs and tools/pair.mjs. Only hashes of codes and tokens are stored.
import { createHash, randomBytes, randomInt } from 'node:crypto';

export const CODE_MINUTES = 10, WRONG_LIMIT = 5;
const LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // no 0/O, 1/I/L: the code is read off one screen and typed on another
const hash = s => createHash('sha256').update(s).digest('hex');
const plain = code => String(code).toUpperCase().replace(/[^0-9A-Z]/g, '');
/** Which version of a profile the server holds. */
export const revOf = data => hash(data).slice(0, 16);

export function openPairing(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS pair_codes (hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS pair_devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, token TEXT NOT NULL UNIQUE, paired INTEGER NOT NULL, seen INTEGER);
    CREATE TABLE IF NOT EXISTS deleted_profiles (id TEXT PRIMARY KEY, t INTEGER NOT NULL)`);
  return {
    makeCode(now = Date.now()) {
      const code = Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
      db.prepare('DELETE FROM pair_codes WHERE expires <= ?').run(now);
      db.prepare('INSERT INTO pair_codes (hash, expires) VALUES (?, ?)').run(hash(code), now + CODE_MINUTES * 60_000);
      return `${code.slice(0, 4)}-${code.slice(4)}`;
    },
    /** A code works once. Returns the iPad's token, or undefined. */
    redeem(code, name, now = Date.now()) {
      if (!db.prepare('DELETE FROM pair_codes WHERE hash = ? AND expires > ?').run(hash(plain(code)), now).changes) return;
      const token = randomBytes(32).toString('hex');
      db.prepare('INSERT INTO pair_devices (id, name, token, paired) VALUES (?, ?, ?, ?)').run(randomBytes(3).toString('hex'), String(name || 'iPad').slice(0, 40), hash(token), now);
      return token;
    },
    dropCodes() { db.exec('DELETE FROM pair_codes'); },
    device(token, now = Date.now()) {
      const found = db.prepare('SELECT id, name FROM pair_devices WHERE token = ?').get(hash(token));
      if (found) db.prepare('UPDATE pair_devices SET seen = ? WHERE id = ?').run(now, found.id);
      return found;
    },
    devices() { return db.prepare('SELECT id, name, paired, seen FROM pair_devices ORDER BY paired').all(); },
    revoke(id) { return Boolean(db.prepare('DELETE FROM pair_devices WHERE id = ?').run(id).changes); },
  };
}

/** Where `tailscale serve` offers the server on this port, from `tailscale serve status --json`: "https://name.example.ts.net:8443", or undefined. */
export function serveAddress(status, port) {
  // This computer's own name, then any Tailscale Services it hosts.
  for (const { Web = {} } of [status ?? {}, ...Object.values(status?.Services ?? {})]) for (const [host, site] of Object.entries(Web)) for (const [path, { Proxy: to = '' }] of Object.entries(site.Handlers ?? {})) {
    const root = path.replace(/\/$/, '');
    if (new RegExp(`^(https?://)?(127\\.0\\.0\\.1|localhost):${port}${root}/?$`).test(to) && '/api/ipad'.startsWith(root)) return `https://${host.replace(/:443$/, '')}`;
  }
}

// The app's own page address inside its web view; no website can have it.
const APP_ORIGIN = 'capacitor://localhost';
/** Handles /api/ipad/*. `json` and `readBody` are the server's helpers; `checkProfile` returns what is wrong with a profile, `saveProfile` and `deleteProfile` store it. */
export function ipadApi({ db, pairing, json, readBody, checkProfile, saveProfile, deleteProfile }) {
  let wrong = [];
  return async (req, res, path) => {
    res.setHeader('Access-Control-Allow-Origin', APP_ORIGIN); res.setHeader('Vary', 'Origin');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '600' });
      return res.end();
    }
    if (path === '/api/ipad/pair' && req.method === 'POST') {
      const body = await readBody(req, 1000), token = pairing.redeem(body?.code ?? '', body?.device);
      if (token) return json(res, 200, { token });
      // Too many wrong guesses in a minute: the open codes stop working.
      wrong = [...wrong.filter(t => t > Date.now() - 60_000), Date.now()];
      if (wrong.length >= WRONG_LIMIT) { pairing.dropCodes(); wrong = []; }
      return json(res, 403, { error: 'That code is wrong, used or too old' });
    }
    const device = pairing.device(/^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '');
    if (!device) return json(res, 401, { error: 'Not paired' });
    if (path === '/api/ipad/pair' && req.method === 'DELETE') { pairing.revoke(device.id); return json(res, 200, { ok: true }); }
    if (path === '/api/ipad/profiles' && req.method === 'GET') return json(res, 200, {
      profiles: db.prepare('SELECT data FROM profiles').all().map(({ data }) => ({ rev: revOf(data), profile: JSON.parse(data) })),
      deleted: db.prepare('SELECT id FROM deleted_profiles').all().map(r => r.id),
    });
    const id = /^\/api\/ipad\/profiles\/([a-z0-9_-]{1,40})$/.exec(path)?.[1];
    if (id && req.method === 'PUT') {
      const body = await readBody(req), problem = checkProfile(body?.profile, id);
      if (problem) return json(res, 400, { error: problem });
      // `base` is the version the iPad last saw: if the profile has changed since, nothing is overwritten.
      const held = db.prepare('SELECT data FROM profiles WHERE id = ?').get(id);
      if ((held ? revOf(held.data) : null) !== (body.base ?? null)) return json(res, 409, { error: 'Changed since' });
      return json(res, 200, { rev: revOf(saveProfile(body.profile)) });
    }
    if (id && req.method === 'DELETE') { deleteProfile(id); return json(res, 200, { ok: true }); }
    return json(res, 404, { error: 'Not found' });
  };
}
