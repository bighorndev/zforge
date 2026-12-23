// Reading an Antminer. Two doors into the same machine, and one shape out of both:
//   web   the miner's own web interface: /cgi-bin/summary.cgi, stats.cgi and pools.cgi, JSON behind HTTP digest
//         login (root / root until it is changed). Current BITMAIN firmware answers here.
//   api   the cgminer-style API on TCP 4028 ({"command":"summary+stats+pools"}), where older firmware answers.
// Firmware differs in field names and units between models and versions, so every reader below looks for a value
// by the shapes seen in the field and leaves it null when it is not there, rather than guessing.

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
const first = (o, keys) => { for (const k of keys) if (o && o[k] != null && o[k] !== '') return o[k]; return null; };
const byPattern = (o, re) => { for (const k of Object.keys(o || {})) if (re.test(k)) return o[k]; return null; };

/** Converts a rate in `unit` to Sol/s. Equihash firmware reports KSol/s; some builds label it GH/s or H/s. */
export function toSols(value, unit) {
  const v = num(value);
  if (v == null) return null;
  const u = String(unit || '').toLowerCase();
  if (/^k(sol|h)/.test(u)) return v * 1e3;
  if (/^m(sol|h)/.test(u)) return v * 1e6;
  if (/^g(sol|h)/.test(u)) return v * 1e9;
  if (/^(sol|h)/.test(u)) return v;
  return v * 1e3; // unlabelled Equihash rates are KSol/s
}

/**
 * The machine as ZFORGE shows it:
 * { model, online, hashrate: { now, avg30m, avg, ideal } (Sol/s), uptimeS, boards: [{ index, rate, ideal, chips,
 *   tempChip, tempPcb, errors }], fans: [rpm], tempMax, errorRate, pool: { url, user, status, accepted, rejected,
 *   stale } | null, alerts: [text], firmware }
 */
export function fromWeb({ summary, stats, pools } = {}) {
  const s = summary?.SUMMARY?.[0] || {}, st = stats?.STATS?.[0] || {};
  const unit = s.rate_unit || st.rate_unit || 'KSol/s';
  const boards = (st.chain || []).map((c) => ({
    index: num(c.index),
    rate: toSols(first(c, ['rate_real', 'rate']), unit),
    ideal: toSols(c.rate_ideal, unit),
    chips: num(c.asic_num),
    tempChip: maxOf(c.temp_chip),
    tempPcb: maxOf(c.temp_pcb),
    errors: num(c.hw),
  }));
  const fans = (st.fan || []).map(num).filter((x) => x != null);
  const alerts = (s.status || []).filter((x) => x && x.status && x.status !== 's').map((x) => `${x.type}: ${x.msg || x.status}`);
  return finish({
    model: summary?.INFO?.type || stats?.INFO?.type || null,
    firmware: summary?.INFO?.miner_version || null,
    hashrate: { now: toSols(s.rate_5s ?? st.rate_5s, unit), avg30m: toSols(s.rate_30m ?? st.rate_30m, unit), avg: toSols(s.rate_avg ?? st.rate_avg, unit), ideal: toSols(s.rate_ideal ?? st.rate_ideal, unit) },
    uptimeS: num(s.elapsed ?? st.elapsed),
    boards, fans, alerts,
    errorRate: num(st.hwp_total),
    pool: poolOf(pools?.POOLS),
  });
}

/** The same shape from a cgminer API reply to "summary+stats+pools" (or the three replies merged). */
export function fromApi(reply = {}) {
  const pick = (k) => reply[k]?.[0]?.[k.toUpperCase()] || reply[k.toUpperCase()] || null;
  const summary = (pick('summary') || [])[0] || {};
  const statsList = pick('stats') || [];
  const st = statsList.find((x) => byPattern(x, /^fan\d+$/i) != null || byPattern(x, /^chain_rate\d+$/i) != null) || statsList[1] || {};
  const model = statsList[0]?.Type || null;
  const rateKey = (re) => { for (const k of Object.keys(summary)) if (re.test(k)) return [summary[k], k]; return [null, '']; };
  const [r5, k5] = rateKey(/^(GHS|MHS|KHS|KSol|Sol|HS) ?5s$/i);
  const [ra, ka] = rateKey(/^(GHS|MHS|KHS|KSol|Sol|HS) ?av$/i);
  const [r30, k30] = rateKey(/^(GHS|MHS|KHS|KSol|Sol|HS) ?30m$/i);
  const unitOf = (k) => k.split(' ')[0].replace(/^HS$/i, 'Sol');
  const idealRaw = first(st, ['total_rateideal', 'rate_ideal']);
  const boards = [];
  for (let i = 1; i <= 16; i++) {
    const rate = st[`chain_rate${i}`];
    if (rate == null || rate === '') continue;
    boards.push({
      index: i - 1,
      rate: toSols(rate, st.rate_unit || unitOf(k5) || 'KSol'),
      ideal: null,
      chips: num(st[`chain_acn${i}`]),
      tempChip: num(first(st, [`temp_chip${i}`, `temp2_${i}`, `temp3_${i}`])),
      tempPcb: num(first(st, [`temp_pcb${i}`, `temp${i}`])),
      errors: num(st[`chain_hw${i}`]),
    });
  }
  const fans = [];
  for (let i = 1; i <= 8; i++) { const f = num(st[`fan${i}`]); if (f) fans.push(f); }
  const pools = pick('pools');
  return finish({
    model,
    firmware: statsList[0]?.BMMiner || statsList[0]?.CGMiner || null,
    hashrate: { now: toSols(r5, unitOf(k5)), avg30m: toSols(r30, unitOf(k30)), avg: toSols(ra, unitOf(ka)), ideal: toSols(idealRaw, st.rate_unit || unitOf(k5) || 'KSol') },
    uptimeS: num(summary.Elapsed ?? st.Elapsed),
    boards, fans, alerts: [],
    errorRate: num(summary['Device Hardware%']),
    pool: poolOf(pools),
  });
}

function maxOf(a) { const v = (Array.isArray(a) ? a : [a]).map(num).filter((x) => x != null && x > 0); return v.length ? Math.max(...v) : null; }

function poolOf(list) {
  const p = (list || []).find((x) => /alive/i.test(x.status || x.Status)) || (list || [])[0];
  if (!p) return null;
  return {
    url: p.url || p.URL || null,
    user: p.user || p.User || null,
    status: p.status || p.Status || null,
    accepted: num(p.accepted ?? p.Accepted),
    rejected: num(p.rejected ?? p.Rejected),
    stale: num(p.stale ?? p.Stale),
  };
}

function finish(m) {
  const temps = m.boards.flatMap((b) => [b.tempChip, b.tempPcb]).filter((x) => x != null);
  m.tempMax = temps.length ? Math.max(...temps) : null;
  if (m.hashrate.ideal == null && m.boards.some((b) => b.ideal != null)) m.hashrate.ideal = m.boards.reduce((s, b) => s + (b.ideal || 0), 0);
  m.online = (m.hashrate.now || 0) > 0;
  if (m.fans.some((f) => f < 1000)) m.alerts.push('a fan is below 1,000 rpm');
  if (m.tempMax != null && m.tempMax >= 85) m.alerts.push(`hot: ${m.tempMax} °C`);
  if (m.boards.some((b) => b.rate === 0)) m.alerts.push('a hash board is not hashing');
  return m;
}
