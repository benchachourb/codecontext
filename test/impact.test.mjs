import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { findImpact } from "../src/impact.mjs";

const rootDir = path.resolve(import.meta.dirname, "..");

test("findImpact detects cli.mjs importing impact.mjs", () => {
  const result = findImpact("src/impact.mjs", { rootDir, symbol: "findImpact" });
  assert.ok(result.importers.includes("src/cli.mjs"));
  assert.ok(result.tests.some((t) => t.includes("impact.test.mjs")));
  assert.ok(result.symbolUsages.length >= 1);
});

test("findImpact detects cli.mjs importing gitHistory.mjs", () => {
  const result = findImpact("src/gitHistory.mjs", { rootDir, symbol: "getFileHistory" });
  assert.ok(result.importers.includes("src/cli.mjs"));
  assert.equal(result.symbol, "getFileHistory");
});
