import { execFileSync } from "node:child_process";
import path from "node:path";
import { findDefinition } from "./definition.mjs";

function git(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
}

/** Checks whether the given directory is inside a Git repository. */
export function isGitRepo(cwd) {
  try {
    git(cwd, ["rev-parse", "--is-inside-work-tree"]);
    return true;
  } catch {
    return false;
  }
}

/** The pull request a commit came from, when the message says so. */
export function pullRequestOf(subject) {
  const match = subject.match(/^Merge pull request #(\d+)/) ?? subject.match(/\(#(\d+)\)\s*$/);
  return match ? Number(match[1]) : null;
}

/** The explanation in a commit message, without trailers such as "Signed-off-by:". */
function cleanBody(body) {
  return body
    .split(/\r?\n/)
    .filter((line) => !/^(?:[A-Z][a-z]+(?:-[A-Za-z]+)+: |🤖)/u.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Commits that changed a file, or only one symbol in it.
 * scope says which one the commits are about: "symbol" or "file".
 */
export function getFileHistory(filePath, { cwd = process.cwd(), limit = 10, symbol = null } = {}) {
  const relPath = path.relative(cwd, path.resolve(cwd, filePath));
  if (!isGitRepo(cwd)) return { inRepo: false, file: relPath, scope: "file", commits: [] };

  const range = symbol ? committedRange(cwd, relPath, symbol) : null;
  const args = ["log", `--max-count=${limit}`, "--date=short", "--pretty=format:%H%x1f%an%x1f%ad%x1f%s%x1f%b%x1e"];
  if (range) args.push("-s", `-L${range.startLine},${range.endLine}:${relPath}`);
  else args.push("--follow", "--", relPath);

  let raw = "";
  try {
    raw = git(cwd, args);
  } catch {
    // no commits yet
  }
  const commits = raw
    .split("\x1e")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [hash, author = "", date = "", subject = "", body = ""] = entry.split("\x1f");
      return { hash: hash.slice(0, 7), author, date, subject, body: cleanBody(body), pullRequest: pullRequestOf(subject) };
    });
  return { inRepo: true, file: relPath, scope: range ? "symbol" : "file", commits };
}

/** Git counts lines in the last commit, so unsaved or uncommitted edits must not shift them. */
function committedRange(cwd, relPath, symbol) {
  try {
    return findDefinition(relPath, git(cwd, ["show", `HEAD:./${relPath.split(path.sep).join("/")}`]), symbol);
  } catch {
    return null;
  }
}
