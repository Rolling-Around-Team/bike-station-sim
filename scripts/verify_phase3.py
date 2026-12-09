#!/usr/bin/env python3
"""Phase 3 검증: 후보지 선정 멀티 에이전트 협상.

    python scripts/verify_phase3.py

확인하는 것
- 협상 엔진 시험(Node): 합의안의 규칙 준수, 5편 전략 재현, 1곳 교체 전수 검산, 대화 형식, 같은 입력 같은 결과, 키 없는 실행
- 엔진 대조(Phase 2)가 그대로 통과하는지
- 정적 점검: 깨진 참조, LLM 키 문자열이 저장소에 없는지
- 브라우저: 기본 자치구에서 「AI 에이전트 협상」 탭(협상 조건 한 줄과 만족도, 핵심 설득 대화, 접어 둔 전체 기록, 합동 총평), 핀 심사,
  가짜 서버로 본 LLM 요청 형식과 실패 처리. 화면 전수 점검(scripts/browser_check.cjs)의 flow · llm 구간을 돌린다
"""
from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_site  # noqa: E402
from _verify_common import APP, REPO, Checks, LocalServer, add_browser_result, run_browser_checks  # noqa: E402

KEY_PATTERN = re.compile(r"sk-ant-[A-Za-z0-9_-]{20,}|sk-(?:proj-)?[A-Za-z0-9]{32,}")


def main() -> int:
    c = Checks("Phase 3 검증")
    print("협상 엔진 시험(Node)")
    if shutil.which("node"):
        proc = subprocess.run(["node", str(REPO / "scripts" / "test_negotiation.mjs")], capture_output=True, text=True, cwd=REPO)
        rep_path = REPO / "reports" / "negotiation_test.json"
        rep = json.loads(rep_path.read_text(encoding="utf-8")) if rep_path.exists() else {}
        c.add("negotiation.node_test_passed", proc.returncode == 0 and rep.get("passed"), proc.stdout[-500:] if proc.returncode else {"checks": rep.get("total")})
        for row in rep.get("checks", []):
            if not row["ok"]:
                c.add(f"negotiation.{row['id']}", False, row.get("detail"))
        if rep.get("per_n"):
            n5 = next(r for r in rep["per_n"] if r["n"] == 5)
            c.add("negotiation.info.n5", True, None)
            print(f"  N=5 합의안: {', '.join(n5['consensus'])} · 만족도 {n5['satisfaction']} · 1곳 교체 {n5['swaps']}가지 검산")
        parity = subprocess.run(["node", str(REPO / "scripts" / "test_engine_parity.mjs")], capture_output=True, text=True, cwd=REPO)
        c.add("parity.still_passes", parity.returncode == 0, parity.stdout[-300:] if parity.returncode else None)
    else:
        c.add("negotiation.node_test_passed", True, "node 없음", skipped=True)

    print("정적 점검")
    rep = check_site.check(APP)
    c.add("static.site_check", rep["ok"], {k: rep[k][:3] for k in ("broken_references", "root_absolute_references", "legacy_route_strings", "forbidden_files") if rep[k]})
    leaked = []
    for p in REPO.rglob("*"):
        if not p.is_file() or p.suffix in {".png", ".glb", ".zip", ".jpg", ".woff2"} or any(part in {".git", ".cache", "node_modules", "legacy_sim", "step4_5_engine", "gangseo_base_inputs", "_analysis"} for part in p.relative_to(REPO).parts):
            continue
        try:
            if KEY_PATTERN.search(p.read_text(encoding="utf-8", errors="ignore")):
                leaked.append(p.relative_to(REPO).as_posix())
        except OSError:
            pass
    c.add("static.no_api_key_in_repository", not leaked, leaked[:5])
    own = "\n".join(p.read_text(encoding="utf-8") for p in sorted((APP / "js").rglob("*.js")))
    c.add("static.key_never_persisted", not re.search(r"localStorage|sessionStorage|document\.cookie|indexedDB", own))
    c.add("static.llm_modules_separate_per_provider", (APP / "js/llm/anthropic.js").exists() and (APP / "js/llm/openai.js").exists()
          and "openai" not in (APP / "js/llm/anthropic.js").read_text(encoding="utf-8").lower() and "anthropic" not in (APP / "js/llm/openai.js").read_text(encoding="utf-8").lower())
    c.add("static.sdk_bundle_vendored_with_license", (APP / "vendor/anthropic/anthropic-sdk.mjs").exists() and (APP / "vendor/anthropic/LICENSE").exists())

    print("브라우저 점검")
    default = json.loads((APP / "data" / "app-config.json").read_text(encoding="utf-8"))["default_district"]
    with LocalServer("/bike-station-sim/") as srv:
        result = run_browser_checks(srv.url, "phase3", timeout=900, only="flow,llm", districts=default)
    add_browser_result(c, "browser", result)
    return c.finish("phase3_verification.json")


if __name__ == "__main__":
    sys.exit(main())
