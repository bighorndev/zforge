// The mining room's engine and the site's server, in one process. It reads the machine, the meter and the camera on
// the hosting site's network, the pool, the network and prices online, and the coin's creator fees on Solana, and
// serves all of it as /api/room next to the page. Run it on a small computer racked beside the machine.
//   node engine/server.mjs [port=11411]
// Public settings: room.config.json and books.json. Secrets only from the environment:
//   MINER_HOST MINER_USER MINER_PASS MINER_DOOR MINER_PORT   the machine
//   POWER_KIND POWER_HOST POWER_ID                           the meter
//   CAMERA_URL                                               a JPEG snapshot URL (credentials allowed in it)
//   SOLANA_RPC_URL                                           a paid RPC, optional
//   ALLOW_NON_HOLDERS=1                                      local rehearsal only: register wallets that hold none
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { buildRoom } from '../src/room.js';
import { readMiner } from './miner.mjs';
import * as src from './sources.mjs';
import { readRegistration, verifyRegistration, record } from '../src/register.js';
import { tokenBalance } from '../src/coin.js';
import { isAddress } from '../src/chain.js';
import { checkLaunch, checkStatus, forgeOf } from '../src/launch.js';
import { CA, FORGE } from '../web/js/config.js';
import { readdir } from 'node:fs/promises';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB = join(ROOT, 'web'), LIB = join(ROOT, 'src'), STATE = join(ROOT, '.room');
const PORT = Number(process.argv[2] || process.env.PORT || 11411);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
try { os.setPriority(19); } catch { /* best effort: stay out of the way of the desktop */ }

const readJson = (f, d) => { try { return JSON.parse(readFileSync(join(ROOT, f), 'utf8')); } catch { return d; } };
const env = process.env;
const last = { network: null, prices: null, pool: null, machine: null, power: null, fees: null, camera: null, errors: {} };
let history = [];
try { history = JSON.parse(readFileSync(join(STATE, 'history.json'), 'utf8')); } catch { /* first run */ }

async function poll(name, fn) {
  try { last[name] = await fn(); delete last.errors[name]; } catch (e) { last.errors[name] = { message: e.message, at: Date.now() }; }
}
const every = (ms, fn) => { fn(); return setInterval(fn, ms); };

const cfg = () => readJson('room.config.json', {});
every(60_000, () => poll('network', src.network));
every(60_000, () => poll('prices', src.prices));
every(60_000, () => { const a = cfg().mining?.address; if (a) poll('pool', () => src.pool(a)); });
every(5 * 60_000, () => { const c = cfg().coin?.creator; if (c) poll('fees', () => src.creatorFees(c)); });
if (env.MINER_HOST) every(10_000, () => poll('machine', () => readMiner({ host: env.MINER_HOST, port: Number(env.MINER_PORT) || undefined, user: env.MINER_USER || 'root', pass: env.MINER_PASS || 'root', door: env.MINER_DOOR || 'web' })));
if (env.POWER_KIND) every(10_000, () => poll('power', () => src.power({ kind: env.POWER_KIND, host: env.POWER_HOST, id: Number(env.POWER_ID) || 0 })));
if (env.CAMERA_URL) every(10_000, () => poll('camera', () => src.cameraStill(env.CAMERA_URL)));

// one history point a minute, a day of them kept
every(60_000, async () => {
  const m = last.machine;
  if (!m || Date.now() - m.readAt > 120_000) return;
  history.push({ t: Date.now(), hr: Math.round(m.hashrate.now || 0), temp: m.tempMax, w: last.power?.watts ?? null });
  history = history.filter((p) => p.t > Date.now() - 86_400_000);
  await mkdir(STATE, { recursive: true });
  await writeFile(join(STATE, 'history.json'), JSON.stringify(history));
});

function room() {
  const c = cfg();
  const camera = env.CAMERA_URL ? { kind: 'still', src: '/cam.jpg', at: last.camera?.at || null } : c.camera?.kind === 'youtube' ? { kind: 'youtube', id: c.camera.id } : { kind: 'none' };
  const r = buildRoom({ cfg: c, entries: readJson('books.json', []), network: last.network, prices: last.prices, pool: last.pool, machine: last.machine, power: last.power, fees: last.fees, history: thin(history), camera, rounds: readJson('rounds.json', []) });
  r.errors = Object.fromEntries(Object.entries(last.errors).map(([k, v]) => [k, v.message]));
  return r;
}
// five-minute points for the page
const thin = (h) => h.filter((p, i) => i === h.length - 1 || Math.floor(p.t / 300_000) !== Math.floor((h[i + 1]?.t || 0) / 300_000));

// the pages: the site at /, its sections at clean paths, the mining room (the dashboard) at /room
const PAGES = { '/room': 'room.html', '/launch': 'room.html', '/how-it-works': 'index.html', '/numbers': 'index.html', '/books': 'index.html', '/payouts': 'index.html', '/before-you-buy': 'index.html' };
const MOVED = { '/dashboard': '/room', '/mining-room': '/room', '/room.html': '/room', '/index.html': '/' };
const json = (res, code, body) => res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
const REG = join(STATE, 'registrations'), LAUNCHES = join(STATE, 'launches');

// coins launched from the mining room, each checked on chain (its creator is the forge) before it is kept
async function launches(req, res) {
  let forge = '';
  try { forge = await forgeOf({ forge: FORGE, ca: CA }); } catch (e) { if (req.method === 'POST') return json(res, 503, { error: e.message }); }
  if (req.method === 'GET') {
    let names = [];
    try { names = (await readdir(LAUNCHES)).filter((n) => n.endsWith('.json')); } catch { /* none yet */ }
    const coins = (await Promise.all(names.map((n) => readFile(join(LAUNCHES, n), 'utf8').then(JSON.parse).catch(() => null)))).filter(Boolean);
    coins.sort((a, b) => String(b.listedAt).localeCompare(String(a.listedAt)));
    return json(res, 200, { forge, coins: coins.slice(0, 60) });
  }
  if (req.method !== 'POST') return json(res, 405, { error: 'GET the list, or POST { mint } to list a coin.' });
  let body = '';
  for await (const chunk of req) { body += chunk; if (body.length > 1024) return json(res, 413, { error: 'Too long.' }); }
  let mint = '';
  try { mint = String(JSON.parse(body)?.mint || ''); } catch { /* checked below */ }
  if (!isAddress(mint)) return json(res, 400, { error: 'That is not a coin address.' });
  if (existsSync(join(LAUNCHES, mint + '.json'))) return json(res, 200, { listed: true, mint, already: true });
  let coin;
  try { coin = await checkLaunch(mint, forge, { ca: CA }); } catch (e) { const status = checkStatus(e.message); return json(res, status, { error: status === 502 ? 'Solana did not answer. Try again in a moment.' : e.message }); }
  await mkdir(LAUNCHES, { recursive: true });
  await writeFile(join(LAUNCHES, mint + '.json'), JSON.stringify(coin, null, 2));
  return json(res, 200, { listed: true, ...coin });
}

async function register(req, res, url) {
  if (req.method === 'GET') {
    const w = url.searchParams.get('wallet') || '';
    if (!isAddress(w)) return json(res, 400, { error: 'That is not a Solana wallet address.' });
    try { const r = JSON.parse(await readFile(join(REG, w + '.json'), 'utf8')); return json(res, 200, { registered: true, at: r.at }); } catch { return json(res, 200, { registered: false }); }
  }
  if (req.method !== 'POST') return json(res, 405, { error: 'POST a signed registration.' });
  let body = '';
  for await (const chunk of req) { body += chunk; if (body.length > 4096) return json(res, 413, { error: 'Too long.' }); }
  let reg;
  try { reg = readRegistration(JSON.parse(body)); } catch (e) { return json(res, 400, { error: e.message }); }
  if (!(await verifyRegistration(reg))) return json(res, 401, { error: 'The signature does not match this wallet.' });
  const mint = cfg().coin?.ca;
  let held = 0n;
  try { held = await tokenBalance(reg.wallet, mint); } catch (e) { if (!env.ALLOW_NON_HOLDERS) return json(res, 502, { error: 'Could not read the wallet on Solana. Try again.' }); }
  if (held === 0n && !env.ALLOW_NON_HOLDERS) return json(res, 403, { error: 'This wallet holds no ZFORGE yet. Registration is for holders.' });
  await mkdir(REG, { recursive: true });
  await writeFile(join(REG, reg.wallet + '.json'), JSON.stringify(record(reg, held), null, 2));
  return json(res, 200, { registered: true, at: reg.at, zcash: reg.zcash });
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  let path = decodeURIComponent(url.pathname);
  if (path === '/api/launches') { await launches(req, res).catch((e) => json(res, 500, { error: e.message })); return; }
  if (path === '/api/register') { await register(req, res, url).catch((e) => json(res, 500, { error: e.message })); return; }
  if (MOVED[path]) { res.writeHead(308, { location: MOVED[path] }).end(); return; }
  if (PAGES[path]) path = '/' + PAGES[path];
  if (path === '/api/room') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(room()));
    return;
  }
  if (path === '/cam.jpg') {
    if (!last.camera) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': last.camera.type, 'cache-control': 'no-store' }).end(last.camera.bytes);
    return;
  }
  // static: web/, and the shared modules under /lib/ from src/. Plain names only.
  if (/(^|\/)\.|~|\\/.test(path)) { res.writeHead(404).end(); return; }
  const [base, rel] = path.startsWith('/lib/') ? [LIB, path.slice(5)] : [WEB, path.endsWith('/') ? path + 'index.html' : path];
  const file = normalize(join(base, rel));
  if (!file.startsWith(base + sep) || !TYPES[extname(file)] || !existsSync(file)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': TYPES[extname(file)], 'cache-control': 'no-store' }).end(await readFile(file));
}).listen(PORT, '127.0.0.1', () => console.log(`ZFORGE room on http://127.0.0.1:${PORT}/`));
