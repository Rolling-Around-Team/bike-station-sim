"""4편 모형(실증 기저율 → 효용 → 상수 보정)을 자치구 한 곳의 입력에 적용한다.

강서구 4편 코드(step4_model.py)와 같은 식을 같은 순서로 계산한다. 표준 라이브러리만 쓴다.

계산 순서
1. 기저율: 서울서베이 2023 따릉이 이용률(성×연령)을 자치구/서울 오즈비로 옮기고, 학력·직업·평소 수단의 상대 오즈비를
   주민별로 평균해 더한 뒤, 전체 평균이 유지되도록 상수 하나를 이분법으로 맞춘다. 여기에 이용 목적 비중을 곱한다.
2. 효용: 김지윤 외(2021) SP 로짓 계수(접근통행 Table 8, 생활권통행 Table 9)에 수단별 시간·비용을 넣는다.
   따릉이는 자전거 계수에서 성·연령·보유 항을 빼고 기저율 항(psi)을 넣으며, 대여소까지 걷는 시간에 가중을 준다.
3. 보정: Rakow 외(2024) 식 1로 대안 상수와 따릉이 집단 상수를 목표 비중에 맞춘다.
"""
from __future__ import annotations

import copy
import math
from collections import Counter, defaultdict

ALTS = ["walk", "bike", "tt", "car", "bus", "rail", "taxi"]
IDX = {a: i for i, a in enumerate(ALTS)}
TT = IDX["tt"]
PAPER_NAME = {"bike": "Bike", "bus": "Bus", "rail": "Subway", "car": "Auto", "taxi": "Taxi"}
MODEL_TYPES = ["neighborhood", "access"]
NONBIKE_ALTS = {"neighborhood": ["walk", "car", "bus", "rail", "taxi"], "access": ["walk", "car", "bus", "taxi"]}
CAL_ALTS = {"neighborhood": ["bike", "car", "bus", "rail", "taxi"], "access": ["bike", "car", "bus", "taxi"]}
NA = "해당없음"
MODEL_VERSION = "gangseo_step4_asis_v1"       # 식과 상수가 강서구 4편과 같다는 표시

# 4편의 설계 상수
QUAL_STEP = 0.1
QUAL_CAP = 0.4
MIN_BIKE_TARGET = 0.001
RAKE_MIN_RESIDENTS = 3
CAL_TOL = 1e-6
CAL_MAX_ITER = 3000
LICENSE_MIN_AGE = 18
CAR_MIN_AGE = 19
AGE_40_UNDER = 40
COMMUTE_BIKE_YEARS = ["2023", "2024", "2025"]
QUAL_GROUPS = ["shared_bicycle", "bicycle", "walking", "car_van", "transit"]
QUAL_TO_ALTS = {"shared_bicycle": ["tt"], "bicycle": ["bike"], "walking": ["walk"], "car_van": ["car"], "transit": ["bus", "rail"]}
MODE_CAR = "승용차,승합차(벤)"
MODE_BIKE = "자전거"


# ---------------------------------------------------------------------------------------------------
def sigmoid(x: float) -> float:
    return 0.5 * (1.0 + math.tanh(0.5 * x))


def logit(p: float) -> float:
    return math.log(p) - math.log1p(-p)


def odds(p: float) -> float:
    return p / (1.0 - p)


def smooth(rate_pct: float, n: float) -> float:
    """평활 p = (r/100·n + 0.5)/(n + 1)."""
    return (float(rate_pct) / 100.0 * float(n) + 0.5) / (float(n) + 1.0)


def mean(values) -> float:
    values = list(values)
    return math.fsum(values) / len(values)


def table_rows(block: dict) -> dict:
    fields = block["_fields"]
    return {key: dict(zip(fields, values)) for key, values in block.items() if key != "_fields"}


def nested_table_rows(block: dict) -> dict:
    fields = block["_fields"]
    return {outer: {k: dict(zip(fields, v)) for k, v in inner.items()} for outer, inner in block.items() if outer != "_fields"}


# ---------------------------------------------------------------------------------------------------
# 1. 실증 기저율
# ---------------------------------------------------------------------------------------------------
def _aux_dimension(name: str, detail_vals: list, group_vals, table: dict) -> dict:
    """보조 차원(학력·직업·평소 수단) 하나. 주민 3명 이상인 범주는 그대로, 그보다 적은 범주는 묶음으로 합친다."""
    counts = Counter(v for v in detail_vals if v != NA)
    for c in counts:
        if c not in table:
            raise KeyError(f"{name}: 서울서베이 표에 없는 범주 '{c}'")
    detail_rate = {c: smooth(table[c]["ttareungi_pct"], table[c]["n"]) for c in table}
    keys: list = [None] * len(detail_vals)
    key_rate: dict = {}
    for i, c in enumerate(detail_vals):
        if c != NA and counts[c] >= RAKE_MIN_RESIDENTS:
            keys[i] = f"세부:{c}"
            key_rate[keys[i]] = detail_rate[c]
    if group_vals is not None:
        small: dict = defaultdict(list)
        for i, c in enumerate(detail_vals):
            if c != NA and counts[c] < RAKE_MIN_RESIDENTS:
                small[group_vals[i]].append(i)
        for g in sorted(small):
            idx = small[g]
            if len(idx) < RAKE_MIN_RESIDENTS:
                continue
            cats = sorted({detail_vals[i] for i in idx})
            wsum = sum(float(table[c]["n"]) for c in cats)
            rate = sum(float(table[c]["n"]) * detail_rate[c] for c in cats) / wsum
            for i in idx:
                keys[i] = f"묶음:{g}"
            key_rate[f"묶음:{g}"] = rate
    return {"name": name, "keys": keys, "key_rate": key_rate, "detail_rate": detail_rate}


def compute_priors(res: list, ref: dict, profile: dict) -> dict:
    """주민별 따릉이 이용 기저율. res: 주민 dict 목록(inputs.derive_residents의 결과)."""
    tt = ref["seoul_survey_2023_ttareungi"]
    basic = table_rows(tt["basic"])
    sexage = nested_table_rows(tt["sex_age"])
    n = len(res)
    district = profile["seoul_survey_2023_ttareungi"]
    p_gu = smooth(district["ttareungi_pct"], district["n"])
    p_se = smooth(basic["서울 전체"]["ttareungi_pct"], basic["서울 전체"]["n"])
    or_region = odds(p_gu) / odds(p_se)
    ln_or = math.log(or_region)
    p_sa = [smooth(sexage[r["age_band6"]][r["sex_label"]]["ttareungi_pct"], sexage[r["age_band6"]][r["sex_label"]]["n"]) for r in res]
    L0 = [logit(p) + ln_or for p in p_sa]
    dims = [
        _aux_dimension("education", [r["education_dq1"] for r in res], [r["education4"] for r in res], table_rows(tt["education_dq1"])),
        _aux_dimension("occupation", [r["occupation_dq3"] for r in res], [r["occupation4"] for r in res], table_rows(tt["occupation_dq3"])),
        _aux_dimension("commute_mode", [r["q17b_group"] for r in res], None, table_rows(tt["by_commute_main_mode"])),
    ]
    logit_ref = logit(p_se)
    shift = []
    for i in range(n):
        vals = [logit(d["key_rate"][d["keys"][i]]) - logit_ref for d in dims if d["keys"][i] is not None]
        shift.append(mean(vals) if vals else 0.0)
    goal = mean(sigmoid(x) for x in L0)
    lo, hi = -30.0, 30.0
    for _ in range(200):
        mid = 0.5 * (lo + hi)
        if mean(sigmoid(L0[i] + shift[i] + mid) for i in range(n)) < goal:
            lo = mid
        else:
            hi = mid
    k_level = 0.5 * (lo + hi)
    p_user = [sigmoid(L0[i] + shift[i] + k_level) for i in range(n)]
    use = tt["use_reason_share_pct"]["ttareungi_users"]
    share = {
        "commute_transfer": (float(use["통학·통근"]) + float(use["대중교통 환승"])) / 100.0,
        "near_errand": float(use["근거리 교통수단"]) / 100.0,
        "leisure": float(use["레저용"]) / 100.0,
    }
    p_practical = [p_user[i] * share[res[i]["purpose_class"]] for i in range(n)]
    return {
        "p_user": p_user, "p_practical": p_practical, "region_odds_ratio": or_region, "level_constant_k": k_level,
        "purpose_share": share, "rake_keys": {d["name"]: d["keys"] for d in dims},
        "mean_prior_user_rate_pct": 100.0 * mean(p_user), "mean_sexage_region_rate_pct": 100.0 * goal,
    }


# ---------------------------------------------------------------------------------------------------
# 2. 효용
# ---------------------------------------------------------------------------------------------------
def bike_target_config(ref: dict, profile: dict) -> dict:
    """개인 자전거 + 따릉이 합계의 목표 비중. 통근은 자치구의 통근 자전거 분담률(3개년 평균), 나머지는 KTDB 목적별 값."""
    years = profile["commute_bike_share_pct"]
    vals = [float(years[y]) for y in COMMUTE_BIKE_YEARS]
    commute = sum(vals) / len(vals)
    ktdb = ref["ktdb_2025_prelim"]["bike_share_by_purpose_3city_pct"]
    return {"bike_target_commute_pct": commute,
            "by_purpose_pct": {"commute_transfer": commute, "near_errand": float(ktdb["쇼핑"]), "leisure": float(ktdb["여가"])}}


def qualitative_modifiers(rids: list, items: list) -> tuple[list, list]:
    """주민 서술에서 뽑은 정성 보정(항목당 0.1 로짓, 대안군별 ±0.4 한도). 라벨 파일이 없으면 전부 0이다."""
    pos = {rid: i for i, rid in enumerate(rids)}
    by: dict = defaultdict(list)
    unknown = []
    for it in items:
        rid = str(it["resident_id"]).strip()
        if rid not in pos:
            unknown.append(rid)
            continue
        by[rid].append(it)
    q_alt = [[0.0] * len(ALTS) for _ in rids]
    for i, rid in enumerate(rids):
        applied = [it for it in sorted(by.get(rid, []), key=lambda x: int(x["item_index"])) if _truthy(it["applies_to_weekday_trip"])]
        for g in QUAL_GROUPS:
            s = sum(int(it["effects"][g]) for it in applied)
            value = float(min(QUAL_CAP, max(-QUAL_CAP, QUAL_STEP * s)))
            for a in QUAL_TO_ALTS[g]:
                q_alt[i][IDX[a]] = value
    return q_alt, sorted(set(unknown))


def _truthy(value) -> bool:
    if isinstance(value, bool):
        return value
    return str(value).strip().lower() in {"true", "1", "t", "yes", "y"}


def build_context(res: list, priors: dict, ref: dict, policy: dict, profile: dict, qual_items: list) -> dict:
    n = len(res)
    model = [not r["fixed_mode"] for r in res]
    lp = [logit(p) for p in priors["p_practical"]]
    lp_mean = mean(lp[i] for i in range(n) if model[i])
    cfg = bike_target_config(ref, profile)
    rows_by_type = {}
    for M in MODEL_TYPES:
        rows = [i for i in range(n) if model[i] and res[i]["model_type"] == M]
        if rows:
            rows_by_type[M] = rows
    rows_by_group = {}
    for M, rows in rows_by_type.items():
        for g in sorted({res[i]["q17b_group"] for i in rows}):
            rows_by_group[(M, g)] = [i for i in rows if res[i]["q17b_group"] == g]
    q_alt, unknown = qualitative_modifiers([r["resident_id"] for r in res], qual_items)
    return {
        "n": n, "ref": ref, "policy": policy, "res": res, "model": model,
        "p_practical": priors["p_practical"],
        "psi": [lp[i] - lp_mean if model[i] else 0.0 for i in range(n)],
        "bike_cfg": cfg, "bike_target": [cfg["by_purpose_pct"][r["purpose_class"]] / 100.0 for r in res],
        "rows_by_type": rows_by_type, "rows_by_group": rows_by_group, "q_alt": q_alt, "qual_unknown_residents": unknown,
    }


def travel_times(res: list, ref: dict, pol: dict) -> dict:
    """수단별 이동 시간(분). 직선거리 × 우회 계수 ÷ 속도 + 고정 시간. 모형 대상이 아닌 주민의 이동 표시에도 쓴다."""
    par = pol["parameters"]
    design = ref["kim2021_sp_logit"]["design_table2"]
    d_km = [r["straight_distance_m"] / 1000.0 for r in res]

    def tmin(mode: str) -> list:
        p = par[mode]
        return [d * float(p["circuity"]) / float(p["speed_kmh"]) * 60.0 + float(p["fixed_min"]) for d in d_km]

    times = {m: tmin(m) for m in ("walk", "bike", "car", "bus", "rail")}
    times["taxi"] = [d * float(par["car"]["circuity"]) / float(par["car"]["speed_kmh"]) * 60.0 + float(design["Taxi"]["access_min"]) for d in d_km]
    return times


def base_utilities(ctx: dict, access_weight: float) -> dict:
    """보정 상수를 뺀 체계적 효용 V(N×7)와 대안 사용 가능 여부."""
    ref, pol, res, n = ctx["ref"], ctx["policy"], ctx["res"], ctx["n"]
    par = pol["parameters"]
    kim = ref["kim2021_sp_logit"]
    design, t8, t9, paper = kim["design_table2"], kim["access_model_table8"], kim["neighborhood_model_table9"], kim["sample_table4"]
    d_km = [r["straight_distance_m"] / 1000.0 for r in res]
    times = travel_times(res, ref, pol)
    min_per_m = float(pol["walk_access_circuity"]) / (float(pol["walk_access_speed_kmh"]) * 1000.0 / 60.0)
    t_ae = [(r["nb_home_m"] + r["nb_place_m"]) * 1.0 * float(pol["walk_access_circuity"]) / (float(pol["walk_access_speed_kmh"]) * 1000.0 / 60.0) for r in res]
    t_tt_eff = [times["bike"][i] + access_weight * t_ae[i] for i in range(n)]
    taxi = design["Taxi"]
    cost_car = [d * float(par["car"]["circuity"]) * float(design["Auto"]["fuel_krw_per_l"]) / float(design["Auto"]["fuel_km_per_l"]) for d in d_km]
    cost_taxi = [float(taxi["basic_fare_krw"]) + max(0.0, math.ceil((d * 1000.0 * float(par["car"]["circuity"]) - float(taxi["basic_distance_km"]) * 1000.0) / float(taxi["surcharge_per_m"]))) * float(taxi["surcharge_krw"]) for d in d_km]
    lic_share = float(paper["license_share_pct"]) / 100.0
    bike_share = float(paper["own_bike_share_pct"]) / 100.0

    V = [[None] * len(ALTS) for _ in range(n)]
    for i, r in enumerate(res):
        if r["fixed_mode"]:
            continue
        M = r["model_type"]
        tab = t8 if M == "access" else t9
        bt = float(tab["travel_time_per_min"])
        bc = float(tab["cost_coef_backcalc_per_krw"])
        male = float(r["male"])
        age40 = 1.0 if r["age"] < AGE_40_UNDER else 0.0
        own_car = float(r["own_car"])
        E = 0.0 if r["age"] < LICENSE_MIN_AGE else lic_share                      # 면허 보유(논문 표본 비율)
        pi = 1.0 if r["baseline_travel_mode"] == MODE_BIKE else bike_share        # 자전거 보유
        q = ctx["q_alt"][i]
        cost = {"walk": 0.0, "bike": 0.0, "car": cost_car[i], "taxi": cost_taxi[i], "rail": float(design["Subway"]["basic_fare_krw"]),
                "bus": float(design["Bus_access"]["basic_fare_krw"]) if M == "access" else float(design["Bus_neighborhood"]["basic_fare_krw_table"])}
        available = {"walk": True, "bike": pi > 0, "tt": True, "car": r["age"] >= CAR_MIN_AGE or r["base_alt"] == "car", "bus": True, "rail": M == "neighborhood", "taxi": True}
        V[i][IDX["walk"]] = bt * times["walk"][i] + q[IDX["walk"]] + 0.0
        for alt in ("bike", "car", "bus", "rail", "taxi"):
            if not available[alt]:
                continue
            src = t9 if (M == "access" and alt == "car") else tab      # 접근통행의 승용차는 Table 9 Auto 계수를 빌린다(외삽)
            coef, pn = src["coef"], PAPER_NAME[alt]
            v = (float(coef["ASC"][pn]) + float(coef["Male"][pn]) * male + float(coef["Age_40_under"][pn]) * age40
                 + float(coef["Own_car"][pn]) * own_car + float(coef["License"][pn]) * E)
            if M == "access":
                if alt != "car":
                    v += float(coef["Ex_walk"][pn]) * float(r["ex_walk"])
            else:
                v += float(coef["Ex_transit"][pn]) * float(r["ex_transit"])
            if alt == "bike":
                v += float(coef["Own_bike"][pn]) + math.log(pi)
            v += bt * times[alt][i] + bc * cost[alt] + q[IDX[alt]] + 0.0
            V[i][IDX[alt]] = v
        coef = tab["coef"]
        ex_term = float(coef["Ex_walk"]["Bike"]) * float(r["ex_walk"]) if M == "access" else float(coef["Ex_transit"]["Bike"]) * float(r["ex_transit"])
        V[i][TT] = (float(coef["ASC"]["Bike"]) + float(coef["Own_car"]["Bike"]) * own_car + float(coef["License"]["Bike"]) * E + ex_term
                    + bt * t_tt_eff[i] + bc * 0.0 + ctx["psi"][i] + q[TT] + 0.0)
    return {"V": V, "times": times, "t_ae": t_ae, "min_per_m": min_per_m,
            "beta": {"access": float(t8["travel_time_per_min"]), "neighborhood": float(t9["travel_time_per_min"])}}


# ---------------------------------------------------------------------------------------------------
# 3. 보정
# ---------------------------------------------------------------------------------------------------
def zero_constants(ctx: dict) -> dict:
    asc = {M: {m: 0.0 for m in CAL_ALTS[M]} for M in ctx["rows_by_type"]}
    gamma: dict = {M: {} for M in ctx["rows_by_type"]}
    for (M, g) in ctx["rows_by_group"]:
        gamma[M][g] = 0.0
    return {"asc_cal": asc, "gamma": gamma}


def const_matrix(ctx: dict, consts: dict) -> list:
    Cm = [[0.0] * len(ALTS) for _ in range(ctx["n"])]
    for M, rows in ctx["rows_by_type"].items():
        for m, val in consts["asc_cal"][M].items():
            for i in rows:
                Cm[i][IDX[m]] = val
    for (M, g), rows in ctx["rows_by_group"].items():
        for i in rows:
            Cm[i][TT] = consts["gamma"][M][g]
    return Cm


def utilities_with_constants(ctx: dict, V: list, consts: dict) -> list:
    Cm = const_matrix(ctx, consts)
    return [[None if V[i][a] is None else V[i][a] + Cm[i][a] for a in range(len(ALTS))] if ctx["model"][i] else None for i in range(ctx["n"])]


def probabilities(ctx: dict, V: list, consts: dict) -> list:
    U = utilities_with_constants(ctx, V, consts)
    P = [[0.0] * len(ALTS) for _ in range(ctx["n"])]
    for i, u in enumerate(U):
        if u is None:
            continue
        mx = max(x for x in u if x is not None)
        ex = [0.0 if x is None else math.exp(x - mx) for x in u]
        total = math.fsum(ex)
        P[i] = [e / total for e in ex]
    return P


def build_targets(ctx: dict) -> dict:
    res, B, pp = ctx["res"], ctx["bike_target"], ctx["p_practical"]
    alt_t, tt_t, meta = {}, {}, {}
    for M, rows in ctx["rows_by_type"].items():
        mean_b = mean(B[i] for i in rows)
        mean_pp = mean(pp[i] for i in rows)
        base = [res[i]["base_alt"] for i in rows]
        nonbike = NONBIKE_ALTS[M]
        n_prime = sum(1 for b in base if b != "bike")
        z = {m: (float(sum(1 for b in base if b == m)) + 0.5) / (n_prime + 0.5 * len(nonbike)) * (1.0 - mean_b) for m in nonbike}
        zb_raw = mean_b - mean_pp
        zb = max(MIN_BIKE_TARGET, zb_raw)
        floor_used = zb_raw < MIN_BIKE_TARGET
        if floor_used:      # 하한이 작동하면 목표 합이 1을 넘으므로 나머지 목표를 비례 축소한다
            s = sum(z.values())
            for m in nonbike:
                z[m] *= (1.0 - zb - mean_pp) / s
        z["bike"] = zb
        alt_t[M] = z
        tt_t[M] = {}
        meta[M] = {"n_residents": len(rows), "mean_total_bike_target": mean_b, "mean_p_practical": mean_pp, "private_bike_floor_used": floor_used}
    for (M, g), rows in ctx["rows_by_group"].items():
        tt_t[M][g] = mean(pp[i] for i in rows)
    return {"alt": alt_t, "tt": tt_t, "meta": meta}


def _fit_stats(ctx: dict, P: list, targets: dict):
    fitted_alt, fitted_tt, resid = {}, {}, 0.0
    for M, rows in ctx["rows_by_type"].items():
        fa = {}
        for m in ["walk"] + CAL_ALTS[M]:
            v = mean(P[i][IDX[m]] for i in rows)
            fa[m] = v
            resid = max(resid, abs(v - targets["alt"][M][m]))
        fitted_alt[M] = fa
        fitted_tt[M] = {}
    for (M, g), rows in ctx["rows_by_group"].items():
        v = mean(P[i][TT] for i in rows)
        fitted_tt[M][g] = v
        resid = max(resid, abs(v - targets["tt"][M][g]))
    return {"alt": fitted_alt, "tt": fitted_tt}, resid


def calibrate(ctx: dict, V: list, targets: dict) -> dict:
    """Rakow 외(2024) 식 1: asc_i ← asc_i + ln z_i − ln m_i − (ln z_0 − ln m_0). 따릉이 집단 상수는 로짓 차이로 맞춘다."""
    consts = zero_constants(ctx)
    converged, it = False, 0
    for it in range(1, CAL_MAX_ITER + 1):
        P = probabilities(ctx, V, consts)
        fitted, resid = _fit_stats(ctx, P, targets)
        if resid < CAL_TOL:
            converged = True
            break
        for M in ctx["rows_by_type"]:
            z, f = targets["alt"][M], fitted["alt"][M]
            for m in ["walk"] + CAL_ALTS[M]:
                if f[m] <= 0:
                    raise ValueError(f"{M} 모형에서 대안 {m}을 고를 수 있는 주민이 없어 보정할 수 없다(주민 구성을 확인한다)")
            ref_term = math.log(z["walk"]) - math.log(f["walk"])
            for m in CAL_ALTS[M]:
                consts["asc_cal"][M][m] += math.log(z[m]) - math.log(f[m]) - ref_term
        P = probabilities(ctx, V, consts)
        for (M, g), rows in ctx["rows_by_group"].items():
            mg = mean(P[i][TT] for i in rows)
            consts["gamma"][M][g] += logit(targets["tt"][M][g]) - logit(mg)
    P = probabilities(ctx, V, consts)
    fitted, resid = _fit_stats(ctx, P, targets)
    return {"constants": consts, "P": P, "fitted": fitted, "max_abs_residual": resid, "converged": converged or resid < CAL_TOL, "iterations": it}


def fit(res: list, ref: dict, policy: dict, profile: dict, qual_items: list | None = None) -> dict:
    """기저율 → 효용 → 보정을 한 번에 돌린다. 돌려주는 U는 보정 상수까지 더한 대안별 효용(선택 불가는 None)."""
    priors = compute_priors(res, ref, profile)
    ctx = build_context(res, priors, ref, policy, profile, qual_items or [])
    access_weight = float(ref["dannewald2022"]["access_to_ride_weight_ratio"])
    util = base_utilities(ctx, access_weight)
    targets = build_targets(ctx)
    cal = calibrate(ctx, util["V"], targets)
    return {
        "priors": priors, "ctx": ctx, "util": util, "targets": targets, "cal": cal, "access_weight": access_weight,
        "U": utilities_with_constants(ctx, util["V"], cal["constants"]), "P": cal["P"],
    }


def summary_for_report(state: dict) -> dict:
    """사람이 읽는 보고용 요약(목표와 맞춘 값)."""
    ctx, cal = state["ctx"], state["cal"]
    out = {"converged": cal["converged"], "iterations": cal["iterations"], "max_abs_residual": cal["max_abs_residual"],
           "region_odds_ratio": state["priors"]["region_odds_ratio"], "mean_prior_user_rate_pct": state["priors"]["mean_prior_user_rate_pct"],
           "bike_target_commute_pct": ctx["bike_cfg"]["bike_target_commute_pct"], "models": {}}
    for M, rows in ctx["rows_by_type"].items():
        out["models"][M] = {
            "residents": len(rows),
            "target_share_pct": {m: round(100.0 * v, 3) for m, v in state["targets"]["alt"][M].items()},
            "fitted_share_pct": {m: round(100.0 * v, 3) for m, v in cal["fitted"]["alt"][M].items()},
            "mean_ttareungi_prob_pct": round(100.0 * mean(cal["P"][i][TT] for i in rows), 4),
            "constants": {m: round(v, 6) for m, v in cal["constants"]["asc_cal"][M].items()},
        }
    return copy.deepcopy(out)
