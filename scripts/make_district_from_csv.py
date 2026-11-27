#!/usr/bin/env python3
"""CSV 세 개(주민·기존 대여소·후보지)를 화면이 읽는 표준 JSON으로 바꾼다.

    python scripts/make_district_from_csv.py --id mapo --name 마포구 \\
        --residents my/residents.csv --stations my/stations.csv --candidates my/candidates.csv \\
        --population-13plus 330000

CSV 열은 templates/district_csv/ 의 견본과 TEAM_DISTRICT_GUIDE.md 에 있다.
- 주민의 대안별 선택 확률(p_walk … p_taxi, 합 1)을 주면 효용 U = ln(p) 로 바꿔 넣는다. 확률이 0인 대안은 선택 불가로 둔다.
- 직선거리, 가장 가까운 기존 대여소까지 거리(h0·g0)는 여기서 다시 계산한다(화면과 같은 하버사인).
- 경계는 저장소에 든 서울 자치구 경계에서 가져온다(--gu 로 다른 이름·코드 지정 가능).
"""
from __future__ import annotations

import argparse
import csv
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _district_lib import (ALTS, CANDIDATE_RULES, DISTRICTS, MODEL_DEFAULTS, SCHEMA, find_boundary, haversine_m, load_config, nearest, save_config,  # noqa: E402
                           softmax, write_json)

TRUE = {"1", "true", "t", "y", "yes", "예", "o"}


def rows_of(path: str) -> list:
    with open(path, encoding="utf-8-sig", newline="") as f:
        return [{k.strip(): (v or "").strip() for k, v in row.items() if k} for row in csv.DictReader(f)]


def number(row: dict, key: str, where: str, required: bool = True):
    raw = row.get(key, "")
    if raw == "":
        if required:
            raise SystemExit(f"{where}: '{key}' 값이 비었다")
        return None
    try:
        return float(raw)
    except ValueError:
        raise SystemExit(f"{where}: '{key}' 가 숫자가 아니다: {raw}") from None


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--id", required=True)
    ap.add_argument("--name", required=True, help="탭에 보일 이름")
    ap.add_argument("--gu", help="경계를 가져올 서울 자치구 이름이나 코드(기본: --name)")
    ap.add_argument("--residents", required=True)
    ap.add_argument("--stations", required=True)
    ap.add_argument("--candidates", required=True)
    ap.add_argument("--population-13plus", type=float, required=True, help="주민 표본이 대표하는 만 13세 이상 인구")
    ap.add_argument("--reference-year", type=int, default=None)
    ap.add_argument("--access-weight", type=float, default=MODEL_DEFAULTS["access_weight"])
    ap.add_argument("--walk-min-per-m", type=float, default=MODEL_DEFAULTS["walk_access_min_per_m"])
    ap.add_argument("--beta-access", type=float, default=MODEL_DEFAULTS["beta_time_per_min"]["access"])
    ap.add_argument("--beta-neighborhood", type=float, default=MODEL_DEFAULTS["beta_time_per_min"]["neighborhood"])
    ap.add_argument("--status", choices=["ready", "sample"], default="ready")
    args = ap.parse_args()

    info, feature = find_boundary(args.gu or args.name)
    if not feature:
        raise SystemExit(f"서울 자치구 경계에서 '{args.gu or args.name}'을(를) 찾지 못했다(--gu 로 지정).")

    stations = []
    for k, row in enumerate(rows_of(args.stations), 2):
        where = f"{args.stations} {k}행"
        stations.append({"id": row.get("id") or f"st:{k - 1}", "name": row.get("name") or row.get("id") or f"대여소 {k - 1}", "lon": number(row, "lon", where), "lat": number(row, "lat", where)})
    if not stations:
        raise SystemExit("기존 대여소가 한 곳도 없다")

    candidates = []
    for k, row in enumerate(rows_of(args.candidates), 2):
        where = f"{args.candidates} {k}행"
        lon, lat = number(row, "lon", where), number(row, "lat", where)
        d_ex, st = nearest([lon, lat], stations)
        c = {"id": row.get("id") or f"c:{k - 1:04d}", "name": row.get("name") or f"후보지 {k - 1}", "category": row.get("category") or None, "admin_dong": row.get("admin_dong") or None,
             "lon": lon, "lat": lat, "nearest_existing_m": d_ex, "nearest_existing_name": st["name"], "transit_hub": row.get("transit_hub", "").lower() in TRUE}
        dens = number(row, "density_300m", where, required=False)
        if dens is not None:
            c["density_300m"] = dens
        candidates.append({key: v for key, v in c.items() if v is not None})
    candidates.sort(key=lambda c: c["id"])
    if not candidates:
        raise SystemExit("후보지가 한 곳도 없다")

    residents = []
    for k, row in enumerate(rows_of(args.residents), 2):
        where = f"{args.residents} {k}행"
        rid = row.get("id") or f"R{k - 1:03d}"
        home = [number(row, "home_lon", where), number(row, "home_lat", where)]
        place = [number(row, "place_lon", where), number(row, "place_lat", where)]
        probs = [number(row, f"p_{a}", where, required=False) for a in ALTS]
        base_alt = row.get("base_alt") or None
        modelled = any(p is not None and p > 0 for p in probs)
        if base_alt is not None and base_alt not in ALTS:
            raise SystemExit(f"{where}: base_alt 는 {ALTS} 가운데 하나거나 비워 둔다: {base_alt}")
        h0, hs = nearest(home, stations)
        g0, gs = nearest(place, stations)
        r = {
            "id": rid, "uuid": f"{args.id}-{rid}", "sex": row.get("sex") or "", "age_band": row.get("age_band") or "", "occupation": row.get("occupation") or "",
            "scope": "internal", "home": home, "place": place, "place_name": row.get("place_name") or "목적지", "place_category": row.get("place_category") or "",
            "purpose": row.get("purpose") or "commute_transfer", "depart": row.get("depart") or "08:30", "return_depart": row.get("return_depart") or "18:00",
            "baseline_mode": row.get("baseline_mode") or (base_alt or "기타"), "base_alt": base_alt if modelled else None, "model": modelled,
            "model_type": (row.get("model_type") or "access") if modelled else None, "direct_car": modelled and row.get("direct_car", "").lower() in TRUE,
            "straight_m": haversine_m(home[1], home[0], place[1], place[0]), "h0": h0, "g0": g0, "nearest_home_station": hs["id"], "nearest_place_station": gs["id"],
        }
        if modelled:
            total = sum(p or 0 for p in probs)
            if not 0.98 <= total <= 1.02:
                raise SystemExit(f"{where}: 선택 확률의 합이 1이 아니다({total:.4f})")
            if r["model_type"] not in ("access", "neighborhood"):
                raise SystemExit(f"{where}: model_type 은 access(접근교통·통근) 또는 neighborhood(생활권)다: {r['model_type']}")
            r["U"] = [math.log(p / total) if p and p > 0 else None for p in probs]
            r["check_p_asis"] = softmax(r["U"])
            times = {a: number(row, f"t_{a}", where, required=False) for a in ALTS if a != "tt"}
            r["travel_min"] = {a: v for a, v in times.items() if v is not None}
        else:
            r["U"] = [None] * len(ALTS)
        residents.append(r)
    if not residents:
        raise SystemExit("주민이 한 명도 없다")

    folder = DISTRICTS / args.id
    n_model = sum(r["model"] for r in residents)
    write_json(folder / "boundary.geojson", {"type": "FeatureCollection", "features": [feature]})
    write_json(folder / "residents.json", {
        "schema": SCHEMA["residents"], "district_id": args.id,
        "synthetic_notice": "합성 주민 자료다. 실제 개인이나 실제 거주지가 아니며, 집 위치는 통계에 맞춰 배정한 가상 지점이다.",
        "population": {"population_13_plus": args.population_13plus, "sample_size": len(residents), "weight_per_resident": args.population_13plus / len(residents), "reference_year": args.reference_year},
        "model": {"name": "보정된 다항 로짓", "version": f"{args.id}_from_csv", "alternatives": ALTS, "access_weight": args.access_weight, "walk_access_min_per_m": args.walk_min_per_m,
                  "beta_time_per_min": {"access": args.beta_access, "neighborhood": args.beta_neighborhood},
                  "utility_note": "U = ln(설치 전 선택 확률). 따릉이 효용만 접근·이탈 거리 합 a에 따라 U_tt(a) = U_tt + beta_time × access_weight × walk_access_min_per_m × (a − (h0 + g0)) 로 바뀐다. null은 선택 불가."},
        "residents": residents})
    write_json(folder / "existing_stations.json", {"schema": SCHEMA["stations"], "district_id": args.id, "source": Path(args.stations).name, "stations": stations})
    write_json(folder / "candidates.json", {"schema": SCHEMA["candidates"], "district_id": args.id, "rules": CANDIDATE_RULES, "order_note": "배열 순서(= 후보 번호)는 id의 코드포인트 정렬 순서다.", "candidates": candidates})
    write_json(folder / "precomputed_summary.json", {"schema": SCHEMA["summary"], "district_id": args.id, "status": args.status, "generated_by": "scripts/make_district_from_csv.py",
                                                    "counts": {"residents": len(residents), "model_residents": n_model, "car_candidates": sum(r["direct_car"] for r in residents),
                                                               "existing_stations": len(stations), "candidates": len(candidates)}})
    config = load_config()
    entry = next((d for d in config["districts"] if d["id"] == args.id), None)
    if entry is None:
        entry = {"id": args.id}
        config["districts"].append(entry)
    entry.update(name=args.name, sgg_code=info["code"], boundary_of=info["name"], status=args.status, world3d=bool(entry.get("world3d", False)))
    save_config(config)
    close = sum(c["nearest_existing_m"] < CANDIDATE_RULES["min_gap_existing_m"] for c in candidates)
    print(f"{args.id}: 주민 {len(residents)}명(모형 대상 {n_model}명), 기존 대여소 {len(stations)}곳, 후보지 {len(candidates)}곳 → {folder.relative_to(DISTRICTS.parent.parent.parent)}")
    if close:
        print(f"  참고: 후보지 {close}곳이 기존 대여소와 {CANDIDATE_RULES['min_gap_existing_m']:.0f}m 안에 있다(강서구는 200m 이상만 후보로 썼다).")
    print(f"  다음: python scripts/validate_district_data.py {args.id}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
