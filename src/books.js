// ZFORGE's books: every movement of money, each with the evidence that it happened. The page prints them as they
// are; this module checks them and adds them up. An entry without checkable evidence is refused, so the books
// cannot say something the chains and the invoices do not.
//
//   fees     SOL in: creator fees claimed into the operation's wallet           evidence: a Solana transaction
//   convert  SOL sold for dollars to pay the budget (amount in USD, sol given)  evidence: a Solana transaction
//   spend    dollars out against a budget line (line: machine, freight, ...)   evidence: an invoice's SHA-256
//   mined    ZEC in: a pool payout to the mining address                       evidence: a Zcash transaction
//   costs    ZEC out to pay a month's power and hosting                        evidence: a Zcash transaction
//   payout   ZEC out to holders, one round (round: n)                          evidence: a Zcash transaction
//   upkeep   ZEC out from the retained share: repairs, parts, a next machine   evidence: a Zcash transaction or invoice

export const KINDS = {
  fees: { unit: 'SOL', proof: ['solana'], label: 'Creator fees claimed' },
  convert: { unit: 'USD', proof: ['solana'], label: 'Fees converted to dollars' },
  spend: { unit: 'USD', proof: ['invoice'], label: 'Paid against the budget' },
  mined: { unit: 'ZEC', proof: ['zcash'], label: 'Pool payout received' },
  costs: { unit: 'ZEC', proof: ['zcash'], label: 'Power and hosting paid' },
  payout: { unit: 'ZEC', proof: ['zcash'], label: 'Paid to holders' },
  upkeep: { unit: 'ZEC', proof: ['zcash', 'invoice'], label: 'Upkeep from the retained share' },
};
const DECIMALS = { SOL: 9, ZEC: 8, USD: 2 };
const B58 = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;
const HEX64 = /^[0-9a-f]{64}$/;

/** "12.5" in a unit with d decimals, as a BigInt of the smallest unit. Throws on anything else. */
export function units(text, d) {
  const m = /^(\d{1,15})(?:\.(\d+))?$/.exec(String(text));
  if (!m || (m[2] && m[2].length > d)) throw new Error(`"${text}" is not an amount with at most ${d} decimals`);
  return BigInt(m[1]) * 10n ** BigInt(d) + BigInt((m[2] || '').padEnd(d, '0') || '0');
}

export function evidenceUrl(ev) {
  if (!ev) return null;
  if (ev.url) return ev.url;
  if (ev.kind === 'solana') return `https://solscan.io/tx/${ev.ref}`;
  if (ev.kind === 'zcash') return `https://blockchair.com/zcash/transaction/${ev.ref}`;
  return null;
}

/** One entry, checked. Returns a clean copy with `base` (the amount in its smallest unit). */
export function checkEntry(e) {
  const k = KINDS[e?.kind];
  if (!k) throw new Error(`unknown kind "${e?.kind}"`);
  if (!e.id || !/^[a-z0-9-]{1,40}$/.test(e.id)) throw new Error('every entry has a short id (a-z, 0-9, -)');
  if (!Number.isFinite(Date.parse(e.at))) throw new Error(`${e.id}: "at" is not a date`);
  const unit = e.unit || k.unit;
  if (unit !== k.unit) throw new Error(`${e.id}: a ${e.kind} entry is in ${k.unit}`);
  const base = units(e.amount, DECIMALS[unit]);
  if (base <= 0n) throw new Error(`${e.id}: amounts are positive`);
  const ev = e.evidence;
  if (!ev || !k.proof.includes(ev.kind)) throw new Error(`${e.id}: a ${e.kind} entry needs ${k.proof.join(' or ')} evidence`);
  if (ev.kind === 'solana' && !B58.test(ev.ref)) throw new Error(`${e.id}: not a Solana transaction signature`);
  if (ev.kind === 'zcash' && !HEX64.test(ev.ref)) throw new Error(`${e.id}: not a Zcash transaction id`);
  if (ev.kind === 'invoice' && !HEX64.test(ev.ref)) throw new Error(`${e.id}: an invoice is cited by the SHA-256 of its file`);
  if (e.kind === 'convert') units(e.sol ?? '', 9);
  if (e.kind === 'spend' && !e.line) throw new Error(`${e.id}: say which budget line was paid`);
  if (e.kind === 'payout' && !(Number.isInteger(e.round) && e.round > 0)) throw new Error(`${e.id}: say which round was paid`);
  return { ...e, unit, base };
}

/** Every entry checked, ids unique, oldest first. */
export function checkBooks(entries = []) {
  const seen = new Set();
  const out = entries.map((e) => {
    const c = checkEntry(e);
    if (seen.has(c.id)) throw new Error(`id ${c.id} is used twice`);
    seen.add(c.id);
    return c;
  });
  return out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** The books added up, in lamports, cents and zatoshis. `held` is the ZEC that should sit in the operation's
 *  wallets now: anyone can compare it with the mining address and the treasury on chain. */
export function totals(entries = []) {
  const t = { feesLamports: 0n, convertedLamports: 0n, raisedCents: 0n, spentCents: 0n, byLine: {}, minedZat: 0n, costsZat: 0n, paidZat: 0n, upkeepZat: 0n, rounds: new Set() };
  for (const e of checkBooks(entries)) {
    if (e.kind === 'fees') t.feesLamports += e.base;
    else if (e.kind === 'convert') { t.raisedCents += e.base; t.convertedLamports += units(e.sol, 9); }
    else if (e.kind === 'spend') { t.spentCents += e.base; t.byLine[e.line] = (t.byLine[e.line] || 0n) + e.base; }
    else if (e.kind === 'mined') t.minedZat += e.base;
    else if (e.kind === 'costs') t.costsZat += e.base;
    else if (e.kind === 'payout') { t.paidZat += e.base; t.rounds.add(e.round); }
    else if (e.kind === 'upkeep') t.upkeepZat += e.base;
  }
  return {
    ...t,
    rounds: t.rounds.size,
    unconvertedLamports: t.feesLamports - t.convertedLamports,
    cashCents: t.raisedCents - t.spentCents,
    heldZat: t.minedZat - t.costsZat - t.paidZat - t.upkeepZat,
  };
}

/** A JSON-safe copy of totals (BigInt to strings), for the page. */
export const plain = (x) => JSON.parse(JSON.stringify(x, (_, v) => (typeof v === 'bigint' ? v.toString() : v)));
