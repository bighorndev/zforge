import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { roundWeights, divideRound, feeFor, DUST, BATCH, TOKEN_UNIT, roundRequests, registerMessage, readMessage, fresh } from '../src/payout.js';
import { settle } from '../src/forge.js';
import { payoutAddress } from '../src/zaddr.js';

const T = (n) => BigInt(n) * TOKEN_UNIT;
const snap = (o) => ({ balances: new Map(Object.entries(o).map(([k, v]) => [k, T(v)])) });

test('weights are time-weighted: holding all round beats buying at the end', () => {
  const w = roundWeights([snap({ a: 1_000_000 }), snap({ a: 1_000_000 }), snap({ a: 1_000_000, b: 3_000_000 })], { excluded: new Set(['curve']) });
  assert.equal(w.get('a'), T(1_000_000));
  assert.equal(w.get('b'), T(1_000_000));
  const min = roundWeights([snap({ a: 50_000, b: 200_000 })]);
  assert.equal(min.has('a'), false, 'under the 100,000 token minimum');
  assert.equal(roundWeights([snap({ curve: 5e8 })], { excluded: new Set(['curve']) }).size, 0);
});

test('a round pays registered wallets by weight, owes the dust, and accounts for every zat', () => {
  const s = settle({ mined: 50_000_000n, costs: 12_000_000n }); // 0.5 ZEC mined, 0.12 to power
  const weights = new Map([['a', T(6_000_000)], ['b', T(3_000_000)], ['c', T(1_000_000)], ['tiny', T(100_000)], ['x', T(5_000_000)]]);
  const registered = new Set(['a', 'b', 'c', 'tiny']);
  const r = divideRound({ pot: s.holders, weights, registered });
  const paid = r.pay.reduce((n, p) => n + p.zat, 0n), owed = [...r.owe.values()].reduce((n, z) => n + z, 0n);
  assert.ok(paid + owed + r.fee <= s.holders && s.holders - (paid + owed + r.fee) < 10n, 'only sub-zat rounding stays behind');
  assert.equal(r.pay[0].owner, 'a');
  assert.equal(r.unregistered, 1, 'x holds but never registered');
  assert.ok(r.pay.every((p) => p.zat >= DUST));
  assert.equal(r.fee, feeFor(r.pay.length));
});

test('owed dust is carried into the next round', () => {
  const weights = new Map([['a', T(9_999_000)], ['b', T(1_000)]]);
  const r1 = divideRound({ pot: 1_000_000n, weights, registered: new Set(['a', 'b']) });
  assert.ok(r1.owe.get('b') > 0n && r1.owe.get('b') < DUST);
  const r2 = divideRound({ pot: 1_000_000n + r1.owe.get('b'), owed: r1.owe, weights, registered: new Set(['a', 'b']) });
  assert.ok(r2.owe.get('b') > r1.owe.get('b'), 'the debt grows until it is worth sending');
});

test('payment requests: at most 40 outputs each, real shielded addresses, a memo per output', () => {
  const ua = JSON.parse(readFileSync(new URL('./fixtures/unified.json', import.meta.url))).find((v) => v.orchard && v.ua.startsWith('u1')).ua;
  const pay = Array.from({ length: 85 }, (_, i) => ({ owner: `w${i}`, zat: 30_000n + BigInt(i) }));
  const reqs = roundRequests(pay, () => payoutAddress(ua).address, { round: 3, symbol: 'ZFORGE' });
  assert.equal(reqs.length, Math.ceil(85 / BATCH));
  assert.match(reqs[0], /^zcash:\?address=u1/);
  assert.equal((reqs[0].match(/address(\.\d+)?=/g) || []).length, 40);
  assert.match(reqs[2], /amount\.4=0\.0003008/);
});

test('a registration is a plain message the wallet shows, refused when stale', () => {
  const at = new Date().toISOString();
  const m = registerMessage({ wallet: '9'.repeat(44), zcash: 'u1abc', at });
  assert.deepEqual(readMessage(m), { wallet: '9'.repeat(44), zcash: 'u1abc', at });
  assert.equal(readMessage(m.replace('ZFORGE', 'ZFLOW')), null);
  assert.equal(fresh(at), true);
  assert.equal(fresh(new Date(Date.now() - 11 * 60_000).toISOString()), false);
});
