// The mining room, shared by the homepage's look into it and the dashboard at /room. It reads the engine's /api/room
// when the page is served by it, else the snapshot shipped with the page, else builds the room in the browser from
// what it can read itself: the Zcash network (Blockchair, 2Miners), prices (NEAR Intents) and, once there is a mining
// address, the pool account. "Rehearsal" shows the room fed by the bench stand-in.
import { halftone } from './halftone.js';
import { minerScene } from './scenes.js';
import { $, $$, esc, short } from './ui.js';
import { MINING, ROOM } from './config.js';
import { readNetwork, MACHINE, SPLIT } from '../lib/forge.js';
import { readAccount, accountUrl } from '../lib/pool.js';
import { buildRoom } from '../lib/room.js';
import { evidenceUrl, KINDS } from '../lib/books.js';

/* ---------- numbers ---------- */
export const nf = (n, d = 2) => Number(n).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: 0 });
export const nfx = (n, d) => Number(n).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
export const sig = (n, s = 3) => { if (!isFinite(n) || n === 0) return '0'; const d = Math.max(0, s - 1 - Math.floor(Math.log10(Math.abs(n)))); return nf(n, Math.min(d, 8)); };
export const zecT = (n) => (Math.abs(n) >= 100 ? nf(n, 1) : Math.abs(n) >= 1 ? nf(n, 3) : Math.abs(n) >= 0.001 ? nf(n, 4) : sig(n, 2));
export const usdT = (n) => (Math.abs(n) >= 1000 ? `$${nf(n, 0)}` : Math.abs(n) >= 1 ? `$${nf(n, 2)}` : n ? `$${sig(n, 2)}` : '$0');
export const zatT = (z) => zecT(Number(z) / 1e8);
export const rateT = (sols) => (sols >= 1e9 ? `${nfx(sols / 1e9, 1)}<small>GSol/s</small>` : sols >= 1e6 ? `${nfx(sols / 1e6, 2)}<small>MSol/s</small>` : `${nf(sols / 1e3, 1)}<small>KSol/s</small>`);
export const plainRate = (sols) => rateT(sols).replace(/<small>/, ' ').replace(/<\/small>/, '');
export const ago = (ms) => { const s = Math.max(0, (Date.now() - ms) / 1000); return s < 90 ? `${Math.round(s)}s ago` : s < 5400 ? `${Math.round(s / 60)}m ago` : s < 172800 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`; };
export const day = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const uptimeT = (s) => (s == null ? '–' : s >= 86400 ? `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h` : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 60)}m`);
export const getJSON = (u, ms = 12000) => fetch(u, { signal: AbortSignal.timeout(ms) }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))));
export const dl = (pairs) => pairs.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join('');

/** What the page knows right now. `onPaint` lets a page draw its own extras whenever the room is painted. */
export const S = { mode: 'live', room: null, rehearsal: null, net: null, price: { zec: 710, sol: 59, live: false }, onPaint: null, onRefresh: null };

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
  if (!r) { try { r = await getJSON('/data/room.json', 6000); r.snapshot = true; } catch { /* nothing shipped */ } }
  const f = await fresh;
  if (!r) return buildRoom({ network: f.network, prices: f.prices, pool: f.pool, cfg: { mining: { address: MINING } } });
  if (f.network) r.network = { ...f.network, rewardZat: String(f.network.rewardZat) };
  if (f.prices) r.prices = f.prices;
  return r;
}

/* ---------- the camera ---------- */
let camArt = null, camKind = '';
function camScene(kind) {
  if (kind === camKind) return;
  camArt?.stop(); camKind = kind;
  const c = $('#camCanvas');
  const scene = kind === 'ghost' ? minerScene({ ghost: true, cam: true, scale: 0.56, oy: -0.06 }) : minerScene({ cam: true, scale: 0.58, shares: 0.5, spin: 2.8, oy: -0.06 });
  camArt = halftone(c, scene, { spacing: innerWidth < 640 ? 4.4 : 6, maxR: 0.52, tint: 0, dark: true, pointer: false, fps: 20, angle: 0 });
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
  if (S.mode === 'live' && r.camera?.kind === 'still') {
    const load = () => { img.src = `${r.camera.src}?t=${Date.now()}`; };
    img.onload = () => { img.hidden = false; $('#camCanvas').hidden = true; };
    load(); camTimer = setInterval(load, 10_000);
    note.textContent = '';
  } else if (S.mode === 'live' && r.camera?.kind === 'youtube' && /^[\w-]{6,20}$/.test(r.camera.id)) {
    frame.src = `https://www.youtube-nocookie.com/embed/${r.camera.id}?autoplay=1&mute=1&controls=0`;
    frame.hidden = false; $('#camCanvas').hidden = true;
    note.textContent = '';
  }
  camScene(online ? 'machine' : 'ghost');
  cam.classList.toggle('is-off', !online);
  if (S.mode === 'rehearsal') { $('#camLabel').textContent = 'BENCH'; note.textContent = 'Rehearsal: the room fed by a stand-in on the bench. No real machine is filmed.'; }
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
  $('#mSub').textContent = `30-minute average ${nf((m.hashrate.avg30m || m.hashrate.avg || 0) / 1000, 1)} KSol/s against ${nf((m.hashrate.ideal || MACHINE.hashrate) / 1000, 0)} rated. ${S.mode === 'rehearsal' ? 'Read from the bench stand-in.' : `Read ${ago(m.readAt || r.at)}.`}`;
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

export function paintSpark(r) {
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
      ...(addr && S.mode === 'live' ? [['Account', `<a href="https://zec.2miners.com/account/${esc(addr)}" target="_blank" rel="noopener">${esc(short(addr, 5))}</a>`]] : []),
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
    ['Last payout', last ? (last.tx && S.mode === 'live' ? `<a href="https://blockchair.com/zcash/transaction/${esc(last.tx)}" target="_blank" rel="noopener">${zatT(last.zat)} ZEC, ${ago(last.at)}</a>` : `${zatT(last.zat)} ZEC, ${ago(last.at)}`) : 'none yet'],
  ]);
  $('#tPaidVal').textContent = zatT(t.paidZat || 0);
  const rd = r.rounds || [];
  $('#tPaidDl').innerHTML = dl([['Rounds', nf(rd.length, 0)], ['Holders\u2019 share', `${(r.split?.holdersBps ?? SPLIT.holdersBps) / 100}%`], ['Last round', rd.length ? day(rd.at(-1).at) : 'none yet']]);
}

/* ---------- books and rounds ---------- */
function paintBooks(r) {
  if (!$('#booksRows')) return;
  const t = r.books?.totals || {}, rows = r.books?.entries || [];
  const rehearsing = S.mode === 'rehearsal';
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
  if (!$('#roundRows')) return;
  const rd = r.rounds || [];
  $('#roundsTag').textContent = S.mode === 'rehearsal' ? 'Rehearsal round, nothing paid' : 'Holder rounds';
  $('#roundsDot').classList.toggle('live', rd.length > 0);
  $('#roundsAt').textContent = rd.length ? `${rd.length} round${rd.length > 1 ? 's' : ''}` : '';
  $('#roundRows').innerHTML = rd.length
    ? rd.slice().reverse().map((x) => `<tr><td>Round ${x.n} · ${day(x.at)}</td><td class="num">${zatT(x.mined)} ZEC</td><td class="num">${x.prepaid ? 'prepaid' : `${zatT(x.costs)} ZEC`}</td><td class="num"><b>${zatT(x.holders)} ZEC</b></td><td class="num">${zatT(x.retained)} ZEC</td><td class="num">${nf(x.paid, 0)}${x.owed ? ` <span class="muted">+${x.owed} owed</span>` : ''}</td></tr>`).join('')
    : '<tr class="table-empty"><td colspan="6">No round yet. The first comes a month after the machine starts hashing.</td></tr>';
}

/* ---------- the whole room ---------- */
export function paintRoom(r) {
  if (S.mode === 'live') S.room = r;
  const rehearsing = S.mode === 'rehearsal';
  $('#roomCard').classList.toggle('is-rehearsal', rehearsing);
  const s = r.stage;
  $('#roomTag').textContent = rehearsing ? 'Rehearsal · bench stand-in, 30 days' : `Live · stage ${s.index + 1} of ${s.steps.length}`;
  $('#roomDot').classList.toggle('live', rehearsing || !!r.machine?.online);
  paintStages(r); paintCamera(r); paintMachine(r); paintSpark(r); paintTiles(r); paintBooks(r); paintRounds(r);
  const errs = r.errors && Object.keys(r.errors).length ? ` Not answering: ${Object.keys(r.errors).join(', ')}.` : '';
  $('#roomNote').textContent = rehearsing
    ? (r.note || 'Rehearsal. The machine readings come from the bench stand-in through the engine\u2019s real reader; pool, power and books are simulated at today\u2019s network. Nothing here happened on a chain.')
    : r.machine
      ? `Read ${ago(r.at)}${r.snapshot ? ' (snapshot)' : ''}. Network and price live.${errs}`
      : `Network and price are live. Machine, pool and power read from their sources once the machine is racked.${errs}`;
  S.onPaint?.(r);
}

async function show(m) {
  S.mode = m;
  $$('#roomMode button').forEach((b) => { const on = b.dataset.mode === m; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); });
  if (m === 'rehearsal') {
    if (!S.rehearsal) { try { S.rehearsal = await getJSON('/data/rehearsal.json'); } catch { S.mode = 'live'; return show('live'); } }
    paintRoom(S.rehearsal);
  } else paintRoom(S.room && S.room.mode === 'live' ? S.room : await liveRoom());
}

async function refresh() {
  const r = await liveRoom();
  if (r.network) S.net = { ...r.network, rewardZat: BigInt(r.network.rewardZat) };
  if (r.prices?.zec) S.price = { zec: r.prices.zec, sol: r.prices.sol, live: true };
  S.room = r;
  if (S.mode === 'live') paintRoom(r);
  S.onRefresh?.(r);
}

/** Starts the room: the Live / Rehearsal switch, the camera clock, the first read and one a minute after it. */
export function startRoom({ onPaint, onRefresh } = {}) {
  S.onPaint = onPaint || null; S.onRefresh = onRefresh || null;
  $$('#roomMode button').forEach((b) => b.addEventListener('click', () => show(b.dataset.mode)));
  const clock = $('#camClock');
  const tick = () => { clock.textContent = new Date().toISOString().slice(0, 19).replace('T', ' ') + ' UTC'; };
  tick(); setInterval(tick, 1000);
  addEventListener('resize', () => { const r = S.mode === 'live' ? S.room : S.rehearsal; if (r) paintSpark(r); });
  refresh();
  setInterval(() => { if (!document.hidden) refresh(); }, 60_000);
}
