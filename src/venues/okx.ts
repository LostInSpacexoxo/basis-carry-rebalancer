import { RestClient } from "okx-api";
import {
  book,
  check,
  credentials,
  env,
  positive,
  snapshot,
  status,
  type Adapter,
  type Market,
} from "../model.js";

export const okx: Adapter = (base, fee, live) => {
  const c = new RestClient({
    ...credentials("OKX", live),
    apiPass: live ? env("OKX_API_PASSPHRASE") : undefined,
  });
  const pair = base + "-USDT",
    swap = pair + "-SWAP";
  const inst = (market: Market) => (market === "spot" ? pair : swap);
  return {
    async quote() {
      const [[s], [p], [t], [f], [r]] = await Promise.all([
        c.getInstruments({ instType: "SPOT", instId: pair }),
        c.getInstruments({ instType: "SWAP", instId: swap }),
        c.getTicker({ instId: pair }),
        c.getTicker({ instId: swap }),
        c.getFundingRate({ instId: swap }),
      ]);
      check(s.state === "live" && p.state === "live" && p.ctValCcy === base);
      return snapshot(
        "okx",
        base,
        book(pair, t.bidPx, t.askPx, s.tickSz, s.lotSz, 1, s.minSz),
        book(swap, f.bidPx, f.askPx, p.tickSz, p.lotSz, p.ctVal, p.minSz),
        f.last,
        r.fundingRate,
        positive(r.nextFundingTime).minus(r.fundingTime).div(3600000),
        fee,
      );
    },
    async place(o) {
      const [x] = await c.submitOrder({
        instId: o.symbol,
        tdMode: o.market === "spot" ? "cash" : "cross",
        side: o.side,
        ordType: o.post ? "post_only" : "ioc",
        sz: o.quantity,
        px: o.price,
        ...(o.market === "perp" ? { reduceOnly: o.side === "buy" } : {}),
      });
      check(String(x.sCode) === "0");
      return x.ordId;
    },
    cancel: (market, ordId) => c.cancelOrder({ instId: inst(market), ordId }),
    async status(market, ordId) {
      const [x] = await c.getOrderDetails({ instId: inst(market), ordId });
      return status(
        ["filled", "canceled", "mmp_canceled"].includes(x.state),
        x.accFillSz,
      );
    },
  };
};
