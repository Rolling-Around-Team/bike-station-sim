"""신규 대여소 후보지(사각지대 후보) 만들기. 강서구 5편 Step 1과 같은 규칙이다.

임의 좌표를 만들지 않고 실제 거점(POI)만 후보로 쓴다.
  ① 자치구 경계 안  ② 제한구역(수면·공항·공원 부지·군사) 밖  ③ 기존 대여소와 200m 이상  ④ 50m 안의 중복 후보는 하나로 병합
병합할 때는 대중교통 거점을 대표로 남긴다(지하철역 → 버스정류장 → 쇼핑시설 → 오피스·업무시설 → 학교, 같은 종류면 id 순).
"""
from __future__ import annotations

import math

NA = "해당없음"
SOURCE_CATEGORIES = ["지하철역", "버스정류장", "쇼핑시설", "오피스_업무시설", "학교"]     # 병합 대표 우선순위 순
TRANSIT_CATEGORIES = ["지하철역", "버스정류장"]
DENSITY_CATEGORIES = ["쇼핑시설", "오피스_업무시설"]
MASK_CATEGORIES = ["water", "airport_restricted", "park_sport", "military"]
MASK_LABEL = {"water": "수면", "airport_restricted": "공항 제한구역", "park_sport": "공원·체육 부지", "military": "군사 구역"}
MIN_GAP_EXISTING_M = 200.0
MERGE_WITHIN_M = 50.0
SPACING_A_M = 500.0
SPACING_NEW_M = 250.0
SPACING_A_LADDER_M = [500.0, 400.0, 300.0, 250.0]
DENSITY_RADIUS_M = 300.0
EARTH_DIAMETER_M = 12742017.6
_DEG = math.pi / 180.0


def haversine_m(lat: float, lon: float, lat2: float, lon2: float) -> float:
    """WGS84 하버사인 직선거리(m), 소수 3자리. 화면(app/js/engine/geo.js)·3편과 같은 식이다."""
    a, b, c, d = lat * _DEG, lon * _DEG, lat2 * _DEG, lon2 * _DEG
    s1, s2 = math.sin((c - a) / 2), math.sin((d - b) / 2)
    h = min(1.0, max(0.0, s1 * s1 + math.cos(a) * math.cos(c) * (s2 * s2)))
    return round(EARTH_DIAMETER_M * math.asin(math.sqrt(h)) * 1000) / 1000


def polygons_of(geojson) -> list:
    out = []

    def walk(g):
        if not g:
            return
        t = g.get("type")
        if t == "FeatureCollection":
            for f in g.get("features", []):
                walk(f)
        elif t == "Feature":
            walk(g.get("geometry"))
        elif t == "Polygon":
            out.append(g["coordinates"])
        elif t == "MultiPolygon":
            out.extend(g["coordinates"])
        elif t == "GeometryCollection":
            for x in g.get("geometries", []):
                walk(x)

    walk(geojson)
    return out


def _in_ring(lon: float, lat: float, ring) -> bool:
    inside, j = False, len(ring) - 1
    for i in range(len(ring)):
        xi, yi, xj, yj = ring[i][0], ring[i][1], ring[j][0], ring[j][1]
        if yi != yj and (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def in_polygons(lon: float, lat: float, polygons: list) -> bool:
    for poly in polygons:
        if _in_ring(lon, lat, poly[0]) and not any(_in_ring(lon, lat, hole) for hole in poly[1:]):
            return True
    return False


def nearest(lat: float, lon: float, targets: list) -> tuple[float, int]:
    """가장 가까운 대상까지의 거리와 그 위치 번호(같은 거리면 앞의 것)."""
    best, at = math.inf, -1
    for j, t in enumerate(targets):
        d = haversine_m(lat, lon, t["lat"], t["lon"])
        if d < best:
            best, at = d, j
    return best, at


def build_candidates(poi: list, stations: list, boundary: dict, masks: dict | None, dongs: dict | None, min_gap_m: float = MIN_GAP_EXISTING_M) -> tuple[list, list, dict]:
    """(최종 후보 목록(id 순), 원천 후보 전체 표, 필터 보고)를 돌려준다."""
    if not stations:
        raise ValueError("기존 대여소가 하나도 없습니다")
    boundary_polys = polygons_of(boundary)
    mask_polys = {}
    for ft in (masks or {}).get("features", []):
        mask_polys[ft["properties"].get("mask_category")] = polygons_of(ft)
    dong_polys = [(ft["properties"].get("dong_name") or ft["properties"].get("name") or ft["properties"].get("adm_nm") or NA, polygons_of(ft)) for ft in (dongs or {}).get("features", [])]

    src = [p for p in poi if p["category"] in SOURCE_CATEGORIES]
    density_src = [p for p in poi if p["category"] in DENSITY_CATEGORIES]
    table = []
    for p in src:
        inside = in_polygons(p["lon"], p["lat"], boundary_polys)
        zone = NA
        for m in MASK_CATEGORIES:
            if m in mask_polys and in_polygons(p["lon"], p["lat"], mask_polys[m]):
                zone = MASK_LABEL[m]
                break
        d_near, j = nearest(p["lat"], p["lon"], stations)
        dong = NA
        for name, polys in dong_polys:
            if in_polygons(p["lon"], p["lat"], polys):
                dong = name
                break
        table.append({**p, "inside": inside, "zone": zone, "d_near": d_near, "near_station": stations[j], "admin_dong": dong,
                      "passes": inside and zone == NA and d_near >= min_gap_m, "leader": -1, "members": []})

    # 50m 안의 후보는 하나로: 우선순위(종류, id) 순으로 훑으며 이미 대표가 된 후보의 50m 안이면 가장 가까운 대표에 합친다
    passing = [i for i, t in enumerate(table) if t["passes"]]
    order = sorted(passing, key=lambda i: (SOURCE_CATEGORIES.index(table[i]["category"]), table[i]["id"]))
    reps: list[int] = []
    for i in order:
        best, best_d = -1, math.inf
        for r in reps:
            d = haversine_m(table[i]["lat"], table[i]["lon"], table[r]["lat"], table[r]["lon"])
            if d < best_d:
                best, best_d = r, d
        if best >= 0 and best_d <= MERGE_WITHIN_M:
            table[i]["leader"] = best
        else:
            reps.append(i)
            table[i]["leader"] = i
    for i in passing:
        table[table[i]["leader"]]["members"].append(i)

    outcome: dict = {}
    for i, t in enumerate(table):
        if not t["inside"]:
            reason = "자치구 경계 밖"
        elif t["zone"] != NA:
            reason = f"제한구역 안: {t['zone']}"
        elif t["d_near"] < min_gap_m:
            reason = f"기존 대여소와 {min_gap_m:.0f}m 미만"
        elif t["leader"] != i:
            reason = f"50m 이내 중복 후보로 병합(대표 {table[t['leader']]['id']})"
        else:
            reason = NA
        t["is_candidate"] = reason == NA
        t["exclusion_reason"] = reason
        key = "최종 후보" if reason == NA else ("50m 이내 중복 후보로 병합" if reason.startswith("50m") else reason)
        outcome[key] = outcome.get(key, 0) + 1

    candidates = []
    for i, t in enumerate(table):
        if not t["is_candidate"]:
            continue
        density = sum(1 for q in density_src if q["id"] != t["id"] and haversine_m(t["lat"], t["lon"], q["lat"], q["lon"]) <= DENSITY_RADIUS_M)
        transit = t["category"] in TRANSIT_CATEGORIES
        candidates.append({
            "id": t["id"], "name": t["name"], "category": t["category"], "admin_dong": t["admin_dong"], "lon": t["lon"], "lat": t["lat"],
            "nearest_existing_m": t["d_near"], "nearest_existing_name": t["near_station"]["name"],
            "transit_hub": transit, "density_300m": density, "a_eligible_500m": bool(transit and t["d_near"] >= SPACING_A_M),
            "merged_count": len(t["members"]),
        })
    candidates.sort(key=lambda c: c["id"])
    by_cat: dict = {}
    for c in candidates:
        by_cat[c["category"]] = by_cat.get(c["category"], 0) + 1
    src_by_cat: dict = {}
    for t in table:
        src_by_cat[t["category"]] = src_by_cat.get(t["category"], 0) + 1
    report = {
        "poi_rows_total": len(poi), "existing_stations": len(stations), "source_candidates": len(src),
        "source_by_category": dict(sorted(src_by_cat.items())), "filter_outcome": outcome,
        "final_candidates": len(candidates), "final_by_category": dict(sorted(by_cat.items())),
        "strategy_a_eligible_500m": sum(1 for c in candidates if c["a_eligible_500m"]),
        "restricted_zones_used": [MASK_LABEL[m] for m in MASK_CATEGORIES if m in mask_polys],
        "rules": {"min_gap_existing_m": min_gap_m, "merge_within_m": MERGE_WITHIN_M, "density_radius_m": DENSITY_RADIUS_M, "merge_priority": SOURCE_CATEGORIES},
    }
    return candidates, table, report
