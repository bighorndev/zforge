// A stand-in Z15 Pro for the bench: answers on the same two doors as the real machine (the web interface's CGI
// pages behind digest login, and the cgminer API on a TCP port) with numbers that drift the way a running unit's do.
// It is how the engine and the room are tested before there is a machine. It is not a machine and never mines.
//   node tools/bench-z15.mjs [webPort=11412] [apiPort=11413]
//   import { startBench } from './tools/bench-z15.mjs' for tests
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { createServer as createTcp } from 'node:net';
import { fileURLToPath } from 'node:url';

const md5 = (s) => createHash('md5').update(s).digest('hex');
const REALM = 'antMiner Configuration';

export function benchState({ seed = 7, ideal = 840, startedAt = Date.now(), poolUser = 't1BenchStandInAddressNotARealOne111.bench' } = {}) {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const st = { startedAt, accepted: 0, rejected: 0, stale: 0, hw: [0, 0, 0], fault: null, poolUser };
  st.read = (now = Date.now()) => {
    const elapsed = Math.max(1, Math.round((now - st.startedAt) / 1000));
    const warm = Math.min(1, elapsed / 240); // boards ramp over the first four minutes
    const boards = [0, 1, 2].map((i) => {
      const dead = st.fault === `board${i}`;
      const rate = dead ? 0 : (ideal / 3) * warm * (0.975 + rnd() * 0.05);
      const chip = dead ? 0 : Math.round(58 + 16 * warm + rnd() * 3 + i);
      if (!dead && rnd() < 0.08) st.hw[i] += 1;
      return { index: i, rate, chip, pcb: dead ? 0 : chip - 9 - Math.round(rnd() * 2) };
    });
    const fanBase = st.fault === 'fan' ? 0 : 5600 + 600 * warm;
    const fans = [0, 1, 2, 3].map((k) => (st.fault === 'fan' && k === 2 ? 0 : Math.round(fanBase + rnd() * 120)));
    const now5s = boards.reduce((a, b) => a + b.rate, 0);
    st.accepted += Math.round(now5s / 40); st.stale += rnd() < 0.1 ? 1 : 0; st.rejected += rnd() < 0.02 ? 1 : 0;
    return { elapsed, boards, fans, now5s, avg: ideal * warm * 0.998, m30: ideal * warm * (0.99 + rnd() * 0.02) };
  };
  return st;
}

const r2 = (x) => Math.round(x * 100) / 100;
export function webPages(st, now) {
  const r = st.read(now);
  const STATUS = { STATUS: 'S', when: Math.round(now / 1000), Msg: '', api_version: '1.0.0' };
  const INFO = { miner_version: 'bench-standin.1', CompileTime: 'bench', type: 'Antminer Z15 Pro' };
  return {
    summary: { STATUS: { ...STATUS, Msg: 'summary' }, INFO, SUMMARY: [{ elapsed: r.elapsed, rate_5s: r2(r.now5s), rate_30m: r2(r.m30), rate_avg: r2(r.avg), rate_ideal: 840, rate_unit: 'KSol/s', hw_all: st.hw.reduce((a, b) => a + b, 0), bestshare: 0, status: [{ type: 'rate', status: r.boards.some((b) => !b.rate) ? 'e' : 's', code: 0, msg: r.boards.some((b) => !b.rate) ? 'chain lost' : '' }, { type: 'network', status: 's', code: 0, msg: '' }, { type: 'fans', status: r.fans.some((f) => !f) ? 'e' : 's', code: 0, msg: r.fans.some((f) => !f) ? 'fan lost' : '' }, { type: 'temp', status: 's', code: 0, msg: '' }] }] },
    stats: { STATUS: { ...STATUS, Msg: 'stats' }, INFO, STATS: [{ elapsed: r.elapsed, rate_5s: r2(r.now5s), rate_30m: r2(r.m30), rate_avg: r2(r.avg), rate_ideal: 840, rate_unit: 'KSol/s', chain_num: 3, fan_num: 4, fan: r.fans, hwp_total: 0.0007, 'miner-mode': 0, 'freq-level': 100, chain: r.boards.map((b, i) => ({ index: i, freq_avg: 500, rate_ideal: 280, rate_real: r2(b.rate), asic_num: 6, temp_pic: [b.pcb, b.pcb, b.pcb + 1, b.pcb + 1], temp_pcb: [b.pcb, b.pcb + 1, b.pcb + 3, b.pcb + 4], temp_chip: [b.chip, b.chip + 1, b.chip + 3, b.chip + 4], hw: st.hw[i], eeprom_loaded: true, sn: `BENCH${i}`, hwp: 0.0007 })) }] },
    pools: { STATUS: { ...STATUS, Msg: 'pools' }, INFO, POOLS: [{ index: 0, url: 'stratum+tcp://zec.2miners.com:1010', user: st.poolUser, status: 'Alive', priority: 0, getworks: r.elapsed, accepted: st.accepted, rejected: st.rejected, discarded: 0, stale: st.stale, diff: '256', diff1: 0, diffa: st.accepted * 256, diffr: 0, diffs: 0, lsdiff: 256, lstime: '0:00:04' }] },
  };
}

export function apiReply(st, now) {
  const r = st.read(now);
  const S = (msg) => [{ STATUS: 'S', When: Math.round(now / 1000), Code: 11, Msg: msg, Description: 'bmminer bench' }];
  const stats = { Elapsed: r.elapsed, 'KSol 5s': r2(r.now5s), 'KSol av': r2(r.avg), rate_unit: 'KSol', total_rateideal: 840, fan_num: 4 };
  r.fans.forEach((f, i) => { stats[`fan${i + 1}`] = f; });
  r.boards.forEach((b, i) => { stats[`chain_rate${i + 1}`] = String(r2(b.rate)); stats[`chain_acn${i + 1}`] = 6; stats[`temp${i + 1}`] = b.pcb; stats[`temp2_${i + 1}`] = b.chip; stats[`chain_hw${i + 1}`] = st.hw[i]; });
  return {
    summary: [{ STATUS: S('Summary'), SUMMARY: [{ Elapsed: r.elapsed, 'KSol 5s': r2(r.now5s), 'KSol 30m': r2(r.m30), 'KSol av': r2(r.avg), Accepted: st.accepted, Rejected: st.rejected, Stale: st.stale, 'Device Hardware%': 0.0007 }], id: 1 }],
    stats: [{ STATUS: S('CGMiner stats'), STATS: [{ BMMiner: 'bench-standin.1', Miner: 'bench', Type: 'Antminer Z15 Pro' }, stats], id: 1 }],
    pools: [{ STATUS: S('Pools'), POOLS: [{ POOL: 0, URL: 'stratum+tcp://zec.2miners.com:1010', Status: 'Alive', User: st.poolUser, Accepted: st.accepted, Rejected: st.rejected, Stale: st.stale }], id: 1 }],
  };
}

export function startBench({ webPort = 11412, apiPort = 11413, user = 'root', pass = 'root', host = '127.0.0.1', ...o } = {}) {
  const st = benchState(o);
  const nonces = new Set();
  const web = createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    const name = /^\/cgi-bin\/(summary|stats|pools)\.cgi$/.exec(path)?.[1];
    if (!name) { res.writeHead(404).end(); return; }
    const auth = req.headers.authorization || '';
    const f = {};
    for (const m of auth.replace(/^Digest\s+/i, '').matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]*))/g)) f[m[1]] = m[2] ?? m[3];
    const ok = f.nonce && nonces.has(f.nonce) && f.username === user && f.uri === req.url
      && f.response === md5(`${md5(`${user}:${REALM}:${pass}`)}:${f.nonce}:${f.nc}:${f.cnonce}:${f.qop}:${md5(`${req.method}:${f.uri}`)}`);
    if (!ok) {
      const nonce = randomBytes(12).toString('hex'); nonces.add(nonce);
      res.writeHead(401, { 'www-authenticate': `Digest realm="${REALM}", nonce="${nonce}", qop="auth"` }).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(webPages(st, Date.now())[name]));
  });
  const api = createTcp((sock) => {
    let buf = '';
    sock.on('data', (b) => {
      buf += b;
      let cmd;
      try { cmd = JSON.parse(buf).command; } catch { return; }
      const all = apiReply(st, Date.now());
      const parts = String(cmd).split('+').filter((c) => all[c]);
      const out = parts.length === 1 ? all[parts[0]][0] : Object.fromEntries(parts.map((c) => [c, all[c]]));
      sock.end(JSON.stringify(out) + '\0');
    });
    sock.on('error', () => {});
  });
  return new Promise((ok) => {
    let n = 0;
    const done = () => { if (++n === 2) ok({ st, web, api, webPort: web.address().port, apiPort: api.address().port, close: () => Promise.all([new Promise((r) => web.close(r)), new Promise((r) => api.close(r))]) }); };
    web.listen(webPort, host, done);
    api.listen(apiPort, host, done);
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [w = 11412, a = 11413] = process.argv.slice(2).map(Number);
  startBench({ webPort: w, apiPort: a }).then((b) => console.log(`bench stand-in Z15 Pro: web http://127.0.0.1:${b.webPort}/cgi-bin/summary.cgi (root/root), api tcp 127.0.0.1:${b.apiPort}`));
}
