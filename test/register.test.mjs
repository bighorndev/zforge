import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readRegistration, verifyRegistration, record } from '../src/register.js';
import { registerMessage } from '../src/payout.js';
import { base58 } from '../src/chain.js';
import { readCurve, coinStatus, creatorFees, tokenBalance } from '../src/coin.js';

const UA = 'u1snf9yr883aj2hm8pksp9aymnqdwzy42rpzuffevj35hhxeckays5pcpeq7vy2mtgzlcuc4mnh9443qnuyje0yx6h59angywka4v2ap6kchh2j96ezf9w0c0auyz3wwts2lx5gmk2sk9';

async function wallet() {
  const kp = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  return { address: base58(raw), sign: async (text) => new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, kp.privateKey, new TextEncoder().encode(text))) };
}

test('a signed registration is read and verified; a tampered one is not', async () => {
  const w = await wallet(), at = new Date().toISOString();
  const sig = await w.sign(registerMessage({ wallet: w.address, zcash: UA, at }));
  const reg = readRegistration({ wallet: w.address, zcash: UA, at, signature: base58(sig) });
  assert.equal(reg.zcash, UA);
  assert.equal(await verifyRegistration(reg), true);
  const other = await wallet();
  assert.equal(await verifyRegistration({ ...reg, wallet: other.address }), false);
  assert.equal(await verifyRegistration({ ...reg, message: reg.message.replace(UA.slice(-4), 'aaaa') }), false);
  const kept = record(reg, 5n);
  assert.equal(kept.signature, base58(sig));
  assert.equal(kept.heldRaw, '5');
});

test('registrations refuse transparent addresses, old signatures and bad wallets', async () => {
  const w = await wallet(), at = new Date().toISOString(), sig = base58(new Uint8Array(64).fill(1));
  assert.throws(() => readRegistration({ wallet: w.address, zcash: 't1LQ6evQMuBa9xf5WoWU4iFRGhbHvNd572R', at, signature: sig }));
  assert.throws(() => readRegistration({ wallet: w.address, zcash: UA, at: new Date(Date.now() - 11 * 60_000).toISOString(), signature: sig }), /ten minutes/);
  assert.throws(() => readRegistration({ wallet: 'nope', zcash: UA, at, signature: sig }), /Solana wallet/);
  assert.throws(() => readRegistration({ wallet: w.address, zcash: UA, at, signature: 'abc' }), /signature/);
});

test('coin reads: a missing mint is not live; a curve gives creator and progress; fees and balances add up', async () => {
  const MINT = 'D7ptQppaNSMreo4fPHZJoDYkm2csnh4f9KrEGoKspump';
  assert.equal((await coinStatus(MINT, { call: async () => ({ value: [null, null] }) })).live, false);
  const curve = new Uint8Array(81);
  const dv = new DataView(curve.buffer);
  dv.setBigUint64(24, 393_100_000_000_000n, true); // half the curve's tokens sold
  curve[48] = 0;
  const creator = await wallet();
  const { unbase58 } = await import('../src/chain.js');
  curve.set(unbase58(creator.address), 49);
  const b64 = (u) => Buffer.from(u).toString('base64');
  const mint = new Uint8Array(82); new DataView(mint.buffer).setBigUint64(36, 1_000_000_000_000_000n, true); mint[44] = 6;
  const st = await coinStatus(MINT, { call: async () => ({ value: [{ owner: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', data: [b64(mint)] }, { data: [b64(curve)] }] }) });
  assert.equal(st.live, true); assert.equal(st.creator, creator.address); assert.equal(st.complete, false);
  assert.ok(Math.abs(st.progress - 400 / 793.1) < 1e-9);
  assert.equal(readCurve(curve).creator, creator.address);
  const eight = (n) => { const u = new Uint8Array(8); new DataView(u.buffer).setBigUint64(0, n, true); return [b64(u)]; };
  const fees = await creatorFees(creator.address, { call: async () => ({ value: [{ lamports: 890_880 + 2_000_000 }, { lamports: 2_039_280, data: eight(3_000_000n) }] }) });
  assert.equal(fees.waitingLamports, 5_000_000n);
  let asked;
  const bal = await tokenBalance(creator.address, MINT, { call: async (m, p) => { asked = [m, p[0]]; return { value: [{ owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', data: eight(7n) }, { owner: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', data: eight(5n) }] }; } });
  assert.equal(bal, 12n);
  assert.equal(asked[0], 'getMultipleAccounts'); assert.equal(asked[1].length, 2);
  // an account at that address owned by anything but a token program counts for nothing
  assert.equal(await tokenBalance(creator.address, MINT, { call: async () => ({ value: [{ owner: '11111111111111111111111111111111', data: eight(9n) }, null] }) }), 0n);
});

test('a coin not on Solana yet is held by nobody', async () => {
  const bal = await tokenBalance('9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM', 'D7ptQppaNSMreo4fPHZJoDYkm2csnh4f9KrEGoKspump', { call: async () => ({ value: [null, null] }) });
  assert.equal(bal, 0n);
});
