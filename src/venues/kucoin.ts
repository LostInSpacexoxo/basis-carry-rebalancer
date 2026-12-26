import { SpotClient, FuturesClient } from "kucoin-api";
import {
  book,
  check,
  credentials,
  decimal,
  env,
  numeric,
  snapshot,
  status,
  type Adapter,
} from "../model.js";

export const kucoin: Adapter = (base, fee, live) => {
  const options = {
    ...credentials("KUCOIN", live),
    apiPassphrase: live ? env("KUCOIN_API_PASSPHRASE") : undefined,
  };
  const s = new SpotClient(options),
    p = new FuturesClient(options);
  const pair = { symbol: base + "-USDT" },
    swap = { symbol: (base === "BTC" ? "XBT" : base) + "USDTM" };
  return {
    async quote() {
      const [{ data: a }, { data: b }, { data: t }, { data: f }] =
        await Promise.all([
          s.getSymbol(pair),
          p.getSymbol(swap),
          s.getTicker(pair),
          p.getTicker(swap),
        ]);
      check(a.enableTrading && b.status === "Open" && b.multiplier);
      return snapshot(
        "kucoin",
        base,
        book(
          pair.symbol,
          t.bestBid,
          t.bestAsk,
          a.priceIncrement,
          a.baseIncrement,
          1,
          a.baseMinSize,
          a.minFunds,
        ),
        book(
          swap.symbol,
          f.bestBidPrice,
          f.bestAskPrice,
          b.tickSize,
          b.lotSize,
          b.multiplier,
        ),
        b.markPrice,
        b.fundingFeeRate,
        decimal(
          b.currentFundingRateGranularity ?? b.fundingRateGranularity,
        ).div(3600000),
        fee,
      );
    },
    async place(o) {
      const order = {
        symbol: o.symbol,
        side: o.side,
        type: "limit" as const,
        price: o.price,
        timeInForce: o.post ? ("GTC" as const) : ("IOC" as const),
        postOnly: o.post,
      };
      if (o.market === "spot")
        return (
          await s.submitHFOrder({
            ...order,
            clientOid: s.generateNewOrderID(),
            size: o.quantity,
          })
        ).data.orderId;
      return (
        await p.submitOrder({
          ...order,
          clientOid: p.generateNewOrderID(),
          marginMode: "CROSS",
          size: numeric(o.quantity),
          reduceOnly: o.side === "buy",
        })
      ).data.orderId;
    },
    cancel: (market, orderId) =>
      market === "spot"
        ? s.cancelHFOrder({ ...pair, orderId })
        : p.cancelOrderById({ orderId }),
    async status(market, orderId) {
      if (market === "spot") {
        const x = (await s.getHFOrderDetailsByOrderId({ ...pair, orderId }))
          .data;
        return status(x.active === false, x.dealSize);
      }
      const x = (await p.getOrderByOrderId({ orderId })).data;
      return status(x.isActive === false, x.dealSize);
    },
  };
};
