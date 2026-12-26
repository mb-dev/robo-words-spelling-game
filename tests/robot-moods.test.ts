import test from 'node:test';
import assert from 'node:assert/strict';
import { MOUTH } from '../src/Robot.js';

test('every Robo mood has a mouth path', () => {
  assert.deepEqual(Object.keys(MOUTH).sort(), ['cheer', 'happy', 'idle', 'oops', 'think']);
  for (const d of Object.values(MOUTH)) assert.match(d, /^M/);
});
