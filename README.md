# basis-carry-rebalancer

TypeScript ESM library and CLI for a long spot position hedged by a short linear perpetual on the same exchange. Node.js 20+. Scanning, planning and simulation use public data without keys.

**Hyperliquid disclosure** — `@siebly/hyperliquid-api` uses referral code **SIEBLY** and requests **0.1% builder-fee approval**. With a main-wallet signer the SDK may request approval automatically. API wallets cannot grant it. Approval persists until changed or revoked. Review the [SDK's builder and referral behavior](https://github.com/sieblyio/hyperliquid-api#readme) before live use.

## Quick start

From a checkout, run these Bash commands. The example opens a simulated hedge. Replace the position values with your own for planning.

```bash
npm ci --ignore-scripts
npm run build
node dist/cli.js --help
node dist/cli.js scan --base BTC
node dist/cli.js scan --base ETH --exchange gateio,kucoin,okx --fee-bps 50

position=(--exchange binance --base BTC --spot-qty 0 --short-qty 0
  --margin-usd 400 --spot-entry 100000 --perp-entry 100100
  --target-notional-usd 1000 --drift-bps 10
  --min-margin-ratio 0.15 --max-margin-ratio 0.55)
node dist/cli.js plan "${position[@]}"
node dist/cli.js rebalance "${position[@]}" --strategy post-ioc
node dist/cli.js journal
```

To install the built package in another project, run `npm pack` here, then `npm install --ignore-scripts /path/to/basis-carry-rebalancer-0.1.0.tgz` there. Run `npx basis-carry-rebalancer --help` or import it.

```js
import { scan, plan, rebalance, journal } from "basis-carry-rebalancer";

const quotes = await scan({ base: "BTC" });
const position = {
  exchange: "binance",
  base: "BTC",
  spotQty: "0",
  shortQty: "0",
  marginUsd: "400",
  spotEntry: "100000",
  perpEntry: "100100",
  targetNotionalUsd: "1000",
  driftBps: "10",
  minMarginRatio: "0.15",
  maxMarginRatio: "0.55",
};
const preview = await plan(position);
const simulation = await rebalance(position);
const events = journal();
```

## Reading the numbers

- Use uppercase base symbols and decimal strings. USD, USDC and USDT are treated at parity. Each scan row has an availability flag. Missing pairs, incomplete data and API failures produce unavailable rows.
- Basis is the perpetual mark or last price divided by spot mid, minus one, in bps. Funding APR uses the reported interval and 365 days, with positive funding income for the short. Carry APR assumes constant funding and one full basis convergence over a year, less `feeBps` (default 40 bps total round trip). Both APR fields are percentages. These estimates exclude borrowing, FX moves and compounding. Include any builder fees in your estimate.
- Enter both quantities as nonnegative base units, with positive entry prices. Drift is signed net base times mid divided by target USD, in bps. The trend compares absolute entry and current basis. Unrealized PnL excludes fees and funding.
- Margin equity equals the supplied perpetual collateral balance **before unrealized PnL** plus short PnL. The margin ratio is equity divided by current perpetual exposure. Utilization is required minimum margin divided by equity. Undefined ratios are null. The planner reports projected collateral shortfall or excess. It never transfers collateral or changes leverage settings directly.
- A drift or target deviation at the threshold, or margin outside the band, triggers sizing. The target rounds down to a common base lot. Each order has a venue quantity (possibly contracts), base quantity and tick-rounded limit. A balanced position can have zero legs. Execution rejects a residual delta after rounding and requires projected margin at or above the minimum. Below minimum, only a restorative short reduction can proceed.

## Execution and recovery

**Dry-run is the default.** Simulation assumes fills at rounded top-of-book limits with sufficient depth, including an unfilled maker phase for `post-ioc`. It does not check private balances. Use current positions and the correct account mode. Partial fills, latency, liquidation and price moves can leave unhedged exposure.

Live CLI submission requires **both** `--live --confirm-live`. The library requires literal `dryRun: false`. Both require an explicit idempotency key and all four limits. For example, these additional Bash arguments still simulate without the live flags.

```bash
node dist/cli.js rebalance "${position[@]}" --strategy ioc \
  --max-notional-usd 2200 --max-leg-slip-bps 15 \
  --allow-exchanges binance --allow-symbols BTC --idempotency-key example-dry-001
```

- `maxNotionalUsd` caps both target USD and gross planned trades summed at the higher of reference and limit price per leg. `maxLegSlipBps` bounds each limit's distance from spot mid or perp mark/last. Simulation defaults to 10000 USD and 25 bps. `allowExchanges` and `allowSymbols` are exact arrays in JS and comma-separated lists on the CLI.
- Paired IOC sends limit orders concurrently. `post-ioc` checks maker orders after 750 ms, requests cancellation of open orders and sends only confirmed remaining quantities as IOC at the original limits. Unknown status or incomplete IOC fails the run. Cleanup targets only returned order IDs. Cancellation cannot reverse fills.
- Keep one persistent `--journal` / `journalPath` (default `basis-carry.jsonl`) on a local filesystem. Each transition replaces the JSONL file atomically under a lock with file and directory sync. Keys are hashed and single-use across modes in that file. A torn final record is ignored after intact records. A crashed writer's lock may take 30 seconds to expire.
- After failure or interruption, inspect `journal` for `uncertain`, `failed` or unfinished runs. Reconcile orders and fills at the exchange before planning again with a fresh key. A crash before acknowledgment can leave an order without a recorded ID. There is no automatic replay.

## SDKs and credentials

These Siebly SDKs make signing, types and reconnects easy to use. The adapters preserve SDK broker, referral and channel attribution. Credentials come only from the environment. Keep SDK tracing disabled. Use `<PREFIX>_API_KEY` and `<PREFIX>_API_SECRET` with the additional settings below. Ensure trading permissions, a funded spot account and compatible one-way linear perpetual settings. Some adapters request cross margin.

| Exchange    | npm                                                                              | GitHub                                                | Prefix and additional settings                                                           |
| ----------- | -------------------------------------------------------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Gate.io     | [gateio-api](https://www.npmjs.com/package/gateio-api)                           | [source](https://github.com/sieblyio/gateio-api)      | `GATEIO`                                                                                 |
| KuCoin      | [kucoin-api](https://www.npmjs.com/package/kucoin-api)                           | [source](https://github.com/sieblyio/kucoin-api)      | `KUCOIN`, `KUCOIN_API_PASSPHRASE`                                                        |
| Coinbase    | [coinbase-api](https://www.npmjs.com/package/coinbase-api)                       | [source](https://github.com/sieblyio/coinbase-api)    | `COINBASE`, CDP key name and PEM private key for Advanced Trade and Global derivatives   |
| Hyperliquid | [@siebly/hyperliquid-api](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [source](https://github.com/sieblyio/hyperliquid-api) | Only `HYPERLIQUID_PRIVATE_KEY`. Spot lookup also accepts U-prefixed tokens such as UBTC. |
| Kraken      | [@siebly/kraken-api](https://www.npmjs.com/package/@siebly/kraken-api)           | [source](https://github.com/sieblyio/kraken-api)      | `KRAKEN` and `KRAKEN_FUTURES`                                                            |
| HTX         | [@siebly/htx-api](https://www.npmjs.com/package/@siebly/htx-api)                 | [source](https://github.com/sieblyio/htx-api)         | `HTX`, `HTX_ACCOUNT_ID`, cross orders request 1×                                         |
| Binance     | [binance](https://www.npmjs.com/package/binance)                                 | [source](https://github.com/sieblyio/binance)         | `BINANCE`                                                                                |
| Bybit       | [bybit-api](https://www.npmjs.com/package/bybit-api)                             | [source](https://github.com/sieblyio/bybit-api)       | `BYBIT`                                                                                  |
| OKX         | [okx-api](https://www.npmjs.com/package/okx-api)                                 | [source](https://github.com/sieblyio/okx-api)         | `OKX`, `OKX_API_PASSPHRASE`                                                              |
| Bitget      | [bitget-api](https://www.npmjs.com/package/bitget-api)                           | [source](https://github.com/sieblyio/bitget-api)      | `BITGET`, `BITGET_API_PASSPHRASE`                                                        |

## Verification

Run `npm run typecheck`, `npm run build`, `npm run lint`, `npm test` and `npm run verify:package`. Offline tests redirect SDK traffic to HTTP loopback and generate disposable signing material. The package check installs a temporary tarball with scripts disabled. `BASIS_CARRY_LIVE_DATA=1 npm run test:live` explicitly contacts all ten public markets for BTC and fails on unavailable venues. Without the flag it exits 2.
