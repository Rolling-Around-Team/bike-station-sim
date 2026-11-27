#!/usr/bin/env python3
"""자치구 표준 자료를 검사한다. 팀원이 자기 구 자료를 넣은 뒤, 그리고 배포 전에 돌린다.

    python scripts/validate_district_data.py              # 설정에 등록된 자치구 전부
    python scripts/validate_district_data.py mapo         # 한 곳만
    python scripts/validate_district_data.py --strict     # 경고도 실패로 본다
    python scripts/validate_district_data.py --branch feat/mapo --github   # PR 자동 검증(브랜치 이름에서 자치구를 읽고, GitHub 화면에 요약을 남긴다)

검사하는 것
- 설정(app/data/app-config.json): id 형식·중복, 상태 값, 폴더 유무
- 표준 파일의 유무와 형식. 꼭 있어야 하는 것은 네 가지(boundary.geojson, residents.json, existing_stations.json, candidates.json)이고,
  precomputed_summary.json 은 없으면 경고만 한다(화면이 전략을 직접 계산한다). 상태가 pending이면 경계만 있으면 된다
- 경계: 다각형인지, 좌표가 경도·위도 순서인지
- 주민: id 중복, 좌표, 수단·모형 값, 효용 7개와 선택 확률, 직선거리·가장 가까운 대여소 거리의 재계산 일치, 이름 같은 개인정보 열
- 기존 대여소·후보지: id 중복, 좌표, 경계 안에 있는지, 후보지 정렬
- 미리 계산한 요약: 전략에 든 후보지 id가 실제로 있는지
- 엔진 구동: Node가 있으면 같은 자료로 계산·협상 엔진을 돌려 본다(scripts/test_district.mjs)

오류가 있으면 종료 코드 1. 결과는 reports/district_validation.json 에도 남긴다.
"""
from __future__ import annotations

import json
import math
import re
import shutil
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _district_lib import (ALTS, DISTRICTS, OPTIONAL_FILES, REPO, SCHEMA, STANDARD_FILES, TT, bbox_of, haversine_m, load_config, nearest, point_in_polygons,  # noqa: E402
                           polygons_of, read_json, softmax)

STATUSES = {"ready", "sample", "pending"}
PERSONAL_KEYS = {"name", "resident_name", "real_name", "phone", "address", "email", "persona", "persona_text"}
TIME = re.compile(r"^\d{1,2}:\d{2}$")


class Report:
    def __init__(self, district_id: str):
        self.id = district_id
        self.errors: list[str] = []
        self.warnings: list[str] = []
        self.facts: dict = {}

    def error(self, text: str) -> None:
        if len(self.errors) < 60:
            self.errors.append(text)

    def warn(self, text: str) -> None:
        if len(self.warnings) < 60:
            self.warnings.append(text)


def is_lonlat(lon, lat) -> bool:
    return isinstance(lon, (int, float)) and isinstance(lat, (int, float)) and 124 <= lon <= 132 and 33 <= lat <= 39.5


def load(rep: Report, folder: Path, name: str, required: bool):
    path = folder / name
    if not path.exists():
        if required:
            rep.error(f"{name}: 파일이 없다")
        return None
    try:
        return read_json(path)
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        rep.error(f"{name}: JSON으로 읽을 수 없다({exc})")
        return None


def check_district(entry: dict, run_engine: bool) -> Report:
    rep = Report(entry["id"])
    folder = DISTRICTS / entry["id"]
    status = entry.get("status")
    if not folder.is_dir():
        rep.error(f"폴더가 없다: app/data/districts/{entry['id']}/")
        return rep

    # --- 경계 ---
    boundary = load(rep, folder, "boundary.geojson", True)
    polys = polygons_of(boundary) if boundary else []
    if boundary and not polys:
        rep.error("boundary.geojson: Polygon 또는 MultiPolygon이 없다")
    for poly in polys:
        if any(not is_lonlat(p[0], p[1]) for p in poly[0]):
            rep.error("boundary.geojson: 좌표가 [경도, 위도] 순서가 아니거나 한국 범위를 벗어난다")
            break
    box = bbox_of(polys) if polys else None
    near_box = (lambda lon, lat, pad=0.25: box and box[0] - pad <= lon <= box[2] + pad and box[1] - pad <= lat <= box[3] + pad)

    data_files = [f for f in STANDARD_FILES if f != "boundary.geojson"]
    present = [f for f in data_files if (folder / f).exists()]
    if status == "pending":
        rep.facts["files"] = ["boundary.geojson", *present]
        if present and len(present) < len(data_files):
            rep.warn(f"상태가 pending인데 자료 파일이 일부만 있다: {present}")
        return rep

    residents_file = load(rep, folder, "residents.json", True)
    stations_file = load(rep, folder, "existing_stations.json", True)
    candidates_file = load(rep, folder, "candidates.json", True)
    # 요약은 없어도 화면이 돈다(전략 A·B·C를 화면에서 같은 규칙으로 고른다). 다만 없는 파일을 한 번 요청하게 되므로 알려 준다.
    summary_path = folder / "precomputed_summary.json"
    summary = load(rep, folder, "precomputed_summary.json", False)
    if summary_path.exists() and summary is None:
        return rep
    if summary is None:
        if entry.get("summary") is not False:
            rep.warn('precomputed_summary.json 이 없다. 화면은 동작하지만 없는 파일을 한 번 요청한다. scripts/build_district_pack.py 로 만들거나 설정에 "summary": false 를 적는다')
        summary = {"status": status}
    elif entry.get("summary") is False:
        rep.warn('설정에 "summary": false 가 있어 화면이 precomputed_summary.json 을 읽지 않는다(선택 파일도 읽지 않는다)')
    if not all([residents_file, stations_file, candidates_file]):
        return rep
    for label, obj, key in (("residents.json", residents_file, "residents"), ("existing_stations.json", stations_file, "stations"), ("candidates.json", candidates_file, "candidates")):
        if obj.get("schema") != SCHEMA[key]:
            rep.warn(f"{label}: schema 값이 '{SCHEMA[key]}'이 아니다({obj.get('schema')})")
        if not isinstance(obj.get(key), list) or not obj[key]:
            rep.error(f"{label}: '{key}' 배열이 비었다")
    if rep.errors:
        return rep
    if summary.get("status") != status:
        rep.error(f"상태가 서로 다르다: 설정 {status}, precomputed_summary.json {summary.get('status')}")

    # --- 기존 대여소 ---
    stations = stations_file["stations"]
    ids = [s.get("id") for s in stations]
    if len(set(ids)) != len(ids) or any(not i for i in ids):
        rep.error("existing_stations.json: id가 비었거나 겹친다")
    for s in stations:
        if not is_lonlat(s.get("lon"), s.get("lat")):
            rep.error(f"existing_stations.json: 좌표가 잘못됐다({s.get('id')})")
            break
        if not s.get("name"):
            rep.warn(f"existing_stations.json: 이름이 없다({s.get('id')})")
    far = [s["id"] for s in stations if is_lonlat(s.get("lon"), s.get("lat")) and not near_box(s["lon"], s["lat"], 0.05)]
    if far:
        rep.warn(f"existing_stations.json: 경계에서 멀리 떨어진 대여소 {len(far)}곳(예: {far[0]})")
    if polys:
        out_of_district = sum(1 for s in stations if is_lonlat(s.get("lon"), s.get("lat")) and not point_in_polygons(s["lon"], s["lat"], polys))
        if out_of_district > len(stations) / 2:
            rep.error(f"existing_stations.json: 대여소 {len(stations)}곳 가운데 {out_of_district}곳이 경계 밖이다. 다른 자치구의 좌표이거나 경계 파일이 잘못됐다")

    # --- 후보지 ---
    candidates = candidates_file["candidates"]
    cids = [c.get("id") for c in candidates]
    if len(set(cids)) != len(cids) or any(not i for i in cids):
        rep.error("candidates.json: id가 비었거나 겹친다")
    if cids != sorted(cids):
        rep.warn("candidates.json: id 순으로 정렬돼 있지 않다(같은 점수일 때 고르는 순서가 달라질 수 있다)")
    outside = 0
    for c in candidates:
        if not is_lonlat(c.get("lon"), c.get("lat")):
            rep.error(f"candidates.json: 좌표가 잘못됐다({c.get('id')})")
            break
        if not c.get("name"):
            rep.error(f"candidates.json: 이름이 없다({c.get('id')})")
        if polys and not point_in_polygons(c["lon"], c["lat"], polys):
            outside += 1
    if outside:
        rep.warn(f"candidates.json: 경계 밖 후보지 {outside}곳(경계 원본이 단순화돼 있어 가장자리는 벗어날 수 있다)")
    rules = candidates_file.get("rules") or {}
    if not isinstance(rules.get("spacing_new_m", 250.0), (int, float)):
        rep.error("candidates.json: rules.spacing_new_m 이 숫자가 아니다")
    gap = rules.get("min_gap_existing_m")
    if isinstance(gap, (int, float)):
        close = sum(nearest([c["lon"], c["lat"]], stations)[0] < gap for c in candidates if is_lonlat(c.get("lon"), c.get("lat")))
        if close:
            rep.warn(f"candidates.json: 기존 대여소와 {gap:.0f}m 안에 있는 후보지 {close}곳")

    # --- 주민 ---
    model = residents_file.get("model") or {}
    beta = model.get("beta_time_per_min") or {}
    for key in ("access_weight", "walk_access_min_per_m"):
        if not isinstance(model.get(key), (int, float)) or model[key] <= 0:
            rep.error(f"residents.json: model.{key} 가 양수가 아니다")
    if not beta or any(not isinstance(v, (int, float)) or v >= 0 for v in beta.values()):
        rep.error("residents.json: model.beta_time_per_min 값은 음수여야 한다(시간이 늘면 효용이 준다)")
    pop = residents_file.get("population") or {}
    if not isinstance(pop.get("weight_per_resident"), (int, float)) or pop["weight_per_resident"] <= 0:
        rep.error("residents.json: population.weight_per_resident 가 양수가 아니다")
    residents = residents_file["residents"]
    rids = [r.get("id") for r in residents]
    if len(set(rids)) != len(rids) or any(not i for i in rids):
        rep.error("residents.json: id가 비었거나 겹친다")
    if polys:
        homes_out = sum(1 for r in residents if isinstance(r.get("home"), list) and len(r["home"]) == 2 and is_lonlat(*r["home"]) and not point_in_polygons(r["home"][0], r["home"][1], polys))
        if homes_out > len(residents) / 2:
            rep.error(f"residents.json: 주민 {len(residents)}명 가운데 {homes_out}명의 집이 경계 밖이다. 좌표나 경계 파일을 확인한다")
        elif homes_out:
            rep.warn(f"residents.json: 집이 경계 밖인 주민 {homes_out}명(경계 가장자리일 수 있다)")
    station_ids = set(ids)
    n_model = n_car = 0
    for r in residents:
        rid = r.get("id")
        leaked = PERSONAL_KEYS & set(r)
        if leaked:
            rep.error(f"residents.json: 개인정보로 보이는 열이 있다({rid}: {sorted(leaked)}). 이름·서술형 설정은 넣지 않는다")
        home, place = r.get("home"), r.get("place")
        if not (isinstance(home, list) and len(home) == 2 and is_lonlat(*home)) or not (isinstance(place, list) and len(place) == 2 and is_lonlat(*place)):
            rep.error(f"residents.json: home·place 는 [경도, 위도]다({rid})")
            continue
        if not near_box(home[0], home[1], 0.02):
            rep.warn(f"residents.json: 집이 경계에서 멀다({rid})")
        for key in ("depart", "return_depart"):
            if not TIME.match(str(r.get(key, ""))):
                rep.error(f"residents.json: {key} 는 'HH:MM' 형식이다({rid}: {r.get(key)})")
        straight = haversine_m(home[1], home[0], place[1], place[0])
        if not isinstance(r.get("straight_m"), (int, float)) or abs(r["straight_m"] - straight) > max(1.0, 0.01 * straight):
            rep.error(f"residents.json: straight_m 이 좌표로 다시 계산한 값과 다르다({rid}: {r.get('straight_m')} ≠ {straight})")
        h0, hs = nearest(home, stations)
        g0, gs = nearest(place, stations)
        for key, want in (("h0", h0), ("g0", g0)):
            if not isinstance(r.get(key), (int, float)) or abs(r[key] - want) > 0.5:
                rep.error(f"residents.json: {key} 가 가장 가까운 기존 대여소 거리와 다르다({rid}: {r.get(key)} ≠ {want})")
        for key in ("nearest_home_station", "nearest_place_station"):
            if r.get(key) is not None and r[key] not in station_ids:
                rep.error(f"residents.json: {key} 가 기존 대여소 목록에 없다({rid}: {r.get(key)})")
        if not isinstance(r.get("model"), bool):
            rep.error(f"residents.json: model 은 true/false다({rid})")
            continue
        if not r["model"]:
            continue
        n_model += 1
        n_car += bool(r.get("direct_car"))
        if r.get("base_alt") not in ALTS:
            rep.error(f"residents.json: base_alt 는 {ALTS} 가운데 하나다({rid}: {r.get('base_alt')})")
        if r.get("model_type") not in beta:
            rep.error(f"residents.json: model_type 이 model.beta_time_per_min 의 키가 아니다({rid}: {r.get('model_type')})")
        u = r.get("U")
        if not isinstance(u, list) or len(u) != len(ALTS) or any(x is not None and (not isinstance(x, (int, float)) or not math.isfinite(x)) for x in u):
            rep.error(f"residents.json: U 는 길이 {len(ALTS)}의 숫자(또는 null) 배열이다({rid})")
            continue
        if u[TT] is None:
            rep.warn(f"residents.json: 따릉이 효용이 null이라 이 주민은 대여소를 놓아도 변하지 않는다({rid})")
        if sum(x is not None for x in u) < 2:
            rep.error(f"residents.json: 고를 수 있는 대안이 2개 미만이다({rid})")
            continue
        p = softmax(u)
        if isinstance(r.get("check_p_asis"), list) and max(abs(a - b) for a, b in zip(p, r["check_p_asis"])) > 1e-6:
            rep.error(f"residents.json: check_p_asis 가 U로 계산한 확률과 다르다({rid})")
        if r.get("direct_car") and r.get("base_alt") != "car":
            rep.warn(f"residents.json: direct_car 인데 base_alt 가 car 가 아니다({rid})")
    if n_model == 0:
        rep.error("residents.json: 모형 대상 주민(model: true)이 없다")
    if n_car == 0:
        rep.warn("residents.json: 승용차 전환 후보(direct_car)가 없어 순감축이 0 이하로만 나온다")

    # --- 요약 ---
    cid_set = set(cids)
    for key, by_k in (summary.get("strategies") or {}).items():
        for k, sel in by_k.items():
            missing = [x for x in sel if x not in cid_set]
            if missing:
                rep.error(f"precomputed_summary.json: 전략 {key} K={k} 에 후보지 목록에 없는 id가 있다({missing[0]})")
                break
    listed = summary.get("optional_files") or []
    for name in listed:
        if not (folder / name).exists():
            rep.error(f"precomputed_summary.json: optional_files 에 적힌 파일이 없다({name}). 화면이 없는 파일을 요청하게 된다")
    for name in OPTIONAL_FILES:
        if (folder / name).exists() and name not in listed:
            rep.warn(f"{name} 이 폴더에 있지만 precomputed_summary.json 의 optional_files 에 없어 화면이 읽지 않는다")
    rep.facts = {"residents": len(residents), "model_residents": n_model, "car_candidates": n_car, "existing_stations": len(stations), "candidates": len(candidates),
                 "has_precomputed_strategies": bool(summary.get("strategies")), "optional_files": [f for f in OPTIONAL_FILES if (folder / f).exists()]}

    # --- 엔진 구동 ---
    if run_engine and not rep.errors and shutil.which("node"):
        proc = subprocess.run(["node", str(REPO / "scripts" / "test_district.mjs"), entry["id"], "--json"], capture_output=True, text=True, cwd=REPO)
        try:
            result = json.loads(proc.stdout.strip().splitlines()[-1])
        except (ValueError, IndexError):
            result = {"ok": False, "steps": [{"name": "engine_run", "ok": False, "detail": (proc.stdout + proc.stderr)[-300:]}]}
        rep.facts["engine"] = "통과" if result["ok"] else "실패"
        for s in result["steps"]:
            if not s["ok"]:
                rep.error(f"엔진 구동: {s['name']} 실패 {json.dumps(s.get('detail'), ensure_ascii=False)[:200]}")
            elif s["name"] == "negotiation_n5":
                rep.facts["consensus_n5"] = s["detail"]["consensus"]
    elif run_engine and not rep.errors:
        rep.facts["engine"] = "건너뜀(node 없음)"
    return rep


def github_output(out: dict, targets: list, branch: str | None) -> None:
    """GitHub Actions 화면에 보이는 주석(::error)과 요약(GITHUB_STEP_SUMMARY)을 남긴다."""
    import os
    clean = lambda text: str(text).replace("%", "%25").replace("\r", " ").replace("\n", " ")
    for p in out["config_problems"]:
        print(f"::error title=설정(app-config.json)::{clean(p)}")
    for d in out["districts"]:
        for e in d["errors"]:
            print(f"::error title={d['name']} 자료 오류::{clean(e)}")
        for w in d["warnings"]:
            print(f"::warning title={d['name']} 자료 경고::{clean(w)}")
    lines = [f"## 자치구 자료 검사: {'통과 ✅' if out['passed'] else '실패 ❌'}", ""]
    if branch:
        lines += [f"브랜치 `{branch}` → 검사한 자치구: {', '.join(d['name'] for d in out['districts']) or '없음'}", ""]
    lines += ["| 자치구 | 상태 | 결과 | 주민 | 기존 대여소 | 후보지 | 엔진 구동 |", "|---|---|---|---:|---:|---:|---|"]
    for d in out["districts"]:
        f = d["facts"]
        lines.append(f"| {d['name']} (`{d['id']}`) | {d['status']} | {'통과' if d['passed'] else '**실패**'} | {f.get('residents', '-')} | {f.get('existing_stations', '-')} | {f.get('candidates', '-')} | {f.get('engine', '경계만' if d['status'] == 'pending' else '-')} |")
    for title, key in (("고쳐야 하는 것(오류)", "errors"), ("읽어 볼 것(경고)", "warnings")):
        rows = [f"- **{d['name']}**: {m}" for d in out["districts"] for m in d[key]] + ([f"- **설정**: {p}" for p in out["config_problems"]] if key == "errors" else [])
        if rows:
            lines += ["", f"### {title}", *rows]
    if not out["passed"]:
        lines += ["", "고치는 법: 자기 컴퓨터에서 `python scripts/build_district_pack.py --district <id>` 를 다시 돌려 오류가 사라졌는지 본 뒤 커밋·푸시하면 이 검사가 다시 돕니다. 자세한 설명은 `TEAM_DISTRICT_GUIDE.md` 에 있습니다."]
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n")


def option(name: str) -> str | None:
    return sys.argv[sys.argv.index(name) + 1] if name in sys.argv and sys.argv.index(name) + 1 < len(sys.argv) else None


def main() -> int:
    branch = option("--branch")
    args = [a for a in sys.argv[1:] if not a.startswith("--") and a != branch]
    strict = "--strict" in sys.argv
    run_engine = "--no-engine" not in sys.argv
    config = load_config()
    problems = []
    seen = set()
    # PR 브랜치 이름이 feat/<district_id> 이면 그 자치구만 본다(다른 이름이면 등록된 자치구 전부)
    branch_district = None
    m = re.fullmatch(r"feat/([a-z0-9_-]+)", branch or "")
    if m:
        branch_district = m.group(1)
        if branch_district in {d.get("id") for d in config.get("districts", [])}:
            args = [branch_district]
        else:
            problems.append(f"브랜치 이름은 feat/{branch_district} 인데 app/data/app-config.json 에 '{branch_district}' 자치구가 없다. "
                            f"python scripts/build_district_pack.py --district {branch_district} 를 실행했는지, 만든 파일을 커밋했는지 확인한다")
    for d in config.get("districts", []):
        if not re.fullmatch(r"[a-z0-9_-]+", str(d.get("id", ""))):
            problems.append(f"설정: id 는 영문 소문자·숫자·-·_ 만 쓴다({d.get('id')})")
        if d.get("id") in seen:
            problems.append(f"설정: id 가 겹친다({d.get('id')})")
        seen.add(d.get("id"))
        if d.get("status") not in STATUSES:
            problems.append(f"설정: status 는 {sorted(STATUSES)} 가운데 하나다({d.get('id')}: {d.get('status')})")
        if not d.get("name"):
            problems.append(f"설정: name 이 비었다({d.get('id')})")
    if config.get("default_district") not in seen:
        problems.append(f"설정: default_district 가 등록된 자치구가 아니다({config.get('default_district')})")
    unknown = [a for a in args if a not in seen]
    if unknown:
        problems.append(f"설정에 없는 자치구다: {unknown}")
    targets = [d for d in config.get("districts", []) if (not args or d["id"] in args) and d.get("status") in STATUSES]
    reports = [check_district(d, run_engine) for d in targets]

    out = {"passed": True, "config_problems": problems, "districts": []}
    for p in problems:
        print(f"[오류] {p}")
    for d, rep in zip(targets, reports):
        bad = bool(rep.errors) or (strict and bool(rep.warnings))
        out["districts"].append({"id": rep.id, "name": d.get("name"), "status": d.get("status"), "passed": not bad, "errors": rep.errors, "warnings": rep.warnings, "facts": rep.facts})
        print(f"\n■ {d.get('name')} ({rep.id}) · 상태 {d.get('status')} · {'통과' if not bad else '실패'}")
        if rep.facts:
            print("  " + json.dumps(rep.facts, ensure_ascii=False))
        for e in rep.errors:
            print(f"  [오류] {e}")
        for w in rep.warnings:
            print(f"  [경고] {w}")
    out["passed"] = not problems and all(x["passed"] for x in out["districts"])
    (REPO / "reports").mkdir(exist_ok=True)
    (REPO / "reports" / "district_validation.json").write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"\n자치구 자료 검사: {'통과' if out['passed'] else '실패'} (자치구 {len(reports)}곳, 오류 {sum(len(r.errors) for r in reports) + len(problems)}건, 경고 {sum(len(r.warnings) for r in reports)}건) → reports/district_validation.json")
    if "--github" in sys.argv:
        github_output(out, targets, branch)
    return 0 if out["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
