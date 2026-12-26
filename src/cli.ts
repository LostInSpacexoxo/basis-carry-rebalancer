#!/usr/bin/env node
import { parseArgs } from "node:util";
import {
  CarryError,
  check,
  disclosure,
  exchanges,
  type Exchange,
} from "./model.js";
import { scan, plan } from "./market.js";
import { rebalance } from "./execute.js";
import { journal } from "./journal.js";

const help = `basis-carry-rebalancer 0.1.0
  scan [--base BTC] [--exchange all|name[,name]] [--fee-bps 40]
  plan --exchange name --base BTC <position>
  rebalance --exchange name --base BTC <position> [limits] [--strategy ioc|post-ioc]
  journal [--journal PATH]

Position (USD-equivalent, positive short size, ratios as fractions)
  --spot-qty N --short-qty N --margin-usd N --spot-entry N --perp-entry N
  --target-notional-usd N --drift-bps N --min-margin-ratio N --max-margin-ratio N
Limits (dry-run defaults 10000 USD gross, 25 bps)
  --max-notional-usd N --max-leg-slip-bps N --allow-exchanges CSV --allow-symbols CSV
Rebalance simulates unless --live --confirm-live, all limits and --idempotency-key ID are supplied.
  --journal PATH defaults to basis-carry.jsonl. Credentials via environment only.
Venues: ${exchanges.join(", ")}
${disclosure}`;

const names = [
  "exchange",
  "base",
  "fee-bps",
  "spot-qty",
  "short-qty",
  "margin-usd",
  "spot-entry",
  "perp-entry",
  "target-notional-usd",
  "drift-bps",
  "min-margin-ratio",
  "max-margin-ratio",
  "strategy",
  "max-notional-usd",
  "max-leg-slip-bps",
  "allow-exchanges",
  "allow-symbols",
  "idempotency-key",
  "journal",
];
async function main() {
  const args = process.argv.slice(2);
  if (
    args.includes("--live") &&
    args.some((x) => x.toLowerCase().includes("hyperliquid"))
  )
    console.error(disclosure);
  if (!args.length || args.includes("--help")) return help;
  const cmd = args.shift();
  const { values, tokens } = parseArgs({
    args,
    tokens: true,
    options: {
      ...Object.fromEntries(names.map((name) => [name, { type: "string" }])),
      live: { type: "boolean" },
      "confirm-live": { type: "boolean" },
    },
  });
  const options = tokens.filter((t) => t.kind === "option");
  check(
    new Set(options.map((t) => t.name)).size === options.length,
    "Duplicate option",
  );
  const v = values as Record<string, string | boolean | undefined>;
  function arg(name: string) {
    const x = v[name];
    check(typeof x === "string" && x.length, "Missing --" + name);
    return x;
  }
  const optional = (name: string) =>
    v[name] === undefined ? undefined : arg(name);
  const live = v.live === true;
  check(
    live === (v["confirm-live"] === true) && (!live || cmd === "rebalance"),
    "Live mode requires rebalance --live --confirm-live",
  );
  const journalPath = optional("journal");
  if (cmd === "journal") return journal(journalPath);
  const feeBps = optional("fee-bps");
  if (cmd === "scan") {
    const list = optional("exchange") ?? "all";
    return scan({
      base: optional("base") ?? "BTC",
      exchanges: list === "all" ? exchanges : (list.split(",") as Exchange[]),
      feeBps,
    });
  }
  check(cmd === "plan" || cmd === "rebalance", "Unknown command");
  const position = {
    base: arg("base"),
    exchange: arg("exchange") as Exchange,
    feeBps,
    spotQty: arg("spot-qty"),
    shortQty: arg("short-qty"),
    marginUsd: arg("margin-usd"),
    spotEntry: arg("spot-entry"),
    perpEntry: arg("perp-entry"),
    targetNotionalUsd: arg("target-notional-usd"),
    driftBps: arg("drift-bps"),
    minMarginRatio: arg("min-margin-ratio"),
    maxMarginRatio: arg("max-margin-ratio"),
  };
  if (cmd === "plan") return plan(position);
  return rebalance({
    ...position,
    dryRun: !live,
    journalPath,
    idempotencyKey: optional("idempotency-key"),
    strategy: optional("strategy") as "ioc" | "post-ioc" | undefined,
    maxNotionalUsd: optional("max-notional-usd"),
    maxLegSlipBps: optional("max-leg-slip-bps"),
    allowExchanges: optional("allow-exchanges")?.split(",") as
      Exchange[] | undefined,
    allowSymbols: optional("allow-symbols")?.split(","),
  });
}
try {
  const result = await main();
  console.log(
    typeof result === "string" ? result : JSON.stringify(result, null, 2),
  );
} catch (e) {
  console.error(
    e instanceof CarryError
      ? e.message
      : "Invalid arguments or request failed. See --help.",
  );
  process.exitCode = 1;
}
