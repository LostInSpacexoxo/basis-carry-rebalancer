import { RestClient } from "gateio-api";
import {
  book,
  check,
  credentials,
  decimal,
  numeric,
  snapshot,
  status,
  step,
  type Adapter,
} from "../model.js";

export const gateio: Adapter = (base, fee, live) => {
  const c = new RestClient(credentials("GATEIO", live));
  const symbol = base + "_USDT",
    pair = { currency_pair: symbol },
    contract = { contract: symbol, settle: "usdt" as const };
  return {
    async quote() {
      const [s, p, [t], [f]] = await Promise.all([
        c.getSpotCurrencyPair(pair),
        c.getFuturesContract(contract),
        c.getSpotTicker(pair),
        c.getFuturesTickers(contract),
      ]);
      check(
        s.trade_status === "tradable" && !p.in_delisting && p.quanto_multiplier,
      );
      return snapshot(
        "gateio",
        base,
        book(
          symbol,
          t.highest_bid,
          t.lowest_ask,
          step(s.precision),
          step(s.amount_precision),
          1,
          s.min_base_amount,
          s.min_quote_amount,
        ),
        book(
          symbol,
          f.highest_bid,
          f.lowest_ask,
          p.order_price_round,
          1,
          p.quanto_multiplier,
          p.order_size_min,
        ),
        p.mark_price,
        p.funding_rate,
        decimal(p.funding_interval).div(3600),
        fee,
      );
    },
    async place(o) {
      const tif = o.post ? "poc" : "ioc";
      if (o.market === "spot")
        return (
          await c.submitSpotOrder({
            ...pair,
            type: "limit",
            side: o.side,
            amount: o.quantity,
            price: o.price,
            time_in_force: tif,
          })
        ).id;
      return (
        await c.submitFuturesOrder({
          ...contract,
          size: numeric(o.side === "sell" ? "-" + o.quantity : o.quantity),
          price: o.price,
          tif,
          reduce_only: o.side === "buy",
        })
      ).id;
    },
    cancel: (market, order_id) =>
      market === "spot"
        ? c.cancelSpotOrder({ ...pair, order_id })
        : c.cancelFuturesOrder({ settle: "usdt", order_id }),
    async status(market, order_id) {
      if (market === "spot") {
        const x = await c.getSpotOrder({ ...pair, order_id });
        return status(
          x.status === "closed" || x.status === "cancelled",
          x.filled_amount,
        );
      }
      const x = await c.getFuturesOrder({ settle: "usdt", order_id });
      return status(
        x.status === "finished",
        decimal(x.size).abs().minus(decimal(x.left).abs()),
      );
    },
  };
};
