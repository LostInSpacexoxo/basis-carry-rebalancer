import { binance } from "./venues/binance.js";
import { bybit } from "./venues/bybit.js";
import { okx } from "./venues/okx.js";
import { bitget } from "./venues/bitget.js";
import { coinbase } from "./venues/coinbase.js";
import { hyperliquid } from "./venues/hyperliquid.js";
import { gateio } from "./venues/gateio.js";
import { kucoin } from "./venues/kucoin.js";
import { htx } from "./venues/htx.js";
import { kraken } from "./venues/kraken.js";
import {
  check,
  exchanges,
  decimal,
  CarryError,
  type Exchange,
} from "./model.js";
import { calculate, type Position } from "./plan.js";

const venues = {
  binance,
  bybit,
  okx,
  bitget,
  coinbase,
  hyperliquid,
  gateio,
  kucoin,
  htx,
  kraken,
};
const tracing = () =>
  [
    "HTX",
    "KRAKEN",
    "BYBIT",
    "BITGET",
    "CB",
    "GATE",
    "KUCOIN",
    "OKX",
    "BINANCE",
  ].some((x) => process.env[x + "TRACE"]) || !!process.env.NODE_DEBUG;
const traceOnImport = tracing();

export interface Query {
  base: string;
  exchange: Exchange;
  feeBps?: string;
}
export function connect(
  { base, exchange, feeBps = "40" }: Query,
  live = false,
) {
  check(!traceOnImport && !tracing(), "Disable SDK tracing and NODE_DEBUG");
  check(
    typeof base === "string" &&
      /^[A-Z0-9]{2,15}$/.test(base) &&
      exchanges.includes(exchange),
    "Invalid base or exchange",
  );
  check(decimal(feeBps).gte(0), "Invalid fees");
  return venues[exchange](base, feeBps, live);
}

export async function scan({
  base,
  exchanges: selected = exchanges,
  feeBps,
}: Omit<Query, "exchange"> & { exchanges?: readonly Exchange[] }) {
  check(
    selected.length &&
      selected.every((x) => exchanges.includes(x)) &&
      /^[A-Z0-9]{2,15}$/.test(base),
    "Invalid base or exchange",
  );
  check(decimal(feeBps ?? 40).gte(0), "Invalid fees");
  return Promise.all(
    selected.map(async (exchange) => {
      try {
        return await connect({ base, exchange, feeBps }).quote();
      } catch {
        return {
          exchange,
          base,
          available: false as const,
          reason: "Market unavailable or quote failed",
        };
      }
    }),
  );
}

export async function plan(query: Query & Position) {
  try {
    return calculate(await connect(query).quote(), query);
  } catch (error) {
    throw error instanceof CarryError
      ? error
      : new CarryError("Quote or planning failed");
  }
}
