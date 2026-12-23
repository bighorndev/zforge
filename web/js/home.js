// The ZFORGE homepage. The hero is the machine itself, an Antminer Z15 Pro drawn live in halftone. The look into the
// mining room is painted by roomkit.js, the same code as the dashboard at /room. Sections have their own clean paths
// (/how-it-works, /numbers, /books, /payouts, /before-you-buy): the server sends them all this page, and this script
// scrolls to the one asked for.
import { halftone } from './halftone.js';
import { cards } from './fx.js';
import { minerScene, stepScene, fanScene } from './scenes.js';
import { $, $$, esc, chrome, short } from './ui.js';
import { X } from './config.js';
import { machineDay, machineMonth, budget, daysToFund, MACHINE } from '../lib/forge.js';
import { payoutAddress } from '../lib/zaddr.js';
import { S, startRoom, nf, zecT, usdT, rateT, plainRate } from './roomkit.js';

chrome();
$$('[data-x-head]').forEach((el) => { el.hidden = !X; });

/* ---------- clean paths for the sections ---------- */
const SECTIONS = { '/how-it-works': 'how', '/numbers': 'numbers', '/books': 'books', '/payouts': 'payouts', '/before-you-buy': 'before' };
const OLD = { how: '/how-it-works', numbers: '/numbers', books: '/books', payouts: '/payouts', before: '/before-you-buy', top: '/' };
const old = location.hash.slice(1);
if (old === 'room' || old === 'register') location.replace('/room');
else if (OLD[old]) history.replaceState(null, '', OLD[old]);
function goTo(path, smooth) {
  const el = SECTIONS[path] && document.getElementById(SECTIONS[path]);
  if (el) el.scrollIntoView({ behavior: smooth ? 'smooth' : 'instant', block: 'start' });
  else if (path === '/') scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'instant' });
  $$('.nav a').forEach((a) => a.classList.toggle('is-on', a.getAttribute('href') === path));
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="/"]');
  if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const path = a.getAttribute('href');
  if (path !== '/' && !SECTIONS[path]) return;
  e.preventDefault();
  if (location.pathname !== path) history.pushState(null, '', path);
  goTo(path, true);
});
addEventListener('popstate', () => goTo(location.pathname, true));
// arriving on a section's path: go there, and go there again as the room and fonts fill in above it, until the
// visitor scrolls themselves or a few seconds pass
let settle = SECTIONS[location.pathname] ? location.pathname : null;
const resettle = () => { if (settle) goTo(settle, false); };
if (settle) {
  history.scrollRestoration = 'manual';
  requestAnimationFrame(resettle);
  document.fonts?.ready.then(resettle);
  addEventListener('load', resettle);
  const stop = () => { settle = null; };
  ['wheel', 'touchstart', 'keydown', 'pointerdown'].forEach((t) => addEventListener(t, stop, { once: true, passive: true }));
  setTimeout(stop, 6000);
}

/* ---------- halftone: the machine, the steps, the closing fan ---------- */
const narrow = innerWidth < 640;
halftone($('#miner'), minerScene({ scale: narrow ? 0.66 : 0.62, shares: 0.7 }), { spacing: narrow ? 5.6 : 8.5, maxR: 0.5, tint: 0.5, dark: true, fps: 26, angle: 0.42 });
$$('canvas[data-step]').forEach((c) => halftone(c, stepScene(c.dataset.step), { spacing: 5.2, maxR: 0.5, tint: 0, dark: true, pointer: false, fps: 24 }));
const closeFan = $('#closeFan');
if (closeFan) halftone(closeFan, fanScene({ scale: 0.4 }), { spacing: 7.5, maxR: 0.62, tint: 0, pointer: false, fps: 24, ink: '34,38,43', accent: '255,255,255' });
cards();

/* ---------- the strip under the hero ---------- */
function paintStrip(r) {
  const s = r.stage, net = S.net, price = S.price;
  $('#stStage').textContent = s.steps[s.index].label;
  $('#stStageSub').textContent = S.mode === 'rehearsal' ? 'Rehearsal: the bench stand-in, not a machine.' : s.index === 0 ? `${nf((r.budget?.funding?.pct || 0) * 100, 1)}% of the budget for machine one.` : `Stage ${s.index + 1} of ${s.steps.length}.`;
  if (net) {
    $('#stNet').innerHTML = rateT(net.hashrate);
    $('#stNetSub').textContent = `Block ${nf(net.height, 0)}, ${nf(net.blocksPerDay, 0)} blocks a day.`;
    const d = machineDay({ network: net, priceUsd: price.zec, uptime: 1 });
    $('#stDay').innerHTML = `${zecT(d.zec)}<small>ZEC a day</small>`;
    $('#stDaySub').textContent = `About ${usdT(d.usd)} before ${usdT(d.powerUsd)} of power.`;
  }
  $('#stPrice').textContent = usdT(price.zec);
  $('#stPriceSub').textContent = price.live ? 'Live from NEAR Intents.' : 'Last known price.';
}

/* ---------- numbers: one machine's month ---------- */
const calc = { net: 50, price: 50, kwh: 75, up: 97 };
const PRESETS = { today: { net: 50, price: 50 }, crowded: { net: 100, price: 50 }, cheap: { net: 50, price: 25 } };
function paintCalc() {
  const net = S.net;
  if (!net) return;
  const netH = net.hashrate * 2 ** ((calc.net - 50) / 50), zec = S.price.zec * 2 ** ((calc.price - 50) / 25);
  $('#cNetVal').textContent = plainRate(netH);
  $('#cPriceVal').textContent = usdT(zec);
  $('#cKwhVal').textContent = `${nf(calc.kwh / 10, 1)}¢`;
  $('#cUpVal').textContent = `${calc.up}%`;
  const d = machineDay({ network: { ...net, hashrate: netH }, priceUsd: zec, usdPerKwh: calc.kwh / 1000, uptime: calc.up / 100 });
  const m = machineMonth(d);
  const both = (z) => `${zecT(z)}<small>ZEC · ${usdT(z * zec)}</small>`;
  $('#cMined').innerHTML = both(m.mined);
  $('#cPower').innerHTML = both(m.power);
  $('#cLeft').innerHTML = m.net > 0 ? both(m.net) : `${zecT(m.net)}<small>ZEC, a shortfall</small>`;
  $('#cHolders').innerHTML = both(m.holders);
  $('#cKept').innerHTML = both(m.retained);
  $('#cPer').innerHTML = `${zecT(m.per1m)}<small>ZEC a month</small>`;
  $('#cNote').textContent = `A 30-day month for one machine at BITMAIN's typical ${nf(MACHINE.hashrate / 1000, 0)} KSol/s and ${nf(MACHINE.watts, 0)} W, ${calc.up}% uptime. Today's network: ${plainRate(net.hashrate)}, ${nf(net.blocksPerDay, 0)} blocks a day paying miners ${zecT(Number(net.rewardZat) / 1e8)} ZEC each. Per 1M tokens assumes every token qualifies.`;
  $$('#calcPresets button').forEach((b) => { const p = PRESETS[b.dataset.preset]; b.classList.toggle('is-on', p.net === calc.net && p.price === calc.price); });
}
const bindRange = (id, key, f = Number) => $(id).addEventListener('input', (e) => { calc[key] = f(e.target.value); paintCalc(); });
bindRange('#cNet', 'net'); bindRange('#cPrice', 'price'); bindRange('#cKwh', 'kwh'); bindRange('#cUp', 'up');
$$('#calcPresets button').forEach((b) => b.addEventListener('click', () => {
  Object.assign(calc, PRESETS[b.dataset.preset]);
  $('#cNet').value = calc.net; $('#cPrice').value = calc.price; paintCalc();
}));

/* ---------- the budget ---------- */
const fund = { vol: 4, fee: 30 };
const FEES = [[5, '0.05%'], [30, '0.3%'], [95, '0.95%']];
const VOLS = [1e4, 2.5e4, 5e4, 1e5, 2.5e5, 5e5, 1e6, 2.5e6, 5e6, 1e7];
const volOf = (i) => VOLS[i]; // $10K to $10M a day
function paintBudget(r) {
  const b = r?.budget || budget();
  $('#budgetList').innerHTML = b.lines.map((l) => `<li><span class="what"><b>${esc(l.label)}<span class="basis ${esc(l.basis)}">${esc(l.basis)}</span></b><small>${esc(l.note || '')}</small></span><span class="val num">${usdT(l.usd)}</span></li>`).join('')
    + `<li class="total"><span class="what"><b>Machine one, all in</b></span><span class="val num">${usdT(b.totalUsd)}</span></li>`;
  const f = b.funding || { have: 0, left: b.totalUsd, pct: 0 };
  $('#fundPct').textContent = `${nf(f.pct * 100, 1)}%`;
  $('#fundFill').style.width = `${Math.max(0, f.pct * 100)}%`;
  $('#fundBar').setAttribute('aria-valuenow', String(Math.round(f.pct * 100)));
  $('#fundHave').textContent = `${usdT(f.have)} raised`;
  $('#fundLeft').textContent = f.left > 0 ? `${usdT(f.left)} to go` : 'Funded';
  paintFund(b, f);
}
function paintFund(b = S.room?.budget || budget(), f = b.funding || { left: b.totalUsd }) {
  const vol = volOf(fund.vol);
  $('#fVolVal').textContent = vol >= 1e6 ? `$${nf(vol / 1e6, 1)}M` : `$${nf(vol / 1e3, 0)}K`;
  $('#fFee').querySelectorAll('button').forEach((x) => x.remove());
  for (const [v, l] of FEES) {
    const btn = document.createElement('button');
    btn.type = 'button'; btn.textContent = l; btn.className = fund.fee === v ? 'is-on' : '';
    btn.setAttribute('aria-pressed', String(fund.fee === v));
    btn.addEventListener('click', () => { fund.fee = v; paintFund(); });
    $('#fFee').appendChild(btn);
  }
  const perDay = (vol * fund.fee) / 10_000;
  $('#fDay').innerHTML = `${usdT(perDay)}<small>${S.price.sol ? `${nf(perDay / S.price.sol, 2)} SOL` : ''}</small>`;
  const days = daysToFund(f.left ?? b.totalUsd, vol, fund.fee);
  $('#fDays').innerHTML = !isFinite(days) ? '–' : days < 1 ? `under a day` : `${nf(days, days < 10 ? 1 : 0)}<small>days</small>`;
}
$('#fVol').addEventListener('input', (e) => { fund.vol = +e.target.value; paintFund(); });

/* ---------- the payout address checker ---------- */
const SAMPLE_UA = 'u1snf9yr883aj2hm8pksp9aymnqdwzy42rpzuffevj35hhxeckays5pcpeq7vy2mtgzlcuc4mnh9443qnuyje0yx6h59angywka4v2ap6kchh2j96ezf9w0c0auyz3wwts2lx5gmk2sk9'; // a ZIP-316 test vector, not anyone's wallet
const SAMPLE_T = 't1LQ6evQMuBa9xf5WoWU4iFRGhbHvNd572R';
function checkZ(value) {
  const v = $('#zVerdict');
  v.hidden = false;
  let ok, rows;
  try {
    const a = payoutAddress(value);
    ok = true;
    rows = [['ok', 'A shielded mainnet address', `${a.kind === 'unified' ? 'Unified' : 'Sapling'} address, pools: ${a.pools.join(' and ')}.`], ['ok', 'Payouts can go here', 'Holder rounds pay shielded ZEC to this address and nothing else.']];
    $('#zMsg').textContent = `ZFORGE: pay my share of the mining to this shielded Zcash address.\nWallet: your Solana wallet\nZcash: ${a.address}\nTime: when you sign`;
  } catch (e) {
    ok = false;
    rows = [['no', 'Not a payout address', e.message]];
  }
  const icon = { ok: '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.4 5 8.8l4.6-5.6"/></svg>', no: '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3.5 3.5l5 5M8.5 3.5l-5 5"/></svg>' };
  v.innerHTML = `<div class="v-head"><div><div class="v-name">${ok ? 'Ready for payouts' : 'Not this one'}</div><div class="v-sub">${esc(short(String(value).trim(), 10))}</div></div><span class="v-badge ${ok ? 'ok' : 'no'}">${ok ? 'Shielded' : 'Refused'}</span></div><ul class="v-rows">${rows.map(([k, b, s]) => `<li><span class="mk ${k}">${icon[k]}</span><div><b>${esc(b)}</b><small>${esc(s)}</small></div><span></span></li>`).join('')}</ul>`;
}
$('#zForm').addEventListener('submit', (e) => { e.preventDefault(); checkZ($('#zInput').value); });
$$('#zSamples button').forEach((b) => b.addEventListener('click', () => { $('#zInput').value = b.dataset.z === 'ua' ? SAMPLE_UA : SAMPLE_T; checkZ($('#zInput').value); }));

/* ---------- start ---------- */
paintBudget(null);
startRoom({
  onPaint: (r) => { paintBudget(r); paintStrip(r); requestAnimationFrame(resettle); },
  onRefresh: (r) => { paintCalc(); paintStrip(S.mode === 'live' ? r : S.rehearsal || r); },
});
