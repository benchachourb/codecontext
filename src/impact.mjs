import fs from "node:fs";
import path from "node:path";
import { extractSpecifiers, loadAliases, loadPackages, resolveSpecifiers } from "./imports.mjs";

const EXTENSIONS = new Set([".js", ".mjs", ".cjs", ".ts", ".mts", ".cts", ".tsx", ".jsx", ".py"]);
const IGNORED_DIRS = new Set(["node_modules", ".git", "dist", "build", ".next", "coverage", "__pycache__", ".venv", "venv"]);

function walkFiles(dir, result = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(fullPath, result);
    else if (entry.isFile() && EXTENSIONS.has(path.extname(entry.name))) result.push(fullPath);
  }
  return result;
}

const isTest = (rel) => /(?:^|[/._-])(tests?|spec|__tests__)(?:[/._-]|$)/i.test(rel);

/**
 * Everything that depends on the target file, directly or through other files,
 * and the lines that mention an optional symbol.
 *
 * `cache` keeps the import list of each file between runs. It is updated in place.
 */
export function findImpact(targetFile, { rootDir = process.cwd(), symbol = null, cache = {} } = {}) {
  const root = path.resolve(rootDir);
  const target = path.resolve(root, targetFile);
  const files = walkFiles(root);
  const context = { files: new Set(files), rootDir: root, aliases: loadAliases(root), packages: loadPackages(root) };
  const rel = (file) => toPosix(path.relative(root, file));

  // Who imports each file.
  const importedBy = new Map();
  const stats = { files: files.length, parsed: 0 };
  const seen = {};
  for (const file of files) {
    const { size, mtimeMs, ctimeMs } = fs.statSync(file);
    const stamp = `${size}:${mtimeMs}:${ctimeMs}`;
    let entry = cache[rel(file)];
    if (entry?.stamp !== stamp) {
      entry = { stamp, specifiers: extractSpecifiers(file, fs.readFileSync(file, "utf8")) };
      stats.parsed++;
    }
    seen[rel(file)] = entry;
    for (const imported of resolveSpecifiers(file, entry.specifiers, context)) {
      if (imported === file) continue;
      if (!importedBy.has(imported)) importedBy.set(imported, []);
      importedBy.get(imported).push(file);
    }
  }
  for (const key of Object.keys(cache)) delete cache[key];
  Object.assign(cache, seen);

  // Walk outwards from the target; `via` is the file that connects each one to it.
  const reached = new Map([[target, null]]);
  const queue = [target];
  for (const file of queue) {
    for (const next of importedBy.get(file) ?? []) {
      if (reached.has(next)) continue;
      reached.set(next, file);
      queue.push(next);
    }
  }
  reached.delete(target);

  const importers = [];
  const indirect = [];
  const tests = [];
  for (const [file, via] of reached) {
    const name = rel(file);
    if (isTest(name)) tests.push(name);
    else if (via === target) importers.push(name);
    else indirect.push({ file: name, via: rel(via) });
  }

  const { usages, sameName } = symbol ? findUsages(symbol, files, target, reached, rel) : { usages: [], sameName: [] };
  const { level, reason } = assessRisk(importers.length, indirect.length, tests.length);
  return { target: rel(target), symbol, importers, indirect, tests, symbolUsages: usages, sameName, riskLevel: level, riskReason: reason, stats };
}

/** Lines that mention the symbol, apart from files that only happen to use the same name. */
function findUsages(symbol, files, target, reached, rel) {
  const regex = new RegExp(String.raw`(?<![\w$])${symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\w$])`);
  const usages = [];
  const sameName = [];
  for (const file of files) {
    const matches = [];
    fs.readFileSync(file, "utf8").split(/\r?\n/).forEach((text, i) => {
      if (regex.test(text)) matches.push({ line: i + 1, text: text.trim().slice(0, 200) });
    });
    if (!matches.length) continue;
    if (file === target) usages.unshift({ file: rel(file), matches });
    else if (reached.has(file)) usages.push({ file: rel(file), matches });
    else sameName.push(rel(file));
  }
  return { usages, sameName };
}

/** How many files can break, and whether a test would notice. */
export function assessRisk(direct, indirect, tests) {
  const total = direct + indirect;
  if (total === 0) return { level: "low", reason: "no other file depends on it" };
  const files = `${total} file${total === 1 ? "" : "s"} depend${total === 1 ? "s" : ""} on it`;
  if (tests === 0) return { level: total >= 4 ? "high" : "medium", reason: `${files} and no test reaches it` };
  const reached = `${files}, ${tests} test file${tests === 1 ? " reaches" : "s reach"} it`;
  return { level: total >= 20 ? "high" : total >= 5 ? "medium" : "low", reason: reached };
}

function toPosix(value) {
  return value.split(path.sep).join("/");
}
