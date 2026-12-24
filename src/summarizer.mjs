/**
 * Generates a concise Decision Memory summary from Git commit history.
 * Works offline deterministically by extracting key themes and recent intent.
 */
export function summarizeHistory(history, impact) {
  if (!history.inRepo) {
    return "This project is not currently a Git repository, so decision history is unavailable.";
  }

  if (!history.commits || history.commits.length === 0) {
    return "No Git commits found for this file yet.";
  }

  const latest = history.commits[0];
  const authors = [...new Set(history.commits.map((c) => c.author).filter(Boolean))];
  const fixCount = history.commits.filter((c) =>
    /\b(fix|bug|patch|hotfix|revert|error)\b/i.test(c.subject)
  ).length;
  const featCount = history.commits.filter((c) =>
    /\b(feat|add|implement|create|support|new)\b/i.test(c.subject)
  ).length;

  const parts = [];
  parts.push(
    `${history.scope === "symbol" ? "This symbol was changed in" : "Tracked across"} ${history.commits.length} recent commit(s) by ${authors.slice(0, 3).join(", ")}${authors.length > 3 ? ` (+${authors.length - 3} more)` : ""}.`
  );
  parts.push(`Latest change (${latest.date}, ${latest.hash}): "${latest.subject}".`);
  const explained = history.commits.filter((c) => c.body).length;
  if (explained > 0) parts.push(`${explained} of them explain why in the message.`);

  if (fixCount > 0 || featCount > 0) {
    const signals = [];
    if (featCount > 0) signals.push(`${featCount} feature/addition commit(s)`);
    if (fixCount > 0) signals.push(`${fixCount} fix/bug commit(s)`);
    parts.push(`Pattern: ${signals.join(" and ")}.`);
  }

  if (impact.tests.length === 0 && impact.importers.length > 0) {
    parts.push("Caution: Imported elsewhere without detected test coverage.");
  }

  return parts.join(" ");
}
