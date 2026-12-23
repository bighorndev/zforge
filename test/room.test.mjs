import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildRoom } from '../src/room.js';
import { readNetwork } from '../src/forge.js';
import { blake2b } from '../src/blake2b.js';
import { f4jumble, f4jumbleInv, payoutAddress } from '../src/zaddr.js';

const fx = (n) => JSON.parse(readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url)));
const network = readNetwork({ blockchair: fx('blockchair-stats'), twominers: fx('2miners-stats') });

test('an empty room says only what is known: the network, the budget, stage one', () => {
  const r = buildRoom({ network, prices: { zec: 700, sol: 60 } });
  assert.equal(r.stage.index, 0);
  assert.equal(r.machine, null);
  assert.equal(r.pool, null);
  assert.equal(r.power, null);
  assert.equal(r.budget.funding.have, 0);
  assert.ok(r.expected.zec > 0);
  assert.equal(typeof r.network.rewardZat, 'string', 'BigInt is sent as text');
  JSON.stringify(r);
});

test('the stage moves only on evidence: an order invoice, a hashing machine, a pool payout, a round', () => {
  const txid = 'ab'.repeat(32), inv = 'cd'.repeat(32);
  const machine = { online: true, hashrate: { now: 830_000 } };
  assert.equal(buildRoom({ cfg: { stage: 'ordered' } }).stage.key, 'ordered');
  assert.equal(buildRoom({ entries: [{ id: 's1', at: '2027-01-01', kind: 'spend', line: 'machine', amount: '100', evidence: { kind: 'invoice', ref: inv } }] }).stage.key, 'ordered');
  assert.equal(buildRoom({ machine }).stage.key, 'racked');
  assert.equal(buildRoom({ machine, entries: [{ id: 'm1', at: '2027-02-01', kind: 'mined', amount: '0.1', evidence: { kind: 'zcash', ref: txid } }] }).stage.key, 'paid');
  const r = buildRoom({ machine, entries: [{ id: 'p1', at: '2027-03-01', kind: 'payout', round: 1, amount: '0.1', evidence: { kind: 'zcash', ref: txid } }] });
  assert.equal(r.stage.key, 'round');
  assert.equal(r.power.source, 'spec', 'no meter: power is estimated from the spec sheet and says so');
});

test('fees waiting on Solana count toward the budget at the live SOL price', () => {
  const r = buildRoom({ prices: { zec: 700, sol: 50 }, fees: { waitingLamports: 10_000_000_000n } });
  assert.equal(r.budget.funding.have, 500);
});

test('Zcash addresses (copied from ZFLOW, checked against the ZIP-316 vectors)', () => {
  for (const n of [0, 64, 129]) {
    const d = Uint8Array.from({ length: n }, (_, i) => (i * 7 + 3) & 255);
    assert.equal(Buffer.from(blake2b(d, 64)).toString('hex'), createHash('blake2b512').update(d).digest('hex'));
  }
  for (const v of fx('f4jumble').slice(0, 5)) assert.equal(Buffer.from(f4jumbleInv(f4jumble(Buffer.from(v.normal, 'hex')))).toString('hex'), v.normal);
  const ua = fx('unified').find((v) => v.orchard && v.ua.startsWith('u1')).ua;
  assert.ok(payoutAddress(ua).pools.includes('orchard'));
  assert.throws(() => payoutAddress('t1LQ6evQMuBa9xf5WoWU4iFRGhbHvNd572R'), /transparent/);
});
