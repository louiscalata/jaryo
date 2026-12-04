// Browser-free check of runner routing and script references in .github/workflows/.
// It reads workflow YAML as text (no YAML dependency) and checks:
// - no blocking job targets an offline self-hosted runner label (pc-win, box-linux);
// - no Playwright job targets the Mac runner;
// - every action is pinned and every script path the workflows run exists.
// For ci.yml, it also checks:
// - only pushes to main trigger push runs and can reach the self-hosted Mac;
// - the required `browsers` job runs Firefox and WebKit on GitHub-hosted Ubuntu 24.04
//   with a timeout and the same smoke commands and widths;
// - the hosted Windows job runs the pinned Firefox and WebKit smoke matrix too.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const input = process.argv[2] || path.join(root, ".github", "workflows");
const isDirectory = fs.statSync(input).isDirectory();
const workflowFiles = isDirectory
  ? fs.readdirSync(input).filter(file => /\.ya?ml$/.test(file)).sort().map(file => path.join(input, file))
  : [input];
const ciPath = isDirectory ? path.join(input, "ci.yml") : input;

// Split the top-level `jobs:` mapping into job blocks keyed by job id (two-space indent).
function parseJobs(source) {
  const lines = source.split(/\r?\n/);
  const start = lines.findIndex((line) => /^jobs:\s*$/.test(line));
  assert.notEqual(start, -1, "workflow has a top-level jobs: mapping");
  const jobs = new Map();
  let current;
  for (const line of lines.slice(start + 1)) {
    if (/^\s*(?:#|$)/.test(line)) continue;
    if (/^\S/.test(line)) break;
    if (/^ {2}\S/.test(line)) {
      const id = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
      assert.ok(id, "unsupported job declaration: " + line.trim());
      assert.ok(!jobs.has(id[1]), "duplicate job declaration: " + id[1]);
      current = { id: id[1], lines: [] };
      jobs.set(current.id, current);
      continue;
    }
    if (current) current.lines.push(line);
  }
  return jobs;
}

// A job-level key sits at four spaces of indent.
function jobKey(job, key) {
  const match = job.lines.map((line) => new RegExp("^ {4}" + key + ":\\s*(.*)$").exec(line)).find(Boolean);
  return match ? match[1].trim() : undefined;
}

function jobBlock(job, key) {
  const start = job.lines.findIndex(line => line.startsWith(`    ${key}:`));
  if (start < 0) return "";
  let end = start + 1;
  while (/^ {5,}/.test(job.lines[end] || "")) end++;
  return job.lines.slice(start, end).join("\n");
}

function runnerLabels(job) {
  const runsOn = jobBlock(job, "runs-on");
  return /\bmatrix\s*(?:\.|\[)/.test(runsOn) ? runsOn + "\n" + jobBlock(job, "strategy") : runsOn;
}

// Step blocks start at "      - " (six spaces); each keeps its own lines.
function steps(job) {
  const out = [];
  for (const line of job.lines) {
    if (/^ {6}- /.test(line)) out.push([line]);
    else if (out.length && (/^ {7,}\S/.test(line) || line.trim() === "")) out[out.length - 1].push(line);
  }
  return out.map((block) => {
    const body = block.join("\n");
    const wd = /^ {8}working-directory:\s*(\S+)/m.exec(body);
    return { body, workingDirectory: wd ? wd[1] : "." };
  });
}

const offlineLabels = ["pc-win", "box-linux"];
const workflows = workflowFiles.map(file => {
  const source = fs.readFileSync(file, "utf8");
  const workflowJobs = parseJobs(source);
  assert.ok(workflowJobs.size, file + " has no job declarations");
  return { file, source, jobs: workflowJobs };
});
const ci = workflows.find(workflow => workflow.file === ciPath);
assert.ok(ci, "missing ci.yml in " + input);
const { source: text, jobs } = ci;
let passed = 0;
function test(name, run) { run(); passed++; console.log("PASS", name); }
function actionRefs(source) {
  return [...source.matchAll(/^[ \t]+(?:-[ \t]+)?uses: ([^\s]+)\s*$/gm)].map((match) => match[1]);
}

test("CI uses a read-only token and all workflows pin actions by commit", () => {
  assert.match(text, /^permissions:\n  contents: read\s*$/m, "workflow token permissions must be read-only");
  for (const job of jobs.values()) assert.equal(jobKey(job, "permissions"), undefined, job.id + " must not override workflow token permissions");
  for (const workflow of workflows) {
    const refs = actionRefs(workflow.source);
    if (workflow === ci) assert.ok(refs.length > 0, "CI workflow has no actions to validate");
    for (const ref of refs) {
      assert.match(ref, /^(?:\.\/[A-Za-z0-9._/-]+|[^@\s]+@[0-9a-f]{40})$/,
        `${workflow.file}: action must use a full commit SHA or a local path: ${ref}`);
    }
  }
});

test("action ref parser handles list-style and named steps", () => {
  assert.deepEqual(actionRefs("      - uses: vendor/list@" + "a".repeat(40) + "\n        uses: vendor/named@" + "b".repeat(40) + "\n"),
    ["vendor/list@" + "a".repeat(40), "vendor/named@" + "b".repeat(40)]);
});

test("workflow defines the required check and browser coverage jobs", () => {
  for (const id of ["check", "browsers", "windows-browsers", "forced-colors"]) assert.ok(jobs.has(id), "missing job " + id);
});

test("only pushes to main can select a self-hosted runner and all pull requests are hosted", () => {
  const macOnMainPush = "${{ github.event_name == 'push' && github.ref == 'refs/heads/main' && fromJSON('[\"self-hosted\",\"mac-m5\"]') || 'ubuntu-latest' }}";
  const hostedRunners = new Set(["ubuntu-latest", "ubuntu-24.04", "windows-latest"]);
  assert.equal(jobKey(jobs.get("check"), "runs-on"), macOnMainPush, "check must use the Mac only for main pushes");
  for (const job of jobs.values()) {
    if (job.id === "check") continue;
    assert.ok(hostedRunners.has(jobKey(job, "runs-on")), job.id + " must use a GitHub-hosted runner for every event");
  }
});

test("workflow triggers on main pushes and all pull requests", () => {
  assert.match(text, /^on:\r?\n  push:\r?\n    branches: \[main\]\r?\n  pull_request:\r?\n\s*^permissions:/m,
    "workflow must trigger on main pushes and all pull requests");
});

for (const workflow of workflows) {
  for (const job of workflow.jobs.values()) {
    const name = `${path.basename(workflow.file)} / ${job.id}`;
    const runsOn = runnerLabels(job);
    const optional = jobKey(job, "continue-on-error") === "true";
    const body = job.lines.join("\n");
    test(name + ": no blocking job waits on an offline self-hosted runner", () => {
      for (const label of offlineLabels) {
        assert.ok(optional || !runsOn.includes(label), name + " " + runsOn + " needs " + label + " but is not continue-on-error");
      }
    });
    if (/\bplaywright\b|scripts\/browser\//i.test(body)) {
      test(name + ": Playwright job never targets the Mac runner", () => assert.ok(!runsOn.includes("mac-m5"), name + " " + runsOn));
    }
  }
}

const browsers = jobs.get("browsers");
test("browsers runs on GitHub-hosted ubuntu-24.04 for every event", () => assert.equal(jobKey(browsers, "runs-on"), "ubuntu-24.04"));
test("browsers stays a blocking job", () => assert.notEqual(jobKey(browsers, "continue-on-error"), "true"));
test("browsers has a timeout of at most 60 minutes", () => {
  const minutes = Number(jobKey(browsers, "timeout-minutes"));
  assert.ok(Number.isInteger(minutes) && minutes > 0 && minutes <= 60, "timeout-minutes " + jobKey(browsers, "timeout-minutes"));
});
test("browsers installs pinned Playwright Firefox and WebKit with their apt dependencies", () => {
  const body = browsers.lines.join("\n");
  assert.match(body, /npm install[^\n]*playwright@1\.49\.1/);
  assert.match(body, /playwright"? install --with-deps firefox webkit/);
});
test("browsers keeps the Firefox and WebKit smoke commands and widths", () => {
  const body = browsers.lines.join("\n");
  for (const engine of ["firefox", "webkit"]) {
    assert.match(body, new RegExp('SMOKE_WIDTHS=1280,375,260 node scripts/browser/smoke\\.mjs "\\$PWD" \\S+ --browser=' + engine));
  }
});
test("browsers has no Windows-only steps left", () => assert.doesNotMatch(browsers.lines.join("\n"), /runner\.os == 'Windows'|shell: powershell/));

test("Chromium CI runs an additional CSP-enforced smoke lane", () => {
  const body = jobs.get("chromium").lines.join("\n");
  assert.match(body, /SMOKE_ENFORCE_CSP=1 SMOKE_WIDTHS=1280,375,260 node scripts\/browser\/smoke\.mjs/);
});

test("CSP-enforced smoke captures violations before navigation and checks the policy", () => {
  const smoke = fs.readFileSync(path.join(root, "scripts/browser/smoke.mjs"), "utf8");
  assert.match(smoke, /const enforceCsp = process\.env\.SMOKE_ENFORCE_CSP === "1"/);
  assert.match(smoke, /bypassCSP: true/);
  assert.match(smoke, /if \(enforceCsp\) \{\s+await page\.addInitScript/);
  assert.ok(smoke.indexOf("await page.addInitScript") < smoke.indexOf("await page.goto(url)"), "CSP listener must be registered before navigation");
  assert.match(smoke, /securitypolicyviolation/);
  assert.match(smoke, /actualCsp === expectedCsp/);
  assert.match(smoke, /no console errors mention Content Security Policy/);
});

const windowsBrowsers = jobs.get("windows-browsers");
test("windows-browsers runs on a GitHub-hosted Windows runner and stays blocking", () => {
  assert.equal(jobKey(windowsBrowsers, "runs-on"), "windows-latest");
  assert.notEqual(jobKey(windowsBrowsers, "continue-on-error"), "true");
});
test("windows-browsers installs pinned Playwright Firefox and WebKit", () => {
  const body = windowsBrowsers.lines.join("\n");
  assert.match(body, /playwright@1\.49\.1/);
  assert.match(body, /playwright\.cmd" install firefox webkit/);
  assert.match(body, /New-Item -ItemType Junction -Path node_modules -Target/);
});
test("windows-browsers keeps the Firefox and WebKit smoke commands and widths", () => {
  const body = windowsBrowsers.lines.join("\n");
  for (const engine of ["firefox", "webkit"]) {
    assert.match(body, new RegExp('SMOKE_WIDTHS: 1280,375,260[\\s\\S]*node scripts/browser/smoke\\.mjs "\\$PWD"[^\\n]+--browser=' + engine));
  }
});

test("docs and smoke messages no longer describe the retired PC runner mapping for browsers", () => {
  const stale = [/on the PC or hosted Linux/i, /PC or hosted Linux/i, /retains its PC runner mapping/i];
  for (const rel of ["README.md", "AGENTS.md", "roadmap.md", "VERIFICATION.md", "CHANGES.md", "docs/CHECKS.md", "scripts/browser/smoke.mjs"]) {
    const body = fs.readFileSync(path.join(root, rel), "utf8");
    for (const pattern of stale) assert.doesNotMatch(body, pattern, rel + " still says " + pattern);
  }
});

test("roadmap distinguishes hosted Windows coverage from historical PC receipts", () => {
  const roadmap = fs.readFileSync(path.join(root, "roadmap.md"), "utf8");
  assert.match(roadmap, /Windows Firefox and WebKit smoke runs now use a separate hosted\s+`windows-latest` job/);
  assert.doesNotMatch(roadmap, /Windows Firefox and WebKit builds are no longer run in CI/);
});

test("agent and verification guides describe the hosted Windows browser job", () => {
  for (const rel of ["AGENTS.md", "VERIFICATION.md"]) {
    const body = fs.readFileSync(path.join(root, rel), "utf8");
    assert.match(body, /windows-browsers/);
    assert.match(body, /windows-latest/);
  }
});

test("every script the workflows run exists", () => {
  const missing = [];
  let count = 0;
  for (const workflow of workflows) {
    for (const job of workflow.jobs.values()) {
      for (const step of steps(job)) {
        for (const line of step.body.split("\n")) {
          if (/^\s*if \[ -f /.test(line)) continue; // guarded optional file
          for (const m of line.matchAll(/\b(?:node|python3)\s+(?:--check\s+)?([\w./-]+\.(?:mjs|js|py))\b/g)) {
            if (workflow === ci) count++;
            const file = path.join(root, step.workingDirectory, m[1]);
            if (!fs.existsSync(file)) missing.push(`${path.basename(workflow.file)} / ${job.id}: ${path.relative(root, file)}`);
          }
        }
      }
    }
  }
  assert.ok(count > 0, "found no script references");
  assert.deepEqual(missing, []);
});

test("Node warning policy reaches every Node test step and its children", () => {
  const declaration = /^ {10}NODE_OPTIONS: &warnings-as-errors '([^']+)'$/m;
  const alias = /^ {10}NODE_OPTIONS: \*warnings-as-errors$/m;
  let nodeSteps = 0;
  for (const job of jobs.values()) {
    for (const step of steps(job)) {
      if (!/\bnode\s+(?:--check\s+)?[\w./-]+\.m?js\b/.test(step.body)) continue;
      assert.ok(declaration.test(step.body) || alias.test(step.body), `${job.id} runs Node without the warning policy`);
      nodeSteps++;
    }
  }
  assert.ok(nodeSteps > 0);

  const options = declaration.exec(text)?.[1];
  assert.ok(options);
  const env = { ...process.env, NODE_OPTIONS: options.replace("${{ toJSON(github.workspace) }}", JSON.stringify(root)) };
  const run = (source, ...args) => spawnSync(process.execPath, [...args, "-e", source], {
    env, cwd: path.join(root, "spec"), encoding: "utf8",
  });
  assert.equal(run("").status, 0);
  for (const type of ["Warning", "DeprecationWarning"]) {
    const source = `process.emitWarning("warning policy control", ${JSON.stringify(type)})`;
    const result = run(source);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /warning policy control/);
  }
  const nested = run(`
    const { spawnSync } = require("node:child_process");
    const result = spawnSync(process.execPath, ["-e", 'process.emitWarning("child warning policy control")'], { stdio: "inherit" });
    process.exitCode = result.status;
  `);
  assert.equal(nested.status, 1, nested.stderr);
  assert.match(nested.stderr, /child warning policy control/);

  const startup = run("", "--experimental-loader=data:text/javascript,");
  assert.equal(startup.status, 1, "Node startup warning must be fatal");
  assert.match(startup.stderr, /ExperimentalWarning/);
  assert.match(startup.stderr, /--experimental-loader/);
});

// Self-test of the parser on fixtures, so a parser bug cannot make the routing checks pass vacuously.
test("parser flags a blocking pc-win job and accepts an optional one", () => {
  const fixture = (extra) => "jobs:\n  win:\n    runs-on:\n      - self-hosted\n      - pc-win\n" + extra + "    steps:\n      - run: echo hi\n";
  const blocking = parseJobs(fixture("")).get("win");
  const optional = parseJobs(fixture("    continue-on-error: true\n")).get("win");
  assert.match(runnerLabels(blocking), /pc-win/);
  assert.doesNotMatch(runnerLabels(blocking), /steps:/);
  assert.equal(jobKey(blocking, "continue-on-error"), undefined);
  assert.equal(jobKey(optional, "continue-on-error"), "true");
});

console.log("TOTAL", passed, "/", passed, "ci runner checks");
