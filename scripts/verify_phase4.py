#!/usr/bin/env python3
"""Phase 4 검증: 4개 자치구 구조, 팀원용 도구, GitHub Pages 배포 구성.

    python scripts/verify_phase4.py

확인하는 것
- 설정에 자치구 4곳이 있고 표준 파일이 상태에 맞게 들어 있는지
- 자료 검사 도구가 정상 자료는 통과시키고 고의로 망가뜨린 자료는 잡아내는지
- CSV 변환 도구가 견본 CSV를 표준 파일로 바꾸고 그 결과가 검사를 통과하는지
- 서울 자치구 경계 원본과 출처 표기, 배포 워크플로, QR 생성, 문서가 가리키는 파일이 실제로 있는지
- 브라우저: 등록된 자치구 모두(견본 포함)를 넓은 화면과 휴대폰 화면에서 처음부터 끝까지, 주소 인자, 모형·기준 창과 QR 창.
  화면 전수 점검(scripts/browser_check.cjs)의 flow · url · dialogs 구간을 돌린다
"""
from __future__ import annotations

import copy
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import _district_lib as lib  # noqa: E402
import validate_district_data as validator  # noqa: E402
from _verify_common import APP, REPO, Checks, LocalServer, add_browser_result, run_browser_checks  # noqa: E402


def broken_copies(c: Checks) -> None:
    """정상 자료를 임시 폴더에 복사해 한 가지씩 망가뜨리고, 검사 도구가 오류로 잡는지 본다."""
    cases = {
        "wrong_nearest_distance": lambda d: d["residents.json"]["residents"][0].__setitem__("h0", d["residents.json"]["residents"][0]["h0"] + 40),
        "duplicate_candidate_id": lambda d: d["candidates.json"]["candidates"][1].__setitem__("id", d["candidates.json"]["candidates"][0]["id"]),
        "utility_wrong_length": lambda d: d["residents.json"]["residents"][0].__setitem__("U", d["residents.json"]["residents"][0]["U"][:6]),
        "personal_name_column": lambda d: d["residents.json"]["residents"][0].__setitem__("name", "홍길동"),
        "lat_lon_swapped": lambda d: d["existing_stations.json"]["stations"][0].update(lon=d["existing_stations.json"]["stations"][0]["lat"], lat=d["existing_stations.json"]["stations"][0]["lon"]),
        "strategy_with_unknown_site": lambda d: d["precomputed_summary.json"].__setitem__("strategies", {"A": {"3": ["no-such-site"]}}),
        "positive_time_coefficient": lambda d: d["residents.json"]["model"]["beta_time_per_min"].__setitem__("access", 0.2),
        "missing_file": None,
    }
    source = lib.DISTRICTS / "yangcheon"
    original = {name: lib.read_json(source / name) for name in lib.STANDARD_FILES}
    status = original["precomputed_summary.json"].get("status", "sample")        # 견본이든 실제 자료든 그 자료의 상태 그대로 검사한다
    real_root = validator.DISTRICTS
    with tempfile.TemporaryDirectory() as tmp:
        validator.DISTRICTS = Path(tmp)
        try:
            for case, mutate in cases.items():
                data = copy.deepcopy(original)
                if mutate:
                    mutate(data)
                folder = Path(tmp) / "broken"
                shutil.rmtree(folder, ignore_errors=True)
                for name, obj in data.items():
                    if case == "missing_file" and name == "candidates.json":
                        continue
                    lib.write_json(folder / name, obj)
                rep = validator.check_district({"id": "broken", "name": "시험", "status": status}, run_engine=False)
                c.add(f"validator.catches.{case}", bool(rep.errors), rep.errors[:1] or "오류를 잡지 못했다")
            # 손대지 않은 복사본은 통과해야 한다
            folder = Path(tmp) / "clean"
            for name, obj in original.items():
                lib.write_json(folder / name, obj)
            rep = validator.check_district({"id": "clean", "name": "시험", "status": status}, run_engine=False)
            c.add("validator.passes_untouched_copy", not rep.errors, rep.errors[:2])
        finally:
            validator.DISTRICTS = real_root


def converter_round_trip(c: Checks) -> None:
    """견본 CSV → 표준 파일 → 검사 통과. 끝나면 만든 폴더와 설정 줄을 지운다."""
    test_id = "zz_csv_roundtrip"
    config_before = lib.CONFIG.read_text(encoding="utf-8")
    t = REPO / "templates" / "district_csv"
    try:
        proc = subprocess.run([sys.executable, str(REPO / "scripts" / "make_district_from_csv.py"), "--id", test_id, "--name", "마포구", "--residents", str(t / "residents.csv"),
                               "--stations", str(t / "stations.csv"), "--candidates", str(t / "candidates.csv"), "--population-13plus", "330000"], capture_output=True, text=True, cwd=REPO)
        made = all((lib.DISTRICTS / test_id / f).exists() for f in lib.STANDARD_FILES)
        c.add("converter.csv_to_standard_files", proc.returncode == 0 and made, (proc.stdout + proc.stderr)[-300:] if proc.returncode else None)
        if made:
            rep = validator.check_district({"id": test_id, "name": "마포구", "status": "ready"}, run_engine=bool(shutil.which("node")))
            c.add("converter.output_passes_validation_and_engine", not rep.errors, rep.errors[:2] or rep.facts.get("engine"))
            r = lib.read_json(lib.DISTRICTS / test_id / "residents.json")["residents"]
            c.add("converter.fixed_mode_resident_kept_out_of_model", r[2]["model"] is False and r[0]["model"] is True and r[0]["U"][3] is not None and r[1]["U"][3] is None, [x["model"] for x in r])
    finally:
        shutil.rmtree(lib.DISTRICTS / test_id, ignore_errors=True)
        lib.CONFIG.write_text(config_before, encoding="utf-8")
    c.add("converter.leaves_no_residue", not (lib.DISTRICTS / test_id).exists() and lib.CONFIG.read_text(encoding="utf-8") == config_before)


def main() -> int:
    c = Checks("Phase 4 검증")
    print("자치구 구조")
    config = lib.load_config()
    districts = config.get("districts", [])
    c.add("config.four_districts", len(districts) == 4, [d.get("name") for d in districts])
    c.add("config.first_is_gangseo_ready", bool(districts) and districts[0]["id"] == "gangseo" and districts[0]["status"] == "ready" and config.get("default_district") == "gangseo")
    c.add("config.statuses_are_valid", bool(districts) and all(d.get("status") in ("ready", "sample", "pending") for d in districts), [d.get("status") for d in districts])
    for d in districts:
        folder = lib.DISTRICTS / d["id"]
        need = lib.STANDARD_FILES if d["status"] in ("ready", "sample") else ["boundary.geojson"]
        missing = [f for f in need if not (folder / f).exists()]
        c.add(f"files.{d['id']}.standard_files_for_{d['status']}", not missing, missing)
    stray = sorted(p.name for p in lib.DISTRICTS.iterdir() if p.is_dir() and p.name not in {d["id"] for d in districts})
    c.add("files.no_unregistered_district_folders", not stray, stray)

    print("자료 검사 도구")
    proc = subprocess.run([sys.executable, str(REPO / "scripts" / "validate_district_data.py")], capture_output=True, text=True, cwd=REPO)
    rep = json.loads((REPO / "reports" / "district_validation.json").read_text(encoding="utf-8"))
    c.add("validator.all_registered_districts_pass", proc.returncode == 0 and rep["passed"], proc.stdout[-400:] if proc.returncode else {d["id"]: d["facts"].get("engine", "-") for d in rep["districts"]})
    broken_copies(c)
    converter_round_trip(c)
    proc = subprocess.run([sys.executable, str(REPO / "scripts" / "validate_district_data.py"), "no_such_district"], capture_output=True, text=True, cwd=REPO)
    c.add("validator.unknown_district_fails", proc.returncode != 0)
    subprocess.run([sys.executable, str(REPO / "scripts" / "validate_district_data.py")], capture_output=True, text=True, cwd=REPO)   # 보고서를 정상 상태로 되돌린다

    print("경계 원본, 배포 구성, 문서")
    index = lib.boundary_index()
    c.add("boundaries.seoul_25_with_license", len(index) == 25 and all((lib.BOUNDARY_SOURCE / f"kr-{d['code']}.geojson").exists() for d in index) and (lib.BOUNDARY_SOURCE / "LICENSE-DATA.txt").exists(), {"count": len(index)})
    # 출처 표기는 ⓘ 모형·기준 창의 「자료와 한계」에 있다
    attribution = (APP / "js" / "ui" / "info-modal.js").read_text(encoding="utf-8")
    c.add("boundaries.attribution_on_page", "SGIS" in attribution and "admdongkor" in attribution)
    wf_path = REPO / ".github" / "workflows" / "deploy-pages.yml"
    wf = wf_path.read_text(encoding="utf-8") if wf_path.exists() else ""
    need = ["pages: write", "id-token: write", "actions/upload-pages-artifact", "path: app", "actions/deploy-pages", "github-pages", "scripts/check_site.py", "scripts/validate_district_data.py",
            "scripts/test_engine_parity.mjs", "scripts/test_negotiation.mjs", "scripts/test_pins_review.mjs", "branches: [main]"]
    c.add("deploy.workflow_has_required_parts", bool(wf) and all(x in wf for x in need), [x for x in need if x not in wf])
    try:
        import yaml  # type: ignore
        parsed = yaml.safe_load(wf)
        c.add("deploy.workflow_is_valid_yaml", isinstance(parsed, dict) and {"check-and-build", "deploy"} <= set(parsed.get("jobs", {})) and parsed["jobs"]["deploy"].get("needs") == "check-and-build")
    except ImportError:
        c.add("deploy.workflow_is_valid_yaml", True, "PyYAML 없음", skipped=True)
    for script in re.findall(r"run: (?:python|node) (scripts/\S+)", wf):
        c.add(f"deploy.workflow_script_exists.{Path(script).name}", (REPO / script).exists())
    c.add("deploy.nojekyll_and_single_entry", (APP / ".nojekyll").exists() and (APP / "index.html").exists())

    with tempfile.TemporaryDirectory() as tmp:
        url = "https://example.github.io/bike-station-sim/"
        proc = subprocess.run([sys.executable, str(REPO / "scripts" / "make_qr.py"), url, "--district", "gangseo", "--tab", "agents", "--out", tmp], capture_output=True, text=True, cwd=REPO)
        png = Path(tmp) / "qr_gangseo.png"
        if proc.returncode == 3:
            c.add("qr.png_and_svg_created", True, "segno 없음(pip install segno)", skipped=True)
        else:
            c.add("qr.png_and_svg_created", proc.returncode == 0 and png.exists() and (Path(tmp) / "qr_gangseo.svg").exists(), proc.stdout[-200:])
            try:
                import cv2  # type: ignore
                value = cv2.QRCodeDetector().detectAndDecode(cv2.imread(str(png)))[0]
                c.add("qr.decodes_to_the_address", value == url + "?district=gangseo&tab=agents", value)
            except ImportError:
                c.add("qr.decodes_to_the_address", True, "QR 해독기(opencv) 없음", skipped=True)

    # 화면의 「QR 시연」 창에 쓰는 그림이 설정의 배포 주소와 맞는가
    proc = subprocess.run([sys.executable, str(REPO / "scripts" / "make_qr.py"), "--app", "--check"], capture_output=True, text=True, cwd=REPO)
    if proc.returncode == 3:
        c.add("qr.app_image_matches_site_url", True, "segno 없음(pip install segno)", skipped=True)
    else:
        c.add("qr.app_image_matches_site_url", proc.returncode == 0 and bool(config.get("site_url")), proc.stdout.strip()[-200:])

    # 문서가 가리키는 파일이 실제로 있는지
    for doc in ("README.md", "TEAM_DISTRICT_GUIDE.md"):
        path = REPO / doc
        if not c.add(f"docs.{doc}.exists", path.exists()):
            continue
        text = path.read_text(encoding="utf-8")
        refs = set(re.findall(r"(?<![\w/])((?:scripts|templates|app|data_sources|tests|\.github)/[\w./<>-]+)", text))
        missing = sorted(r for r in refs if "<" not in r and not (REPO / r.rstrip("/.")).exists())
        c.add(f"docs.{doc}.referenced_paths_exist", not missing, missing[:6])
    guide = (REPO / "TEAM_DISTRICT_GUIDE.md").read_text(encoding="utf-8") if (REPO / "TEAM_DISTRICT_GUIDE.md").exists() else ""
    header = (REPO / "templates" / "district_csv" / "residents.csv").read_text(encoding="utf-8").splitlines()[0].split(",")
    undocumented = [col for col in header if col not in guide and not re.match(r"^[pt]_", col)]
    c.add("docs.guide_explains_every_csv_column", not undocumented and "p_walk" in guide and "t_walk" in guide, undocumented)

    print("브라우저 점검")
    with LocalServer("/bike-station-sim/") as srv:
        result = run_browser_checks(srv.url, "phase4", timeout=1800, only="flow,url,dialogs")
    add_browser_result(c, "browser", result)
    return c.finish("phase4_verification.json")


if __name__ == "__main__":
    sys.exit(main())
