const vscode = require("vscode");
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const renderReport = require("./report");

/** The packaged extension carries a copy of the engine; in the repository it is one folder up. */
function enginePath() {
  const packaged = path.join(__dirname, "engine", "cli.mjs");
  return fs.existsSync(packaged) ? packaged : path.join(__dirname, "..", "src", "cli.mjs");
}

function runEngine({ filePath, rootDir, symbol }) {
  const args = [enginePath(), "--root", rootDir, "--json"];
  if (symbol) args.push(`--symbol=${symbol}`);
  args.push("--", filePath);
  // VS Code can act as Node itself, so Node does not have to be installed.
  const options = { maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } };
  return new Promise((resolve, reject) => {
    execFile(process.execPath, args, options, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.trim() || error.message));
      else resolve(JSON.parse(stdout));
    });
  });
}

async function inspect(withSymbol) {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.uri.scheme !== "file") {
    vscode.window.showInformationMessage("CodeContext: open a file first.");
    return;
  }
  const { document, selection } = editor;
  const filePath = document.uri.fsPath;
  const rootDir = vscode.workspace.getWorkspaceFolder(document.uri)?.uri.fsPath ?? path.dirname(filePath);
  const range = withSymbol && document.getWordRangeAtPosition(selection.active);
  const symbol = range ? document.getText(range) : null;

  try {
    const report = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Window, title: "CodeContext" },
      () => runEngine({ filePath, rootDir, symbol })
    );
    const panel = vscode.window.createWebviewPanel(
      "codecontextReport",
      `CodeContext: ${symbol ?? path.basename(filePath)}`,
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      { enableScripts: false }
    );
    panel.webview.html = renderReport(report);
  } catch (error) {
    vscode.window.showErrorMessage(`CodeContext: ${error.message}`);
  }
}

function activate(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand("codecontext.inspectFile", () => inspect(false)),
    vscode.commands.registerCommand("codecontext.inspectSymbol", () => inspect(true))
  );
}

module.exports = { activate, deactivate() {} };
