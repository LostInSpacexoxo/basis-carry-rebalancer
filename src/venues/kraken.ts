import { SpotClient, DerivativesClient } from "@siebly/kraken-api";
import {
  book,
  check,
  credentials,
  numeric,
  snapshot,
  status,
  step,
  type Adapter,
} from "../model.js";

export const kraken: Adapter = (base, fee, live) => {
  const s = new SpotClient(credentials("KRAKEN", live)),
    p = new DerivativesClient(credentials("KRAKEN_FUTURES", live));
  const pair = (base === "BTC" ? "XBT" : base) + "USD",
    symbol = "PF_" + pair;
  return {
    async quote() {
      const [a, b, t, f] = await Promise.all([
        s.getAssetPairs({ pair }),
        p.getInstruments(),
        s.getTicker({ pair }),
        p.getTicker({ symbol }),
      ]);
      const instrument = Object.values(a.result)[0],
        contract = b.instruments.find((x) => x.symbol === symbol);
      const x = Object.values(t.result)[0],
        y = f.ticker;
      check(
        instrument.status === "online" && contract?.tradeable && !y.suspended,
      );
      return snapshot(
        "kraken",
        base,
        book(
          pair,
          x.b[0],
          x.a[0],
          instrument.tick_size ?? step(instrument.pair_decimals),
          step(instrument.lot_decimals),
          1,
          instrument.ordermin,
          instrument.costmin,
        ),
        book(
          symbol,
          y.bid,
          y.ask,
          contract.tickSize,
          step(contract.contractValueTradePrecision),
          contract.contractSize,
        ),
        y.markPrice,
        y.relativeFundingRate,
        1,
        fee,
      );
    },
    async place(o) {
      if (o.market === "spot")
        return (
          await s.submitOrder({
            pair,
            type: o.side,
            ordertype: "limit",
            volume: o.quantity,
            price: o.price,
            ...(o.post ? { oflags: "post" } : { timeinforce: "IOC" }),
          })
        ).result.txid[0];
      return (
        await p.submitOrder({
          symbol,
          side: o.side,
          orderType: o.post ? "post" : "ioc",
          size: numeric(o.quantity),
          limitPrice: numeric(o.price),
          reduceOnly: o.side === "buy",
        })
      ).sendStatus.order_id;
    },
    cancel: (market, id) =>
      market === "spot"
        ? s.cancelOrder({ txid: id })
        : p.cancelOrder({ order_id: id }),
    async status(market, id) {
      if (market === "spot") {
        const x = (await s.getOrders({ txid: id })).result[id];
        return status(
          ["closed", "canceled", "expired"].includes(x.status),
          x.vol_exec,
        );
      }
      const x = (await p.getOrderStatus({ orderIds: [id] })).orders.find(
        (x) => x.order.orderId === id,
      );
      check(x);
      return status(
        ["FULLY_EXECUTED", "CANCELLED"].includes(x.status),
        x.order.filled,
      );
    },
  };
};
