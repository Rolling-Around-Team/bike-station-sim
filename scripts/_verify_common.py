"""검증 스크립트 공용 도구: 로컬 서버 띄우기, 브라우저 점검 호출, 결과 기록."""
from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
import sys
import threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import serve  # noqa: E402

REPO = Path(__file__).resolve().parent.parent
APP = REPO / "app"
REPORTS = REPO / "reports"


def portable(text: str) -> str:
    """보고서에 실행한 컴퓨터의 절대 경로가 남지 않게 저장소 경로는 '.', 임시 폴더는 '<tmp>'로 바꾼다."""
    import re
    import tempfile
    for raw in {str(REPO), str(REPO).replace("\\", "/"), json.dumps(str(REPO))[1:-1]}:
        text = text.replace(raw, ".")
    tmp = re.escape(tempfile.gettempdir().replace("\\", "/"))
    return re.sub(tmp + r"[/\\]+tmp[\w-]+", "<tmp>", text)


class Checks:
    def __init__(self, title: str):
        self.title = title
        self.rows: list[dict] = []

    def add(self, check_id: str, ok: bool, detail=None, skipped: bool = False) -> bool:
        self.rows.append({"id": check_id, "ok": bool(ok), "skipped": bool(skipped), "detail": detail})
        mark = "건너뜀" if skipped else ("통과" if ok else "실패")
        line = f"  [{mark}] {check_id}"
        if detail is not None and (not ok or skipped):
            line += f"  {json.dumps(detail, ensure_ascii=False)[:300]}"
        print(line)
        return bool(ok)

    def extend(self, prefix: str, rows: list[dict]) -> None:
        for r in rows:
            if r["id"].startswith("info."):
                self.rows.append({"id": f"{prefix}.{r['id']}", "ok": True, "skipped": False, "detail": r.get("detail")})
            else:
                self.add(f"{prefix}.{r['id']}", r["ok"], r.get("detail"))

    @property
    def passed(self) -> bool:
        return all(r["ok"] or r["skipped"] for r in self.rows)

    def finish(self, out_name: str) -> int:
        real = [r for r in self.rows if not r["skipped"] and ".info." not in r["id"]]
        failed = [r for r in real if not r["ok"]]
        skipped = [r for r in self.rows if r["skipped"]]
        REPORTS.mkdir(exist_ok=True)
        report = {"title": self.title, "passed": not failed, "checks_total": len(real), "checks_failed": len(failed),
                  "checks_skipped": len(skipped), "checks": self.rows}
        (REPORTS / out_name).write_text(portable(json.dumps(report, ensure_ascii=False, indent=1)) + "\n", encoding="utf-8")
        print(f"\n{self.title}: {len(real) - len(failed)}/{len(real)} 통과" + (f", 건너뜀 {len(skipped)}건" if skipped else "")
              + f"  → reports/{out_name}")
        return 0 if not failed else 1


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class LocalServer:
    """app/ (또는 root로 준 폴더)을 하위 경로(base)에 띄운다. with 문으로 쓴다."""

    def __init__(self, base: str = "/", root: Path | None = None):
        self.base = base if base.endswith("/") else base + "/"
        self.port = free_port()
        self.server = serve.make_server(root or APP, self.port, self.base, quiet=True)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *exc):
        self.server.shutdown()
        self.server.server_close()

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.port}{self.base}"


def browser_available() -> tuple[bool, str]:
    node = shutil.which("node")
    if not node:
        return False, "node가 없다"
    probe = subprocess.run([node, "-e", "require('playwright')"], capture_output=True, text=True)
    if probe.returncode != 0:
        return False, "playwright가 없다(npm i -D playwright && npx playwright install chromium)"
    return True, ""


def run_browser_checks(url: str, tag: str, timeout: int = 1800, only: str | None = None, districts: str | None = None, same_as: str | None = None) -> dict | None:
    """화면 전수 점검(scripts/browser_check.cjs)을 돌리고 결과 JSON을 돌려준다. 실행할 수 없으면 None.

    only: 'first,3d'처럼 일부 구간만 돌린다(구간 이름은 그 스크립트 첫머리에 있다). districts: 'gangseo,yangcheon'처럼 일부 자치구만 본다.
    same_as: 이 주소의 기본 자치구와 입지 · 숫자가 같은지도 본다.
    환경변수 VERIFY_SKIP_BROWSER=1 이면 건너뛴다(verify_all.py가 한 번에 몰아서 돌릴 때).
    """
    if os.environ.get("VERIFY_SKIP_BROWSER"):
        print("  (브라우저 점검 건너뜀: VERIFY_SKIP_BROWSER)")
        return None
    ok, why = browser_available()
    if not ok:
        print(f"  (브라우저 점검 건너뜀: {why})")
        return None
    REPORTS.mkdir(exist_ok=True)
    out = REPORTS / f"browser_{tag}.json"
    shots = REPORTS / "screenshots" / tag
    cmd = ["node", str(REPO / "scripts" / "browser_check.cjs"), "--url", url, "--out", str(out), "--shots", str(shots)]
    for flag, value in (("--only", only), ("--districts", districts), ("--same-as", same_as)):
        if value:
            cmd += [flag, value]
    if out.exists():
        out.unlink()
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        return {"passed": False, "checks": [{"id": "browser.run", "ok": False, "detail": f"{timeout}초 안에 끝나지 않았다"}]}
    if not out.exists():
        return {"passed": False, "checks": [{"id": "browser.run", "ok": False, "detail": (proc.stdout + proc.stderr)[-800:]}]}
    return json.loads(out.read_text(encoding="utf-8"))


def add_browser_result(c: "Checks", prefix: str, result: dict | None, why_skipped: str = "node·playwright 없음 또는 VERIFY_SKIP_BROWSER") -> None:
    """브라우저 점검 결과를 점검표에 옮긴다. 돌리지 못했으면 건너뜀으로 적는다."""
    if result is None:
        c.add(prefix, True, why_skipped, skipped=True)
    else:
        c.extend(prefix, result["checks"])
