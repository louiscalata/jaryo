import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const name of ["test_lab_dom.mjs", "test_preview_state.mjs"]) {
  const source = fs.readFileSync(path.join(root, "scripts", name), "utf8");
  assert.doesNotMatch(source, /\/tmp\/jsdom-install/, `${name} must not load code from a shared fixed temporary path`);
  assert.doesNotMatch(source, /,\s*["']jsdom["']\s*\]/, `${name} must not resolve a bare global jsdom package`);
  assert.match(source, /26\.1\.0/, `${name} must require the repository's pinned jsdom version`);
}
console.log("jsdom-loader: PASS");
