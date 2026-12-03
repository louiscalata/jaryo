from pathlib import Path

WORKFLOW = Path(__file__).resolve().parents[1] / ".github/workflows/ci.yml"
text = WORKFLOW.read_text(encoding="utf-8")
required = (
    "node tests/hash-coverage.test.mjs",
    "node tests/generated-view.test.mjs",
    "node tests/view-contract.test.mjs",
)
missing = [command for command in required if command not in text]
if missing:
    raise SystemExit("Spec checks omit required tests: " + ", ".join(missing))
print("spec-ci-coverage: PASS")
