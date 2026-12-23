// Coins launched from the mining room (a Vercel function). A coin is listed only after its pump.fun creator is read on
// chain and is the forge, so the list holds nothing but coins whose fees fund the machines. Each listing is its own
// private file in Vercel Blob (never overwritten), launch/<time>-<mint>.json; a mint listed twice counts once.
//   GET  /api/launches            { forge, coins: [{ mint, name, symbol, uri, image, listedAt }] }, newest first
//   POST /api/launches { mint }   checks it on chain, then lists it
import { put, list, get } from '@vercel/blob';
import { checkLaunch, checkStatus, forgeOf } from '../src/launch.js';
import { isAddress } from '../src/chain.js';
import { CA, FORGE } from '../web/js/config.js';

const PREFIX = 'launch/';
async function listed() {
  const { blobs } = await list({ prefix: PREFIX, limit: 1000 });
  const firstByMint = new Map();
  for (const b of blobs.map((x) => x.pathname).sort()) { const mint = b.slice(PREFIX.length).split('-').slice(1).join('-').replace(/\.json$/, ''); if (!firstByMint.has(mint)) firstByMint.set(mint, b); }
  return firstByMint;
}

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const byMint = await listed();
      const newest = [...byMint.values()].sort().reverse().slice(0, 60);
      const coins = (await Promise.all(newest.map(async (p) => {
        try { const g = await get(p, { access: 'private' }); return g?.statusCode === 200 ? JSON.parse(await new Response(g.stream).text()) : null; } catch { return null; }
      }))).filter(Boolean);
      let forge = '';
      try { forge = await forgeOf({ forge: FORGE, ca: CA }); } catch { /* not yet */ }
      res.setHeader('cache-control', 'public, s-maxage=15, stale-while-revalidate=60');
      return res.status(200).json({ forge, coins });
    }
    res.setHeader('cache-control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: 'GET the list, or POST { mint } to list a coin.' });
    const body = typeof req.body === 'string' ? JSON.parse(req.body || 'null') : req.body;
    const mint = String(body?.mint || '');
    if (!isAddress(mint)) return res.status(400).json({ error: 'That is not a coin address.' });
    let forge;
    try { forge = await forgeOf({ forge: FORGE, ca: CA }); } catch (e) { return res.status(503).json({ error: e.message }); }
    const byMint = await listed();
    if (byMint.has(mint)) return res.status(200).json({ listed: true, mint, already: true });
    let coin;
    try { coin = await checkLaunch(mint, forge, { ca: CA }); } catch (e) {
      const status = checkStatus(e.message);
      return res.status(status).json({ error: status === 502 ? 'Solana did not answer. Try again in a moment.' : e.message });
    }
    await put(`${PREFIX}${String(Date.now()).padStart(15, '0')}-${mint}.json`, JSON.stringify(coin), { access: 'private', addRandomSuffix: false, contentType: 'application/json' });
    return res.status(200).json({ listed: true, ...coin });
  } catch {
    res.setHeader('cache-control', 'no-store');
    return res.status(500).json({ error: 'Something went wrong on our side. Try again in a minute.' });
  }
}
