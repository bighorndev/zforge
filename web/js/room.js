// The mining room dashboard (/room). The room itself is painted by roomkit.js, the same as the homepage's look into
// it. On top of that, the things a holder uses: the coin read live from Solana (mint, curve, creator fees waiting,
// the budget they fill), the Zcash network and one machine's day, a wallet's holding and its share of the mining,
// registering a shielded payout address by signing with the Solana wallet (signing moves nothing), and launching a
// pump.fun coin whose creator is the forge, so its fees fund the same machines.
import { $, $$, esc, chrome, short } from './ui.js';
import { cards } from './fx.js';
import { CA, X, FORGE } from './config.js';
import { S, startRoom, nf, zecT, usdT, rateT, dl, ago, getJSON } from './roomkit.js';
import { machineDay, machineMonth, budget, MACHINE, SPLIT } from '../lib/forge.js';
import { coinStatus, creatorFees, tokenBalance, curvesOf } from '../lib/coin.js';
import { payoutAddress } from '../lib/zaddr.js';
import { registerMessage, MIN_TOKENS, TOKEN_UNIT } from '../lib/payout.js';
import { base58, isAddress, utf8, LIMIT } from '../lib/chain.js';
import * as W from './wallet.js';
import { launch, list, devQuote, launchCost, DEV_BUY_MAX_SOL } from './launch.js';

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
  paintCoin(); paintShare(); paintLaunch();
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
  const what = 'the mint, its pump.fun curve and the creator fees waiting to be claimed, from $ZFORGE and every coin launched here';
  $('#coinNote').textContent = coin?.at ? `Read from Solana in your browser ${ago(coin.at)}: ${what}.` : `Read from Solana in your browser: ${what}.`;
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

/* ---------- connecting a Solana wallet (Wallet Standard: Phantom, Solflare, Backpack and the rest) ---------- */
const PHONE = [
  { name: 'Phantom', open: (u) => `https://phantom.app/ul/browse/${encodeURIComponent(u)}?ref=${encodeURIComponent(location.origin)}`, site: 'https://phantom.com' },
  { name: 'Solflare', open: (u) => `https://solflare.com/ul/v1/browse/${encodeURIComponent(u)}?ref=${encodeURIComponent(location.origin)}`, site: 'https://solflare.com' },
  { name: 'Backpack', site: 'https://backpack.app' },
];
let wallet = null; // { address, name }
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
W.onChange((address) => {
  const was = wallet?.address;
  wallet = address ? { address, name: W.walletName() } : null;
  paintWallet(); paintSign(); paintLaunch();
  if (address && address !== was) { $('#wInput').value = address; lookUp(address); }
});
async function connect(name) {
  closeMenu();
  try { await W.connect(name); } catch (e) { openMenu(`<p>${esc(e.message)}</p><button type="button" role="menuitem" data-w="${esc(name)}">Try ${esc(name)} again</button>`); }
}
function chooseWallet() {
  if (wallet) {
    openMenu(`<p>${esc(wallet.name)} · <span class="mono">${esc(short(wallet.address, 6))}</span></p><button type="button" role="menuitem" data-act="copy">Copy address</button><button type="button" role="menuitem" data-act="off">Disconnect</button>`);
    return;
  }
  const found = W.wallets();
  if (found.length === 1) { connect(found[0].name); return; }
  if (found.length) { openMenu(`<p>Choose a wallet</p>${found.map((w) => `<button type="button" role="menuitem" data-w="${esc(w.name)}">${w.icon ? `<img src="${esc(w.icon)}" alt="">` : ''}${esc(w.name)}</button>`).join('')}`); return; }
  const phone = matchMedia('(pointer: coarse)').matches;
  openMenu(phone
    ? `<p>Open this page in your wallet's browser to connect.</p>${PHONE.filter((w) => w.open).map((w) => `<a role="menuitem" href="${esc(w.open(location.href))}">Open in ${w.name}</a>`).join('')}<button type="button" role="menuitem" data-act="paste">Paste an address instead</button>`
    : `<p>No Solana wallet found in this browser.</p>${PHONE.map((w) => `<a role="menuitem" href="${w.site}" target="_blank" rel="noopener">Get ${w.name}</a>`).join('')}<button type="button" role="menuitem" data-act="paste">Paste an address instead</button>`);
}
wbtn.addEventListener('click', (e) => { e.stopPropagation(); if (!menu.hidden) closeMenu(); else chooseWallet(); });
$('#wConnect').addEventListener('click', (e) => { e.stopPropagation(); if (wallet) { $('#wInput').value = wallet.address; lookUp(wallet.address); } else chooseWallet(); });
menu.addEventListener('click', async (e) => {
  e.stopPropagation();
  const b = e.target.closest('[data-w], [data-act]');
  if (!b) return;
  if (b.dataset.w) { connect(b.dataset.w); return; }
  const act = b.dataset.act;
  closeMenu();
  if (act === 'copy') { try { await navigator.clipboard.writeText(wallet.address); } catch { /* the address shows in the field below */ } }
  if (act === 'off') await W.disconnect();
  if (act === 'paste') { $('#sharePanel').scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => $('#wInput').focus(), 400); }
});
document.addEventListener('click', (e) => { if (!menu.hidden && !menu.contains(e.target)) closeMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { closeMenu(); wbtn.focus(); } });
// a wallet this site was approved in before reconnects without a popup
W.resume();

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
    signature = await W.signMessage(message);
    if (signature.length !== 64) throw new Error('Your wallet returned no signature.');
  } catch (e) {
    btn.textContent = 'Sign and register'; paintSign();
    verdict($('#regVerdict'), false, 'Not signed', `${wallet?.name || 'Your wallet'} did not sign`, [['no', 'Nothing was sent', `${e.message} Nothing moved and nothing was kept.`]]);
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

/* ---------- launching a coin whose creator is the forge ---------- */
// the forge: set in config, else whoever created $ZFORGE (read from its pump.fun curve above)
const forgeAddr = () => (FORGE && isAddress(FORGE) ? FORGE : coin?.live && coin.creator ? coin.creator : '');
const STEPS = ['Checking your wallet', 'Saving the logo and details to Arweave', 'Confirm in your wallet', 'Launching on pump.fun', 'Listing it in the mining room'];
let busy = false, note = null, logo = null, logoUrl = '', quoteSeq = 0, quoteTimer = 0, launched = null;
const justListed = []; // listed from this page: shown at once, before the list's short cache catches up

function devSol() {
  const v = $('#lDev').value.trim().replace(',', '.');
  if (!v) return 0;
  return /^\d*\.?\d*$/.test(v) && v !== '.' ? Number(v) : NaN;
}
const devProblem = (sol) => (Number.isNaN(sol) ? 'Enter the dev buy in SOL, like 0.5.' : sol > DEV_BUY_MAX_SOL ? `The dev buy is at most ${DEV_BUY_MAX_SOL} SOL.` : sol > 0 && sol < 0.001 ? 'Use at least 0.001 SOL, or leave it empty.' : '');

function paintLaunch() {
  const forge = forgeAddr(), sol = devSol(), solBad = devProblem(sol);
  if (!coin) badge($('#launchBadge'), 'maybe', 'Reading');
  else if (!forge) badge($('#launchBadge'), 'maybe', 'Opens with $ZFORGE');
  else badge($('#launchBadge'), 'ok', 'Open');
  $('#lKv').innerHTML = dl([
    ['Creator', forge ? `${solscan('account', forge)} <span class="muted">the forge</span>` : 'the forge, once $ZFORGE is on Solana'],
    ['Creator fees', 'to the forge, for the machines'],
    ['From your wallet', solBad ? '–' : sol > 0 ? `about ${nf(launchCost(sol), 4)} SOL, ${nf(sol, 4)} of it the dev buy` : `about ${nf(launchCost(0), 4)} SOL in fees and rent`],
  ]);
  const btn = $('#lBtn');
  btn.disabled = busy || !forge || !!solBad;
  btn.textContent = busy ? 'Launching' : 'Launch on pump.fun';
  const st = $('#lState');
  st.classList.toggle('is-bad', !!note?.bad);
  st.textContent = busy ? 'Keep this page open until it is done.'
    : note ? note.text
    : !forge ? 'Launches open once $ZFORGE is on Solana.'
    : solBad ? solBad
    : !wallet ? 'Connect your wallet to launch.'
    : `Signs as ${short(wallet.address, 4)} in ${wallet.name}.`;
}
async function paintQuote() {
  const q = $('#lQuote'), sol = devSol(), bad = devProblem(sol), seq = ++quoteSeq;
  $('#lDev').classList.toggle('is-bad', !!bad);
  paintLaunch();
  if (bad) { q.textContent = bad; return; }
  if (!sol) { q.textContent = 'No dev buy. You can buy after launch like anyone else.'; return; }
  q.textContent = 'Reading pump.fun';
  try {
    const { pct } = await devQuote(sol);
    if (seq !== quoteSeq) return;
    q.innerHTML = `${esc(nf(sol, 4))} SOL buys about <b>${nf(pct, 2)}%</b> of the supply, first, in the launch itself.`;
  } catch { if (seq === quoteSeq) q.textContent = 'pump.fun did not answer just now. The quote shows when it does.'; }
}
$('#lDev').addEventListener('input', () => { note = null; clearTimeout(quoteTimer); quoteTimer = setTimeout(paintQuote, 250); });

// the logo: chosen or dropped, previewed here, shrunk and stored on Arweave only when launching
function setLogo(f) {
  if (!f) return;
  if (!/^image\/(png|jpe?g|gif|webp)$/.test(f.type)) { note = { text: 'Use a PNG, JPG, GIF or WebP image.', bad: true }; paintLaunch(); return; }
  if (f.size > 15 * 1024 * 1024) { note = { text: 'That image is over 15 MB. Use a smaller one.', bad: true }; paintLaunch(); return; }
  logo = f; note = null;
  if (logoUrl) URL.revokeObjectURL(logoUrl);
  logoUrl = URL.createObjectURL(f);
  $('#lPreview').src = logoUrl; $('#lPreview').hidden = false; $('#lEmpty').hidden = true;
  paintLaunch();
}
$('#lFile').addEventListener('change', (e) => setLogo(e.target.files[0]));
const drop = $('#lDrop');
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('is-over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('is-over'); setLogo(e.dataTransfer?.files?.[0]); });
$$('#lName, #lSymbol').forEach((el) => el.addEventListener('input', () => { el.classList.remove('is-bad'); if (note) { note = null; paintLaunch(); } }));

const row = (k, b, html) => `<li><span class="mk ${k}">${ICON[k]}</span><div><b>${esc(b)}</b><small>${html}</small></div><span></span></li>`;
function result(kind, title, sub, label, body) {
  const el = $('#lResult');
  el.hidden = false;
  el.innerHTML = `<div class="v-head"><div><div class="v-name">${esc(title)}</div><div class="v-sub">${esc(sub)}</div></div><span class="v-badge ${kind}">${esc(label)}</span></div>${body}`;
}
function steps(i, title) {
  result('maybe', 'Launching', title, 'Working', `<ol class="l-steps">${STEPS.map((t, j) => `<li class="${j < i ? 'is-done' : j === i ? 'is-now' : ''}">${j < i ? `<span class="mk ok">${ICON.ok}</span>` : j === i ? '<span class="spinner" aria-hidden="true"></span>' : '<i aria-hidden="true"></i>'}${esc(t)}</li>`).join('')}</ol>`);
}

$('#lForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const forge = forgeAddr();
  if (busy || !forge) return;
  if (!wallet) { chooseWallet(); return; }
  const name = $('#lName').value.trim(), symbol = $('#lSymbol').value.trim().toUpperCase().replace(/^\$/, ''), sol = devSol();
  const stop = (el, text) => { el?.classList.add('is-bad'); el?.focus(); note = { text, bad: true }; paintLaunch(); };
  if (!logo) return stop(null, 'Add a logo first.');
  if (!name) return stop($('#lName'), 'Add a name.');
  if (utf8(name).length > LIMIT.name) return stop($('#lName'), `The name is at most ${LIMIT.name} letters.`);
  if (!symbol) return stop($('#lSymbol'), 'Add a ticker.');
  if (utf8(symbol).length > LIMIT.symbol) return stop($('#lSymbol'), `The ticker is at most ${LIMIT.symbol} letters.`);
  if (devProblem(sol)) return stop($('#lDev'), devProblem(sol));
  busy = true; note = null; paintLaunch();
  const label = `${name} · $${symbol}`;
  steps(0, label);
  try {
    const out = await launch({
      forge, name, symbol, file: logo, devBuy: sol,
      desc: $('#lDesc').value, twitter: $('#lX').value, telegram: $('#lTg').value, website: $('#lWeb').value,
      step: (t) => { const i = STEPS.indexOf(t); if (i >= 0) steps(i, label); },
      log: (line) => console.info('[launch]', line),
    });
    result('ok', `${name} is live`, `$${symbol} · ${short(out.mint, 6)}`, 'Launched', `<ul class="v-rows">${[
      row('ok', 'On pump.fun', `<a href="https://pump.fun/coin/${esc(out.mint)}" target="_blank" rel="noopener">Open its page</a>${out.sig ? ` · <a href="https://solscan.io/tx/${esc(out.sig)}" target="_blank" rel="noopener">the launch on Solscan</a>` : ''}`),
      row('ok', 'The forge is its creator', 'Its creator fees land in the same vault as $ZFORGE\'s and pay for the same machines.'),
      out.listed ? row('ok', 'Listed here', 'Checked on Solana and added to the list beside this form.') : row('maybe', 'Not listed yet', 'Solana has not shown it to the list yet. This page keeps asking, and it shows up here once it does.'),
    ].join('')}</ul>`);
    if (!out.listed) pending(out.mint, true);
    else if (out.listed.name) justListed.unshift(out.listed);
    $('#lForm').reset(); logo = null; $('#lPreview').hidden = true; $('#lEmpty').hidden = false;
    paintQuote();
    readLaunched();
  } catch (err) {
    result('no', 'Not launched', label, 'Stopped', `<ul class="v-rows">${row('no', 'What happened', esc(err.message))}</ul>`);
  }
  busy = false; paintLaunch();
});

// a launch whose listing did not go through is kept in this browser and asked for again on every refresh
function pending(mint, add) {
  let all = [];
  try { all = JSON.parse(localStorage.getItem('zforge:unlisted') || '[]').filter(isAddress); } catch { /* storage off */ }
  if (mint) all = add ? [...new Set([...all, mint])] : all.filter((m) => m !== mint);
  try { localStorage.setItem('zforge:unlisted', JSON.stringify(all.slice(-10))); } catch { /* storage off */ }
  return all;
}
async function listPending() {
  for (const mint of pending()) {
    try { const r = await list(mint, 1); pending(mint, false); if (r?.name) justListed.unshift(r); } catch (e) { if (e.final) pending(mint, false); }
  }
}

// the coins launched here, each read live from its pump.fun curve
async function readLaunched() {
  await listPending();
  let j;
  try { j = await getJSON('/api/launches', 10_000); } catch {
    if (!launched) $('#lList').innerHTML = '<li class="l-empty">The list did not load. It tries again in a minute.</li>';
    return;
  }
  const coins = Array.isArray(j?.coins) ? j.coins : [];
  launched = [...justListed.filter((x) => !coins.some((y) => y.mint === x.mint)), ...coins];
  paintLaunched({});
  if (launched.length) { try { paintLaunched(await curvesOf(launched.map((x) => x.mint))); } catch { /* shown without progress */ } }
}
function paintLaunched(curves) {
  $('#lCount').textContent = launched.length ? `${launched.length} coin${launched.length === 1 ? '' : 's'}` : '';
  if (!launched.length) { $('#lList').innerHTML = '<li class="l-empty">No coins launched here yet. The first one shows up here once Solana confirms it.</li>'; return; }
  $('#lList').innerHTML = launched.slice(0, 24).map((x) => {
    const cv = curves[x.mint];
    const pic = /^https:\/\//.test(x.image || '') ? `<img class="l-pic" src="${esc(x.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="l-pic">${esc(String(x.symbol || '?').slice(0, 2))}</span>`;
    const prog = cv ? `<span>${cv.complete ? 'Graduated' : `${nf(cv.progress * 100, 1)}%`}</span><span class="l-mini" aria-hidden="true"><i style="width:${(cv.progress * 100).toFixed(1)}%"></i></span>` : '';
    return `<li>${pic}<div class="l-who"><b>${esc(x.name)}</b><small>$${esc(x.symbol)} · <a href="https://solscan.io/token/${esc(x.mint)}" target="_blank" rel="noopener">${esc(short(x.mint, 4))}</a> · ${esc(ago(Date.parse(x.listedAt)))}</small></div><div class="l-side"><a class="l-trade" href="https://pump.fun/coin/${esc(x.mint)}" target="_blank" rel="noopener">Trade</a>${prog}</div></li>`;
  }).join('');
}

// /launch is this page, opened at the launch panel
const atLaunch = () => location.pathname === '/launch';
function markNav() {
  $$('.nav a').forEach((a) => {
    const on = a.getAttribute('href') === (atLaunch() ? '/launch' : '/room');
    a.classList.toggle('is-on', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}
const toLaunch = (smooth) => $('#launch').scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
$$('a[href="/launch"], a[href="/room"]').forEach((a) => a.addEventListener('click', (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
  e.preventDefault();
  const to = a.getAttribute('href');
  if (location.pathname !== to) history.pushState(null, '', to);
  markNav();
  if (to === '/launch') toLaunch(true); else scrollTo({ top: 0, behavior: 'smooth' });
}));
addEventListener('popstate', () => { markNav(); if (atLaunch()) toLaunch(true); else scrollTo({ top: 0, behavior: 'smooth' }); });
markNav();
if (atLaunch()) {
  // the room paints in above the panel after load, so land again until the visitor scrolls themselves
  let held = false;
  const hold = () => { held = true; };
  ['wheel', 'touchstart', 'keydown', 'mousedown'].forEach((t) => addEventListener(t, hold, { once: true, passive: true }));
  const land = () => { if (!held) toLaunch(false); };
  land(); document.fonts?.ready.then(land); addEventListener('load', land);
  [400, 1200, 2500].forEach((ms) => setTimeout(land, ms));
  setTimeout(hold, 6000);
}

/* ---------- start ---------- */
paintCoin(); paintShare(); paintSign(); paintWallet(); paintLaunch(); paintQuote();
startRoom({ onRefresh: () => { paintNet(); paintCoin(); paintShare(); } });
readCoin(); readLaunched();
setInterval(() => { if (!document.hidden) { readCoin(); readLaunched(); } }, 60_000);
