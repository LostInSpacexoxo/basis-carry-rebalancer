import {
  CBAdvancedTradeClient,
  CBAdvancedTradeGlobalClient,
} from "coinbase-api";
import {
  book,
  check,
  credentials,
  numeric,
  snapshot,
  status,
  type Adapter,
} from "../model.js";

export const coinbase: Adapter = (base, fee, live) => {
  const options = credentials("COINBASE", live);
  const s = new CBAdvancedTradeClient(options),
    p = new CBAdvancedTradeGlobalClient(options);
  const pair = { product_id: base + "-USD" },
    swap = { instrument_name: base + "_USDC-PERPETUAL" };
  return {
    async quote() {
      const [a, b, { pricebook: t }, f] = await Promise.all([
        s.getPublicProduct(pair),
        p.getInstrument(swap),
        s.getPublicProductBook({ ...pair, limit: 1 }),
        p.getTicker(swap),
      ]);
      check(!a.trading_disabled && b.is_active && b.future_type === "linear");
      return snapshot(
        "coinbase",
        base,
        book(
          pair.product_id,
          t.bids[0].price,
          t.asks[0].price,
          a.price_increment || a.quote_increment,
          a.base_increment,
          1,
          a.base_min_size,
          a.quote_min_size,
        ),
        book(
          swap.instrument_name,
          f.best_bid_price,
          f.best_ask_price,
          b.tick_size,
          b.qty_tick_size ?? b.contract_size,
          1,
          b.min_trade_amount,
        ),
        f.mark_price,
        f.funding_8h,
        8,
        fee,
      );
    },
    async place(o) {
      if (o.market === "spot") {
        const args = { base_size: o.quantity, limit_price: o.price };
        const x = await s.submitOrder({
          ...pair,
          side: o.side === "buy" ? "BUY" : "SELL",
          order_configuration: o.post
            ? { limit_limit_gtc: { ...args, post_only: true } }
            : { sor_limit_ioc: args },
        });
        check(x.success);
        return x.success_response?.order_id;
      }
      const args = {
        ...swap,
        amount: numeric(o.quantity),
        price: numeric(o.price),
        type: "limit" as const,
        reduce_only: o.side === "buy",
        ...(o.post
          ? { post_only: true, reject_post_only: true }
          : { time_in_force: "immediate_or_cancel" as const }),
      };
      return (await (o.side === "buy" ? p.submitBuy(args) : p.submitSell(args)))
        .order.order_id;
    },
    cancel: (market, order_id) =>
      market === "spot"
        ? s.cancelOrders({ order_ids: [order_id] })
        : p.cancelOrder({ order_id }),
    async status(market, order_id) {
      if (market === "spot") {
        const { order } = await s.getOrder({ order_id });
        return status(
          ["FILLED", "CANCELLED", "EXPIRED"].includes(order.status),
          order.filled_size,
        );
      }
      const x = await p.getOrderState({ order_id });
      return status(
        ["filled", "cancelled"].includes(x.order_state),
        x.filled_amount,
      );
    },
  };
};
