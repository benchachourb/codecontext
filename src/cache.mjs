import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Bump when the way imports are read changes, to drop old entries.
const CACHE_VERSION = 3;

/**
 * One cache file per project, kept outside the project so it never shows up in
 * the user's repository. Override the folder with CODECONTEXT_CACHE_DIR.
 */
function cachePath(rootDir) {
  const dir =
    process.env.CODECONTEXT_CACHE_DIR ||
    path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"), "codecontext");
  const name = crypto.createHash("sha256").update(path.resolve(rootDir)).digest("hex").slice(0, 16);
  return path.join(dir, `${name}.json`);
}

export function loadCache(rootDir) {
  try {
    const { version, files } = JSON.parse(fs.readFileSync(cachePath(rootDir), "utf8"));
    return version === CACHE_VERSION ? files : {};
  } catch {
    return {};
  }
}

/** A cache that cannot be written must not break the report. */
export function saveCache(rootDir, files) {
  try {
    const file = cachePath(rootDir);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.${process.pid}`, JSON.stringify({ version: CACHE_VERSION, files }));
    fs.renameSync(`${file}.${process.pid}`, file);
  } catch {
    // ignore: next run just recomputes
  }
}
