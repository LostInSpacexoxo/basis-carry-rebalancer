import { randomUUID } from "node:crypto";
const bid = "99.99",
  ask = "100.01",
  rate = "0.0001",
  symbol = "BTCUSDT";
const spot = "101",
  perp = "202";
const info = {
  symbols: [
    {
      symbol,
      status: "TRADING",
      filters: [
        { filterType: "LOT_SIZE", stepSize: "0.01" },
        { filterType: "PRICE_FILTER", tickSize: "0.01" },
      ],
    },
  ],
};
const meta = { universe: [{ name: "BTC", szDecimals: 2, maxLeverage: 20 }] };
const spotMeta = {
  tokens: [
    { name: "UBTC", index: 1, szDecimals: 2 },
    { name: "USDC", index: 0, szDecimals: 6 },
  ],
  universe: [{ name: "@1", tokens: [1, 0], index: 1 }],
};
export function fixture(venue, path, body, method, scenario) {
  const post = method === "POST";
  switch (venue) {
    case "binance": {
      if (path.endsWith("/exchangeInfo")) return info;
      if (path.endsWith("/bookTicker"))
        return { symbol, bidPrice: bid, askPrice: ask };
      if (path.endsWith("/premiumIndex"))
        return { markPrice: "100", lastFundingRate: rate };
      if (path.endsWith("/fundingInfo")) return [];
      if (path.endsWith("/time")) return { serverTime: Date.now() };
      if (path.endsWith("/order")) {
        const future = path.startsWith("/fapi");
        if (scenario === "reject" && future && post) return null;
        if (post)
          return {
            orderId:
              (future ? 202 : 101) +
              (scenario === "fallback" && body.timeInForce === "IOC" ? 10 : 0),
          };
        if (scenario === "fallback") {
          if (method === "DELETE") return {};
          if (Number(body.orderId) % 100 >= 10)
            return { status: "FILLED", executedQty: ".6" };
          return {
            status: scenarioState.has(body.orderId) ? "CANCELED" : "NEW",
            executedQty: ".4",
          };
        }
        return { status: "FILLED", executedQty: "1" };
      }
      break;
    }
    case "gateio": {
      if (path.includes("/currency_pairs/"))
        return { trade_status: "tradable", precision: 2, amount_precision: 2 };
      if (path.includes("/contracts/"))
        return {
          mark_price: "100",
          funding_interval: 28800,
          funding_rate: rate,
          order_price_round: ".01",
          quanto_multiplier: ".01",
        };
      if (path.endsWith("tickers"))
        return [{ highest_bid: bid, lowest_ask: ask }];
      if (path.endsWith("orders"))
        return { id: path.includes("/spot/") ? spot : perp };
      if (path.includes("/orders/"))
        return {
          status: path.includes("/spot/") ? "closed" : "finished",
          size: -100,
          left: 0,
          filled_amount: "1",
        };
      break;
    }
    case "kucoin": {
      const ok = (data) => ({ code: "200000", data });
      if (path.includes("/symbols/"))
        return ok({
          enableTrading: true,
          priceIncrement: ".01",
          baseIncrement: ".01",
        });
      if (path.includes("/contracts/"))
        return ok({
          status: "Open",
          multiplier: 0.01,
          tickSize: 0.01,
          lotSize: 1,
          markPrice: 100,
          fundingFeeRate: rate,
          fundingRateGranularity: 28800000,
        });
      if (path.endsWith("/level1")) return ok({ bestBid: bid, bestAsk: ask });
      if (path.endsWith("/ticker"))
        return ok({ bestBidPrice: bid, bestAskPrice: ask });
      if (path.endsWith("/orders"))
        return ok({ orderId: path.includes("hf") ? spot : perp });
      if (path.includes("/orders/"))
        return ok({
          active: false,
          isActive: false,
          dealSize: path.includes("hf") ? "1" : 100,
        });
      break;
    }
    case "bybit": {
      const ok = (result) => ({ retCode: 0, retMsg: "OK", result });
      if (path.includes("/instruments-info"))
        return ok({
          list: [
            {
              status: "Trading",
              fundingInterval: 480,
              priceFilter: { tickSize: ".01" },
              lotSizeFilter: { basePrecision: ".01", qtyStep: ".01" },
            },
          ],
        });
      if (path.endsWith("tickers"))
        return ok({
          list: [
            {
              bid1Price: bid,
              ask1Price: ask,
              markPrice: "100",
              fundingRate: rate,
            },
          ],
        });
      if (path.endsWith("/create"))
        return ok({ orderId: body.category === "spot" ? spot : perp });
      if (path.endsWith("/realtime"))
        return ok({
          list: [
            { orderId: body.orderId, orderStatus: "Filled", cumExecQty: "1" },
          ],
        });
      break;
    }
    case "okx": {
      const ok = (x) => ({ code: "0", msg: "", data: [x] });
      if (path.endsWith("instruments"))
        return ok({
          state: "live",
          ctValCcy: "BTC",
          ctVal: ".01",
          tickSz: ".01",
          lotSz: body.instType === "SPOT" ? ".01" : "1",
        });
      if (path.endsWith("ticker"))
        return ok({ bidPx: bid, askPx: ask, last: "100" });
      if (path.endsWith("funding-rate"))
        return ok({
          fundingRate: rate,
          fundingTime: "1000",
          nextFundingTime: "28801000",
        });
      if (path.endsWith("/order"))
        return ok(
          post
            ? { ordId: body.tdMode === "cash" ? spot : perp, sCode: "0" }
            : { state: "filled", accFillSz: body.ordId === spot ? "1" : "100" },
        );
      break;
    }
    case "bitget": {
      const ok = (data) => ({ code: "00000", msg: "success", data });
      if (path.endsWith("/symbols"))
        return ok([
          { status: "online", pricePrecision: "2", quantityPrecision: "2" },
        ]);
      if (path.endsWith("/contracts"))
        return ok([
          {
            symbolStatus: "normal",
            priceEndStep: "1",
            pricePlace: "2",
            sizeMultiplier: ".01",
          },
        ]);
      if (path.endsWith("ticker") || path.endsWith("tickers"))
        return ok([{ bidPr: bid, askPr: ask, markPrice: "100" }]);
      if (path.endsWith("fund-rate"))
        return ok([{ fundingRate: rate, fundingRateInterval: "8" }]);
      if (path.endsWith("place-order"))
        return ok({ orderId: path.includes("spot") ? spot : perp });
      if (path.endsWith("orderInfo"))
        return ok([{ status: "filled", baseVolume: "1" }]);
      if (path.endsWith("detail"))
        return ok({ state: "filled", baseVolume: "1" });
      break;
    }
    case "htx": {
      const ok = (data) => ({ status: "ok", data });
      if (path.endsWith("market-symbols"))
        return ok([{ symbol: "btcusdt", state: "online", pp: 2, ap: 2 }]);
      if (path.endsWith("contract_info"))
        return ok([
          {
            contract_code: "BTC-USDT",
            contract_status: 1,
            price_tick: 0.01,
            contract_size: 0.01,
          },
        ]);
      if (path.endsWith("funding_rate"))
        return ok({
          funding_time: "1000",
          next_funding_time: "28801000",
          funding_rate: rate,
        });
      if (path.endsWith("merged"))
        return {
          status: "ok",
          tick: { bid: [bid, 10], ask: [ask, 10], close: 100 },
        };
      if (path.endsWith("place")) return ok(spot);
      if (path.endsWith("cross_order")) return ok({ order_id_str: perp });
      if (path.endsWith("cross_order_info"))
        return ok([{ status: 6, trade_volume: 100 }]);
      if (path.endsWith(spot))
        return ok({ state: "filled", "field-amount": "1" });
      break;
    }
    case "kraken": {
      const ok = (result) => ({ error: [], result });
      if (path.endsWith("AssetPairs"))
        return ok({
          XBTUSD: { status: "online", tick_size: ".01", lot_decimals: 2 },
        });
      if (path.endsWith("Ticker"))
        return ok({ XBTUSD: { b: [bid], a: [ask] } });
      if (path.endsWith("instruments"))
        return {
          result: "success",
          instruments: [
            {
              symbol: "PF_XBTUSD",
              tradeable: true,
              tickSize: 0.01,
              contractSize: 1,
              contractValueTradePrecision: 2,
            },
          ],
        };
      if (path.includes("/tickers/"))
        return {
          result: "success",
          ticker: { bid, ask, markPrice: 100, relativeFundingRate: rate },
        };
      if (path.endsWith("AddOrder")) return ok({ txid: [spot] });
      if (path.endsWith("sendorder"))
        return {
          result: "success",
          sendStatus: { status: "placed", order_id: perp },
        };
      if (path.endsWith("QueryOrders"))
        return ok({ [spot]: { status: "closed", vol_exec: "1" } });
      if (path.endsWith("/status"))
        return {
          result: "success",
          orders: [
            { status: "FULLY_EXECUTED", order: { orderId: perp, filled: 1 } },
          ],
        };
      break;
    }
    case "coinbase": {
      if (body.method) path = "/" + body.method;
      if (path.endsWith("BTC-USD"))
        return { price_increment: ".01", base_increment: ".01" };
      if (path.endsWith("product_book"))
        return {
          pricebook: { bids: [{ price: bid }], asks: [{ price: ask }] },
        };
      if (path.endsWith("get_instrument"))
        return {
          result: {
            is_active: true,
            future_type: "linear",
            tick_size: 0.01,
            contract_size: 0.01,
          },
        };
      if (path.endsWith("/ticker"))
        return {
          result: {
            best_bid_price: bid,
            best_ask_price: ask,
            mark_price: 100,
            funding_8h: rate,
          },
        };
      if (path.endsWith("/auth"))
        return {
          result: {
            access_token: randomUUID(),
            expires_in: 60,
            token_type: "bearer",
          },
        };
      if (path.endsWith("/orders"))
        return { success: true, success_response: { order_id: spot } };
      if (path.endsWith("/sell"))
        return { result: { order: { order_id: perp } } };
      if (path.endsWith("/get_order_state"))
        return { result: { order_state: "filled", filled_amount: 1 } };
      if (path.endsWith(spot))
        return { order: { status: "FILLED", filled_size: "1" } };
      break;
    }
    case "hyperliquid": {
      switch (body.type ?? body.action?.type) {
        case "spotMeta":
          return spotMeta;
        case "allPerpMetas":
          return [meta];
        case "perpDexs":
          return [null];
        case "metaAndAssetCtxs":
          return [meta, [{ markPx: "100", funding: rate }]];
        case "l2Book":
          return { coin: body.coin, levels: [[{ px: bid }], [{ px: ask }]] };
        case "userRole":
          return { role: "user" };
        case "maxBuilderFee":
          return 100;
        case "setReferrer":
          return { status: "ok", response: { type: "default" } };
        case "order":
          return {
            status: "ok",
            response: {
              type: "order",
              data: {
                statuses: [
                  {
                    filled: {
                      oid: body.action.orders[0].b ? 101 : 202,
                      totalSz: "1",
                    },
                  },
                ],
              },
            },
          };
        case "orderStatus":
          return {
            status: "order",
            order: { status: "filled", order: { origSz: "1", sz: "0" } },
          };
      }
    }
  }
  throw new Error("Unhandled mock path " + path);
}
export const scenarioState = new Set();
