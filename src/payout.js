// Holder rounds: who is paid, how much, and the payment requests the treasury wallet signs. The method is ZFLOW's,
// proven there: a wallet's weight is its time-weighted average balance over the round (snapshots every half hour, a
// missed snapshot counting as zero), the round's ZEC goes out by weight to wallets that registered a shielded
// address, and a share too small to send is owed and added to that wallet's next payout.
import { zecText } from './forge.js';

export const TOKEN_UNIT = 1_000_000n; // pump.fun coins: 6 decimals, 1B supply
export const MIN_TOKENS = 100_000n; // a wallet averages at least this many whole tokens over the round to qualify
export const SNAPSHOT_MS = 30 * 60_000;
/** ZIP-317: 5,000 zats per logical action. */
export const MARGINAL_FEE = 5_000n;
/** Below this a share is owed, not sent: the network fee would take a large bite. */
export const DUST = 20_000n; // 0.0002 ZEC
/** Outputs per payout transaction. */
export const BATCH = 40;

/** Weights for a round: Map(owner -> average raw balance) of wallets at or above the minimum. */
export function roundWeights(snapshots, { excluded = new Set(), minRaw = MIN_TOKENS * TOKEN_UNIT } = {}) {
  const n = BigInt(snapshots.length);
  if (!n) return new Map();
  const sums = new Map();
  for (const s of snapshots) for (const [owner, amount] of s.balances) {
    if (excluded.has(owner) || BigInt(amount) <= 0n) continue;
    sums.set(owner, (sums.get(owner) || 0n) + BigInt(amount));
  }
  const out = new Map();
  for (const [owner, sum] of sums) { const avg = sum / n; if (avg > 0n && avg >= minRaw) out.set(owner, avg); }
  return out;
}

export const payoutFee = (outputs) => MARGINAL_FEE * BigInt(Math.max(2, outputs + 1));
export function feeFor(outputs) {
  let fee = 0n;
  for (let left = outputs; left > 0; left -= BATCH) fee += payoutFee(Math.min(BATCH, left));
  return fee;
}

/**
 * Divides a round. `pot` is the holders' share settled for the round plus everything owed from earlier rounds
 * (zats); `owed` Map(owner -> zats carried, already inside pot); `weights` from roundWeights; `registered` a Set or
 * Map of owners with a payout address. Every zat is accounted for: pay + owe + fee + rounding left in the treasury
 * equals pot.
 */
export function divideRound({ pot, owed = new Map(), weights, registered }) {
  const isReg = (o) => registered.has(o);
  const eligible = [...weights].filter(([o]) => isReg(o));
  const totalWeight = eligible.reduce((s, [, w]) => s + w, 0n);
  let owedTotal = 0n;
  for (const [, z] of owed) owedTotal += z;
  const attempt = (fee) => {
    const split = pot - fee - owedTotal;
    const due = new Map(owed);
    if (split > 0n && totalWeight > 0n) for (const [o, w] of eligible) due.set(o, (due.get(o) || 0n) + (split * w) / totalWeight);
    const pay = [], owe = new Map();
    for (const [o, z] of due) {
      if (!isReg(o)) { owe.set(o, z); continue; }
      if (z >= DUST) pay.push({ owner: o, zat: z, share: totalWeight ? Number(((weights.get(o) || 0n) * 10_000n) / totalWeight) / 100 : 0, carried: owed.get(o) || 0n });
      else if (z > 0n) owe.set(o, z);
    }
    return { split: split > 0n ? split : 0n, pay, owe };
  };
  let fee = 0n, r = attempt(0n);
  for (let i = 0; i < 4; i++) {
    const f = r.pay.length ? feeFor(r.pay.length) : 0n;
    if (f === fee) break;
    fee = f; r = attempt(fee);
  }
  if (r.split === 0n && r.pay.length && pot < feeFor(r.pay.length) + owedTotal) return { pay: [], owe: new Map(owed), fee: 0n, pot, split: 0n, unregistered: weights.size - eligible.length };
  r.pay.sort((a, b) => (b.zat > a.zat ? 1 : b.zat < a.zat ? -1 : 0));
  return { pay: r.pay, owe: r.owe, fee: r.pay.length ? fee : 0n, pot, split: r.split, unregistered: weights.size - eligible.length };
}

/* ------------------------------------------------------------------------------------------------ requests */
const b64url = (s) => {
  let bin = '';
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** A ZIP-321 request paying many addresses in one transaction: zcash:?address=..&amount=..&memo=..&address.1=.. */
export function paymentRequest(payments) {
  if (!payments.length) throw new Error('a payment request needs at least one payment');
  return 'zcash:?' + payments.map((p, i) => {
    if (p.zat <= 0n) throw new Error('every payment has a positive amount');
    if (p.memo && new TextEncoder().encode(p.memo).length > 512) throw new Error('a memo is at most 512 bytes');
    const k = i ? `.${i}` : '';
    return `address${k}=${p.address}&amount${k}=${zecText(p.zat)}${p.memo ? `&memo${k}=${b64url(p.memo)}` : ''}`;
  }).join('&');
}

/** The round's payments as requests of at most BATCH outputs, each with the memo holders see in their wallet. */
export function roundRequests(pay, addressOf, { round, symbol = 'ZFORGE' }) {
  const out = [];
  for (let i = 0; i < pay.length; i += BATCH) {
    out.push(paymentRequest(pay.slice(i, i + BATCH).map((p) => ({ address: addressOf(p.owner), zat: p.zat, memo: payoutMemo({ symbol, round, zat: p.zat }) }))));
  }
  return out;
}

export const payoutMemo = ({ symbol, round, zat }) => `ZFORGE $${String(symbol).slice(0, 13)} round ${round}: ${zecText(zat)} ZEC, mined by the machine your coin bought.`;

/* ------------------------------------------------------------------------------------------------ registering */
export const MAX_AGE_MS = 10 * 60_000;
export const registerMessage = ({ wallet, zcash, at }) => `ZFORGE: pay my share of the mining to this shielded Zcash address.\nWallet: ${wallet}\nZcash: ${zcash}\nTime: ${at}`;
export function readMessage(text) {
  const m = /^ZFORGE: pay my share of the mining to this shielded Zcash address\.\nWallet: ([1-9A-HJ-NP-Za-km-z]{32,44})\nZcash: (\S+)\nTime: (\S+)$/.exec(text);
  return m ? { wallet: m[1], zcash: m[2], at: m[3] } : null;
}
export function fresh(at, now = Date.now()) {
  const t = Date.parse(at);
  return Number.isFinite(t) && t <= now + 60_000 && now - t <= MAX_AGE_MS;
}
