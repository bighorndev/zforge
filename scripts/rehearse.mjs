// Fills the mining room for the page's "Rehearsal" view (web/data/rehearsal.json). What is real and what is not:
//   real       the Zcash network and prices (read now), the engine's machine reader and its parsing, settle(),
//              the holder round (roundWeights, divideRound, ZIP-321 requests), buildRoom()
//   stand-in   the machine (tools/bench-z15.mjs on loopback), the 30 days of pool luck, the holders and their
//              balances, and every book entry (marked rehearsal: no transaction behind any of them)
//   node scripts/rehearse.mjs
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import { startBench, webPages } from '../tools/bench-z15.mjs';
import { readMiner } from '../engine/miner.mjs';
import { network as readNet, prices as readPrices } from '../engine/sources.mjs';
import { fromWeb } from '../src/antminer.js';
import { machineDay, settle, budget, zat, zecText, MACHINE, SPLIT, readNetwork } from '../src/forge.js';
import { roundWeights, divideRound, roundRequests, TOKEN_UNIT } from '../src/payout.js';
import { buildRoom } from '../src/room.js';
import { base58 } from '../src/chain.js';

try { os.setPriority(19); } catch { /* best effort */ }
const root = new URL('..', import.meta.url);
const fx = (n) => JSON.parse(readFileSync(new URL(`test/fixtures/${n}.json`, root)));
const DAY = 86_400_000, now = Date.now(), day0 = now - 30 * DAY; // the machine was racked 30 days ago
let seed = 20261223;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const hex = (s) => createHash('sha256').update(s).digest('hex');
const sig = (s) => base58(createHash('sha512').update(s).digest());

// the network and prices, live; the fixtures only if both sources are down
let network, prices;
try { network = await readNet(); } catch { network = readNetwork({ blockchair: fx('blockchair-stats'), twominers: fx('2miners-stats') }); }
try { prices = await readPrices(); } catch { prices = { zec: 700, sol: 60, at: now }; }
console.log(`network ${(network.hashrate / 1e9).toFixed(2)} GSol/s, ${network.blocksPerDay} blocks a day, ${zecText(network.rewardZat)} ZEC a block; ZEC $${prices.zec}, SOL $${prices.sol}`);

// the machine: a day of history from the stand-in's own pages, then one live read through the engine's reader
const bench = await startBench({ webPort: 0, apiPort: 0, startedAt: now - 26 * 3600_000, poolUser: 't1RehearsalStandInNotARealAddress1.z15pro-1' });
const history = [];
for (let t = now - DAY; t <= now; t += 5 * 60_000) {
  const m = fromWeb(webPages(bench.st, t));
  history.push({ t, hr: Math.round(m.hashrate.now), temp: m.tempMax, w: Math.round(MACHINE.watts * (m.hashrate.now / MACHINE.hashrate) * (0.99 + rnd() * 0.02)) });
}
const machine = await readMiner({ host: '127.0.0.1', port: bench.webPort, door: 'web' });
await bench.close();
console.log(`machine read through the web door: ${(machine.hashrate.now / 1000).toFixed(1)} KSol/s, ${machine.boards.length} boards, hottest ${machine.tempMax} °C`);

// 30 days at the pool: today's expected output, with a single machine's luck
const expect = machineDay({ network, priceUsd: prices.zec, uptime: 0.97 });
const payments = [];
let balance = 0n, paid = 0n, lastDay = 0n;
for (let d = 0; d < 30; d++) {
  lastDay = zat(expect.zec * (0.7 + rnd() * 0.6));
  balance += lastDay;
  if (balance >= 10_000_000n) { payments.push({ at: day0 + d * DAY + 10 * 3600_000, zat: balance, tx: '' }); paid += balance; balance = 0n; }
}
const avg = history.reduce((a, p) => a + p.hr, 0) / history.length;
const pool = {
  hashrate: { now: machine.hashrate.now * (0.85 + rnd() * 0.3), avg },
  workers: { online: 1, total: 1, list: [{ name: 'z15pro-1', now: machine.hashrate.now, avg, online: true, lastBeat: now }] },
  balanceZat: balance, immatureZat: zat(expect.zec * 0.08), paidZat: paid,
  day: { zat: lastDay, blocks: Math.round(network.blocksPerDay * 0.04) },
  sums: [], payments: payments.slice().reverse(), lastShare: now - 4000, shares: { valid: 0, stale: 0, invalid: 0 }, minPayoutZat: 10_000_000n, at: now,
};

// the books: fees raised the budget, the budget was spent, the pool paid, round one went out
const b = budget();
const entries = [];
const add = (e) => entries.push({ rehearsal: true, ...e });
const solNeeded = b.totalUsd / prices.sol;
for (let k = 0; k < 4; k++) {
  const sol = (solNeeded / 4) * (1.002 + k * 0.001);
  const at = new Date(day0 - (60 - k * 6) * DAY).toISOString();
  add({ id: `fees-${k + 1}`, at, kind: 'fees', amount: sol.toFixed(9), evidence: { kind: 'solana', ref: sig(`fees${k}`) }, note: 'creator vault claim' });
  add({ id: `convert-${k + 1}`, at: new Date(Date.parse(at) + 3600_000).toISOString(), kind: 'convert', amount: (sol * prices.sol).toFixed(2), sol: sol.toFixed(9), evidence: { kind: 'solana', ref: sig(`conv${k}`) } });
}
b.lines.forEach((l, i) => add({ id: `spend-${l.key}`, at: new Date(day0 - (20 - i * 3) * DAY).toISOString(), kind: 'spend', line: l.key, amount: l.usd.toFixed(2), evidence: { kind: 'invoice', ref: hex(`invoice-${l.key}`) }, note: l.label }));
payments.forEach((p, i) => add({ id: `mined-${i + 1}`, at: new Date(p.at).toISOString(), kind: 'mined', amount: zecText(p.zat), evidence: { kind: 'zcash', ref: hex(`mined${i}`) }, note: '2Miners payout' }));

// round one: the first three months of power were prepaid from the budget, so this month's costs are zero
const mined = payments.reduce((a, p) => a + p.zat, 0n);
const s = settle({ mined, costs: 0n, holdersBps: SPLIT.holdersBps });
const wallets = Array.from({ length: 48 }, (_, i) => sig(`holder${i}`).slice(0, 44));
const snapshots = [];
for (let k = 0; k < 60; k++) {
  const balances = new Map();
  wallets.forEach((w, i) => {
    const size = BigInt(Math.round(10 ** (5 + rnd() * 2.4 + (i % 7 === 0 ? 1 : 0)))) * TOKEN_UNIT;
    if (i % 9 === 4 && k < 50) return; // a few bought late
    if (i % 11 === 3 && k > 30) return; // a few sold halfway
    balances.set(w, size);
  });
  snapshots.push({ at: day0 + k * 12 * 3600_000, balances });
}
const weights = roundWeights(snapshots);
const registered = new Set(wallets.filter((_, i) => i % 5 !== 1));
const r = divideRound({ pot: s.holders, weights, registered });
const sent = r.pay.reduce((a, p) => a + p.zat, 0n);
roundRequests(r.pay, () => fx('unified').find((v) => v.orchard && v.ua.startsWith('u1')).ua, { round: 1 }); // must build cleanly
add({ id: 'payout-1', at: new Date(day0 + 30 * DAY - 2 * 3600_000).toISOString(), kind: 'payout', round: 1, amount: zecText(sent + r.fee), evidence: { kind: 'zcash', ref: hex('payout1') }, note: `${r.pay.length} wallets, ${zecText(r.fee)} ZEC network fee` });
const rounds = [{ n: 1, at: day0 + 30 * DAY - 2 * 3600_000, mined: String(mined), costs: '0', prepaid: true, available: String(s.available), holders: String(s.holders), retained: String(s.retained), paid: r.pay.length, owed: r.owe.size, fee: String(r.fee) }];
console.log(`round 1: mined ${zecText(mined)} ZEC, holders ${zecText(s.holders)}, kept ${zecText(s.retained)}; ${r.pay.length} wallets paid, ${r.owe.size} owed, ${r.unregistered} unregistered`);

const room = buildRoom({ mode: 'rehearsal', cfg: { stage: 'mining' }, entries, network, prices, pool, machine, history, rounds, camera: { kind: 'none' }, at: now });
room.note = `Rehearsal, built ${new Date(now).toUTCString()}. Machine readings come from the bench stand-in through the engine's real reader. Pool luck, holders and every book entry are simulated at that day's real network (${(network.hashrate / 1e9).toFixed(1)} GSol/s, ZEC $${Math.round(prices.zec)}). The first three months of power are prepaid from the budget, so round one pays no costs. Nothing here happened on a chain.`;
mkdirSync(new URL('web/data/', root), { recursive: true });
writeFileSync(new URL('web/data/rehearsal.json', root), JSON.stringify(room));
console.log('wrote web/data/rehearsal.json');
