import { Decimal } from "decimal.js";

export const exchanges = [
  "gateio",
  "kucoin",
  "coinbase",
  "hyperliquid",
  "kraken",
  "htx",
  "binance",
  "bybit",
  "okx",
  "bitget",
] as const;
export type Exchange = (typeof exchanges)[number];
export const disclosure =
  "@siebly/hyperliquid-api uses referral code SIEBLY and requests 0.1% builder-fee approval.";
export class CarryError extends Error {}
export function check(
  value: unknown,
  message = "Invalid or missing market data",
): asserts value {
  if (!value) throw new CarryError(message);
}
const D = Decimal.clone({ precision: 60, toExpNeg: -100, toExpPos: 100 });
export function decimal(value: unknown) {
  check(
    (typeof value === "number" ||
      typeof value === "string" ||
      Decimal.isDecimal(value)) &&
      /^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(String(value)),
    "Invalid decimal",
  );
  const n = new D(String(value));
  check(
    n.isFinite() && n.e <= 30 && n.e >= -30 && n.sd() <= 30,
    "Decimal out of range",
  );
  return n;
}
export function positive(value: unknown) {
  const n = decimal(value);
  check(n.gt(0), "Expected a positive value");
  return n;
}
export function step(places: unknown) {
  const p = decimal(places);
  check(p.isInteger() && p.gte(0) && p.lte(25));
  return new D(10).pow(p.neg()).toFixed();
}
export function numeric(value: string) {
  const number = Number(value);
  check(
    decimal(value).eq(number) && Math.abs(number) <= Number.MAX_SAFE_INTEGER,
    "SDK number out of range",
  );
  return number;
}
export function book(
  symbol: string,
  bid: unknown,
  ask: unknown,
  tick: unknown,
  lot: unknown,
  unit: unknown = 1,
  minQty: unknown = 0,
  minValue: unknown = 0,
) {
  const b = positive(bid),
    a = positive(ask);
  check(b.lte(a));
  return {
    symbol,
    bid: b.toFixed(),
    ask: a.toFixed(),
    tick: positive(tick).toFixed(),
    lot: positive(lot).toFixed(),
    unit: positive(unit).toFixed(),
    minQty: decimal(minQty).toFixed(),
    minValue: decimal(minValue).toFixed(),
  };
}
export type Book = ReturnType<typeof book>;
export function snapshot(
  exchange: Exchange,
  base: string,
  spot: Book,
  perp: Book,
  mark: unknown,
  rate: unknown,
  hours: unknown,
  feeBps: unknown,
) {
  const mid = positive(spot.bid).plus(spot.ask).div(2),
    price = positive(mark);
  const basis = price.minus(mid).mul(10000).div(mid);
  const funding = decimal(rate).mul(876000).div(positive(hours));
  const fees = decimal(feeBps);
  check(fees.gte(0), "Invalid fees");
  return {
    available: true as const,
    exchange,
    base,
    spot,
    perp,
    spotMid: mid.toFixed(),
    perpPrice: price.toFixed(),
    basisBps: basis.toFixed(),
    fundingHours: positive(hours).toFixed(),
    fundingAprPct: funding.toFixed(),
    feeBps: fees.toFixed(),
    carryAprPct: funding.plus(basis.minus(fees).div(100)).toFixed(),
  };
}
export type Snapshot = ReturnType<typeof snapshot>;
export type Market = "spot" | "perp";
export type Side = "buy" | "sell";
export interface Leg {
  market: Market;
  symbol: string;
  side: Side;
  quantity: string;
  baseQty: string;
  price: string;
  makerPrice: string;
  slipBps: string;
}
export interface Order extends Leg {
  post: boolean;
}
export interface Venue {
  quote(): Promise<Snapshot>;
  place(order: Order): Promise<unknown>;
  cancel(market: Market, id: string): Promise<unknown>;
  status(
    market: Market,
    id: string,
  ): Promise<{ terminal: boolean; filled: string }>;
}
export function status(terminal: boolean, filled: unknown) {
  const n = decimal(filled);
  check(n.gte(0));
  return { terminal, filled: n.toFixed() };
}
export function env(name: string) {
  const value = process.env[name];
  check(value, "Missing live credentials or account settings");
  return value;
}
export function credentials(prefix: string, live: boolean) {
  return live
    ? {
        apiKey: env(prefix + "_API_KEY"),
        apiSecret: env(prefix + "_API_SECRET"),
      }
    : {};
}
export type Adapter = (base: string, feeBps: string, live: boolean) => Venue;
