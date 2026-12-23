import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MACHINE, readNetwork, machineDay, machineMonth, budget, funding, daysToFund, settle, paybackDays } from '../src/forge.js';
import { readAccount } from '../src/pool.js';

const fx = (n) => JSON.parse(readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url)));
const net = () => readNetwork({ blockchair: fx('blockchair-stats'), twominers: fx('2miners-stats'), poolBlocks: fx('2miners-blocks') });

test('the network reads from Blockchair: hashrate, blocks a day, and the miners\u2019 reward a block', () => {
  const n = net();
  assert.ok(n.hashrate > 1e10 && n.hashrate < 1e12, 'tens of GSol/s');
  assert.ok(n.blocksPerDay > 1000);
  // the pool's own blocks paid 41,666,668 zats; the day's issuance over the day's blocks lands on the same figure
  assert.ok(Math.abs(Number(n.rewardZat) - 41_666_668) < 50_000, `reward ${n.rewardZat}`);
});

test('the network falls back to 2Miners\u2019 node when Blockchair is down', () => {
  const n = readNetwork({ twominers: fx('2miners-stats'), poolBlocks: fx('2miners-blocks') });
  assert.equal(n.rewardZat, 41_666_668n);
  assert.ok(n.blocksPerDay > 1000 && n.hashrate > 1e10);
  assert.throws(() => readNetwork({}), /no network hashrate/);
});

test('one machine\u2019s day agrees with a real pool account of Z15 machines, within the pool\u2019s luck', () => {
  const n = net(), acct = readAccount(fx('2miners-account'));
  // the account in the fixture is 99 workers at ~41 MSol/s; scale its last 24 h to one Z15 Pro's 840 KSol/s
  const real = (Number(acct.day.zat) / 1e8) * (MACHINE.hashrate / acct.hashrate.avg);
  const d = machineDay({ network: n, priceUsd: 700, uptime: 1 });
  assert.ok(d.zec / real > 0.6 && d.zec / real < 1.4, `estimate ${d.zec} vs pool ${real}`);
  assert.equal(Math.round(d.kwh * 10) / 10, 66.7); // 2,780 W for a day
});

test('a month splits the published way, and a losing month pays holders nothing', () => {
  const n = net();
  const good = machineMonth(machineDay({ network: n, priceUsd: 700 }));
  assert.ok(Math.abs(good.holders - good.net * 0.7) < 1e-12 && Math.abs(good.retained - good.net * 0.3) < 1e-12);
  const bad = machineMonth(machineDay({ network: n, priceUsd: 50, usdPerKwh: 0.2 }));
  assert.ok(bad.net < 0);
  assert.equal(bad.holders, 0);
  assert.equal(paybackDays(1000, machineDay({ network: n, priceUsd: 50, usdPerKwh: 0.2 })), Infinity);
});

test('the budget adds up and funding is measured against it', () => {
  const b = budget();
  assert.equal(b.totalUsd, b.lines.reduce((s, l) => s + l.usd, 0));
  assert.ok(b.lines.find((l) => l.key === 'hosting').usd > 400);
  const f = funding(b.totalUsd, { receivedUsd: 1000, waitingUsd: 500 });
  assert.equal(f.have, 1500);
  assert.equal(f.left, b.totalUsd - 1500);
  assert.equal(funding(100, { receivedUsd: 150 }).pct, 1);
  assert.equal(Math.round(daysToFund(10_000, 100_000, 100)), 10);
});

test('settle: costs first, then 70/30, shortfalls carried', () => {
  const s = settle({ mined: 1_000_000n, costs: 200_000n });
  assert.deepEqual([s.available, s.holders, s.retained, s.carryOut], [800_000n, 560_000n, 240_000n, 0n]);
  const short = settle({ mined: 100_000n, costs: 300_000n });
  assert.deepEqual([short.holders, short.carryOut], [0n, 200_000n]);
  const next = settle({ mined: 1_000_000n, costs: 300_000n, carry: short.carryOut });
  assert.equal(next.available, 500_000n);
  assert.equal(next.holders + next.retained, next.available);
  const odd = settle({ mined: 1_000_001n, costs: 0n, holdersBps: 3333 });
  assert.equal(odd.holders + odd.retained, 1_000_001n);
  assert.throws(() => settle({ mined: 1, costs: 0n }), /zatoshi/);
  assert.throws(() => settle({ mined: 1n, costs: 0n, holdersBps: 10_001 }), /0 to 10000/);
});
