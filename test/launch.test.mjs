import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkLaunch, forgeOf, launchIxs, launchCost, metadataImage } from '../src/launch.js';
import { curvesOf, PUMP } from '../src/coin.js';
import { key, base58, isAddress } from '../src/chain.js';

const FORGE = '4JhyjvAuLDXW2sLFviPaw11c2F1wrKz1nkb33bKpGxhS';
const MINT = 'D7ptQppaNSMreo4fPHZJoDYkm2csnh4f9KrEGoKspump';
const USER = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
const OTHER = 'So11111111111111111111111111111111111111112';
const b64 = (u8) => Buffer.from(u8).toString('base64');

/** A pump.fun bonding curve account with `creator`, `realToken` left to sell and `complete`. */
function curveBytes(creator, { realToken = 700_000_000_000_000n, complete = false } = {}) {
  const b = new Uint8Array(81), v = new DataView(b.buffer);
  v.setBigUint64(24, realToken, true);
  v.setBigUint64(40, 1_000_000_000_000_000n, true);
  b[48] = complete ? 1 : 0;
  b.set(key(creator), 49);
  return b;
}
const mintBytes = () => { const b = new Uint8Array(82), v = new DataView(b.buffer); v.setBigUint64(36, 1_000_000_000_000_000n, true); b[44] = 6; return b; };

/** A fake Solana: the mint and its curve exist when `live`, and the mint carries pump.fun metadata. */
function chain({ live = true, creator = FORGE } = {}) {
  return async (method, params) => {
    if (method === 'getMultipleAccounts') {
      const [keys] = params;
      return { value: keys.map((k, i) => (!live ? null : { owner: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', lamports: 1, data: [b64(i === 0 ? mintBytes() : curveBytes(creator)), 'base64'] })) };
    }
    if (method === 'getAccountInfo') {
      return { value: { data: { parsed: { info: { extensions: [{ extension: 'tokenMetadata', state: { name: 'Forge Dog', symbol: 'FDOG', uri: 'https://ardrive.net/meta123' } }] } } } } };
    }
    throw new Error(`unexpected ${method}`);
  };
}
const fetcher = async (url) => ({ ok: true, text: async () => JSON.stringify({ image: url.endsWith('meta123') ? 'https://ardrive.net/img456' : 'https://evil.example/x.png' }) });

test('a coin whose pump.fun creator is the forge is listed with its metadata and picture', async () => {
  const coin = await checkLaunch(MINT, FORGE, { call: chain(), fetcher, now: Date.parse('2026-12-23T12:00:00Z') });
  assert.equal(coin.mint, MINT);
  assert.equal(coin.creator, FORGE);
  assert.equal(coin.name, 'Forge Dog');
  assert.equal(coin.symbol, 'FDOG');
  assert.equal(coin.image, 'https://ardrive.net/img456');
  assert.equal(coin.listedAt, '2026-12-23T12:00:00.000Z');
});

test('a coin with another creator, or not on Solana yet, is refused', async () => {
  await assert.rejects(checkLaunch(MINT, FORGE, { call: chain({ creator: OTHER }), fetcher }), /creator is not the forge/);
  await assert.rejects(checkLaunch(MINT, FORGE, { call: chain({ live: false }), fetcher }), /not on Solana yet/);
  await assert.rejects(checkLaunch('not-a-mint', FORGE, { call: chain(), fetcher }), /not a coin address/);
  await assert.rejects(checkLaunch(MINT, FORGE, { ca: MINT, call: chain(), fetcher }), /\$ZFORGE itself/);
});

test('a metadata picture is only read from known storage hosts', async () => {
  assert.equal(await metadataImage('https://ardrive.net/meta123', { fetcher }), 'https://ardrive.net/img456');
  assert.equal(await metadataImage('https://ardrive.net/other', { fetcher }), ''); // its picture points elsewhere
  assert.equal(await metadataImage('https://evil.example/meta.json', { fetcher }), '');
  assert.equal(await metadataImage('http://ardrive.net/meta123', { fetcher }), '');
});

test('the forge is the config address when set, else the creator of $ZFORGE', async () => {
  assert.equal(await forgeOf({ forge: USER, ca: MINT, call: chain({ creator: OTHER }) }), USER);
  assert.equal(await forgeOf({ ca: MINT, call: chain() }), FORGE);
  await assert.rejects(forgeOf({ ca: MINT, call: chain({ live: false }) }), /not on Solana yet/);
  await assert.rejects(forgeOf({}), /no forge yet/);
});

test('the launch names the forge as creator while the launcher signs and pays', async () => {
  const mint = base58(crypto.getRandomValues(new Uint8Array(32)));
  const [create, ...rest] = await launchIxs({ mint, user: USER, forge: FORGE, name: 'Forge Dog', symbol: 'FDOG', uri: 'https://ardrive.net/meta123' });
  assert.equal(rest.length, 0);
  assert.equal(create.programId, PUMP);
  const data = Uint8Array.from(create.data), forgeKey = key(FORGE);
  const at = data.findIndex((_, i) => forgeKey.every((b, j) => data[i + j] === b));
  assert.ok(at > 8, 'the forge is in the create arguments');
  const signers = create.keys.filter((k) => k.isSigner).map((k) => k.pubkey);
  assert.deepEqual(signers.sort(), [mint, USER].sort());
  assert.ok(!signers.includes(FORGE), 'the forge never signs');
  await assert.rejects(launchIxs({ mint, user: USER, forge: '', name: 'A', symbol: 'A', uri: 'https://ardrive.net/x' }), /no forge/);
  assert.ok(launchCost(1) > 1 && launchCost(0) < 0.01);
});

test('many curves are read in one call', async () => {
  let calls = 0;
  const call = async (method, [keys]) => { calls += 1; return { value: keys.map((_, i) => (i === 1 ? null : { data: [b64(curveBytes(FORGE, { realToken: i === 2 ? 0n : 396_550_000_000_000n, complete: i === 2 })), 'base64'] })) }; };
  const a = base58(crypto.getRandomValues(new Uint8Array(32))), b = base58(crypto.getRandomValues(new Uint8Array(32))), c = base58(crypto.getRandomValues(new Uint8Array(32)));
  assert.ok([a, b, c].every(isAddress));
  const out = await curvesOf([a, b, c, a], { call });
  assert.equal(calls, 1);
  assert.equal(out[a].creator, FORGE);
  assert.ok(Math.abs(out[a].progress - 0.5) < 1e-9);
  assert.equal(out[b], undefined);
  assert.equal(out[c].complete, true);
  assert.equal(out[c].progress, 1);
});
