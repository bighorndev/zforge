// Launching a coin from the mining room. Every coin launched here is an ordinary pump.fun coin whose pump.fun creator is
// the forge: the wallet that created $ZFORGE. pump.fun keeps one creator-fee vault per creator, so these coins' creator
// fees land in the same vault as $ZFORGE's and fund the same machines. The launcher signs and pays; the forge never
// signs anything to be named. Shared by the browser (which builds and signs), the engine and the Vercel function
// (which check a launch before listing it) and scripts/sim-launch.mjs (which simulates it on mainnet).
import * as c from './chain.js';
import { buyIxs } from './route.js';
import { coinStatus, rpc } from './coin.js';

/** pump.fun's public address lookup table of its fixed accounts: a launch with a dev buy fits one v0 transaction with it. */
export const PUMP_TABLE = 'Hyif6eWb8x88RVrvjPfabsgRYnwkVnyByEXTVTXbUcyP';
export const DEV_BUY_MAX_SOL = 5;
/** Network cost of the create transaction: rent for the coin's accounts, fees and priority (about 0.003 SOL on mainnet). */
export const LAUNCH_NETWORK_SOL = 0.0045;
/** SOL a launch takes from the launcher's wallet, with a dev buy of `devSol`. */
export const launchCost = (devSol = 0) => LAUNCH_NETWORK_SOL + (devSol > 0 ? devSol + 0.0025 : 0);

/** The forge: an address set in config, else whoever created $ZFORGE (read from its pump.fun curve). */
export async function forgeOf({ forge = '', ca = '', call = rpc } = {}) {
  if (forge) { if (!c.isAddress(forge)) throw new Error('The forge address in config is not a Solana address.'); return forge; }
  if (!ca) throw new Error('No $ZFORGE address is set, so there is no forge yet.');
  const st = await coinStatus(ca, { call });
  if (!st.live || !st.creator) throw new Error('$ZFORGE is not on Solana yet, so there is no forge yet.');
  return st.creator;
}

/** pump.fun's fees and starting curve, from its global and fee-config accounts (base64 data as Uint8Arrays). */
export function pumpTerms(globalBytes, feeConfigBytes) {
  const global = c.parseGlobal(globalBytes), tiers = c.parseFeeConfig(feeConfigBytes);
  if (!global) throw new Error('pump.fun could not be read. Try again.');
  return { global, tiers, fresh: { vSol: global.vSol, vTok: global.vTok, realTok: global.realTok, realSol: 0n, complete: false } };
}

/** What a dev buy of `solIn` lamports gets on a brand-new coin. The launcher is not the creator, so pump.fun's
 *  first-buy surcharge applies. { tokens (raw), pct of supply }. */
export function quoteDevBuy(terms, solIn) {
  if (solIn <= 0n) return { tokens: 0n, pct: 0 };
  const q = c.quoteBuy(terms.fresh, solIn, c.firstBuyFees(c.feesOf(terms.fresh, terms.tiers, terms.global)));
  return { tokens: q.out, pct: (Number(q.out) / Number(c.SUPPLY)) * 100 };
}

/** The launch's instructions: create_v2 naming the forge as creator, then the dev buy if there is one. In one
 *  transaction nobody can buy before the dev buy, so its 1% room only covers a change in pump.fun's fees. */
export async function launchIxs({ mint, user, forge, name, symbol, uri, solIn = 0n, quote = null }) {
  if (!c.isAddress(forge)) throw new Error('There is no forge to name as creator.');
  const create = await c.ix.create({ mint, user, creator: forge, name, symbol, uri });
  const buy = solIn > 0n ? await buyIxs({ user, mint, v: { venue: 'curve' }, solIn, minOut: (quote.tokens * 99n) / 100n }) : [];
  return [create, ...buy];
}

/* ------------------------------------------------------------------ listing: checked on chain before it is kept */

/** A coin's Token-2022 metadata (name, symbol, uri) from its mint, read with jsonParsed. */
export async function mintMetadata(mint, { call = rpc } = {}) {
  const { value } = await call('getAccountInfo', [mint, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
  const ext = value?.data?.parsed?.info?.extensions || [];
  const meta = ext.find((e) => e.extension === 'tokenMetadata')?.state;
  if (!meta) throw new Error('This coin has no metadata on chain.');
  return { name: String(meta.name || '').slice(0, 64), symbol: String(meta.symbol || '').slice(0, 16), uri: String(meta.uri || '').slice(0, 300) };
}

// hosts a coin's metadata link may point at for the server to read its picture
const META_HOSTS = /^(ardrive\.net|arweave\.net|[a-z0-9-]+\.arweave\.net|ipfs\.io|[a-z0-9-]+\.mypinata\.cloud|cf-ipfs\.com|gateway\.pinata\.cloud)$/i;
/** The picture named in a coin's metadata, read only from known storage hosts. '' when there is none or it cannot be read. */
export async function metadataImage(uri, { fetcher = fetch } = {}) {
  try {
    const u = new URL(uri);
    if (u.protocol !== 'https:' || !META_HOSTS.test(u.hostname)) return '';
    const r = await fetcher(u.href, { signal: AbortSignal.timeout(6000), redirect: 'follow' });
    if (!r.ok) return '';
    const text = (await r.text()).slice(0, 20_000);
    const img = new URL(JSON.parse(text).image);
    return img.protocol === 'https:' && META_HOSTS.test(img.hostname) ? img.href : '';
  } catch { return ''; }
}

/** The HTTP status for a failed check: 409 not on chain yet (ask again), 400 refused for good, 502 Solana did not answer. */
export const checkStatus = (message) => (/not on Solana yet/.test(message) ? 409 : /not the forge|not a pump\.fun coin|\$ZFORGE itself|not a coin address|no metadata/.test(message) ? 400 : 502);

/** Checks a launch on chain and returns what the list keeps. Throws a sentence when it is not a forge coin. */
export async function checkLaunch(mint, forge, { ca = '', call = rpc, fetcher = fetch, now = Date.now() } = {}) {
  if (!c.isAddress(mint)) throw new Error('That is not a coin address.');
  if (ca && mint === ca) throw new Error('That is $ZFORGE itself. This list is for coins launched here.');
  let st;
  try { st = await coinStatus(mint, { call }); } catch (e) { if (/bonding curve/.test(e.message)) throw new Error('This is not a pump.fun coin.'); throw e; }
  if (!st.live) throw new Error('The coin is not on Solana yet. Try again in a few seconds.');
  if (!st.creator) throw new Error('This is not a pump.fun coin.');
  if (st.creator !== forge) throw new Error('This coin\'s creator is not the forge, so its fees do not mine for ZFORGE.');
  const meta = await mintMetadata(mint, { call });
  return { mint, ...meta, image: await metadataImage(meta.uri, { fetcher }), creator: st.creator, listedAt: new Date(now).toISOString() };
}
