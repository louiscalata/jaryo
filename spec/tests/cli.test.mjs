import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { buildView, latestRecordFile } from "../adaptor/jaryo-adaptor.mjs";
import { renderViewPage } from "../adaptor/build-view-page.mjs";
import { main as cliMain } from "../adaptor/jaryo-cli.mjs";

let n = 0, failed = 0; const ok = (c, m) => { n++; if (!c) { failed++; console.log("FAIL", m); } else console.log("PASS", m); };

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(root, "adaptor", "jaryo-cli.mjs");
const journal = path.join(root, "pipeline", "fixtures", "nisi-bundle-demo-journal.jsonl");
const manifest = path.join(root, "pipeline", "nisi-bundle-demo.manifest.json");
const recordDir = path.join(root, "pipeline", "runs");
const recordManifest = path.join(root, "pipeline", "jaryo-verify.manifest.json");

const before = {
  journal: fs.readFileSync(journal),
  manifest: fs.readFileSync(manifest),
  journalM: fs.statSync(journal).mtimeMs,
  manifestM: fs.statSync(manifest).mtimeMs,
};

let r = spawnSync(process.execPath, [cli, "connect", journal, "--manifest", manifest, "--json"], { encoding: "utf8" });
ok(r.status === 0, "json connect exits 0");
const view = JSON.parse(r.stdout);
ok(view.steps?.find(s => s.id === "fixed-run")?.state === "OK", "fixed-run ok");
ok(view.steps?.find(s => s.id === "tests")?.state === "UNKNOWN", "tests unknown");

r = spawnSync(process.execPath, [cli, "connect", journal, "--manifest", manifest], { encoding: "utf8" });
ok(r.status === 0, "summary exits 0");
ok(r.stdout.includes("OK       fixed-run"), "summary has fixed-run");
ok(r.stdout.includes("UNKNOWN  tests"), "summary has tests unknown");
ok(r.stdout.includes("unauthenticated"), "summary mentions unauthenticated");

for (const [option, error] of [["--kind", 'Missing kind value. Use "nisi" or "record" after "--kind".'], ["--out", 'Missing output path after "--out".']]) {
  for (const flags of [[], ["--json"]]) {
    const result = spawnSync(process.execPath, [cli, "connect", journal, "--manifest", manifest, ...flags, option], { encoding: "utf8" });
    ok(result.status === 2 && result.stdout === "" && result.stderr === `${error}\n`,
      `${option} requires a value when requesting ${flags.length ? "JSON" : "a summary"}`);
  }
}

const emptyOptions = spawnSync(process.execPath,
  [cli, "connect", journal, "--manifest", manifest, "--kind", "", "--out", ""], { encoding: "utf8" });
ok(emptyOptions.status === 0 && emptyOptions.stderr === "" && emptyOptions.stdout === r.stdout,
  "explicit empty option values keep the existing summary behavior");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jaryo-"));
const out = path.join(tmp, "view.html");
r = spawnSync(process.execPath, [cli, "connect", journal, "--manifest", manifest, "--out", out], { encoding: "utf8" });
ok(r.status === 0, "out exits 0");
ok(fs.existsSync(out) && fs.readFileSync(out, "utf8").includes("jaryo-view/0") && fs.readFileSync(out, "utf8").includes("fixed-run"), "html written");

ok(fs.readFileSync(journal).equals(before.journal) && fs.readFileSync(manifest).equals(before.manifest), "bytes unchanged");
ok(fs.statSync(journal).mtimeMs === before.journalM && fs.statSync(manifest).mtimeMs === before.manifestM, "mtimes unchanged");

r = spawnSync(process.execPath, [cli, "connect", journal, "--manifest", manifest, "--out", journal], { encoding: "utf8" });
ok(r.status === 2, "refuse out equal target");
ok(fs.readFileSync(journal).equals(before.journal), "target unchanged");
const out2 = path.join(tmp, "exists.html");
fs.writeFileSync(out2, "x");
r = spawnSync(process.execPath, [cli, "connect", journal, "--manifest", manifest, "--out", out2], { encoding: "utf8" });
ok(r.status === 2, "existing out refused");

r = spawnSync(process.execPath, [cli, "connect", recordDir, "--manifest", recordManifest, "--kind", "record", "--json"], { encoding: "utf8" });
ok(r.status === 0, "record kind exits 0");
const expected = buildView(JSON.parse(fs.readFileSync(recordManifest, "utf8")), fs.readFileSync(path.join(recordDir, latestRecordFile(fs.readdirSync(recordDir))), "utf8"));
ok(JSON.stringify(JSON.parse(r.stdout).steps) === JSON.stringify(expected.steps), "record states match adaptor");

{
  const runs = path.join(tmp, "invalid-utf8-runs"), manifestPath = path.join(tmp, "invalid-utf8-manifest.json");
  fs.mkdirSync(runs);
  fs.writeFileSync(manifestPath, JSON.stringify({ id: "utf8", name: "UTF-8", steps: [{ id: "a" }] }));
  const bytes = Buffer.concat([
    Buffer.from('{"event":"run-start","run":1,"ts":"2026-11-07T20:00:00.000Z"}\n{"step":"a","status":"ok","exit":0,"tail":["before '),
    Buffer.from([0xff]),
    Buffer.from(' after"]}\n'),
  ]);
  fs.writeFileSync(path.join(runs, "run-0001.jsonl"), bytes);
  r = spawnSync(process.execPath, [cli, "connect", runs, "--manifest", manifestPath, "--kind", "record", "--json"], { encoding: "utf8" });
  let invalidView = null; try { invalidView = JSON.parse(r.stdout); } catch {}
  ok(r.status === 0 && invalidView?.steps[0]?.state === "UNKNOWN" && invalidView.run === null
    && invalidView.warnings.some(message => /not valid UTF-8/.test(message)),
  "record CLI refuses malformed UTF-8 instead of trusting replacement-decoded evidence");
}

{
  const runs = path.join(tmp, "numbered runs");
  fs.mkdirSync(runs);
  const folder = path.join(runs, "run-3.jsonl");
  fs.mkdirSync(folder);
  const adaptor = path.join(root, "adaptor", "jaryo-adaptor.mjs");
  const commands = [
    [cli, "connect", runs, "--manifest", recordManifest, "--kind", "record", "--json"],
    [adaptor, recordManifest, runs],
  ];
  const check = (id, message) => {
    for (const args of commands) {
      const result = spawnSync(process.execPath, args, { encoding: "utf8" });
      ok(result.status === 0 && (JSON.parse(result.stdout).run?.id ?? null) === id, `${path.basename(args[0])}: ${message}`);
    }
  };
  check(null, "directories alone give an empty run");

  fs.writeFileSync(path.join(runs, "run-1.jsonl"), '{"event":"run-start","run":"regular"}\n');
  check("regular", "an older file wins over a numbered directory");

  const linkedFile = path.join(tmp, "linked run.jsonl");
  fs.writeFileSync(linkedFile, '{"event":"run-start","run":"linked"}\n');
  fs.symlinkSync(linkedFile, path.join(runs, "run-2.jsonl"), "file");
  fs.symlinkSync(folder, path.join(runs, "run-4.jsonl"), "dir");
  check("linked", "a file alias wins over a directory alias");

  fs.symlinkSync(path.join(tmp, "absent.jsonl"), path.join(runs, "run-5.jsonl"), "file");
  for (const args of commands) {
    const result = spawnSync(process.execPath, args, { encoding: "utf8" });
    ok(result.status !== 0 && result.stdout === "" && result.stderr.includes("ENOENT"), `${path.basename(args[0])}: a selected dangling alias still fails`);
  }

  const result = spawnSync(process.execPath, [adaptor, recordManifest, path.join(tmp, "missing runs")], { encoding: "utf8" });
  ok(result.status === 0 && JSON.parse(result.stdout).run === null, "standalone adaptor keeps the missing optional directory behavior");
}

r = spawnSync(process.execPath, [cli, "connect", journal, "--manifest", manifest, "--kind", "nope"], { encoding: "utf8" });
ok(r.status === 2 && !/^\s*at /m.test(r.stderr), "unknown kind no stack");
r = spawnSync(process.execPath, [cli, "connect", journal, "--manifest", path.join(tmp, "missing-manifest.json"), "--kind", "toString"], { encoding: "utf8" });
ok(r.status === 2 && r.stdout === "" && r.stderr === 'Unknown source kind: toString. Use "nisi" or "record".\n', "an unregistered inherited kind lists accepted values before reading the manifest");
r = spawnSync(process.execPath, [cli, "connect", journal], { encoding: "utf8" });
ok(r.status === 2 && r.stderr === 'Missing manifest path. Pass it with "--manifest <path>".\n', "missing manifest explains how to supply it");
r = spawnSync(process.execPath, [cli, "connect"], { encoding: "utf8" });
ok(r.status === 2 && r.stderr === "Missing target path. Provide a file or directory after `connect`.\n", "missing target explains what to provide");
r = spawnSync(process.execPath, [cli, "other"], { encoding: "utf8" });
ok(r.status === 2 && r.stderr === 'Unknown command. Run "jaryo --help" to see available commands.\n', "unknown command points to help");
r = spawnSync(process.execPath, [cli, "connect", path.join(tmp, "missing-target"), "--manifest", manifest], { encoding: "utf8" });
ok(r.status === 2 && r.stderr === "Target path could not be read. Check that it exists and that you can access it.\n", "unreadable target explains what to check");

r = spawnSync(process.execPath, [cli, "sources"], { encoding: "utf8" });
ok(r.stdout.includes("nisi") && r.stdout.includes("record"), "sources lists kinds");

const sourceText = fs.readFileSync(path.join(root, "adaptor", "sources.mjs"), "utf8");
ok(!/writeFileSync|appendFile|unlink|rmSync|renameSync|mkdirSync|child_process/.test(sourceText), "sources is read only");

const vfile = path.join(tmp, "view.json");
fs.writeFileSync(vfile, JSON.stringify(view));
const outHtml = path.join(tmp, "view2.html");
r = spawnSync(process.execPath, [path.join(root, "adaptor", "build-view-page.mjs"), vfile, outHtml], { encoding: "utf8" });
ok(r.status === 0, "build-view-page cli");
ok(fs.readFileSync(outHtml, "utf8") === renderViewPage(view), "renderViewPage matches cli");

// --out hardening: never into the target's folder, never through a dangling symlink
{
  const besideJournal = path.join(path.dirname(journal), "jaryo-view-test.html");
  const r1 = spawnSync(process.execPath, [cli, "connect", journal, "--manifest", manifest, "--out", besideJournal], { encoding: "utf8" });
  ok(r1.status === 2 && !fs.existsSync(besideJournal), "out beside a target file (inside its folder) is refused");
  const d2 = fs.mkdtempSync(path.join(os.tmpdir(), "jaryo-link-"));
  const link = path.join(d2, "view.html"); fs.symlinkSync(path.join(d2, "elsewhere.html"), link);
  const r2 = spawnSync(process.execPath, [cli, "connect", journal, "--manifest", manifest, "--out", link], { encoding: "utf8" });
  ok(r2.status === 2 && !fs.existsSync(path.join(d2, "elsewhere.html")), "a dangling symlink at out is refused and not followed");
  const r3 = spawnSync(process.execPath, [cli, "connect", journal, "--manifest", manifest, "--out", link, "--force"], { encoding: "utf8" });
  ok(r3.status === 2 && !fs.existsSync(path.join(d2, "elsewhere.html")), "a dangling symlink at out is refused even with --force");
}

// --force must not overwrite a protected input through a hard link outside its folder.
{
  const protectedDir = fs.mkdtempSync(path.join(os.tmpdir(), "jaryo-protected-"));
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), "jaryo-hardlink-out-"));
  const protectedJournal = path.join(protectedDir, "journal.jsonl"), protectedManifest = path.join(protectedDir, "manifest.json");
  fs.copyFileSync(journal, protectedJournal); fs.copyFileSync(manifest, protectedManifest);
  for (const [source, label] of [[protectedJournal, "target"], [protectedManifest, "manifest"]]) {
    const hardLink = path.join(outputDir, `${label}.html`), beforeSource = fs.readFileSync(source);
    fs.linkSync(source, hardLink);
    const r4 = spawnSync(process.execPath, [cli, "connect", protectedJournal, "--manifest", protectedManifest, "--out", hardLink, "--force"], { encoding: "utf8" });
    ok(r4.status === 2 && fs.readFileSync(source).equals(beforeSource) && fs.readFileSync(hardLink).equals(beforeSource), `a hard link to the ${label} is refused and both paths stay unchanged`);
  }
}

// A record-directory connection reads its selected JSONL file, not just the directory entry.
{
  const protectedRuns = fs.mkdtempSync(path.join(os.tmpdir(), "jaryo-record-hardlink-source-"));
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), "jaryo-record-hardlink-out-"));
  fs.writeFileSync(path.join(protectedRuns, "run-0001.jsonl"), "older record\n");
  const source = path.join(protectedRuns, "run-0002.jsonl");
  const output = path.join(outputDir, "view.html");
  const bytes = fs.readFileSync(path.join(recordDir, latestRecordFile(fs.readdirSync(recordDir))));
  fs.writeFileSync(source, bytes);
  fs.linkSync(source, output);
  const result = spawnSync(process.execPath,
    [cli, "connect", protectedRuns, "--manifest", recordManifest, "--kind", "record", "--out", output, "--force"],
    { encoding: "utf8" });
  ok(result.status === 2 && result.stderr.includes("Cannot overwrite the manifest or an input file. Choose a separate output path.") &&
    fs.readFileSync(source).equals(bytes) && fs.readFileSync(output).equals(bytes),
    "a hard link to the selected record-directory JSONL input is refused and both paths stay unchanged");
}

// Dot-dot-prefixed names remain inside the protected target folder.
{
  const runs = path.join(tmp, "dotdot-runs"), mf = path.join(tmp, "dotdot-manifest.json");
  fs.mkdirSync(runs);
  fs.writeFileSync(mf, JSON.stringify({ id: "dotdot", name: "Dotdot", steps: [{ id: "a", name: "A", needs: [] }] }));
  const output = path.join(runs, "..view.html");
  const result = spawnSync(process.execPath,
    [cli, "connect", runs, "--manifest", mf, "--kind", "record", "--out", output], { encoding: "utf8" });
  ok(result.status === 2 && result.stderr.includes("Output path is inside the target folder") && !fs.existsSync(output),
    "an output filename beginning with two dots is still rejected inside the target folder");
}

// A pathname swapped to a protected hard link after validation must not be truncated.
{
  const raceDir = fs.mkdtempSync(path.join(os.tmpdir(), "jaryo-force-race-"));
  const inputDir = path.join(raceDir, "inputs"); fs.mkdirSync(inputDir);
  const raceJournal = path.join(inputDir, "journal.jsonl"), raceManifest = path.join(inputDir, "manifest.json");
  const output = path.join(raceDir, "view.html");
  fs.copyFileSync(journal, raceJournal); fs.copyFileSync(manifest, raceManifest);
  fs.writeFileSync(output, "original output");
  const canonicalOutput = fs.realpathSync(output), manifestBefore = fs.readFileSync(raceManifest);
  const realOpenSync = fs.openSync, realWriteFileSync = fs.writeFileSync;
  let swapped = false;
  const swapAtOutput = file => {
    if (!swapped && path.resolve(String(file)) === canonicalOutput) {
      swapped = true;
      fs.unlinkSync(output);
      fs.linkSync(raceManifest, output);
    }
  };
  fs.openSync = function (file, ...args) { swapAtOutput(file); return realOpenSync.call(fs, file, ...args); };
  fs.writeFileSync = function (file, ...args) { swapAtOutput(file); return realWriteFileSync.call(fs, file, ...args); };
  let result;
  try { result = cliMain(["connect", raceJournal, "--manifest", raceManifest, "--out", output, "--force"]); }
  finally { fs.openSync = realOpenSync; fs.writeFileSync = realWriteFileSync; }
  ok(swapped && result !== 0 && fs.readFileSync(raceManifest).equals(manifestBefore),
    "forced output refuses a protected hard link swapped in after validation");
}

// Record-controlled text in a terminal summary cannot forge lines or emit control sequences.
{
  const runs = path.join(tmp, "summary-hostile-runs"), mf = path.join(tmp, "summary-hostile-manifest.json");
  fs.mkdirSync(runs);
  fs.writeFileSync(mf, JSON.stringify({ id: "summary", name: "Summary", steps: [{ id: "a", name: "A", needs: [] }] }));
  fs.writeFileSync(path.join(runs, "run-0001.jsonl"), [
    JSON.stringify({ event: "run-start", run: 1, ts: "2026-11-08T03:47:59.412Z" }),
    JSON.stringify({ step: "x\nOK       deploy", status: "ok", run: 1 }),
    JSON.stringify({ step: "a", status: "failed", exit: 1, reason: "bad\u001b[2J", run: 1 }),
    JSON.stringify({ event: "run-end", run: 1 }),
  ].join("\n") + "\n");
  const result = spawnSync(process.execPath, [cli, "connect", runs, "--manifest", mf, "--kind", "record"], { encoding: "utf8" });
  ok(result.status === 0 && result.stdout.includes("FAILED   a  bad\\u001b[2J")
    && result.stdout.includes("UNKNOWN  x\\u000aOK       deploy  not declared by the manifest")
    && !result.stdout.includes("\u001b") && !/^OK\s+deploy/m.test(result.stdout),
    "summary escapes record-controlled newlines and terminal controls");
}

// Flag validation: conflicting output modes, unknown flags, per-command help
const flagOut = path.join(tmp, "conflict.html");
r = spawnSync(process.execPath, [cli, "connect", journal, "--manifest", manifest, "--json", "--out", flagOut], { encoding: "utf8" });
ok(r.status === 2 && r.stdout === "" && /--json.*--out/.test(r.stderr) && !fs.existsSync(flagOut), "--json with --out exits 2 and writes nothing");
r = spawnSync(process.execPath, [cli, "connect", journal, "--manifest", manifest, "--json", "--out", ""], { encoding: "utf8" });
ok(r.status === 0 && JSON.parse(r.stdout).steps, "--json with an explicit empty --out still prints JSON");
for (const bad of ["--bogus", "--manifst", "--forse"]) {
  r = spawnSync(process.execPath, [cli, "connect", journal, "--manifest", manifest, bad], { encoding: "utf8" });
  ok(r.status === 2 && r.stdout === "" && r.stderr.includes(`Unknown option: ${bad}`), `unknown flag ${bad} exits 2`);
}
r = spawnSync(process.execPath, [cli, "connect", "--help"], { encoding: "utf8" });
ok(r.status === 0 && r.stderr === "" && r.stdout.startsWith("usage: jaryo connect"), "connect --help prints usage");
r = spawnSync(process.execPath, [cli, "--help"], { encoding: "utf8" });
ok(r.status === 0 && r.stdout.startsWith("usage: jaryo connect"), "--help prints usage");

{
  const connect = ["connect", journal, "--manifest", manifest];
  const missingOut = 'Missing output path after "--out".';
  const missingManifest = 'Missing manifest path. Pass it with "--manifest <path>".';
  const missingKind = 'Missing kind value. Use "nisi" or "record" after "--kind".';
  const help = 'Run "jaryo --help" to see available options.';
  const forceNeedsOut = `"--force" requires a non-empty "--out" path. ${help}`;
  const unknownOption = `Unknown option: --bogus. ${help}`;
  for (const [label, args, error] of [
    ["--out --json", [...connect, "--out", "--json"], missingOut],
    ["--out --force", [...connect, "--out", "--force"], missingOut],
    ["--out -h", [...connect, "--out", "-h"], null],
    ["--manifest --json", ["connect", journal, "--manifest", "--json"], missingManifest],
    ["--kind --json", ["connect", journal, "--kind", "--json", "--manifest", manifest], missingKind],
    ["an extra target", ["connect", journal, "extra", "--manifest", manifest], `Unexpected argument: "extra". ${help}`],
    ["a single-dash argument", [...connect, "-x"], `Unexpected argument: "-x". ${help}`],
    ["an extra target after --", ["connect", "--manifest", manifest, "--", journal, "extra"], `Unexpected argument: "extra". ${help}`],
    ["--force without --out", [...connect, "--force"], forceNeedsOut],
    ["sources extra", ["sources", "extra"], `Unexpected argument for "sources": "extra". ${help}`],
    ["sources --json", ["sources", "--json"], `Unexpected argument for "sources": "--json". ${help}`],
    ["--bogus without a command", ["--bogus"], unknownOption],
    ["--out -x", [...connect, "--out", "-x"], missingOut],
    ["--force with an empty --out", [...connect, "--force", "--out", ""], forceNeedsOut],
    ["sources --out with an empty value", ["sources", "--out", ""], `Unexpected argument for "sources": "--out". ${help}`],
    ["an unknown option before a missing value", [...connect, "--out", "--bogus"], unknownOption],
    ["help after -- takes precedence", [...connect, "--bogus", "--", "--help"], null],
    ["a repeated --out still requires each value", [...connect, "--out", "--out", "view.html"], missingOut],
    ["an extra target containing a newline", [...connect, "line\nbreak"], `Unexpected argument: "line\\nbreak". ${help}`],
    ["an empty sources argument", ["sources", ""], `Unexpected argument for "sources": "". ${help}`],
  ]) {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "jaryo-cli-args-"));
    try {
      const result = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", cwd });
      const empty = fs.readdirSync(cwd).length === 0;
      if (error === null) {
        ok(result.status === 0 && result.stdout.startsWith("usage: jaryo connect") && result.stderr === "" && empty,
          `${label} prints usage and writes nothing`);
      } else {
        ok(result.status === 2 && result.stdout === "" && result.stderr === `${error}\n` && empty,
          `${label} reports the expected error and writes nothing`);
      }
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  }
}

// "--" ends option parsing so a target path may start with "--"
{
  const dashDir = fs.mkdtempSync(path.join(tmp, "dd-"));
  fs.copyFileSync(journal, path.join(dashDir, "--journal.jsonl"));
  r = spawnSync(process.execPath, [cli, "connect", "--manifest", manifest, "--json", "--", "--journal.jsonl"], { encoding: "utf8", cwd: dashDir });
  ok(r.status === 0 && JSON.parse(r.stdout).steps, "-- lets a target path start with --");
  r = spawnSync(process.execPath, [cli, "connect", "--manifest", manifest, "--json", "--journal.jsonl"], { encoding: "utf8", cwd: dashDir });
  ok(r.status === 2 && r.stderr.includes("Unknown option: --journal.jsonl"), "without -- a --prefixed target is an unknown option");
}
console.log(`${n - failed}/${n} passed`);
process.exitCode = failed ? 1 : 0;
