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
 * The settings that matter here, after following "extends", each with the folder of
 * the config that wrote it. A later base overrides an earlier one, the config itself wins.
 */
function readOptions(file, chain = new Set()) {
  const config = readConfig(file);
  const dir = path.dirname(file);
  const options = {};
  chain.add(file);
  for (const specifier of [config.extends ?? []].flat()) {
    try {
      const base = findBaseConfig(specifier, dir);
      if (base && !chain.has(base)) {
        // "references" belong to the config that lists them and are not inherited.
        const { references, ...inherited } = readOptions(base, chain);
        Object.assign(options, inherited);
      }
    } catch {
      // an unreadable base must not hide what this config says itself
    }
  }
  chain.delete(file);
  const { baseUrl, paths } = config.compilerOptions ?? {};
  for (const [key, value] of Object.entries({ baseUrl, paths, files: config.files, include: config.include, exclude: config.exclude })) {
    if (value != null) options[key] = { value, dir };
  }
  options.references = { value: config.references ?? [], dir };
  return options;
}

const toPosix = (file) => file.split(path.sep).join("/");

/** An "include" or "exclude" entry: a file, a folder, or a pattern with *, ** and ?. */
function globRegex(pattern, { andBelow = true } = {}) {
  const source = toPosix(pattern).replace(/\*\*\/|\*\*|\*|\?|[.+^${}()|[\]\\]/g, (token) =>
    token === "**/" ? "(?:.*/)?" : token === "**" ? ".*" : token === "*" ? "[^/]*" : token === "?" ? "[^/]" : `\\${token}`,
  );
  return new RegExp(`^${source}${andBelow ? "(?:/.*)?" : ""}$`);
}

/** The aliases of one config, and which files it is in charge of. */
function toScope(configFile, options) {
  const dir = path.dirname(configFile);
  // "${configDir}" means this project's folder, even when a base config writes it.
  const expand = (value) => value.replace("${configDir}", () => dir);
  const { baseUrl, paths, files, include, exclude } = options;
  const resolveAll = (entry) => entry?.value.map((value) => path.resolve(entry.dir, expand(value)));
  const listed = new Set(resolveAll(files));
  // Without "files" or "include", a config takes everything under its own folder.
  const included = (resolveAll(include) ?? (files ? [] : [dir])).map(globRegex);
  const excluded = (resolveAll(exclude) ?? []).map(globRegex);
  const baseDir = baseUrl && path.resolve(baseUrl.dir, expand(baseUrl.value));
  return {
    dir,
    covers: (file) => {
      if (listed.has(file)) return true;
      const name = toPosix(file);
      return included.some((r) => r.test(name)) && !excluded.some((r) => r.test(name));
    },
    base: baseDir ?? paths?.dir ?? dir,
    paths: Object.fromEntries(Object.entries(paths?.value ?? {}).map(([key, targets]) => [key, targets.map(expand)])),
    hasBaseUrl: baseUrl != null,
  };
}

/** A config and every project it references; the config itself comes first. */
function readScopes(file, seen = new Set()) {
  seen.add(file);
  const options = readOptions(file);
  const scopes = [toScope(file, options)];
  const { value, dir } = options.references;
  for (const reference of value) {
    try {
      let next = path.resolve(dir, reference.path);
      if (!isFile(next)) next = path.join(next, "tsconfig.json");
      if (!seen.has(next)) scopes.push(...readScopes(next, seen));
    } catch {
      // a missing or broken project must not hide the others
    }
  }
  return scopes;
}

/**
 * Reads baseUrl/paths from tsconfig.json or jsconfig.json, the configs they extend
 * and the projects they reference. The first entry is the project's own config.
 */
export function loadAliases(rootDir) {
  for (const name of ["tsconfig.json", "jsconfig.json"]) {
    try {
      return readScopes(path.resolve(rootDir, name));
    } catch {
      // missing or unreadable config: try the next one
    }
  }
  return null;
}

/** The configs to try for a file: the nearest ones that include it, then the project's own. */
function scopesFor(file, scopes) {
  const nearest = (list) => [...list].sort((a, b) => b.dir.length - a.dir.length);
  let found = nearest(scopes.filter((s) => s.covers(file)));
  if (!found.length) found = nearest(scopes.filter((s) => file.startsWith(s.dir + path.sep)));
  return new Set([...found, scopes[0]]);
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

/** The folder patterns of an npm, Yarn or pnpm workspace. */
function workspacePatterns(rootDir, manifest) {
  const declared = manifest.workspaces?.packages ?? manifest.workspaces;
  if (Array.isArray(declared)) return declared;
  let yaml;
  try {
    yaml = fs.readFileSync(path.join(rootDir, "pnpm-workspace.yaml"), "utf8");
  } catch {
    return [];
  }
  const block = yaml.match(/^packages:.*\n((?:[ \t]*(?:[-#].*)?\r?(?:\n|$))*)/m)?.[1] ?? "";
  return [...block.matchAll(/^[ \t]*-[ \t]*["']?([^"'#\r\n]+?)["']?[ \t]*(?:#.*)?\r?$/gm)].map((m) => m[1]);
}

/**
 * The packages of a monorepo by name. Only folders the workspace declares count, so
 * an example that happens to be called "react" never captures the real dependency.
 */
export function loadPackages(rootDir) {
  const root = path.resolve(rootDir);
  const packages = new Map();
  const add = (dir, manifest) => manifest.name && packages.set(manifest.name, { dir, manifest });
  let rootManifest = {};
  try {
    rootManifest = readJson(path.join(root, "package.json"));
  } catch {
    // no root package.json: pnpm-workspace.yaml may still list packages
  }
  // Node lets a package import itself by name only when it has "exports".
  if (rootManifest.exports) add(root, rootManifest);

  const patterns = workspacePatterns(root, rootManifest);
  if (!patterns.length) return packages;
  const matcher = (list) => list.map((p) => globRegex(p.replace(/^\.\//, "").replace(/\/$/, ""), { andBelow: false }));
  const wanted = matcher(patterns.filter((p) => !p.startsWith("!")));
  const unwanted = matcher(patterns.filter((p) => p.startsWith("!")).map((p) => p.slice(1)));
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === "node_modules" || entry.name === ".git") continue;
      const next = path.join(dir, entry.name);
      const name = toPosix(path.relative(root, next));
      if (wanted.some((r) => r.test(name)) && !unwanted.some((r) => r.test(name))) {
        try {
          add(next, readJson(path.join(next, "package.json")));
        } catch {
          // not a package
        }
      }
      visit(next);
    }
  };
  visit(root);
  return packages;
}

/** Every file path an "exports" value can lead to, whatever the condition. */
const leaves = (value) =>
  typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(leaves) : [];

function exportTargets(exports, subpath) {
  const bySubpath = typeof exports === "object" && !Array.isArray(exports) && Object.keys(exports)[0]?.startsWith(".");
  const map = bySubpath ? exports : { ".": exports };
  if (subpath in map) return leaves(map[subpath]);
  // The most specific "*" pattern wins.
  for (const key of Object.keys(map).sort((a, b) => b.length - a.length)) {
    const [prefix, suffix] = key.split("*");
    if (suffix === undefined || !subpath.startsWith(prefix) || !subpath.endsWith(suffix)) continue;
    const middle = subpath.slice(prefix.length, subpath.length - suffix.length);
    return leaves(map[key]).map((target) => target.replaceAll("*", middle));
  }
  return [];
}

/** The source file behind "name" or "name/sub" of a workspace package. */
function resolvePackage(specifier, files, packages) {
  const parts = specifier.split("/");
  const length = specifier.startsWith("@") ? 2 : 1;
  const found = packages?.get(parts.slice(0, length).join("/"));
  if (!found) return undefined;
  const { dir, manifest } = found;
  const rest = parts.slice(length).join("/");
  let targets;
  if (manifest.exports != null) targets = exportTargets(manifest.exports, rest ? `./${rest}` : ".");
  else if (rest) targets = [rest, `src/${rest}`];
  else targets = [manifest.source, manifest.types, manifest.typings, manifest.module, manifest.main, "index", "src/index"];

  for (const target of targets.filter((t) => typeof t === "string")) {
    // The manifest often names build output, which is not in the repository: try its source.
    const plain = target.replace(/^\.\//, "").replace(/\.d(\.[mc]?ts)$/, "$1");
    const source = plain.replace(/^(?:dist|build|lib)(?:\/(?:esm|cjs|types))?\//, "src/");
    for (const candidate of [plain, source, source.replace(/\.d\.[mc]?ts$|\.[mc]?[jt]s$/, "")]) {
      const hit = resolveJsPath(path.resolve(dir, candidate), files);
      if (hit) return hit;
    }
  }
  return undefined;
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

function resolveAlias(specifier, files, { base, paths, hasBaseUrl }) {
  for (const [pattern, targets] of Object.entries(paths)) {
    const [prefix, suffix] = pattern.split("*");
    const matches =
      suffix === undefined
        ? specifier === pattern
        : specifier.startsWith(prefix) && specifier.endsWith(suffix);
    if (!matches) continue;
    const middle = suffix === undefined ? "" : specifier.slice(prefix.length, specifier.length - suffix.length);
    for (const target of targets) {
      const hit = resolveJsPath(path.resolve(base, target.replace("*", middle)), files);
      if (hit) return hit;
    }
  }
  return hasBaseUrl ? resolveJsPath(path.resolve(base, specifier), files) : undefined;
}

function resolveJs(specifier, fromFile, files, aliases, packages) {
  if (/^\.\.?(\/|$)/.test(specifier)) return resolveJsPath(path.resolve(path.dirname(fromFile), specifier), files);
  for (const scope of aliases ? scopesFor(fromFile, aliases) : []) {
    const hit = resolveAlias(specifier, files, scope);
    if (hit) return hit;
  }
  return resolvePackage(specifier, files, packages);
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
export function resolveSpecifiers(file, specifiers, { files, rootDir, aliases, packages }) {
  const resolve = path.extname(file) === ".py" ? (s) => resolvePy(s, file, files, rootDir) : (s) => resolveJs(s, file, files, aliases, packages);
  return new Set(specifiers.map(resolve).filter(Boolean));
}
