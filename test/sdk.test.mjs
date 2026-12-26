import "./loopback.cjs";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, generateKeyPairSync, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, appendFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { fixture, scenarioState } from "./fixtures.mjs";
import { exchanges, scan, rebalance, journal } from "../dist/index.js";

const folder = mkdtempSync(join(tmpdir(), "carry-"));
let venue, scenario;
const calls = [];
const server = createServer(async (req, res) => {
  let raw = "";
  for await (const buf of req) raw += buf;
  const url = new URL(req.url, "http://127.0.0.1");
  const path = url.pathname;
  const body = {
    ...Object.fromEntries(url.searchParams),
    ...(raw.startsWith("{")
      ? JSON.parse(raw)
      : Object.fromEntries(new URLSearchParams(raw))),
  };
  calls.push({ path, body, method: req.method, headers: req.headers });
  if (req.method === "DELETE") scenarioState.add(body.orderId);
  try {
    if (
      scenario === "uncertain" &&
      submitted(venue).length === 2 &&
      !submitted(venue).includes(calls.at(-1))
    )
      throw new Error("Uncertain");
    const result = fixture(venue, path, body, req.method, scenario);
    if (result === null) throw new Error("Rejected");
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(result));
  } catch {
    res.writeHead(400).end(process.env.BINANCE_API_SECRET);
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
process.env.MOCK_PORT = String(server.address().port);
after(() => {
  server.close();
  rmSync(folder, { recursive: true, force: true });
});
for (const x of [...exchanges, "kraken_futures"]) {
  const name = x.toUpperCase();
  process.env[name + "_API_KEY"] = randomUUID();
  process.env[name + "_API_SECRET"] = randomBytes(32).toString("base64");
  process.env[name + "_API_PASSPHRASE"] = randomUUID();
}
process.env.COINBASE_API_SECRET = generateKeyPairSync("ec", {
  namedCurve: "prime256v1",
}).privateKey.export({ type: "sec1", format: "pem" });
process.env.HYPERLIQUID_PRIVATE_KEY = "0x" + randomBytes(32).toString("hex");
process.env.HTX_ACCOUNT_ID = "1";

function request(exchange, mode = "normal") {
  venue = exchange;
  scenario = mode;
  calls.length = 0;
  scenarioState.clear();
  return {
    exchange,
    base: "BTC",
    spotQty: "0",
    shortQty: "0",
    spotEntry: "100",
    perpEntry: "100",
    marginUsd: "50",
    driftBps: "1",
    minMarginRatio: ".1",
    maxMarginRatio: ".6",
    targetNotionalUsd: "100",
    dryRun: false,
    maxNotionalUsd: "250",
    maxLegSlipBps: "5",
    allowExchanges: [exchange],
    allowSymbols: ["BTC"],
    idempotencyKey: randomUUID(),
    journalPath: join(folder, randomUUID() + ".jsonl"),
  };
}
const paths = {
  gateio: /\/orders$/,
  kucoin: /\/orders$/,
  coinbase: /\/orders$|private\/sell$/,
  hyperliquid: /^order$/,
  kraken: /AddOrder$|sendorder$/,
  htx: /place$|cross_order$/,
  binance: /\/order$/,
  bybit: /\/create$/,
  okx: /\/order$/,
  bitget: /place-order$/,
};
function submitted(exchange) {
  return calls.filter(
    (x) =>
      x.method === "POST" &&
      paths[exchange].test(x.body.action?.type ?? x.body.method ?? x.path),
  );
}
function attribution(exchange, orders) {
  for (const { body: b, path, headers: h } of orders) {
    switch (exchange) {
      case "gateio":
        assert.equal(h["x-gate-channel-id"], "gateapinode");
        break;
      case "kucoin":
        assert.equal(
          h["kc-api-partner"],
          path.includes("/hf/") ? "NODESDK" : "NODESDKFUTURES",
        );
        assert.ok(h["kc-api-partner-sign"]);
        break;
      case "coinbase":
        assert.match(b.client_order_id ?? b.params.label, /^cbnode/);
        assert.match(h["user-agent"], /^cbnode\//);
        break;
      case "hyperliquid":
        assert.deepEqual(b.action.builder, {
          b: "0x72f1ad41b790228c4bc4c08eb1e007bf6e4448c2",
          f: 100,
        });
        assert.ok(
          calls.some(
            (x) =>
              x.body.action?.type === "setReferrer" &&
              x.body.action.code === "SIEBLY",
          ),
        );
        break;
      case "kraken":
        assert.equal(b.broker, "AA56 N84G TOOP ELJQ");
        break;
      case "htx":
        assert.equal(b.channel_code, "AA8568bd0c");
        if (path.endsWith("/place"))
          assert.match(b["client-order-id"], /^AA8568bd0c/);
        break;
      case "binance":
        assert.ok(
          b.newClientOrderId.startsWith(
            path.startsWith("/fapi") ? "x-AmC1cKnh" : "x-C5MUFJUJ",
          ),
        );
        break;
      case "bybit":
        assert.equal(h["x-referer"], "bybitapinode");
        break;
      case "okx":
        assert.equal(b.tag, "159881cb7207BCDE");
        break;
      case "bitget":
        assert.equal(h["x-channel-api-code"], "hbnni");
        break;
    }
  }
}
for (const exchange of exchanges)
  test(exchange + " real signed orders and attribution", async () => {
    const input = request(exchange);
    const [quote] = await scan({ base: "BTC", exchanges: [exchange] });
    assert.equal(quote.spotMid, "100");
    assert.equal(
      quote.fundingAprPct,
      ["kraken", "hyperliquid"].includes(exchange) ? "87.6" : "10.95",
    );
    const result = await rebalance(input);
    assert.deepEqual(
      result.legs.map((l) => [l.side, l.baseQty]),
      [
        ["buy", "1"],
        ["sell", "1"],
      ],
    );
    const rows = journal(input.journalPath);
    assert.deepEqual(
      rows
        .filter((x) => x.state === "accepted")
        .map((x) => x.orderId)
        .sort(),
      ["101", "202"],
    );
    assert.equal(rows.at(-1).state, "complete");
    const orders = submitted(exchange);
    assert.equal(orders.length, 2);
    attribution(exchange, orders);
  });
test("failed peer cancels only the returned ID and redacts errors", async () => {
  const input = request("binance", "reject");
  await assert.rejects(
    rebalance(input),
    /^Error: Rebalance failed\. Reconcile orders and fills before retrying\.$/,
  );
  assert.deepEqual(
    calls.filter((x) => x.method === "DELETE").map((x) => x.body.orderId),
    ["101"],
  );
  assert.equal(journal(input.journalPath).at(-1).state, "failed");
  const raw = readFileSync(input.journalPath, "utf8");
  for (const field of ["BINANCE_API_SECRET", "BINANCE_API_KEY"])
    assert.ok(!raw.includes(process.env[field]));
});
test("maker partial fill then IOC only after own cancels", async () => {
  const input = request("binance", "fallback");
  await rebalance({ ...input, strategy: "post-ioc" });
  const orders = submitted(venue);
  assert.equal(orders.length, 4);
  attribution(venue, orders);
  assert.deepEqual(
    orders.slice(2).map((x) => x.body.quantity),
    ["0.6", "0.6"],
  );
  assert.deepEqual([...scenarioState].sort(), ["101", "202"]);
});
test("defaults, caps, margin and allowlists fail closed before signing", async () => {
  const input = request("binance");
  const dry = await rebalance({ ...input, dryRun: undefined });
  assert.equal(dry.dryRun, true);
  assert.equal(
    (
      await rebalance({
        ...input,
        dryRun: "false",
        idempotencyKey: randomUUID(),
      })
    ).dryRun,
    true,
  );
  for (const [options, reason] of [
    [{ maxLegSlipBps: ".99" }, /Slippage/],
    [{ maxNotionalUsd: "200" }, /Notional/],
    [{ marginUsd: "5" }, /margin/],
    [{ allowSymbols: ["ETH"] }, /Symbol/],
    [{ allowExchanges: [] }, /Exchange/],
    [{ maxNotionalUsd: undefined }, /Explicit live/],
  ]) {
    await assert.rejects(rebalance({ ...input, ...options }), reason);
  }
  assert.ok(calls.every((x) => x.method === "GET" && !x.body.signature));
});
test("torn journal tail, interrupted intent, duplicate guard and continued writes", async () => {
  const input = { ...request("binance"), dryRun: true };
  await rebalance(input);
  const rows = journal(input.journalPath);
  assert.deepEqual(
    rows.map((x) => x.state),
    ["started", "simulated", "simulated", "complete"],
  );
  const { writeFileSync } = await import("node:fs");
  writeFileSync(input.journalPath, JSON.stringify(rows[0]) + "\n");
  appendFileSync(input.journalPath, '{"state":"submitt');
  assert.deepEqual(journal(input.journalPath), rows.slice(0, 1));
  await assert.rejects(
    rebalance({ ...input, dryRun: false }),
    /already recorded/,
  );
  await rebalance({ ...input, idempotencyKey: randomUUID() });
  assert.equal(journal(input.journalPath).length, 5);
  assert.equal(submitted(venue).length, 0);
});
for (const exchange of exchanges)
  test(
    exchange + " uncertain fills cancel only the two owned maker orders",
    async () => {
      const input = request(exchange, "uncertain");
      await assert.rejects(
        rebalance({ ...input, strategy: "post-ioc" }),
        /Rebalance failed/,
      );
      const orders = submitted(exchange);
      assert.equal(orders.length, 2);
      attribution(exchange, orders);
      const ids = calls
        .filter(
          (x) =>
            x.method === "DELETE" ||
            /cancel/i.test(x.body.action?.type ?? x.body.method ?? x.path),
        )
        .map(({ body: b, path }) =>
          String(
            b.orderId ??
              b.ordId ??
              b.order_id ??
              b.txid ??
              b.params?.order_id ??
              b.order_ids?.[0] ??
              b.action?.cancels?.[0].o ??
              path.match(/\/(101|202)\b/)?.[1],
          ),
        );
      assert.deepEqual(ids.sort(), ["101", "202"]);
    },
  );

import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);
test("CLI is keyless, requires both live flags, enforces caps and rejects raw keys", async () => {
  const input = request("binance");
  const args = [
    "--exchange",
    "binance",
    "--base",
    "BTC",
    "--spot-qty",
    "0",
    "--short-qty",
    "0",
    "--margin-usd",
    "50",
    "--spot-entry",
    "100",
    "--perp-entry",
    "100",
    "--target-notional-usd",
    "100",
    "--drift-bps",
    "1",
    "--min-margin-ratio",
    ".1",
    "--max-margin-ratio",
    ".6",
    "--journal",
    input.journalPath,
  ];
  async function cli(...opts) {
    try {
      const { stdout } = await run(
        process.execPath,
        ["--require", "./test/loopback.cjs", "dist/cli.js", ...opts],
        { env: { MOCK_PORT: process.env.MOCK_PORT } },
      );
      return JSON.parse(stdout);
    } catch (e) {
      throw new Error(e.stderr);
    }
  }
  assert.equal((await cli("rebalance", ...args)).dryRun, true);
  assert.equal((await cli("plan", ...args)).legs.length, 2);
  assert.equal(
    (await cli("journal", "--journal", input.journalPath)).at(-1).state,
    "complete",
  );
  await assert.rejects(
    cli("rebalance", ...args, "--live"),
    /requires rebalance/,
  );
  await assert.rejects(
    cli("rebalance", ...args, "--confirm-live"),
    /requires rebalance/,
  );
  await assert.rejects(
    cli("rebalance", ...args, "--max-notional-usd", "150"),
    /Notional cap/,
  );
  await assert.rejects(
    cli("rebalance", ...args, "--max-leg-slip-bps", "0"),
    /Slippage cap/,
  );
  await assert.rejects(
    cli("rebalance", "--api-key", randomUUID()),
    /^Error: Invalid arguments or request failed. See --help.\s*$/,
  );
  await assert.rejects(
    cli("rebalance", "--exchange", "hyperliquid", "--live"),
    /SIEBLY.*0\.1%/,
  );
  assert.ok(calls.every((x) => x.method === "GET" && !x.body.signature));
});

test("signed trim restores the minimum ratio with a reduce-only buy", async () => {
  const input = {
    ...request("binance"),
    spotQty: "2",
    shortQty: "2",
    marginUsd: "15",
  };
  const result = await rebalance(input);
  assert.equal(result.marginState, "low");
  assert.equal(result.marginRatio, "0.075");
  assert.equal(result.projectedMarginRatio, "0.1499");
  const orders = submitted(venue);
  const spot = orders.find((x) => x.path.startsWith("/api/")).body;
  const perp = orders.find((x) => x.path.startsWith("/fapi/")).body;
  assert.equal(spot.side, "SELL");
  assert.equal(spot.price, "99.99");
  assert.equal(perp.side, "BUY");
  assert.equal(perp.price, "100.01");
  assert.equal(perp.reduceOnly, "true");
  attribution(venue, orders);
});
