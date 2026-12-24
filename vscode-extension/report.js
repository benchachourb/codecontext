const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const code = (value) => `<code>${escapeHtml(value)}</code>`;

function list(title, items, empty) {
  const rows = items.map((item) => `<li>${item}</li>`).join("");
  const body = rows ? `<ul>${rows}</ul>` : `<p class="muted">${escapeHtml(empty)}</p>`;
  return `<details ${items.length <= 12 ? "open" : ""}><summary>${escapeHtml(title)} (${items.length})</summary>${body}</details>`;
}

/** A project file that opens when clicked. */
function link(file, line = 1, label = file) {
  const target = `command:codecontext.openFile?${encodeURIComponent(JSON.stringify([file, line]))}`;
  return `<a href="${escapeHtml(target)}">${code(label)}</a>`;
}

/** The side panel. Everything that comes from the project is escaped, and scripts are off. */
module.exports = function renderReport({ summary, history, impact }) {
  const commits = history.commits
    .map((c) => {
      const pr = c.pullRequest && !c.subject.includes(`#${c.pullRequest}`) ? ` (#${c.pullRequest})` : "";
      return `<li><strong>${escapeHtml(c.subject + pr)}</strong><br><span class="muted">${escapeHtml(c.date)}, ${escapeHtml(c.author)}, ${code(c.hash)}</span>${c.body ? `<pre>${escapeHtml(c.body.slice(0, 1200))}</pre>` : ""}</li>`;
    })
    .join("");
  const wholeFile = impact.symbol && history.scope === "file" && commits;
  const usages = impact.symbolUsages.map(
    (u) => `${link(u.file, u.matches[0].line)}<ul>${u.matches.slice(0, 5).map((m) => `<li>${link(u.file, m.line, `L${m.line}`)} ${code(m.text)}</li>`).join("")}</ul>`
  );

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 8px 16px; line-height: 1.5; }
h1 { font-size: 1.25rem; overflow-wrap: anywhere; }
h2 { font-size: 1rem; margin-top: 24px; border-bottom: 1px solid var(--vscode-panel-border); padding-bottom: 4px; }
code, pre { font-family: var(--vscode-editor-font-family); background: var(--vscode-textCodeBlock-background); overflow-wrap: anywhere; }
pre { white-space: pre-wrap; padding: 8px; margin: 4px 0 0; }
ul { padding-inline-start: 18px; } li { margin-block: 6px; } summary { cursor: pointer; margin-top: 8px; }
a { color: var(--vscode-textLink-foreground); }
.muted { color: var(--vscode-descriptionForeground); }
.risk { border-inline-start: 3px solid var(--vscode-testing-iconPassed, #3fb950); padding-inline-start: 10px; }
.risk.medium { border-color: var(--vscode-editorWarning-foreground, #d29922); }
.risk.high { border-color: var(--vscode-errorForeground, #e5534b); }
</style>
</head>
<body>
<h1>${escapeHtml(impact.target)}${impact.symbol ? ` › ${escapeHtml(impact.symbol)}` : ""}</h1>
<p class="risk ${escapeHtml(impact.riskLevel)}"><strong>${escapeHtml(impact.riskLevel.toUpperCase())}</strong> risk for the file: ${escapeHtml(impact.riskReason)}. <a href="#impact">See what breaks</a></p>
<p>${escapeHtml(summary)}</p>
<h2>Why: history of the ${history.scope === "symbol" ? "symbol" : "file"}</h2>
${wholeFile ? `<p class="muted">${code(impact.symbol)} is not defined in the committed file, so this is the history of the whole file.</p>` : ""}
${commits ? `<ul>${commits}</ul>` : `<p class="muted">${history.inRepo ? "No commits for this file yet." : "Not inside a Git repository."}</p>`}
<h2 id="impact">What breaks if you change it</h2>
${list("Imported by", impact.importers.map((f) => link(f)), "None")}
${list("Reached through another file", impact.indirect.map((x) => `${link(x.file)} <span class="muted">via ${escapeHtml(x.via)}</span>`), "None")}
${list("Tests that reach it", impact.tests.map((f) => link(f)), "None: consider adding one before editing.")}
${impact.symbol ? list(`Usages of ${impact.symbol}`, usages, "None") : ""}
${impact.sameName.length ? `<p class="muted">Same name in ${impact.sameName.length} file(s) that do not import this one, probably unrelated.</p>` : ""}
</body>
</html>`;
};
