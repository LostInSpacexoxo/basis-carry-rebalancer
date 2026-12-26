import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {
  disclosure,
  CarryError,
  check,
  decimal,
  positive,
  type Leg,
  type Exchange,
  type Order,
  type Venue,
} from "./model.js";
import { defaultJournal, recorder } from "./journal.js";
import { connect, plan, type Query } from "./market.js";
import type { Position } from "./plan.js";

export type Request = Query &
  Position & {
    dryRun?: boolean;
    strategy?: "ioc" | "post-ioc";
    maxNotionalUsd?: string;
    maxLegSlipBps?: string;
    allowExchanges?: readonly Exchange[];
    allowSymbols?: readonly string[];
    journalPath?: string;
    idempotencyKey?: string;
  };

type RecordEvent = ReturnType<typeof recorder>;
type Result = Awaited<ReturnType<typeof plan>>;

function validate(p: Result, input: Request, cap: string, maxSlip: string) {
  const limit = positive(cap),
    slip = decimal(maxSlip);
  check(slip.gte(0) && slip.lt(10000), "Invalid slippage cap");
  let gross = decimal(0);
  for (const leg of p.legs) {
    const reference = decimal(
      leg.market === "spot" ? p.quote.spotMid : p.quote.perpPrice,
    );
    const prices =
      input.strategy === "post-ioc" ? [leg.price, leg.makerPrice] : [leg.price];
    let worst = reference;
    for (const value of prices) {
      const price = positive(value);
      check(
        price.minus(reference).abs().mul(10000).lte(reference.mul(slip)),
        "Slippage cap exceeded",
      );
      if (price.gt(worst)) worst = price;
      check(
        price.mul(leg.baseQty).gte(p.quote[leg.market].minValue),
        "Below minimum order value",
      );
    }
    gross = gross.plus(worst.mul(leg.baseQty));
  }
  check(
    gross.lte(limit) && positive(input.targetNotionalUsd).lte(limit),
    "Notional cap exceeded",
  );
  check(decimal(p.marginTopUpUsd).isZero(), "Projected margin below minimum");
  check(
    p.marginState !== "low" ||
      p.legs.some((l) => l.market === "perp" && l.side === "buy"),
    "Current margin below minimum",
  );
  check(
    !p.legs.length || decimal(p.projectedDeltaBase).isZero(),
    "Unhedged lot remainder",
  );
}

function details({ market, side, quantity, price, post }: Order) {
  return { market, side, quantity, price, post };
}

async function pair(client: Venue, orders: Order[], record: RecordEvent) {
  const active = new Map<Order, string>();
  const canceled = new Set<Order>();
  async function cancel(order: Order, id: string) {
    try {
      record("cancel-requested", { ...details(order), orderId: id });
    } finally {
      await client.cancel(order.market, id);
      canceled.add(order);
    }
  }
  async function settle(order: Order) {
    const id = active.get(order)!;
    const read = () => client.status(order.market, id);
    let result = await read();
    if (!result.terminal) {
      await cancel(order, id);
      await delay(200);
      result = await read();
    }
    const fill = decimal(result.filled);
    check(result.terminal && fill.lte(order.quantity), "Unconfirmed fill");
    active.delete(order);
    record("closed", { ...details(order), orderId: id, filled: result.filled });
    return {
      ...order,
      quantity: decimal(order.quantity).minus(fill).toFixed(),
    };
  }
  try {
    const sent = await Promise.allSettled(
      orders.map(async (order) => {
        record("submitting", details(order));
        const id = await client.place(order);
        check(
          (typeof id === "string" ||
            (typeof id === "number" && Number.isSafeInteger(id))) &&
            /^[a-zA-Z0-9_-]{1,128}$/.test(String(id)),
          "Missing order ID",
        );
        active.set(order, String(id));
        record("accepted", { ...details(order), orderId: String(id) });
      }),
    );
    for (const [i, result] of sent.entries()) {
      if (result.status === "rejected") record("uncertain", details(orders[i]));
    }
    check(
      sent.every((x) => x.status === "fulfilled"),
      "Order submission failed",
    );
    await delay(orders[0].post ? 750 : 250);
    const results = await Promise.allSettled(orders.map(settle));
    for (const [i, result] of results.entries()) {
      if (result.status === "rejected")
        record("uncertain", {
          ...details(orders[i]),
          orderId: active.get(orders[i]),
        });
    }
    return results
      .map((r) => {
        check(r.status === "fulfilled", "Order status uncertain");
        return r.value;
      })
      .filter((x) => decimal(x.quantity).gt(0));
  } finally {
    await Promise.allSettled(
      Array.from(active, ([o, id]) =>
        canceled.has(o) ? undefined : cancel(o, id),
      ),
    );
  }
}

async function trade(
  client: Venue,
  p: Result,
  post: boolean,
  record: RecordEvent,
) {
  let remaining: Leg[] = p.legs;
  if (post) {
    const open = await pair(
      client,
      p.legs.map((l) => ({ ...l, post: true, price: l.makerPrice })),
      record,
    );
    remaining = open.map((order) => {
      const leg = p.legs.find((x) => x.market === order.market)!;
      const b = p.quote[leg.market];
      const qty = positive(order.quantity);
      check(
        qty.mod(b.lot).isZero() &&
          qty.gte(b.minQty) &&
          qty.mul(b.unit).mul(leg.price).gte(b.minValue),
        "Untradeable remainder",
      );
      return { ...leg, quantity: order.quantity };
    });
  }
  if (remaining.length) {
    const unfilled = await pair(
      client,
      remaining.map((l) => ({ ...l, post: false })),
      record,
    );
    check(!unfilled.length, "Incomplete hedge");
  }
}

export async function rebalance(request: Request) {
  const input = { ...request };
  const dryRun = input.dryRun !== false;
  const {
    base,
    exchange,
    strategy = "ioc",
    allowSymbols,
    allowExchanges,
    idempotencyKey,
  } = input;
  check(strategy === "ioc" || strategy === "post-ioc", "Invalid strategy");
  if (!dryRun)
    check(
      allowExchanges &&
        allowSymbols &&
        input.maxNotionalUsd &&
        input.maxLegSlipBps &&
        typeof idempotencyKey === "string" &&
        idempotencyKey.trim(),
      "Explicit live limits, allowlists and idempotency key required",
    );
  check(
    !allowExchanges ||
      (Array.isArray(allowExchanges) && allowExchanges.includes(exchange)),
    "Exchange not allowed",
  );
  check(
    !allowSymbols ||
      (Array.isArray(allowSymbols) && allowSymbols.includes(base)),
    "Symbol not allowed",
  );
  const p = await plan(input);
  validate(
    p,
    input,
    input.maxNotionalUsd ?? "10000",
    input.maxLegSlipBps ?? "25",
  );
  const record = recorder(
    input.journalPath ?? defaultJournal,
    idempotencyKey ?? randomUUID(),
    exchange,
    base,
    dryRun,
  );
  record("started");
  try {
    if (dryRun) {
      for (const l of p.legs)
        record("simulated", {
          ...details({ ...l, post: false }),
          filled: l.quantity,
        });
    } else if (p.legs.length)
      await trade(connect(input, true), p, strategy === "post-ioc", record);
    record("complete");
    return {
      dryRun,
      strategy,
      ...(!dryRun && exchange === "hyperliquid" ? { disclosure } : {}),
      ...p,
    };
  } catch {
    record("failed");
    throw new CarryError(
      "Rebalance failed. Reconcile orders and fills before retrying.",
    );
  }
}
