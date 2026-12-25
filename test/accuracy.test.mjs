import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { findImpact } from "../src/impact.mjs";

const cli = fileURLToPath(new URL("../src/cli.mjs", import.meta.url));

function project(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cc-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), content);
  }
  return root;
}

const importersOf = (root, target) => findImpact(target, { rootDir: root }).importers.sort();

test("similar names are not importers", (t) => {
  const root = project(t, {
    "src/log.js": "export function log() {}",
    "src/catalog.js": "",
    "src/a.js": 'import { x } from "./catalog.js";',
    "src/b.js": 'import y from "@/lib/dialog";',
    "src/c.js": 'import z from "log";', // an npm package, not src/log.js
    "other/log.js": "",
    "other/d.js": 'import "./log.js";',
  });
  assert.deepEqual(importersOf(root, "src/log.js"), []);
});

test("every JS/TS import form is found", (t) => {
  const root = project(t, {
    "src/log.js": "export function log() {}",
    "src/static.js": 'import { log } from "./log";',
    "src/multi.js": 'import {\n  log,\n} from "./log.js";',
    "src/side.js": 'import "./log.js";',
    "src/dyn.js": 'const m = await import("./log.js");',
    "src/cjs.cjs": 'const { log } = require("./log");',
    "src/reexport.js": 'export * from "./log.js";',
    "src/template.js": "const s = `${require('./log').log}`;",
    "src/regex.js": 'const q = /["\']/g;\nimport("./log.js");',
  });
  assert.equal(importersOf(root, "src/log.js").length, 8);
});

test("imports inside comments and strings are ignored", (t) => {
  const root = project(t, {
    "src/log.js": "",
    "src/a.js": '// import "./log.js";\n/* require("./log") */\nconst s = \'import "./log.js"\';\nconst r = Array.from("./log");',
    "src/b.py": "",
  });
  assert.deepEqual(importersOf(root, "src/log.js"), []);
});

test("directory index, TS .js specifiers and tsconfig aliases resolve", (t) => {
  const root = project(t, {
    "tsconfig.json": '{\n  // comment\n  "compilerOptions": { "paths": { "@/*": ["./src/*"], }, },\n}',
    "src/lib/index.ts": "",
    "src/log.ts": "",
    "src/a.ts": 'import x from "./lib";',
    "src/b.ts": 'import y from "./log.js";',
    "src/c.ts": 'import z from "@/log";',
  });
  assert.deepEqual(importersOf(root, "src/lib/index.ts"), ["src/a.ts"]);
  assert.deepEqual(importersOf(root, "src/log.ts"), ["src/b.ts", "src/c.ts"]);
});

test("Python imports resolve to the right module", (t) => {
  const root = project(t, {
    "pkg/__init__.py": "",
    "pkg/log.py": "",
    "pkg/a.py": "from .log import x",
    "pkg/b.py": "from . import (\n    log,  # why\n)",
    "c.py": "import pkg.log as l",
    "d.py": "from pkg import log",
    "e.py": "import logging\nfrom catalog import x\n# import pkg.log\n'''\nimport pkg.log\n'''",
  });
  assert.deepEqual(importersOf(root, "pkg/log.py"), ["c.py", "d.py", "pkg/a.py", "pkg/b.py"]);
});

test("cache follows impact changes and stays out of the project", (t) => {
  const root = project(t, { "src/log.js": "", "src/a.js": 'import "./log.js";' });
  const cacheDir = project(t, {});
  const git = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "init");
  const run = () =>
    JSON.parse(execFileSync("node", [cli, "src/log.js", "--root", root, "--json"], {
      env: { ...process.env, CODECONTEXT_CACHE_DIR: cacheDir },
    }));

  const first = run();
  assert.match(first.summary, /Caution/);
  assert.equal(first.impact.stats.parsed, 2);
  assert.equal(run().impact.stats.parsed, 0);
  fs.mkdirSync(path.join(root, "test"));
  fs.writeFileSync(path.join(root, "test/log.test.js"), 'import "../src/log.js";');
  const after = run();
  assert.equal(after.impact.stats.parsed, 1);
  assert.doesNotMatch(after.summary, /Caution/);
  assert.equal(fs.readdirSync(cacheDir).length, 1);
  assert.deepEqual(fs.readdirSync(root).sort(), [".git", "src", "test"]);
});

test("JSX tags are not read as regex literals", (t) => {
  const root = project(t, {
    "src/log.js": "",
    "src/a.tsx": 'const a = <b>x</b>; const l = require("./log"); const c = <i>y</i>;',
    "src/b.tsx": 'const a = <A x={1} />; const l = require("./log"); const c = <A y={2} />;',
  });
  assert.deepEqual(importersOf(root, "src/log.js"), ["src/a.tsx", "src/b.tsx"]);
});

test("aliases written in an extended config resolve from that config's folder", (t) => {
  const root = project(t, {
    "tsconfig.json": '{ "extends": "./config/base" }',
    "config/base.json": '{ "compilerOptions": { "paths": { "@/*": ["../src/*"] } } }',
    "src/log.ts": "",
    "src/a.ts": 'import x from "@/log";',
  });
  assert.deepEqual(importersOf(root, "src/log.ts"), ["src/a.ts"]);
});

test("extends chains, arrays, packages and overrides", (t) => {
  const root = project(t, {
    "tsconfig.json": '{ "extends": ["shared", "@org/cfg/strict.json", "./mid.json"] }',
    "node_modules/shared/tsconfig.json": '{ "compilerOptions": { "paths": { "@/*": ["../../wrong/*"] } } }',
    "node_modules/@org/cfg/strict.json": '{ "compilerOptions": { "baseUrl": "../../../src" } }',
    "mid.json": '{ "extends": "./configs/paths.json" }',
    "configs/paths.json": '{ "compilerOptions": { "paths": { "~/*": ["lib/*"] } } }',
    "src/lib/log.ts": "",
    "src/a.ts": 'import x from "~/log";',
    "src/b.ts": 'import x from "lib/log";',
    "src/c.ts": 'import x from "@/lib/log";', // replaced by the later "paths"
  });
  assert.deepEqual(importersOf(root, "src/lib/log.ts"), ["src/a.ts", "src/b.ts"]);
});

test("a package config behind exports, and ${configDir}", (t) => {
  const root = project(t, {
    "tsconfig.json": '{ "extends": "@org/cfg" }',
    "node_modules/@org/cfg/package.json": '{ "name": "@org/cfg", "exports": { ".": "./base.json" } }',
    "node_modules/@org/cfg/base.json": '{ "compilerOptions": { "paths": { "@/*": ["${configDir}/src/*"] } } }',
    "src/log.ts": "",
    "src/a.ts": 'import x from "@/log";',
  });
  assert.deepEqual(importersOf(root, "src/log.ts"), ["src/a.ts"]);
});

test("a missing or circular base keeps the config's own aliases", (t) => {
  const root = project(t, {
    "tsconfig.json": '{ "extends": ["./gone.json", "./loop.json"], "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }',
    "loop.json": '{ "extends": "./tsconfig.json" }',
    "src/log.ts": "",
    "src/a.ts": 'import x from "@/log";',
  });
  assert.deepEqual(importersOf(root, "src/log.ts"), ["src/a.ts"]);
});

test("aliases of a referenced project resolve, as in the Vite templates", (t) => {
  const root = project(t, {
    "tsconfig.json": '{ "files": [], "references": [{ "path": "./tsconfig.app.json" }, { "path": "./tsconfig.node.json" }] }',
    "tsconfig.app.json": '{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } }, "include": ["src"] }',
    "tsconfig.node.json": '{ "include": ["vite.config.ts"] }',
    "src/log.ts": "",
    "src/a.ts": 'import x from "@/log";',
  });
  assert.deepEqual(importersOf(root, "src/log.ts"), ["src/a.ts"]);
});

test("each referenced project uses its own aliases", (t) => {
  const own = '{ "compilerOptions": { "paths": { "@/*": ["${configDir}/src/*"] } } }';
  const root = project(t, {
    "tsconfig.json": '{ "files": [], "references": [{ "path": "packages/a" }, { "path": "packages/b" }, { "path": "gone" }] }',
    "packages/a/tsconfig.json": '{ "extends": "../../base.json" }',
    "packages/b/tsconfig.json": '{ "extends": "../../base.json", "references": [{ "path": "../a" }] }',
    "base.json": own,
    "packages/a/src/log.ts": "",
    "packages/a/src/x.ts": 'import x from "@/log";',
    "packages/b/src/log.ts": "",
    "packages/b/src/y.ts": 'import x from "@/log";',
  });
  assert.deepEqual(importersOf(root, "packages/a/src/log.ts"), ["packages/a/src/x.ts"]);
  assert.deepEqual(importersOf(root, "packages/b/src/log.ts"), ["packages/b/src/y.ts"]);
});

test("include and exclude decide which config a file belongs to", (t) => {
  const paths = (dir) => `"compilerOptions": { "paths": { "@/*": ["./${dir}/*"] } }`;
  const root = project(t, {
    "tsconfig.json": '{ "files": [], "references": [{ "path": "./app.json" }, { "path": "./spec.json" }] }',
    "app.json": `{ ${paths("src")}, "include": ["src/**/*.ts"], "exclude": ["src/**/*.spec.ts"] }`,
    "spec.json": `{ ${paths("mocks")}, "include": ["src/**/*.spec.ts"] }`,
    "src/log.ts": "",
    "mocks/log.ts": "",
    "src/a.ts": 'import x from "@/log";',
    "src/deep/b.spec.ts": 'import x from "@/log";',
  });
  assert.deepEqual(importersOf(root, "src/log.ts"), ["src/a.ts"]);
  assert.deepEqual(findImpact("mocks/log.ts", { rootDir: root }).tests, ["src/deep/b.spec.ts"]);
});

test("monorepo package names resolve to their source files", (t) => {
  const root = project(t, {
    "package.json": '{ "workspaces": ["packages/*", "!packages/off"] }',
    "packages/core/package.json": JSON.stringify({
      name: "@org/core",
      exports: { ".": { types: "./dist/index.d.ts", import: "./dist/index.js" }, "./*": "./src/*.ts" },
    }),
    "packages/core/src/index.ts": "",
    "packages/core/src/log.ts": "",
    "packages/plain/package.json": '{ "name": "plain", "main": "dist/main.js" }',
    "packages/plain/src/main.ts": "",
    "packages/off/package.json": '{ "name": "off" }',
    "packages/off/index.js": "",
    "examples/react/package.json": '{ "name": "react" }',
    "examples/react/index.js": "",
    "app/a.ts": 'import x from "@org/core";',
    "app/b.ts": 'import x from "@org/core/log";',
    "app/c.ts": 'import x from "plain"; import y from "off"; import z from "react";',
  });
  assert.deepEqual(importersOf(root, "packages/core/src/index.ts"), ["app/a.ts"]);
  assert.deepEqual(importersOf(root, "packages/core/src/log.ts"), ["app/b.ts"]);
  assert.deepEqual(importersOf(root, "packages/plain/src/main.ts"), ["app/c.ts"]);
  assert.deepEqual(importersOf(root, "packages/off/index.js"), []);
  assert.deepEqual(importersOf(root, "examples/react/index.js"), []);
});

test("pnpm workspaces are read", (t) => {
  const root = project(t, {
    "pnpm-workspace.yaml": "packages:\n  # libraries\n  - 'libs/*'  # all\n",
    "libs/ui/package.json": '{ "name": "ui" }',
    "libs/ui/index.ts": "",
    "app/a.ts": 'import x from "ui";',
  });
  assert.deepEqual(importersOf(root, "libs/ui/index.ts"), ["app/a.ts"]);
});
