// The mining room as one JSON object: what the page draws, what the engine serves at /api/room and what a static
// copy ships as data/room.json. Built from whatever the readers have; anything not read yet is null, and the page
// says so instead of filling it in.
import { MACHINE, POOL, SPLIT, budget, funding, machineDay } from './forge.js';
import { totals, checkBooks, plain } from './books.js';

export const STEPS = [
  { key: 'funding', label: 'Fees fill the budget' },
  { key: 'ordered', label: 'Machine ordered' },
  { key: 'racked', label: 'Racked and hashing' },
  { key: 'paid', label: 'First pool payout' },
  { key: 'round', label: 'First holder round' },
];

/** Where the operation stands, from facts only: a stage only counts once the evidence for it exists. */
export function stageOf({ cfg = {}, machine, pool, t }) {
  let i = 0;
  if (cfg.stage === 'ordered' || (t && t.byLine?.machine > 0n)) i = 1;
  if (machine?.online || (pool && pool.hashrate?.now > 0)) i = 2;
  if (t && t.minedZat > 0n) i = 3;
  if (t && t.rounds > 0) i = 4;
  return { index: i, key: STEPS[i].key, steps: STEPS };
}

export function buildRoom({ mode = 'live', cfg = {}, entries = [], network = null, prices = null, pool = null, machine = null, power = null, fees = null, history = [], camera = null, rounds = [], at = Date.now() }) {
  const books = checkBooks(entries);
  const t = totals(books);
  const usdPerKwh = cfg.hosting?.usdPerKwh ?? 0.075;
  const b = budget({ hosting: { usdPerKwh, months: 3, basis: cfg.hosting?.basis || 'estimate' }, machineUsd: cfg.budget?.machineUsd ?? 11_200 });
  // money raised so far: dollars the books record, plus the fees not yet converted at today's SOL price
  const solPrice = prices?.sol || 0;
  const unconverted = t.unconvertedLamports + (fees ? fees.waitingLamports : 0n);
  const fund = funding(b.totalUsd, { receivedUsd: Number(t.raisedCents) / 100, waitingUsd: (Number(unconverted) / 1e9) * solPrice });
  const priceUsd = prices?.zec || network?.priceUsd || null;
  const expected = network && priceUsd ? machineDay({ network, priceUsd, usdPerKwh }) : null;
  let pw = power;
  if (!pw && machine?.online) pw = { watts: Math.round(MACHINE.watts * Math.min(1.05, (machine.hashrate.now || 0) / MACHINE.hashrate)), source: 'spec' };
  if (pw) pw = { ...pw, usdPerKwh, usdDay: (pw.watts / 1000) * 24 * usdPerKwh, kwhDay: (pw.watts / 1000) * 24 };
  return plain({
    v: 1,
    mode,
    at,
    stage: stageOf({ cfg, machine, pool, t }),
    coin: { ca: cfg.coin?.ca || '', symbol: cfg.coin?.symbol || 'ZFORGE' },
    machineSpec: MACHINE,
    poolSpec: { ...POOL, address: cfg.mining?.address || '' },
    split: { holdersBps: cfg.holdersBps ?? SPLIT.holdersBps, roundDays: SPLIT.roundDays },
    network,
    prices,
    expected,
    budget: { ...b, funding: fund, feesLamports: t.feesLamports, waitingLamports: fees?.waitingLamports ?? 0n },
    machine,
    pool,
    power: pw,
    books: { entries: books.map(({ base, ...e }) => e), totals: t },
    rounds,
    history,
    camera: camera || { kind: cfg.camera?.kind || 'none' },
  });
}
