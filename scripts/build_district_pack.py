#!/usr/bin/env python3
"""자치구 한 곳의 1~3편 기본 파일을 웹 시뮬레이터용 표준 자료로 한 번에 바꾼다.

    python3 scripts/build_district_pack.py --district yangcheon

작업 폴더 workspaces/<district_id>/inputs/ 에 아래 파일을 넣어 두고 위 한 줄을 실행한다.
  (필수) 평일 왕복 통행 시나리오 CSV   주민 100명, 한 줄에 한 명
  (필수) 구내 POI                      poi.csv 하나, 또는 poi/ 폴더에 종류별 CSV·GeoJSON. 기존 따릉이 대여소 포함(따로 stations.csv 로 줘도 된다)
  (권장) 주민 JSON/CSV                 주민 고유 번호(uuid)와 학력
  (권장) district_profile.json         만 13세 이상 인구, 서울서베이 자치구 값
열 이름과 값의 규격은 TEAM_DISTRICT_GUIDE.md 와 workspaces/_template/inputs/ 의 견본에 있다.

하는 일
  ① 사각지대 후보지 고르기   POI 가운데 경계 안·제한구역 밖·기존 대여소와 200m 이상인 곳, 50m 안 중복은 병합
  ② 4편 모형 계산            서울서베이 기저율 → 수단별 효용 → 목표 비중에 맞춘 상수 보정
  ③ 표준 자료 쓰기           app/data/districts/<district_id>/ 아래 JSON 묶음과 설정(app-config.json) 갱신
  ④ 무결성 검사              scripts/validate_district_data.py 와 같은 검사 + 계산·협상 엔진 구동
결과 요약은 workspaces/<district_id>/build_report.json 에 남는다. 표준 라이브러리만 쓴다(Node가 있으면 전략도 미리 계산한다).
"""
from __future__ import annotations

import argparse
import csv
import json
import shutil
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import _district_lib as lib  # noqa: E402
from district_pack import candidates as cand  # noqa: E402
from district_pack import inputs as inp  # noqa: E402
from district_pack import model  # noqa: E402

REPO = lib.REPO
WORKSPACES = REPO / "workspaces"
REFERENCE = Path(__file__).resolve().parent / "district_pack" / "reference"
GENERATOR = "scripts/build_district_pack.py"
PYTHON = "python" if sys.platform.startswith("win") else "python3"      # 안내 문구에 적을 실행 이름


def say(text: str = "") -> None:
    print(text, flush=True)


def shown(path: Path) -> str:
    """안내에 적을 경로. 저장소 안이면 저장소 기준 상대 경로로 보여 준다."""
    path = Path(path).resolve()
    return path.relative_to(REPO).as_posix() if path.is_relative_to(REPO) else str(path)


def resolve_boundary(inputs_root: Path, name: str) -> tuple[dict, str, dict | None]:
    """작업 폴더에 경계가 있으면 그것을, 없으면 저장소의 서울 25개 자치구 경계에서 이름으로 찾는다."""
    path = inp.find_file(inputs_root, "boundary")
    if path:
        return inp.read_json(path), f"작업 폴더의 {path.relative_to(inputs_root).as_posix()}", None
    row, geo = lib.find_boundary(name)
    if geo is None:
        raise inp.InputError(f"'{name}'의 경계를 찾지 못했습니다. 서울 자치구 이름인지 확인하거나, 작업 폴더에 boundary.geojson 을 넣습니다.")
    return geo, f"서울 자치구 경계 원본(data_sources/seoul_gu_boundaries, 시군구 코드 {row['code']})", row


def init_workspace(args) -> int:
    """작업 폴더를 견본 파일과 함께 만든다. 이미 있으면 건드리지 않는다."""
    target = WORKSPACES / args.district / "inputs"
    if target.exists() and any(target.iterdir()):
        raise inp.InputError(f"작업 폴더가 이미 있습니다: {shown(target)} (그대로 파일을 넣고 --init 없이 실행합니다)")
    shutil.copytree(WORKSPACES / "_template" / "inputs", target, dirs_exist_ok=True)
    if args.name:
        profile_path = target / "district_profile.json"
        profile = inp.read_json(profile_path)
        profile["district_name"] = args.name
        profile_path.write_text(json.dumps(profile, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    say(f"작업 폴더를 만들었습니다: {shown(target)}")
    say("  안에 든 파일은 형식을 보여 주는 견본입니다. 자기 구의 파일로 바꿔 넣습니다.")
    for p in sorted(target.rglob("*")):
        if p.is_file():
            say(f"    {p.relative_to(target).as_posix()}")
    row, _ = lib.find_boundary(args.name) if args.name else (None, None)
    if args.name:
        say(f"  경계: {'서울 자치구 경계 원본에서 자동으로 가져옵니다(' + row['code'] + ')' if row else '서울 자치구 이름이 아니어서 boundary.geojson 을 직접 넣어야 합니다'}")
    say(f"다 넣었으면:  {PYTHON} scripts/build_district_pack.py --district {args.district}")
    return 0


def build(args) -> int:
    district_id = args.district
    inputs_root = Path(args.inputs) if args.inputs else WORKSPACES / district_id / "inputs"
    if not inputs_root.is_dir():
        raise inp.InputError(f"작업 폴더가 없습니다: {shown(inputs_root)}\n  먼저 폴더를 만들고 파일을 넣습니다(견본: workspaces/_template/inputs/).")
    out_dir = Path(args.out) if args.out else lib.DISTRICTS / district_id
    config = lib.load_config()
    entry = next((d for d in config["districts"] if d["id"] == district_id), None)
    warnings: list[str] = []
    ref = inp.read_json(REFERENCE / "empirical_reference_tables.json")

    # 이미 다른 도구로 만든 실제 자료를 덮어쓰지 않는다
    existing_summary = out_dir / "precomputed_summary.json"
    if existing_summary.exists() and not args.force and not args.out:
        made_by = inp.read_json(existing_summary)
        if made_by.get("status") == "ready" and not str(made_by.get("generated_by", "")).startswith(GENERATOR):
            raise inp.InputError(f"{shown(out_dir)} 에는 다른 도구({made_by.get('generated_by')})로 만든 실제 자료가 이미 있습니다.\n"
                                 "  덮어쓰려면 --force 를, 결과만 따로 보려면 --out <폴더> 를 붙입니다.")

    say(f"자치구 자료 묶음 만들기: {district_id}")
    say(f"  입력 폴더  {shown(inputs_root)}")
    found = {kind: inp.find_file(inputs_root, kind) for kind in inp.FILE_PATTERNS}
    poi_files = inp.find_poi_files(inputs_root)
    if not found["scenarios"]:
        raise inp.InputError(f"평일 통행 시나리오 CSV를 찾지 못했습니다. {shown(inputs_root)} 에 {' 또는 '.join(inp.FILE_PATTERNS['scenarios'][:2])} 같은 이름으로 넣습니다.")
    if not poi_files:
        raise inp.InputError(f"POI 파일을 찾지 못했습니다. {shown(inputs_root)} 에 poi.csv 하나를 넣거나, 종류별 파일(CSV·GeoJSON)을 poi/ 폴더에 모아 넣습니다.")
    for kind, label in (("scenarios", "평일 통행 시나리오"), ("residents", "주민"), ("poi", "POI"), ("stations", "기존 대여소"), ("profile", "자치구 기초 통계"),
                        ("boundary", "경계"), ("dongs", "행정동"), ("masks", "제한구역"), ("occupation_mapping", "직업 대응표"), ("qualitative_coding", "정성 보정"), ("policy", "통행시간 가정")):
        absent = {"stations": "(POI 안의 '기존 따릉이 대여소' 행을 씁니다)", "boundary": "(서울 자치구 경계 원본에서 이름으로 찾습니다)", "profile": "(없음 → 인구는 --population-13plus 로)",
                  "policy": "(팀 공통 값)", "residents": "(없음 → 학력 보조 지표 없이)", "qualitative_coding": "(없음 → 보정 0)", "occupation_mapping": "(없음 → 사전과 낱말 규칙)"}.get(kind, "(없음)")
        text = found[kind].relative_to(inputs_root).as_posix() if found[kind] else absent
        if kind == "poi":
            text = poi_files[0].relative_to(inputs_root).as_posix() if len(poi_files) == 1 else f"poi/ 폴더의 파일 {len(poi_files)}개"
        say(f"  {label:<12} {text}")

    name = args.name or (inp.read_json(found["profile"]).get("district_name") if found["profile"] else None) or (entry or {}).get("name")
    if not name:
        raise inp.InputError("자치구 이름을 알 수 없습니다. --name 양천구 처럼 주거나 district_profile.json 에 \"district_name\"을 넣습니다.")
    profile, profile_warnings = inp.load_profile(inputs_root, name, args.population_13plus, ref)
    warnings += profile_warnings
    policy = inp.read_json(found["policy"]) if found["policy"] else inp.read_json(REFERENCE / "travel_time_policy.json")
    boundary, boundary_source, boundary_row = resolve_boundary(inputs_root, name)
    masks = inp.read_json(found["masks"]) if found["masks"] else None
    dongs = inp.read_json(found["dongs"]) if found["dongs"] else None
    if masks is None:
        warnings.append("제한구역 도형(exclusion_masks.geojson)이 없어 수면·공항·군사 구역을 거르지 않았습니다. 그런 곳의 POI가 있으면 후보에서 직접 빼거나 도형을 넣습니다.")

    # ---------- ① 사각지대 후보지 ----------
    say("\n① 사각지대 후보지 고르기")
    poi, unknown_categories, poi_notes = inp.load_poi(poi_files)
    for note in poi_notes:
        say(f"  {note}")
    stations = inp.load_stations(found["stations"], poi)
    if not stations:
        raise inp.InputError(f"기존 따릉이 대여소가 없습니다. POI의 category에 '{inp.CAT_STATION}' 행을 넣거나 stations.csv(id,name,lat,lon)를 따로 줍니다.")
    if unknown_categories:
        warnings.append(f"POI 종류 가운데 모르는 값이 있어 후보에서 빠졌습니다: {unknown_categories}. 쓸 수 있는 값: {' / '.join(cand.SOURCE_CATEGORIES + [inp.CAT_PARK, inp.CAT_STATION])}")
    candidates, table, filter_report = cand.build_candidates(poi, stations, boundary, masks, dongs, min_gap_m=args.min_gap)
    for key, count in sorted(filter_report["filter_outcome"].items(), key=lambda kv: -kv[1]):
        say(f"  {key}: {count}곳")
    say(f"  → POI {len(poi)}곳 가운데 원천 후보 {filter_report['source_candidates']}곳, 최종 후보 {len(candidates)}곳 (기존 대여소 {len(stations)}곳)")
    if len(candidates) < 10:
        raise inp.InputError(f"최종 후보가 {len(candidates)}곳뿐입니다. POI가 충분한지, 좌표·종류 값이 맞는지 확인합니다.")
    outside = sum(1 for s in stations if not cand.in_polygons(s["lon"], s["lat"], cand.polygons_of(boundary)))
    if outside > len(stations) * 0.2:
        warnings.append(f"기존 대여소 {len(stations)}곳 가운데 {outside}곳이 경계 밖입니다. 경계나 좌표가 맞는지 확인합니다.")

    # ---------- ② 4편 모형 ----------
    say("\n② 4편 모형 계산(기저율 → 효용 → 상수 보정)")
    extras = inp.load_resident_extras(found["residents"])
    overrides = inp.load_occupation_overrides(found["occupation_mapping"])
    residents, notes = inp.derive_residents(inp.read_csv(found["scenarios"]), extras, district_id, overrides, cand.haversine_m)
    if not found["residents"] and (notes["uuid_generated"] or notes["education_missing"]):
        text = "주민 파일(residents.csv)이 없어 시나리오 CSV만으로 계산했습니다."
        if notes["uuid_generated"]:
            text += f" 고유 번호(uuid)가 없는 {notes['uuid_generated']}명은 '<자치구>-<주민 번호>'로 만들었습니다."
        if notes["education_missing"]:
            text += f" 학력이 없는 {notes['education_missing']}명은 학력 보조 지표 없이 계산했습니다(시나리오 CSV에 education_level 열을 넣으면 반영됩니다)."
        warnings.append(text)
    elif notes["education_missing"]:
        warnings.append(f"학력이 없는 주민 {notes['education_missing']}명은 학력 보조 지표 없이 계산했습니다.")
    guessed = {**notes["occupation_basis"].get("규칙", {}), **notes["occupation_basis"].get("기본값", {})}
    if guessed:
        warnings.append(f"직업 {len(guessed)}가지를 낱말 규칙으로 나눴습니다(build_report.json 의 occupation_classification 에서 확인). 틀린 것은 inputs/labels/occupation_mapping.csv(occupation,dq3_13)로 바로잡습니다.")
    for key, count in notes["defaults_used"].items():
        warnings.append(f"시나리오 CSV에 없는 열을 기본값으로 채웠습니다: {key} ({count}명)")
    reference_rows = {(r["resident_id"].strip(), r["endpoint"].strip()): {k: v.strip() for k, v in r.items()} for r in inp.read_csv(found["nearest_reference"])} if found["nearest_reference"] else {}
    mismatch = 0
    for r in residents:
        for end, point, key in (("home", r["home"], "nb_home"), ("place", r["place"], "nb_place")):
            d, j = cand.nearest(point[1], point[0], stations)
            r[f"{key}_m"], r[f"{key}_id"], r[f"{key}_name"] = d, stations[j]["id"], stations[j]["name"]
            given = reference_rows.get((r["resident_id"], end))
            if given and (given["nearest_bike_id"] != stations[j]["id"] or abs(float(given["straight_distance_m"]) - d) > 0.0005):
                mismatch += 1
    if mismatch:
        warnings.append(f"3편의 최근접 대여소 참고표와 다시 계산한 값이 {mismatch}건 다릅니다. 다시 계산한 값을 썼습니다(대여소 목록이 3편과 같은지 확인).")
    qual_items = []
    if found["qualitative_coding"]:
        data = inp.read_json(found["qualitative_coding"])
        qual_items = data["items"] if isinstance(data, dict) else data
    # 만 13세 미만은 따릉이를 혼자 빌릴 수 없어 계산에서 뺀다(지도에는 평소 수단으로 움직이는 모습이 보인다)
    in_scope = [r for r in residents if not r["below_min_age"]]
    if notes["below_min_age"]:
        ids = notes["below_min_age"]
        warnings.append(f"만 {inp.MIN_TTAREUNGI_AGE}세 미만 주민 {len(ids)}명({', '.join(ids[:5])}{' 등' if len(ids) > 5 else ''})은 따릉이를 혼자 빌릴 수 없는 나이여서 계산에서 빼고 지도에만 보입니다. "
                        f"인구 가중치는 나머지 {len(in_scope)}명으로 나눴습니다.")
    if not in_scope:
        raise inp.InputError(f"만 {inp.MIN_TTAREUNGI_AGE}세 이상 주민이 없습니다.")
    if notes["narrative_columns"]:
        warnings.append(f"시나리오 CSV에 서술형 페르소나 열이 있습니다({', '.join(notes['narrative_columns'][:3])} 등). 계산에는 쓰지 않으니, 저장소에 올릴 때는 빼는 것을 권합니다.")
    state = model.fit(in_scope, ref, policy, profile, qual_items)
    if state["ctx"]["qual_unknown_residents"]:
        warnings.append(f"정성 보정 파일에 모르는 주민 번호가 있어 건너뛰었습니다: {state['ctx']['qual_unknown_residents'][:5]}")
    cal = state["cal"]
    if not cal["converged"]:
        raise inp.InputError(f"상수 보정이 수렴하지 않았습니다(남은 차이 {cal['max_abs_residual']:.2e}). 주민 구성(평소 수단 분포)을 확인합니다.")
    n_model = sum(state["ctx"]["model"])
    n_car = sum(1 for r in in_scope if r["direct_car_candidate"])
    summary = model.summary_for_report(state)
    say(f"  주민 {len(residents)}명(모형 대상 {n_model}명, 승용차 전환 후보 {n_car}명) · 자치구/서울 따릉이 이용 오즈비 {summary['region_odds_ratio']:.3f}")
    say(f"  보정 {cal['iterations']}회 반복, 목표와의 최대 차이 {cal['max_abs_residual']:.1e} · 따릉이 평균 선택 확률 {100.0 * model.mean(p[model.TT] for p in state['P']):.2f}%")
    if n_car == 0:
        warnings.append("승용차 전환 후보가 없습니다. 순감축이 0 이하로만 나옵니다.")
    if len(residents) != 100:
        warnings.append(f"주민이 {len(residents)}명입니다(팀 기준은 100명).")

    # ---------- ③ 표준 자료 쓰기 ----------
    say(f"\n③ 표준 자료 쓰기 → {shown(out_dir)}")
    out_dir.mkdir(parents=True, exist_ok=True)
    weight = profile["population_13_plus"] / len(in_scope)
    util, U, P = state["util"], state["U"], state["P"]
    times = model.travel_times(residents, ref, policy)
    index_in_model = {id(r): i for i, r in enumerate(in_scope)}
    rows = []
    for k, r in enumerate(residents):
        i = index_in_model.get(id(r))
        is_model = i is not None and state["ctx"]["model"][i]
        row = {
            "id": r["resident_id"], "uuid": r["uuid"], "sex": r["sex_label"], "age_band": r["age_band6"], "occupation": r["occupation4"],
            "commutes": r["commute_status"] == "함", "scope": r["scope"], "home": r["home"], "place": r["place"],
            "place_name": r["place_name"], "place_category": r["place_category"], "purpose": r["purpose_class"],
            "depart": r["departure_time"], "return_depart": r["return_departure_time"],
            "baseline_mode": r["baseline_travel_mode"], "base_alt": r["base_alt"] if r["base_alt"] in model.ALTS else None,
            "model": is_model, "model_type": r["model_type"] if is_model else None, "direct_car": r["direct_car_candidate"] and i is not None,
            "straight_m": r["straight_distance_m"], "h0": r["nb_home_m"], "g0": r["nb_place_m"],
            "nearest_home_station": r["nb_home_id"], "nearest_place_station": r["nb_place_id"],
            "U": U[i] if is_model else None,
            "travel_min": {a: round(times[a][k], 3) for a in ("walk", "bike", "car", "bus", "rail", "taxi")},
        }
        if r["below_min_age"]:
            row["under_min_age"] = True
        if is_model:
            row["check_p_asis"] = P[i]
        rows.append(row)
    # 선택 입력: 주민 프로필(원본 페르소나와 시나리오 값). 계산에는 쓰지 않고 지도 말풍선에만 보인다
    profiles_path = inputs_root / "resident_profiles.json"
    profiles = json.loads(profiles_path.read_text(encoding="utf-8")) if profiles_path.exists() else None
    if profiles:
        for row in rows:
            if row["id"] in profiles["profiles"]:
                row["profile"] = profiles["profiles"][row["id"]]
        say(f"  주민 프로필 {sum('profile' in row for row in rows)}명분을 붙임({profiles_path.name})")
    lib.write_json(out_dir / "residents.json", {
        "schema": lib.SCHEMA["residents"], "district_id": district_id,
        "synthetic_notice": "합성 주민 자료다. 실제 개인이나 실제 거주지가 아니며, 집 위치는 통계에 맞춰 배정한 가상 지점이다.",
        **({"profile_note": profiles["note"]} if profiles else {}),
        "population": {"population_13_plus": profile["population_13_plus"], "sample_size": len(residents), "weight_per_resident": weight, "reference_year": profile.get("reference_year"),
                       **({"sample_under_min_age": len(residents) - len(in_scope)} if len(in_scope) != len(residents) else {})},
        "model": {
            "name": "보정된 다항 로짓(4편)", "version": model.MODEL_VERSION, "alternatives": model.ALTS,
            "access_weight": state["access_weight"], "walk_access_min_per_m": util["min_per_m"], "beta_time_per_min": util["beta"],
            "utility_note": "U는 보정 상수까지 더한 대안별 효용(AS-IS 접근거리 기준). 따릉이 효용만 접근·이탈 거리 합 a에 따라 "
                            "U_tt(a) = U_tt + beta_time × access_weight × walk_access_min_per_m × (a − (h0 + g0)) 로 바뀐다. null은 선택 불가.",
        },
        "residents": rows,
    })
    lib.write_json(out_dir / "existing_stations.json", {"schema": lib.SCHEMA["stations"], "district_id": district_id,
                                                         "source": "작업 폴더의 POI·대여소 자료", "stations": [{"id": s["id"], "name": s["name"], "lon": s["lon"], "lat": s["lat"]} for s in stations]})
    lib.write_json(out_dir / "candidates.json", {
        "schema": lib.SCHEMA["candidates"], "district_id": district_id,
        "rules": {"min_gap_existing_m": args.min_gap, "merge_within_m": cand.MERGE_WITHIN_M, "spacing_new_m": cand.SPACING_NEW_M, "spacing_a_ladder_m": cand.SPACING_A_LADDER_M},
        "filter_report": filter_report, "order_note": "배열 순서(= 후보 번호)는 id의 코드포인트 정렬 순서다.", "candidates": candidates,
    })
    boundary_path = inp.find_file(inputs_root, "boundary")
    if boundary_path:
        shutil.copyfile(boundary_path, out_dir / "boundary.geojson")        # 준 파일을 바이트 그대로 둔다
    else:
        lib.write_json(out_dir / "boundary.geojson", boundary)
    optional = [f for f in lib.OPTIONAL_FILES if (out_dir / f).exists() and f not in ("dongs.geojson", "exclusion_masks.geojson")]      # 이미 있는 선택 파일(경로·바탕·실내 기록)은 그대로 둔다
    if found["dongs"]:
        shutil.copyfile(found["dongs"], out_dir / "dongs.geojson")
    if (out_dir / "dongs.geojson").exists():
        optional.insert(0, "dongs.geojson")
    # 제한구역 도형: 후보지를 거르는 데 쓴 파일을 화면도 읽게 그대로 넣는다(지도에 직접 찍은 지점이 제한구역인지 알려 주는 데 쓴다)
    if found["masks"]:
        shutil.copyfile(found["masks"], out_dir / "exclusion_masks.geojson")
    if (out_dir / "exclusion_masks.geojson").exists():
        optional.append("exclusion_masks.geojson")
    summary_json = {
        "schema": lib.SCHEMA["summary"], "district_id": district_id, "status": "ready", "generated_by": f"{GENERATOR} (1~3편 입력 → 4편 모형·후보지 필터)",
        "optional_files": optional,
        "counts": {"residents": len(residents), "model_residents": n_model, "car_candidates": n_car, "existing_stations": len(stations), "candidates": len(candidates)},
        "calibration": summary, "boundary_source": boundary_source,
    }
    # 전략 A·B·C와 기본 합의안을 화면과 같은 엔진으로 미리 계산해 둔다(Node가 있을 때)
    precomputed = None
    lib.write_json(out_dir / "precomputed_summary.json", summary_json)
    if not args.no_strategies and shutil.which("node"):
        proc = subprocess.run(["node", str(REPO / "scripts" / "precompute_strategies.mjs"), str(out_dir)], capture_output=True, text=True, cwd=REPO)
        if proc.returncode == 0:
            precomputed = json.loads(proc.stdout)
            summary_json["strategies"] = precomputed["strategies"]
            summary_json["strategy_labels"] = {"A": "기존 입지 기준(대중교통 거점, 500m 이격, 상권 밀도순)", "B": "총 이용량 극대화", "C": "승용차 대체 순감축 극대화"}
            summary_json["asis"] = precomputed["asis"]
            lib.write_json(out_dir / "precomputed_summary.json", summary_json)
        else:
            warnings.append("전략을 미리 계산하지 못했습니다(화면이 직접 계산하므로 동작에는 문제없음): " + (proc.stderr or proc.stdout)[-200:])
    elif not args.no_strategies:
        warnings.append("Node가 없어 전략 A·B·C를 미리 계산하지 않았습니다(화면이 같은 규칙으로 직접 계산합니다).")
    for f in sorted(p.name for p in out_dir.iterdir()):
        say(f"  {f:<28} {(out_dir / f).stat().st_size / 1024:8.1f} KB")
    say(f"  경계: {boundary_source}")

    # 설정: 탭에 올리고 상태를 ready로
    if not args.out and not args.no_config:
        if entry is None:
            entry = {"id": district_id, "name": name, "status": "ready", "world3d": False}
            config["districts"].append(entry)
        entry["name"] = name
        entry["status"] = "ready"
        entry.setdefault("world3d", False)
        if boundary_row:
            entry["sgg_code"] = boundary_row["code"]
        entry.pop("boundary_of", None)
        entry.pop("summary", None)
        lib.save_config(config)
        say(f"  app/data/app-config.json: '{name}' 탭, 상태 ready")

    # ---------- ④ 무결성 검사 ----------
    say("\n④ 무결성 검사")
    code = 0
    if args.no_validate:
        say("  (건너뜀: --no-validate)")
    else:
        import validate_district_data as validator
        real_root = validator.DISTRICTS
        validator.DISTRICTS = out_dir.parent
        try:
            rep = validator.check_district({"id": out_dir.name, "name": name, "status": "ready", "world3d": bool((entry or {}).get("world3d"))}, run_engine=not args.out and bool(shutil.which("node")))
        finally:
            validator.DISTRICTS = real_root
        for e in rep.errors:
            say(f"  [오류] {e}")
        for w in rep.warnings:
            say(f"  [경고] {w}")
        say(f"  자료 검사: {'통과' if not rep.errors else f'오류 {len(rep.errors)}건'}" + (f" · 엔진: {rep.facts.get('engine')}" if rep.facts.get("engine") else ""))
        code = 1 if rep.errors else 0
        warnings += [f"검사 경고: {w}" for w in rep.warnings]

    # 보고서와 후보지 필터 표
    report_dir = WORKSPACES / district_id if not args.inputs else inputs_root.parent
    report_dir.mkdir(parents=True, exist_ok=True)
    with open(report_dir / "candidate_filter.csv", "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["poi_id", "name", "category", "lat", "lon", "admin_dong", "nearest_existing_station", "nearest_existing_m", "is_candidate", "exclusion_reason"])
        for t in table:
            w.writerow([t["id"], t["name"], t["category"], t["lat"], t["lon"], t["admin_dong"], t["near_station"]["name"], t["d_near"], t["is_candidate"], t["exclusion_reason"]])
    report = {
        "district_id": district_id, "district_name": name, "output": shown(out_dir), "passed": code == 0,
        "inputs": {**{k: (v.relative_to(inputs_root).as_posix() if v else None) for k, v in found.items()}, "poi_files": [f.relative_to(inputs_root).as_posix() for f in poi_files]},
        "profile": profile, "boundary_source": boundary_source, "candidate_filter": filter_report, "calibration": summary,
        "occupation_classification": notes["occupation_basis"], "consensus_preview": (precomputed or {}).get("consensus"), "warnings": warnings,
    }
    (report_dir / "build_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    warnings += inp.ENCODING_NOTES
    if warnings:
        say("\n알아 둘 것")
        for w in warnings:
            say(f"  - {w}")
    if precomputed:
        c = precomputed["consensus"]
        say(f"\n미리 본 결과: 합의안 {c['n']}곳 = {', '.join(c['labels'])}")
        say(f"  연간 추가 이용 {c['annual']['delta_trips_per_year']:,.0f}건 · 공식 경계 순감축 {c['annual']['er_official_direct_t']:.1f} tCO2")
    say(f"\n{'완료' if code == 0 else '검사에서 오류가 났습니다'} · 보고서 {shown(report_dir / 'build_report.json')}")
    if code == 0 and not args.out:
        say("화면으로 확인:")
        say(f"  {PYTHON} scripts/serve.py")
        say(f"  http://127.0.0.1:8000/?district={district_id}")
    return code


def main() -> int:
    ap = argparse.ArgumentParser(description="자치구의 1~3편 기본 파일을 웹 시뮬레이터용 표준 자료로 한 번에 바꾼다")
    ap.add_argument("--district", required=True, help="자치구 id(폴더 이름). 영문 소문자·숫자·-·_")
    ap.add_argument("--name", help="탭에 보일 이름(예: 양천구). 없으면 district_profile.json 이나 설정에서 찾는다")
    ap.add_argument("--population-13plus", type=float, help="만 13세 이상 인구. district_profile.json 에 있으면 생략")
    ap.add_argument("--inputs", help="입력 폴더(기본: workspaces/<district>/inputs)")
    ap.add_argument("--out", help="결과를 쓸 폴더(기본: app/data/districts/<district>). 주면 설정을 건드리지 않는다")
    ap.add_argument("--min-gap", type=float, default=cand.MIN_GAP_EXISTING_M, help="기존 대여소와의 최소 거리(m), 기본 200")
    ap.add_argument("--force", action="store_true", help="다른 도구로 만든 실제 자료가 있어도 덮어쓴다")
    ap.add_argument("--no-config", action="store_true", help="app-config.json 을 고치지 않는다")
    ap.add_argument("--no-validate", action="store_true", help="무결성 검사를 건너뛴다")
    ap.add_argument("--no-strategies", action="store_true", help="전략 A·B·C를 미리 계산하지 않는다")
    ap.add_argument("--init", action="store_true", help="작업 폴더 workspaces/<district>/inputs 를 견본 파일과 함께 만들기만 한다")
    args = ap.parse_args()
    import re
    if not re.match(r"^[a-z0-9][a-z0-9_-]*$", args.district):
        say("자치구 id는 영문 소문자·숫자·-·_ 만 씁니다(예: yangcheon)")
        return 2
    try:
        return init_workspace(args) if args.init else build(args)
    except inp.InputError as error:
        say(f"\n[입력 오류] {error}")
        return 2


if __name__ == "__main__":
    sys.exit(main())
