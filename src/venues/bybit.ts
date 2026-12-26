import { RestClientV5 } from "bybit-api";
import {
  book,
  check,
  credentials,
  positive,
  snapshot,
  status,
  type Adapter,
  type Market,
} from "../model.js";

export const bybit: Adapter = (base, fee, live) => {
  const { apiKey: key, apiSecret: secret } = credentials("BYBIT", live);
  const c = new RestClientV5({ key, secret });
  const symbol = base + "USDT";
  const category = (market: Market): "spot" | "linear" =>
    market === "spot" ? "spot" : "linear";
  return {
    async quote() {
      const [s, p, t, f] = await Promise.all([
        c.getInstrumentsInfo({ category: "spot", symbol }),
        c.getInstrumentsInfo({ category: "linear", symbol }),
        c.getTickers({ category: "spot", symbol }),
        c.getTickers({ category: "linear", symbol }),
      ]);
      const a = s.result.list[0],
        b = p.result.list[0],
        x = t.result.list[0],
        y = f.result.list[0];
      check(a.status === "Trading" && b.status === "Trading");
      return snapshot(
        "bybit",
        base,
        book(
          symbol,
          x.bid1Price,
          x.ask1Price,
          a.priceFilter.tickSize,
          a.lotSizeFilter.basePrecision,
          1,
          a.lotSizeFilter.minOrderQty,
          a.lotSizeFilter.minOrderAmt,
        ),
        book(
          symbol,
          y.bid1Price,
          y.ask1Price,
          b.priceFilter.tickSize,
          b.lotSizeFilter.qtyStep,
          1,
          b.lotSizeFilter.minOrderQty,
          b.lotSizeFilter.minNotionalValue,
        ),
        y.markPrice,
        y.fundingRate,
        positive(b.fundingInterval).div(60),
        fee,
      );
    },
    async place(o) {
      const r = await c.submitOrder({
        category: category(o.market),
        symbol,
        side: o.side === "buy" ? "Buy" : "Sell",
        orderType: "Limit",
        qty: o.quantity,
        price: o.price,
        timeInForce: o.post ? "PostOnly" : "IOC",
        ...(o.market === "perp" ? { reduceOnly: o.side === "buy" } : {}),
      });
      check(r.retCode === 0);
      return r.result.orderId;
    },
    cancel: (market, orderId) =>
      c.cancelOrder({ category: category(market), symbol, orderId }),
    async status(market, orderId) {
      const params = { category: category(market), symbol, orderId };
      const x =
        (await c.getActiveOrders(params)).result.list.find(
          (x) => x.orderId === orderId,
        ) ??
        (await c.getHistoricOrders(params)).result.list.find(
          (x) => x.orderId === orderId,
        );
      check(x);
      return status(
        [
          "Filled",
          "Cancelled",
          "PartiallyFilledCanceled",
          "Deactivated",
        ].includes(x.orderStatus),
        x.cumExecQty,
      );
    },
  };
};
