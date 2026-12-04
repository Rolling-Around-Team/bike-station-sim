#!/usr/bin/env python3
"""자치구 자리를 만든다: 경계 파일을 넣고 설정(app/data/app-config.json)에 등록한다.

    python scripts/new_district.py --id yangcheon --name 양천구            # 경계만(상태: pending, "데이터 연동 준비 중")
    python scripts/new_district.py --id yangcheon --name 양천구 --sample   # 견본 자료까지(상태: sample, "샘플 미리보기")
    python scripts/new_district.py --id mapo --name 마포구                 # 이미 있는 id면 그 자리의 이름·경계를 바꾼다

--gu 를 주면 탭 이름(--name)과 다른 구의 경계를 쓸 수 있다(예: --name 시험구 --gu 영등포구).
견본 자료는 화면이 표준 파일만으로 도는지 보여 주려고 임의로 만든 것이다. 실제 자료가 아니다.
실제 자료는 scripts/make_district_from_csv.py 로 만든다(TEAM_DISTRICT_GUIDE.md).
"""
from __future__ import annotations

import argparse
import hashlib
import math
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _district_lib import (ALTS, CANDIDATE_RULES, DISTRICTS, MODEL_DEFAULTS, SCHEMA, area_km2, bbox_of, find_boundary, haversine_m, load_config,  # noqa: E402
                           nearest, point_in_polygons, polygons_of, read_json, save_config, softmax, write_json)

SAMPLE_NOTICE = "샘플 미리보기용으로 임의로 만든 자료다. 실제 주민·대여소·후보지가 아니며 수치는 실제와 무관하다."
DONOR = DISTRICTS / "gangseo" / "residents.json"      # 견본 주민의 모형 값(효용·수단)을 빌려 오는 곳


def offset(lon: float, lat: float, meters: float, bearing: float):
    return (lon + meters * math.sin(bearing) / (111320 * math.cos(math.radians(lat))), lat + meters * math.cos(bearing) / 110570)


def make_sample(district_id: str, boundary: dict, n_residents: int = 24, n_candidates: int = 60) -> dict:
    rng = random.Random(int(hashlib.sha256(f"sample:{district_id}".encode()).hexdigest()[:12], 16))
    polys = polygons_of(boundary)
    x0, y0, x1, y1 = bbox_of(polys)

    def inside_point():
        for _ in range(10000):
            lon, lat = rng.uniform(x0, x1), rng.uniform(y0, y1)
            if point_in_polygons(lon, lat, polys):
                return lon, lat
        raise RuntimeError("경계 안에서 점을 뽑지 못했다")

    # 기존 대여소(견본): 약 450m 격자를 흩뜨려 놓는다
    stations = []
    lat_mid = (y0 + y1) / 2
    dx, dy = 450 / (111320 * math.cos(math.radians(lat_mid))), 450 / 110570
    gy = y0
    while gy <= y1:
        gx = x0
        while gx <= x1:
            lon, lat = gx + rng.uniform(-0.3, 0.3) * dx, gy + rng.uniform(-0.3, 0.3) * dy
            if point_in_polygons(lon, lat, polys) and rng.random() < 0.8:
                stations.append({"lon": round(lon, 6), "lat": round(lat, 6)})
            gx += dx
        gy += dy
    for k, s in enumerate(stations, 1):
        s.update(id=f"sample-st:{k:03d}", name=f"샘플 대여소 {k:03d}")
    stations = [{"id": s["id"], "name": s["name"], "lon": s["lon"], "lat": s["lat"]} for s in stations]

    # 주민(견본): 강서구 주민의 모형 값만 빌리고 위치는 이 구 안에 새로 놓는다
    donors = [r for r in read_json(DONOR)["residents"] if r.get("model")]
    rng.shuffle(donors)
    cars = [r for r in donors if r.get("direct_car")][: max(6, n_residents // 4)]
    rest = [r for r in donors if not r.get("direct_car")][: n_residents - len(cars)]
    residents = []
    for k, d in enumerate(sorted(cars + rest, key=lambda r: r["id"]), 1):
        home = inside_point()
        place = home
        for _ in range(40):
            place = offset(home[0], home[1], max(250.0, d["straight_m"]), rng.uniform(0, 2 * math.pi))
            if point_in_polygons(place[0], place[1], polys):
                break
        home, place = [round(home[0], 6), round(home[1], 6)], [round(place[0], 6), round(place[1], 6)]
        h0, hs = nearest(home, stations)
        g0, gs = nearest(place, stations)
        residents.append({
            "id": f"S{k:03d}", "uuid": f"{district_id}-sample-{k:03d}", "sex": d["sex"], "age_band": d["age_band"], "occupation": d["occupation"],
            "commutes": d.get("commutes", True), "scope": "internal", "home": home, "place": place, "place_name": f"샘플 목적지 {k:02d}",
            "place_category": d["place_category"], "purpose": d["purpose"], "depart": d["depart"], "return_depart": d["return_depart"],
            "baseline_mode": d["baseline_mode"], "base_alt": d["base_alt"], "model": True, "model_type": d["model_type"], "direct_car": bool(d["direct_car"]),
            "straight_m": haversine_m(home[1], home[0], place[1], place[0]), "h0": h0, "g0": g0,
            "nearest_home_station": hs["id"], "nearest_place_station": gs["id"],
            "U": d["U"], "travel_min": d.get("travel_min", {}), "check_p_asis": softmax(d["U"]),
        })

    # 후보지(견본): 주민 집·목적지 근처와 임의 지점. 기존 대여소와 200m 이상, 서로 60m 이상
    candidates = []

    def try_add(lon, lat):
        if not point_in_polygons(lon, lat, polys):
            return
        if nearest([lon, lat], stations)[0] < CANDIDATE_RULES["min_gap_existing_m"]:
            return
        if candidates and nearest([lon, lat], candidates)[0] < 60:
            return
        candidates.append({"lon": round(lon, 6), "lat": round(lat, 6)})

    for r in residents:
        for point in (r["home"], r["place"]):
            if rng.random() < 0.7:
                try_add(*offset(point[0], point[1], rng.uniform(30, 140), rng.uniform(0, 2 * math.pi)))
    guard = 0
    while len(candidates) < n_candidates and guard < 20000:
        guard += 1
        try_add(*inside_point())
    cats = ["버스정류장", "쇼핑시설", "학교", "오피스_업무시설"]
    for k, c in enumerate(candidates, 1):
        cat = cats[k % len(cats)]
        d_ex, st = nearest([c["lon"], c["lat"]], stations)
        c.update(id=f"sample-c:{k:03d}", name=f"샘플 후보지 {k:03d}", category=cat, nearest_existing_m=d_ex, nearest_existing_name=st["name"],
                 transit_hub=cat == "버스정류장", density_300m=rng.randint(0, 12), a_eligible_500m=cat == "버스정류장" and d_ex >= 500, merged_count=1)
    candidates = sorted(({k: c[k] for k in ("id", "name", "category", "lon", "lat", "nearest_existing_m", "nearest_existing_name", "transit_hub", "density_300m", "a_eligible_500m", "merged_count")}
                         for c in candidates), key=lambda c: c["id"])

    population = 5000.0 * len(residents)      # 견본: 주민 1명이 5,000명을 대표한다고 둔다
    return {
        "residents.json": {"schema": SCHEMA["residents"], "district_id": district_id, "sample": True, "synthetic_notice": SAMPLE_NOTICE,
                           "population": {"population_13_plus": population, "sample_size": len(residents), "weight_per_resident": population / len(residents), "reference_year": None},
                           "model": {"name": "견본(강서구 4편 모형 값을 빌림)", "version": "sample", "alternatives": ALTS, **MODEL_DEFAULTS}, "residents": residents},
        "existing_stations.json": {"schema": SCHEMA["stations"], "district_id": district_id, "sample": True, "source": "견본(임의 생성)", "stations": stations},
        "candidates.json": {"schema": SCHEMA["candidates"], "district_id": district_id, "sample": True, "rules": CANDIDATE_RULES,
                            "order_note": "배열 순서(= 후보 번호)는 id의 코드포인트 정렬 순서다.", "candidates": candidates},
        "precomputed_summary.json": {"schema": SCHEMA["summary"], "district_id": district_id, "status": "sample", "generated_by": "scripts/new_district.py --sample",
                                     "note": SAMPLE_NOTICE, "counts": {"residents": len(residents), "model_residents": len(residents), "car_candidates": sum(r["direct_car"] for r in residents),
                                                                       "existing_stations": len(stations), "candidates": len(candidates)}},
    }


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--id", required=True, help="폴더와 주소에 쓰는 이름(영문 소문자·숫자·-·_)")
    ap.add_argument("--name", required=True, help="탭에 보일 이름")
    ap.add_argument("--gu", help="경계를 가져올 서울 자치구 이름이나 시군구 코드(기본: --name)")
    ap.add_argument("--sample", action="store_true", help="견본 자료(주민·대여소·후보지)를 만들어 넣는다")
    ap.add_argument("--force", action="store_true", help="이미 있는 표준 자료 파일을 덮어쓴다(--sample 과 함께)")
    args = ap.parse_args()
    if not args.id or any(ch not in "abcdefghijklmnopqrstuvwxyz0123456789-_" for ch in args.id):
        print("--id 는 영문 소문자, 숫자, -, _ 만 쓴다")
        return 2
    info, feature = find_boundary(args.gu or args.name)
    if not feature:
        print(f"서울 자치구 경계에서 '{args.gu or args.name}'을(를) 찾지 못했다. --gu 에 자치구 이름(예: 마포구)이나 코드(예: 11440)를 준다.")
        return 2
    folder = DISTRICTS / args.id
    write_json(folder / "boundary.geojson", {"type": "FeatureCollection", "features": [feature]})
    data_files = ["residents.json", "existing_stations.json", "candidates.json", "precomputed_summary.json"]
    has_data = all((folder / f).exists() for f in data_files)
    status = None
    if args.sample:
        if has_data and not args.force and read_json(folder / "precomputed_summary.json").get("status") == "ready":
            print("이미 실제 자료(ready)가 들어 있다. 견본으로 덮어쓰려면 --force 를 준다.")
            return 2
        for name, obj in make_sample(args.id, feature).items():
            write_json(folder / name, obj)
        status = "sample"
    elif has_data:
        status = read_json(folder / "precomputed_summary.json").get("status", "ready")
    else:
        status = "pending"

    config = load_config()
    entry = next((d for d in config["districts"] if d["id"] == args.id), None)
    if entry is None:
        entry = {"id": args.id}
        config["districts"].append(entry)
    entry.update(name=args.name, sgg_code=info["code"], boundary_of=info["name"], status=status, world3d=bool(entry.get("world3d", False)))
    save_config(config)
    print(f"{args.id}: 탭 이름 '{args.name}', 경계 {info['full_name']}({info['code']}), 넓이 약 {area_km2(polygons_of(feature)):.1f} km², 상태 {status}")
    print(f"  폴더: {folder.relative_to(DISTRICTS.parent.parent.parent)}  →  다음: python scripts/validate_district_data.py {args.id}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
