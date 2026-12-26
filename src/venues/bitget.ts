import { RestClientV2 } from "bitget-api";
import {
  book,
  check,
  credentials,
  env,
  positive,
  snapshot,
  status,
  step,
  type Adapter,
} from "../model.js";

export const bitget: Adapter = (base, fee, live) => {
  const c = new RestClientV2({
    ...credentials("BITGET", live),
    apiPass: live ? env("BITGET_API_PASSPHRASE") : undefined,
  });
  const symbol = base + "USDT",
    product = { symbol, productType: "USDT-FUTURES" as const };
  return {
    async quote() {
      const [s, p, t, f, r] = await Promise.all([
        c.getSpotSymbolInfo({ symbol }),
        c.getFuturesContractConfig(product),
        c.getSpotTicker({ symbol }),
        c.getFuturesTicker(product),
        c.getFuturesCurrentFundingRate(product),
      ]);
      const a = s.data[0],
        b = p.data[0],
        x = t.data[0],
        y = f.data[0],
        fund = r.data[0];
      check(a.status === "online" && b.symbolStatus === "normal");
      return snapshot(
        "bitget",
        base,
        book(
          symbol,
          x.bidPr,
          x.askPr,
          step(a.pricePrecision),
          step(a.quantityPrecision),
          1,
          a.minTradeAmount,
          a.minTradeUSDT,
        ),
        book(
          symbol,
          y.bidPr,
          y.askPr,
          positive(b.priceEndStep).mul(step(b.pricePlace)),
          b.sizeMultiplier,
          1,
          b.minTradeNum,
          b.minTradeUSDT,
        ),
        y.markPrice,
        fund.fundingRate,
        fund.fundingRateInterval ?? b.fundInterval,
        fee,
      );
    },
    async place(o) {
      const args = {
        symbol,
        side: o.side,
        orderType: "limit" as const,
        force: o.post ? ("post_only" as const) : ("ioc" as const),
        size: o.quantity,
        price: o.price,
      };
      const x =
        o.market === "spot"
          ? await c.spotSubmitOrder(args)
          : await c.futuresSubmitOrder({
              ...args,
              ...product,
              marginCoin: "USDT",
              marginMode: "crossed",
              reduceOnly: o.side === "buy" ? "YES" : "NO",
            });
      return x.data.orderId;
    },
    cancel: (market, orderId) =>
      market === "spot"
        ? c.spotCancelOrder({ symbol, orderId })
        : c.futuresCancelOrder({ ...product, orderId }),
    async status(market, orderId) {
      if (market === "spot") {
        const x = (await c.getSpotOrder({ orderId })).data[0];
        return status(["filled", "cancelled"].includes(x.status), x.baseVolume);
      }
      const x = (await c.getFuturesOrder({ ...product, orderId })).data;
      return status(
        ["filled", "canceled", "cancelled"].includes(x.state),
        x.baseVolume,
      );
    },
  };
};
