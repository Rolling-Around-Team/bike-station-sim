#!/usr/bin/env python3
"""저장소에 올릴 파일만 zip으로 묶는다(원본 세 폴더·캐시·분석 메모는 빼고).

    python scripts/package_repo.py [출력.zip]
"""
from __future__ import annotations

import sys
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
EXCLUDE_TOP = {"legacy_sim", "step4_5_engine", "gangseo_base_inputs", ".cache", "_analysis", "node_modules", ".git"}
EXCLUDE_PARTS = {"__pycache__", "screenshots"}


def main() -> None:
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else REPO / "reports" / "repository_package.zip"
    out.parent.mkdir(parents=True, exist_ok=True)
    files = []
    for p in sorted(REPO.rglob("*")):
        rel = p.relative_to(REPO)
        if not p.is_file() or rel.parts[0] in EXCLUDE_TOP or EXCLUDE_PARTS & set(rel.parts) or p.suffix == ".zip":
            continue
        if rel.parts[0] == "reports" and p.name.startswith("browser_"):
            continue
        files.append(rel)
    if out.exists():
        out.unlink()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for rel in files:
            z.write(REPO / rel, arcname=rel.as_posix())
    with zipfile.ZipFile(out) as z:
        assert z.testzip() is None
    print(f"{out.name}: 파일 {len(files)}개, {out.stat().st_size / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
