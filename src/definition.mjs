/**
 * Finds the lines a function, class or variable is defined on.
 */
import path from "node:path";
import { tokenize } from "./imports.mjs";

const KEYWORDS = new Set(["function", "class", "const", "let", "var", "interface", "type", "enum"]);
// Words that look like a method definition when followed by "(...) {".
const NOT_METHODS = new Set(["if", "for", "while", "switch", "catch", "function", "return", "with"]);
const OPEN = new Set(["(", "[", "{"]);
const CLOSE = new Set([")", "]", "}"]);
// A statement continues on the next line around one of these.
const CONTINUES = /^[=+\-*/%&|^?:.,<>([{]$/;

export function findDefinition(file, code, symbol) {
  if (!symbol) return null;
  return path.extname(file) === ".py" ? findPython(code, symbol) : findJs(code, symbol);
}

function findJs(code, symbol) {
  const tokens = tokenize(code);
  const lineOf = lineCounter(code);
  const is = (i, value) => tokens[i]?.type === "other" && !tokens[i].literal && tokens[i].value === value;

  /** Index of the bracket that closes the one at i. */
  const closing = (i) => {
    let depth = 0;
    for (let j = i; j < tokens.length; j++) {
      if (tokens[j].type !== "other" || tokens[j].literal) continue;
      if (OPEN.has(tokens[j].value)) depth++;
      else if (CLOSE.has(tokens[j].value) && --depth === 0) return j;
    }
    return -1;
  };

  /** Index of the "}" ending the body that follows i, or -1 when there is no body. */
  const bodyEnd = (i) => {
    for (let j = i; j < tokens.length; j++) {
      if (is(j, ";") || is(j, "}")) return -1;
      if (is(j, "(") || is(j, "[")) j = closing(j);
      // "{" after one of these belongs to a TypeScript type, not the body.
      else if (is(j, "{") && [":", "|", "&", "<", ","].some((v) => is(j - 1, v))) j = closing(j);
      else if (is(j, "{")) return closing(j);
      if (j < 0) return -1;
    }
    return -1;
  };

  /** Index of the last token of the statement that starts at i. */
  const statementEnd = (i) => {
    for (let j = i; j < tokens.length; j++) {
      if (is(j, ";")) return j;
      if (tokens[j].type === "other" && !tokens[j].literal) {
        if (OPEN.has(tokens[j].value)) {
          j = closing(j);
          if (j < 0) return -1;
        } else if (CLOSE.has(tokens[j].value)) return j - 1;
      }
      const next = tokens[j + 1];
      if (!next) return j;
      const newLine = lineOf(next.pos) > lineOf(tokens[j].end);
      const open = (t) => t.type === "other" && !t.literal && CONTINUES.test(t.value);
      if (newLine && !open(tokens[j]) && !open(next)) return j;
    }
    return -1;
  };

  const candidates = [];
  tokens.forEach((token, i) => {
    if (token.type !== "word" || token.value !== symbol) return;
    const before = is(i - 1, "*") ? tokens[i - 2] : tokens[i - 1];
    if (before?.type === "word" && KEYWORDS.has(before.value)) {
      const hasBody = ["function", "class", "interface", "enum"].includes(before.value);
      candidates.push({ start: before.pos, end: hasBody ? bodyEnd(i + 1) : statementEnd(i), rank: 0 });
    } else if (is(i + 1, "(") && !is(i - 1, ".") && !NOT_METHODS.has(symbol) && before?.value !== "new") {
      const close = closing(i + 1);
      if (close > 0 && (is(close + 1, "{") || is(close + 1, ":"))) candidates.push({ start: token.pos, end: bodyEnd(close + 1), rank: 1 });
    }
  });
  const found = candidates.filter((c) => c.end >= 0).sort((a, b) => a.rank - b.rank)[0];
  return found ? { startLine: lineOf(found.start), endLine: lineOf(tokens[found.end].end) } : null;
}

function findPython(code, symbol) {
  const lines = code.split(/\r?\n/);
  const name = symbol.replace(/[^\w]/g, "");
  const start = lines.findIndex((l) => new RegExp(String.raw`^\s*(?:(?:async\s+)?def|class)\s+${name}\b`).test(l));
  if (start < 0) {
    const at = lines.findIndex((l) => new RegExp(String.raw`^${name}\s*(?::[^=]+)?=(?!=)`).test(l));
    return at < 0 ? null : { startLine: at + 1, endLine: at + 1 };
  }
  const indent = (line) => line.match(/^\s*/)[0].length;
  let end = start;
  for (let i = start + 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    if (indent(lines[i]) <= indent(lines[start]) && !/^\s*[)\]#]/.test(lines[i])) break;
    end = i;
  }
  return { startLine: start + 1, endLine: end + 1 };
}

function lineCounter(code) {
  const starts = [0];
  for (let i = code.indexOf("\n"); i >= 0; i = code.indexOf("\n", i + 1)) starts.push(i + 1);
  return (pos) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid] <= pos) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  };
}
