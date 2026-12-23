// Just enough Solana for ZFORGE, with no library (ported from the Upstream launchpad, where it was simulated against
// mainnet). Runs in the browser, the engine and the Vercel functions, so all of them build the same bytes.
//
//   - base58, sha256, program-derived addresses (with the on-curve check)
//   - a legacy transaction message compiler
//   - pump.fun launches and trades (bonding curve and PumpSwap)
//   - readers for their accounts, and pump.fun's quote math in BigInt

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

/**
 * Compile a v0 message that loads accounts from one address lookup table ({ key, addresses }: the table's address
 * and its entries in order). An account is loaded from the table when it is in it and is neither a signer nor a
 * program the message invokes; every other account stays in the message itself. Returns what compileMessage returns.
 */
export function compileMessageV0({ payer, instructions, blockhash, table }) {
  const metas = new Map();
  const touch = (pubkey, isSigner, isWritable) => {
    const m = metas.get(pubkey) || { pubkey, isSigner: false, isWritable: false };
    m.isSigner ||= isSigner;
    m.isWritable ||= isWritable;
    metas.set(pubkey, m);
  };
  touch(payer, true, true);
  const programs = new Set(instructions.map((ix) => ix.programId));
  for (const ix of instructions) {
    for (const k of ix.keys) touch(k.pubkey, !!k.isSigner, !!k.isWritable);
    touch(ix.programId, false, false);
  }
  const at = new Map();
  table.addresses.slice(0, 256).forEach((a, i) => { if (!at.has(a)) at.set(a, i); });
  const all = [...metas.values()];
  const loads = (m) => !m.isSigner && !programs.has(m.pubkey) && at.has(m.pubkey);
  const stat = all.filter((m) => !loads(m));
  const groups = [
    stat.filter((m) => m.isSigner && m.isWritable),
    stat.filter((m) => m.isSigner && !m.isWritable),
    stat.filter((m) => !m.isSigner && m.isWritable),
    stat.filter((m) => !m.isSigner && !m.isWritable),
  ];
  groups[0].sort((a, b) => (a.pubkey === payer ? -1 : b.pubkey === payer ? 1 : 0));
  const ordered = groups.flat();
  const lw = all.filter((m) => loads(m) && m.isWritable), lr = all.filter((m) => loads(m) && !m.isWritable);
  const index = new Map([...ordered, ...lw, ...lr].map((m, i) => [m.pubkey, i]));
  if (index.size > 256) throw new Error('too many accounts for one transaction');

  const head = [groups[0].length + groups[1].length, groups[1].length, groups[3].length];
  const out = [0x80, ...head];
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
  if (lw.length || lr.length) {
    out.push(...shortVec(1), ...key(table.key));
    out.push(...shortVec(lw.length), ...lw.map((m) => at.get(m.pubkey)));
    out.push(...shortVec(lr.length), ...lr.map((m) => at.get(m.pubkey)));
  } else out.push(...shortVec(0));
  return { bytes: Uint8Array.from(out), signers: ordered.slice(0, head[0]).map((m) => m.pubkey), accounts: ordered.map((m) => m.pubkey) };
}

/** An address lookup table account's entries (empty if it is not an active table). */
export function parseLookupTable(data) {
  if (!data || data.length < 56 || data[0] !== 1) return [];
  let active = true;
  for (let i = 4; i < 12; i += 1) if (data[i] !== 0xff) active = false;
  if (!active) return [];
  const out = [];
  for (let o = 56; o + 32 <= data.length; o += 32) out.push(base58(data.subarray(o, o + 32)));
  return out;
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


/**
 * Text a person typed, as the bytes the program stores. Throws a sentence a
 * person can act on when it is too long (the limits are bytes, so an emoji
 * counts for four) or missing.
 */
export function textBytes(value, max, label, { required = false } = {}) {
  const s = String(value ?? '').trim();
  const b = utf8(s);
  if (required && !b.length) throw new Error(`Add ${label}.`);
  if (b.length > max) {
    const over = b.length - max;
    throw new Error(`${label[0].toUpperCase()}${label.slice(1)} is ${over} character${over === 1 ? '' : 's'} too long.`);
  }
  return b;
}

/* ============================================================= coins */
// No program of our own: every coin is a plain SOL-paired pump.fun coin. Coins launched from the mining room name the
// forge (the creator of $ZFORGE) as their pump.fun creator.
export const DECIMALS = 6;
export const UNIT = 1_000_000n; // base units per token
export const SUPPLY = 1_000_000_000_000_000n;
export const LAMPORTS = 1_000_000_000n;
export const LIMIT = { name: 32, symbol: 13, uri: 200 };
export const WSOL = 'So11111111111111111111111111111111111111112';
export const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const MEMO = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
/** pump.fun's quote-control PDA ["quote-control"], read when a coin is paired with a pump coin. */
export const QUOTE_CONTROL = '6z6GDdfb2AjR9ZhJmAUQ5cipJCVxQvLJhB2H8mCwTFBP';
export const SOL_QUOTE = { mint: WSOL, program: TOKEN, native: true, symbol: 'SOL', decimals: 9 };
/** A coin's quote from its curve: SOL unless the curve names another mint (whose token program the caller knows). */
export const quoteOf = (curve, program = TOKEN_2022) => (!curve || curve.quoteMint === SYSTEM || curve.quoteMint === WSOL ? SOL_QUOTE : { mint: curve.quoteMint, program, native: false });
const view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const rdKey = (b, o) => base58(b.slice(o, o + 32));
const w = (pubkey) => ({ pubkey, isSigner: false, isWritable: true });
const r = (pubkey) => ({ pubkey, isSigner: false, isWritable: false });
const ws = (pubkey) => ({ pubkey, isSigner: true, isWritable: true });
const rs = (pubkey) => ({ pubkey, isSigner: true, isWritable: false });

export const burnIx = ({ account, mint, owner, amount, decimals = DECIMALS, tokenProgram = TOKEN_2022 }) => ({
  programId: tokenProgram, keys: [w(account), w(mint), rs(owner)], data: [15, ...u64le(amount), decimals],
});

/** Supply and the token metadata (name, symbol, uri) of a Token-2022 mint. */
export function parseMint(b) {
  if (!b || b.length < 82) return null;
  const v = view(b), out = { supply: v.getBigUint64(36, true), decimals: b[44], name: '', symbol: '', uri: '' };
  if (b.length <= 166 || b[165] !== 1) return out;
  let o = 166;
  const dec = new TextDecoder();
  while (o + 4 <= b.length) {
    const type = v.getUint16(o, true), len = v.getUint16(o + 2, true);
    if (type === 0) break;
    if (type === 19) { // TokenMetadata: authority 32, mint 32, then three strings
      let p = o + 4 + 64;
      const str = () => { const n = v.getUint32(p, true); const s = dec.decode(b.slice(p + 4, p + 4 + n)); p += 4 + n; return s; };
      out.name = str(); out.symbol = str(); out.uri = str();
    }
    o += 4 + len;
  }
  return out;
}
/** A token account. */
export function parseTokenAccount(b) {
  if (!b || b.length < 165) return null;
  return { mint: rdKey(b, 0), owner: rdKey(b, 32), amount: view(b).getBigUint64(64, true) };
}

/* ====================================================================== pump.fun */
export const PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
export const PUMP_FEES = 'pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ';
export const PUMP_AMM = 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA';
export const MAYHEM = 'MAyhSmzXzV1pTf7LsNkrNwkWKTo4ougAJ1PPg47MD4e';
/** pump.fun's buyback recipients (docs/FEE_RECIPIENTS.md): any one of them, for any coin. Same on devnet. */
const BUYBACK = ['5YxQFdt3Tr9zJLvkFccqXVUwhdTWJQc1fFg2YPbxvxeD', '9M4giFFMxmFGXtc3feFzRai56WbBqehoSeRE5GK7gf7', 'GXPFM2caqTtQYC2cJ5yJRi9VDkpsYZXzYdwYpGnLmtDL', '3BpXnfJaUTiwXnJNe7Ej1rcbzqTTQUvLShZaWazebsVR', '5cjcW9wExnJJiqgLjq7DEG75Pm6JBgE1hNv4B2vHXUW6', 'EHAAiTxcdDwQ3U4bU6YcMsQGaekdzLS3B5SmYo46kJtL', '5eHhjP8JaYkz83CWwvGU2uMUXefd3AazWGx4gpcuEEYD', 'A7hAgCzFw14fejgCp387JUJRMNyz4j89JKnhtKU8piqW'];

const pdaCache = new Map();
/** A PDA from text and address seeds, remembered. */
async function pda(program, ...seeds) {
  const id = program + '|' + seeds.join('|');
  if (!pdaCache.has(id)) pdaCache.set(id, (await findPda(seeds.map((s) => (isAddress(s) ? key(s) : utf8(s))), program)).address);
  return pdaCache.get(id);
}
export const curveAddress = (mint) => pda(PUMP, 'bonding-curve', mint);
export const globalAddress = () => pda(PUMP, 'global');
export const feeConfigAddress = () => pda(PUMP_FEES, 'fee_config', PUMP);
export const poolAddress = async (mint) => (await findPda([utf8('pool'), Uint8Array.from([0, 0]), key(await pda(PUMP, 'pool-authority', mint)), key(mint), key(WSOL)], PUMP_AMM)).address;

const TAG = {
  create: [214, 144, 76, 236, 95, 139, 49, 180], buy: [225, 247, 80, 30, 213, 179, 132, 136], sell: [28, 146, 222, 119, 38, 196, 105, 213],
  curve: [23, 183, 248, 55, 96, 216, 172, 96], global: [167, 232, 232, 177, 200, 108, 114, 127], pool: [241, 154, 109, 4, 17, 177, 109, 188],
  event: [228, 69, 165, 46, 81, 203, 154, 29], trade: [189, 219, 127, 211, 78, 230, 97, 238],
};
const tagged = (b, tag, o = 0) => !!b && b.length >= o + 8 && tag.every((x, i) => b[o + i] === x);

export function parseCurve(b) {
  if (!tagged(b, TAG.curve) || b.length < 81) return null;
  const v = view(b), u = (o) => v.getBigUint64(o, true);
  const quote = b.length >= 115 ? rdKey(b, 83) : SYSTEM;
  return {
    vTok: u(8), vSol: u(16), realTok: u(24), realSol: u(32), supply: u(40), complete: b[48] === 1, creator: rdKey(b, 49),
    mayhem: b[81] === 1, cashback: b[82] === 1, quoteMint: quote, holderReward: b.length >= 125 && b[124] === 1,
    get migrated() { return this.vTok === 0n && this.vSol === 0n && this.realTok === 0n && this.realSol === 0n; },
  };
}
export function parseGlobal(b) {
  if (!tagged(b, TAG.global)) return null;
  const v = view(b), u = (o) => v.getBigUint64(o, true);
  let o = 8 + 1 + 32 + 32;
  const out = { vTok: u(o), vSol: u(o + 8), realTok: u(o + 16), supply: u(o + 24), feeBps: Number(u(o + 32)) };
  o += 40 + 32 + 1 + 8;
  out.creatorBps = Number(u(o)); o += 8 + 32 * 7 + 64;
  out.createV2 = b[o] === 1; o += 1 + 64 + 1 + 32 * 7 + 1 + 32 * 8 + 8 + 8 + 32 + 1 + 8 + 32;
  out.holderReward = b[o] === 1;
  return out;
}
/** The fee schedule: [{ from (lamports of market cap), protocol, creator }] in bps, for SOL-paired coins. */
export function parseFeeConfig(b) {
  if (!b || b.length < 8 + 1 + 32 + 24 + 4) return null;
  const v = view(b); let o = 8 + 1 + 32 + 24;
  const n = v.getUint32(o, true); o += 4;
  const tiers = [];
  for (let i = 0; i < n && o + 40 <= b.length; i += 1, o += 40) {
    tiers.push({ from: v.getBigUint64(o, true) + (v.getBigUint64(o + 8, true) << 64n), protocol: Number(v.getBigUint64(o + 24, true)), creator: Number(v.getBigUint64(o + 32, true)) });
  }
  return tiers;
}
export function parsePool(b) {
  if (!tagged(b, TAG.pool) || b.length < 235) return null;
  const v = view(b);
  let virt = 0n;
  if (b.length >= 261) virt = v.getBigUint64(245, true) + (v.getBigInt64(253, true) << 64n);
  return { base: rdKey(b, 139), quote: rdKey(b, 171), virt };
}
/** The protocol and creator fee (bps) a trade pays at this curve's market cap. */
export function feesOf(curve, tiers, global) {
  if (!tiers?.length) return { protocol: global?.feeBps ?? 95, creator: global?.creatorBps ?? 5 };
  const cap = curve.vTok > 0n ? curve.vSol * SUPPLY / curve.vTok : 0n;
  let t = tiers[0];
  for (const x of tiers) if (cap >= x.from) t = x;
  return t;
}
const ceilDiv = (a, b) => (a + b - 1n) / b;
const feeOn = (amount, bps) => ceilDiv(amount * BigInt(bps), 10_000n);
/**
 * pump.fun charges a buyer who is not the coin's creator this much more (protocol side) in the coin's first moments, so
 * a dev buy in the create transaction of a coin whose creator is someone else pays it. Measured on mainnet 2026-12-13:
 * 225 bps instead of 125 on a brand-new coin; 125 on a live coin.
 */
export const FIRST_BUY_EXTRA_BPS = 100;
/** The fees a first buy by someone other than the creator pays. */
export const firstBuyFees = (fees) => ({ ...fees, protocol: fees.protocol + FIRST_BUY_EXTRA_BPS });
/** What `solIn` lamports buys, fees included (pump.fun's buy_exact_quote_in math). */
export function quoteBuy(curve, solIn, fees) {
  solIn = BigInt(solIn);
  const bps = BigInt(fees.protocol + fees.creator);
  if (solIn <= 1n || curve.vTok === 0n) return { out: 0n, fee: 0n, creator: 0n, protocol: 0n, net: 0n, last: false };
  let net = (solIn * 10_000n) / (10_000n + bps);
  const total = (x) => x + feeOn(x, fees.protocol) + feeOn(x, fees.creator);
  while (net > 0n && total(net) > solIn) net -= 1n;
  let out = net > 0n ? ((net - 1n) * curve.vTok) / (curve.vSol + net - 1n) : 0n;
  const last = out >= curve.realTok;
  if (last) out = curve.realTok;
  const protocol = feeOn(net, fees.protocol), creator = feeOn(net, fees.creator);
  return { out, fee: protocol + creator, protocol, creator, net, last, before: price(curve), after: Number(curve.vSol + net) / Number(curve.vTok - out) * 1e6 / 1e9 };
}
export function quoteSell(curve, amount, fees) {
  amount = BigInt(amount);
  if (curve.vTok === 0n) return { out: 0n, gross: 0n, fee: 0n, protocol: 0n, creator: 0n };
  const gross = (amount * curve.vSol) / (curve.vTok + amount);
  const protocol = feeOn(gross, fees.protocol), creator = feeOn(gross, fees.creator), fee = protocol + creator;
  return { out: gross > fee ? gross - fee : 0n, gross, fee, protocol, creator, before: price(curve), after: Number(curve.vSol - gross) / Number(curve.vTok + amount) * 1e6 / 1e9 };
}
/** SOL per whole token. */
export const price = (curve) => (curve.vTok > 0n ? Number(curve.vSol) / Number(curve.vTok) * 1e6 / 1e9 : 0);

/** A pump.fun TradeEvent out of an inner instruction's data (the program calls itself to log it). */
export function parseTrade(d) {
  if (!tagged(d, TAG.event) || !tagged(d, TAG.trade, 8) || d.length < 16 + 129) return null;
  const v = view(d), u = (o) => v.getBigUint64(o, true);
  let o = 16;
  const mint = rdKey(d, o); o += 32;
  const sol = u(o), tok = u(o + 8), isBuy = d[o + 16] === 1; o += 17;
  const user = rdKey(d, o); o += 32;
  const t = Number(v.getBigInt64(o, true)); o += 8;
  return { mint, sol, tok, isBuy, user, t, vSol: u(o), vTok: u(o + 8) };
}
export const isCreate = (d) => tagged(d, TAG.create);

const tradeKeys = async (mint, user) => {
  const curve = await curveAddress(mint);
  const [global, baseCurve, quoteCurve, baseUser, quoteUser, volume, feeConfig, events] = await Promise.all([
    globalAddress(), ataAddress(curve, mint), ataAddress(curve, WSOL, TOKEN), ataAddress(user, mint), ataAddress(user, WSOL, TOKEN),
    pda(PUMP, 'user_volume_accumulator', user), feeConfigAddress(), pda(PUMP, '__event_authority')]);
  const buyback = BUYBACK[Math.floor(Math.random() * BUYBACK.length)];
  return [r(global), r(mint), r(WSOL), r(TOKEN_2022), r(TOKEN), w(curve), w(baseCurve), w(quoteCurve), ws(user), w(baseUser), w(quoteUser), w(volume), r(feeConfig), w(buyback), r(SYSTEM), r(events), r(PUMP)];
};
export const pump = {
  /** The accounts pump.fun's create_v2 takes besides the mint and the user, in the order Launch expects them. */
  createKeys: async (mint) => {
    const curve = await curveAddress(mint);
    const [auth, baseCurve, global, params, solVault, state, events] = await Promise.all([
      pda(PUMP, 'mint-authority'), ataAddress(curve, mint), globalAddress(), pda(MAYHEM, 'global-params'), pda(MAYHEM, 'sol-vault'), pda(MAYHEM, 'mayhem-state', mint), pda(PUMP, '__event_authority')]);
    return [r(auth), w(curve), w(baseCurve), r(global), r(SYSTEM), r(TOKEN_2022), r(ATA_PROGRAM), w(MAYHEM), r(params), w(solVault), w(state), w(await ataAddress(solVault, mint)), r(events)];
  },
  buy: async ({ mint, user, solIn, minTokens }) => ({ programId: PUMP, keys: await tradeKeys(mint, user), data: [...TAG.buy, ...u64le(solIn), ...u64le(minTokens), 0] }),
  sell: async ({ mint, user, amount, minSol }) => ({ programId: PUMP, keys: await tradeKeys(mint, user), data: [...TAG.sell, ...u64le(amount), ...u64le(minSol)] }),
};

/* ============================================================== instructions */
const PUMP_SWEEP_CREATOR = [32, 246, 191, 52, 8, 201, 73, 186];
const PUMP_COLLECT_V2 = [207, 17, 138, 242, 4, 34, 19, 56];
const AMM_COLLECT = [160, 57, 89, 42, 181, 139, 43, 66];
const AMM_SWEEP_CREATOR = [32, 246, 191, 52, 8, 201, 73, 186];
const FEES_CREATE_SHARING = [195, 78, 86, 76, 111, 52, 251, 213];
const FEES_UPDATE_SHARES_V2 = [111, 251, 49, 6, 78, 78, 106, 18];
const PUMP_DISTRIBUTE_V2 = [255, 203, 19, 79, 244, 68, 8, 159];
const AMM_TO_PUMP_V2 = [1, 33, 78, 185, 33, 67, 44, 92];
const SHARING_TAG = [216, 74, 9, 0, 56, 140, 93, 75];
const MULTI_HOP = [43, 100, 73, 19, 233, 246, 111, 148];
/** One of pump.fun's buyback fee recipients, for the SOL side of a trade route (its wrapped SOL account). */
export const buybackWallet = () => BUYBACK[Math.floor(Math.random() * BUYBACK.length)];
export const AMM_GLOBAL_CONFIG = 'ADyA8hdefvWN2dbGGWFotbzWxrAvLW83WG6QCVXvJKqw';
export const creatorVaultAddress = (creator) => pda(PUMP, 'creator-vault', creator);
export const ammVaultAuthority = (creator) => pda(PUMP_AMM, 'creator_vault', creator);
export const poolAuthority = (mint) => pda(PUMP, 'pool-authority', mint);
export const sharingConfigAddress = (mint) => pda(PUMP_FEES, 'sharing-config', mint);
export const isDistribute = (d) => tagged(d, PUMP_DISTRIBUTE_V2);

/** A Pump Fees SharingConfig: { mint, admin, adminRevoked, active, shareholders: [{ address, bps }] }. */
export function parseSharingConfig(b) {
  if (!tagged(b, SHARING_TAG) || b.length < 80) return null;
  const v = view(b);
  const n = v.getUint32(76, true);
  const shareholders = [];
  for (let i = 0, o = 80; i < n && o + 34 <= b.length; i += 1, o += 34) shareholders.push({ address: rdKey(b, o), bps: v.getUint16(o + 32, true) });
  return { version: b[9], active: b[10] === 1, mint: rdKey(b, 11), admin: rdKey(b, 43), adminRevoked: b[75] === 1, shareholders };
}

const borshStr = (bytes) => [...u32le(bytes.length), ...bytes];
const feesEvents = () => pda(PUMP_FEES, '__event_authority');
const pumpEvents = () => pda(PUMP, '__event_authority');
const ammEvents = () => pda(PUMP_AMM, '__event_authority');

export const ix = {
  computeLimit: (units) => ({ programId: COMPUTE_BUDGET, keys: [], data: [2, ...u32le(units)] }),
  computePrice: (microLamports) => ({ programId: COMPUTE_BUDGET, keys: [], data: [3, ...u64le(microLamports)] }),
  /** An associated token account, made only if missing. */
  ataIdempotent: ({ payer, owner, mint, ata, tokenProgram = TOKEN_2022 }) => ({ programId: ATA_PROGRAM, keys: [ws(payer), w(ata), r(owner), r(mint), r(SYSTEM), r(tokenProgram)], data: [1] }),
  memo: (text) => ({ programId: MEMO, keys: [], data: [...utf8(text)] }),
  /** Token transfer_checked (Token-2022 by default; QQQx has no transfer hook program set). */
  transferChecked: ({ source, mint, dest, owner, amount, decimals, tokenProgram = TOKEN_2022 }) => ({
    programId: tokenProgram, keys: [w(source), r(mint), w(dest), rs(owner)], data: [12, ...u64le(amount), decimals],
  }),

  /**
   * pump.fun create_v2 (no mayhem, no cashback, default fees, no holder reward). `user` signs and pays; `creator` is the
   * coin's pump.fun creator, who is paid its creator fees (launches here name the coin's own fee wallet).
   */
  create: async ({ mint, user, creator = user, name, symbol, uri, unchecked = false, pair = null }) => {
    const n = textBytes(name, LIMIT.name, 'a name', { required: true }), s = textBytes(symbol, LIMIT.symbol, 'a ticker', { required: true }), u = textBytes(uri, LIMIT.uri, 'the metadata link', { required: true });
    // 37 bytes of text makes a 355-byte mint, which Token-2022 pads by two and pump.fun does not pay rent for
    if (!unchecked && n.length + s.length + u.length === 37) throw new Error('pump.fun cannot make a coin with that exact text. Change the name by one letter.');
    const k = await pump.createKeys(mint);
    return {
      programId: PUMP,
      keys: [ws(mint), k[0], k[1], k[2], k[3], ws(user), ...k.slice(4), r(PUMP),
        // paired with a pump coin (docs/instructions/CREATE_WITH_PUMP_COIN_QUOTE.md): its mint, the new curve's account for
        // it, its token program, quote control, its curve, and once it has migrated its pool and the pool's two vaults
        ...(pair ? [r(pair.mint), w(await ataAddress(await curveAddress(mint), pair.mint, pair.program)), r(pair.program), r(QUOTE_CONTROL), r(await curveAddress(pair.mint)),
          ...(pair.pool ? [r(pair.pool), r(pair.poolBase), r(pair.poolQuote)] : [])] : [])],
      data: [...TAG.create, ...borshStr(n), ...borshStr(s), ...borshStr(u), ...key(creator), ...new Array(11).fill(0)],
    };
  },
  /** pump.fun collect_creator_fee_v2: the creator vault's SOL to the creator (SOL-paired coins, no sharing config; permissionless). */
  collectCurve: async ({ creator, quote = SOL_QUOTE }) => {
    const vault = await creatorVaultAddress(creator);
    return {
      programId: PUMP,
      keys: [w(creator), w(await ataAddress(creator, quote.mint, quote.program)), w(vault), w(await ataAddress(vault, quote.mint, quote.program)), r(quote.mint), r(quote.program), r(ATA_PROGRAM), r(SYSTEM), r(await pumpEvents()), r(PUMP)],
      data: PUMP_COLLECT_V2,
    };
  },
  /** PumpSwap collect_coin_creator_fee: a graduated coin's creator fees (in its quote) to the creator's token account for it. */
  collectPool: async ({ creator, dest, quote = SOL_QUOTE }) => {
    const auth = await ammVaultAuthority(creator);
    return {
      programId: PUMP_AMM,
      keys: [r(quote.mint), r(quote.program), r(creator), r(auth), w(await ataAddress(auth, quote.mint, quote.program)), w(dest), r(await ammEvents()), r(PUMP_AMM)],
      data: AMM_COLLECT,
    };
  },
  /** Pump Fees create_fee_sharing_config: the coin's creator fees move to its sharing config, [creator 100%] to start. */
  createSharing: async ({ payer, mint }) => ({
    programId: PUMP_FEES,
    keys: [r(await feesEvents()), r(PUMP_FEES), ws(payer), r(await globalAddress()), r(mint), w(await sharingConfigAddress(mint)), r(SYSTEM), w(await curveAddress(mint)), r(PUMP), r(await pumpEvents()),
      r(PUMP_FEES), r(PUMP_FEES), r(PUMP_FEES)], // pool, amm program, amm event authority: none before graduation
    data: FEES_CREATE_SHARING,
  }),
  /** Pump Fees update_fee_shares_v2: the final shareholder list. Once only: pump.fun revokes the admin after it. */
  updateShares: async ({ authority, mint, current, shareholders, quote = SOL_QUOTE }) => {
    const sharing = await sharingConfigAddress(mint), vault = await creatorVaultAddress(sharing), amm = await ammVaultAuthority(sharing);
    const atas = quote.native ? [] : await Promise.all(current.map((a) => ataAddress(a, quote.mint, quote.program)));
    return {
      programId: PUMP_FEES,
      keys: [r(await feesEvents()), r(PUMP_FEES), ws(authority), r(await globalAddress()), r(mint), w(sharing), r(await curveAddress(mint)), w(vault), w(await ataAddress(vault, quote.mint, quote.program)), r(SYSTEM),
        r(PUMP), r(await pumpEvents()), r(PUMP_AMM), r(await ammEvents()), r(quote.mint), r(quote.program), r(ATA_PROGRAM), w(amm), w(await ataAddress(amm, quote.mint, quote.program)), ...current.map(w), ...atas.map(w)],
      data: [...FEES_UPDATE_SHARES_V2, ...u32le(shareholders.length), ...shareholders.flatMap((s) => [...key(s.address), ...u16le(s.bps)])],
    };
  },
  /** pump.fun distribute_creator_fees_v2: pay the coin's creator vault out to its shareholders (permissionless). */
  distribute: async ({ payer, mint, shareholders, quote = SOL_QUOTE }) => {
    const sharing = await sharingConfigAddress(mint), vault = await creatorVaultAddress(sharing);
    const atas = quote.native ? [] : await Promise.all(shareholders.map((a) => ataAddress(a, quote.mint, quote.program)));
    return {
      programId: PUMP,
      keys: [ws(payer), r(mint), r(await curveAddress(mint)), r(sharing), w(vault), r(SYSTEM), r(await pumpEvents()), r(PUMP), w(await ataAddress(vault, quote.mint, quote.program)), r(quote.mint), r(quote.program), r(ATA_PROGRAM), ...shareholders.map(w), ...atas.map(w)],
      data: [...PUMP_DISTRIBUTE_V2, quote.native ? 0 : 1], // a token quote: missing shareholder token accounts are made (payer pays)
    };
  },
  /** Wrapped SOL: fund an account (made first) and sync it; close it to unwrap. */
  solTransfer: (from, to, lamports) => ({ programId: SYSTEM, keys: [ws(from), w(to)], data: [2, 0, 0, 0, ...u64le(lamports)] }),
  syncNative: (account) => ({ programId: TOKEN, keys: [w(account)], data: [17] }),
  closeAccount: ({ account, dest, owner, tokenProgram = TOKEN }) => ({ programId: tokenProgram, keys: [w(account), w(dest), rs(owner)], data: [9] }),
  /**
   * PumpSwap multi_hop_swap (docs/instructions/MULTI_HOP_SWAP.md): exact in, one slippage check at the end.
   * hops: [{ base, quote, venue, baseVault, quoteVault }] in route order, each a PumpSwap pool or a bonding curve.
   */
  multiHop: async ({ user, inAccount, outAccount, buyback, hops, amountIn, minOut }) => ({
    programId: PUMP_AMM,
    keys: [ws(user), w(inAccount), w(outAccount), r(AMM_GLOBAL_CONFIG), r(await pda(PUMP_FEES, 'fee_config', PUMP_AMM)), w(await pda(PUMP_AMM, 'user_volume_accumulator', user)), w(buyback),
      r(TOKEN), r(TOKEN_2022), r(SYSTEM), r(await ammEvents()), r(PUMP_AMM), r(PUMP), r(await globalAddress()), r(await feeConfigAddress()), r(await pumpEvents()),
      ...hops.flatMap((h) => [r(h.base), r(h.quote), w(h.venue), w(h.baseVault), w(h.quoteVault)])],
    data: [...MULTI_HOP, ...u64le(amountIn), ...u64le(minOut)],
  }),
  /** PumpSwap transfer_creator_fees_to_pump_v2: a graduated coin's pool fees into its pump.fun creator vault (permissionless). */
  ammToPump: async ({ payer, mint }) => {
    const sharing = await sharingConfigAddress(mint), auth = await ammVaultAuthority(sharing), vault = await creatorVaultAddress(sharing);
    return {
      programId: PUMP_AMM,
      keys: [ws(payer), r(WSOL), r(TOKEN), r(SYSTEM), r(ATA_PROGRAM), r(sharing), w(auth), w(await ataAddress(auth, WSOL, TOKEN)), w(vault), w(await ataAddress(vault, WSOL, TOKEN)), r(await ammEvents()), r(PUMP_AMM)],
      data: AMM_TO_PUMP_V2,
    };
  },
};

/** pump.fun and PumpSwap's own fee sweeps (permissionless): v3/v2 trades leave the creator fee where the trade happened. */
export const sweep = {
  curve: async ({ payer, mint, creator, quote = SOL_QUOTE }) => {
    const curve = await curveAddress(mint), vault = await creatorVaultAddress(creator);
    return {
      programId: PUMP,
      keys: [ws(payer), r(await globalAddress()), r(mint), r(quote.mint), r(quote.program), r(ATA_PROGRAM), r(SYSTEM), w(curve), w(await ataAddress(curve, quote.mint, quote.program)), w(vault), w(await ataAddress(vault, quote.mint, quote.program)), r(await pda(PUMP, '__event_authority')), r(PUMP)],
      data: PUMP_SWEEP_CREATOR,
    };
  },
  pool: async ({ payer, pool, quoteVault, creator }) => {
    const auth = await ammVaultAuthority(creator);
    return {
      programId: PUMP_AMM,
      keys: [ws(payer), r(AMM_GLOBAL_CONFIG), w(pool), r(WSOL), r(TOKEN), w(quoteVault), r(auth), w(await ataAddress(auth, WSOL, TOKEN)), r(SYSTEM), r(ATA_PROGRAM), r(await pda(PUMP_AMM, '__event_authority')), r(PUMP_AMM)],
      data: AMM_SWEEP_CREATOR,
    };
  },
};

/** Failures as sentences. 60xx are pump.fun's. */
export const ERRORS = {
  6002: 'The price moved past your slippage limit. Try again.', 6003: 'The price moved past your slippage limit. Try again.', 6005: 'This coin has graduated from its curve.',
  6021: 'The curve does not have that many tokens left.', 6023: 'You do not hold that many tokens.', 6040: 'Not enough SOL for that, including rent.', 6041: 'Not enough SOL for that, including fees.',
  6042: 'The price moved past your slippage limit. Try again.', 6043: 'That name is too long.', 6044: 'That ticker is too long.', 6046: 'pump.fun has paused new coins.',
};

/** Base units from a typed decimal ("1.5" SOL -> 1500000000n). */
export function toBase(text, decimals) {
  const s = String(text ?? '').trim().replace(/,/g, '');
  if (!/^\d*(\.\d*)?$/.test(s) || s === '' || s === '.') return 0n;
  const [i, f = ''] = s.split('.');
  return BigInt(i || '0') * 10n ** BigInt(decimals) + BigInt((f + '0'.repeat(decimals)).slice(0, decimals) || '0');
}
export const fromBase = (units, decimals) => Number(units) / 10 ** decimals;

/** A program failure as a sentence. */
export function explain(err, logs = []) {
  const s = JSON.stringify(err ?? '') + ' ' + logs.join(' ');
  const m = s.match(/"Custom":(\d+)/) || s.match(/custom program error: 0x([0-9a-f]+)/i);
  if (m) { const n = m[0].includes('0x') ? parseInt(m[1], 16) : +m[1]; if (ERRORS[n]) return ERRORS[n]; }
  if (/insufficient (funds|lamports)/i.test(s)) return 'Not enough SOL for that, including fees.';
  if (/Blockhash not found|block height exceeded/i.test(s)) return 'That took too long to sign. Try again.';
  return '';
}
