from pathlib import Path

WORKFLOW = Path(__file__).resolve().parents[1] / ".github/workflows/ci.yml"
text = WORKFLOW.read_text(encoding="utf-8")
try:
    spec_step = text.split("      - name: Spec checks\n", 1)[1].split("\n      - name:", 1)[0]
    run_block = spec_step.split("        run: |\n", 1)[1]
except IndexError as error:
    raise SystemExit("could not locate the Spec checks run block") from error
commands = {
    line.strip()
    for line in run_block.splitlines()
    if line.strip() and not line.lstrip().startswith("#")
}
required = (
    "node tests/hash-coverage.test.mjs",
    "node tests/generated-view.test.mjs",
    "node tests/view-contract.test.mjs",
)
missing = [command for command in required if command not in commands]
if missing:
    raise SystemExit("Spec checks omit required tests: " + ", ".join(missing))
print("spec-ci-coverage: PASS")
