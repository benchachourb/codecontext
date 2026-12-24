# CodeContext · سياق الكود

[![Tests](https://github.com/benchachourb/codecontext/actions/workflows/tests.yml/badge.svg)](https://github.com/benchachourb/codecontext/actions/workflows/tests.yml)

Before you change a function, know **why it is written that way** and **what breaks if you touch it**. A command line tool and a VS Code extension for JavaScript, TypeScript and Python.

قبل أن تعدّل دالة، اعرف **لماذا كُتبت هكذا** و**ماذا سينكسر**. أداة سطر أوامر وإضافة لـ VS Code، لـ JavaScript و TypeScript و Python.

![The panel in VS Code, on a function from Zod](docs/panel.png)

*A real function from [Zod](https://github.com/colinhacks/zod): the reason for each fix, and the 162 files that depend on it.*

## Use it

```bash
npm install -g github:benchachourb/codecontext

codecontext src/cart.js --symbol total
```

| Option | |
|---|---|
| `-s, --symbol <name>` | history and usages of one function, class or variable |
| `-r, --root <dir>` | project folder (default: current folder) |
| `-n, --limit <count>` | most commits to show (default: 8) |
| `--json` | print the result as JSON |
| `--no-cache` | read every file again |

It needs Node 20.11 or later and Git. It has no dependencies, and nothing leaves your computer.

### In VS Code

1. Download the `.vsix` file from the [latest release](https://github.com/benchachourb/codecontext/releases/latest).
2. In the Extensions view, choose `...` then **Install from VSIX**, and pick the file.
3. Put the cursor on a function and press `Ctrl+Alt+C` (`Cmd+Alt+C` on macOS). Click a file in the panel to open it.

## What it shows

- **Why.** The commits that changed that function, not the whole file, with the full explanation in each message and its pull request number.
- **What breaks.** The files that import it, the files that reach it through another file, and the tests that cover those paths. Imports are resolved to real files, so a similar name is never counted.
- **Risk**, with the reason next to it:

| Files that depend on it | No test reaches it | A test reaches it |
|---|---|---|
| 0 | low | low |
| 1 to 3 | medium | low |
| 4 | high | low |
| 5 to 19 | high | medium |
| 20 or more | high | high |

The import list of each file is cached in `~/.cache/codecontext` and read again only when the file changes. On Zod (530 files) the analysis went from about 250 ms to 20 ms.

## Limits

- The reason is only as good as the commit messages. It does not read pull request discussions.
- Risk is about the file, not the single function. A test that reaches a file may not check the part you change.
- It does not follow `extends` in `tsconfig.json`, package names inside a monorepo, or paths built at run time such as `import(name)`.

## Develop

```bash
npm test
cd vscode-extension && npx @vscode/vsce package   # build the extension
```

To publish a version, change it in `vscode-extension/package.json`, then run the **Release** workflow from the Actions tab.
