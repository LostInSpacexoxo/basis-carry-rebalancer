import { RestClient } from "@siebly/hyperliquid-api";
import {
  book,
  check,
  decimal,
  env,
  numeric,
  positive,
  snapshot,
  status,
  step,
  type Adapter,
} from "../model.js";

export const hyperliquid: Adapter = (base, fee, live) => {
  const c = new RestClient(
    live ? { privateKey: env("HYPERLIQUID_PRIVATE_KEY") } : {},
  );
  const own = new Map<string, string>();
  async function depth(coin: string, places: number, maxDecimals: number) {
    const {
      levels: [[bid], [ask]],
    } = await c.getOrderBook({ coin });
    // Integer prices are always allowed. Fractional prices have five significant figures.
    const tick = step(
      Math.max(0, Math.min(maxDecimals - places, 4 - positive(ask.px).e)),
    );
    return book(coin, bid.px, ask.px, tick, step(places), 1, 0, 10);
  }
  return {
    async quote() {
      const [spot, [perps, contexts]] = await Promise.all([
        c.getSpotMetadata(),
        c.getPerpAssetContexts(),
      ]);
      const token =
        spot.tokens.find((t) => t.name === base) ??
        spot.tokens.find((t) => t.name === "U" + base);
      const usdc = spot.tokens.find((t) => t.name === "USDC");
      const pair = spot.universe.find(
        (x) => x.tokens[0] === token?.index && x.tokens[1] === usdc?.index,
      );
      const index = perps.universe.findIndex(
        (x) => x.name === base && !x.isDelisted,
      );
      check(token && pair && index >= 0);
      const [s, p] = await Promise.all([
        depth(pair.name, token.szDecimals, 8),
        depth(base, perps.universe[index].szDecimals, 6),
      ]);
      return snapshot(
        "hyperliquid",
        base,
        s,
        p,
        contexts[index].markPx,
        contexts[index].funding,
        1,
        fee,
      );
    },
    async place(o) {
      const x = await c.submitOrder({
        orders: [
          {
            a: o.symbol,
            b: o.side === "buy",
            p: o.price,
            s: o.quantity,
            r: o.market === "perp" && o.side === "buy",
            t: { limit: { tif: o.post ? "Alo" : "Ioc" } },
          },
        ],
      });
      check(x.status === "ok");
      const result = x.response.data.statuses[0];
      check(
        typeof result === "object" &&
          ("filled" in result || "resting" in result),
      );
      const id = "filled" in result ? result.filled.oid : result.resting.oid;
      own.set(String(id), o.symbol);
      return id;
    },
    cancel: async (_, id) => {
      const a = own.get(id);
      check(a);
      return c.cancelOrders({ cancels: [{ a, o: numeric(id) }] });
    },
    async status(_, id) {
      const x = await c.getOrderStatus({ oid: id });
      check(x.status === "order");
      const { order, status: state } = x.order;
      return status(
        state === "filled" || state === "canceled",
        state === "filled"
          ? order.origSz
          : decimal(order.origSz).minus(order.sz),
      );
    },
  };
};
