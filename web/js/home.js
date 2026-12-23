// The ZFORGE page. The hero is the machine itself, an Antminer Z15 Pro drawn live in halftone. The mining room reads
// the engine's /api/room when the page is served by it, else the snapshot shipped with the page, else builds the
// room in the browser from what it can read itself: the Zcash network (Blockchair, 2Miners), prices (NEAR Intents)
// and, once there is a mining address, the pool account. "Rehearsal" shows the room fed by the bench stand-in.
import { halftone } from './halftone.js';
import { cards } from './fx.js';
import { minerScene, stepScene, fanScene } from './scenes.js';
import { $, $$, esc, chrome, short } from './ui.js';
import { X, MINING, ROOM } from './config.js';
import { readNetwork, machineDay, machineMonth, budget, daysToFund, MACHINE, SPLIT } from '../lib/forge.js';
import { readAccount, accountUrl } from '../lib/pool.js';
import { buildRoom } from '../lib/room.js';
import { evidenceUrl, KINDS } from '../lib/books.js';
import { payoutAddress } from '../lib/zaddr.js';

chrome();
$$('[data-x-head]').forEach((el) => { el.hidden = !X; });

/* ---------- halftone: the machine, the steps, the camera, the closing fan ---------- */
const narrow = innerWidth < 640;
halftone($('#miner'), minerScene({ scale: narrow ? 0.66 : 0.62, shares: 0.7 }), { spacing: narrow ? 5.6 : 8.5, maxR: 0.5, tint: 0.5, dark: true, fps: 26, angle: 0.42 });
$$('canvas[data-step]').forEach((c) => halftone(c, stepScene(c.dataset.step), { spacing: 5.2, maxR: 0.5, tint: 0, dark: true, pointer: false, fps: 24 }));
const closeFan = $('#closeFan');
if (closeFan) halftone(closeFan, fanScene({ scale: 0.4 }), { spacing: 7.5, maxR: 0.62, tint: 0, pointer: false, fps: 24, ink: '34,38,43', accent: '255,255,255' });
cards();
let camArt = null, camKind = '';
function camScene(kind) {
  if (kind === camKind) return;
  camArt?.stop(); camKind = kind;
  const c = $('#camCanvas');
  const scene = kind === 'ghost' ? minerScene({ ghost: true, cam: true, scale: 0.56, oy: -0.06 }) : minerScene({ cam: true, scale: 0.58, shares: 0.5, spin: 2.8, oy: -0.06 });
  camArt = halftone(c, scene, { spacing: innerWidth < 640 ? 4.4 : 6, maxR: 0.52, tint: 0, dark: true, pointer: false, fps: 20, angle: 0 });
}

/* ---------- numbers ---------- */
const nf = (n, d = 2) => Number(n).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: 0 });
const nfx = (n, d) => Number(n).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
const sig = (n, s = 3) => { if (!isFinite(n) || n === 0) return '0'; const d = Math.max(0, s - 1 - Math.floor(Math.log10(Math.abs(n)))); return nf(n, Math.min(d, 8)); };
const zecT = (n) => (Math.abs(n) >= 100 ? nf(n, 1) : Math.abs(n) >= 1 ? nf(n, 3) : Math.abs(n) >= 0.001 ? nf(n, 4) : sig(n, 2));
const usdT = (n) => (Math.abs(n) >= 1000 ? `$${nf(n, 0)}` : Math.abs(n) >= 1 ? `$${nf(n, 2)}` : n ? `$${sig(n, 2)}` : '$0');
const zatT = (z) => zecT(Number(z) / 1e8);
const rateT = (sols) => (sols >= 1e9 ? `${nfx(sols / 1e9, 1)}<small>GSol/s</small>` : sols >= 1e6 ? `${nfx(sols / 1e6, 2)}<small>MSol/s</small>` : `${nf(sols / 1e3, 1)}<small>KSol/s</small>`);
const plainRate = (sols) => rateT(sols).replace(/<small>/, ' ').replace(/<\/small>/, '');
const ago = (ms) => { const s = Math.max(0, (Date.now() - ms) / 1000); return s < 90 ? `${Math.round(s)}s ago` : s < 5400 ? `${Math.round(s / 60)}m ago` : s < 172800 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`; };
const day = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const uptimeT = (s) => (s == null ? '–' : s >= 86400 ? `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h` : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 60)}m`);
const getJSON = (u, ms = 12000) => fetch(u, { signal: AbortSignal.timeout(ms) }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))));
const dl = (pairs) => pairs.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join('');

/* ---------- reading the world from the browser ---------- */
async function browserReads() {
  const [bc, tm, blocks, tokens] = await Promise.allSettled([
    getJSON('https://api.blockchair.com/zcash/stats'),
    getJSON('https://zec.2miners.com/api/stats'),
    getJSON('https://zec.2miners.com/api/blocks'),
    getJSON('https://1click.chaindefuser.com/v0/tokens'),
  ]);
  let network = null, prices = null;
  try { network = readNetwork({ blockchair: bc.value, twominers: tm.value, poolBlocks: blocks.value }); } catch { /* both down */ }
  if (tokens.value) {
    const p = (id) => tokens.value.find((x) => x.assetId === id)?.price ?? null;
    prices = { zec: p('nep141:zec.omft.near'), sol: p('nep141:sol.omft.near'), at: Date.now() };
  }
  let pool = null;
  if (MINING) { try { pool = readAccount(await getJSON(accountUrl('https://zec.2miners.com/api', MINING))); } catch { /* not paid yet, or the pool is down */ } }
  return { network, prices, pool };
}

/** The live room: the engine's, else the shipped snapshot, else one built here. Network and price always fresh. */
async function liveRoom() {
  const fresh = browserReads();
  let r = null;
  if (ROOM && !document.documentElement.dataset.static) { try { r = await getJSON(ROOM, 6000); } catch { /* no engine behind this page */ } }
  if (!r) { try { r = await getJSON('data/room.json', 6000); r.snapshot = true; } catch { /* nothing shipped */ } }
  const f = await fresh;
  if (!r) return buildRoom({ network: f.network, prices: f.prices, pool: f.pool, cfg: { mining: { address: MINING } } });
  if (f.network) r.network = { ...f.network, rewardZat: String(f.network.rewardZat) };
  if (f.prices) r.prices = f.prices;
  return r;
}

/* ---------- the room ---------- */
let mode = 'live', room = null, rehearsal = null, net = null, price = { zec: 710, sol: 59, live: false };

function paintStrip(r) {
  const s = r.stage;
  $('#stStage').textContent = s.steps[s.index].label;
  $('#stStageSub').textContent = mode === 'rehearsal' ? 'Rehearsal: the bench stand-in, not a machine.' : s.index === 0 ? `${nf((r.budget?.funding?.pct || 0) * 100, 1)}% of the budget for machine one.` : `Stage ${s.index + 1} of ${s.steps.length}.`;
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

function paintStages(r) {
  const s = r.stage;
  $('#stages').innerHTML = s.steps.map((x, i) => `<li class="${i < s.index ? 'done' : i === s.index ? 'now' : ''}">${esc(x.label)}</li>`).join('');
}

let camTimer = 0;
function paintCamera(r) {
  const cam = $('#cam'), img = $('#camImg'), frame = $('#camFrame'), note = $('#camNote');
  const online = !!r.machine?.online;
  clearInterval(camTimer);
  img.hidden = true; frame.hidden = true; $('#camCanvas').hidden = false;
  if (mode === 'live' && r.camera?.kind === 'still') {
    const load = () => { img.src = `${r.camera.src}?t=${Date.now()}`; };
    img.onload = () => { img.hidden = false; $('#camCanvas').hidden = true; };
    load(); camTimer = setInterval(load, 10_000);
    note.textContent = '';
  } else if (mode === 'live' && r.camera?.kind === 'youtube' && /^[\w-]{6,20}$/.test(r.camera.id)) {
    frame.src = `https://www.youtube-nocookie.com/embed/${r.camera.id}?autoplay=1&mute=1&controls=0`;
    frame.hidden = false; $('#camCanvas').hidden = true;
    note.textContent = '';
  }
  camScene(online ? 'machine' : 'ghost');
  cam.classList.toggle('is-off', !online);
  if (mode === 'rehearsal') { $('#camLabel').textContent = 'BENCH'; note.textContent = 'Rehearsal: the room fed by a stand-in on the bench. No real machine is filmed.'; }
  else {
    $('#camLabel').textContent = 'CAM 01';
    if (!online && !(r.camera?.kind && r.camera.kind !== 'none')) note.textContent = 'No machine racked yet. This is its slot.';
    else if (r.camera?.kind === 'none') note.textContent = 'The machine is hashing. Its camera is not connected yet.';
  }
}

function paintMachine(r) {
  const m = r.machine;
  const boards = $('#mBoards'), dlEl = $('#mDl');
  $$('.alert', $('#machine')).forEach((x) => x.remove());
  if (!m) {
    $('#mRate').textContent = '–';
    $('#mSub').textContent = `Rated ${nf(MACHINE.hashrate / 1000, 0)} KSol/s at ${nf(MACHINE.watts, 0)} W. Read from the machine itself once it is racked.`;
    boards.innerHTML = [1, 2, 3].map((i) => `<li>Board ${i}<b>–</b><small>6 chips</small><div class="bm"><i></i></div></li>`).join('');
    dlEl.innerHTML = dl([['Fans', '4, not turning yet'], ['Hottest chip', '–'], ['Uptime', '–'], ['Pool', '2Miners, not pointed yet']]);
    $('#mModel').textContent = MACHINE.model;
    return;
  }
  $('#mModel').textContent = m.model || MACHINE.model;
  $('#mRate').textContent = nf((m.hashrate.now || 0) / 1000, 1);
  $('#mSub').textContent = `30-minute average ${nf((m.hashrate.avg30m || m.hashrate.avg || 0) / 1000, 1)} KSol/s against ${nf((m.hashrate.ideal || MACHINE.hashrate) / 1000, 0)} rated. ${mode === 'rehearsal' ? 'Read from the bench stand-in.' : `Read ${ago(m.readAt || r.at)}.`}`;
  boards.innerHTML = m.boards.map((b) => {
    const pct = b.ideal ? Math.min(100, ((b.rate || 0) / b.ideal) * 100) : (b.rate || 0) > 0 ? 100 : 0;
    return `<li class="${b.rate ? '' : 'is-down'}">Board ${b.index + 1}<b>${nf((b.rate || 0) / 1000, 1)}</b><small>${b.tempChip ? `${b.tempChip}°C chip` : `${b.chips ?? 6} chips`}</small><div class="bm"><i style="width:${pct}%"></i></div></li>`;
  }).join('');
  const pool = m.pool;
  dlEl.innerHTML = dl([
    ['Fans', m.fans.length ? `${nf(m.fans.reduce((a, b) => a + b, 0) / m.fans.length, 0)} rpm` : '–'],
    ['Hottest', m.tempMax != null ? `${m.tempMax}°C` : '–'],
    ['Uptime', uptimeT(m.uptimeS)],
    ['Shares', pool?.accepted != null ? `${nf(pool.accepted, 0)} ok` : '–'],
  ]);
  if (m.alerts?.length) $('#machine').insertAdjacentHTML('beforeend', `<div class="alert" role="status">${m.alerts.map(esc).join(' · ')}</div>`);
}

function paintSpark(r) {
  const c = $('#spark'), box = c.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
  if (!box.width) return;
  c.width = box.width * dpr; c.height = box.height * dpr;
  const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const w = box.width, h = box.height, raw = (r.history || []).filter((p) => p.hr > 0);
  const pts = raw.map((p, i) => { const win = raw.slice(Math.max(0, i - 5), i + 1); return { t: p.t, hr: win.reduce((a, q) => a + q.hr, 0) / win.length }; });
  g.clearRect(0, 0, w, h);
  const top = 26, bot = h - 8;
  if (pts.length < 2) {
    g.strokeStyle = 'rgba(242,242,239,.2)'; g.setLineDash([4, 5]); g.beginPath(); g.moveTo(10, bot - 12); g.lineTo(w - 10, bot - 12); g.stroke(); g.setLineDash([]);
    $('#sparkK').textContent = 'Last 24 hours · no readings yet';
    return;
  }
  const lo = Math.min(...pts.map((p) => p.hr)) * 0.98, hi = Math.max(MACHINE.hashrate, ...pts.map((p) => p.hr)) * 1.01;
  const t0 = pts[0].t, t1 = pts.at(-1).t;
  const X = (t) => 8 + ((t - t0) / Math.max(1, t1 - t0)) * (w - 16), Y = (v) => bot - ((v - lo) / Math.max(1, hi - lo)) * (bot - top);
  // the rated line
  g.strokeStyle = 'rgba(242,242,239,.22)'; g.setLineDash([3, 4]); g.beginPath(); g.moveTo(8, Y(MACHINE.hashrate)); g.lineTo(w - 8, Y(MACHINE.hashrate)); g.stroke(); g.setLineDash([]);
  g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(X(p.t), Y(p.hr)) : g.moveTo(X(p.t), Y(p.hr))));
  const line = new Path2D(); pts.forEach((p, i) => (i ? line.lineTo(X(p.t), Y(p.hr)) : line.moveTo(X(p.t), Y(p.hr))));
  g.lineTo(X(t1), bot); g.lineTo(X(t0), bot); g.closePath();
  const fill = g.createLinearGradient(0, top, 0, bot); fill.addColorStop(0, 'rgba(247,176,21,.32)'); fill.addColorStop(1, 'rgba(247,176,21,0)'); g.fillStyle = fill; g.fill();
  g.strokeStyle = '#f7b015'; g.lineWidth = 1.5; g.shadowColor = 'rgba(247,176,21,.6)'; g.shadowBlur = 8; g.stroke(line); g.shadowBlur = 0;
  const avg = pts.reduce((a, p) => a + p.hr, 0) / pts.length;
  $('#sparkK').textContent = `Last 24 hours · average ${nf(avg / 1000, 1)} KSol/s`;
}

function paintTiles(r) {
  const p = r.pool, t = r.books?.totals || {}, addr = r.poolSpec?.address || MINING;
  if (p) {
    $('#tPoolVal').innerHTML = nf(p.hashrate.avg / 1000, 1);
    $('#tPoolUnit').textContent = 'KSol/s at 2Miners, 24 h average';
    const next = Number(p.minPayoutZat || 10_000_000) - Number(p.balanceZat);
    $('#tPoolDl').innerHTML = dl([
      ['Workers', `${p.workers.online} of ${p.workers.total} online`],
      ['Last 24 h', `${zatT(p.day.zat)} ZEC`],
      ['Unpaid', `${zatT(p.balanceZat)} ZEC`],
      ['Next payout', next > 0 ? `in ${zatT(next)} ZEC` : 'due'],
      ...(addr && mode === 'live' ? [['Account', `<a href="https://zec.2miners.com/account/${esc(addr)}" target="_blank" rel="noopener">${esc(short(addr, 5))}</a>`]] : []),
    ]);
  } else {
    $('#tPoolVal').textContent = '–';
    $('#tPoolUnit').textContent = 'KSol/s at 2Miners';
    $('#tPoolDl').innerHTML = dl([['Workers', 'none yet'], ['Pays out at', '0.1 ZEC'], ['Fee', '1%, PPLNS']]);
  }
  const pw = r.power;
  if (pw) {
    $('#tPowerVal').textContent = nf(pw.watts, 0);
    $('#tPowerUnit').textContent = pw.source === 'meter' ? 'watts on the wall, metered' : 'watts, from the spec sheet';
    $('#tPowerDl').innerHTML = dl([['A day', `${nf(pw.kwhDay, 1)} kWh`], ['Cost a day', usdT(pw.usdDay)], ['Rate', `${nf(pw.usdPerKwh * 100, 1)}¢ a kWh`]]);
  } else {
    $('#tPowerVal').textContent = '–';
    $('#tPowerUnit').textContent = 'watts on the wall';
    $('#tPowerDl').innerHTML = dl([['Rated', `${nf(MACHINE.watts, 0)} W`], ['A day', `${nf((MACHINE.watts / 1000) * 24, 1)} kWh`], ['Meter', 'not connected']]);
  }
  const last = p?.payments?.[0];
  $('#tMinedVal').textContent = zatT(t.minedZat || 0);
  $('#tMinedDl').innerHTML = dl([
    ['Held now', `${zatT(t.heldZat || 0)} ZEC`],
    ['Costs paid', `${zatT(t.costsZat || 0)} ZEC`],
    ['Last payout', last ? (last.tx && mode === 'live' ? `<a href="https://blockchair.com/zcash/transaction/${esc(last.tx)}" target="_blank" rel="noopener">${zatT(last.zat)} ZEC, ${ago(last.at)}</a>` : `${zatT(last.zat)} ZEC, ${ago(last.at)}`) : 'none yet'],
  ]);
  $('#tPaidVal').textContent = zatT(t.paidZat || 0);
  const rd = r.rounds || [];
  $('#tPaidDl').innerHTML = dl([['Rounds', nf(rd.length, 0)], ['Holders\u2019 share', `${(r.split?.holdersBps ?? SPLIT.holdersBps) / 100}%`], ['Last round', rd.length ? day(rd.at(-1).at) : 'none yet']]);
}

function paintRoom(r) {
  room = r;
  const rehearsing = mode === 'rehearsal';
  $('#roomCard').classList.toggle('is-rehearsal', rehearsing);
  const s = r.stage;
  $('#roomTag').textContent = rehearsing ? 'Rehearsal · bench stand-in, 30 days' : `Live · stage ${s.index + 1} of ${s.steps.length}`;
  $('#roomDot').classList.toggle('live', rehearsing || !!r.machine?.online);
  paintStages(r); paintCamera(r); paintMachine(r); paintSpark(r); paintTiles(r); paintBooks(r); paintRounds(r); paintBudget(r); paintStrip(r);
  const errs = r.errors && Object.keys(r.errors).length ? ` Not answering: ${Object.keys(r.errors).join(', ')}.` : '';
  $('#roomNote').textContent = rehearsing
    ? (r.note || 'Rehearsal. The machine readings come from the bench stand-in through the engine\u2019s real reader; pool, power and books are simulated at today\u2019s network. Nothing here happened on a chain.')
    : r.machine
      ? `Read ${ago(r.at)}${r.snapshot ? ' (snapshot)' : ''}. Network and price live.${errs}`
      : `Network and price are live. Machine, pool and power read from their sources once the machine is racked.${errs}`;
}

/* ---------- books and rounds ---------- */
function paintBooks(r) {
  const t = r.books?.totals || {}, rows = r.books?.entries || [];
  const rehearsing = mode === 'rehearsal';
  $('#booksTag').textContent = rehearsing ? 'Rehearsal books, nothing real' : 'The books';
  $('#booksDot').classList.toggle('live', rows.length > 0);
  $('#booksAt').textContent = rows.length ? `${nf(rows.length, 0)} entries, last ${day(rows.at(-1).at)}` : '';
  $('#booksTotals').innerHTML = [
    ['Raised from fees', usdT(Number(t.raisedCents || 0) / 100)],
    ['Spent on the budget', usdT(Number(t.spentCents || 0) / 100)],
    ['ZEC mined', `${zatT(t.minedZat || 0)}<small>ZEC</small>`],
    ['Power and hosting', `${zatT(t.costsZat || 0)}<small>ZEC</small>`],
    ['Paid to holders', `${zatT(t.paidZat || 0)}<small>ZEC</small>`],
    ['Held now', `${zatT(t.heldZat || 0)}<small>ZEC</small>`],
  ].map(([k, v]) => `<li><span class="what">${esc(k)}</span><span class="val num">${v}</span></li>`).join('');
  if (!rows.length) { $('#booksRows').innerHTML = '<tr class="table-empty"><td colspan="4">No entries yet. The first is the first creator-fee claim.</td></tr>'; return; }
  const amount = (e) => (e.unit === 'USD' ? usdT(Number(e.amount)) : `${e.unit === 'ZEC' ? zecT(Number(e.amount)) : nf(Number(e.amount), 3)} ${e.unit}`);
  const proof = (e) => {
    if (e.rehearsal) return '<span class="muted">rehearsal</span>';
    const url = evidenceUrl(e.evidence);
    const label = e.evidence.kind === 'invoice' ? `invoice ${e.evidence.ref.slice(0, 8)}` : `${e.evidence.kind} ${short(e.evidence.ref, 5)}`;
    return url ? `<a class="mono" href="${esc(url)}" target="_blank" rel="noopener">${esc(label)}</a>` : `<span class="mono">${esc(label)}</span>`;
  };
  $('#booksRows').innerHTML = rows.slice().reverse().slice(0, 14).map((e) => `<tr><td>${day(e.at)}</td><td>${esc(KINDS[e.kind]?.label || e.kind)}${e.note ? `<span class="what-k">${esc(e.note)}</span>` : ''}</td><td class="num">${amount(e)}</td><td>${proof(e)}</td></tr>`).join('');
}

function paintRounds(r) {
  const rd = r.rounds || [];
  $('#roundsTag').textContent = mode === 'rehearsal' ? 'Rehearsal round, nothing paid' : 'Holder rounds';
  $('#roundsDot').classList.toggle('live', rd.length > 0);
  $('#roundsAt').textContent = rd.length ? `${rd.length} round${rd.length > 1 ? 's' : ''}` : '';
  $('#roundRows').innerHTML = rd.length
    ? rd.slice().reverse().map((x) => `<tr><td>Round ${x.n} · ${day(x.at)}</td><td class="num">${zatT(x.mined)} ZEC</td><td class="num">${x.prepaid ? 'prepaid' : `${zatT(x.costs)} ZEC`}</td><td class="num"><b>${zatT(x.holders)} ZEC</b></td><td class="num">${zatT(x.retained)} ZEC</td><td class="num">${nf(x.paid, 0)}${x.owed ? ` <span class="muted">+${x.owed} owed</span>` : ''}</td></tr>`).join('')
    : '<tr class="table-empty"><td colspan="6">No round yet. The first comes a month after the machine starts hashing.</td></tr>';
}

/* ---------- numbers: one machine's month ---------- */
const calc = { net: 50, price: 50, kwh: 75, up: 97 };
const PRESETS = { today: { net: 50, price: 50 }, crowded: { net: 100, price: 50 }, cheap: { net: 50, price: 25 } };
function paintCalc() {
  if (!net) return;
  const netH = net.hashrate * 2 ** ((calc.net - 50) / 50), zec = price.zec * 2 ** ((calc.price - 50) / 25);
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
function paintFund(b = room?.budget || budget(), f = b.funding || { left: b.totalUsd }) {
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
  $('#fDay').innerHTML = `${usdT(perDay)}<small>${price.sol ? `${nf(perDay / price.sol, 2)} SOL` : ''}</small>`;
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

/* ---------- modes, clock, start ---------- */
async function show(m) {
  mode = m;
  $$('#roomMode button').forEach((b) => { const on = b.dataset.mode === m; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); });
  if (m === 'rehearsal') {
    if (!rehearsal) { try { rehearsal = await getJSON('data/rehearsal.json'); } catch { mode = 'live'; return show('live'); } }
    paintRoom(rehearsal);
  } else paintRoom(room && room.mode === 'live' ? room : await liveRoom());
}
$$('#roomMode button').forEach((b) => b.addEventListener('click', () => show(b.dataset.mode)));
setInterval(() => { $('#camClock').textContent = new Date().toISOString().slice(0, 19).replace('T', ' ') + ' UTC'; }, 1000);
addEventListener('resize', () => room && paintSpark(room));

paintBudget(null);
async function refresh() {
  const r = await liveRoom();
  if (r.network) net = { ...r.network, rewardZat: BigInt(r.network.rewardZat) };
  if (r.prices?.zec) price = { zec: r.prices.zec, sol: r.prices.sol, live: true };
  if (mode === 'live') paintRoom(r); else room = r;
  if (mode === 'live') room = r;
  paintCalc(); paintStrip(mode === 'live' ? r : rehearsal || r);
}
refresh();
setInterval(() => { if (!document.hidden) refresh(); }, 60_000);
