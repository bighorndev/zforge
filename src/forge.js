// ZFORGE's arithmetic, shared by the engine and the page: the machine, what the Zcash network pays it, what its
// power costs, the published budget, and how mining proceeds are split once costs are paid. Pure functions, no I/O.
//
// Two kinds of number live here. Projections (what a machine should mine at today's network) are plain floats and
// are only ever shown as estimates. Money that moved (the books, the payouts) is BigInt zatoshis and cents, so a
// round adds up to the last unit.

export const ZAT = 100_000_000n; // zatoshis in a ZEC
export const zat = (zec) => BigInt(Math.round(Number(zec) * 1e8));
export const zecOf = (z) => Number(z) / 1e8;
export const zecText = (z) => (Number(z) / 1e8).toFixed(8).replace(/0+$/, '').replace(/\.$/, '');

/** The machine, from BITMAIN's own specification page (typical values: hashrate ±3%, power ±5%). */
export const MACHINE = {
  model: 'Antminer Z15 Pro',
  maker: 'BITMAIN',
  algorithm: 'Equihash',
  hashrate: 840_000, // Sol/s (840 KSol/s)
  watts: 2780, // on the wall at 25 °C
  efficiency: 3.31, // J per KSol
  boards: 3,
  chips: 18,
  fans: 4,
  sizeMm: [428, 195, 290],
  kg: 16.9,
  dBA: 75,
  input: '200 to 240 V AC, two cords of 10 A',
  workingC: [0, 40],
  source: 'https://support.bitmain.com/hc/en-us/articles/19259431024281-Z15-Pro-Specifications',
};

/** The pool the machine points at. 2Miners publishes every account's stats and payouts without a login. */
export const POOL = {
  name: '2Miners',
  scheme: 'PPLNS',
  fee: 0.01,
  minPayoutZat: 10_000_000n, // 0.1 ZEC, the pool's default
  stratum: 'stratum+tcp://zec.2miners.com:1010',
  api: 'https://zec.2miners.com/api',
  site: 'https://zec.2miners.com',
};

/** How a month of proceeds is split, published before the first round and the same for every round after it. */
export const SPLIT = {
  holdersBps: 7000, // 70% of what is left after costs goes to holders, in ZEC
  roundDays: 30, // one holder round a month
};

/* ------------------------------------------------------------------------------------------------ network */

/**
 * The network as the page and the engine use it: { hashrate (Sol/s), height, blocksPerDay, rewardZat (the miners'
 * coinbase per block, fees included), priceUsd, difficulty, at }. Built from Blockchair's stats and, when Blockchair
 * does not answer, from 2Miners' own node. Throws when neither gives a hashrate.
 */
export function readNetwork({ blockchair, twominers, poolBlocks } = {}) {
  const b = blockchair?.data, n = twominers?.nodes?.[0];
  const hashrate = Number(b?.hashrate_24h) || Number(n?.networkhashps) || 0;
  if (!(hashrate > 0)) throw new Error('no network hashrate in either source');
  const blocks24 = Number(b?.blocks_24h) || 0;
  const avgBlock = Number(n?.avgBlockTime) || 0;
  const blocksPerDay = blocks24 > 0 ? blocks24 : avgBlock > 0 ? 86_400 / avgBlock : 0;
  // the miners' share per block: issued in the last day over blocks in the last day, else the pool's last block
  let rewardZat = 0n;
  if (b?.inflation_24h && blocks24) rewardZat = BigInt(Math.round(Number(b.inflation_24h) / blocks24));
  const recent = [...(poolBlocks?.immature || []), ...(poolBlocks?.matured || [])].find((x) => Number(x.reward) > 0);
  if (!rewardZat && recent) rewardZat = BigInt(recent.reward);
  if (!blocksPerDay || !rewardZat) throw new Error('the network sources gave no block rate or reward');
  return {
    hashrate,
    height: Number(b?.best_block_height || n?.height || 0),
    difficulty: Number(b?.difficulty || n?.difficulty || 0),
    blocksPerDay,
    rewardZat,
    priceUsd: Number(b?.market_price_usd) || null,
    at: Date.now(),
  };
}

/* ------------------------------------------------------------------------------------------------ one machine */

/**
 * What a machine should mine and cost in a day. All inputs are plain numbers; the answer is an estimate:
 * the pool's luck moves a single machine's day by tens of percent either way.
 *   hashrate Sol/s, uptime 0..1, network { hashrate, blocksPerDay, rewardZat }, poolFee 0..1, priceUsd,
 *   watts, usdPerKwh.
 */
export function machineDay({ hashrate = MACHINE.hashrate, uptime = 0.97, network, poolFee = POOL.fee, priceUsd, watts = MACHINE.watts, usdPerKwh = 0.075 }) {
  const share = hashrate / network.hashrate;
  const gross = share * network.blocksPerDay * zecOf(network.rewardZat) * uptime;
  const zec = gross * (1 - poolFee);
  const kwh = (watts / 1000) * 24 * uptime;
  const powerUsd = kwh * usdPerKwh;
  const usd = zec * priceUsd;
  const powerZec = priceUsd > 0 ? powerUsd / priceUsd : 0;
  const netZec = zec - powerZec;
  return { share, grossZec: gross, poolFeeZec: gross - zec, zec, usd, kwh, powerUsd, powerZec, netZec, netUsd: netZec * priceUsd };
}

/** A month of that machine, split the published way. Negative months pay holders nothing. */
export function machineMonth(day, { holdersBps = SPLIT.holdersBps, days = SPLIT.roundDays } = {}) {
  const net = day.netZec * days;
  const holders = net > 0 ? (net * holdersBps) / 10_000 : 0;
  return { mined: day.zec * days, power: day.powerZec * days, net, holders, retained: net > 0 ? net - holders : 0, per1m: holders / 1000 };
}

/** Days until a machine's net output pays back `usd` of hardware and setup. Infinity when it never does. */
export const paybackDays = (usd, day) => (day.netUsd > 0 ? usd / day.netUsd : Infinity);

/* ------------------------------------------------------------------------------------------------ budget */

/**
 * The published budget for machine one. `basis` says how firm each line is: 'estimate' (from public prices on the
 * date given), 'quote' (a written quote is in hand), 'paid' (an invoice is in the books). Lines move from estimate
 * to quote to paid; the page shows which.
 */
export const HOSTING = { usdPerKwh: 0.075, months: 3, basis: 'estimate', note: 'Hosted Equihash miners at US and Nordic sites, December 2026: 4.5 to 8 cents a kWh, all in.' };

export function budget({ machineUsd = 11_200, hosting = HOSTING, contingencyBps = 500 } = {}) {
  const hostingUsd = Math.round((MACHINE.watts / 1000) * 24 * 30.4 * hosting.months * hosting.usdPerKwh);
  const lines = [
    { key: 'machine', label: 'Antminer Z15 Pro, 840 KSol/s', usd: machineUsd, basis: 'estimate', note: 'Recent listings for a new unit run from $6,900 to $12,300. Budgeted near the top until a quote is in.' },
    { key: 'freight', label: 'Freight, insurance and import duty', usd: 650, basis: 'estimate', note: '16.9 kg net, 18.8 kg boxed.' },
    { key: 'hosting', label: `Hosting, first ${hosting.months} months of power`, usd: hostingUsd, basis: hosting.basis, note: `${MACHINE.watts} W around the clock at ${(hosting.usdPerKwh * 100).toFixed(1)} cents a kWh.` },
    { key: 'room', label: 'Camera, metered power strip and network', usd: 250, basis: 'estimate', note: 'What makes the mining room public.' },
  ];
  const sub = lines.reduce((s, l) => s + l.usd, 0);
  lines.push({ key: 'spare', label: 'Spare fans and contingency', usd: Math.round((sub * contingencyBps) / 10_000), basis: 'estimate', note: `${contingencyBps / 100}% of the lines above.` });
  return { lines, totalUsd: lines.reduce((s, l) => s + l.usd, 0) };
}

/** How far the fees have funded the budget. `received` is what the books say was raised in USD, `waiting` the
 *  value of fees not yet converted. */
export function funding(total, { receivedUsd = 0, waitingUsd = 0 } = {}) {
  const have = receivedUsd + waitingUsd;
  return { have, left: Math.max(0, total - have), pct: total > 0 ? Math.min(1, have / total) : 0, done: have >= total };
}

/** Days of trading it takes to fund what is left, at a daily volume (USD) and a creator fee rate (bps). */
export const daysToFund = (leftUsd, volumeUsd, feeBps) => (volumeUsd > 0 && feeBps > 0 ? leftUsd / ((volumeUsd * feeBps) / 10_000) : Infinity);

/* ------------------------------------------------------------------------------------------------ settle */

/**
 * Settles one round of proceeds, in zatoshis. `mined` is ZEC the pool paid in the round, `costs` the ZEC sold or
 * set aside to pay the round's power and hosting bills, `carry` a shortfall carried from an earlier round (a month
 * whose costs beat its mining). Costs come first, always: holders share only what is left.
 */
export function settle({ mined, costs, carry = 0n, holdersBps = SPLIT.holdersBps }) {
  for (const [k, v] of Object.entries({ mined, costs, carry })) if (typeof v !== 'bigint' || v < 0n) throw new Error(`${k} is a non-negative zatoshi amount`);
  if (!Number.isInteger(holdersBps) || holdersBps < 0 || holdersBps > 10_000) throw new Error('holdersBps is 0 to 10000');
  const left = mined - costs - carry;
  if (left <= 0n) return { mined, costs, carryIn: carry, available: 0n, holders: 0n, retained: 0n, carryOut: -left };
  const holders = (left * BigInt(holdersBps)) / 10_000n;
  return { mined, costs, carryIn: carry, available: left, holders, retained: left - holders, carryOut: 0n };
}
