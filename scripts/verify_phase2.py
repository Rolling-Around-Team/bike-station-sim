#!/usr/bin/env python3
"""Phase 2 검증: 4·5편 모형·탄소 엔진의 JS 포팅과 설치 전후 비교 화면.

    python scripts/verify_phase2.py

확인하는 것
- Node 대조 시험: JS 엔진과 파이썬 기준 벡터(임의 대여소 집합 포함)가 1e-6 이내로 일치하는지, 부트스트랩 구간까지 일치하는지, 계산이 0.1초 안인지
- 배포 폴더에 임시 모형(choice_model.py), 2018년 배출계수(emissions.json), Pyodide가 없는지
- 브라우저: 기본 자치구에서 「입지 배치 · 효과」 탭의 목표 대여소 수 입력, 내 핀, 나머지 추천 카드 스위치, 핵심 숫자 4종과 95% 구간, 탄소 감축 5단계,
  산정 기준 바꾸기, 브라우저 안 계산값 대조. 화면 전수 점검(scripts/browser_check.cjs)의 flow · parity · dialogs 구간을 돌린다
"""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_site  # noqa: E402
from _verify_common import APP, REPO, Checks, LocalServer, add_browser_result, run_browser_checks  # noqa: E402


def main() -> int:
    c = Checks("Phase 2 검증")
    print("엔진 대조(Node)")
    if shutil.which("node"):
        proc = subprocess.run(["node", str(REPO / "scripts" / "test_engine_parity.mjs")], capture_output=True, text=True, cwd=REPO)
        rep_path = REPO / "reports" / "engine_parity.json"
        rep = json.loads(rep_path.read_text(encoding="utf-8")) if rep_path.exists() else {}
        c.add("parity.node_test_passed", proc.returncode == 0 and rep.get("passed"), proc.stdout[-400:] if proc.returncode else None)
        if rep:
            worst = max(g["max_rel_diff"] for g in rep["groups"].values())
            compared = sum(g["compared"] for g in rep["groups"].values())
            c.add("parity.max_relative_diff_within_1e-6", worst <= 1e-6, {"max_rel_diff": worst, "values_compared": compared, "cases": rep["cases"]})
            c.add("parity.bootstrap_interval_matches_python", rep["groups"]["bootstrap_interval"]["failed"] == 0, rep["groups"]["bootstrap_interval"])
            c.add("parity.distances_exact", rep["groups"]["post_nearest_m"]["max_abs_diff"] == 0 and rep["groups"]["asis_nearest_m(js_haversine)"]["max_abs_diff"] == 0)
            c.add("parity.evaluation_under_100ms", rep["timing_ms"]["under_100ms"], rep["timing_ms"])
            print(f"  대조 값 {compared:,}개, 최대 상대 오차 {worst:.2e}, 평가 1회 {rep['timing_ms']['evaluate_median_with_bootstrap']:.2f}ms")
    else:
        c.add("parity.node_test_passed", True, "node 없음", skipped=True)

    print("임시 모형·옛 자료 제거")
    names = [p.relative_to(APP).as_posix() for p in APP.rglob("*") if p.is_file()]
    for word in ("choice_model", "emissions.json", "pyodide", "engine_bundle", "sample.json", "research-worker"):
        hits = [n for n in names if word in n]
        c.add(f"legacy_engine.absent.{word}", not hits, hits[:5])
    own = [APP / "index.html", *sorted((APP / "js").rglob("*.js"))]
    text = "\n".join(p.read_text(encoding="utf-8") for p in own)
    c.add("engine.pure_es_modules_no_wasm", "WebAssembly" not in text and "importScripts" not in text)
    res = json.loads((APP / "data" / "districts" / "gangseo" / "residents.json").read_text(encoding="utf-8"))
    c.add("data.gangseo_wide_100_residents", len(res["residents"]) == 100 and res["model"]["access_weight"] == 1.84, {"n": len(res["residents"])})
    cand = json.loads((APP / "data" / "districts" / "gangseo" / "candidates.json").read_text(encoding="utf-8"))
    c.add("data.candidates_307", len(cand["candidates"]) == 307, {"n": len(cand["candidates"])})
    rep = check_site.check(APP)
    c.add("static.site_check", rep["ok"], {k: rep[k][:3] for k in ("broken_references", "root_absolute_references", "legacy_route_strings", "forbidden_files") if rep[k]})

    print("브라우저 점검")
    default = json.loads((APP / "data" / "app-config.json").read_text(encoding="utf-8"))["default_district"]
    with LocalServer("/bike-station-sim/") as srv:
        result = run_browser_checks(srv.url, "phase2", timeout=900, only="flow,parity,dialogs", districts=default)
    add_browser_result(c, "browser", result)
    return c.finish("phase2_verification.json")


if __name__ == "__main__":
    sys.exit(main())
