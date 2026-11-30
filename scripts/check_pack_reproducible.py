#!/usr/bin/env python3
"""저장소에 올린 표준 자료가 작업 폴더의 입력에서 다시 만든 것과 같은지 본다.

    python scripts/check_pack_reproducible.py yangcheon
    python scripts/check_pack_reproducible.py --branch feat/yangcheon --github     # PR 자동 검증에서

입력(workspaces/<id>/inputs)을 고치고 변환(build_district_pack.py)을 다시 돌리지 않은 채 올리는 실수를 잡는다.
작업 폴더가 저장소에 없으면 건너뛴다.
"""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _district_lib import district_of_branch  # noqa: E402

REPO = Path(__file__).resolve().parent.parent
for _stream in (sys.stdout, sys.stderr):      # 윈도우 콘솔에서 표시 못 하는 글자가 있어도 멈추지 않게
    try:
        _stream.reconfigure(errors="replace")
    except (AttributeError, ValueError):
        pass
TOL = 1e-9


def same(a, b) -> bool:
    if isinstance(a, float) or isinstance(b, float):
        return isinstance(a, (int, float)) and isinstance(b, (int, float)) and abs(a - b) <= TOL * max(1.0, abs(a), abs(b))
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(same(a[k], b[k]) for k in a)
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(same(x, y) for x, y in zip(a, b))
    return a == b


def compare(committed: Path, rebuilt: Path) -> list[str]:
    problems = []
    for name, key, ignore in (("residents.json", "residents", ()), ("existing_stations.json", "stations", ()), ("candidates.json", "candidates", ())):
        if not (committed / name).exists():
            problems.append(f"{name}: 저장소에 없다")
            continue
        a = json.loads((committed / name).read_text(encoding="utf-8"))[key]
        b = json.loads((rebuilt / name).read_text(encoding="utf-8"))[key]
        if len(a) != len(b):
            problems.append(f"{name}: 개수가 다르다(저장소 {len(a)}, 입력으로 다시 만든 것 {len(b)})")
            continue
        for x, y in zip(a, b):
            if not same(x, y):
                keys = [k for k in set(x) | set(y) if not same(x.get(k), y.get(k))]
                problems.append(f"{name}: '{x.get('id')}'의 값이 다르다({', '.join(sorted(keys))[:80]})")
                break
    return problems


def main() -> int:
    argv = sys.argv[1:]
    github = "--github" in argv
    branch = argv[argv.index("--branch") + 1] if "--branch" in argv and argv.index("--branch") + 1 < len(argv) else None
    ids = [a for a in argv if not a.startswith("--") and a != branch]
    if district_of_branch(branch):
        ids = [district_of_branch(branch)]
    if not ids:
        ids = sorted(p.parent.name for p in (REPO / "workspaces").glob("*/inputs") if not p.parent.name.startswith("_"))
    failed = False
    for district_id in ids:
        inputs, committed = REPO / "workspaces" / district_id / "inputs", REPO / "app" / "data" / "districts" / district_id
        if not inputs.is_dir():
            print(f"{district_id}: 작업 폴더(workspaces/{district_id}/inputs)가 저장소에 없어 건너뜀")
            continue
        if not committed.is_dir():
            print(f"{district_id}: 표준 자료 폴더가 없어 건너뜀(자료 검사에서 따로 알린다)")
            continue
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / district_id
            proc = subprocess.run([sys.executable, str(REPO / "scripts" / "build_district_pack.py"), "--district", district_id, "--inputs", str(inputs), "--out", str(out), "--no-strategies"],
                                  capture_output=True, text=True, cwd=REPO)
            problems = [f"입력으로 다시 만들지 못했다: {(proc.stdout + proc.stderr).strip().splitlines()[-1] if (proc.stdout + proc.stderr).strip() else ''}"] if proc.returncode else compare(committed, out)
        for stray in (inputs.parent / "build_report.json", inputs.parent / "candidate_filter.csv"):
            if stray.exists() and subprocess.run(["git", "ls-files", "--error-unmatch", str(stray)], capture_output=True, cwd=REPO).returncode != 0:
                stray.unlink()          # 이 검사가 만든 보고서는 남기지 않는다(저장소에 올라 있는 것은 그대로 둔다)
        if problems:
            failed = True
            hint = f"python scripts/build_district_pack.py --district {district_id} 를 다시 돌린 뒤 app/data/districts/{district_id}/ 를 커밋한다"
            print(f"{district_id}: 저장소의 표준 자료가 입력과 맞지 않는다 → {hint}")
            for p in problems:
                print(f"  - {p}")
                if github:
                    print(f"::error title={district_id} 입력과 표준 자료가 다름::{p}. {hint}")
        else:
            print(f"{district_id}: 입력으로 다시 만든 결과와 저장소의 표준 자료가 같다")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
