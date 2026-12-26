import { SpotClient, FuturesClient } from "@siebly/htx-api";
import {
  book,
  check,
  credentials,
  decimal,
  env,
  numeric,
  snapshot,
  status,
  step,
  type Adapter,
} from "../model.js";

export const htx: Adapter = (base, fee, live) => {
  const options = credentials("HTX", live);
  const s = new SpotClient(options),
    p = new FuturesClient(options);
  const symbol = base.toLowerCase() + "usdt",
    swap = { contract_code: base + "-USDT" };
  const account = live ? env("HTX_ACCOUNT_ID") : "";
  return {
    async quote() {
      const [
        { data },
        { data: contracts },
        { tick: t },
        { tick: f },
        { data: r },
      ] = await Promise.all([
        s.getMarketSymbolsSettings({ symbols: symbol }),
        p.getLinearSwapContractInfo(swap),
        s.getTicker({ symbol }),
        p.getLinearSwapTicker(swap),
        p.getLinearSwapFundingRate(swap),
      ]);
      const a = data.find((x) => x.symbol === symbol),
        b = contracts.find((x) => x.contract_code === swap.contract_code);
      check(
        a?.state === "online" && b?.contract_status === 1 && b.contract_size,
      );
      return snapshot(
        "htx",
        base,
        book(
          symbol,
          t.bid[0],
          t.ask[0],
          step(a.pp),
          step(a.ap),
          1,
          a.lominoa ?? a.minoa,
          a.minov,
        ),
        book(
          swap.contract_code,
          f.bid[0],
          f.ask[0],
          b.price_tick,
          1,
          b.contract_size,
        ),
        f.close,
        r.funding_rate,
        r.next_funding_time
          ? decimal(r.next_funding_time).minus(r.funding_time).div(3600000)
          : decimal(
              (b as { settlement_period?: string | number })
                .settlement_period ?? 8,
            ),
        fee,
      );
    },
    async place(o) {
      if (o.market === "spot")
        return (
          await s.submitOrder({
            "account-id": account,
            symbol,
            type: o.post ? `${o.side}-limit-maker` : `${o.side}-ioc`,
            amount: o.quantity,
            price: o.price,
          })
        ).data;
      const x = await p.submitLinearSwapCrossOrder({
        ...swap,
        direction: o.side,
        offset: "both",
        reduce_only: o.side === "buy" ? 1 : 0,
        volume: numeric(o.quantity),
        lever_rate: 1,
        order_price_type: o.post ? "post_only" : "ioc",
        price: o.price,
      });
      return x.data.order_id_str;
    },
    cancel: (market, id) =>
      market === "spot"
        ? s.cancelOrderById({ orderId: id })
        : p.cancelLinearSwapCrossOrder({ ...swap, order_id: id }),
    async status(market, id) {
      if (market === "spot") {
        const x = (await s.getOrder({ orderId: id })).data;
        return status(
          ["filled", "partial-canceled", "canceled"].includes(x.state),
          x["field-amount"],
        );
      }
      const x = (await p.getLinearSwapCrossOrderInfo({ ...swap, order_id: id }))
        .data[0];
      return status([5, 6, 7].includes(x.status), x.trade_volume);
    },
  };
};
