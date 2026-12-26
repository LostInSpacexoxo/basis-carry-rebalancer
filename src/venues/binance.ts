import { MainClient, USDMClient } from "binance";
import {
  book,
  check,
  credentials,
  numeric,
  snapshot,
  status,
  type Adapter,
} from "../model.js";

export const binance: Adapter = (base, fee, live) => {
  const { apiKey: api_key, apiSecret: api_secret } = credentials(
    "BINANCE",
    live,
  );
  const options = { api_key, api_secret, disableTimeSync: true };
  const spot = new MainClient(options),
    perp = new USDMClient(options);
  const symbol = base + "USDT";
  function rules(info: {
    symbols: {
      symbol: string;
      status: string;
      filters: { filterType: string }[];
    }[];
  }) {
    const instrument = info.symbols.find((s) => s.symbol === symbol);
    check(instrument?.status === "TRADING");
    const filters = Object.assign(
      {},
      ...instrument.filters.filter((f) =>
        ["PRICE_FILTER", "LOT_SIZE", "MIN_NOTIONAL", "NOTIONAL"].includes(
          f.filterType,
        ),
      ),
    );
    return [
      filters.tickSize,
      filters.stepSize,
      1,
      filters.minQty,
      filters.minNotional ?? filters.notional,
    ] as const;
  }
  return {
    async quote() {
      const [s, p, t, f, m, r] = await Promise.all([
        spot.getExchangeInfo({ symbol }),
        perp.getExchangeInfo(),
        spot.getSymbolOrderBookTicker({ symbol }),
        perp.getSymbolOrderBookTicker({ symbol }),
        perp.getMarkPrice({ symbol }),
        perp.getFundingRates(),
      ]);
      check(!Array.isArray(t));
      return snapshot(
        "binance",
        base,
        book(symbol, t.bidPrice, t.askPrice, ...rules(s)),
        book(symbol, f.bidPrice, f.askPrice, ...rules(p)),
        m.markPrice,
        m.lastFundingRate,
        r.find((x) => x.symbol === symbol)?.fundingIntervalHours ?? 8,
        fee,
      );
    },
    async place(o) {
      const params = {
        symbol,
        side: o.side === "buy" ? ("BUY" as const) : ("SELL" as const),
        quantity: numeric(o.quantity),
        price: numeric(o.price),
      };
      if (o.market === "spot")
        return (
          await spot.submitNewOrder(
            o.post
              ? { ...params, type: "LIMIT_MAKER" }
              : { ...params, type: "LIMIT", timeInForce: "IOC" },
          )
        ).orderId;
      return (
        await perp.submitNewOrder({
          ...params,
          type: "LIMIT",
          timeInForce: o.post ? "GTX" : "IOC",
          reduceOnly: o.side === "buy" ? "true" : "false",
        })
      ).orderId;
    },
    cancel: (market, orderId) =>
      (market === "spot" ? spot : perp).cancelOrder({ symbol, orderId }),
    async status(market, orderId) {
      const result = await (market === "spot" ? spot : perp).getOrder({
        symbol,
        orderId,
      });
      return status(
        ["FILLED", "EXPIRED", "CANCELED", "EXPIRED_IN_MATCH"].includes(
          result.status,
        ),
        result.executedQty,
      );
    },
  };
};
