// Simulates a mining-room launch on mainnet against pump.fun's live programs, built by the same code the page uses
// (src/launch.js). Nothing is sent: simulateTransaction with sigVerify off accepts any signer, so a large public wallet
// plays the launcher. The forge is the real one: whoever created $ZFORGE.
//   node scripts/sim-launch.mjs
import * as c from '../src/chain.js';
import { rpc } from '../src/coin.js';
import { CA, FORGE } from '../web/js/config.js';
import { PUMP_TABLE, forgeOf, pumpTerms, quoteDevBuy, launchIxs } from '../src/launch.js';

const RICH = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'; // a large exchange wallet (system account)
const URI = 'https://ardrive.net/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const b64 = (u8) => Buffer.from(u8).toString('base64');
const read = async (list) => (await rpc('getMultipleAccounts', [list, { encoding: 'base64', commitment: 'confirmed' }])).value.map((a) => (a ? Uint8Array.from(Buffer.from(a.data[0], 'base64')) : null));
const unsigned = (msg) => Uint8Array.from([msg.signers.length, ...new Uint8Array(64 * msg.signers.length), ...msg.bytes]);
let fails = 0;
const bad = (why) => { console.log(`  FAIL ${why}`); fails += 1; };

const forge = await forgeOf({ forge: FORGE, ca: CA });
console.log(`forge (creator of every coin launched here): ${forge}`);
const [g, f, tbl] = await read([await c.globalAddress(), await c.feeConfigAddress(), PUMP_TABLE]);
const terms = pumpTerms(g, f);
const table = { key: PUMP_TABLE, addresses: c.parseLookupTable(tbl) };
console.log(`pump.fun lookup table: ${table.addresses.length} addresses`);

for (const [name, symbol, dev] of [['Forge Test', 'FTEST', 1_000_000_000n], ['A Thirty Two Character Coin Name', 'TENCHARSXX', 500_000_000n], ['No Dev Buy', 'NODEV', 0n]]) {
  const mint = c.base58(crypto.getRandomValues(new Uint8Array(32))), user = RICH;
  const quote = quoteDevBuy(terms, dev);
  const ixs = [c.ix.computeLimit(360_000), c.ix.computePrice(50_000), ...(await launchIxs({ mint, user, forge, name, symbol, uri: URI, solIn: dev, quote }))];
  const { value } = await rpc('getLatestBlockhash', [{ commitment: 'confirmed' }]);
  const legacy = unsigned(c.compileMessage({ payer: user, instructions: ixs, blockhash: value.blockhash }));
  const v0 = unsigned(c.compileMessageV0({ payer: user, instructions: ixs, blockhash: value.blockhash, table }));
  const raw = legacy.length <= 1232 ? legacy : v0;
  const curve = await c.curveAddress(mint), ata = await c.ataAddress(user, mint);
  const sim = await rpc('simulateTransaction', [b64(raw), { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed', accounts: { encoding: 'base64', addresses: [curve, ata] } }]);
  const v = sim.value;
  console.log(`\n${v.err || raw.length > 1232 ? 'FAIL' : 'ok  '} "${name}" / ${symbol}${dev ? ` + ${Number(dev) / 1e9} SOL dev buy` : ''}: ${raw === legacy ? 'legacy' : 'v0'} ${raw.length} bytes (legacy ${legacy.length}, v0 ${v0.length}), ${v.unitsConsumed} CU${v.err ? ' ' + JSON.stringify(v.err) : ''}`);
  if (v.err || raw.length > 1232) { fails += 1; console.log((v.logs || []).slice(-12).join('\n')); continue; }
  const cv = c.parseCurve(Uint8Array.from(Buffer.from(v.accounts[0].data[0], 'base64')));
  if (cv?.creator === forge) console.log(`  the curve's creator is the forge ${forge.slice(0, 6)}…`); else bad(`curve creator ${cv?.creator} is not the forge`);
  if (dev) {
    const acct = v.accounts[1] && Buffer.from(v.accounts[1].data[0], 'base64');
    const got = acct && acct.length >= 72 ? acct.readBigUInt64LE(64) : 0n;
    if (got === quote.tokens) console.log(`  the dev buy got exactly the quote: ${Number(got) / 1e6} tokens, ${quote.pct.toFixed(2)}% of supply`); else bad(`dev buy got ${got}, quoted ${quote.tokens}`);
  }
}
console.log(fails ? `\n${fails} FAILED` : '\nall launch simulations passed');
process.exit(fails ? 1 : 0);
