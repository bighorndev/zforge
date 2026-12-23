// A new coin's address key, for browsers whose Web Crypto has no Ed25519 (older phones and wallet browsers).
// It signs one launch transaction and is thrown away; it holds nothing and controls nothing afterwards.
const P = 2n ** 255n - 19n, N = 2n ** 252n + 27742317777372353535851937790883648493n;
const mod = (a, m = P) => { const r = a % m; return r >= 0n ? r : r + m; };
const pow = (b, e) => { let r = 1n; b = mod(b); while (e > 0n) { if (e & 1n) r = mod(r * b); b = mod(b * b); e >>= 1n; } return r; };
const inv = (a) => pow(a, P - 2n);
const D = mod(-121665n * inv(121666n));
const GX = 15112221349535400772501151409588531511454012693041857206046113283949847762202n, GY = mod(4n * inv(5n));
const G = [GX, GY, 1n, mod(GX * GY)];
function add([x1, y1, z1, t1], [x2, y2, z2, t2]) {
  const a = mod((y1 - x1) * (y2 - x2)), b = mod((y1 + x1) * (y2 + x2)), c = mod(2n * t1 * t2 * D), d = mod(2n * z1 * z2);
  const e = b - a, f = d - c, g = d + c, h = b + a;
  return [mod(e * f), mod(g * h), mod(f * g), mod(e * h)];
}
function mul(k) { let r = [0n, 1n, 1n, 0n], q = G; while (k > 0n) { if (k & 1n) r = add(r, q); q = add(q, q); k >>= 1n; } return r; }
const le = (n) => { const u = new Uint8Array(32); for (let i = 0; i < 32; i += 1) { u[i] = Number(n & 255n); n >>= 8n; } return u; };
const num = (u) => { let n = 0n; for (let i = u.length - 1; i >= 0; i -= 1) n = (n << 8n) | BigInt(u[i]); return n; };
function enc([x, y, z]) { const i = inv(z), u = le(mod(y * i)); if (mod(x * i) & 1n) u[31] |= 128; return u; }
const sha = async (...parts) => { const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; } return new Uint8Array(await crypto.subtle.digest('SHA-512', all)); };

/** { publicKey: Uint8Array(32), sign(message) -> Uint8Array(64) } from fresh randomness (or a given seed, for tests). */
export async function newKey(seed = crypto.getRandomValues(new Uint8Array(32))) {
  const h = await sha(seed), a = h.slice(0, 32); a[0] &= 248; a[31] &= 127; a[31] |= 64;
  const s = num(a), prefix = h.slice(32), publicKey = enc(mul(s));
  return {
    publicKey,
    async sign(message) {
      const r = mod(num(await sha(prefix, message)), N), R = enc(mul(r));
      const k = mod(num(await sha(R, publicKey, message)), N);
      const out = new Uint8Array(64); out.set(R); out.set(le(mod(r + k * s, N)), 32); return out;
    },
  };
}
