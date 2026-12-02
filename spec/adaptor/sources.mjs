// Front ends call connect() and render its view; they do not read pipeline inputs directly.
// This module reads pipeline inputs through the read-only adaptors.
import fs from "node:fs";
import { readJournalFile, buildJournalView } from "./nisi-journal-adaptor.mjs";
import { loadRecord } from "./jaryo-adaptor.mjs";

function loadNisi(manifest, target, now) {
  const input = readJournalFile(target);
  return { view: buildJournalView(manifest, input, now), inputPaths: [target] };
}

export const SOURCES = Object.freeze({
  nisi: Object.freeze({
    label: "Nisi run journal (nisi-run-journal-v1), read-only, unauthenticated",
    load: (...args) => loadNisi(...args).view,
    loadWithInputs: loadNisi,
  }),
  record: Object.freeze({
    label: "Jaryo run record directory (run-NNNN.jsonl), read-only",
    load: (...args) => loadRecord(...args).view,
    loadWithInputs: loadRecord,
  }),
});

export function connectWithInputs({ kind, manifestPath, target, now = Date.now() }) {
  if (!manifestPath) throw new Error('Missing manifest path. Pass it with "--manifest <path>".');
  if (!target) throw new Error("Missing target path. Provide a file or directory.");
  const src = Object.getOwnPropertyDescriptor(SOURCES, kind)?.value;
  if (!src) throw new Error(`Unknown source kind: ${kind}. Use "nisi" or "record".`);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const loaded = src.loadWithInputs(manifest, target, now);
  return { ...loaded, inputPaths: [manifestPath, ...loaded.inputPaths] };
}

export function connect({ kind, manifestPath, target, now = Date.now() }) {
  return connectWithInputs({ kind, manifestPath, target, now }).view;
}
