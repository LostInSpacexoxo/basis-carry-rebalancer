import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
const cwd = mkdtempSync(join(tmpdir(), "carry-package-"));
try {
  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify({ name: "carry-smoke", private: true }),
  );
  const [{ filename }] = JSON.parse(
    execFileSync("npm", [
      "pack",
      "--json",
      "--ignore-scripts",
      "--pack-destination",
      cwd,
    ]),
  );
  execFileSync(
    "npm",
    ["install", "--ignore-scripts", "--no-audit", "--no-fund", "./" + filename],
    { cwd, stdio: "inherit" },
  );
  const cli = execFileSync(
    join(cwd, "node_modules/.bin/basis-carry-rebalancer"),
    ["--help"],
    { cwd, encoding: "utf8" },
  );
  assert.match(cli, /rebalance/);
  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import * as api from 'basis-carry-rebalancer'
 for(const k of ['scan','plan','rebalance','journal']) if(typeof api[k]!=='function')process.exit(1)`,
    ],
    { cwd },
  );
  console.log("Packed CLI and ESM import passed");
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
