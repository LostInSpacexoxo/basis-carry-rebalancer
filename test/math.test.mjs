import test from "node:test";
import assert from "node:assert/strict";
import { calculate } from "../dist/index.js";
import { snapshot, book } from "../dist/model.js";
const market = snapshot(
  "gateio",
  "BTC",
  book("BTC_USDT", 99.98, 100.02, ".01", ".001"),
  book("BTC_USDT", 100.98, 101.02, ".01", "1", ".003"),
  101,
  ".0001",
  8,
  20,
);
const position = {
  spotQty: "1",
  shortQty: ".9",
  marginUsd: "30",
  spotEntry: "90",
  perpEntry: "92",
  targetNotionalUsd: "120",
  driftBps: "10",
  minMarginRatio: ".1",
  maxMarginRatio: ".4",
};
test("short funding, convergence, delta and contract rounding", () => {
  const p = calculate(market, position);
  assert.equal(market.fundingAprPct, "10.95");
  assert.equal(market.carryAprPct, "11.75");
  assert.equal(p.basisTrend, "converging");
  assert.equal(p.deltaBase, "0.1");
  assert.equal(p.unrealizedPnlUsd, "1.9");
  assert.equal(p.equityUsd, "21.9");
  assert.deepEqual(
    p.legs.map((l) => [l.side, l.quantity, l.price]),
    [
      ["buy", "0.2", "100.02"],
      ["sell", "100", "100.98"],
    ],
  );
});
test("trim to the common lot and ignore tiny target changes", () => {
  const p = calculate(market, { ...position, targetNotionalUsd: "60.20" });
  assert.equal(p.targetBase, "0.6");
  assert.equal(p.legs[1].side, "buy");
  assert.equal(p.legs[1].quantity, "100");
  assert.equal(
    calculate(market, {
      ...position,
      spotQty: "1.2",
      shortQty: "1.2",
      targetNotionalUsd: "120.01",
    }).legs.length,
    0,
  );
});

test("signed drift, tick rounding, margin utilization and adverse funding", () => {
  const quote = snapshot(
    "okx",
    "BTC",
    book("BTC-USDT", "99.98", "100.02", ".05", ".01"),
    book("BTC-USDT-SWAP", "99.98", "100.02", ".05", "1", ".01"),
    100,
    "-.0002",
    8,
    20,
  );
  const p = calculate(quote, {
    ...position,
    spotQty: ".75",
    shortQty: "1",
    marginUsd: "20",
    spotEntry: "100",
    perpEntry: "100",
    targetNotionalUsd: "200",
  });
  assert.equal(p.deltaDriftBps, "-1250");
  assert.equal(p.marginRatio, "0.2");
  assert.equal(p.marginUtilization, "0.5");
  assert.equal(p.marginTopUpUsd, "0.05");
  assert.equal(p.projectedDeltaBase, "0");
  assert.deepEqual(
    p.legs.map((x) => x.price),
    ["100.05", "99.95"],
  );
  assert.equal(quote.carryAprPct, "-22.1");
});
