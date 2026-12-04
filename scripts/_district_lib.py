"""자치구 표준 자료를 다루는 공용 도구(변환·견본 생성·검증이 같이 쓴다).

거리 계산은 화면(app/js/engine/geo.js)과 같은 규칙이다: WGS84 하버사인(지름 12,742,017.6 m), 소수 3자리 반올림.
"""
from __future__ import annotations

import json
import math
import re
from pathlib import Path

import sys


def safe_console() -> None:
    """윈도우 콘솔(cp949)이 표시하지 못하는 글자가 섞여도 실행이 멈추지 않게 한다(그 글자만 '?'로 나온다)."""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors="replace")
        except (AttributeError, ValueError):
            pass


safe_console()

REPO = Path(__file__).resolve().parent.parent
APP = REPO / "app"
DATA = APP / "data"
DISTRICTS = DATA / "districts"
CONFIG = DATA / "app-config.json"
BOUNDARY_SOURCE = REPO / "data_sources" / "seoul_gu_boundaries"

ALTS = ["walk", "bike", "tt", "car", "bus", "rail", "taxi"]          # 대안 순서(고정). tt = 따릉이
TT = 2
STANDARD_FILES = ["boundary.geojson", "residents.json", "existing_stations.json", "candidates.json", "precomputed_summary.json"]
# 선택 파일. 넣었다면 precomputed_summary.json 의 optional_files 에 이름을 적어야 화면이 읽는다.
# indoor.json 은 3D 장면이 있는 자치구의 실내 기록이다(scripts/build_indoor_record.mjs).
# exclusion_masks.geojson 은 설치제한구역 도형이다(수면·공항·공원·군사). 있으면 지도에 직접 찍은 지점이 그 안인지 화면이 알려 준다.
OPTIONAL_FILES = ["dongs.geojson", "routes.json", "basemap.json", "indoor.json", "exclusion_masks.geojson"]
SCHEMA = {
    "residents": "bike-siting-sim/residents/v1", "stations": "bike-siting-sim/stations/v1",
    "candidates": "bike-siting-sim/candidates/v1", "summary": "bike-siting-sim/summary/v1",
}
# 팀 공통 모형 상수(4편). 자기 구의 4편이 다른 값을 썼다면 변환할 때 옵션으로 바꾼다.
MODEL_DEFAULTS = {"access_weight": 1.84, "walk_access_min_per_m": 0.016, "beta_time_per_min": {"access": -0.234, "neighborhood": -0.147}}
CANDIDATE_RULES = {"min_gap_existing_m": 200.0, "merge_within_m": 50.0, "spacing_new_m": 250.0, "spacing_a_ladder_m": [500.0, 400.0, 300.0, 250.0]}
EARTH_DIAMETER_M = 12742017.6


def read_json(path: Path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def write_json(path: Path, obj, compact: bool = True) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(obj, ensure_ascii=False, separators=(",", ":")) if compact else json.dumps(obj, ensure_ascii=False, indent=2)
    path.write_text(text + "\n", encoding="utf-8")


def district_of_branch(branch: str | None) -> str | None:
    """브랜치 이름에서 자치구 id를 읽는다. feat/<id> 가 팀 규칙이고, feature/<id> 로 써도 알아듣는다. 그 밖의 이름이면 None."""
    m = re.fullmatch(r"(?:feat|feature)/([a-z0-9_-]+)", (branch or "").strip())
    return m.group(1) if m else None


def haversine_m(lat: float, lon: float, lat2: float, lon2: float) -> float:
    deg = math.pi / 180
    a, b, c, d = lat * deg, lon * deg, lat2 * deg, lon2 * deg
    s1, s2 = math.sin((c - a) / 2), math.sin((d - b) / 2)
    h = min(1.0, max(0.0, s1 * s1 + math.cos(a) * math.cos(c) * (s2 * s2)))
    return round(EARTH_DIAMETER_M * math.asin(math.sqrt(h)) * 1000) / 1000


def nearest(point, targets):
    """point = [lon, lat], targets = [{lon, lat, ...}] → (거리 m, 대상). 대상이 없으면 (inf, None)."""
    best, hit = math.inf, None
    for t in targets:
        d = haversine_m(point[1], point[0], t["lat"], t["lon"])
        if d < best:
            best, hit = d, t
    return best, hit


def softmax(utilities):
    """화면의 softmax와 같은 순서: 최댓값을 빼고 지수를 취해 왼쪽부터 더한다. None은 선택 불가."""
    mx = max(u for u in utilities if u is not None)
    ex = [0.0 if u is None else math.exp(u - mx) for u in utilities]
    total = 0.0
    for e in ex:
        total += e
    return [e / total for e in ex]


# --- 경계 ---------------------------------------------------------------------------------------
def polygons_of(geojson) -> list:
    """GeoJSON(Feature, FeatureCollection, Geometry)에서 다각형 목록을 꺼낸다. 다각형 = [바깥 고리, 구멍...]"""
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
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def point_in_polygons(lon: float, lat: float, polygons) -> bool:
    for poly in polygons:
        if _in_ring(lon, lat, poly[0]) and not any(_in_ring(lon, lat, hole) for hole in poly[1:]):
            return True
    return False


def bbox_of(polygons):
    xs = [p[0] for poly in polygons for p in poly[0]]
    ys = [p[1] for poly in polygons for p in poly[0]]
    return min(xs), min(ys), max(xs), max(ys)


def area_km2(polygons) -> float:
    """대략의 넓이(평면 근사). 견본 자료의 개수를 정할 때만 쓴다."""
    total = 0.0
    for poly in polygons:
        ring = poly[0]
        lat0 = sum(p[1] for p in ring) / len(ring)
        kx, ky = 111.32 * math.cos(math.radians(lat0)), 110.57
        s = 0.0
        for i in range(len(ring)):
            x1, y1 = ring[i][0] * kx, ring[i][1] * ky
            x2, y2 = ring[(i + 1) % len(ring)][0] * kx, ring[(i + 1) % len(ring)][1] * ky
            s += x1 * y2 - x2 * y1
        total += abs(s) / 2
    return total


LEGACY_NATIONWIDE = REPO / "legacy_sim" / "dist" / "candidate" / "r20261005-1702" / "data" / "nationwide"


def boundary_index() -> list:
    """서울 25개 자치구 경계 목록. 저장소에 든 사본(data_sources/seoul_gu_boundaries)을 쓰고,
    사본이 없는데 레거시 시뮬레이터의 nationwide/districts 자료가 로컬에 있으면 거기서 바로 꺼내 온다."""
    path = BOUNDARY_SOURCE / "index.json"
    if not path.exists() and (LEGACY_NATIONWIDE / "district-index.json").exists():
        import subprocess
        import sys
        subprocess.run([sys.executable, str(REPO / "scripts" / "import_seoul_boundaries.py"), str(LEGACY_NATIONWIDE)], check=False, capture_output=True)
    return read_json(path)["districts"] if path.exists() else []


def find_boundary(name_or_code: str):
    """서울 자치구 이름('마포구')이나 시군구 코드('11440')로 경계 원본을 찾는다."""
    key = str(name_or_code).strip()
    for d in boundary_index():
        if key in (d["name"], d["code"], f"kr-{d['code']}"):
            return d, read_json(BOUNDARY_SOURCE / f"kr-{d['code']}.geojson")
    return None, None


def load_config() -> dict:
    return read_json(CONFIG)


def save_config(config: dict) -> None:
    CONFIG.write_text(json.dumps(config, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
