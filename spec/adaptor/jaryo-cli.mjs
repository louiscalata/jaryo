#!/usr/bin/env node
// `jaryo connect <target> --manifest <m.json>` reads a pipeline record through
// the read-only adaptor and prints a summary, the view JSON, or a static page.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { connectWithInputs, SOURCES } from "./sources.mjs";
import { renderViewPage } from "./build-view-page.mjs";

const USAGE = "usage: jaryo connect <target> --manifest <manifest.json> [--kind nisi|record] [--out <view.html> [--force]] [--json]\n       jaryo sources\nRead-only: Jaryo reads the target and manifest without changing them.";
const MISSING_MANIFEST = 'Missing manifest path. Pass it with "--manifest <path>".';

function err(msg) {
  process.stderr.write(msg + "\n");
  return 2;
}

function isMain() {
  try { return !!process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href; } catch { return false; }
}

function parse(argv) {
  const out = { _: [], missingValues: new Set() };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") { out._.push(...argv.slice(i + 1)); break; }
    if (a.startsWith("--")) out.firstOption ??= a;
    if (a === "--manifest" || a === "--kind" || a === "--out") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("-")) out.missingValues.add(a);
      else out[a.slice(2)] = argv[++i];
    } else if (a === "--json") out.json = true;
    else if (a === "--force") out.force = true;
    else if (a.startsWith("--")) (out.unknown ??= []).push(a);
    else out._.push(a);
  }
  return out;
}

function summarize(view, kind) {
  const esc = value => String(value).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g,
    c => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  const lines = [];
  lines.push(esc(view.pipeline?.name ?? ""));
  lines.push(`source: ${kind}${view.source?.authenticated === false ? " (unauthenticated)" : ""}`);
  for (const step of view.steps ?? []) lines.push(`${String(step.state ?? "").padEnd(8)} ${esc(step.id)}  ${esc(step.reason ?? "")}`.trimEnd());
  for (const u of view.undeclared ?? []) lines.push(`UNKNOWN  ${esc(u.logId ?? u.id)}  not declared by the manifest`);
  for (const w of view.warnings ?? []) lines.push(`warning: ${esc(w)}`);
  return lines.join("\n");
}

export function main(argv) {
  try {
    if (argv.includes("--help") || argv.includes("-h")) {
      console.log(USAGE);
      return 0;
    }
    const args = parse(argv);
    const cmd = args._[0];
    if (args.unknown) return err(`Unknown option: ${args.unknown[0]}. Run "jaryo --help" to see available options.`);
    if (!cmd) {
      console.log(USAGE);
      return 0;
    }
    if (cmd === "sources") {
      const extra = args._[1] ?? args.firstOption;
      if (extra !== undefined) return err(`Unexpected argument for "sources": ${JSON.stringify(extra)}. Run "jaryo --help" to see available options.`);
      for (const [k, v] of Object.entries(SOURCES)) console.log(`${k}: ${v.label}`);
      return 0;
    }
    if (cmd !== "connect") return err('Unknown command. Run "jaryo --help" to see available commands.');
    const target = args._[1];
    if (!target) return err("Missing target path. Provide a file or directory after `connect`.");
    if (args.missingValues.has("--manifest")) return err(MISSING_MANIFEST);
    if (args.missingValues.has("--kind")) return err('Missing kind value. Use "nisi" or "record" after "--kind".');
    if (args.missingValues.has("--out")) return err('Missing output path after "--out".');
    if (args._.length > 2) return err(`Unexpected argument: ${JSON.stringify(args._[2])}. Run "jaryo --help" to see available options.`);
    if (args.force && !args.out) return err('"--force" requires a non-empty "--out" path. Run "jaryo --help" to see available options.');
    if (!args.manifest) return err(MISSING_MANIFEST);
    if (args.json && args.out) return err('Use either "--json" or "--out", not both: "--json" prints to stdout and never writes a file.');
    let kind = args.kind;
    let statTarget = null;
    try { statTarget = fs.statSync(target); } catch { return err("Target path could not be read. Check that it exists and that you can access it."); }
    if (!kind) kind = statTarget.isDirectory() ? "record" : "nisi";
    const { view, inputPaths } = connectWithInputs({ kind, manifestPath: args.manifest, target });
    if (args.json) {
      process.stdout.write(JSON.stringify(view, null, 2) + "\n");
      return 0;
    }
    if (args.out) {
      const out = path.resolve(args.out);
      const manifestReal = fs.realpathSync(args.manifest);
      const targetReal = fs.realpathSync(target);
      // Anything already at --out (a file, a folder or a symlink, even a dangling one) counts as existing.
      let existing = null;
      try { existing = fs.lstatSync(out); } catch { existing = null; }
      if (existing && !args.force) return err("output exists (use --force)");
      let outReal;
      try { outReal = existing ? fs.realpathSync(out) : path.join(fs.realpathSync(path.dirname(out)), path.basename(out)); } catch { return err("Output path cannot be resolved. Check that its parent directory exists."); }
      const sameFile = (a, b) => a.dev === b.dev && (a.ino === 0n || b.ino === 0n || a.ino === b.ino);
      let protectedStats = [];
      if (existing) {
        const outStat = fs.statSync(outReal, { bigint: true });
        if (!outStat.isFile()) return err("Output path is not a regular file. Choose a file path or remove the existing link.");
        protectedStats = [manifestReal, targetReal, ...inputPaths.map(p => fs.realpathSync(p))]
          .map(p => fs.statSync(p, { bigint: true }));
        if (protectedStats.some(source => sameFile(outStat, source))) return err("Cannot overwrite the manifest or an input file. Choose a separate output path.");
      }
      if (outReal === manifestReal || outReal === targetReal) return err("Cannot overwrite the manifest or an input file. Choose a separate output path.");
      // Never write into the pipeline's own folder: the target directory, or the folder holding a target file.
      const home = statTarget.isDirectory() ? targetReal : path.dirname(targetReal);
      const rel = path.relative(home, outReal);
      const outside = rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel);
      if (!outside) return err("Output path is inside the target folder. Choose a path outside that folder.");
      const page = renderViewPage(view);
      // Without --force, O_EXCL: fail rather than follow or replace anything created since the check.
      if (existing) {
        let fd;
        try {
          fd = fs.openSync(outReal, fs.constants.O_WRONLY | (fs.constants.O_NOFOLLOW ?? 0));
          const opened = fs.fstatSync(fd, { bigint: true });
          if (!opened.isFile() || protectedStats.some(source => sameFile(opened, source))) {
            return err("Cannot overwrite the manifest or an input file. Choose a separate output path.");
          }
          fs.ftruncateSync(fd, 0);
          fs.writeFileSync(fd, page);
        } finally { if (fd !== undefined) { try { fs.closeSync(fd); } catch {} } }
      } else fs.writeFileSync(out, page, { flag: "wx" });
      return 0;
    }
    console.log(summarize(view, kind));
    return 0;
  } catch (e) {
    return err(e && e.message ? e.message : "error");
  }
}

if (isMain()) process.exitCode = main(process.argv.slice(2));
