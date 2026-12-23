// Launching a coin from the mining room, in the browser. The logo and details go to Arweave (free, signed here with a
// throwaway key), then one transaction makes the coin on pump.fun with the forge as its creator, plus the launcher's
// optional dev buy. The launcher's wallet signs it with the new coin's own key, made here and dropped after. Nothing
// passes through a server of ours; the coin is listed afterwards once its creator is checked on chain.
import * as c from '../lib/chain.js';
import { rpc } from '../lib/coin.js';
import { PUMP_TABLE, pumpTerms, quoteDevBuy, launchIxs, launchCost, DEV_BUY_MAX_SOL } from '../lib/launch.js';
import { hostOnArweave } from './host.js';
import { newKey } from './ed.js';
import * as W from './wallet.js';

export { launchCost, DEV_BUY_MAX_SOL };
const CHAIN = 'solana:mainnet';
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const b64bytes = (s) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));

let terms = null, table;
/** pump.fun's live fees and starting curve. */
export async function readTerms() {
  if (terms) return terms;
  const { value } = await rpc('getMultipleAccounts', [[await c.globalAddress(), await c.feeConfigAddress()], { encoding: 'base64', commitment: 'confirmed' }]);
  terms = pumpTerms(b64bytes(value[0].data[0]), b64bytes(value[1].data[0]));
  return terms;
}
/** What a dev buy of `sol` SOL gets: { tokens (raw), pct of supply }. */
export async function devQuote(sol) {
  const solIn = c.toBase(String(sol || ''), 9);
  return solIn > 0n ? quoteDevBuy(await readTerms(), solIn) : { tokens: 0n, pct: 0 };
}
async function pumpTable() {
  if (table !== undefined) return table;
  try {
    const { value: [t] } = await rpc('getMultipleAccounts', [[PUMP_TABLE], { encoding: 'base64' }]);
    const addresses = t ? c.parseLookupTable(b64bytes(t.data[0])) : [];
    table = addresses.length ? { key: PUMP_TABLE, addresses } : null;
  } catch { table = null; }
  return table;
}

/** The new coin's address key: Web Crypto where the browser has Ed25519, else the small fallback in ed.js. */
async function freshKey() {
  try {
    const k = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
    return { address: c.base58(new Uint8Array(await crypto.subtle.exportKey('raw', k.publicKey))), sign: async (m) => new Uint8Array(await crypto.subtle.sign('Ed25519', k.privateKey, m)) };
  } catch {
    const k = await newKey();
    return { address: c.base58(k.publicKey), sign: k.sign };
  }
}

/* ---------------------------------------------------------------- sending */
async function confirmed(sig) {
  for (let i = 0; i < 60; i += 1) {
    const st = (await rpc('getSignatureStatuses', [[sig]])).value[0];
    if (st?.err) throw new Error(c.explain(st.err) || 'The transaction failed on chain.');
    if (st && ['confirmed', 'finalized'].includes(st.confirmationStatus)) return sig;
    await sleep(900);
  }
  throw new Error('Sent, but not confirmed yet. Check your wallet history before trying again.');
}
/** Send a signed transaction. A send can land and still come back as an error, so on an error its own signature is
 *  looked up before giving up. */
async function sendRaw(b64tx) {
  const sig = c.base58(b64bytes(b64tx).subarray(1, 65));
  try { return await confirmed(await rpc('sendTransaction', [b64tx, { encoding: 'base64', preflightCommitment: 'confirmed', maxRetries: 3 }])); }
  catch (e) {
    for (let i = 0; i < 8; i += 1) {
      const st = (await rpc('getSignatureStatuses', [[sig], { searchTransactionHistory: true }]).catch(() => null))?.value?.[0];
      if (st && !st.err) return confirmed(sig);
      if (st?.err) break;
      await sleep(1000);
    }
    throw e;
  }
}
function friendly(e) {
  const all = `${e?.message || ''} ${(e?.data?.logs || []).join(' ')}`;
  if (/no record of a prior credit|insufficient lamports|insufficient funds/i.test(all)) return 'This wallet does not have enough SOL for this.';
  if (/reject|denied|cancel/i.test(all)) return 'Cancelled in the wallet. Nothing was launched.';
  return c.explain(e?.data?.err ?? e?.message ?? '', e?.data?.logs || []) || e?.message || 'The transaction failed.';
}
async function build(payer, instructions, { units, extraSigners = [], hash, table: t = null }) {
  const all = [c.ix.computeLimit(units), c.ix.computePrice(50_000), ...instructions];
  const msg = t ? c.compileMessageV0({ payer, instructions: all, blockhash: hash, table: t }) : c.compileMessage({ payer, instructions: all, blockhash: hash });
  const tx = new Uint8Array(1 + 64 * msg.signers.length + msg.bytes.length);
  tx[0] = msg.signers.length; tx.set(msg.bytes, 1 + 64 * msg.signers.length);
  for (const k of extraSigners) { const i = msg.signers.indexOf(k.address); if (i >= 0) tx.set(await k.sign(msg.bytes), 1 + 64 * i); }
  return { tx, size: tx.length };
}
const readFile = (file) => new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.onerror = () => no(new Error('That image could not be read.')); fr.readAsDataURL(file); });

/** Lists a launched coin: the site checks on chain that its creator is the forge before keeping it. */
export async function list(mint, tries = 8) {
  let last;
  for (let i = 0; i < tries; i += 1) {
    if (i) await sleep(2500);
    let r, j = {};
    try {
      r = await fetch('/api/launches', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mint }), signal: AbortSignal.timeout(20_000) });
      j = await r.json().catch(() => ({}));
    } catch (e) { last = e; continue; } // the site did not answer: ask again
    if (r.ok) return j;
    last = Object.assign(new Error(j.error || `The list answered ${r.status}.`), { final: r.status === 400 });
    if (last.final) throw last; // refused for good
  }
  throw last;
}

/**
 * Launch a coin. `step(text)` is told what is happening, `log(line)` gets the details. Returns { mint, sig, listed }.
 */
export async function launch({ forge, name, symbol, desc, file, twitter, telegram, website, devBuy, step = () => {}, log = () => {} }) {
  const user = W.address();
  if (!user) throw new Error('Connect a wallet first.');
  if (!c.isAddress(forge)) throw new Error('There is no forge yet, so launches are closed.');
  name = String(name || '').trim(); symbol = String(symbol || '').trim().toUpperCase().replace(/^\$/, '');
  c.textBytes(name, c.LIMIT.name, 'a name', { required: true });
  c.textBytes(symbol, c.LIMIT.symbol, 'a ticker', { required: true });
  if (!file) throw new Error('Add a logo.');
  const dev = Math.max(0, Number(devBuy) || 0);
  if (dev > DEV_BUY_MAX_SOL) throw new Error(`The dev buy is at most ${DEV_BUY_MAX_SOL} SOL.`);
  const need = launchCost(dev);
  const have = (await rpc('getBalance', [user, { commitment: 'confirmed' }])).value / 1e9;
  if (have < need) throw new Error(`This launch needs about ${need.toFixed(3)} SOL in your wallet. It has ${have.toFixed(3)}.`);

  const mint = await freshKey();
  log(`mint ${mint.address}`);
  step('Saving the logo and details to Arweave');
  const { uri } = await hostOnArweave({ name, symbol, description: String(desc || '').trim().slice(0, 500), twitter, telegram, website, image: await readFile(file) });
  log(`metadata ${uri}`);

  const solIn = c.toBase(String(dev), 9);
  const quote = solIn > 0n ? quoteDevBuy(await readTerms(), solIn) : null;
  const ixs = await launchIxs({ mint: mint.address, user, forge, name, symbol, uri, solIn, quote });
  const hash = (await rpc('getLatestBlockhash', [{ commitment: 'confirmed' }])).value.blockhash;
  let t = await build(user, ixs, { units: solIn > 0n ? 360_000 : 220_000, extraSigners: [mint], hash });
  if (t.size > 1232 && W.supportsV0()) { const tb = await pumpTable(); if (tb) t = await build(user, ixs, { units: 360_000, extraSigners: [mint], hash, table: tb }); }
  log(`launch transaction: ${t.size} bytes`);
  if (t.size > 1232) throw new Error('That name and ticker are too long to launch with a dev buy in one go. Shorten them, or launch without a dev buy.');

  let sig = '';
  try {
    step('Confirm in your wallet');
    sig = await W.signAndSend(t.tx, { chain: CHAIN, send: sendRaw });
    step('Launching on pump.fun');
    if (sig) await confirmed(sig);
  } catch (e) { throw new Error(friendly(e)); }
  log(`launched ${sig}`);
  step('Listing it in the mining room');
  let listed = null;
  try { listed = await list(mint.address); } catch (e) { log(`not listed yet: ${e.message}`); }
  return { mint: mint.address, sig, listed };
}
