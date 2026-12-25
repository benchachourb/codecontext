/**
 * Extracts import specifiers from source code and resolves them to project files.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const JS_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
// A "/" after one of these starts a regex literal, not a division.
const BEFORE_REGEX = /^(?:[(,=:[!&|?{;+\-*%>~^]|return|typeof|case|do|else|in|of|new|delete|void|throw|yield|await)$/;

/**
 * Splits JS/TS into identifiers, strings and punctuation, dropping comments and
 * regex literals, so that text inside them is never mistaken for an import.
 * `literal` marks the stand-in for a regex or a piece of a template string.
 */
export function tokenize(code) {
  const tokens = [];
  const pattern =
    /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|([A-Za-z_$][\w$]*)|(\s+)|([\s\S])/y;
  const regexLiteral = /\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+\/[a-z]*/y;
  const templateText = /(?:\\[\s\S]|\$(?!\{)|[^`\\$])*(`|\$\{)?/y;
  const braces = []; // true = this "{" was a template "${"
  let pos = 0;

  const readTemplate = (start) => {
    templateText.lastIndex = pos;
    const [text, end] = templateText.exec(code);
    pos += text.length;
    if (end === "${") braces.push(true);
    tokens.push({ type: "other", value: end === "${" ? "(" : ")", literal: true, pos: start, end: pos - 1 });
  };

  while (pos < code.length) {
    if (code[pos] === "/" && code[pos + 1] !== "/" && code[pos + 1] !== "*") {
      const previous = tokens.at(-1);
      if (!previous || (previous.type !== "string" && BEFORE_REGEX.test(previous.value))) {
        regexLiteral.lastIndex = pos;
        if (regexLiteral.test(code)) {
          tokens.push({ type: "other", value: ")", literal: true, pos, end: regexLiteral.lastIndex - 1 });
          pos = regexLiteral.lastIndex;
          continue;
        }
      }
    }
    pattern.lastIndex = pos;
    const [text, comment, string, word, space, punct] = pattern.exec(code);
    const at = { pos, end: pos + text.length - 1 };
    pos += text.length;
    if (comment || space) continue;
    if (string) tokens.push({ type: "string", value: string.slice(1, -1), ...at });
    else if (word) tokens.push({ type: "word", value: word, ...at });
    else if (punct === "`") readTemplate(at.pos);
    else if (punct === "}" && braces.pop()) readTemplate(at.pos);
    else {
      if (punct === "{") braces.push(false);
      tokens.push({ type: "other", value: punct, ...at });
    }
  }
  return tokens;
}

/** Specifiers of import/export-from, side-effect import, import() and require(). */
export function jsSpecifiers(code) {
  const tokens = tokenize(code);
  const found = [];
  tokens.forEach((token, i) => {
    if (token.type !== "word" || tokens[i - 1]?.value === ".") return;
    const next = tokens[i + 1];
    const isCall = next?.value === "(" && tokens[i + 2]?.type === "string";
    if ((token.value === "from" || token.value === "import") && next?.type === "string") found.push(next.value);
    else if ((token.value === "import" || token.value === "require") && isCall) found.push(tokens[i + 2].value);
  });
  return found;
}

/** Python modules as { level: leading dots, parts: dotted name }. */
export function pySpecifiers(code) {
  const clean = code
    .replace(/("""|''')[\s\S]*?\1|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|#[^\n]*/g, '""')
    .replace(/\\\r?\n/g, " ");
  const found = [];
  const add = (dotted) => {
    const level = dotted.match(/^\.*/)[0].length;
    found.push({ level, parts: dotted.slice(level).split(".").filter(Boolean) });
  };
  const names = (list) => list.split(",").map((n) => n.trim().split(/\s+/)[0]).filter((n) => /^[\w.]+$/.test(n));

  const statement = /^[ \t]*(?:from[ \t]+([\w.]+)[ \t]+import[ \t]*(\([^)]*\)|[^\n;]+)|import[ \t]+([^\n;]+))/gm;
  for (const [, from, imported, plain] of clean.matchAll(statement)) {
    if (plain) {
      names(plain).forEach(add);
    } else {
      add(from);
      // "from pkg import mod" may name a submodule.
      for (const name of names(imported.replace(/[()]/g, ""))) add(from.endsWith(".") ? from + name : `${from}.${name}`);
    }
  }
  return found;
}

const isFile = (file) => fs.statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;

/** tsconfig allows comments and trailing commas, which JSON.parse does not. */
function readConfig(file) {
  const tokens = tokenize(fs.readFileSync(file, "utf8"));
  // Rebuild as strict JSON: comments are already gone, drop trailing commas.
  const json = tokens
    .filter((t, i) => !(t.value === "," && /^[}\]]$/.test(tokens[i + 1]?.value)))
    .map((t) => (t.type === "string" ? `"${t.value}"` : t.value))
    .join("");
  return JSON.parse(json);
}

/** The file an "extends" entry names: a path, or a config shipped in a package. */
function findBaseConfig(specifier, fromDir) {
  if (/^\.\.?(\/|$)/.test(specifier) || path.isAbsolute(specifier)) {
    const file = path.resolve(fromDir, specifier);
    return [file, `${file}.json`].find(isFile);
  }
  try {
    // Follows the package's "exports".
    const hit = createRequire(path.join(fromDir, "tsconfig.json")).resolve(specifier);
    if (hit.endsWith(".json") && path.basename(hit) !== "package.json") return hit;
  } catch {
    // not resolvable as a module: look in node_modules by hand
  }
  for (let dir = fromDir; ; dir = path.dirname(dir)) {
    const target = path.join(dir, "node_modules", specifier);
    let named;
    try {
      named = JSON.parse(fs.readFileSync(path.join(target, "package.json"), "utf8")).tsconfig;
    } catch {
      // not a package folder
    }
    const candidates = [target, `${target}.json`, path.join(target, named ?? "tsconfig.json")];
    const hit = candidates.find(isFile);
    if (hit || dir === path.dirname(dir)) return hit;
  }
}

/**
 * baseUrl and paths after following "extends", each with the folder of the config
 * that wrote it. A later base overrides an earlier one, the config itself wins.
 */
function readOptions(file, chain = new Set()) {
  const config = readConfig(file);
  const dir = path.dirname(file);
  const options = {};
  chain.add(file);
  for (const specifier of [config.extends ?? []].flat()) {
    try {
      const base = findBaseConfig(specifier, dir);
      if (base && !chain.has(base)) Object.assign(options, readOptions(base, chain));
    } catch {
      // an unreadable base must not hide what this config says itself
    }
  }
  chain.delete(file);
  const { baseUrl, paths } = config.compilerOptions ?? {};
  if (baseUrl != null) options.baseUrl = { value: baseUrl, dir };
  if (paths != null) options.paths = { value: paths, dir };
  return options;
}

/** Reads baseUrl/paths from tsconfig.json or jsconfig.json and the configs they extend. */
export function loadAliases(rootDir) {
  for (const name of ["tsconfig.json", "jsconfig.json"]) {
    try {
      const { baseUrl, paths } = readOptions(path.join(rootDir, name));
      // "${configDir}" means the project's own folder, even when a base config writes it.
      const expand = (value) => value.replace("${configDir}", () => path.resolve(rootDir));
      const baseDir = baseUrl && path.resolve(baseUrl.dir, expand(baseUrl.value));
      const entries = Object.entries(paths?.value ?? {}).map(([key, targets]) => [key, targets.map(expand)]);
      return {
        base: baseDir ?? paths?.dir ?? path.resolve(rootDir),
        paths: Object.fromEntries(entries),
        hasBaseUrl: baseUrl != null,
      };
    } catch {
      // missing or unreadable config: try the next one
    }
  }
  return null;
}

function resolveJsPath(base, files) {
  const candidates = [base, ...JS_EXTENSIONS.map((e) => base + e)];
  // TypeScript projects write "./x.js" for the source file "./x.ts".
  const written = base.match(/\.[mc]?jsx?$/)?.[0];
  if (written) {
    const stem = base.slice(0, -written.length);
    candidates.push(`${stem}.ts`, `${stem}.tsx`, `${stem}.mts`, `${stem}.cts`);
  }
  candidates.push(...JS_EXTENSIONS.map((e) => path.join(base, `index${e}`)));
  return candidates.find((c) => files.has(c));
}

function resolveJs(specifier, fromFile, files, aliases) {
  if (/^\.\.?(\/|$)/.test(specifier)) return resolveJsPath(path.resolve(path.dirname(fromFile), specifier), files);
  if (!aliases) return undefined;
  for (const [pattern, targets] of Object.entries(aliases.paths)) {
    const [prefix, suffix] = pattern.split("*");
    const matches =
      suffix === undefined
        ? specifier === pattern
        : specifier.startsWith(prefix) && specifier.endsWith(suffix);
    if (!matches) continue;
    const middle = suffix === undefined ? "" : specifier.slice(prefix.length, specifier.length - suffix.length);
    for (const target of targets) {
      const hit = resolveJsPath(path.resolve(aliases.base, target.replace("*", middle)), files);
      if (hit) return hit;
    }
  }
  return aliases.hasBaseUrl ? resolveJsPath(path.resolve(aliases.base, specifier), files) : undefined;
}

function resolvePy({ level, parts }, fromFile, files, rootDir) {
  let bases = [path.dirname(fromFile), rootDir, path.join(rootDir, "src")];
  if (level > 0) bases = [path.resolve(path.dirname(fromFile), ...Array(level - 1).fill(".."))];
  for (const base of bases) {
    const target = path.join(base, ...parts);
    const hit = [`${target}.py`, path.join(target, "__init__.py")].find((c) => files.has(c));
    if (hit) return hit;
  }
  return undefined;
}

/** What a file imports, as written. Depends only on its content, so it can be cached. */
export function extractSpecifiers(file, content) {
  return path.extname(file) === ".py" ? pySpecifiers(content) : jsSpecifiers(content);
}

/** The set of project files those specifiers point to. `files` holds absolute paths. */
export function resolveSpecifiers(file, specifiers, { files, rootDir, aliases }) {
  const resolve = path.extname(file) === ".py" ? (s) => resolvePy(s, file, files, rootDir) : (s) => resolveJs(s, file, files, aliases);
  return new Set(specifiers.map(resolve).filter(Boolean));
}
