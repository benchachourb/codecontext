# CodeContext for VS Code

Put the cursor on a function and press `Ctrl+Alt+C` (`Cmd+Alt+C` on macOS). A side panel shows why it was written that way, from its Git history, and what breaks if you change it.

![The panel on a function from Zod](https://raw.githubusercontent.com/benchachourb/codecontext/main/docs/panel.png)

The risk comes first, then the reason for each change with its pull request number, then the files and tests that depend on it. Click a file to open it. Works with JavaScript, TypeScript and Python.

- **CodeContext: Inspect Symbol Under Cursor**: the function, class or variable under the cursor
- **CodeContext: Inspect Current File**: the whole file

It needs Git. Nothing leaves your computer.

ضع المؤشر على دالة واضغط `Ctrl+Alt+C`، فتظهر لوحة جانبية فيها سبب كتابتها بهذا الشكل، وما ينكسر إن عدّلتها.
