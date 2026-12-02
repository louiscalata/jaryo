// The pipeline runner: runs the manifest's steps in dependency order and writes an append-only JSONL run record.
// It imports only the shared credential redactor (adaptor/redact.mjs), not the adaptor; its steps do verify this repository.
// Step output and reasons are redacted before they are written; run files are 0600 in a 0700 directory.
// If the manifest declares a heartbeat ({ intervalMs, staleAfterMs }), it writes a heartbeat line every intervalMs
// while a step runs, so a reader can tell a long step from a dead runner.
// usage: node pipeline/run.mjs [--manifest <file>] [--runs-dir <dir>] [--cwd <dir>]
import fs from "node:fs"; import path from "node:path"; import { spawn, spawnSync } from "node:child_process"; import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { redactText } from "../adaptor/redact.mjs";
const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (k, d) => { const i = process.argv.indexOf(k); return i >= 0 && process.argv[i + 1] ? path.resolve(process.argv[i + 1]) : d; };
const manifestPath = arg("--manifest", path.join(here, "pipeline/jaryo-verify.manifest.json"));
const dir = arg("--runs-dir", path.join(here, "pipeline/runs"));
const cwd = arg("--cwd", here);
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
if (!fs.lstatSync(dir).isDirectory()) throw new Error("runs path must be a directory, not a symlink");
if (process.platform !== "win32") fs.chmodSync(dir, 0o700);

// New file number = highest existing number + 1, created exclusively so two runners never share a file.
let n, fd, file;
for (let tries = 0; tries < 20; tries++) {
  n = fs.readdirSync(dir).map(f => /^run-(\d+)\.jsonl$/.exec(f)).filter(Boolean)
    .reduce((max, m) => { const value = BigInt(m[1]); return value > max ? value : max; }, 0n) + 1n;
  file = path.join(dir, `run-${String(n).padStart(4, "0")}.jsonl`);
  try { fd = fs.openSync(file, "wx", 0o600); break; } catch (e) { if (e.code !== "EEXIST") throw e; }
}
if (fd === undefined) { console.error("could not create a run file"); process.exit(1); }
// Every reason is redacted as it is written; step output is redacted whole before its tail is selected (below).
let journalWriteError = null;
const emit = o => {
  if (journalWriteError) return false;
  try {
    fs.writeSync(fd, JSON.stringify({ run: n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : String(n), ts: new Date().toISOString(), ...o,
      ...(typeof o.reason === "string" ? { reason: redactText(o.reason) } : {}) }) + "\n");
    return true;
  } catch (error) {
    journalWriteError = error;
    return false;
  }
};
const scrub = s => String(s).split(cwd).join("<cwd>")
  .split(process.env.HOME || "\u0000").join("~").split(process.env.USERPROFILE || "\u0000").join("~");

// Same bounds as the adaptor (adaptor/jaryo-adaptor.mjs): a declaration it would reject writes no heartbeat.
const hb = manifest.declares && manifest.declares.heartbeat;
const beatMs = hb && typeof hb === "object" && Number.isInteger(hb.intervalMs) && Number.isInteger(hb.staleAfterMs)
  && hb.intervalMs >= 100 && hb.intervalMs <= 600000 && hb.staleAfterMs > hb.intervalMs && hb.staleAfterMs <= 3600000 ? hb.intervalMs : null;
// Per-stream output cap, as spawnSync's default maxBuffer: over it the step is stopped and fails with ENOBUFS.
const MAX_BUFFER = 1024 * 1024;
let interrupted = null;
let currentSignalHandler = null;
let currentForceKillHandler = null;

// Run one command; resolves like spawnSync's result (status, signal, error, stdout, stderr).
const runCmd = (cmd, beat, stepId) => new Promise(resolve => {
  const r = { status: null, signal: null, error: undefined, stdout: "", stderr: "" };
  const timer = beat ? setInterval(beat, beatMs) : null;
  let done = false;
  let childClosed = false;
  let killTimer = null;
  let child;
  const signalChild = signal => {
    if (!child?.pid) return;
    try {
      if (process.platform !== "win32") process.kill(-child.pid, signal);
      else child.kill(signal);
    } catch (e) {
      if (e.code === "ESRCH") return;
      try { child.kill(signal); } catch {}
    }
  };
  const groupHasLiveMembers = () => {
    if (!child?.pid) return false;
    if (process.platform === "win32") return child.exitCode === null && child.signalCode === null;
    try {
      const ps = spawnSync("/bin/ps", ["-eo", "pgid=,stat="], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
      if (ps.error || ps.status !== 0) {
        // `ps` is not guaranteed in minimal POSIX environments. Signal 0 checks
        // whether the process group still exists without requiring that utility.
        try { process.kill(-child.pid, 0); return true; }
        catch (error) { return error.code !== "ESRCH"; }
      }
      return ps.stdout.split(/\r?\n/u).some(line => {
        const [pgid, state] = line.trim().split(/\s+/u);
        return pgid === String(child.pid) && state && !state.startsWith("Z");
      });
    } catch { return true; }
  };
  const onSignal = signal => {
    signalChild(signal);
    scheduleKill();
  };
  const finish = () => {
    if (done || !childClosed || killTimer) return;
    done = true;
    if (timer) clearInterval(timer);
    if (currentSignalHandler === onSignal) currentSignalHandler = null;
    currentForceKillHandler = null;
    resolve(r);
  };
  const scheduleKill = () => {
    if (killTimer) return;
    // Keep this timer referenced and wait for it even if the direct child closes: a
    // descendant may have ignored TERM without holding the child's output pipes open.
    killTimer = setTimeout(() => {
      killTimer = null;
      const killDeadline = performance.now() + 5000;
      const waitForGroupExit = () => {
        const live = groupHasLiveMembers();
        if (live && performance.now() < killDeadline) {
          killTimer = setTimeout(waitForGroupExit, 25);
          return;
        }
        killTimer = null;
        finish();
      };
      signalChild("SIGKILL");
      waitForGroupExit();
    }, 500);
  };
  currentSignalHandler = onSignal;
  currentForceKillHandler = () => {
    signalChild("SIGKILL");
    emit({ step: stepId, status: "failed", exit: null, reason: "killed by SIGKILL" });
  };
  try { child = spawn(cmd[0], cmd.slice(1), { cwd, env: process.env, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] }); }
  catch (e) { r.error = e; childClosed = true; finish(); return; }
  const bufs = { stdout: [], stderr: [] }, sizes = { stdout: 0, stderr: 0 };
  for (const k of ["stdout", "stderr"]) child[k].on("data", d => {
    if (r.error) return;
    sizes[k] += d.length;
    if (sizes[k] > MAX_BUFFER) {
      r.error = Object.assign(new Error(`spawn ${cmd[0]} ENOBUFS`), { code: "ENOBUFS" });
      signalChild("SIGTERM");
      scheduleKill();
      return;
    }
    bufs[k].push(d);
  });
  child.on("error", e => { if (!r.error) r.error = e; if (child.exitCode === null && child.pid === undefined) { childClosed = true; finish(); } });
  child.on("close", (code, signal) => {
    childClosed = true;
    r.stdout = Buffer.concat(bufs.stdout).toString("utf8"); r.stderr = Buffer.concat(bufs.stderr).toString("utf8");
    if (!r.error) {
      if (interrupted) { r.status = null; r.signal = interrupted; }
      else { r.status = code; r.signal = signal; }
    }
    finish();
  });
});

if (!emit({ event: "run-start", pipeline: manifest.id })) process.exitCode = 1;
const onRunnerSignal = signal => {
  if (interrupted) {
    currentForceKillHandler?.();
    emit({ event: "run-end", reason: `forced exit by ${signal}` });
    try { fs.closeSync(fd); } catch {}
    process.exit(signal === "SIGINT" ? 130 : 143);
  }
  interrupted = signal;
  process.exitCode = signal === "SIGINT" ? 130 : 143;
  currentSignalHandler?.(signal);
};
const onInt = () => onRunnerSignal("SIGINT");
const onTerm = () => onRunnerSignal("SIGTERM");
process.on("SIGINT", onInt);
process.on("SIGTERM", onTerm);
const status = new Map();
for (const s of manifest.steps) {
  if (journalWriteError) break;
  if (interrupted) {
    status.set(s.id, "blocked");
    emit({ step: s.id, status: "blocked", reason: `runner interrupted by ${interrupted}` });
    continue;
  }
  const unmet = s.needs.find(d => status.get(d) !== "ok");
  const missingEnv = (s.requiresEnv || []).find(v => !process.env[v]);
  if (unmet) { status.set(s.id, "blocked"); if (!process.exitCode) process.exitCode = 1; if (!emit({ step: s.id, status: "blocked", reason: `needs ${unmet} (${status.get(unmet)})` })) process.exitCode = 1; continue; }
  if (missingEnv) { status.set(s.id, "blocked"); if (!process.exitCode) process.exitCode = 1; if (!emit({ step: s.id, status: "blocked", reason: `needs env ${missingEnv}` })) process.exitCode = 1; continue; }
  if (s.consequential) { status.set(s.id, "review"); if (!emit({ step: s.id, status: "review", reason: s.reason })) process.exitCode = 1; continue; }
  if (!emit({ step: s.id, event: "step-start" })) { process.exitCode = 1; break; }
  const t0 = performance.now();
  const beat = () => {
    if (!emit({ step: s.id, event: "heartbeat" })) {
      process.exitCode = 1;
      currentSignalHandler?.("SIGTERM");
    }
  };
  const r = await runCmd(s.cmd, beatMs ? beat : null, s.id);
  const out = redactText((r.stdout || "") + (r.stderr || "")).split("\n").filter(Boolean).map(scrub);
  const ok = r.status === 0 && !r.error;
  if (!ok && !process.exitCode) process.exitCode = 1;
  status.set(s.id, ok ? "ok" : "failed");
  const why = r.error ? scrub(r.error.message) : r.signal ? `killed by ${r.signal}` : undefined;
  if (!emit({ step: s.id, status: ok ? "ok" : "failed", exit: r.status, ms: Math.max(0, Math.round(performance.now() - t0)), tail: out.slice(-6), ...(why ? { reason: why } : {}) })) process.exitCode = 1;
  if (journalWriteError) break;
}
if (!journalWriteError && !emit({ event: "run-end" })) process.exitCode = 1;
fs.closeSync(fd);
process.removeListener("SIGINT", onInt);
process.removeListener("SIGTERM", onTerm);
console.log(`run ${n}: ` + [...status].map(([k, v]) => `${k}=${v}`).join(" ") + `\nrecord: ${path.relative(here, file)}`);
if (journalWriteError) console.error(`journal write failed (${journalWriteError.code || journalWriteError.name})`);
