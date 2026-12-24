import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import Module from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const file = (name) => fileURLToPath(new URL(`../${name}`, import.meta.url));

test("the command opens a panel with the report of the symbol under the cursor", async () => {
  const commands = {};
  const panels = [];
  const errors = [];
  const uri = { scheme: "file", fsPath: file("src/impact.mjs") };
  const vscode = {
    ProgressLocation: { Window: 10 },
    ViewColumn: { Beside: -2 },
    commands: { registerCommand: (name, run) => (commands[name] = run) },
    workspace: { getWorkspaceFolder: () => ({ uri: { fsPath: file("") } }) },
    window: {
      activeTextEditor: { selection: {}, document: { uri, getWordRangeAtPosition: () => ({}), getText: () => "findImpact" } },
      withProgress: (_, run) => run(),
      showErrorMessage: (message) => errors.push(message),
      createWebviewPanel: (_, title) => (panels.push({ title, webview: {}, onDidDispose() {}, reveal() {} }), panels.at(-1)),
    },
  };
  const load = Module._load;
  Module._load = (name, ...rest) => (name === "vscode" ? vscode : load(name, ...rest));
  try {
    require("../vscode-extension/extension.js").activate({ subscriptions: [] });
  } finally {
    Module._load = load;
  }
  await commands["codecontext.inspectSymbol"]();
  assert.deepEqual(errors, []);
  assert.equal(panels[0].title, "CodeContext: findImpact");
  assert.match(panels[0].webview.html, /command:codecontext\.openFile\?[^"]*src%2Fcli\.mjs/);
  await commands["codecontext.inspectFile"]();
  assert.equal(panels.length, 1);
  assert.equal(panels[0].title, "CodeContext: impact.mjs");
});

test("the panel escapes text that comes from the project", () => {
  const html = require("../vscode-extension/report.js")({
    summary: "<script>1</script>",
    history: { inRepo: true, scope: "file", commits: [{ hash: "a", date: "", author: "<script>", subject: "<script>", body: "<script>" }] },
    impact: { target: "<script>", symbol: "<script>", riskLevel: "low", riskReason: "", importers: ["<script>"], indirect: [{ file: "<script>", via: "<script>" }], tests: [], sameName: [], symbolUsages: [{ file: "<script>", matches: [{ line: 1, text: "<script>" }] }] },
  });
  assert.ok(!html.includes("<script"));
});
