import assert from 'node:assert/strict';
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { test } from 'node:test';
import { exportPlist, nextBuild, parseArgs, pickGroups, token } from '../tools/testflight.js';

test('testflight arguments: groups split on commas, build must be a positive whole number', () => {
  assert.deepEqual(parseArgs([]), { groups: undefined, notes: undefined, build: undefined, attach: false, dry: false });
  assert.deepEqual(parseArgs(['--groups', 'Internal, Friends', '--notes', 'Try it', '--build', '7', '--attach', '--dry']), { groups: ['Internal', 'Friends'], notes: 'Try it', build: 7, attach: true, dry: true });
  for (const bad of ['0', '-1', '2.5', 'two']) assert.throws(() => parseArgs(['--build', bad]));
});

test('the next build number is one past the highest Apple has, 1 when it has none', () => {
  assert.equal(nextBuild([]), 1);
  assert.equal(nextBuild(['1', '2']), 3);
  assert.equal(nextBuild(['10', '9', 'x']), 11);
});

test('groups are matched by name whatever the letter case; an unknown name is an error', () => {
  const all = [{ id: 'a', name: 'Internal' }, { id: 'b', name: 'Friends' }];
  assert.deepEqual(pickGroups(all), all);
  assert.deepEqual(pickGroups(all, ['friends']), [all[1]]);
  assert.throws(() => pickGroups(all, ['Family']), /No TestFlight group "Family" \(have: Internal, Friends\)/);
});

test('the export options name the team, bundle and profile for manual signing', () => {
  const p = exportPlist('TEAM123456', 'com.example.app', 'Example Profile');
  assert.match(p, /<key>teamID<\/key><string>TEAM123456<\/string>/);
  assert.match(p, /<key>com\.example\.app<\/key><string>Example Profile<\/string>/);
  assert.match(p, /<key>signingStyle<\/key><string>manual<\/string>/);
});

test('the API token is an ES256 JWT that the matching public key verifies', () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }), [head, body, sig] = token(pem, 'KEYID', 'issuer-1', 1000).split('.');
  assert.deepEqual(JSON.parse(Buffer.from(head, 'base64url').toString()), { alg: 'ES256', kid: 'KEYID', typ: 'JWT' });
  assert.deepEqual(JSON.parse(Buffer.from(body, 'base64url').toString()), { iss: 'issuer-1', iat: 1000, exp: 1900, aud: 'appstoreconnect-v1' });
  assert.ok(verify('sha256', Buffer.from(`${head}.${body}`), { key: createPublicKey(privateKey), dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
});
