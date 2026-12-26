import { Decimal } from "decimal.js";
import {
  check,
  positive,
  decimal,
  type Leg,
  type Snapshot,
  type Market,
} from "./model.js";

export interface Position {
  spotQty: string;
  shortQty: string;
  marginUsd: string;
  spotEntry: string;
  perpEntry: string;
  targetNotionalUsd: string;
  driftBps: string;
  minMarginRatio: string;
  maxMarginRatio: string;
}

// Euclid's algorithm works directly on finite decimal lot sizes.
function commonLot(a: Decimal, b: Decimal) {
  let x = a,
    y = b;
  while (!y.isZero()) [x, y] = [y, x.mod(y)];
  return a.div(x).mul(b);
}

export function calculate(quote: Snapshot, position: Position) {
  const spot = decimal(position.spotQty),
    short = decimal(position.shortQty),
    balance = decimal(position.marginUsd);
  const spotEntry = positive(position.spotEntry),
    perpEntry = positive(position.perpEntry);
  const target = positive(position.targetNotionalUsd),
    threshold = decimal(position.driftBps);
  const min = positive(position.minMarginRatio),
    max = positive(position.maxMarginRatio);
  check(
    spot.gte(0) &&
      short.gte(0) &&
      balance.gte(0) &&
      threshold.gte(0) &&
      threshold.lt(10000) &&
      min.lte(max),
    "Invalid position or margin band",
  );
  const mid = positive(quote.spotMid),
    mark = positive(quote.perpPrice);
  const spotPnl = mid.minus(spotEntry).mul(spot),
    perpPnl = perpEntry.minus(mark).mul(short);
  const equity = balance.plus(perpPnl),
    exposure = short.mul(mark);
  const entryBasis = perpEntry.minus(spotEntry).mul(10000).div(spotEntry);
  const basis = mark.minus(mid).mul(10000).div(mid);
  const delta = spot.minus(short),
    drift = delta.mul(mid).mul(10000).div(target);
  const lot = commonLot(
    positive(quote.spot.lot).mul(quote.spot.unit),
    positive(quote.perp.lot).mul(quote.perp.unit),
  );
  const targetBase = target.divToInt(mid.mul(lot)).mul(lot);
  check(targetBase.gt(0), "Target is smaller than one hedged lot");
  const marginState = exposure.isZero()
    ? "flat"
    : equity.lt(exposure.mul(min))
      ? "low"
      : equity.gt(exposure.mul(max))
        ? "high"
        : "in-band";
  const rebalance =
    marginState !== "in-band" ||
    [delta, spot.minus(targetBase), short.minus(targetBase)].some((q) =>
      q.abs().mul(mid).mul(10000).gte(target.mul(threshold)),
    );
  const legs: Leg[] = [];
  function leg(market: Market, current: Decimal) {
    const b = quote[market],
      qtyStep = positive(b.lot),
      unit = positive(b.unit),
      tick = positive(b.tick);
    const change = rebalance ? targetBase.minus(current) : decimal(0);
    const quantity = change.abs().divToInt(unit.mul(qtyStep)).mul(qtyStep);
    if (quantity.isZero()) return current;
    const buy = market === "spot" ? change.gt(0) : change.lt(0);
    const price = positive(buy ? b.ask : b.bid).toNearest(
      tick,
      buy ? Decimal.ROUND_CEIL : Decimal.ROUND_FLOOR,
    );
    const maker = positive(buy ? b.bid : b.ask).toNearest(
      tick,
      buy ? Decimal.ROUND_FLOOR : Decimal.ROUND_CEIL,
    );
    const baseQty = quantity.mul(unit);
    check(
      price.gt(0) &&
        maker.gt(0) &&
        quantity.gte(b.minQty) &&
        baseQty.mul(price).gte(b.minValue),
      "Order below venue minimum",
    );
    const reference = market === "spot" ? mid : mark;
    legs.push({
      market,
      symbol: b.symbol,
      quantity: quantity.toFixed(),
      side: buy ? "buy" : "sell",
      baseQty: baseQty.toFixed(),
      price: price.toFixed(),
      makerPrice: maker.toFixed(),
      slipBps: price.minus(reference).abs().mul(10000).div(reference).toFixed(),
    });
    return current.plus(change.gt(0) ? baseQty : baseQty.neg());
  }
  const newSpot = leg("spot", spot),
    newShort = leg("perp", short);
  const projected = newShort.mul(mark);
  const hedge = legs.find((l) => l.market === "perp");
  const projectedEquity = hedge
    ? equity.plus(mark.minus(hedge.price).mul(short.minus(newShort)))
    : equity;
  return {
    quote,
    deltaBase: delta.toFixed(),
    deltaDriftBps: drift.toFixed(),
    entryBasisBps: entryBasis.toFixed(),
    basisChangeBps: basis.minus(entryBasis).toFixed(),
    basisTrend: basis.abs().lt(entryBasis.abs())
      ? "converging"
      : basis.abs().gt(entryBasis.abs())
        ? "diverging"
        : "flat",
    spotPnlUsd: spotPnl.toFixed(),
    perpPnlUsd: perpPnl.toFixed(),
    unrealizedPnlUsd: spotPnl.plus(perpPnl).toFixed(),
    equityUsd: equity.toFixed(),
    marginRatio: exposure.gt(0) ? equity.div(exposure).toFixed() : null,
    marginUtilization: equity.gt(0)
      ? exposure.mul(min).div(equity).toFixed()
      : null,
    marginState,
    targetBase: targetBase.toFixed(),
    projectedDeltaBase: newSpot.minus(newShort).toFixed(),
    projectedMarginRatio: projected.gt(0)
      ? projectedEquity.div(projected).toFixed()
      : null,
    marginTopUpUsd: Decimal.max(
      0,
      projected.mul(min).minus(projectedEquity),
    ).toFixed(),
    excessMarginUsd: Decimal.max(
      0,
      projectedEquity.minus(projected.mul(max)),
    ).toFixed(),
    legs,
  };
}
