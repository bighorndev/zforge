// Just enough Solana for TIDE, with no library. Runs in the browser and in Node, so the site, the keeper and
// the tests all build the same bytes.
//
//   - base58, sha256, program-derived addresses (with the on-curve check)
//   - a legacy transaction message compiler
//   - pump.fun bonding curve (v3) and PumpSwap (v2) trades, fee sweeps and payouts, burns
//   - readers for their accounts, and both venues' quote math in BigInt

/* ---------------------------------------------------------------- ids */
export const SYSTEM = '11111111111111111111111111111111';
export const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
export const COMPUTE_BUDGET = 'ComputeBudget111111111111111111111111111111';
export const BPF_LOADER_UPGRADEABLE = 'BPFLoaderUpgradeab1e11111111111111111111111';

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const B58_MAP = Object.fromEntries([...B58].map((c, i) => [c, i]));

export function base58(bytes) {
  const input = Uint8Array.from(bytes);
  let zeros = 0;
  while (zeros < input.length && input[zeros] === 0) zeros += 1;
  let out = '1'.repeat(zeros);
  if (zeros === input.length) return out;
  const digits = [0];
  for (const byte of input) {
    let carry = byte;
    for (let i = 0; i < digits.length; i += 1) {
      carry += digits[i] << 8;
      digits[i] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  for (let i = digits.length - 1; i >= 0; i -= 1) out += B58[digits[i]];
  return out;
}

export function unbase58(str) {
  const s = String(str);
  let zeros = 0;
  while (zeros < s.length && s[zeros] === '1') zeros += 1;
  const bytes = [];
  for (let k = zeros; k < s.length; k += 1) {
    let carry = B58_MAP[s[k]];
    if (carry === undefined) throw new Error('not base58');
    for (let i = 0; i < bytes.length; i += 1) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  const out = new Uint8Array(zeros + bytes.length);
  for (let i = 0; i < bytes.length; i += 1) out[zeros + i] = bytes[bytes.length - 1 - i];
  return out;
}

/** A 32-byte public key, as an address. */
export function key(str) {
  const b = unbase58(str);
  if (b.length !== 32) throw new Error(`${String(str).slice(0, 12)} is not a Solana address`);
  return b;
}

export function isAddress(s) {
  try {
    return typeof s === 'string' && s.length >= 32 && s.length <= 44 && unbase58(s).length === 32;
  } catch {
    return false;
  }
}

export const toB64 = (bytes) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};
export const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/* ------------------------------------------------------- sha256 + PDAs */
export async function sha256(bytes) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

const P = (1n << 255n) - 19n;
const D = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;
function modPow(base, exp, m) {
  let result = 1n;
  let b = base % m;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return result;
}

/** Whether 32 bytes decompress to a point on ed25519 (a PDA must not). */
export function isOnCurve(bytes) {
  if (bytes.length !== 32) return false;
  const le = Uint8Array.from(bytes);
  const sign = (le[31] & 0x80) >> 7;
  le[31] &= 0x7f;
  let y = 0n;
  for (let i = 31; i >= 0; i -= 1) y = (y << 8n) | BigInt(le[i]);
  if (y >= P) return false;
  const y2 = (y * y) % P;
  const u = (y2 - 1n + P) % P;
  const v = (D * y2 + 1n) % P;
  const uv3 = (u * modPow(v, 3n, P)) % P;
  const uv7 = (u * modPow(v, 7n, P)) % P;
  let x = (uv3 * modPow(uv7, (P - 5n) / 8n, P)) % P;
  const vxx = (((v * x) % P) * x) % P;
  if (vxx !== u % P) {
    if ((vxx + u) % P === 0n) x = (x * modPow(2n, (P - 1n) / 4n, P)) % P;
    else return false;
  }
  if (x === 0n && sign === 1) return false;
  return true;
}

const PDA_MARKER = new TextEncoder().encode('ProgramDerivedAddress');
const seedBytes = (s) => (typeof s === 'string' ? key(s) : Uint8Array.from(s));

/**
 * The address `programId` derives from `seeds`, trying bumps from 255 down
 * the way the runtime does. A seed is bytes or an address string; pass text
 * as `utf8('...')`.
 */
export async function findPda(seeds, programId) {
  const parts = seeds.map(seedBytes);
  for (const p of parts) if (p.length > 32) throw new Error('a seed is at most 32 bytes');
  const program = key(programId);
  for (let bump = 255; bump >= 0; bump -= 1) {
    const total = parts.reduce((n, p) => n + p.length, 0) + 1 + 32 + PDA_MARKER.length;
    const buf = new Uint8Array(total);
    let o = 0;
    for (const p of parts) {
      buf.set(p, o);
      o += p.length;
    }
    buf[o++] = bump;
    buf.set(program, o);
    o += 32;
    buf.set(PDA_MARKER, o);
    const hash = await sha256(buf);
    if (!isOnCurve(hash)) return { address: base58(hash), bump };
  }
  throw new Error('no address off the curve for those seeds');
}

export const utf8 = (s) => new TextEncoder().encode(s);

export const ataAddress = async (owner, mint, tokenProgram = TOKEN_2022) =>
  (await findPda([key(owner), key(tokenProgram), key(mint)], ATA_PROGRAM)).address;



/* ------------------------------------------------------- wire encoding */
function shortVec(n) {
  const out = [];
  let v = n;
  for (;;) {
    let b = v & 0x7f;
    v >>= 7;
    if (v) b |= 0x80;
    out.push(b);
    if (!v) return out;
  }
}

function readShortVec(bytes, offset) {
  let value = 0;
  let shift = 0;
  let i = offset;
  for (;;) {
    const byte = bytes[i];
    if (byte === undefined) throw new Error('transaction ended inside a length');
    i += 1;
    value |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7;
    if (shift > 21) throw new Error('compact-u16 is too long');
  }
  return { value, next: i };
}

const u64le = (n) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(n), true);
  return b;
};
const u16le = (n) => [n & 255, (n >> 8) & 255];
const u32le = (n) => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
};

/**
 * Compile a legacy message. `instructions` are { programId, keys: [{ pubkey,
 * isSigner, isWritable }], data }. The payer is the first signer. Accounts
 * are ordered writable signers, read-only signers, writable, read-only, each
 * group in the order first seen.
 */
export function compileMessage({ payer, instructions, blockhash }) {
  const metas = new Map();
  const touch = (pubkey, isSigner, isWritable) => {
    const m = metas.get(pubkey) || { pubkey, isSigner: false, isWritable: false };
    m.isSigner ||= isSigner;
    m.isWritable ||= isWritable;
    metas.set(pubkey, m);
  };
  touch(payer, true, true);
  for (const ix of instructions) {
    for (const k of ix.keys) touch(k.pubkey, !!k.isSigner, !!k.isWritable);
    touch(ix.programId, false, false);
  }
  const all = [...metas.values()];
  const groups = [
    all.filter((m) => m.isSigner && m.isWritable),
    all.filter((m) => m.isSigner && !m.isWritable),
    all.filter((m) => !m.isSigner && m.isWritable),
    all.filter((m) => !m.isSigner && !m.isWritable),
  ];
  // The payer leads the writable signers.
  groups[0].sort((a, b) => (a.pubkey === payer ? -1 : b.pubkey === payer ? 1 : 0));
  const ordered = groups.flat();
  const index = new Map(ordered.map((m, i) => [m.pubkey, i]));
  if (ordered.length > 256) throw new Error('too many accounts for one transaction');

  const out = [groups[0].length + groups[1].length, groups[1].length, groups[3].length];
  out.push(...shortVec(ordered.length));
  for (const m of ordered) out.push(...key(m.pubkey));
  out.push(...key(blockhash));
  out.push(...shortVec(instructions.length));
  for (const ix of instructions) {
    out.push(index.get(ix.programId));
    out.push(...shortVec(ix.keys.length));
    for (const k of ix.keys) out.push(index.get(k.pubkey));
    const data = Uint8Array.from(ix.data);
    out.push(...shortVec(data.length));
    out.push(...data);
  }
  const bytes = Uint8Array.from(out);
  return { bytes, signers: ordered.slice(0, out[0]).map((m) => m.pubkey), accounts: ordered.map((m) => m.pubkey) };
}

/** An unsigned transaction: one zeroed signature slot per required signer. */
export function unsignedTransaction(message) {
  const n = message[0];
  return Uint8Array.from([...shortVec(n), ...new Uint8Array(64 * n), ...message]);
}

/** Read the parts of a serialized transaction (legacy or v0) that matter here. */
export function readTransaction(raw) {
  const bytes = Uint8Array.from(raw);
  const sigs = readShortVec(bytes, 0);
  const messageStart = sigs.next + sigs.value * 64;
  if (messageStart > bytes.length) throw new Error('transaction is shorter than its own signature list');
  let i = messageStart;
  const versioned = (bytes[i] & 0x80) !== 0;
  if (versioned) i += 1;
  const required = bytes[i];
  i += 3;
  const keys = readShortVec(bytes, i);
  i = keys.next;
  const accounts = [];
  for (let k = 0; k < keys.value; k += 1) {
    accounts.push(base58(bytes.slice(i, i + 32)));
    i += 32;
  }
  const signatures = [];
  for (let k = 0; k < sigs.value; k += 1) signatures.push(bytes.slice(sigs.next + k * 64, sigs.next + (k + 1) * 64));
  return { bytes, message: bytes.slice(messageStart), required, accounts, signers: accounts.slice(0, required), signatures };
}

/** The transaction's id: its first signature, in base58. */
export const transactionId = (raw) => base58(readTransaction(raw).signatures[0]);
