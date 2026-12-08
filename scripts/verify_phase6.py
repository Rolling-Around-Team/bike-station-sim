#!/usr/bin/env python3
"""Phase 6 검증: 팀원 합류용 도구(원클릭 변환, PR 자동 검증, 협업 가이드).

    python scripts/verify_phase6.py

확인하는 것
- 원클릭 변환 도구가 강서구 입력으로 기존 결과를 그대로 다시 만드는지(scripts/test_district_pack.py)
- 새 자치구를 실제로 한 번 만들어 본다: 작업 폴더 → 한 줄 실행 → 표준 자료·설정·검사 → 브라우저에서 탭이 동작 → 흔적 없이 정리
- 입력을 고치고 변환을 다시 돌리지 않으면 대조 검사가 잡아내는지
- PR 자동 검증 워크플로의 구성, 브랜치 이름에서 자치구를 읽는 규칙, 좌표 오류 검출
- 협업 가이드가 다섯 단계의 명령과 입력 파일의 모든 열을 설명하는지, 견본 파일이 실제로 읽히는지
"""
from __future__ import annotations

import csv
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import _district_lib as lib  # noqa: E402
import validate_district_data as validator  # noqa: E402
from _verify_common import REPO, Checks, LocalServer, add_browser_result, run_browser_checks  # noqa: E402
from district_pack import candidates as cand  # noqa: E402
from district_pack import inputs as inp  # noqa: E402

PY = sys.executable
BUILD = str(REPO / "scripts" / "build_district_pack.py")
EXAMPLE = REPO / "workspaces" / "gangseo" / "inputs"
TEMPLATE = REPO / "workspaces" / "_template" / "inputs"
E2E_ID, E2E_NAME = "zz_e2e", "시험구"


def run(cmd: list[str], env: dict | None = None) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, capture_output=True, text=True, cwd=REPO, env={**os.environ, **(env or {})})


def pack_tool(c: Checks) -> None:
    print("원클릭 변환 도구")
    proc = run([PY, str(REPO / "scripts" / "test_district_pack.py")])
    rep = json.loads((REPO / "reports" / "district_pack_test.json").read_text(encoding="utf-8"))
    c.add("pack.gangseo_inputs_reproduce_existing_results", proc.returncode == 0 and rep["passed"], [x["id"] for x in rep["checks"] if not x["ok"]][:6] or None)
    diffs = {x["id"]: x["detail"] for x in rep["checks"] if x["id"].startswith("info.") and "max_abs_diff" in x["id"]}
    c.rows.append({"id": "pack.info.max_abs_diff", "ok": True, "skipped": False, "detail": diffs})
    c.add("pack.uses_only_standard_library", not any(re.search(r"^\s*(import|from)\s+(numpy|pandas|scipy)\b", (REPO / "scripts" / p).read_text(encoding="utf-8"), re.M)
                                                    for p in ("build_district_pack.py", "district_pack/model.py", "district_pack/inputs.py", "district_pack/candidates.py")))
    ref = REPO / "scripts" / "district_pack" / "reference"
    c.add("pack.reference_tables_shipped", all((ref / f).exists() for f in ("empirical_reference_tables.json", "travel_time_policy.json", "occupation_seed.json", "district_profiles.json")))
    index = lib.boundary_index()
    row, geo = lib.find_boundary("마포구")
    c.add("pack.seoul_25_boundaries_reachable_by_name", len(index) == 25 and row is not None and bool(cand.polygons_of(geo)) and "LEGACY_NATIONWIDE" in (REPO / "scripts" / "_district_lib.py").read_text(encoding="utf-8"), {"count": len(index)})


def template_and_guide(c: Checks) -> None:
    print("견본 파일과 협업 가이드")
    guide = (REPO / "TEAM_DISTRICT_GUIDE.md").read_text(encoding="utf-8")
    need = ["weekday_scenarios.csv", "poi.csv", "residents.csv", "district_profile.json", "labels/occupation_mapping.csv"]
    c.add("template.files_exist", all((TEMPLATE / f).exists() for f in need), [f for f in need if not (TEMPLATE / f).exists()])
    try:
        residents, notes = inp.derive_residents(inp.read_csv(TEMPLATE / "weekday_scenarios.csv"), inp.load_resident_extras(TEMPLATE / "residents.csv"), "tmpl",
                                                inp.load_occupation_overrides(TEMPLATE / "labels" / "occupation_mapping.csv"), cand.haversine_m)
        poi, unknown, _ = inp.load_poi(TEMPLATE / "poi.csv")
        ok = len(residents) >= 3 and not unknown and {p["category"] for p in poi} == {inp.CAT_SUBWAY, inp.CAT_BUS, inp.CAT_SHOP, inp.CAT_OFFICE, inp.CAT_SCHOOL, inp.CAT_PARK, inp.CAT_STATION} \
            and {r["model_type"] for r in residents} == {"neighborhood", "access"}
        c.add("template.sample_rows_parse_and_cover_every_category", ok, {"residents": len(residents), "unknown": unknown})
    except inp.InputError as error:
        c.add("template.sample_rows_parse_and_cover_every_category", False, str(error))
    for name in ("weekday_scenarios.csv", "poi.csv", "residents.csv"):
        with open(TEMPLATE / name, encoding="utf-8-sig", newline="") as f:
            header = next(csv.reader(f))
        missing = [col for col in header if f"`{col}`" not in guide]
        c.add(f"guide.explains_every_column_of_{name}", not missing, missing)
    profile_keys = [k for k in json.loads((TEMPLATE / "district_profile.json").read_text(encoding="utf-8")) if not k.startswith("_")]
    c.add("guide.explains_every_profile_field", all(f"`{k}`" in guide for k in profile_keys), [k for k in profile_keys if f"`{k}`" not in guide])
    c.add("guide.lists_allowed_values", all(v in guide for v in inp.ALL_MODES) and all(v in guide for v in (inp.CAT_SUBWAY, inp.CAT_BUS, inp.CAT_SHOP, inp.CAT_OFFICE, inp.CAT_SCHOOL, inp.CAT_PARK, inp.CAT_STATION))
          and all(v in guide for v in inp.EDUCATION_DQ1) and all(v in guide for v in inp.GROUP4_OF_DQ3))
    steps = ["git clone", "git checkout -b feat/", "build_district_pack.py --district yangcheon --name 양천구 --init", "python scripts/build_district_pack.py --district yangcheon\n",
             "python scripts/serve.py", "git add workspaces/yangcheon app/data/districts/yangcheon app/data/app-config.json", "git commit -m", "git push -u origin feat/yangcheon", "Compare & pull request"]
    c.add("guide.five_steps_with_copy_paste_commands", all(s in guide for s in steps) and all(f"## {n}단계" in guide for n in range(1, 6)), [s for s in steps if s not in guide])
    # 가이드의 명령 블록은 한 블록에 한 명령(복사해서 그대로 칠 수 있게). git 설정 두 줄, clone+cd, 브랜치+작업 폴더 블록만 예외다.
    blocks = re.findall(r"```bash\n(.*?)```", guide, re.S)
    multi = [b.strip().splitlines() for b in blocks if len(b.strip().splitlines()) > 2]
    c.add("guide.command_blocks_are_short", not multi, multi[:2])


def workflow(c: Checks) -> None:
    print("PR 자동 검증 워크플로")
    path = REPO / ".github" / "workflows" / "validate-pr.yml"
    text = path.read_text(encoding="utf-8") if path.exists() else ""
    need = ["pull_request", "branches: [main]", "contents: read", 'validate_district_data.py --branch "$BRANCH" --github', "BRANCH: ${{ github.head_ref }}", "actions/checkout@", "actions/setup-python@", "actions/setup-node@",
            "scripts/check_site.py", "scripts/check_pack_reproducible.py", "scripts/check_pr_scope.py", "scripts/test_world_day.mjs", "scripts/test_pins_review.mjs"]
    c.add("workflow.validate_pr_has_required_parts", bool(text) and all(x in text for x in need), [x for x in need if x not in text])
    run_lines = [line for line in text.splitlines() if line.strip().startswith("run:")]
    c.add("workflow.branch_name_never_interpolated_into_commands", bool(run_lines) and not any("${{" in line for line in run_lines), [line.strip() for line in run_lines if "${{" in line])
    c.add("workflow.no_write_permissions", "write" not in text.split("jobs:")[0])
    try:
        import yaml  # type: ignore
        parsed = yaml.safe_load(text)
        on = parsed.get(True) or parsed.get("on")
        c.add("workflow.valid_yaml_on_pull_request", isinstance(parsed, dict) and "pull_request" in on and "validate" in parsed.get("jobs", {}))
    except ImportError:
        c.add("workflow.valid_yaml_on_pull_request", True, "PyYAML 없음", skipped=True)
    for script in sorted(set(re.findall(r"run: (?:python|node) (scripts/\S+)", text))):
        c.add(f"workflow.script_exists.{Path(script).name}", (REPO / script).exists())
    deploy = (REPO / ".github" / "workflows" / "deploy-pages.yml").read_text(encoding="utf-8")
    c.add("workflow.deploy_also_runs_new_tests", all(x in deploy for x in ("scripts/test_world_day.mjs", "scripts/test_district_pack.py", "scripts/test_pins_review.mjs")))

    # 브랜치 이름에서 자치구를 읽는 규칙
    with tempfile.TemporaryDirectory() as tmp:
        summary = Path(tmp) / "summary.md"
        ok = run([PY, str(REPO / "scripts" / "validate_district_data.py"), "--branch", "feat/yangcheon", "--github"], {"GITHUB_STEP_SUMMARY": str(summary)})
        rep = json.loads((REPO / "reports" / "district_validation.json").read_text(encoding="utf-8"))
        text_summary = summary.read_text(encoding="utf-8") if summary.exists() else ""
        c.add("validator.branch_feat_id_checks_only_that_district", ok.returncode == 0 and [d["id"] for d in rep["districts"]] == ["yangcheon"], [d["id"] for d in rep["districts"]])
        c.add("validator.writes_korean_step_summary", "자치구 자료 검사: 통과" in text_summary and "양천구" in text_summary and "| 자치구 |" in text_summary, text_summary[:200])
        bad = run([PY, str(REPO / "scripts" / "validate_district_data.py"), "--branch", "feat/zz_not_registered", "--github"])
        c.add("validator.unregistered_branch_district_fails_with_hint", bad.returncode != 0 and "::error" in bad.stdout and "build_district_pack.py --district zz_not_registered" in bad.stdout, bad.stdout[-300:])
        other = run([PY, str(REPO / "scripts" / "validate_district_data.py"), "--branch", "fix/typo"])
        rep = json.loads((REPO / "reports" / "district_validation.json").read_text(encoding="utf-8"))
        c.add("validator.other_branch_names_check_everything", other.returncode == 0 and len(rep["districts"]) == len(lib.load_config()["districts"]))

    # 좌표 오류: 대여소가 통째로 다른 곳에 찍힌 경우, 위도·경도가 뒤바뀐 경우
    source = lib.DISTRICTS / "yangcheon"
    status = lib.read_json(source / "precomputed_summary.json").get("status", "sample")        # 견본이든 실제 자료든 그 자료의 상태 그대로 검사한다
    real_root = validator.DISTRICTS
    with tempfile.TemporaryDirectory() as tmp:
        validator.DISTRICTS = Path(tmp)
        try:
            for case, mutate, expect in (
                ("stations_in_another_district", lambda s: s.update(lon=s["lon"] + 0.3), "경계 밖"),
                ("station_lat_lon_swapped", lambda s: s.update(lon=s["lat"], lat=s["lon"]), "좌표가 잘못됐다"),
            ):
                folder = Path(tmp) / case
                shutil.copytree(source, folder)
                data = lib.read_json(folder / "existing_stations.json")
                for s in data["stations"]:
                    mutate(s)
                lib.write_json(folder / "existing_stations.json", data)
                rep = validator.check_district({"id": case, "name": "시험", "status": status}, run_engine=False)
                c.add(f"validator.catches.{case}", any(expect in e for e in rep.errors), rep.errors[:2])
            folder = Path(tmp) / "missing_residents"
            shutil.copytree(source, folder)
            (folder / "residents.json").unlink()
            rep = validator.check_district({"id": "missing_residents", "name": "시험", "status": status}, run_engine=False)
            c.add("validator.catches.missing_file", any("residents.json" in e and "없다" in e for e in rep.errors), rep.errors[:2])
        finally:
            validator.DISTRICTS = real_root
    run([PY, str(REPO / "scripts" / "validate_district_data.py")])        # 보고서를 정상 상태로 되돌린다


def end_to_end(c: Checks) -> None:
    """새 자치구를 실제 위치에 만들어 보고 지운다. 끝나면 설정과 폴더가 처음과 같아야 한다."""
    print("새 자치구 만들기(처음부터 끝까지)")
    config_before = lib.CONFIG.read_text(encoding="utf-8")
    work, data = REPO / "workspaces" / E2E_ID, lib.DISTRICTS / E2E_ID
    result = None
    try:
        for p in (work, data):
            shutil.rmtree(p, ignore_errors=True)
        init = run([PY, BUILD, "--district", E2E_ID, "--name", E2E_NAME, "--init"])
        c.add("e2e.init_creates_workspace_with_templates", init.returncode == 0 and (work / "inputs" / "weekday_scenarios.csv").exists() and json.loads((work / "inputs" / "district_profile.json").read_text(encoding="utf-8"))["district_name"] == E2E_NAME, init.stdout[-300:])
        placeholder = run([PY, BUILD, "--district", E2E_ID])
        c.add("e2e.template_placeholders_are_rejected_with_reason", placeholder.returncode == 2 and "만 13세 이상 인구" in placeholder.stdout and not data.exists(), placeholder.stdout[-200:])
        # 견본을 자기 구 파일로 바꿔 넣는다(여기서는 강서구 예시 입력을 '시험구'라는 이름으로 넣는다)
        shutil.rmtree(work / "inputs")
        shutil.copytree(EXAMPLE, work / "inputs")
        profile = json.loads((work / "inputs" / "district_profile.json").read_text(encoding="utf-8"))
        profile["district_name"] = E2E_NAME
        (work / "inputs" / "district_profile.json").write_text(json.dumps(profile, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        # 다른 구의 주민 자료에는 12세가 있다. 한 명을 12세로 바꿔, 받아들이되 계산에서 빼는 길까지 화면으로 확인한다
        scen = work / "inputs" / "weekday_scenarios.csv"
        with open(scen, encoding="utf-8-sig", newline="") as f:
            rows = list(csv.DictReader(f))
        rows[0]["age"] = "12"
        with open(scen, "w", encoding="utf-8-sig", newline="") as f:
            w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
            w.writeheader()
            w.writerows(rows)
        built = run([PY, BUILD, "--district", E2E_ID])
        files = sorted(p.name for p in data.iterdir()) if data.exists() else []
        c.add("e2e.one_command_builds_standard_files", built.returncode == 0 and all(f in files for f in lib.STANDARD_FILES) and "완료" in built.stdout, (built.stdout + built.stderr)[-400:])
        c.add("e2e.all_four_stages_reported", all(mark in built.stdout for mark in ("① 사각지대 후보지", "② 4편 모형", "③ 표준 자료", "④ 무결성 검사")) and "자료 검사: 통과" in built.stdout)
        c.add("e2e.under13_resident_accepted_and_reported", "만 13세 미만 주민 1명" in built.stdout, built.stdout[-400:])
        entry = next((d for d in lib.load_config()["districts"] if d["id"] == E2E_ID), None)
        c.add("e2e.tab_registered_as_ready_2d_district", entry is not None and entry["name"] == E2E_NAME and entry["status"] == "ready" and entry["world3d"] is False and "summary" not in entry, entry)
        c.add("e2e.report_and_filter_table_written", (work / "build_report.json").exists() and (work / "candidate_filter.csv").exists()
              and json.loads((work / "build_report.json").read_text(encoding="utf-8"))["candidate_filter"]["final_candidates"] == 307)
        if shutil.which("node"):
            c.add("e2e.engine_ran_in_validation", "엔진: 통과" in built.stdout, built.stdout[-300:])
        strict = run([PY, str(REPO / "scripts" / "validate_district_data.py"), E2E_ID, "--strict"])
        c.add("e2e.passes_strict_validation", strict.returncode == 0, strict.stdout[-300:])
        same = run([PY, str(REPO / "scripts" / "check_pack_reproducible.py"), E2E_ID])
        c.add("e2e.committed_output_matches_inputs", same.returncode == 0 and "같다" in same.stdout, same.stdout[-200:])

        # 브라우저: 새 탭이 강서구와 같은 화면으로 동작한다(넓은 화면과 휴대폰에서 전체 흐름, 만 13세 미만 주민 안내까지)
        print("브라우저 점검")
        with LocalServer("/") as srv:
            result = run_browser_checks(srv.url, "phase6", timeout=900, only="flow,parity", districts=E2E_ID)

        # 입력만 고치고 변환을 다시 돌리지 않으면 대조 검사가 잡는다
        path = work / "inputs" / "weekday_scenarios.csv"
        with open(path, encoding="utf-8-sig", newline="") as f:
            rows = list(csv.DictReader(f))
        rows[0]["departure_time"] = "06:05"
        with open(path, "w", encoding="utf-8-sig", newline="") as f:
            w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
            w.writeheader()
            w.writerows(rows)
        drift = run([PY, str(REPO / "scripts" / "check_pack_reproducible.py"), E2E_ID, "--github"])
        c.add("e2e.stale_output_after_input_edit_is_detected", drift.returncode == 1 and "::error" in drift.stdout and "build_district_pack.py --district" in drift.stdout, drift.stdout[-300:])
    finally:
        for p in (work, data):
            shutil.rmtree(p, ignore_errors=True)
        lib.CONFIG.write_text(config_before, encoding="utf-8")
    add_browser_result(c, "browser", result)
    if result is not None:
        ids = [x["id"] for x in result["checks"]]
        c.add("browser.pack_built_district_was_opened", any(i.startswith(f"d.{E2E_ID}.") for i in ids) and any(i.startswith(f"m.{E2E_ID}.") for i in ids), ids[:4])
        c.add("browser.under13_resident_explained_on_map", any(i.endswith(f"{E2E_ID}.under13_resident_on_map_with_plain_explanation") for i in ids), [i for i in ids if "under13" in i])
    c.add("e2e.leaves_no_residue", not work.exists() and not data.exists() and lib.CONFIG.read_text(encoding="utf-8") == config_before)
    run([PY, str(REPO / "scripts" / "validate_district_data.py")])


def main() -> int:
    c = Checks("Phase 6 검증")
    pack_tool(c)
    template_and_guide(c)
    workflow(c)
    end_to_end(c)
    return c.finish("phase6_verification.json")


if __name__ == "__main__":
    sys.exit(main())
