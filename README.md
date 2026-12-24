# ZFORGE

**[www.zforge.cash](https://www.zforge.cash)** · [@zforgedotcash on X](https://x.com/zforgedotcash) · CA `D7ptQppaNSMreo4fPHZJoDYkm2csnh4f9KrEGoKspump`

Creator fees build the machines. The machines mine Zcash. Hardware, hashrate and ZEC distributions tracked publicly.

ZFORGE is a Solana coin whose creator fees pay for a real Zcash mining machine, an Antminer Z15 Pro, and its power.
The machine mines ZEC around the clock. After power and hosting are paid, a disclosed share of what it mined goes to
holders, in shielded ZEC. The site is the machine's mining room: camera, hashrate, pool account, power draw, ZEC
received and every payout, each read from its source.

**The mining room is at [www.zforge.cash/room](https://www.zforge.cash/room).** Besides the machine, it reads the coin on
Solana in your browser (mint, pump.fun curve, creator fees waiting), shows what any wallet holds and what that share
would earn in a month at today's network, and lets a holder register the shielded Zcash address their payouts go to,
by signing a plain message with their Solana wallet. Signing moves nothing and costs nothing.

**Anyone can launch a coin at [www.zforge.cash/launch](https://www.zforge.cash/launch).** It is an ordinary pump.fun coin
whose pump.fun creator is the forge, the wallet that created $ZFORGE. pump.fun keeps one creator-fee vault per creator,
so every coin launched there pays its creator fees into the same vault as $ZFORGE's, for the same machines. The launcher
signs one transaction in their own wallet (create plus an optional dev buy of up to 5 SOL) and pays only that; the forge
never signs anything to be named. The logo and details go to Arweave through ArDrive Turbo's free tier, straight from the
browser. A launched coin is listed in the room only after its creator reads as the forge on Solana.

**Status: stage 1 of 5, fees fill the budget.** No machine has been bought yet. The room's engine is built and tested
against a stand-in miner on the bench, and the site's "Rehearsal" switch shows the room running on it. Nothing in
rehearsal is real: it is always labelled as such.

## The loop

1. **Fees fill the budget.** Creator fees go toward a published budget: the machine, freight, three months of hosted
   power, a camera and a metered power strip, and 5% spare. About $13,184 today, every line an estimate until a quote
   or invoice replaces it.
2. **Machine ordered.** The invoice goes in the books, cited by its SHA-256.
3. **Racked and hashing.** The machine points at a public pool (2Miners, PPLNS, 1% fee). Its own readings go live.
4. **First pool payout.** The pool pays the mining address on Zcash.
5. **First holder round.** Once a month: power and hosting first, then 70% to holders and 30% kept for repairs,
   spares and the next machine. A month that does not cover its costs pays nothing, and the shortfall carries over.

Holders are weighted by their average balance over the month (read every half hour, at least 100,000 tokens), so
buying the day before pays almost nothing. Payouts go only to shielded Zcash addresses, registered by signing a plain
message with the holder's Solana wallet. Shares too small to send are owed, not dropped.

## Run it

You need Node 22 or newer. There are no dependencies (only `scripts/icons.mjs` needs sharp: `npm i --no-save sharp`).

```
npm test             36 checks: the money maths, the books, payout rounds, the miner readers, Zcash addresses, registration,
                     launches (creator is the forge, the listing check, curves)
npm run room         the engine and site on http://127.0.0.1:11411
npm run bench        a stand-in Z15 Pro: web pages on :11412 (login root/root), cgminer API on :11413
npm run rehearse     rebuilds web/data/rehearsal.json from the bench and today's network
node scripts/sim-launch.mjs   builds launch transactions and simulates them on mainnet (nothing is sent)
```

To read a real machine, set these before `npm run room`:

```
MINER_HOST MINER_USER MINER_PASS MINER_DOOR (web or api) MINER_PORT   the Antminer
POWER_KIND (shelly-switch or shelly-em1) POWER_HOST POWER_ID         the power meter
CAMERA_URL                                                         a JPEG snapshot URL
SOLANA_RPC_URL                                                     a paid Solana RPC, optional
ALLOW_NON_HOLDERS=1                                                local testing only: register wallets that hold none
```

Registration is `POST /api/register` with `{ wallet, zcash, at, signature }`; `GET /api/register?wallet=` says whether a
wallet is registered. The server rebuilds the message, checks it is under ten minutes old, that the address is
shielded, that the wallet signed it (Ed25519) and that the wallet holds the coin. The engine keeps registrations in
`.room/registrations/`; the live site keeps them in a private Vercel Blob store (`BLOB_READ_WRITE_TOKEN`), one new file per
registration, the newest one counting.

Launches are listed with `POST /api/launches` and `{ mint }`: the server reads the coin's pump.fun curve and lists it
only if its creator is the forge (409 while Solana has not shown it yet). `GET /api/launches` returns the forge and the
newest 60 coins. The forge is `FORGE` in `web/js/config.js`, or, left empty, the creator of $ZFORGE.

The coin, the mining address, the hosting price and the split live in `room.config.json`. The books are
`books.json` and `rounds.json`: an entry is accepted only with evidence anyone can check (a Solana signature, a Zcash
transaction id, or an invoice's SHA-256).

## What is where

| Path | What it does |
| --- | --- |
| `src/forge.js` | The machine's spec, the network, what one machine mines a day and a month, the budget, and `settle()`: costs first, then the split |
| `src/books.js` | The books: entry kinds, the evidence each needs, totals |
| `src/payout.js` | Holder rounds: time-weighted shares, dust carried over, ZIP-317 fees, batches of 40, ZIP-321 payment requests |
| `src/antminer.js` | Reads an Antminer's web pages or its cgminer API into one shape, with alerts for a dead board, a slow fan or heat |
| `src/pool.js` | Reads the 2Miners account of the mining address |
| `src/room.js` | Builds the mining room from everything above. Stages move only on evidence |
| `src/zaddr.js` | Zcash address rules, checked in the browser: only shielded addresses are accepted for payouts |
| `src/coin.js` | The coin on Solana over plain JSON-RPC: is it live, its curve and creator, creator fees waiting, what a wallet holds |
| `src/register.js` | Reads and verifies a signed payout-address registration |
| `src/launch.js` | Launching from the room: the create transaction naming the forge as creator, the dev buy quote, and the on-chain check before a coin is listed |
| `src/chain.js`, `src/route.js` | Solana and pump.fun building blocks: transactions, lookup tables, curves and fees, buys |
| `api/register.js`, `api/launches.js` | The live site's functions (Vercel): registration, and the list of launched coins |
| `engine/` | The local server: polls the machine, meter, camera, pool and network, keeps a day of history, serves the site |
| `tools/bench-z15.mjs` | The stand-in miner the engine and tests are run against |
| `web/` | The site: the homepage (`index.html`, its sections at `/how-it-works`, `/numbers`, `/books`, `/payouts`, `/before-you-buy`) and the mining room dashboard (`room.html`, at `/room`, its launch panel at `/launch`). `web/js/wallet.js` connects any Wallet Standard wallet; `web/js/launch.js` and `web/js/host.js` build the launch and store its metadata on Arweave. `scripts/publish.mjs` copies it with `src/` and `api/` to Vercel; the browser reads the network, prices, pool and coin itself |

## Sources

- Machine spec: [BITMAIN, Z15 Pro specifications](https://support.bitmain.com/hc/en-us/articles/19259431024281-Z15-Pro-Specifications)
  (840 KSol/s, 2,780 W).
- Network: [Blockchair](https://api.blockchair.com/zcash/stats) and [2Miners](https://zec.2miners.com/api/stats).
- Prices: NEAR Intents 1Click.
- Solana: public RPC (publicnode, then api.mainnet-beta).
- Launch metadata: Arweave through [ArDrive Turbo](https://ardrive.io) (free under 105 KiB).

## Before you buy

Mining is paid in ZEC and moves with the network's total hashrate and ZEC's price. Payouts can be zero. Machines wear
out, and Zcash's block reward halves about every four years. Creator fees build hardware; they are never paid out.
ZFORGE is independent and not affiliated with BITMAIN, 2Miners, the Zcash Foundation, Electric Coin Company or
pump.fun. Nothing here is financial advice.

## License

MIT
