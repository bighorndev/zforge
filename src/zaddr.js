// Zcash addresses, read without a node: which network, which kind, and which receivers it carries.
// ZFORGE pays holders only into the shielded pools, so a payout address must carry an Orchard or a Sapling receiver.
//
//   unified      ZIP-316: bech32m, hrp "u" / "utest", F4Jumble'd items (typecode, length, bytes) + 16-byte hrp padding
//   sapling      bech32, hrp "zs" / "ztestsapling", 43 bytes
//   transparent  base58check t1 / t3 (testnet tm / t2), and ZIP-320 "tex": refused, they would make the payout public
//
// Runs in the browser and in Node. Checked against Zcash's own test vectors (test/zaddr.test.mjs).
import { blake2b } from './blake2b.js';

const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const BECH32M = 0x2bc830a3;

function polymod(values) {
  const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= GEN[i];
  }
  return chk >>> 0;
}
const hrpExpand = (hrp) => [...[...hrp].map((c) => c.charCodeAt(0) >> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)];

/** Decodes bech32 / bech32m with no length limit (unified addresses run past 90 characters). */
export function bech32Decode(str) {
  if (str !== str.toLowerCase() && str !== str.toUpperCase()) return null;
  str = str.toLowerCase();
  const pos = str.lastIndexOf('1');
  if (pos < 1 || pos + 7 > str.length) return null;
  const hrp = str.slice(0, pos);
  const data = [];
  for (const c of str.slice(pos + 1)) { const d = CHARSET.indexOf(c); if (d < 0) return null; data.push(d); }
  const check = polymod([...hrpExpand(hrp), ...data]);
  const variant = check === 1 ? 'bech32' : check === BECH32M ? 'bech32m' : null;
  if (!variant) return null;
  return { hrp, variant, words: data.slice(0, -6) };
}
function fromWords(words) {
  let acc = 0, bits = 0;
  const out = [];
  for (const w of words) {
    acc = (acc << 5) | w; bits += 5;
    while (bits >= 8) { bits -= 8; out.push((acc >> bits) & 0xff); }
  }
  if (bits >= 5 || ((acc << (8 - bits)) & 0xff)) return null; // padding must be short and zero
  return Uint8Array.from(out);
}

/* ------------------------------------------------------------------------------------------------ F4Jumble */
const enc = (s) => new TextEncoder().encode(s);
const PERS_H = enc('UA_F4Jumble_H'), PERS_G = enc('UA_F4Jumble_G');
function H(i, u, lL) {
  const p = new Uint8Array(16); p.set(PERS_H); p[13] = i;
  return blake2b(u, lL, p);
}
function Gx(i, u, lR) {
  const out = new Uint8Array(lR);
  for (let j = 0; j * 64 < lR; j++) {
    const p = new Uint8Array(16); p.set(PERS_G); p[13] = i; p[14] = j & 0xff; p[15] = j >> 8;
    const h = blake2b(u, 64, p);
    out.set(h.subarray(0, Math.min(64, lR - j * 64)), j * 64);
  }
  return out;
}
const xor = (a, b) => a.map((x, k) => x ^ b[k]);
function split(m) {
  if (m.length < 48 || m.length > 4194368) throw new Error('F4Jumble input is 48 bytes to 4 MiB');
  const lL = Math.min(64, Math.floor(m.length / 2));
  return [lL, m.length - lL];
}
export function f4jumble(m) {
  const [lL, lR] = split(m);
  const a = m.slice(0, lL), b = m.slice(lL);
  const x = xor(b, Gx(0, a, lR));
  const y = xor(a, H(0, x, lL));
  const d = xor(x, Gx(1, y, lR));
  const c = xor(y, H(1, d, lL));
  return Uint8Array.from([...c, ...d]);
}
export function f4jumbleInv(m) {
  const [lL, lR] = split(m);
  const c = m.slice(0, lL), d = m.slice(lL);
  const y = xor(c, H(1, d, lL));
  const x = xor(d, Gx(1, y, lR));
  const a = xor(y, H(0, x, lL));
  const b = xor(x, Gx(0, a, lR));
  return Uint8Array.from([...a, ...b]);
}

const TYPES = { 0: 'p2pkh', 1: 'p2sh', 2: 'sapling', 3: 'orchard' };
const NET = { u: 'main', utest: 'test', uregtest: 'regtest', zs: 'main', ztestsapling: 'test', zregtestsapling: 'regtest', tex: 'main', textest: 'test' };

function readCompact(b, o) {
  const f = b[o];
  if (f === undefined) return null;
  if (f < 0xfd) return [f, o + 1];
  if (f === 0xfd) return o + 3 <= b.length ? [b[o + 1] | (b[o + 2] << 8), o + 3] : null;
  if (f === 0xfe) return o + 5 <= b.length ? [(b[o + 1] | (b[o + 2] << 8) | (b[o + 3] << 16) | (b[o + 4] << 24)) >>> 0, o + 5] : null;
  return null; // 9-byte sizes are not valid in an address
}

/**
 * Reads a Zcash address. Returns { network, kind, receivers: { orchard?, sapling?, p2pkh?, p2sh?, other: [] }, shielded }
 * or throws a sentence a person can act on.
 */
export function readAddress(input) {
  const s = String(input || '').trim();
  if (!s) throw new Error('Paste a Zcash address.');
  if (/^t[1-3m]/.test(s)) {
    throw new Error('That is a transparent Zcash address. Rewards go only to shielded addresses: use your wallet\u2019s unified (u1\u2026) address.');
  }
  const d = bech32Decode(s);
  if (!d) throw new Error('That is not a Zcash address. Check it was copied in full.');
  const network = NET[d.hrp];
  if (!network) throw new Error('That is not a Zcash address. Check it was copied in full.');
  if (d.hrp.startsWith('tex')) throw new Error('That is a transparent-only (TEX) address. Use your wallet\u2019s unified (u1\u2026) address.');
  const bytes = fromWords(d.words);
  if (!bytes) throw new Error('That address does not decode. Check it was copied in full.');

  if (d.hrp.startsWith('z')) {
    if (d.variant !== 'bech32' || bytes.length !== 43) throw new Error('That Sapling address does not decode.');
    return { network, kind: 'sapling', receivers: { sapling: bytes, other: [] }, shielded: true };
  }
  if (d.variant !== 'bech32m') throw new Error('That unified address does not decode.');
  let raw;
  try { raw = f4jumbleInv(bytes); } catch { throw new Error('That unified address is the wrong length.'); }
  const pad = new Uint8Array(16); pad.set(enc(d.hrp));
  const tail = raw.slice(raw.length - 16);
  if (tail.some((x, k) => x !== pad[k])) throw new Error('That unified address does not decode. Check it was copied in full.');
  const body = raw.slice(0, raw.length - 16);
  const receivers = { other: [] };
  let o = 0, last = -1;
  while (o < body.length) {
    const t = readCompact(body, o); if (!t) throw new Error('That unified address is damaged.');
    const l = readCompact(body, t[1]); if (!l) throw new Error('That unified address is damaged.');
    const [type] = t, [len, start] = l;
    if (type <= last) throw new Error('That unified address is damaged.');
    last = type;
    const item = body.slice(start, start + len);
    if (item.length !== len) throw new Error('That unified address is damaged.');
    const name = TYPES[type];
    const want = { p2pkh: 20, p2sh: 20, sapling: 43, orchard: 43 }[name];
    if (name && item.length !== want) throw new Error('That unified address is damaged.');
    if (name) receivers[name] = item; else receivers.other.push({ type, bytes: item });
    o = start + len;
  }
  if (receivers.p2pkh && receivers.p2sh) throw new Error('That unified address is damaged.');
  const shielded = !!(receivers.orchard || receivers.sapling);
  return { network, kind: 'unified', receivers, shielded };
}

/** The address if it can take a shielded payout on `network` ('main' | 'test'), else throws a sentence. */
export function payoutAddress(input, network = 'main') {
  const a = readAddress(input);
  if (a.network !== network) throw new Error(network === 'main' ? 'That is a testnet address. Use a mainnet Zcash address.' : 'That is a mainnet address, and this is the test network.');
  if (!a.shielded) throw new Error('That unified address has no shielded receiver. Use your wallet\u2019s default unified address.');
  return { address: String(input).trim(), pools: [a.receivers.orchard && 'orchard', a.receivers.sapling && 'sapling'].filter(Boolean), kind: a.kind };
}

