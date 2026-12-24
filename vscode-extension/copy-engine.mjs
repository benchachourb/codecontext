// Runs before packaging: the extension must carry the engine with it.
import fs from "node:fs";

const from = new URL("../src/", import.meta.url);
const to = new URL("./engine/", import.meta.url);
fs.rmSync(to, { recursive: true, force: true });
fs.cpSync(from, to, { recursive: true });
fs.copyFileSync(new URL("../LICENSE", import.meta.url), new URL("./LICENSE", import.meta.url));
