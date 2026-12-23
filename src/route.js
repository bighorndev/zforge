// Trades in a coin, on its pump.fun bonding curve or, once it has graduated, its PumpSwap pool (pump.fun's own
// multi_hop_swap with one pool hop). Shared by the browser and Node (the mainnet simulations run these bytes).
import * as c from './chain.js';

/** A large public wallet that pays for quote simulations (simulations move nothing). */
export const QUOTE_PAYER = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
/** PumpSwap fees assumed for pool quotes (lp + protocol + the highest creator tier), so a minimum is never too tight. */
export const POOL_FEE_BPS = 125n;

/** Where a coin trades now: { venue: 'curve', curve } or { venue: 'pool', pool, baseVault, quoteVault, rBase, rQuote }. */
export async function venueOf(read, mint) {
  const cvAddr = await c.curveAddress(mint);
  const [cb] = await read([cvAddr]);
  const curve = cb && c.parseCurve(cb);
  if (curve && !curve.complete) return { venue: 'curve', curve };
  const pool = await c.poolAddress(mint);
  const [pb] = await read([pool]);
  const p = pb && c.parsePool(pb);
  if (!p) return { venue: 'none', curve };
  const [bb, qb] = await read([p.base, p.quote]);
  const rBase = (bb && c.parseTokenAccount(bb)?.amount) || 0n, rQuote = ((qb && c.parseTokenAccount(qb)?.amount) || 0n) + (p.virt > 0n ? p.virt : 0n);
  return { venue: 'pool', curve, pool, baseVault: p.base, quoteVault: p.quote, rBase, rQuote };
}
/** Tokens out for `solIn` lamports in a pool (fees taken from the input, conservatively). */
export function poolBuy(v, solIn) {
  const net = (BigInt(solIn) * (10_000n - POOL_FEE_BPS)) / 10_000n;
  return v.rQuote + net > 0n ? (v.rBase * net) / (v.rQuote + net) : 0n;
}
/** Lamports out for `amount` tokens sold into a pool (fees taken from the output, conservatively). */
export function poolSell(v, amount) {
  const gross = v.rBase + BigInt(amount) > 0n ? (v.rQuote * BigInt(amount)) / (v.rBase + BigInt(amount)) : 0n;
  return (gross * (10_000n - POOL_FEE_BPS)) / 10_000n;
}
const hopOf = (mint, v) => ({ base: mint, quote: c.WSOL, venue: v.pool, baseVault: v.baseVault, quoteVault: v.quoteVault });

/** Buy `mint` with `solIn` lamports, at least `minOut` tokens, into `user`'s account. */
export async function buyIxs({ user, mint, v, solIn, minOut }) {
  const coinAta = await c.ataAddress(user, mint);
  if (v.venue === 'curve') return [c.ix.ataIdempotent({ payer: user, owner: user, mint, ata: coinAta }), await c.pump.buy({ mint, user, solIn, minTokens: minOut })];
  if (v.venue !== 'pool') throw new Error('This coin cannot be traded right now.');
  const wsol = await c.ataAddress(user, c.WSOL, c.TOKEN);
  return [
    c.ix.ataIdempotent({ payer: user, owner: user, mint: c.WSOL, ata: wsol, tokenProgram: c.TOKEN }),
    c.ix.solTransfer(user, wsol, solIn), c.ix.syncNative(wsol),
    c.ix.ataIdempotent({ payer: user, owner: user, mint, ata: coinAta }),
    await c.ix.multiHop({ user, inAccount: wsol, outAccount: coinAta, buyback: await c.ataAddress(c.buybackWallet(), c.WSOL, c.TOKEN), hops: [hopOf(mint, v)], amountIn: solIn, minOut }),
    c.ix.closeAccount({ account: wsol, dest: user, owner: user }),
  ];
}
/** Sell `amount` tokens of `mint` for at least `minSol` lamports. */
export async function sellIxs({ user, mint, v, amount, minSol }) {
  if (v.venue === 'curve') return [await c.pump.sell({ mint, user, amount, minSol })];
  if (v.venue !== 'pool') throw new Error('This coin cannot be traded right now.');
  const wsol = await c.ataAddress(user, c.WSOL, c.TOKEN), coinAta = await c.ataAddress(user, mint);
  return [
    c.ix.ataIdempotent({ payer: user, owner: user, mint: c.WSOL, ata: wsol, tokenProgram: c.TOKEN }),
    await c.ix.multiHop({ user, inAccount: coinAta, outAccount: wsol, buyback: await c.ataAddress(c.buybackWallet(), c.WSOL, c.TOKEN), hops: [hopOf(mint, v)], amountIn: amount, minOut: minSol }),
    c.ix.closeAccount({ account: wsol, dest: user, owner: user }),
  ];
}
