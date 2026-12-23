// The coin on Solana, read with plain JSON-RPC from a browser, the engine or a Vercel function: is it live, who
// created it, how far along its pump.fun curve it is, where its creator fees wait, and what a wallet holds.
// No keys and no SDK. Every call takes `call` so tests can answer it from fixtures.
import { findPda, key, utf8, base58, fromB64, isAddress, ataAddress, TOKEN_2022 } from './chain.js';

export const PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
export const PUMP_AMM = 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA';
export const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const WSOL = 'So11111111111111111111111111111111111111112';
export const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
export const RPCS = ['https://solana-rpc.publicnode.com', 'https://api.mainnet-beta.solana.com'];
const RENT0 = 890_880n; // a zero-data account's rent-exempt minimum stays in a vault
const CURVE_TOKENS = 793_100_000_000_000n; // tokens a pump.fun curve sells before it graduates, in raw units

/** One JSON-RPC call. An endpoint that cannot be reached is skipped for the next; an answer, even an error, is final. */
export async function rpc(method, params, urls = RPCS) {
  let last;
  for (const url of urls) {
    let j, status;
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(12_000) });
      status = r.status; j = await r.json();
    } catch (e) { last = e; continue; }
    if (j.error && (status === 429 || status >= 500 || /rate|limit|too many|unavailable/i.test(j.error.message))) { last = new Error(j.error.message); continue; } // busy, not an answer
    if (j.error) throw new Error(j.error.message);
    if (j.result === undefined) { last = new Error('an empty answer'); continue; }
    return j.result;
  }
  throw last || new Error('no RPC answered');
}

const u64 = (b, o) => new DataView(b.buffer, b.byteOffset, b.byteLength).getBigUint64(o, true);

/** A pump.fun bonding curve account: reserves, supply, whether it graduated, and the creator. */
export function readCurve(b) {
  if (b.length < 81) throw new Error('not a bonding curve account');
  return { virtualToken: u64(b, 8), virtualSol: u64(b, 16), realToken: u64(b, 24), realSol: u64(b, 32), supply: u64(b, 40), complete: b[48] === 1, creator: base58(b.slice(49, 81)) };
}

/** Is the coin on Solana yet, and if so where: still on its curve (with progress) or graduated to PumpSwap. */
export async function coinStatus(mint, { call = rpc } = {}) {
  if (!isAddress(mint)) throw new Error('no coin address set');
  const curve = (await findPda([utf8('bonding-curve'), key(mint)], PUMP)).address;
  const { value: [m, c] } = await call('getMultipleAccounts', [[mint, curve], { encoding: 'base64' }]);
  if (!m) return { live: false, mint, curve, at: Date.now() };
  const md = fromB64(m.data[0]);
  const out = { live: true, mint, curve, tokenProgram: m.owner, supplyRaw: md.length >= 45 ? u64(md, 36) : null, decimals: md.length >= 45 ? md[44] : 6, at: Date.now() };
  if (c) {
    const cv = readCurve(fromB64(c.data[0]));
    out.creator = cv.creator; out.complete = cv.complete;
    out.progress = cv.complete ? 1 : Math.max(0, Math.min(1, Number(CURVE_TOKENS - cv.realToken) / Number(CURVE_TOKENS)));
    out.curveSolLamports = cv.realSol;
  }
  return out;
}

/** Many coins' curves in one call (up to 100): { [mint]: { progress, complete, creator } }, a mint with no curve left out. */
export async function curvesOf(mints, { call = rpc } = {}) {
  const list = [...new Set(mints)].filter(isAddress).slice(0, 100);
  if (!list.length) return {};
  const curves = await Promise.all(list.map(async (m) => (await findPda([utf8('bonding-curve'), key(m)], PUMP)).address));
  const { value } = await call('getMultipleAccounts', [curves, { encoding: 'base64', dataSlice: { offset: 0, length: 81 } }]);
  const out = {};
  value.forEach((acc, i) => {
    if (!acc) return;
    try {
      const cv = readCurve(fromB64(acc.data[0]));
      out[list[i]] = { complete: cv.complete, creator: cv.creator, progress: cv.complete ? 1 : Math.max(0, Math.min(1, Number(CURVE_TOKENS - cv.realToken) / Number(CURVE_TOKENS))) };
    } catch { /* not a curve */ }
  });
  return out;
}

/** Creator fees waiting for the creator: pump.fun's curve vault and PumpSwap's vault, in lamports. */
export async function creatorFees(creator, { call = rpc } = {}) {
  if (!isAddress(creator)) throw new Error('no creator wallet');
  const curveVault = (await findPda([utf8('creator-vault'), key(creator)], PUMP)).address;
  const poolVault = (await findPda([utf8('creator_vault'), key(creator)], PUMP_AMM)).address;
  const poolVaultWsol = (await findPda([key(poolVault), key(TOKEN), key(WSOL)], ATA)).address;
  const { value: [cv, pw] } = await call('getMultipleAccounts', [[curveVault, poolVaultWsol], { encoding: 'base64', dataSlice: { offset: 64, length: 8 } }]);
  const curveLamports = cv ? BigInt(cv.lamports) - RENT0 : 0n;
  const poolLamports = pw ? u64(fromB64(pw.data[0]), 0) : 0n;
  const c = curveLamports > 0n ? curveLamports : 0n;
  return { waitingLamports: c + poolLamports, curveLamports: c, poolLamports, curveVault, poolVault, at: Date.now() };
}

/** What a wallet holds of the coin, in raw units (6 decimals for pump.fun coins): its associated token accounts under
 *  both token programs, read by address. (Free RPCs refuse getTokenAccountsByOwner from browsers.) A coin not on
 *  Solana yet has no accounts, so everyone holds 0. */
export async function tokenBalance(owner, mint, { call = rpc } = {}) {
  if (!isAddress(owner)) throw new Error('That is not a Solana wallet address.');
  if (!isAddress(mint)) throw new Error('no coin address set');
  const programs = [TOKEN, TOKEN_2022];
  const atas = await Promise.all(programs.map((p) => ataAddress(owner, mint, p)));
  const { value } = await call('getMultipleAccounts', [atas, { encoding: 'base64', dataSlice: { offset: 64, length: 8 } }]);
  return value.reduce((sum, acc, i) => {
    if (!acc || acc.owner !== programs[i]) return sum;
    const b = fromB64(acc.data?.[0] || '');
    return b.length === 8 ? sum + u64(b, 0) : sum;
  }, 0n);
}
