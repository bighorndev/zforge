// The pool account, read from 2Miners' public API (GET /api/accounts/<mining address>, no login, CORS open), in the
// shape ZFORGE shows. Every payout carries its Zcash transaction id, so the page links each one to the chain.

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const big = (v) => { try { return BigInt(Math.round(num(v))); } catch { return 0n; } };

/**
 * { hashrate: { now, avg } (Sol/s), workers: { online, total, list: [{ name, now, avg, online, lastBeat }] },
 *   balanceZat, immatureZat, paidZat, day: { zat, blocks }, sums: [{ name, seconds, zat }],
 *   payments: [{ at (ms), zat, tx }], lastShare (ms), shares: { valid, stale, invalid }, minPayoutZat, at }
 * Amounts in the 2Miners ZEC API are in zatoshis already.
 */
export function readAccount(j) {
  if (!j || typeof j !== 'object' || j.error) throw new Error(j?.error || 'the pool gave no account');
  const st = j.stats || {};
  const list = Object.entries(j.workers || {}).map(([name, w]) => ({ name, now: num(w.hr), avg: num(w.hr2), online: !w.offline, lastBeat: num(w.lastBeat) * 1000 }));
  return {
    hashrate: { now: num(j.currentHashrate), avg: num(j.hashrate) },
    workers: { online: num(j.workersOnline), total: num(j.workersTotal), list: list.sort((a, b) => a.name.localeCompare(b.name)) },
    balanceZat: big(st.balance),
    immatureZat: big(st.immature),
    paidZat: big(st.paid),
    day: { zat: big(j['24hreward']), blocks: num(j['24hnumreward']) },
    sums: (j.sumrewards || []).map((s) => ({ name: s.name, seconds: num(s.inverval ?? s.interval), zat: big(s.reward) })),
    payments: (j.payments || []).map((p) => ({ at: num(p.timestamp) * 1000, zat: big(p.amount), tx: String(p.tx || '') })),
    lastShare: num(st.lastShare) * 1000,
    shares: { valid: num(j.sharesValid), stale: num(j.sharesStale), invalid: num(j.sharesInvalid) },
    minPayoutZat: big(j.config?.minPayout || 0),
    at: num(j.updatedAt) || Date.now(),
  };
}

/** A 2Miners account URL for a transparent mining address. */
export const accountUrl = (api, address) => `${api}/accounts/${encodeURIComponent(address)}`;

/** Transparent Zcash mainnet address (t1 / t3), the only kind a pool pays. Checked by shape; the pool checks the rest. */
export const isMiningAddress = (s) => /^t[13][1-9A-HJ-NP-Za-km-z]{33}$/.test(String(s || ''));
