import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { findDefinition } from "../src/definition.mjs";
import { getFileHistory, pullRequestOf } from "../src/gitHistory.mjs";
import { assessRisk, findImpact } from "../src/impact.mjs";

function folder(t, files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cc-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (name, content) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), content);
  };
  for (const [name, content] of Object.entries(files)) write(name, content);
  const commit = (message) => {
    const git = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root });
    if (!fs.existsSync(path.join(root, ".git"))) git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", message);
  };
  return { root, write, commit };
}

const lines = (code, symbol, file = "a.ts") => {
  const found = findDefinition(file, code, symbol);
  return found && [found.startLine, found.endLine];
};

test("finds where JS and TS symbols start and end", () => {
  const code = [
    "import { price } from './x';", // 1
    "export async function total(a: number): Promise<{ sum: number }> {", // 2
    "  const text = `${a} } ${price({ a })}`;", // 3
    "  return /[}]/.test(text) ? { sum: 1 } : { sum: 2 };", // 4
    "}", // 5
    "export const add = (a, b) => {", // 6
    "  return a + b;", // 7
    "}", // 8
    "const short = (a) =>", // 9
    "  a * 2", // 10
    "class Shop {", // 11
    "  sell(item) {", // 12
    "    return total(item);", // 13
    "  }", // 14
    "}", // 15
  ].join("\n");
  assert.deepEqual(lines(code, "total"), [2, 5]);
  assert.deepEqual(lines(code, "add"), [6, 8]);
  assert.deepEqual(lines(code, "short"), [9, 10]);
  assert.deepEqual(lines(code, "Shop"), [11, 15]);
  assert.deepEqual(lines(code, "sell"), [12, 14]);
  assert.equal(lines(code, "price"), null);
  assert.equal(lines("function f(): { a: number } {\n  return { a: 1 };\n}", "f")[1], 3);
});

test("finds where Python symbols start and end", () => {
  const code = "LIMIT = 5\n\nasync def total(\n    a,\n):\n    x = a\n\n    return x\n\nclass Shop:\n    def sell(self):\n        pass\n";
  assert.deepEqual(lines(code, "total", "a.py"), [3, 8]);
  assert.deepEqual(lines(code, "Shop", "a.py"), [10, 12]);
  assert.deepEqual(lines(code, "sell", "a.py"), [11, 12]);
  assert.deepEqual(lines(code, "LIMIT", "a.py"), [1, 1]);
});

test("symbol history has only the commits that touched the symbol", (t) => {
  const { root, write, commit } = folder(t);
  const file = (a, b) => `export function a() {\n  return ${a};\n}\n\nexport function b() {\n  return ${b};\n}\n`;
  write("src/x.js", file(1, 1));
  commit("Start");
  write("src/x.js", file(1, 2));
  commit("Change b");
  write("src/x.js", file(2, 2));
  commit("Raise a (#12)\n\nCustomers were charged twice.\n\nSigned-off-by: t");
  write("src/x.js", `// not committed\n// yet\n${file(2, 2)}`);

  const subjects = (symbol) => getFileHistory("src/x.js", { cwd: root, symbol }).commits.map((c) => c.subject);
  assert.deepEqual(subjects("a"), ["Raise a (#12)", "Start"]);
  assert.deepEqual(subjects("b"), ["Change b", "Start"]);
  const [latest] = getFileHistory("src/x.js", { cwd: root, symbol: "a" }).commits;
  assert.equal(latest.body, "Customers were charged twice.");
  assert.equal(latest.pullRequest, 12);
  // From a subfolder, and for a name the file does not define.
  assert.equal(getFileHistory("x.js", { cwd: path.join(root, "src"), symbol: "a" }).commits.length, 2);
  assert.equal(getFileHistory("src/x.js", { cwd: root, symbol: "nothing" }).scope, "file");
});

test("a pull request number is not confused with an issue", () => {
  assert.equal(pullRequestOf("Merge pull request #7 from a/b"), 7);
  assert.equal(pullRequestOf("Fix login (#8)"), 8);
  assert.equal(pullRequestOf("Fix #9 in login"), null);
});

test("impact follows imports through other files, cycles included", (t) => {
  const { root } = folder(t, {
    "src/price.js": 'import "./page.js"; export const price = 1;',
    "src/cart.js": 'import { price } from "./price.js";',
    "src/page.js": 'import "./cart.js";',
    "src/other.js": "const price = 3;",
    "test/page.test.js": 'import "../src/page.js";',
  });
  const impact = findImpact("src/price.js", { rootDir: root, symbol: "price" });
  assert.deepEqual(impact.importers, ["src/cart.js"]);
  assert.deepEqual(impact.indirect, [{ file: "src/page.js", via: "src/cart.js" }]);
  assert.deepEqual(impact.tests, ["test/page.test.js"]);
  assert.deepEqual(impact.symbolUsages.map((u) => u.file), ["src/price.js", "src/cart.js"]);
  assert.deepEqual(impact.sameName, ["src/other.js"]);
});

test("risk grows with the files that depend on it, and without tests", () => {
  const level = (...a) => assessRisk(...a).level;
  assert.equal(level(0, 0, 0), "low");
  assert.equal(level(2, 0, 0), "medium");
  assert.equal(level(2, 2, 0), "high");
  assert.equal(level(2, 0, 1), "low");
  assert.equal(level(5, 0, 1), "medium");
  assert.equal(level(3, 47, 1), "high");
});
