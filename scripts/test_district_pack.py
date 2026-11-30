#!/usr/bin/env python3
"""원클릭 변환 도구(scripts/build_district_pack.py)를 강서구 입력으로 돌려 기존 결과와 같은지 본다.

    python3 scripts/test_district_pack.py

확인하는 것
- 저장소의 강서구 예시 입력(workspaces/gangseo/inputs/)으로 만든 표준 자료가 app/data/districts/gangseo/ 와 일치하는지
  (주민 효용·확률, 가장 가까운 대여소, 후보지 307곳의 모든 항목, 기존 대여소, 경계, 전략 A·B·C의 입지 집합)
- 로컬에 1~3편 원본 폴더(gangseo_base_inputs/, step4_5_engine/labels/)가 있으면 원본 그대로 넣어도 같은지
- 선택 파일을 다 뺀 최소 입력으로도 만들어지고 검사를 통과하는지
- 잘못된 입력(위도·경도 뒤바뀜, 모르는 수단, 빠진 열)을 알아듣게 거절하는지
결과는 reports/district_pack_test.json 에 남는다.
"""
from __future__ import annotations

import csv
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
for _stream in (sys.stdout, sys.stderr):      # 윈도우 콘솔에서 표시 못 하는 글자가 있어도 멈추지 않게
    try:
        _stream.reconfigure(errors="replace")
    except (AttributeError, ValueError):
        pass
BUILD = REPO / "scripts" / "build_district_pack.py"
EXISTING = REPO / "app" / "data" / "districts" / "gangseo"
EXAMPLE = REPO / "workspaces" / "gangseo" / "inputs"
TOL = 1e-9
checks: list[dict] = []


def check(check_id: str, ok: bool, detail=None) -> bool:
    checks.append({"id": check_id, "ok": bool(ok), "detail": detail})
    print(f"{'통과' if ok else '실패'}  {check_id}" + ("" if ok or detail is None else f"  {json.dumps(detail, ensure_ascii=False)[:400]}"))
    return bool(ok)


def run(args: list[str]) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, str(BUILD), *args], capture_output=True, text=True, cwd=REPO)


def load(folder: Path, name: str):
    return json.loads((folder / name).read_text(encoding="utf-8"))


def compare(tag: str, made: Path) -> None:
    """만든 폴더와 기존 강서구 표준 자료를 항목별로 대조한다."""
    a, b = load(EXISTING, "residents.json"), load(made, "residents.json")
    check(f"{tag}.population_and_model_constants", a["population"] == b["population"] and {k: v for k, v in a["model"].items() if k != "utility_note"} == {k: v for k, v in b["model"].items() if k != "utility_note"},
          {"existing": a["population"], "made": b["population"]})
    worst = {"U": 0.0, "P": 0.0}
    field_diffs = []
    for x, y in zip(a["residents"], b["residents"]):
        for key in sorted(set(x) | set(y)):
            if key in ("U", "check_p_asis"):
                va, vb = x.get(key), y.get(key)
                if (va is None) != (vb is None):
                    field_diffs.append([x["id"], key, "한쪽만 없음"])
                    continue
                for p, q in zip(va or [], vb or []):
                    if (p is None) != (q is None):
                        field_diffs.append([x["id"], key, "선택 가능 여부가 다름"])
                    elif p is not None:
                        k = "U" if key == "U" else "P"
                        worst[k] = max(worst[k], abs(p - q))
            elif x.get(key) != y.get(key):
                field_diffs.append([x.get("id"), key, x.get(key), y.get(key)])
    check(f"{tag}.residents_same_order_and_fields", [r["id"] for r in a["residents"]] == [r["id"] for r in b["residents"]] and not field_diffs, field_diffs[:5])
    check(f"{tag}.utilities_and_probabilities_within_1e-9", worst["U"] <= TOL and worst["P"] <= TOL, worst)
    checks.append({"id": f"info.{tag}.max_abs_diff", "ok": True, "detail": worst})
    check(f"{tag}.existing_stations_identical", load(EXISTING, "existing_stations.json")["stations"] == load(made, "existing_stations.json")["stations"])
    ca, cb = load(EXISTING, "candidates.json"), load(made, "candidates.json")
    cand_diffs = [[x["id"], k, x[k], y.get(k)] for x, y in zip(ca["candidates"], cb["candidates"]) for k in x if x[k] != y.get(k)]
    check(f"{tag}.candidates_identical", len(ca["candidates"]) == len(cb["candidates"]) and not cand_diffs and ca["rules"] == cb["rules"], {"existing": len(ca["candidates"]), "made": len(cb["candidates"]), "diffs": cand_diffs[:4]})
    outcome_a, outcome_b = ca["filter_report"]["filter_outcome"], cb["filter_report"]["filter_outcome"]
    same_outcome = all(outcome_b.get(k.replace("강서구 경계 밖", "자치구 경계 밖")) == v for k, v in outcome_a.items())
    check(f"{tag}.filter_outcome_matches_part5", same_outcome and cb["filter_report"]["final_candidates"] == ca["filter_report"]["final_candidates"], {"existing": outcome_a, "made": outcome_b})
    check(f"{tag}.boundary_and_dongs_byte_identical", (EXISTING / "boundary.geojson").read_bytes() == (made / "boundary.geojson").read_bytes()
          and (EXISTING / "dongs.geojson").read_bytes() == (made / "dongs.geojson").read_bytes())
    sa, sb = load(EXISTING, "precomputed_summary.json"), load(made, "precomputed_summary.json")
    if "strategies" in sb:
        pairs = [(s, k) for s in "ABC" for k in sb["strategies"][s]]
        different = [f"{s}{k}" for s, k in pairs if set(sa["strategies"][s][k]) != set(sb["strategies"][s][k])]
        check(f"{tag}.strategies_same_sites_as_part5", len(pairs) == 39 and not different, different[:6])
    else:
        checks.append({"id": f"info.{tag}.strategies", "ok": True, "detail": "Node가 없어 전략 비교를 건너뜀"})
    check(f"{tag}.summary_counts", sb["counts"] == sa["counts"] and sb["status"] == "ready", sb["counts"])


def main() -> int:
    if not EXISTING.exists():
        print("기존 강서구 표준 자료가 없어 대조할 수 없다")
        return 1
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        # (가) 저장소의 예시 입력
        out = tmp / "example" / "gangseo"
        proc = run(["--district", "gangseo", "--inputs", str(EXAMPLE), "--out", str(out)])
        report_path = EXAMPLE.parent / "build_report.json"
        if check("example.build_succeeds", proc.returncode == 0 and (out / "residents.json").exists(), (proc.stdout + proc.stderr)[-500:]):
            compare("example", out)
            report = json.loads(report_path.read_text(encoding="utf-8"))
            check("example.report_written_without_warnings", report["passed"] and not report["warnings"], report["warnings"][:3])
            consensus = report.get("consensus_preview")
            if consensus:
                check("example.consensus_preview_matches_app", consensus["labels"] == ["방신전통시장(방화1동)", "CU 강서파크점(등촌2동)", "김포공항역(방화2동)", "GS25(화곡3동)", "선교교회(화곡8동)"]
                      and abs(consensus["annual"]["er_official_direct_t"] - 113.74175866822165) < 1e-6, consensus["labels"])

        # (나) 1~3편 원본 그대로(로컬에 있을 때만)
        base, labels = REPO / "gangseo_base_inputs", REPO / "step4_5_engine" / "labels"
        if base.is_dir() and labels.is_dir():
            src = tmp / "original" / "inputs"
            shutil.copytree(base, src, ignore=shutil.ignore_patterns("*.png"))
            (src / "labels").mkdir(exist_ok=True)
            for name in ("step4_occupation_mapping.json", "step4_qualitative_coding.json"):
                shutil.copyfile(labels / name, src / "labels" / name)
            out = tmp / "original_out" / "gangseo"
            proc = run(["--district", "gangseo", "--name", "강서구", "--inputs", str(src), "--out", str(out)])
            if check("original.build_succeeds", proc.returncode == 0, (proc.stdout + proc.stderr)[-500:]):
                compare("original", out)
        else:
            checks.append({"id": "info.original_inputs", "ok": True, "detail": "원본 폴더(gangseo_base_inputs/, step4_5_engine/)가 없어 건너뜀"})

        # (다) 선택 파일을 다 뺀 최소 입력: 시나리오와 POI, 인구만
        minimal = tmp / "minimal" / "inputs"
        minimal.mkdir(parents=True)
        for name in ("weekday_scenarios.csv", "poi.csv"):
            shutil.copyfile(EXAMPLE / name, minimal / name)
        out = tmp / "minimal_out" / "zz_minimal"
        proc = run(["--district", "zz_minimal", "--name", "강서구", "--population-13plus", "500000", "--inputs", str(minimal), "--out", str(out)])
        made = proc.returncode == 0 and all((out / f).exists() for f in ("boundary.geojson", "residents.json", "existing_stations.json", "candidates.json", "precomputed_summary.json"))
        check("minimal.builds_from_two_files_and_population", made, (proc.stdout + proc.stderr)[-500:])
        if made:
            residents = load(out, "residents.json")
            check("minimal.boundary_from_seoul_25_and_uuid_generated", "서울 자치구 경계 원본" in proc.stdout and residents["residents"][0]["uuid"] == "zz_minimal-GS001" and residents["population"]["weight_per_resident"] == 5000.0)
            check("minimal.warns_about_defaults", all(word in proc.stdout for word in ("제한구역 도형", "주민 파일이 없어")), proc.stdout[-600:])
            labels = [c["name"] for c in load(out, "candidates.json")["candidates"]]
            check("minimal.no_dong_file_means_no_dong_in_labels", "해당없음" not in proc.stdout.split("미리 본 결과")[-1] and len(labels) > 100, proc.stdout.split("미리 본 결과")[-1][:200])
            check("minimal.passes_validation", "자료 검사: 통과" in proc.stdout)

        # (라) 잘못된 입력은 이유를 말하고 멈춘다
        def broken(case: str, mutate, expect: str) -> None:
            folder = tmp / f"broken_{case}" / "inputs"
            folder.mkdir(parents=True)
            for name in ("weekday_scenarios.csv", "poi.csv"):
                shutil.copyfile(EXAMPLE / name, folder / name)
            mutate(folder)
            p = run(["--district", "zz_broken", "--name", "강서구", "--population-13plus", "500000", "--inputs", str(folder), "--out", str(tmp / f"broken_{case}_out" / "zz_broken")])
            check(f"rejects.{case}", p.returncode == 2 and "[입력 오류]" in p.stdout and expect in p.stdout, p.stdout[-300:])

        def edit_csv(path: Path, fn) -> None:
            with open(path, encoding="utf-8-sig", newline="") as f:
                rows = list(csv.DictReader(f))
            cols = list(rows[0].keys())
            rows, cols = fn(rows, cols)
            with open(path, "w", encoding="utf-8-sig", newline="") as f:
                w = csv.DictWriter(f, fieldnames=cols)
                w.writeheader()
                w.writerows(rows)

        def swap(rows, cols):
            for r in rows:
                r["lat"], r["lon"] = r["lon"], r["lat"]
            return rows, cols

        def bad_mode(rows, cols):
            rows[3]["baseline_travel_mode"] = "킥보드"
            return rows, cols

        def drop_column(rows, cols):
            cols = [c for c in cols if c != "return_departure_time"]
            return [{c: r[c] for c in cols} for r in rows], cols

        def no_stations(rows, cols):
            return [r for r in rows if r["category"] != "기존 따릉이 대여소"], cols

        def distance_in_km(rows, cols):
            for r in rows:
                r["straight_distance_m"] = f"{float(r['straight_distance_m']) / 1000:.5f}"
            return rows, cols

        def drop_distance(rows, cols):
            cols = [c for c in cols if c != "straight_distance_m"]
            return [{c: r[c] for c in cols} for r in rows], cols

        broken("lat_lon_swapped", lambda d: edit_csv(d / "poi.csv", swap), "위도·경도")
        broken("unknown_travel_mode", lambda d: edit_csv(d / "weekday_scenarios.csv", bad_mode), "baseline_travel_mode")
        broken("missing_return_time_column", lambda d: edit_csv(d / "weekday_scenarios.csv", drop_column), "return_departure_time")
        broken("no_existing_stations", lambda d: edit_csv(d / "poi.csv", no_stations), "기존 따릉이 대여소가 없습니다")
        broken("distance_column_disagrees_with_coordinates", lambda d: edit_csv(d / "weekday_scenarios.csv", distance_in_km), "straight_distance_m 열을 지웁니다")
        check("rejects.distance_mismatch_before_writing_anything", not (tmp / "broken_distance_column_disagrees_with_coordinates_out").exists())

        # 직선거리 열이 없으면 좌표로 계산한다(값이 같으므로 결과도 예시 입력과 같다)
        no_distance = tmp / "no_distance" / "inputs"
        no_distance.mkdir(parents=True)
        for name in ("weekday_scenarios.csv", "poi.csv"):
            shutil.copyfile(EXAMPLE / name, no_distance / name)
        edit_csv(no_distance / "weekday_scenarios.csv", drop_distance)
        out = tmp / "no_distance_out" / "zz_nodist"
        p = run(["--district", "zz_nodist", "--name", "강서구", "--population-13plus", "500000", "--inputs", str(no_distance), "--out", str(out)])
        built = p.returncode == 0 and (out / "residents.json").exists()
        check("no_distance_column.builds_and_passes_validation", built and "자료 검사: 통과" in p.stdout, (p.stdout + p.stderr)[-400:])
        if built:
            with open(EXAMPLE / "weekday_scenarios.csv", encoding="utf-8-sig", newline="") as f:
                given = {r["resident_id"]: float(r["straight_distance_m"]) for r in csv.DictReader(f)}
            made = {r["id"]: r["straight_m"] for r in load(out, "residents.json")["residents"]}
            worst = max(abs(made[k] - given[k]) for k in given)
            check("no_distance_column.computed_distance_matches_the_given_one", set(made) == set(given) and worst < 0.01, worst)
        p = run(["--district", "zz_nopop", "--name", "양천구", "--inputs", str(minimal), "--out", str(tmp / "nopop" / "zz_nopop")])        # 기초 통계가 등록되지 않은 구
        check("rejects.missing_population", p.returncode == 2 and "만 13세 이상 인구" in p.stdout, p.stdout[-300:])
        p = run(["--district", "gangseo"])
        check("refuses_to_overwrite_engine_built_data_without_force", p.returncode == 2 and "--force" in p.stdout, p.stdout[-300:])
    # 직업 구분: 대응표 → 사전 → 낱말 규칙 → 기본값
    sys.path.insert(0, str(REPO / "scripts"))
    from district_pack import inputs as inp
    seed = inp.read_json(inp.REFERENCE / "occupation_seed.json")["items"]
    cases = {"카페 바리스타": "서비스", "택배 배달원": "단순노무", "초등학교 교사": "전문가", "대학생": "학생", "전업주부": "주부", "편의점 판매원": "판매", "회사 임원": "관리자", "우주 비행사 지망": "기타"}
    got = {text: inp.classify_occupation(text, {}, seed)[0]["dq3_13"] for text in cases}
    check("occupation.keyword_rules", got == cases, got)
    check("occupation.override_file_wins", inp.classify_occupation("카페 바리스타", {"카페 바리스타": {"dq3_13": "판매", "group4": "화이트칼라"}}, seed) == ({"dq3_13": "판매", "group4": "화이트칼라"}, "대응표"))
    check("occupation.seed_dictionary_used", inp.classify_occupation("간호조무사", {}, seed) == ({"dq3_13": "서비스", "group4": "블루칼라"}, "사전"))
    for stray in (EXAMPLE.parent / "build_report.json", EXAMPLE.parent / "candidate_filter.csv"):
        stray.unlink(missing_ok=True)                 # 예시 폴더에 시험이 남긴 보고서는 지운다

    failed = [c for c in checks if not c["ok"]]
    real = [c for c in checks if not c["id"].startswith("info.")]
    (REPO / "reports").mkdir(exist_ok=True)
    text = json.dumps({"passed": not failed, "total": len(real), "failed": len(failed), "checks": checks}, ensure_ascii=False, indent=1)
    for raw in {str(REPO), json.dumps(str(REPO))[1:-1]}:               # 실행한 컴퓨터의 절대 경로는 남기지 않는다
        text = text.replace(raw, ".")
    text = re.sub(re.escape(tempfile.gettempdir()) + r"[/\\]+tmp[\w-]+", "<tmp>", text)
    (REPO / "reports" / "district_pack_test.json").write_text(text + "\n", encoding="utf-8")
    print(f"\n원클릭 변환 도구 시험: {len(real) - len(failed)}/{len(real)} 통과  → reports/district_pack_test.json")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
