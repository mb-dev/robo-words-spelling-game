import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Starts the server on a free port and returns the address it really bound. */
async function boundHost(...args: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'robo-host-'));
  // Print server.address() from inside the process, so the test needs no second network interface.
  const probe = `data:text/javascript,${encodeURIComponent("import { Server } from 'node:net'; const l = Server.prototype.listen; Server.prototype.listen = function (...a) { this.once('listening', () => console.log('BOUND ' + this.address().address)); return l.apply(this, a); };")}`;
  const proc = spawn(process.execPath, ['--import', probe, join(import.meta.dirname, '..', 'server.mjs'), '--port', '0', '--db', join(dir, 'test.sqlite3'), ...args], { stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    return await new Promise<string>((ok, no) => {
      let out = '';
      proc.stdout.on('data', d => { const m = /BOUND (\S+)\n/.exec(out += String(d)); if (m) ok(m[1]); });
      proc.on('exit', () => no(new Error('server exited')));
    });
  } finally { proc.kill(); rmSync(dir, { recursive: true, force: true }); }
}

test('server: listens on this computer only by default (the API has no login)', async () => {
  assert.equal(await boundHost(), '127.0.0.1');
});
test('server: --host opens it to the network', async () => {
  assert.equal(await boundHost('--host', '0.0.0.0'), '0.0.0.0');
});
