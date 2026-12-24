import test from "node:test";
import assert from "node:assert/strict";
import { summarizeHistory } from "../src/summarizer.mjs";

test("summarizeHistory summarizes commits, authors, and patterns", () => {
  const history = {
    inRepo: true,
    file: "src/auth.js",
    commits: [
      { hash: "abc1234", date: "2026-12-20", author: "Ali", subject: "fix: handle expired token" },
      { hash: "def5678", date: "2026-12-10", author: "Sara", subject: "feat: add JWT refresh" },
    ],
  };
  const impact = { importers: ["src/app.js"], tests: [] };
  const summary = summarizeHistory(history, impact);

  assert.match(summary, /2 recent commit/);
  assert.match(summary, /Ali, Sara/);
  assert.match(summary, /1 feature\/addition commit/);
  assert.match(summary, /1 fix\/bug commit/);
  assert.match(summary, /Caution/);
});

test("summarizeHistory handles non-git directories gracefully", () => {
  const summary = summarizeHistory({ inRepo: false, commits: [] }, { importers: [], tests: [] });
  assert.match(summary, /not currently a Git repository/i);
});
