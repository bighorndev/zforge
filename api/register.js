// The live site's registration endpoint (a Vercel function). The same checks as the engine's /api/register:
// the message, its age, the shielded address, the wallet's signature, and that the wallet holds the coin. Each
// registration is kept as a new private file in Vercel Blob (never overwritten: an overwrite reads back stale),
// under reg/<wallet>/<time>-<random>.json; the newest one counts. Private, because a wallet's payout address is
// nobody else's business. scripts/publish.mjs rewrites the ../src/ and ../web/ imports for the deployed layout.
//   GET  /api/register?wallet=<address>   { registered, at }
//   POST /api/register                    { wallet, zcash, at, signature }  ->  { registered, at, zcash }
import { put, list } from '@vercel/blob';
import { readRegistration, verifyRegistration, record } from '../src/register.js';
import { tokenBalance } from '../src/coin.js';
import { isAddress } from '../src/chain.js';
import { CA } from '../web/js/config.js';

const PREFIX = 'reg/';

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  try {
    if (req.method === 'GET') {
      const w = String(req.query?.wallet || '');
      if (!isAddress(w)) return res.status(400).json({ error: 'That is not a Solana wallet address.' });
      const { blobs } = await list({ prefix: `${PREFIX}${w}/`, limit: 1000 });
      if (!blobs.length) return res.status(200).json({ registered: false });
      const newest = blobs.map((b) => b.pathname).sort().at(-1);
      return res.status(200).json({ registered: true, at: new Date(Number(newest.split('/').pop().split('-')[0])).toISOString() });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'POST a signed registration.' });
    const body = typeof req.body === 'string' ? JSON.parse(req.body || 'null') : req.body;
    if (JSON.stringify(body ?? null).length > 4096) return res.status(413).json({ error: 'Too long.' });
    let reg;
    try { reg = readRegistration(body); } catch (e) { return res.status(400).json({ error: e.message }); }
    if (!(await verifyRegistration(reg))) return res.status(401).json({ error: 'The signature does not match this wallet.' });
    let held;
    try { held = await tokenBalance(reg.wallet, CA); } catch { return res.status(502).json({ error: 'Could not read the wallet on Solana. Try again.' }); }
    if (held === 0n) return res.status(403).json({ error: 'This wallet holds no ZFORGE yet. Registration is for holders.' });
    const name = `${PREFIX}${reg.wallet}/${String(Date.now()).padStart(15, '0')}-${crypto.randomUUID().slice(0, 8)}.json`;
    await put(name, JSON.stringify(record(reg, held)), { access: 'private', addRandomSuffix: false, contentType: 'application/json' });
    return res.status(200).json({ registered: true, at: reg.at, zcash: reg.zcash });
  } catch (e) {
    return res.status(500).json({ error: 'Something went wrong on our side. Try again in a minute.' });
  }
}
