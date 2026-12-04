#!/usr/bin/env python3
"""강서구 자료를 웹 앱 형식으로 내보낸다(4·5편 파이썬 엔진을 그대로 불러 쓴다).

    python scripts/build_gangseo_data.py

필요한 로컬 폴더: step4_5_engine/, gangseo_base_inputs/ (그리고 app/data/world/gangseo/ — extract_legacy_world.py가 만든다)

만드는 파일
  app/data/model-params.json                       탄소·비용 계수(서울시 공통)
  app/data/districts/gangseo/residents.json        주민 100명: 보정된 효용, 좌표, 표시용 속성
  app/data/districts/gangseo/existing_stations.json 기존 대여소 195곳
  app/data/districts/gangseo/candidates.json       신규 대여소 후보 307곳
  app/data/districts/gangseo/boundary.geojson      자치구 경계
  app/data/districts/gangseo/dongs.geojson         행정동 경계
  app/data/districts/gangseo/routes.json           주민별 표시용 경로(도로망 최단경로)
  app/data/districts/gangseo/basemap.json          타일 없이도 보이는 바탕(주요 도로·수역·녹지)
  app/data/districts/gangseo/precomputed_summary.json  전략 A·B·C의 K별 선정 집합과 참고 수치
  tests/fixtures/parity_gangseo.json               JS 엔진 대조용 기준 벡터(임의 대여소 집합 포함)

모든 수치는 반올림하지 않고 전체 정밀도로 쓴다(6자리로 저장된 CSV에서 다시 읽으면 대조가 어긋난다).
"""
from __future__ import annotations

import heapq
import json
import math
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import _engine_env as env  # noqa: E402

REPO = env.REPO_ROOT
APP = REPO / "app"
OUT = APP / "data" / "districts" / "gangseo"
WORLD = APP / "data" / "world" / "gangseo"
FIXTURES = REPO / "tests" / "fixtures"
DISTRICT_ID = "gangseo"
K_MAX = 20
BOOT_SEED = 20261221
BOOT_REPS = 1000
ALTS = ["walk", "bike", "tt", "car", "bus", "rail", "taxi"]
SYNTH_NOTE = "합성 주민 자료다. 실제 개인이나 실제 거주지가 아니며, 집 위치는 통계에 맞춰 배정한 가상 지점이다."


def dump(path: Path, obj, indent=None) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(obj, ensure_ascii=False, allow_nan=False, indent=indent, separators=None if indent else (",", ":"))
    path.write_text(text + "\n", encoding="utf-8")
    print(f"  {path.relative_to(REPO).as_posix():58s} {path.stat().st_size / 1024:8.1f} KB")


def f(x) -> float:
    return float(x)


def hhmm_to_min(s: str) -> int:
    h, m = str(s).split(":")[:2]
    return int(h) * 60 + int(m)


# ---------------------------------------------------------------------------
# 고정 난수(브라우저와 같은 mulberry32)와 부트스트랩
# ---------------------------------------------------------------------------
def mulberry32(seed: int):
    a = seed & 0xFFFFFFFF

    def imul(x: int, y: int) -> int:
        return (x * y) & 0xFFFFFFFF

    def nxt() -> float:
        nonlocal a
        a = (a + 0x6D2B79F5) & 0xFFFFFFFF
        t = imul(a ^ (a >> 15), 1 | a)
        t = ((t + imul(t ^ (t >> 7), 61 | t)) & 0xFFFFFFFF) ^ t
        return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296.0

    return nxt


def bootstrap_indices(n: int, reps: int = BOOT_REPS, seed: int = BOOT_SEED) -> np.ndarray:
    rnd = mulberry32(seed)
    return np.array([[int(rnd() * n) for _ in range(n)] for _ in range(reps)], dtype=int)


def bootstrap_reference(idx: np.ndarray, dp: np.ndarray, ctx: dict, par) -> dict:
    """주민 단위 재표집. 재표집마다 합계를 다시 내 연간 값의 2.5·97.5 백분위(선형 보간)를 구한다."""
    dn = 2.0 * dp
    cand = np.asarray(ctx["direct_car"], dtype=bool)
    d_sub = np.asarray(ctx["d_km"], dtype=float) * par.bike_circuity
    ir = par.ir
    lca = par.lca_by_key["component_de_bortoli"]
    be_direct = np.where(cand, dn * d_sub * par.ef_weighted * ir, 0.0)
    be_survey = dn * d_sub * par.survey_g_per_pkm * ir
    reloc = dn * par.reloc_g_per_trip
    e_lca = dn * lca["per_trip_g"] + dn * d_sub * lca["per_km_g"]
    cols = {
        "delta_trips": dn, "er_official_direct_g": be_direct - reloc, "er_official_survey_g": be_survey - reloc,
        "er_lca_direct_g": be_direct - e_lca, "er_lca_survey_g": be_survey - e_lca,
    }
    out = {}
    k = par.weight * par.days
    for name, v in cols.items():
        sums = v[idx].sum(axis=1)                       # (reps,)
        scale = k if name == "delta_trips" else k / 1e6
        lo, hi = np.percentile(sums * scale, [2.5, 97.5])
        out[name] = {"p2_5": f(lo), "p97_5": f(hi), "mean": f((sums * scale).mean())}
    return out


# ---------------------------------------------------------------------------
# 표시용 경로: 강서구 도로망 최단경로(실제 이동 경로가 아니다)
# ---------------------------------------------------------------------------
KX, KY = 88160.0, 111320.0   # 레거시 3D와 같은 평면 근사(경도·위도 1도당 m)
JOIN_TOL_M = 25.0            # 끊어진 도로 조각을 잇는 허용 거리
SIMPLIFY_M = 4.0


def xy(p):
    return ((p[0] - 126.83) * KX, (37.565 - p[1]) * KY)


class RoadGraph:
    def __init__(self, roads: dict):
        self.index: dict = {}
        self.lonlat: list = []
        self.adj: list = []
        for feat in roads["features"]:
            g = feat["geometry"]
            lines = [g["coordinates"]] if g["type"] == "LineString" else g["coordinates"]
            for line in lines:
                for a, b in zip(line, line[1:]):
                    i, j = self._node(a), self._node(b)
                    if i != j:
                        self._edge(i, j)
        self.P = [xy(c) for c in self.lonlat]
        self._join_fragments()
        self.comp, sizes = self._components()
        self.main = max(range(len(sizes)), key=lambda c: sizes[c])
        self.main_share = sizes[self.main] / len(self.lonlat)
        self.grid = defaultdict(list)
        for i, (x, y) in enumerate(self.P):
            if self.comp[i] == self.main:
                self.grid[(int(x // 100), int(y // 100))].append(i)

    def _node(self, p) -> int:
        k = (round(p[0], 7), round(p[1], 7))
        i = self.index.get(k)
        if i is None:
            i = len(self.lonlat)
            self.index[k] = i
            self.lonlat.append(k)
            self.adj.append({})
        return i

    def _edge(self, i: int, j: int, d: float | None = None) -> None:
        if d is None:
            (xa, ya), (xb, yb) = xy(self.lonlat[i]), xy(self.lonlat[j])
            d = math.hypot(xa - xb, ya - yb)
        self.adj[i][j] = d
        self.adj[j][i] = d

    def _components(self):
        comp = [-1] * len(self.lonlat)
        sizes = []
        for s in range(len(comp)):
            if comp[s] >= 0:
                continue
            stack = [s]
            comp[s] = len(sizes)
            n = 0
            while stack:
                u = stack.pop()
                n += 1
                for v in self.adj[u]:
                    if comp[v] < 0:
                        comp[v] = len(sizes)
                        stack.append(v)
            sizes.append(n)
        return comp, sizes

    def _join_fragments(self) -> None:
        """자료를 경계에서 자르고 단순화하면서 끊어진 조각을, 가까운 꼭짓점끼리 이어 붙인다(표시 목적)."""
        comp, _ = self._components()
        cell = JOIN_TOL_M
        grid = defaultdict(list)
        for i, (x, y) in enumerate(self.P):
            grid[(int(x // cell), int(y // cell))].append(i)
        for i, (x, y) in enumerate(self.P):
            cx, cy = int(x // cell), int(y // cell)
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    for j in grid.get((cx + dx, cy + dy), ()):
                        if j <= i or comp[i] == comp[j] or j in self.adj[i]:
                            continue
                        d = math.hypot(x - self.P[j][0], y - self.P[j][1])
                        if d <= JOIN_TOL_M:
                            self._edge(i, j, d)

    def nearest(self, lonlat) -> tuple:
        x, y = xy(lonlat)
        cx, cy = int(x // 100), int(y // 100)
        best, bd = -1, float("inf")
        for r in range(0, 40):
            for dx in range(-r, r + 1):
                for dy in range(-r, r + 1):
                    if max(abs(dx), abs(dy)) != r:
                        continue
                    for i in self.grid.get((cx + dx, cy + dy), ()):
                        d = math.hypot(x - self.P[i][0], y - self.P[i][1])
                        if d < bd:
                            best, bd = i, d
            if best >= 0 and bd <= r * 100:
                break
        return best, bd

    def route(self, a: int, b: int) -> list | None:
        dist = {a: 0.0}
        prev: dict = {}
        heap = [(0.0, a)]
        while heap:
            d, u = heapq.heappop(heap)
            if u == b:
                break
            if d > dist.get(u, float("inf")):
                continue
            for v, w in self.adj[u].items():
                nd = d + w
                if nd < dist.get(v, float("inf")):
                    dist[v] = nd
                    prev[v] = u
                    heapq.heappush(heap, (nd, v))
        if b not in dist:
            return None
        path = [b]
        while path[-1] != a:
            path.append(prev[path[-1]])
        return path[::-1]


def simplify(points: list, tol: float = SIMPLIFY_M) -> list:
    """Douglas–Peucker(평면 근사 좌표 기준)."""
    if len(points) < 3:
        return points
    P = [xy(p) for p in points]
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        i, j = stack.pop()
        (x1, y1), (x2, y2) = P[i], P[j]
        dx, dy = x2 - x1, y2 - y1
        den = math.hypot(dx, dy) or 1e-9
        far, fd = -1, tol
        for k in range(i + 1, j):
            d = abs(dy * (P[k][0] - x1) - dx * (P[k][1] - y1)) / den
            if d > fd:
                far, fd = k, d
        if far >= 0:
            keep[far] = True
            stack += [(i, far), (far, j)]
    return [p for p, k in zip(points, keep) if k]


def simplify_ring(ring: list, tol: float) -> list:
    """닫힌 고리는 시작점에서 가장 먼 점에서 둘로 나눠 각각 단순화한다(시작점과 끝점이 같아 그대로는 단순화할 수 없다)."""
    if len(ring) < 5:
        return ring
    P = [xy(p) for p in ring]
    far = max(range(len(ring)), key=lambda k: math.hypot(P[k][0] - P[0][0], P[k][1] - P[0][1]))
    return simplify(ring[:far + 1], tol)[:-1] + simplify(ring[far:], tol)


def path_length_m(points: list) -> float:
    P = [xy(p) for p in points]
    return sum(math.hypot(a[0] - b[0], a[1] - b[1]) for a, b in zip(P, P[1:]))


def build_routes(res, graph: RoadGraph) -> dict:
    out = {}
    stats = {"routed": 0, "straight": 0, "max_snap_m": 0.0}
    for r in res.itertuples():
        home = [f(r.home_x_lon), f(r.home_y_lat)]
        place = [f(r.place_x_lon), f(r.place_y_lat)]
        a, da = graph.nearest(home)
        b, db = graph.nearest(place)
        straight = path_length_m([home, place])
        nodes = graph.route(a, b) if a >= 0 and b >= 0 else None
        pts = None
        if nodes is not None and da <= 400 and db <= 400:
            pts = [home] + [list(graph.lonlat[i]) for i in nodes] + [place]
            pts = simplify(pts)
            if path_length_m(pts) > 4.0 * straight + 400:      # 지나치게 돌아가면 직선으로 둔다
                pts = None
        if pts is None:
            pts = [home, place]
            stats["straight"] += 1
        else:
            stats["routed"] += 1
            stats["max_snap_m"] = max(stats["max_snap_m"], da, db)
        out[r.resident_id] = {
            "path": [[round(p[0], 6), round(p[1], 6)] for p in pts[1:-1]],   # 양 끝(집·목적지)은 주민 자료의 좌표를 쓴다
            "length_m": round(path_length_m(pts), 1),
            "routed": len(pts) > 2,
        }
    return out, stats


# ---------------------------------------------------------------------------
# 바탕 지도(타일 없이도 읽히게)
# ---------------------------------------------------------------------------
MAJOR = {"motorway", "trunk", "primary", "secondary", "tertiary", "motorway_link", "trunk_link", "primary_link"}


def round_coords(c, nd=5):
    if isinstance(c[0], (int, float)):
        return [round(c[0], nd), round(c[1], nd)]
    return [round_coords(x, nd) for x in c]


def build_basemap() -> dict:
    roads = json.loads((WORLD / "roads.json").read_text(encoding="utf-8"))
    water = json.loads((WORLD / "water.json").read_text(encoding="utf-8"))
    green = json.loads((WORLD / "greenspaces.json").read_text(encoding="utf-8"))
    lines = []
    for ft in roads["features"]:
        hw = ft["properties"].get("highway")
        if hw not in MAJOR:
            continue
        g = ft["geometry"]
        for line in ([g["coordinates"]] if g["type"] == "LineString" else g["coordinates"]):
            s = simplify(line, 6.0)
            if len(s) >= 2:
                lines.append({"k": "a" if hw in ("motorway", "trunk", "primary") else "b", "c": round_coords(s)})

    def polys(fc, min_area_m2):
        out = []
        for ft in fc["features"]:
            g = ft["geometry"]
            parts = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"] if g["type"] == "MultiPolygon" else []
            for poly in parts:
                ring = poly[0]
                P = [xy(p) for p in ring]
                area = abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(P, P[1:] + P[:1]))) / 2.0
                if area < min_area_m2:
                    continue
                s = simplify_ring(ring, 8.0)
                if len(s) >= 4:
                    out.append(round_coords(s))
        return out

    return {
        "schema": "bike-siting-sim/basemap/v1",
        "attribution": "© OpenStreetMap contributors (ODbL) · 서울특별시",
        "note": "타일 서버 없이도 지도가 읽히도록 줄여 담은 바탕 도형. 표시용이다.",
        "roads": lines, "water": polys(water, 2000.0), "green": polys(green, 15000.0),
    }


# ---------------------------------------------------------------------------
def main() -> None:
    if not (WORLD / "roads.json").is_file():
        sys.exit("app/data/world/gangseo/roads.json이 없다. 먼저 python scripts/extract_legacy_world.py 를 실행한다.")
    run_dir = env.prepare_engine_run()
    E = env.import_engine(run_dir)
    sc4, sm, s5, bsc, cf, ce, opt = (E[k] for k in ("sc4", "sm", "s5", "bsc", "cf", "ce", "opt"))
    state = cf.load_base_state()
    ctx, res, util = state["ctx"], state["inputs"]["residents"], state["util"]
    ref5 = s5.load_ref5()
    par = ce.CarbonParams(ref5=ref5, policy=state["inputs"]["policy"])
    pool = bsc.candidate_pool()
    geo = cf.Geometry(state, pool)
    scn = cf.Scenario(state)
    pol = state["inputs"]["policy"]
    kim = ctx["ref"]["kim2021_sp_logit"]
    n = ctx["n"]
    print("내보내기:")

    # ---- 공통 계수 -----------------------------------------------------------
    ops = ref5["operations_gangseo_2026_06"]
    params = {
        "schema": "bike-siting-sim/model-params/v1",
        "source": "step5_reference_tables.json(리서치 보고서 전사본)에서 carbon_and_cost_engine.CarbonParams가 읽은 값",
        "legs_per_day": int(s5.LEGS_PER_DAY), "weekdays_per_year": f(s5.WEEKDAYS_PER_YEAR),
        "bike_circuity": par.bike_circuity, "car_circuity": par.car_circuity,
        "ef_gasoline_g_per_pkm": par.ef_gasoline, "ef_diesel_g_per_pkm": par.ef_diesel,
        "ef_weighted_g_per_pkm": par.ef_weighted, "occupancy": par.occupancy,
        "survey_car_share_pct": par.survey_car_share_pct, "survey_g_per_pkm": par.survey_g_per_pkm,
        "share_gasoline": par.share_gasoline, "share_diesel": par.share_diesel,
        "ir": par.ir, "reloc_g_per_trip": par.reloc_g_per_trip,
        "lca_base": ce.LCA_BASE,
        "lca_levels": [{"key": lv["key"], "label": lv["label"], "per_trip_g": f(lv["per_trip_g"]), "per_km_g": f(lv["per_km_g"])}
                       for lv in par.lca_levels],
        "tool18_bus_g_per_pkm": par.tool18_bus_g_per_pkm, "tool18_metro_g_per_pkm": par.tool18_metro_g_per_pkm,
        "seoul_column_g_per_km": par.seoul_column_g_per_km,
        "station_opex_krw": par.station_opex_krw, "bikes_per_station": int(s5.BIKES_PER_STATION),
        "bike_price_krw": par.bike_price_levels_krw, "bike_life_years": par.bike_life_years,
        "trip_budget_krw": par.trip_budget_krw, "trip_net_fiscal_krw": par.trip_net_fiscal_krw,
        "chungnam_krw_per_t": list(par.chungnam_krw_per_t),
        "ops_weekday_rentals": f(ops["weekday_21day_mean"]), "ops_stations": f(ops["stations"]),
        "ops_rentals_per_station_weekday": f(ops["weekday_21day_mean"]) / f(ops["stations"]),
        "methodology": "외부사업 방법론 07A-009-Ver02(산정식), 따릉이 외부사업 사업계획서 Version 04(계수)",
    }
    dump(APP / "data" / "model-params.json", params, indent=1)

    # ---- 주민 ---------------------------------------------------------------
    avail = util["avail"]
    U = np.where(avail, np.nan_to_num(util["V"]) + sm.const_matrix(ctx, state["constants"]), -np.inf)
    beta = {"access": f(kim["access_model_table8"]["travel_time_per_min"]),
            "neighborhood": f(kim["neighborhood_model_table9"]["travel_time_per_min"])}
    min_per_m = f(pol["walk_access_circuity"]) / (f(pol["walk_access_speed_kmh"]) * 1000.0 / 60.0)
    assert abs(min_per_m - scn.min_per_m) == 0.0
    pop = s5.load_population()
    residents = []
    for i, r in enumerate(res.itertuples()):
        model = bool(ctx["model"][i])
        row = {
            "id": r.resident_id, "uuid": r.uuid,
            "sex": r.sex_label, "age_band": r.age_band6, "occupation": r.occupation4,
            "commutes": r.commute_status == "함", "scope": r.scope,
            "home": [f(r.home_x_lon), f(r.home_y_lat)], "place": [f(r.place_x_lon), f(r.place_y_lat)],
            "place_name": r.place_name, "place_category": r.place_category, "purpose": r.purpose_class,
            "depart": r.departure_time, "return_depart": r.return_departure_time,
            "baseline_mode": r.baseline_travel_mode, "base_alt": r.base_alt if r.base_alt in ALTS else None,
            "model": model, "model_type": r.model_type if model else None,
            "direct_car": bool(ctx["direct_car"][i]), "straight_m": f(r.straight_distance_m),
            "h0": f(ctx["nb_home_m"][i]), "g0": f(ctx["nb_place_m"][i]),
            "nearest_home_station": r.nb_home_id, "nearest_place_station": r.nb_place_id,
            "U": [f(u) if np.isfinite(u) else None for u in U[i]] if model else None,
            "travel_min": {a: round(f(util["times"][a][i]), 3) for a in ("walk", "bike", "car", "bus", "rail", "taxi")},
        }
        if model:
            # 로더 자체 점검용: 파이썬이 낸 AS-IS 확률
            row["check_p_asis"] = [f(p) for p in scn.P_asis[i]]
        residents.append(row)
    dump(OUT / "residents.json", {
        "schema": "bike-siting-sim/residents/v1", "district_id": DISTRICT_ID, "synthetic_notice": SYNTH_NOTE,
        "population": {"population_13_plus": pop["population_13_plus"], "sample_size": pop["sample_size"],
                       "weight_per_resident": pop["weight_per_resident"], "reference_year": pop["reference_year"]},
        "model": {
            "name": "보정된 다항 로짓(4편)", "version": sm.MODEL_VERSION, "alternatives": ALTS,
            "access_weight": f(state["settings"]["access_weight"]), "walk_access_min_per_m": min_per_m,
            "beta_time_per_min": beta,
            "utility_note": "U는 보정 상수까지 더한 대안별 효용(AS-IS 접근거리 기준). 따릉이 효용만 접근·이탈 거리 합 a에 따라 "
                            "U_tt(a) = U_tt + beta_time × access_weight × walk_access_min_per_m × (a − (h0 + g0)) 로 바뀐다. null은 선택 불가.",
        },
        "residents": residents,
    })

    # ---- 기존 대여소·후보 ------------------------------------------------------
    ex = s5.load_existing_stations(s5.load_poi())
    stations = [{"id": r.id, "name": r.name, "lon": f(r.lon), "lat": f(r.lat)} for r in ex.itertuples()]
    dump(OUT / "existing_stations.json", {"schema": "bike-siting-sim/stations/v1", "district_id": DISTRICT_ID,
                                           "source": "서울시 공공자전거 대여소 정보(3편 POI 표의 '기존 따릉이 대여소')", "stations": stations})
    cands = []
    for r in pool.itertuples():
        cands.append({
            "id": r.poi_id, "name": r.name, "category": r.category, "admin_dong": r.admin_dong,
            "lon": f(r.lon), "lat": f(r.lat),
            "nearest_existing_m": f(r.nearest_existing_station_m), "nearest_existing_name": r.nearest_existing_station_name,
            "transit_hub": bool(str(r.is_transit_hub).lower() == "true" or r.is_transit_hub is True),
            "density_300m": int(float(r.density_shop_office_300m)),
            "a_eligible_500m": bool(str(r.strategy_a_eligible_500m).lower() == "true" or r.strategy_a_eligible_500m is True),
            "merged_count": int(float(r.merged_member_count)),
        })
    filt = json.loads((run_dir / "working" / "step5_candidate_filter_report.json").read_text(encoding="utf-8"))
    dump(OUT / "candidates.json", {
        "schema": "bike-siting-sim/candidates/v1", "district_id": DISTRICT_ID,
        "rules": {"min_gap_existing_m": f(s5.MIN_GAP_EXISTING_M), "merge_within_m": f(s5.MERGE_WITHIN_M),
                  "spacing_new_m": f(s5.SPACING_BC_M), "spacing_a_ladder_m": [f(x) for x in s5.SPACING_A_RELAX_LADDER_M]},
        "filter_report": filt, "order_note": "배열 순서(= 후보 번호)는 id의 코드포인트 정렬 순서다.",
        "candidates": cands,
    })

    # ---- 경계·행정동 ----------------------------------------------------------
    for src, dst in (("inputs/poi/boundary.geojson", "boundary.geojson"), ("inputs/poi/gangseo_admin_dongs.geojson", "dongs.geojson")):
        data = (run_dir / src).read_bytes()
        (OUT / dst).write_bytes(data)
        print(f"  {(OUT / dst).relative_to(REPO).as_posix():58s} {len(data) / 1024:8.1f} KB")

    # ---- 표시용 경로·바탕 -------------------------------------------------------
    graph = RoadGraph(json.loads((WORLD / "roads.json").read_text(encoding="utf-8")))
    routes, rstat = build_routes(res, graph)
    dump(OUT / "routes.json", {
        "schema": "bike-siting-sim/routes/v1", "district_id": DISTRICT_ID,
        "note": "화면 재생용 경로다. 강서구 도로 자료에서 구한 최단경로이며 실제 이동 경로가 아니다. "
                "path는 집과 목적지 사이의 중간 꼭짓점만 담는다.",
        "stats": {**rstat, "graph_main_component_share": round(graph.main_share, 4), "join_tolerance_m": JOIN_TOL_M},
        "routes": routes,
    })
    dump(OUT / "basemap.json", build_basemap())

    # ---- 전략 A·B·C의 K별 선정 집합 --------------------------------------------
    ids = geo.cand_ids
    strategies = {s: {} for s in "ABC"}
    a_levels = {}
    reference = {}
    stored = {}
    import pandas as pd
    sel_csv = pd.read_csv(run_dir / "step5_selected_stations_by_strategy.csv", encoding="utf-8-sig", keep_default_na=False)
    for (k, s), g in sel_csv.groupby(["k_budget", "strategy"]):
        stored[(int(k), s)] = g.sort_values("selection_order")["poi_id"].tolist()

    def ref_metrics(sel: list) -> dict:
        ev = opt.evaluate(scn, geo, par, sel)
        m = ev["metrics"]
        cost = par.station_annual_cost_krw(len(sel))
        to_t = par.to_annual_t
        row = {"n_stations": len(sel), "delta_trips_per_year": m["delta_trips"] * par.annual_factor(),
               "share_car_candidates_pct": m["share_car_candidates_pct"], "share_car_pkm_pct": m["share_car_pkm_pct"],
               "er_official_direct_t": to_t(m["er_official_direct_g"]), "er_official_survey_t": to_t(m["er_official_survey_g"]),
               "er_lca_direct_t": to_t(m[f"er_lca_direct_g__{ce.LCA_BASE}"]), "er_lca_survey_t": to_t(m[f"er_lca_survey_g__{ce.LCA_BASE}"]),
               "annual_cost_krw": cost}
        return row

    for k in range(1, K_MAX + 1):
        out = opt.run_strategies(state, scn, par, pool, geo, k, "base")
        reference[str(k)] = {}
        for s in "ABC":
            sel = out[s]["sel"]
            sel_ids = [ids[c] for c in sel]
            if (k, s) in stored and stored[(k, s)] != sel_ids:
                sys.exit(f"K={k} 전략 {s}: 다시 고른 집합이 5편 저장 산출물과 다르다")
            strategies[s][str(k)] = sel_ids
            reference[str(k)][s] = ref_metrics(sel)
        a_levels[str(k)] = [f(x) for x in out["A"]["levels"]]
    optrep = json.loads((run_dir / "working" / "step5_optimization_report.json").read_text(encoding="utf-8"))
    asis = sm.scenario_metrics(ctx, scn.P_asis)
    dump(OUT / "precomputed_summary.json", {
        "schema": "bike-siting-sim/summary/v1", "district_id": DISTRICT_ID, "status": "ready",
        "generated_by": "scripts/build_gangseo_data.py (4·5편 파이썬 엔진 호출)",
        # 화면은 여기 적힌 선택 파일만 요청한다. indoor.json(3D 실내 기록)은 scripts/build_indoor_record.mjs 가 따로 만든다.
        "optional_files": ["dongs.geojson", "routes.json", "basemap.json"] + [name for name in ("indoor.json", "exclusion_masks.geojson") if (OUT / name).exists()],
        "counts": {"residents": n, "model_residents": int(ctx["model"].sum()), "car_candidates": int(np.sum(ctx["direct_car"])),
                   "existing_stations": len(stations), "candidates": len(cands)},
        "asis": {k: f(v) for k, v in asis.items()},
        "strategy_labels": {"A": "기존 입지 기준(대중교통 거점, 500m 이격, 상권 밀도순)", "B": "총 이용량 극대화", "C": "승용차 대체 순감축 극대화"},
        "strategies": strategies, "strategy_a_spacing_levels_m": a_levels,
        "strategy_note": "K=5·10·15·20은 5편 저장 산출물과 같은 집합이다. 나머지 K는 같은 알고리즘(탐욕 + 1-교환, 임의 출발 20개)으로 다시 골랐다. "
                         "전략 C는 순감축을 늘리는 후보가 없으면 더 고르지 않는다.",
        "reference_metrics": reference,
        "sample_dependence_k10": optrep.get("split_sample_check_K10"),
        "concentration_k10": optrep.get("concentration_K10"),
        "scale_check": optrep.get("scale_check"),
    })

    # ---- 대조용 기준 벡터 --------------------------------------------------------
    def rand_subset(tag: str, size: int) -> list:
        order = sorted(range(len(ids)), key=lambda c: sc4.crn_uniform("web_parity", ids[c], tag, 0))
        return order[:size]

    cases = [("empty", []), ("all_307", list(range(len(ids))))]
    for k in (3, 5, 10, 15, 20):
        for s in "ABC":
            cases.append((f"strategy_{s}_K{k}", [ids.index(p) for p in strategies[s][str(k)]]))
    for r in range(40):
        size = 1 + int(sc4.crn_uniform("web_parity_size", str(r), "size", 0) * 25)
        cases.append((f"random_{r:02d}_n{size}", rand_subset(f"r{r}", size)))
    for r in range(12):
        cases.append((f"single_{r:02d}", rand_subset(f"s{r}", 1)))
    rev = [ids.index(p) for p in strategies["C"]["10"]][::-1]
    cases.append(("strategy_C_K10_reversed", rev))
    boot_idx = bootstrap_indices(n)
    fixture_cases = []
    for name, sel in cases:
        ev = opt.evaluate(scn, geo, par, sel)
        m = ev["metrics"]
        nst = len(sel)
        cost = par.station_annual_cost_krw(nst)
        annual = {
            "delta_trips_per_year": m["delta_trips"] * par.annual_factor(),
            "er_official_direct_t": par.to_annual_t(m["er_official_direct_g"]),
            "er_official_survey_t": par.to_annual_t(m["er_official_survey_g"]),
            "er_lca_direct_t": par.to_annual_t(m[f"er_lca_direct_g__{ce.LCA_BASE}"]),
            "er_lca_survey_t": par.to_annual_t(m[f"er_lca_survey_g__{ce.LCA_BASE}"]),
            "annual_cost_krw": cost,
        }
        for key in ("er_official_direct_t", "er_official_survey_t", "er_lca_direct_t", "er_lca_survey_t"):
            v = ce.cost_per_ton(cost, annual[key])
            annual["cost_per_t__" + key] = None if isinstance(v, str) else f(v)
        factor, cap_trips, per_station = opt.throughput_cap_factor(par, ref5, nst, m["delta_trips"])
        case = {
            "name": name, "selection": [ids[c] for c in sel],
            "p_tt_post": [f(x) for x in ev["p_tt_post"]], "dp_tt": [f(x) for x in ev["dp_tt"]],
            "metrics": {k: f(v) for k, v in m.items()}, "annual": annual,
            "throughput_cap": {"factor": f(factor), "cap_trips_per_day": f(cap_trips), "per_station": f(per_station)},
        }
        if name in ("empty", "all_307") or name.startswith(("strategy_", "random_0")):
            case["h_post"] = [f(x) for x in ev["h_post"]]
            case["g_post"] = [f(x) for x in ev["g_post"]]
            case["home_new_idx"] = [int(x) for x in ev["home_new_idx"]]
            case["place_new_idx"] = [int(x) for x in ev["place_new_idx"]]
        if name in ("empty", "strategy_A_K10", "strategy_B_K10", "strategy_C_K10", "all_307"):
            case["P_post"] = [[f(x) for x in row] for row in ev["P_post"]]
            case["bootstrap"] = bootstrap_reference(boot_idx, ev["dp_tt"], ctx, par)
        fixture_cases.append(case)
    FIXTURES.mkdir(parents=True, exist_ok=True)
    dump(FIXTURES / "parity_gangseo.json", {
        "schema": "bike-siting-sim/parity-fixture/v1",
        "generated_by": "scripts/build_gangseo_data.py",
        "environment": {"python": sys.version.split()[0], "numpy": np.__version__},
        "tolerance_note": "|JS − Python| ≤ 1e-6 × max(1, |Python|). 확률·거리는 사실상 0에 가깝게 맞는다.",
        "asis": {"P": [[f(x) for x in row] for row in scn.P_asis], "h0": [f(x) for x in geo.h0], "g0": [f(x) for x in geo.g0]},
        "bootstrap": {"seed": BOOT_SEED, "reps": BOOT_REPS, "prng": "mulberry32", "percentile": "numpy linear",
                      "first_indices": [int(x) for x in boot_idx[0][:20]]},
        "cases": fixture_cases,
    })
    print(f"완료: 주민 {n}명, 후보 {len(cands)}곳, 전략 집합 K=1~{K_MAX}, 대조 사례 {len(fixture_cases)}개, 경로 {rstat}")


if __name__ == "__main__":
    main()
