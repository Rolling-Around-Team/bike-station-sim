#!/usr/bin/env python3
"""Phase 1 검증: 레거시 평탄화·경량화와 정적 호환.

    python scripts/verify_phase1.py

확인하는 것
- 정적 점검: 깨진 참조, 루트 절대경로, 레거시 경로 문자열, 금지 파일(Pyodide·파이썬 엔진 등), 용량
- 추출 기록(reports/legacy_extraction.json)과 실제 파일의 일치(해시)
- 제거 대상(검사·장식 모듈, 레거시 화면 껍데기)이 배포 폴더에 없는지
- 브라우저: 사이트 루트와 하위 경로 두 조건에서 첫 화면(2D 지도, 3D는 누르기 전에는 받지 않음), 3D 전환, WebGL2가 안 되는 기기,
  화면 크기별 배치(휴대폰은 2D 지도만). 화면 전수 점검(scripts/browser_check.cjs)의 first · 3d · sizes 구간을 돌린다
  (node와 playwright가 없으면 브라우저 항목은 건너뛴다)
"""
from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_site  # noqa: E402
from _verify_common import APP, REPO, Checks, LocalServer, add_browser_result, run_browser_checks  # noqa: E402

LEGACY_SHELL_FILES = ["app.research-v1.js", "app.observation-v2.js", "asset-map.js", "research-validation-v1.html", "styles.css",
                      "research-v1.css", "research-worker-v1.js", "worker.js", "coupled-worker.js", "portal-worker.js",
                      "experiment-workspace.research-v1.js", "scenario-library.js", "performance-measure-research-v1.js",
                      "frame-delivery-diagnostic-v1.js", "render-path-diagnostic-v1.js", "short-pipeline-diagnostic-v1.js",
                      "register-building-inspection-v1.js", "display-quality-control.js"]
REMOVED_UI_WORDS = ["스페이스K", "코오롱", "건축물대장", "옥상", "성능 확인", "프레임 전달", "렌더 경로", "외관 검사"]


def main() -> int:
    c = Checks("Phase 1 검증")
    print("정적 점검")
    rep = check_site.check(APP)
    c.add("static.broken_references", not rep["broken_references"], rep["broken_references"][:10])
    c.add("static.root_absolute_references", not rep["root_absolute_references"], rep["root_absolute_references"][:10])
    c.add("static.legacy_route_strings", not rep["legacy_route_strings"], rep["legacy_route_strings"][:10])
    c.add("static.forbidden_files", not rep["forbidden_files"], rep["forbidden_files"][:10])
    c.add("static.no_file_over_limit", not rep["files_over_limit"], rep["files_over_limit"])
    c.add("static.single_entry_html", sorted(p.name for p in APP.rglob("*.html")) == ["index.html"],
          sorted(p.relative_to(APP).as_posix() for p in APP.rglob("*.html")))
    c.add("static.no_gz_or_zip", not [p for p in APP.rglob("*") if p.suffix.lower() in (".gz", ".zip", ".wasm")],
          [p.relative_to(APP).as_posix() for p in APP.rglob("*") if p.suffix.lower() in (".gz", ".zip", ".wasm")][:5])

    print("추출 기록")
    man_path = REPO / "reports" / "legacy_extraction.json"
    if c.add("extract.manifest_exists", man_path.is_file()):
        man = json.loads(man_path.read_text(encoding="utf-8"))
        bad = [f["path"] for f in man["files"] if not (APP / f["path"]).is_file()
               or hashlib.sha256((APP / f["path"]).read_bytes()).hexdigest() != f["sha256"]]
        c.add("extract.files_match_manifest", not bad, bad[:8])
        listed = {f["path"] for f in man["files"]}
        # 레거시에서 꺼낸 폴더에는 추출 기록에 있는 파일만 있어야 한다. vendor/anthropic 은 레거시와 무관한 공식 SDK 묶음(Phase 3)이라 따로 본다.
        # assets/qr-site.svg 는 화면의 「QR 시연」 창에 쓰는 그림이다(scripts/make_qr.py --app 이 만든다. Phase 4가 배포 주소와 맞는지 본다).
        stray = sorted(p.relative_to(APP).as_posix() for d in ("world3d", "vendor", "assets", "data/world", "licenses")
                       for p in (APP / d).rglob("*") if p.is_file() and p.relative_to(APP).as_posix() not in listed
                       and not p.relative_to(APP).as_posix().startswith("vendor/anthropic/") and p.relative_to(APP).as_posix() != "assets/qr-site.svg")
        c.add("extract.no_unlisted_files", not stray, stray[:8])
        sdk = sorted(p.name for p in (APP / "vendor" / "anthropic").glob("*")) if (APP / "vendor" / "anthropic").is_dir() else []
        c.add("extract.sdk_vendor_folder_is_exact", sdk in ([], ["LICENSE", "README.md", "anthropic-sdk.mjs"]), sdk)
        present = [m for m in man["removed_modules"] if (APP / "world3d" / m).exists()]
        c.add("extract.removed_modules_absent", not present, present)
        shell = [f for f in LEGACY_SHELL_FILES if list(APP.rglob(f))]
        c.add("extract.legacy_shell_absent", not shell, shell)
        legacy = REPO / "legacy_sim" / "dist"
        if legacy.is_dir():
            total = sum(p.stat().st_size for p in legacy.rglob("*") if p.is_file())
            c.rows.append({"id": "extract.info.size_reduction", "ok": True, "skipped": False,
                           "detail": {"legacy_dist_mb": round(total / 1e6, 1), "app_mb": rep["total_mb"],
                                      "ratio_pct": round(100 * rep["total_mb"] * 1e6 / total, 1)}})
            print(f"  용량: 레거시 dist {total / 1e6:.1f} MB → app {rep['total_mb']} MB ({100 * rep['total_mb'] * 1e6 / total:.1f}%)")

    print("제거한 UI")
    own = [APP / "index.html", *sorted((APP / "js").rglob("*.js")), *sorted((APP / "css").rglob("*.css"))]
    hits = []
    for p in own:
        text = p.read_text(encoding="utf-8")
        hits += [f"{p.relative_to(APP).as_posix()}: {w}" for w in REMOVED_UI_WORDS if w in text]
    c.add("ui.no_removed_ui_text_in_shell", not hits, hits)
    c.add("ui.no_pyodide_reference", not [p for p in own if "pyodide" in p.read_text(encoding="utf-8").lower()])

    print("브라우저 점검")
    for label, base in (("root", "/"), ("subpath", "/bike-station-sim/")):
        with LocalServer(base) as srv:
            result = run_browser_checks(srv.url, f"phase1_{label}", timeout=900, only="first,3d,sizes")
        add_browser_result(c, f"browser.{label}", result)
    return c.finish("phase1_verification.json")


if __name__ == "__main__":
    sys.exit(main())
