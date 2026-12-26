import { execFileSync } from "node:child_process";
if (process.env.BASIS_CARRY_LIVE_DATA !== "1") {
  console.error("Set BASIS_CARRY_LIVE_DATA=1 to enable public API tests.");
  process.exit(2);
}
execFileSync("npm", ["run", "build"], { stdio: "inherit" });
const { scan, exchanges } = await import("../dist/index.js");
const rows = await scan({ base: "BTC" });
for (const row of rows)
  console.log(row.exchange, row.available ? "ok" : "unavailable");
if (rows.length !== exchanges.length || rows.some((x) => !x.available))
  process.exitCode = 1;
