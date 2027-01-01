// Pairs the iPad app with the game server on this computer.
//   pnpm run pair                    make a code to type on the iPad (works once, for ten minutes)
//   pnpm run pair list               the paired iPads
//   pnpm run pair remove <id>        stop one iPad
// --db path and --port n if the server does not use the defaults.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { CODE_MINUTES, openPairing, serveAddress } from '../pairing.mjs';

const args = process.argv.slice(2);
const take = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args.splice(i, 2)[1]; };
const dbPath = resolve(take('db', join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'robo2.sqlite3'))), port = Number(take('port', '8000'));
const [cmd = 'code', id] = args;
if (!existsSync(dbPath)) { console.error(`No game database at ${dbPath}. Start the game server first: pnpm start`); process.exit(1); }
const pairing = openPairing(new DatabaseSync(dbPath, { timeout: 5000 }));
const when = t => (t ? new Date(t).toLocaleString() : 'never');

if (cmd === 'code') {
  let address;
  try { address = serveAddress(JSON.parse(execFileSync('tailscale', ['serve', 'status', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })), port); } catch { /* no Tailscale command: say how below */ }
  console.log(`On the iPad: Grown-ups, then "Pair with a computer".\n\n  Address  ${address ?? '(see below)'}\n  Code     ${pairing.makeCode()}\n\nThe code works once, for ${CODE_MINUTES} minutes.`);
  if (!address) console.log(`\nTailscale is not offering this server yet. To offer only the part a paired iPad uses:\n  tailscale serve --bg --https=8443 --set-path=/api/ipad http://127.0.0.1:${port}/api/ipad\nThen run this again to see the address.`);
} else if (cmd === 'list') {
  const all = pairing.devices();
  if (!all.length) console.log('No iPads are paired.');
  for (const d of all) console.log(`${d.id}  ${d.name}  paired ${when(d.paired)}  last seen ${when(d.seen)}`);
} else if (cmd === 'remove' && id) {
  if (pairing.revoke(id)) console.log(`Removed ${id}. It keeps its own copy of the progress but can no longer reach this computer.`);
  else { console.error(`No paired iPad with id ${id}`); process.exitCode = 1; }
} else { console.error('Usage: pnpm run pair [list | remove <id>] [--db path] [--port 8000]'); process.exitCode = 1; }
