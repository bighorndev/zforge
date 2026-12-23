// The mining room dashboard (/room). The room itself is painted by roomkit.js, the same as the homepage's look into
// it. On top of that, the things a holder uses: the coin read live from Solana (mint, curve, creator fees waiting,
// the budget they fill), the Zcash network and one machine's day, a wallet's holding and its share of the mining,
// and registering a shielded payout address by signing with the Solana wallet. Signing moves nothing.
import { $, $$, esc, chrome, short } from './ui.js';
import { cards } from './fx.js';
import { CA, X } from './config.js';
import { S, startRoom, nf, zecT, usdT, rateT, dl, ago, getJSON } from './roomkit.js';
import { machineDay, machineMonth, budget, MACHINE, SPLIT } from '../lib/forge.js';
import { coinStatus, creatorFees, tokenBalance } from '../lib/coin.js';
import { payoutAddress } from '../lib/zaddr.js';
import { registerMessage, MIN_TOKENS, TOKEN_UNIT } from '../lib/payout.js';
import { base58, isAddress } from '../lib/chain.js';

chrome();
cards();
$$('[data-x-head]').forEach((el) => { el.hidden = !X; });
// links from before the clean paths
if (location.hash === '#register') history.replaceState(null, '', '/room');

const ICON = {
  ok: '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.4 5 8.8l4.6-5.6"/></svg>',
  no: '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3.5 3.5l5 5M8.5 3.5l-5 5"/></svg>',
  maybe: '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 3v3.6M6 8.9v.1"/></svg>',
};
const badge = (el, kind, text) => { el.hidden = !text; el.className = `v-badge ${kind}`; el.textContent = text || ''; };
const verdict = (el, ok, title, sub, rows) => {
  el.hidden = false;
  el.innerHTML = `<div class="v-head"><div><div class="v-name">${esc(title)}</div><div class="v-sub">${esc(sub)}</div></div><span class="v-badge ${ok ? 'ok' : 'no'}">${ok ? 'Done' : 'Refused'}</span></div><ul class="v-rows">${rows.map(([k, b, s]) => `<li><span class="mk ${k}">${ICON[k]}</span><div><b>${esc(b)}</b><small>${esc(s)}</small></div><span></span></li>`).join('')}</ul>`;
};
const solscan = (kind, a) => `<a href="https://solscan.io/${kind}/${esc(a)}" target="_blank" rel="noopener">${esc(short(a, 5))}</a>`;

/* ---------- the coin on Solana ---------- */
let coin = null, fees = null;
async function readCoin() {
  if (!CA) { coin = { unset: true }; paintCoin(); return; }
  try { coin = await coinStatus(CA); } catch (e) { coin = { error: e.message }; }
  if (coin.creator) { try { fees = await creatorFees(coin.creator); } catch { /* keep the last read */ } }
  paintCoin(); paintShare();
}
const supplyRaw = () => (coin?.supplyRaw ? BigInt(coin.supplyRaw) : 1_000_000_000n * TOKEN_UNIT); // pump.fun coins: 1B, 6 decimals

function paintCoin() {
  const rows = [['Contract', CA ? solscan('token', CA) : 'not set yet']];
  if (!coin) badge($('#coinBadge'), 'maybe', 'Reading');
  else if (coin.unset) badge($('#coinBadge'), 'maybe', 'No coin yet');
  else if (coin.error) { badge($('#coinBadge'), 'no', 'Not answering'); rows.push(['Solana', 'not answering, retrying']); }
  else if (!coin.live) { badge($('#coinBadge'), 'maybe', 'Not launched'); rows.push(['On Solana', 'not yet']); }
  else {
    badge($('#coinBadge'), 'ok', coin.complete ? 'On PumpSwap' : 'On its curve');
    rows.push(['Trading on', coin.complete ? 'PumpSwap' : 'pump.fun curve']);
    rows.push(['Supply', `${nf(Number(supplyRaw()) / 1e6, 0)}`]);
    if (coin.creator) rows.push(['Creator', solscan('account', coin.creator)]);
  }
  const waitSol = fees ? Number(fees.waitingLamports) / 1e9 : 0;
  rows.push(['Creator fees waiting', fees ? `${nf(waitSol, 4)} SOL · ${usdT(waitSol * S.price.sol)}` : coin?.live ? '–' : 'none yet']);
  $('#coinKv').innerHTML = dl(rows);
  // the curve
  const prog = coin?.live ? (coin.complete ? 1 : coin.progress ?? 0) : 0;
  $('#curvePct').textContent = coin?.live ? (coin.complete ? 'Graduated' : `${nf(prog * 100, 1)}%`) : '–';
  $('#curveFill').style.width = `${prog * 100}%`;
  $('#curveBar').setAttribute('aria-valuenow', String(Math.round(prog * 100)));
  // the budget: what the books say was raised, plus the fees waiting at today's SOL price
  const b = S.room?.budget || budget();
  const raised = Number(S.room?.books?.totals?.raisedCents || 0) / 100;
  const have = raised + waitSol * (S.price.sol || 0), pct = b.totalUsd ? Math.min(1, have / b.totalUsd) : 0;
  $('#fundPct').textContent = `${nf(pct * 100, 1)}%`;
  $('#fundFill').style.width = `${pct * 100}%`;
  $('#fundBar').setAttribute('aria-valuenow', String(Math.round(pct * 100)));
  $('#fundHave').textContent = `${usdT(have)} of ${usdT(b.totalUsd)}`;
  $('#fundLeft').textContent = have >= b.totalUsd ? 'Funded' : `${usdT(b.totalUsd - have)} to go`;
  $('#coinNote').textContent = coin?.at ? `Read from Solana in your browser ${ago(coin.at)}: the mint, its pump.fun curve and the creator fees waiting to be claimed.` : 'Read from Solana in your browser: the mint, its pump.fun curve and the creator fees waiting to be claimed.';
}

/* ---------- the Zcash network, and one machine on it ---------- */
const month = () => (S.net ? machineMonth(machineDay({ network: S.net, priceUsd: S.price.zec })) : null);
function paintNet() {
  const net = S.net;
  if (!net) return;
  $('#netBadge').hidden = false;
  $('#nRate').innerHTML = rateT(net.hashrate);
  const d = machineDay({ network: net, priceUsd: S.price.zec }), m = machineMonth(d);
  $('#netKv').innerHTML = dl([
    ['Block', nf(net.height, 0)],
    ['Blocks a day', nf(net.blocksPerDay, 0)],
    ['Paid to miners a block', `${zecT(Number(net.rewardZat) / 1e8)} ZEC`],
    ['ZEC', `${usdT(S.price.zec)}${S.price.live ? '' : ', last known'}`],
    [`One Z15 Pro a day`, `${zecT(d.zec)} ZEC · ${usdT(d.usd)}`],
    ['Its power a day', `${usdT(d.powerUsd)}`],
    ['A month to holders', `${zecT(m.holders)} ZEC · ${usdT(m.holders * S.price.zec)}`],
  ]);
  $('#netNote').textContent = `${nf(MACHINE.hashrate / 1000, 0)} KSol/s at ${nf(MACHINE.watts, 0)} W and 97% uptime, after the pool's 1% and 7.5¢ a kWh. Holders get ${SPLIT.holdersBps / 100}% of what is left. A single machine's month swings with the pool's luck.`;
}

/* ---------- a wallet: its holding, its share, its registration ---------- */
let who = null, holding = null, reg = null;
async function lookUp(address) {
  who = address; holding = null; reg = null;
  paintShare(); paintSign();
  const [h, r] = await Promise.allSettled([tokenBalance(address, CA), getJSON(`/api/register?wallet=${encodeURIComponent(address)}`, 8000)]);
  if (who !== address) return; // another lookup started meanwhile
  holding = h.status === 'fulfilled' ? { raw: h.value } : { error: 'Solana did not answer. Try again.' };
  reg = r.status === 'fulfilled' ? r.value : { unknown: true };
  paintShare(); paintSign();
}
function paintShare() {
  const list = $('#shareList');
  if (!who) {
    badge($('#shareBadge'), '', '');
    list.innerHTML = [['Wallet', '–'], ['Holds', '–'], ['Share of supply', '–'], ['A month, estimated', '–'], ['Payout address', '–']].map(([k, v]) => `<li><span class="what">${k}</span><span class="val small-val">${v}</span></li>`).join('');
    return;
  }
  const raw = holding?.raw ?? null, share = raw != null ? Number(raw) / Number(supplyRaw()) : null;
  const qualifies = raw != null && raw >= MIN_TOKENS * TOKEN_UNIT;
  const m = month(), est = m && share != null ? m.holders * share : null;
  if (holding?.error) badge($('#shareBadge'), 'no', 'Not read');
  else if (raw == null) badge($('#shareBadge'), 'maybe', 'Reading');
  else badge($('#shareBadge'), qualifies ? 'ok' : 'maybe', qualifies ? 'Qualifies' : raw > 0n ? 'Under the minimum' : 'Holds none');
  const regText = reg == null ? 'reading…' : reg.unknown ? 'could not check' : reg.registered ? `registered ${ago(Date.parse(reg.at))}` : 'not registered';
  list.innerHTML = [
    ['Wallet', `<span class="mono">${esc(short(who, 6))}</span>${wallet?.address === who ? ' <span class="muted">yours</span>' : ''}`],
    ['Holds', raw == null ? (holding?.error ? 'not read' : '…') : `${nf(Number(raw) / 1e6, 0)}<small>ZFORGE</small>`],
    ['Share of supply', share == null ? '–' : share === 0 ? '0%' : `${share < 0.0001 ? '<0.01' : nf(share * 100, 3)}%`],
    ['A month, estimated', est == null ? '–' : qualifies ? `${zecT(est)}<small>ZEC · ${usdT(est * S.price.zec)}</small>` : `0<small>ZEC, the minimum is ${nf(Number(MIN_TOKENS), 0)}</small>`],
    ['Payout address', esc(regText)],
  ].map(([k, v], i) => `<li><span class="what">${k}</span><span class="val ${i === 3 ? 'num' : 'small-val'}">${v}</span></li>`).join('');
}
$('#wForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const a = $('#wInput').value.trim();
  if (!isAddress(a)) { who = null; paintShare(); badge($('#shareBadge'), 'no', 'Not a Solana address'); return; }
  lookUp(a);
});

/* ---------- connecting a Solana wallet ---------- */
const WALLETS = [
  { name: 'Phantom', get: () => (window.phantom?.solana?.isPhantom ? window.phantom.solana : null), open: (u) => `https://phantom.app/ul/browse/${encodeURIComponent(u)}?ref=${encodeURIComponent(location.origin)}`, site: 'https://phantom.com' },
  { name: 'Solflare', get: () => (window.solflare?.isSolflare ? window.solflare : null), open: (u) => `https://solflare.com/ul/v1/browse/${encodeURIComponent(u)}?ref=${encodeURIComponent(location.origin)}`, site: 'https://solflare.com' },
  { name: 'Backpack', get: () => (window.backpack?.isBackpack ? window.backpack : null), site: 'https://backpack.app' },
];
let wallet = null;
const menu = $('#wMenu'), wbtn = $('#walletBtn');
const closeMenu = () => { menu.hidden = true; wbtn.setAttribute('aria-expanded', 'false'); };
function openMenu(html) {
  menu.innerHTML = html; menu.hidden = false; wbtn.setAttribute('aria-expanded', 'true');
  menu.querySelector('button, a')?.focus();
}
function paintWallet() {
  wbtn.classList.toggle('is-on', !!wallet);
  $('#walletLabel').textContent = wallet ? short(wallet.address, 4) : 'Connect wallet';
  $('#wConnect').textContent = wallet ? `Use ${short(wallet.address, 4)}` : 'Connect your wallet';
}
async function connect(w) {
  closeMenu();
  const p = w.get();
  if (!p) return;
  try { await p.connect(); } catch { badge($('#shareBadge'), 'no', 'Not connected'); return; }
  const address = p.publicKey?.toString();
  if (!isAddress(address)) return;
  wallet = { provider: p, address, name: w.name };
  p.on?.('disconnect', () => { wallet = null; paintWallet(); paintSign(); });
  p.on?.('accountChanged', (pk) => { if (pk) { wallet.address = pk.toString(); paintWallet(); lookUp(wallet.address); } });
  paintWallet();
  $('#wInput').value = address;
  lookUp(address);
}
function chooseWallet() {
  if (wallet) {
    openMenu(`<p>${esc(wallet.name)} · <span class="mono">${esc(short(wallet.address, 6))}</span></p><button type="button" role="menuitem" data-act="copy">Copy address</button><button type="button" role="menuitem" data-act="off">Disconnect</button>`);
    return;
  }
  const found = WALLETS.filter((w) => w.get());
  if (found.length === 1) { connect(found[0]); return; }
  if (found.length) { openMenu(`<p>Choose a wallet</p>${found.map((w) => `<button type="button" role="menuitem" data-w="${w.name}">${w.name}</button>`).join('')}`); return; }
  const phone = matchMedia('(pointer: coarse)').matches;
  openMenu(phone
    ? `<p>Open this page in your wallet's browser to connect.</p>${WALLETS.filter((w) => w.open).map((w) => `<a role="menuitem" href="${esc(w.open(location.href))}">Open in ${w.name}</a>`).join('')}<button type="button" role="menuitem" data-act="paste">Paste an address instead</button>`
    : `<p>No Solana wallet found in this browser.</p>${WALLETS.map((w) => `<a role="menuitem" href="${w.site}" target="_blank" rel="noopener">Get ${w.name}</a>`).join('')}<button type="button" role="menuitem" data-act="paste">Paste an address instead</button>`);
}
wbtn.addEventListener('click', (e) => { e.stopPropagation(); if (!menu.hidden) closeMenu(); else chooseWallet(); });
$('#wConnect').addEventListener('click', (e) => { e.stopPropagation(); if (wallet) { $('#wInput').value = wallet.address; lookUp(wallet.address); } else { scrollTo({ top: 0, behavior: 'smooth' }); chooseWallet(); } });
menu.addEventListener('click', async (e) => {
  e.stopPropagation();
  const b = e.target.closest('[data-w], [data-act]');
  if (!b) return;
  if (b.dataset.w) { connect(WALLETS.find((w) => w.name === b.dataset.w)); return; }
  const act = b.dataset.act;
  closeMenu();
  if (act === 'copy') { try { await navigator.clipboard.writeText(wallet.address); } catch { /* the address shows in the field below */ } }
  if (act === 'off') { try { await wallet.provider.disconnect?.(); } catch { /* gone either way */ } wallet = null; paintWallet(); paintSign(); }
  if (act === 'paste') { $('#sharePanel').scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => $('#wInput').focus(), 400); }
});
document.addEventListener('click', (e) => { if (!menu.hidden && !menu.contains(e.target)) closeMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { closeMenu(); wbtn.focus(); } });
// a wallet that already trusts this site connects without a prompt
for (const w of WALLETS) {
  const p = w.get();
  if (p?.connect) { p.connect({ onlyIfTrusted: true }).then(() => { if (!wallet && isAddress(p.publicKey?.toString())) connect(w); }).catch(() => {}); break; }
}

/* ---------- the payout address, and registering it ---------- */
const SAMPLE_UA = 'u1snf9yr883aj2hm8pksp9aymnqdwzy42rpzuffevj35hhxeckays5pcpeq7vy2mtgzlcuc4mnh9443qnuyje0yx6h59angywka4v2ap6kchh2j96ezf9w0c0auyz3wwts2lx5gmk2sk9'; // a ZIP-316 test vector, not anyone's wallet
const SAMPLE_T = 't1LQ6evQMuBa9xf5WoWU4iFRGhbHvNd572R';
let zaddr = null;
function checkZ(value) {
  const v = $('#zVerdict');
  v.hidden = false;
  let ok, rows;
  try {
    zaddr = payoutAddress(value);
    ok = true;
    rows = [['ok', 'A shielded mainnet address', `${zaddr.kind === 'unified' ? 'Unified' : 'Sapling'} address, pools: ${zaddr.pools.join(' and ')}.`], ['ok', 'Payouts can go here', 'Holder rounds pay shielded ZEC to this address and nothing else.']];
  } catch (e) {
    zaddr = null; ok = false;
    rows = [['no', 'Not a payout address', e.message]];
  }
  v.innerHTML = `<div class="v-head"><div><div class="v-name">${ok ? 'Ready for payouts' : 'Not this one'}</div><div class="v-sub">${esc(short(String(value).trim(), 10))}</div></div><span class="v-badge ${ok ? 'ok' : 'no'}">${ok ? 'Shielded' : 'Refused'}</span></div><ul class="v-rows">${rows.map(([k, b, s]) => `<li><span class="mk ${k}">${ICON[k]}</span><div><b>${esc(b)}</b><small>${esc(s)}</small></div><span></span></li>`).join('')}</ul>`;
  $('#regVerdict').hidden = true;
  paintSign();
}
function paintSign() {
  const btn = $('#signBtn');
  btn.disabled = !(wallet && zaddr);
  $('#regState').textContent = !wallet ? 'Connect your wallet to sign.' : !zaddr ? 'Check a shielded address first.' : `Signs as ${short(wallet.address, 4)} in ${wallet.name}.`;
  $('#zMsg').textContent = registerMessage({ wallet: wallet?.address || 'your Solana wallet', zcash: zaddr?.address || 'u1…', at: 'when you sign' });
  const mine = wallet && who === wallet.address && reg && !reg.unknown;
  badge($('#regBadge'), mine && reg.registered ? 'ok' : '', mine && reg.registered ? 'Registered' : '');
}
async function signAndRegister() {
  if (!wallet || !zaddr) return;
  const btn = $('#signBtn'), at = new Date().toISOString();
  const message = registerMessage({ wallet: wallet.address, zcash: zaddr.address, at });
  btn.disabled = true; btn.textContent = 'Waiting for your wallet';
  let signature;
  try {
    const out = await wallet.provider.signMessage(new TextEncoder().encode(message), 'utf8');
    signature = Uint8Array.from(out instanceof Uint8Array ? out : out?.signature ?? []);
    if (signature.length !== 64) throw new Error('no signature');
  } catch {
    btn.textContent = 'Sign and register'; paintSign();
    verdict($('#regVerdict'), false, 'Not signed', `${wallet.name} did not sign`, [['no', 'Nothing was sent', 'Your wallet closed without signing. Nothing moved and nothing was kept.']]);
    return;
  }
  btn.textContent = 'Registering';
  let res, body = {};
  try {
    res = await fetch('/api/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet: wallet.address, zcash: zaddr.address, at, signature: base58(signature) }), signal: AbortSignal.timeout(20_000) });
    body = await res.json().catch(() => ({}));
  } catch { body = { error: 'The site did not answer. Try again in a minute.' }; }
  btn.textContent = 'Sign and register'; paintSign();
  if (res?.ok && body.registered) {
    verdict($('#regVerdict'), true, 'Registered', short(zaddr.address, 10), [['ok', 'Signed by your wallet', `${short(wallet.address, 6)} signed the message above.`], ['ok', 'Your share goes here', 'Every holder round from now pays this address. Sign again any time to change it.']]);
    reg = { registered: true, at: body.at };
    if (who === wallet.address) paintShare();
    paintSign();
  } else {
    verdict($('#regVerdict'), false, 'Not registered', short(wallet.address, 6), [['no', 'The site refused it', body.error || `It answered ${res?.status || 'nothing'}.`]]);
  }
}
$('#zForm').addEventListener('submit', (e) => { e.preventDefault(); checkZ($('#zInput').value); });
$$('#zSamples button').forEach((b) => b.addEventListener('click', () => { $('#zInput').value = b.dataset.z === 'ua' ? SAMPLE_UA : SAMPLE_T; checkZ($('#zInput').value); }));
$('#signBtn').addEventListener('click', signAndRegister);

/* ---------- start ---------- */
paintCoin(); paintShare(); paintSign(); paintWallet();
startRoom({ onRefresh: () => { paintNet(); paintCoin(); paintShare(); } });
readCoin();
setInterval(() => { if (!document.hidden) readCoin(); }, 60_000);
