// Registering a payout address. A holder signs a plain message with their Solana wallet naming the shielded Zcash
// address their share goes to. The server (the engine, or the Vercel function) checks the message, its age, the
// address and the signature, and that the wallet holds the coin, before it keeps anything. Nothing moves and nothing
// is spent by signing. Works in Node 22+ and in browsers (WebCrypto Ed25519).
import { isAddress, unbase58, base58 } from './chain.js';
import { payoutAddress } from './zaddr.js';
import { registerMessage, fresh } from './payout.js';

/** Checks a registration's fields and rebuilds the exact message the wallet signed. Throws a sentence for the user. */
export function readRegistration(body, now = Date.now()) {
  if (!body || typeof body !== 'object') throw new Error('Send the registration as JSON.');
  const { wallet, zcash, at, signature } = body;
  if (typeof wallet !== 'string' || !isAddress(wallet)) throw new Error('That is not a Solana wallet address.');
  const z = payoutAddress(String(zcash ?? '').slice(0, 600));
  if (typeof at !== 'string' || at.length > 40 || !fresh(at, now)) throw new Error('The signature is more than ten minutes old. Sign again.');
  let sig;
  try { sig = unbase58(String(signature ?? '').slice(0, 120)); } catch { throw new Error('The signature is not readable.'); }
  if (sig.length !== 64) throw new Error('The signature is not readable.');
  return { wallet, zcash: z.address, kind: z.kind, at, message: registerMessage({ wallet, zcash: z.address, at }), signature: sig };
}

/** True when the wallet's key signed the message. */
export async function verifyRegistration(reg) {
  const k = await crypto.subtle.importKey('raw', unbase58(reg.wallet), { name: 'Ed25519' }, false, ['verify']);
  return crypto.subtle.verify({ name: 'Ed25519' }, k, reg.signature, new TextEncoder().encode(reg.message));
}

/** What is kept: the address, when, and the signed message with its signature so anyone can check it later. */
export const record = (reg, holdsRaw) => ({ wallet: reg.wallet, zcash: reg.zcash, kind: reg.kind, at: reg.at, message: reg.message, signature: base58(reg.signature), heldRaw: String(holdsRaw), savedAt: new Date().toISOString() });
