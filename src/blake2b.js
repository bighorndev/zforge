// BLAKE2b (RFC 7693) with an output length and a 16-byte personalization, which Node's built-in blake2b512 lacks
// and Zcash's address encoding (ZIP-316 F4Jumble) needs. Plain JS with BigInt-free 32-bit halves, so it runs the
// same in the browser (the registration page checks addresses before anything is signed) and in the engine.

const IV = new Uint32Array([
  0xf3bcc908, 0x6a09e667, 0x84caa73b, 0xbb67ae85, 0xfe94f82b, 0x3c6ef372, 0x5f1d36f1, 0xa54ff53a,
  0xade682d1, 0x510e527f, 0x2b3e6c1f, 0x9b05688c, 0xfb41bd6b, 0x1f83d9ab, 0x137e2179, 0x5be0cd19,
]);
const SIGMA = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4], [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13], [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11], [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5], [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
];

// 64-bit words as [lo, hi] pairs in a Uint32Array: v[2i] low, v[2i+1] high
function add(v, a, b) {
  const lo = v[a] + v[b];
  let hi = v[a + 1] + v[b + 1];
  if (lo >= 0x100000000) hi++;
  v[a] = lo; v[a + 1] = hi;
}
function addM(v, a, m, i) {
  const lo = v[a] + m[i];
  let hi = v[a + 1] + m[i + 1];
  if (lo >= 0x100000000) hi++;
  v[a] = lo; v[a + 1] = hi;
}
function xorRot(v, a, b, n) {
  const xl = v[a] ^ v[b], xh = v[a + 1] ^ v[b + 1];
  if (n === 32) { v[a] = xh; v[a + 1] = xl; return; }
  if (n < 32) { v[a] = (xl >>> n) | (xh << (32 - n)); v[a + 1] = (xh >>> n) | (xl << (32 - n)); return; }
  n -= 32;
  v[a] = (xh >>> n) | (xl << (32 - n)); v[a + 1] = (xl >>> n) | (xh << (32 - n));
}
function G(v, m, a, b, c, d, x, y) {
  add(v, a, b); addM(v, a, m, x); xorRot(v, d, a, 32);
  add(v, c, d); xorRot(v, b, c, 24);
  add(v, a, b); addM(v, a, m, y); xorRot(v, d, a, 16);
  add(v, c, d); xorRot(v, b, c, 63);
}

function compress(h, block, t, last) {
  const v = new Uint32Array(32), m = new Uint32Array(32);
  v.set(h); v.set(IV, 16);
  v[24] ^= t; v[25] ^= t / 0x100000000;
  if (last) { v[28] = ~v[28]; v[29] = ~v[29]; }
  for (let i = 0; i < 32; i++) m[i] = block[i * 4] | (block[i * 4 + 1] << 8) | (block[i * 4 + 2] << 16) | (block[i * 4 + 3] << 24);
  for (let r = 0; r < 12; r++) {
    const s = SIGMA[r];
    G(v, m, 0, 8, 16, 24, s[0] * 2, s[1] * 2); G(v, m, 2, 10, 18, 26, s[2] * 2, s[3] * 2);
    G(v, m, 4, 12, 20, 28, s[4] * 2, s[5] * 2); G(v, m, 6, 14, 22, 30, s[6] * 2, s[7] * 2);
    G(v, m, 0, 10, 20, 30, s[8] * 2, s[9] * 2); G(v, m, 2, 12, 22, 24, s[10] * 2, s[11] * 2);
    G(v, m, 4, 14, 16, 26, s[12] * 2, s[13] * 2); G(v, m, 6, 8, 18, 28, s[14] * 2, s[15] * 2);
  }
  for (let i = 0; i < 16; i++) h[i] ^= v[i] ^ v[i + 16];
}

/** BLAKE2b of `data` (Uint8Array) with `outLen` bytes (1..64) and an optional 16-byte personalization. */
export function blake2b(data, outLen = 64, personal = null) {
  if (outLen < 1 || outLen > 64) throw new Error('BLAKE2b output is 1 to 64 bytes');
  const h = new Uint32Array(IV);
  h[0] ^= 0x01010000 ^ outLen; // depth 1, fanout 1, no key
  if (personal) {
    if (personal.length !== 16) throw new Error('BLAKE2b personalization is 16 bytes');
    const p = (i) => personal[i] | (personal[i + 1] << 8) | (personal[i + 2] << 16) | (personal[i + 3] << 24);
    h[12] ^= p(0); h[13] ^= p(4); h[14] ^= p(8); h[15] ^= p(12);
  }
  const block = new Uint8Array(128);
  let t = 0, i = 0;
  while (data.length - i > 128) {
    block.set(data.subarray(i, i + 128));
    t += 128; i += 128;
    compress(h, block, t, false);
  }
  block.fill(0);
  block.set(data.subarray(i));
  t += data.length - i;
  compress(h, block, t, true);
  const out = new Uint8Array(outLen);
  for (let k = 0; k < outLen; k++) out[k] = h[k >> 2] >>> (8 * (k & 3));
  return out;
}
