// Everything the room reads from outside: the Zcash network, prices, the pool account, the power meter, the camera
// and the coin's creator fees on Solana. Each reader returns plain data or throws; the room keeps the last good
// answer and says how old it is.
import { readNetwork } from '../src/forge.js';
import { readAccount, accountUrl } from '../src/pool.js';
import { findPda, utf8, key, isAddress } from '../src/chain.js';

const UA = { 'user-agent': 'zforge-room/1 (+mining room)' };
const getJSON = async (url, ms = 15_000) => {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
  return r.json();
};

/* ------------------------------------------------------------------------------------------------ Zcash */
export async function network() {
  const [bc, tm, blocks] = await Promise.allSettled([
    getJSON('https://api.blockchair.com/zcash/stats'),
    getJSON('https://zec.2miners.com/api/stats'),
    getJSON('https://zec.2miners.com/api/blocks'),
  ]);
  return readNetwork({ blockchair: bc.value, twominers: tm.value, poolBlocks: blocks.value });
}

/** ZEC and SOL in dollars, from NEAR Intents' 1Click token list. */
export async function prices() {
  const t = await getJSON('https://1click.chaindefuser.com/v0/tokens');
  const p = (id) => t.find((x) => x.assetId === id)?.price ?? null;
  return { zec: p('nep141:zec.omft.near'), sol: p('nep141:sol.omft.near'), at: Date.now() };
}

/** The mining address's pool account. */
export async function pool(address, api = 'https://zec.2miners.com/api') {
  return readAccount(await getJSON(accountUrl(api, address)));
}

/* ------------------------------------------------------------------------------------------------ power */
/**
 * A metered strip or plug on the machine's cords. Shelly Gen2 and later answer RPC over plain HTTP on the local
 * network: Switch.GetStatus for a plug or relay, EM1.GetStatus plus EM1Data for a clamp meter.
 *   POWER_KIND = shelly-switch | shelly-em1, POWER_HOST, POWER_ID (0)
 */
export async function power({ kind, host, id = 0 }) {
  if (!kind || !host) throw new Error('no power meter set');
  const base = `http://${host}/rpc`;
  if (kind === 'shelly-switch') {
    const s = await getJSON(`${base}/Switch.GetStatus?id=${id}`, 5000);
    return { watts: Number(s.apower), volts: Number(s.voltage), amps: Number(s.current), whTotal: Number(s.aenergy?.total), source: 'meter', readAt: Date.now() };
  }
  if (kind === 'shelly-em1') {
    const [s, d] = await Promise.all([getJSON(`${base}/EM1.GetStatus?id=${id}`, 5000), getJSON(`${base}/EM1Data.GetStatus?id=${id}`, 5000)]);
    return { watts: Number(s.act_power), volts: Number(s.voltage), amps: Number(s.current), whTotal: Number(d.total_act_energy), source: 'meter', readAt: Date.now() };
  }
  throw new Error(`unknown power meter kind "${kind}"`);
}

/* ------------------------------------------------------------------------------------------------ camera */
/** One still from the room's camera (most IP cameras serve a JPEG snapshot URL). Returns { bytes, type, at }. */
export async function cameraStill(url) {
  const u = new URL(url);
  const headers = { ...UA };
  if (u.username) { headers.authorization = 'Basic ' + Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString('base64'); u.username = ''; u.password = ''; }
  const r = await fetch(u, { headers, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`the camera answered ${r.status}`);
  const type = r.headers.get('content-type') || 'image/jpeg';
  if (!/^image\//.test(type)) throw new Error('the camera did not send an image');
  return { bytes: Buffer.from(await r.arrayBuffer()), type, at: Date.now() };
}

/* ------------------------------------------------------------------------------------------------ Solana */
const PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
const PUMP_AMM = 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA';
const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const WSOL = 'So11111111111111111111111111111111111111112';
const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const RPCS = [process.env.SOLANA_RPC_URL, 'https://solana-rpc.publicnode.com', 'https://api.mainnet-beta.solana.com'].filter(Boolean);

async function rpc(method, params) {
  let last;
  for (const url of RPCS) {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...UA }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(12_000) });
      const j = await r.json();
      if (j.error) throw new Error(j.error.message);
      return j.result;
    } catch (e) { last = e; }
  }
  throw last;
}

/**
 * Creator fees for the coin's creator wallet: what pump.fun holds for it (bonding curve vault, PumpSwap vault) and
 * what the wallet itself holds. In lamports. Claimed fees move from the vaults into the wallet; the books record
 * each claim with its transaction.
 */
export async function creatorFees(creator) {
  if (!isAddress(creator)) throw new Error('no creator wallet set');
  const curveVault = (await findPda([utf8('creator-vault'), key(creator)], PUMP)).address;
  const poolVault = (await findPda([utf8('creator_vault'), key(creator)], PUMP_AMM)).address;
  const poolVaultWsol = (await findPda([key(poolVault), key(TOKEN), key(WSOL)], ATA)).address;
  const res = await rpc('getMultipleAccounts', [[curveVault, poolVaultWsol, creator], { encoding: 'base64', dataSlice: { offset: 64, length: 8 } }]);
  const [cv, pw, w] = res.value;
  const RENT0 = 890_880n; // a zero-data account's rent-exempt minimum stays in the vault
  const curve = cv ? BigInt(cv.lamports) - RENT0 : 0n;
  const poolWsol = pw ? Buffer.from(pw.data[0], 'base64').readBigUInt64LE(0) : 0n;
  return { waitingLamports: (curve > 0n ? curve : 0n) + poolWsol, walletLamports: w ? BigInt(w.lamports) : 0n, vaults: { curveVault, poolVault }, at: Date.now() };
}
