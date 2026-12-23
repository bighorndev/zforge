// The engine reading a machine through both doors, against the bench stand-in (tools/bench-z15.mjs) on loopback.
// This proves the login, the socket protocol and the parsing; a real Z15 Pro's firmware still has to be read once
// it is racked, because field names differ between firmware builds.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startBench } from '../tools/bench-z15.mjs';
import { readMiner, digestJson, parseChallenge, digestHeader } from '../engine/miner.mjs';
import { toSols } from '../src/antminer.js';
import { readAccount, isMiningAddress } from '../src/pool.js';

let bench;
before(async () => { bench = await startBench({ webPort: 0, apiPort: 0, startedAt: Date.now() - 600_000 }); });
after(() => bench.close());

test('digest login: the RFC 7616 example answer', () => {
  // RFC 2617 section 3.5 worked example (MD5, qop=auth)
  const h = digestHeader({ challenge: 'Digest realm="testrealm@host.com", qop="auth,auth-int", nonce="dcd98b7102dd2f0e8b11d0f600bfb0c093", opaque="5ccc069c403ebaf9f0171e9517f40e41"', method: 'GET', uri: '/dir/index.html', user: 'Mufasa', pass: 'Circle Of Life', nc: 1, cnonce: '0a4f113b' });
  assert.match(h, /response="6629fae49393a05397450978507c4ef1"/);
  assert.equal(parseChallenge('Digest realm="r", nonce="n", qop="auth"').nonce, 'n');
});

test('the web door: logs in, reads summary, stats and pools', async () => {
  const m = await readMiner({ host: '127.0.0.1', port: bench.webPort, door: 'web' });
  assert.equal(m.model, 'Antminer Z15 Pro');
  assert.equal(m.online, true);
  assert.ok(m.hashrate.now > 790_000 && m.hashrate.now < 890_000, `hashrate ${m.hashrate.now}`);
  assert.equal(m.hashrate.ideal, 840_000);
  assert.equal(m.boards.length, 3);
  assert.equal(m.boards.reduce((s, b) => s + b.chips, 0), 18);
  assert.equal(m.fans.length, 4);
  assert.ok(m.tempMax > 50 && m.tempMax < 90);
  assert.match(m.pool.url, /2miners/);
  assert.deepEqual(m.alerts, []);
});

test('the web door refuses a wrong password', async () => {
  await assert.rejects(readMiner({ host: '127.0.0.1', port: bench.webPort, door: 'web', pass: 'wrong' }), /refused the login/);
  await assert.rejects(digestJson(`http://127.0.0.1:${bench.webPort}`, '/cgi-bin/nope.cgi', { user: 'root', pass: 'root' }), /404/);
});

test('the API door: one socket command, same shape out', async () => {
  const m = await readMiner({ host: '127.0.0.1', port: bench.apiPort, door: 'api' });
  assert.equal(m.model, 'Antminer Z15 Pro');
  assert.ok(m.hashrate.now > 790_000);
  assert.equal(m.hashrate.ideal, 840_000);
  assert.equal(m.boards.length, 3);
  assert.equal(m.fans.length, 4);
  assert.equal(m.pool.status, 'Alive');
});

test('a dead board and a stopped fan raise alerts', async () => {
  bench.st.fault = 'board1';
  const a = await readMiner({ host: '127.0.0.1', port: bench.webPort });
  assert.ok(a.alerts.some((x) => /not hashing/.test(x)));
  bench.st.fault = 'fan';
  const b = await readMiner({ host: '127.0.0.1', port: bench.apiPort, door: 'api' });
  assert.ok(b.alerts.some((x) => /fan/.test(x)));
  bench.st.fault = null;
});

test('units: Equihash rates come back in Sol/s', () => {
  assert.equal(toSols(840, 'KSol/s'), 840_000);
  assert.equal(toSols(0.84, 'MSol/s'), 840_000);
  assert.equal(toSols('840', ''), 840_000);
  assert.equal(toSols('x', 'KSol/s'), null);
});

test('the pool reader on a real 2Miners account reply', () => {
  const a = readAccount(JSON.parse(readFileSync(new URL('./fixtures/2miners-account.json', import.meta.url))));
  assert.ok(a.hashrate.avg > 1e7);
  assert.equal(a.workers.online, a.workers.list.filter((w) => w.online).length);
  assert.ok(a.payments.length > 0 && a.payments.every((p) => /^[0-9a-f]{64}$/.test(p.tx) && p.zat > 0n));
  assert.ok(a.day.zat > 0n);
  assert.throws(() => readAccount({ error: 'not found' }), /not found/);
  assert.equal(isMiningAddress('t1WTSMHmNU59xzmZS5P3K78unzZtchTAE77'), true);
  assert.equal(isMiningAddress('u1abc'), false);
});
