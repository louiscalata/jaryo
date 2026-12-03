from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

baseline = subprocess.run(
    [sys.executable, str(ROOT / "scripts/validate_lab.py")],
    cwd=ROOT,
    capture_output=True,
    text=True,
    check=False,
)
if baseline.returncode != 0:
    raise SystemExit(
        "baseline validator must pass before applying the drift mutation:\n" + baseline.stdout + baseline.stderr
    )

with tempfile.TemporaryDirectory(prefix="jaryo-embedded-validator-") as temp:
    repo = Path(temp) / "jaryo"
    shutil.copytree(
        ROOT,
        repo,
        ignore=shutil.ignore_patterns(".git", "node_modules", ".test-deps", "__pycache__"),
    )
    catalog_path = repo / "data/curated-extended.json"
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    family = next(item for item in catalog["families"] if item["id"] == "F18")
    family["options"][0]["name"] += " changed"
    catalog_path.write_text(json.dumps(catalog), encoding="utf-8")
    result = subprocess.run(
        [sys.executable, str(repo / "scripts/validate_lab.py")],
        cwd=repo,
        capture_output=True,
        text=True,
        check=False,
    )
    output = result.stdout + result.stderr
    if result.returncode == 0 or "embedded-data.js differs from curated-extended.json" not in output:
        raise SystemExit("validator did not detect embedded catalog drift:\n" + output)
print("embedded-catalog-drift: PASS")
