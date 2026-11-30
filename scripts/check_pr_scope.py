#!/usr/bin/env python3
"""PR에서 바꾼 파일이 자기 자치구 범위 안인지 본다(경고만 낸다. 실패시키지 않는다).

    python scripts/check_pr_scope.py --branch feat/yangcheon --base origin/main [--github]

브랜치 feat/<id> 에서는 보통 아래만 바뀐다.
  app/data/districts/<id>/**, workspaces/<id>/**, app/data/app-config.json 의 자기 줄
다른 자치구의 자료나 공용 코드(app/js, scripts)가 바뀌었으면 의도한 것인지 확인하라고 알려 준다.
"""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _district_lib import district_of_branch  # noqa: E402

REPO = Path(__file__).resolve().parent.parent
for _stream in (sys.stdout, sys.stderr):      # 윈도우 콘솔에서 표시 못 하는 글자가 있어도 멈추지 않게
    try:
        _stream.reconfigure(errors="replace")
    except (AttributeError, ValueError):
        pass


def option(name: str) -> str | None:
    return sys.argv[sys.argv.index(name) + 1] if name in sys.argv and sys.argv.index(name) + 1 < len(sys.argv) else None


def main() -> int:
    branch, base, github = option("--branch") or "", option("--base") or "origin/main", "--github" in sys.argv
    district_id = district_of_branch(branch)
    if not district_id:
        print(f"브랜치 이름이 feat/<district_id> 꼴이 아니어서({branch or '알 수 없음'}) 범위 확인을 건너뜀")
        return 0
    proc = subprocess.run(["git", "diff", "--name-only", f"{base}...HEAD"], capture_output=True, text=True, cwd=REPO)
    if proc.returncode != 0:
        print(f"바꾼 파일 목록을 읽지 못해 건너뜀: {proc.stderr.strip()[:200]}")
        return 0
    files = [f for f in proc.stdout.splitlines() if f.strip()]
    own = (f"app/data/districts/{district_id}/", f"workspaces/{district_id}/")
    other_districts = sorted({f.split("/")[3] for f in files if f.startswith("app/data/districts/") and not f.startswith(own[0]) and len(f.split("/")) > 4}
                             | {f.split("/")[1] for f in files if f.startswith("workspaces/") and not f.startswith(own[1]) and len(f.split("/")) > 2 and not f.split("/")[1].startswith("_")})
    shared = [f for f in files if not f.startswith(own) and f != "app/data/app-config.json" and not f.startswith(("app/data/districts/", "workspaces/"))]
    print(f"{branch}: 바꾼 파일 {len(files)}개 (자기 자치구 {sum(f.startswith(own) for f in files)}개)")
    notes = []
    if other_districts:
        notes.append(f"다른 자치구의 파일이 바뀌었습니다: {', '.join(other_districts)}. 의도한 것이 아니면 되돌립니다(git checkout {base} -- <파일>).")
    if shared:
        notes.append(f"공용 파일 {len(shared)}개가 바뀌었습니다(예: {shared[0]}). 자료만 넣는 PR이라면 의도한 것인지 확인합니다.")
    if not any(f.startswith(own[0]) for f in files):
        notes.append(f"app/data/districts/{district_id}/ 아래에 바뀐 파일이 없습니다. 변환 결과를 git add 했는지 확인합니다.")
    for n in notes:
        print(f"  - {n}")
        if github:
            print(f"::warning title=바꾼 파일 범위::{n}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
