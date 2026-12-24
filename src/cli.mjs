#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { getFileHistory } from "./gitHistory.mjs";
import { findImpact } from "./impact.mjs";
import { loadCache, saveCache } from "./cache.mjs";
import { summarizeHistory } from "./summarizer.mjs";

const HELP = `CodeContext: why the code is like this, and what breaks if you change it.

  codecontext <file> [options]

  -s, --symbol <name>   history and usages of one function, class or variable
  -r, --root <dir>      project folder (default: current folder)
  -n, --limit <count>   most commits to show (default: 8)
  --json                print the result as JSON
  --no-cache            read every file again
  -h, --help            show this message`;

function fail(message) {
  console.error(`Error: ${message}`);
  process.exit(1);
}

function readArgs() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        symbol: { type: "string", short: "s" },
        root: { type: "string", short: "r", default: "." },
        limit: { type: "string", short: "n", default: "8" },
        json: { type: "boolean" },
        "no-cache": { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (error) {
    return fail(error.message);
  }
}

function formatReport(history, impact, summary) {
  const lines = [];
  const list = (title, items, empty) => {
    lines.push(`  ${title} (${items.length}):`);
    items.slice(0, 20).forEach((item) => lines.push(`    - ${item}`));
    if (items.length > 20) lines.push(`    ... and ${items.length - 20} more`);
    if (!items.length) lines.push(`    ${empty}`);
  };

  lines.push(`CodeContext: ${impact.target}${impact.symbol ? ` › ${impact.symbol}` : ""}`, "", summary, "");

  lines.push(`WHY (history of the ${history.scope})`);
  if (!history.inRepo) lines.push("  Not inside a Git repository.");
  else if (!history.commits.length) lines.push("  No commits for this file yet.");
  if (impact.symbol && history.scope === "file" && history.commits.length) {
    lines.push(`  "${impact.symbol}" is not defined in the committed file, so this is the history of the whole file.`);
  }
  for (const c of history.commits) {
    lines.push(`  ${c.hash}  ${c.date}  ${c.author}: ${c.subject}${c.pullRequest && !c.subject.includes(`#${c.pullRequest}`) ? ` (#${c.pullRequest})` : ""}`);
    if (c.body) lines.push(...c.body.split("\n").slice(0, 6).map((l) => `      ${l}`.trimEnd()));
  }

  lines.push("", `IMPACT  risk of changing this file: ${impact.riskLevel.toUpperCase()} (${impact.riskReason})`);
  list("Imported by", impact.importers, "none");
  list("Reached through another file", impact.indirect.map((x) => `${x.file} (via ${x.via})`), "none");
  list("Tests that reach it", impact.tests, "none: consider adding one before editing");

  if (impact.symbol) {
    lines.push("", `USAGES of ${impact.symbol}`);
    if (!impact.symbolUsages.length) lines.push("  none");
    for (const usage of impact.symbolUsages) {
      lines.push(`  ${usage.file}`);
      usage.matches.slice(0, 5).forEach((m) => lines.push(`    L${m.line}: ${m.text}`));
      if (usage.matches.length > 5) lines.push(`    ... and ${usage.matches.length - 5} more`);
    }
    if (impact.sameName.length) lines.push(`  Same name in ${impact.sameName.length} file(s) that do not import this one, probably unrelated.`);
  }
  return lines.join("\n");
}

const { values, positionals } = readArgs();
if (values.help || !positionals.length) {
  console.log(HELP);
  process.exit(values.help ? 0 : 1);
}
const root = path.resolve(values.root);
const limit = Number(values.limit);
if (!Number.isInteger(limit) || limit < 1) fail("--limit must be a whole number above 0");
const target = path.resolve(root, positionals[0]);
if (!fs.statSync(target, { throwIfNoEntry: false })?.isFile()) fail(`file not found: ${target}`);
if (path.relative(root, target).startsWith("..")) fail(`${target} is outside the project folder ${root}`);

const symbol = values.symbol || null;
const cache = values["no-cache"] ? {} : loadCache(root);
const history = getFileHistory(target, { cwd: root, limit, symbol });
const impact = findImpact(target, { rootDir: root, symbol, cache });
if (!values["no-cache"] && impact.stats.parsed) saveCache(root, cache);
const summary = summarizeHistory(history, impact);
console.log(values.json ? JSON.stringify({ summary, history, impact }, null, 2) : formatReport(history, impact, summary));
