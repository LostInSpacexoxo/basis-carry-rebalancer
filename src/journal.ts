import {
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import lockfile from "proper-lockfile";
import {
  CarryError,
  check,
  exchanges,
  type Exchange,
  type Market,
  type Side,
} from "./model.js";

export const defaultJournal = "basis-carry.jsonl";
const states = [
  "started",
  "submitting",
  "accepted",
  "cancel-requested",
  "closed",
  "simulated",
  "uncertain",
  "failed",
  "complete",
] as const;
type State = (typeof states)[number];
export interface Event {
  at: string;
  key: string;
  exchange: Exchange;
  base: string;
  dryRun: boolean;
  state: State;
  market?: Market;
  side?: Side;
  quantity?: string;
  price?: string;
  post?: boolean;
  orderId?: string;
  filled?: string;
  error?: string;
}

function sync(path: string) {
  const fd = openSync(path, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

// Readers see a complete old or new snapshot. Ignore only an unterminated tail.
export function journal(path = defaultJournal): Event[] {
  try {
    if (!existsSync(path)) return [];
    const raw = readFileSync(path, "utf8");
    const lines = raw.split("\n");
    const tail = lines.pop();
    if (tail) {
      try {
        JSON.parse(tail);
        lines.push(tail);
      } catch {
        check(lines.length && tail.startsWith("{"));
      }
    }
    return lines.map((line) => {
      const x = JSON.parse(line);
      check(
        /^[a-f0-9]{64}$/.test(x.key) &&
          states.includes(x.state) &&
          exchanges.includes(x.exchange) &&
          /^[A-Z0-9]{2,15}$/.test(x.base) &&
          typeof x.dryRun === "boolean",
      );
      check(
        Object.keys(x).every((k) =>
          [
            "at",
            "key",
            "exchange",
            "base",
            "dryRun",
            "state",
            "market",
            "side",
            "quantity",
            "price",
            "post",
            "orderId",
            "filled",
            "error",
          ].includes(k),
        ),
      );
      return x;
    });
  } catch {
    throw new CarryError("Journal unreadable or corrupt");
  }
}

export function recorder(
  path: string,
  key: string,
  exchange: Exchange,
  base: string,
  dryRun: boolean,
) {
  const file = resolve(path);
  const digest = createHash("sha256").update(key).digest("hex");
  return (
    state: State,
    fields: Partial<
      Pick<
        Event,
        "market" | "side" | "quantity" | "price" | "post" | "orderId" | "filled"
      >
    > = {},
  ) => {
    let release: (() => void) | undefined;
    const tmp = file + "." + randomUUID() + ".tmp";
    try {
      release = lockfile.lockSync(file, { realpath: false, stale: 30000 });
      const rows = journal(file);
      if (state === "started")
        check(
          !rows.some((x) => x.key === digest),
          "Idempotency key already recorded",
        );
      rows.push({
        at: new Date().toISOString(),
        key: digest,
        exchange,
        base,
        dryRun,
        state,
        ...fields,
        ...(state === "failed" || state === "uncertain"
          ? { error: "Reconciliation required" }
          : {}),
      });
      writeFileSync(
        tmp,
        rows.map((row) => JSON.stringify(row) + "\n").join(""),
        { mode: 0o600, flag: "wx" },
      );
      sync(tmp);
      renameSync(tmp, file);
      sync(dirname(file));
    } catch (error) {
      throw error instanceof CarryError
        ? error
        : new CarryError("Journal locked or write failed");
    } finally {
      try {
        if (existsSync(tmp)) unlinkSync(tmp);
        release?.();
      } catch {
        throw new CarryError("Journal cleanup failed");
      }
    }
  };
}
