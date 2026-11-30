"""자치구 작업 폴더(workspaces/<id>/inputs/)의 1~3편 파일을 읽어 계산에 쓰는 모양으로 정리한다.

파일 이름은 정해진 이름이 아니어도 된다. 아래 FILE_PATTERNS의 무늬에 맞는 파일을 하위 폴더까지 찾아 쓴다
(강서구 1~3편 패키지를 그대로 넣어도 읽힌다). 열 이름도 흔한 별칭을 받아 준다.
"""
from __future__ import annotations

import csv
import json
import re
from pathlib import Path

NA = "해당없음"
REFERENCE = Path(__file__).resolve().parent / "reference"
# 적어 준 직선거리와 좌표로 잰 거리가 이 비율(최소 1m) 넘게 다르면 받지 않는다. validate_district_data.py 의 straight_m 검사와 같은 기준이다.
STRAIGHT_TOLERANCE = 0.01

# 찾는 순서대로 적는다(앞의 것이 우선)
FILE_PATTERNS = {
    "scenarios": ["weekday_scenarios.csv", "*resident_weekday_scenarios*.csv", "*weekday_scenario*.csv", "scenarios.csv", "*scenario*.csv"],
    "residents": ["residents.csv", "residents.json", "residents_original.json", "*residents*.json", "*residents*.csv", "*personas*.json"],
    "poi": ["poi.csv", "*poi_data*.csv", "*poi*.csv"],
    "stations": ["stations.csv", "existing_stations.csv", "*bike_stations*.csv", "*ttareungi_stations*.csv"],
    "profile": ["district_profile.json"],
    "population_summary": ["summary.json"],
    "boundary": ["boundary.geojson"],
    "dongs": ["admin_dongs.geojson", "*admin_dongs*.geojson", "dongs.geojson"],
    "masks": ["exclusion_masks.geojson", "*exclusion_masks*.geojson"],
    "occupation_mapping": ["occupation_mapping.csv", "occupation_mapping.json", "*occupation_mapping*.json", "*occupation_mapping*.csv"],
    "qualitative_coding": ["qualitative_coding.json", "*qualitative_coding*.json"],
    "policy": ["travel_time_policy.json"],
    "nearest_reference": ["nearest_bike_reference.csv"],
}

# --- 값의 표준 표기 ------------------------------------------------------------------------------------
MODE_WALK, MODE_BIKE, MODE_CAR = "걸어서", "자전거", "승용차,승합차(벤)"
MODE_BUS, MODE_RAIL, MODE_MULTI, MODE_SHUTTLE, MODE_TRUCK, MODE_OTHER = "시내,좌석,마을버스", "전철,지하철", "복합수단", "통근,통학차량", "트럭", "기타"
ALL_MODES = [MODE_WALK, MODE_BIKE, MODE_CAR, MODE_BUS, MODE_RAIL, MODE_MULTI, MODE_SHUTTLE, MODE_TRUCK, MODE_OTHER]
MODE_ALIASES = {
    "도보": MODE_WALK, "걷기": MODE_WALK, "walk": MODE_WALK,
    "개인 자전거": MODE_BIKE, "개인자전거": MODE_BIKE, "bike": MODE_BIKE, "bicycle": MODE_BIKE,
    "승용차": MODE_CAR, "자가용": MODE_CAR, "승용차,승합차": MODE_CAR, "car": MODE_CAR,
    "버스": MODE_BUS, "시내버스": MODE_BUS, "마을버스": MODE_BUS, "bus": MODE_BUS,
    "지하철": MODE_RAIL, "전철": MODE_RAIL, "subway": MODE_RAIL, "rail": MODE_RAIL,
    "버스+지하철": MODE_MULTI, "복합": MODE_MULTI, "환승": MODE_MULTI,
    "통근버스": MODE_SHUTTLE, "통학버스": MODE_SHUTTLE, "셔틀": MODE_SHUTTLE,
    "화물차": MODE_TRUCK, "truck": MODE_TRUCK, "other": MODE_OTHER,
}
FIXED_MODES = {MODE_TRUCK, MODE_OTHER}
MAIN_ALT_BY_MODE = {MODE_WALK: "walk", MODE_BIKE: "bike", MODE_CAR: "car", MODE_BUS: "bus", MODE_SHUTTLE: "bus", MODE_RAIL: "rail", MODE_MULTI: "rail"}
Q17B_NONCOMMUTE = "통근·통학 하지 않음"
Q17B_BY_MODE = {MODE_WALK: "도보", MODE_BIKE: "자전거", MODE_CAR: "승용차", MODE_BUS: "버스", MODE_SHUTTLE: "버스", MODE_RAIL: "지하철", MODE_MULTI: "버스+지하철"}
SEX_LABEL = {"남자": "남성", "여자": "여성"}
SEX_ALIASES = {"남": "남자", "남성": "남자", "m": "남자", "male": "남자", "여": "여자", "여성": "여자", "f": "여자", "female": "여자"}
COMMUTE_ALIASES = {"true": "함", "1": "함", "y": "함", "yes": "함", "통근": "함", "통학": "함", "false": "안함", "0": "안함", "n": "안함", "no": "안함", "비통근": "안함", "하지않음": "안함"}
EDUCATION_DQ1 = {"무학": "받지 않았음", "초등학교": "초등학교", "중학교": "중학교", "고등학교": "고등학교", "2~3년제 전문대학": "대학교(2,3년제)",
                 "4년제 대학교": "대학교(4년제 이상)", "대학원": "대학원"}
EDUCATION_ALIASES = {"없음": "무학", "초졸": "초등학교", "중졸": "중학교", "고졸": "고등학교", "전문대": "2~3년제 전문대학", "전문대학": "2~3년제 전문대학",
                     "대졸": "4년제 대학교", "대학교": "4년제 대학교", "4년제": "4년제 대학교", "석사": "대학원", "박사": "대학원", "대학원졸": "대학원"}
EDUCATION4 = {"받지 않았음": "중학교 이하", "초등학교": "중학교 이하", "중학교": "중학교 이하", "고등학교": "고졸 이하",
              "대학교(2,3년제)": "대졸 이하", "대학교(4년제 이상)": "대졸 이하", "대학원": "대학원 이상"}

# POI 종류
CAT_SUBWAY, CAT_BUS, CAT_SHOP, CAT_OFFICE, CAT_SCHOOL, CAT_PARK, CAT_STATION = "지하철역", "버스정류장", "쇼핑시설", "오피스_업무시설", "학교", "공원_여가시설", "기존 따릉이 대여소"
CATEGORY_ALIASES = {
    "지하철": CAT_SUBWAY, "전철역": CAT_SUBWAY, "역": CAT_SUBWAY, "버스": CAT_BUS, "버스 정류장": CAT_BUS, "정류장": CAT_BUS,
    "쇼핑": CAT_SHOP, "상점": CAT_SHOP, "상권": CAT_SHOP, "마트": CAT_SHOP, "시장": CAT_SHOP,
    "오피스": CAT_OFFICE, "업무시설": CAT_OFFICE, "사무실": CAT_OFFICE, "오피스·업무시설": CAT_OFFICE,
    "초등학교": CAT_SCHOOL, "중학교": CAT_SCHOOL, "고등학교": CAT_SCHOOL, "대학교": CAT_SCHOOL,
    "공원": CAT_PARK, "여가시설": CAT_PARK, "공원·여가시설": CAT_PARK,
    "따릉이 대여소": CAT_STATION, "따릉이대여소": CAT_STATION, "대여소": CAT_STATION, "공공자전거 대여소": CAT_STATION, "기존 대여소": CAT_STATION,
}

# 직업 13구간 → 4구간(서울서베이 표의 표본 수와 대조해 확인한 묶음)
GROUP4_OF_DQ3 = {"관리자": "관리전문직", "전문가": "관리전문직", "사무": "화이트칼라", "판매": "화이트칼라",
                 "서비스": "블루칼라", "기능원": "블루칼라", "장치·기계": "블루칼라", "단순노무": "블루칼라",
                 "학생": "기타", "주부": "기타", "무직": "기타", "기타": "기타", "농림어업": "기타"}
# 사전에 없는 직업을 나누는 낱말 규칙(위에서부터 먼저 맞는 것). 틀리면 labels/occupation_mapping.csv 로 바로잡는다.
OCCUPATION_RULES = [
    ("학생", ["재학생", "학생", "대학원생", "수험생"]),
    ("주부", ["주부", "전업", "가사"]),
    ("무직", ["무직", "구직", "은퇴", "퇴직", "취업 준비", "취업준비", "휴직"]),
    ("관리자", ["임원", "대표", "관리자", "경영자", "부서장", "이사", "점장", "지배인"]),
    ("단순노무", ["경비", "청소", "미화", "배달", "택배", "노무", "하역", "주차", "검침", "가사 도우미", "포장원"]),
    ("장치·기계", ["운전원", "운전기사", "기관사", "조작원", "조립원", "지게차", "크레인", "기계 조작"]),
    ("기능원", ["기능", "정비", "용접", "목수", "배관", "설치원", "수리원", "전기공", "제빵", "제과", "재단", "미장", "도장", "인쇄", "세공"]),
    ("판매", ["판매", "영업", "매장", "계산원", "캐셔", "상인", "중개", "텔레마케", "쇼핑"]),
    ("서비스", ["조리", "요리", "미용", "이용사", "간병", "요양", "돌봄", "승무원", "서비스", "경찰", "소방", "간호조무", "보육", "웨이터", "바리스타", "안내원", "플래너", "트레이너"]),
    ("사무", ["사무", "경리", "회계 사무", "행정", "총무", "비서", "접수", "보조원", "관제"]),
    ("전문가", ["의사", "약사", "간호사", "교사", "교수", "강사", "연구원", "개발자", "프로그래머", "엔지니어", "기술자", "디자이너", "변호사", "회계사", "세무사", "변리사",
               "기자", "작가", "번역", "컨설턴트", "전문가", "기획자", "설계", "제도사", "분석가", "감독", "큐레이터", "상담사", "사서", "영양사", "치료사", "안전원"]),
    ("농림어업", ["농부", "농업", "어업", "임업", "축산"]),
]


# --- 파일 찾기와 읽기 -----------------------------------------------------------------------------------
def find_file(root: Path, kind: str) -> Path | None:
    for pattern in FILE_PATTERNS[kind]:
        hits = sorted(p for p in root.rglob(pattern) if p.is_file())
        if hits:
            return min(hits, key=lambda p: (len(p.relative_to(root).parts), str(p)))      # 얕은 폴더의 것을 먼저
    return None


def read_csv(path: Path) -> list[dict]:
    """열 이름만 다듬고 값은 그대로 둔다(값은 pick()이 읽을 때 앞뒤 공백을 뗀다. 이름 열은 원문 그대로 쓴다)."""
    try:
        with open(path, encoding="utf-8-sig", newline="") as f:
            return [{(k or "").strip(): (v or "") for k, v in row.items()} for row in csv.DictReader(f)]
    except UnicodeDecodeError:
        # 엑셀에서 그냥 'CSV'로 저장하면 CP949가 된다. 읽기는 하되 UTF-8로 저장하도록 알려 준다.
        with open(path, encoding="cp949", newline="") as f:
            rows = [{(k or "").strip(): (v or "") for k, v in row.items()} for row in csv.DictReader(f)]
        ENCODING_NOTES.append(f"{path.name}: UTF-8이 아니라 CP949(엑셀 기본 CSV)로 저장돼 있어 그렇게 읽었습니다. 엑셀에서는 'CSV UTF-8(쉼표로 분리)'로 저장하는 것을 권합니다.")
        return rows


def raw_text(row: dict, names: list[str], default: str) -> str:
    """이름처럼 원문을 그대로 남길 글자 열. 비었을 때만 기본값을 쓴다."""
    for name in names:
        if name in row and str(row[name]).strip() != "":
            return str(row[name])
    return default


def read_json(path: Path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def pick(row: dict, names: list[str], default=None):
    for name in names:
        if name in row and str(row[name]).strip() != "":
            return str(row[name]).strip()
    return default


ENCODING_NOTES: list[str] = []      # 읽는 동안 알게 된 인코딩 문제(실행 스크립트가 경고로 보여 준다)


class InputError(Exception):
    """입력 파일의 문제. 메시지는 팀원이 그대로 읽고 고칠 수 있게 쓴다."""


def number(value, what: str) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        raise InputError(f"{what}: 숫자가 아닙니다({value!r})") from None


def normalize_time(value: str, what: str) -> str:
    m = re.match(r"^\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*$", str(value))
    if not m or not (0 <= int(m.group(1)) <= 23 and 0 <= int(m.group(2)) <= 59):
        raise InputError(f"{what}: 시각은 HH:MM 형식이어야 합니다({value!r})")
    return f"{int(m.group(1)):02d}:{m.group(2)}"


def to_bool(value, default: bool) -> bool:
    if value is None or str(value).strip() == "":
        return default
    s = str(value).strip().lower()
    if s in {"true", "1", "t", "yes", "y", "예"}:
        return True
    if s in {"false", "0", "f", "no", "n", "아니오"}:
        return False
    raise InputError(f"참/거짓으로 읽을 수 없는 값: {value!r}")


def age_band6(age: int) -> str:
    return "10대" if age < 20 else "20대" if age < 30 else "30대" if age < 40 else "40대" if age < 50 else "50대" if age < 60 else "60세 이상"


# --- 주민 보조 정보(고유 번호, 학력) ---------------------------------------------------------------------
def load_resident_extras(path: Path | None) -> dict:
    """주민 파일에서 resident_id → {uuid, education_level}. 강서구 1편 JSON(residents[].persona)과 단순 표를 모두 읽는다."""
    if path is None:
        return {}
    rows = []
    if path.suffix.lower() == ".json":
        data = read_json(path)
        items = data.get("residents", data) if isinstance(data, dict) else data
        for it in items:
            persona = it.get("persona") if isinstance(it.get("persona"), dict) else {}
            rows.append({"resident_id": it.get("resident_id") or it.get("id"), "uuid": it.get("uuid") or persona.get("uuid"),
                         "education_level": it.get("education_level") or persona.get("education_level") or it.get("education")})
    else:
        for it in read_csv(path):
            rows.append({"resident_id": pick(it, ["resident_id", "id"]), "uuid": pick(it, ["uuid"]), "education_level": pick(it, ["education_level", "education"])})
    out = {}
    for r in rows:
        if r["resident_id"]:
            out[str(r["resident_id"]).strip()] = {"uuid": (str(r["uuid"]).strip() if r["uuid"] else None), "education_level": (str(r["education_level"]).strip() if r["education_level"] else None)}
    return out


# --- 직업 구분 -----------------------------------------------------------------------------------------
def load_occupation_overrides(path: Path | None) -> dict:
    if path is None:
        return {}
    out = {}
    if path.suffix.lower() == ".json":
        data = read_json(path)
        items = data.get("items", data)
        rows = [{"occupation": k, **v} for k, v in items.items()] if isinstance(items, dict) else items
    else:
        rows = read_csv(path)
    for r in rows:
        occ, dq3 = str(r.get("occupation", "")).strip(), str(r.get("dq3_13", "")).strip()
        if not occ or not dq3:
            continue
        if dq3 not in GROUP4_OF_DQ3:
            raise InputError(f"직업 대응표: '{occ}'의 dq3_13 값 '{dq3}'이 13구간에 없습니다(쓸 수 있는 값: {', '.join(GROUP4_OF_DQ3)})")
        out[occ] = {"dq3_13": dq3, "group4": str(r.get("group4") or GROUP4_OF_DQ3[dq3]).strip()}
    return out


def classify_occupation(text: str, overrides: dict, seed: dict) -> tuple[dict, str]:
    """직업 문자열 → (13구간·4구간, 근거). 근거: 대응표 / 사전 / 규칙 / 기본값."""
    if text in overrides:
        return overrides[text], "대응표"
    if text in seed:
        return seed[text], "사전"
    for dq3, words in OCCUPATION_RULES:
        if any(w in text for w in words):
            return {"dq3_13": dq3, "group4": GROUP4_OF_DQ3[dq3]}, "규칙"
    return {"dq3_13": "기타", "group4": "기타"}, "기본값"


# --- 주민 시나리오 → 계산용 주민 -------------------------------------------------------------------------
def derive_residents(scenario_rows: list[dict], extras: dict, district_id: str, occupation_overrides: dict, haversine) -> tuple[list, dict]:
    """평일 시나리오 한 줄(주민 한 명)을 4편 모형이 쓰는 속성으로 바꾼다. 규칙은 강서구 4편(명세 2절)과 같다."""
    seed = read_json(REFERENCE / "occupation_seed.json")["items"]
    residents, seen, notes = [], set(), {"occupation_basis": {}, "defaults_used": {}, "education_missing": 0}
    mismatched: list[tuple] = []          # 적어 준 직선거리가 좌표와 맞지 않는 주민(끝에서 한꺼번에 알린다)

    def used_default(name: str) -> None:
        notes["defaults_used"][name] = notes["defaults_used"].get(name, 0) + 1

    for line, rec in enumerate(scenario_rows, start=2):
        rid = pick(rec, ["resident_id", "id"])
        if not rid:
            raise InputError(f"시나리오 {line}행: resident_id가 비었습니다")
        where = f"시나리오 {rid}"
        if rid in seen:
            raise InputError(f"{where}: resident_id가 겹칩니다")
        seen.add(rid)
        sex = pick(rec, ["sex", "gender"], "")
        sex = SEX_ALIASES.get(sex.lower(), sex)
        if sex not in SEX_LABEL:
            raise InputError(f"{where}: sex는 '남자' 또는 '여자'여야 합니다({sex!r})")
        age = int(number(pick(rec, ["age"]), f"{where} age"))
        if age < 13:
            raise InputError(f"{where}: 만 13세 미만 주민은 모형 대상이 아닙니다(age={age})")
        mode = pick(rec, ["baseline_travel_mode", "baseline_mode"], "")
        mode = MODE_ALIASES.get(mode.lower(), mode)
        if mode not in ALL_MODES:
            raise InputError(f"{where}: baseline_travel_mode '{mode}'를 알 수 없습니다. 쓸 수 있는 값: {' / '.join(ALL_MODES)}")
        commute = pick(rec, ["commute_status", "commutes"], "")
        commute = COMMUTE_ALIASES.get(commute.lower().replace(" ", ""), commute)
        if commute not in ("함", "안함"):
            raise InputError(f"{where}: commute_status는 '함' 또는 '안함'이어야 합니다({commute!r})")
        scope = pick(rec, ["scope"])
        if scope is None:
            scope = "internal"
            used_default("scope=internal")
        if scope not in ("internal", "external"):
            raise InputError(f"{where}: scope는 internal(구 안에서 끝나는 이동) 또는 external(구 밖으로 나가는 이동)이어야 합니다({scope!r})")
        home = [number(pick(rec, ["home_x_lon", "home_lon"]), f"{where} 집 경도"), number(pick(rec, ["home_y_lat", "home_lat"]), f"{where} 집 위도")]
        place = [number(pick(rec, ["place_x_lon", "place_lon"]), f"{where} 목적지 경도"), number(pick(rec, ["place_y_lat", "place_lat"]), f"{where} 목적지 위도")]
        straight = pick(rec, ["straight_distance_m"])
        by_coordinates = haversine(home[1], home[0], place[1], place[0])
        if straight is None:
            straight_m = by_coordinates
            used_default("straight_distance_m=좌표로 계산")
        else:
            straight_m = number(straight, f"{where} straight_distance_m")
            if abs(straight_m - by_coordinates) > max(1.0, STRAIGHT_TOLERANCE * by_coordinates):
                mismatched.append((rid, straight_m, by_coordinates))
        if straight_m <= 0:
            raise InputError(f"{where}: 집과 목적지가 같은 지점입니다")
        depart = normalize_time(pick(rec, ["departure_time", "depart"]), f"{where} departure_time")
        back = pick(rec, ["return_departure_time", "return_depart"])
        if back is None:
            raise InputError(f"{where}: return_departure_time(목적지에서 돌아오려고 나서는 시각)이 없습니다")
        back = normalize_time(back, f"{where} return_departure_time")
        access_mode = pick(rec, ["baseline_access_mode"], NA)
        access_mode = MODE_ALIASES.get(access_mode.lower(), access_mode)
        excluded = to_bool(pick(rec, ["carbon_reduction_excluded"]), default=False)
        place_category = pick(rec, ["place_category"], NA)
        place_category = CATEGORY_ALIASES.get(place_category, place_category)
        extra = extras.get(rid, {})
        edu_raw = extra.get("education_level") or pick(rec, ["education_level", "education"])
        edu_raw = EDUCATION_ALIASES.get(edu_raw, edu_raw) if edu_raw else None
        if edu_raw and edu_raw not in EDUCATION_DQ1:
            raise InputError(f"{where}: 학력 '{edu_raw}'를 알 수 없습니다. 쓸 수 있는 값: {' / '.join(EDUCATION_DQ1)}")
        if not edu_raw:
            notes["education_missing"] += 1
        edu = EDUCATION_DQ1[edu_raw] if edu_raw else NA
        occupation = pick(rec, ["occupation", "job"], "기타")
        occ, basis = classify_occupation(occupation, occupation_overrides, seed)
        notes["occupation_basis"].setdefault(basis, {})[occupation] = occ["dq3_13"]

        fixed = mode in FIXED_MODES
        model_type = "fixed_constraint" if fixed else ("access" if scope == "external" else "neighborhood")
        main_alt = MAIN_ALT_BY_MODE.get(mode, NA)
        base_alt = NA if fixed else main_alt if model_type == "neighborhood" else ("car" if access_mode == MODE_CAR else "bus")
        q17b = Q17B_NONCOMMUTE if commute == "안함" else Q17B_BY_MODE.get(mode, NA)
        purpose = "commute_transfer" if commute == "함" else "leisure" if place_category == CAT_PARK else "near_errand"
        residents.append({
            "resident_id": rid, "uuid": extra.get("uuid") or pick(rec, ["uuid"]) or f"{district_id}-{rid}",
            "sex": sex, "sex_label": SEX_LABEL[sex], "male": 1 if sex == "남자" else 0, "age": age, "age_band6": age_band6(age),
            "education_dq1": edu, "education4": EDUCATION4[edu] if edu != NA else NA,
            "occupation": occupation, "occupation_dq3": occ["dq3_13"], "occupation4": occ["group4"],
            "commute_status": commute, "baseline_travel_mode": mode, "scope": scope,
            "place_category": place_category, "place_name": raw_text(rec, ["place_name"], NA),
            "straight_distance_m": straight_m, "departure_time": depart, "return_departure_time": back,
            "baseline_access_mode": access_mode, "carbon_reduction_excluded": excluded,
            "home": home, "place": place,
            "fixed_mode": fixed, "model_type": model_type, "main_alt": main_alt, "base_alt": base_alt, "q17b_group": q17b, "purpose_class": purpose,
            "own_car": 1 if mode == MODE_CAR else 0,
            "ex_walk": 1 if (model_type == "access" and access_mode == MODE_WALK) else 0,
            "ex_transit": 1 if (model_type == "neighborhood" and main_alt in ("bus", "rail")) else 0,
            "direct_car_candidate": bool(mode == MODE_CAR and not excluded),
        })
    if mismatched:
        examples = ", ".join(f"{rid}: {given:g} ↔ 좌표로는 {calc:.0f}m" for rid, given, calc in mismatched[:3])
        raise InputError(
            f"시나리오의 straight_distance_m 이 집·목적지 좌표로 잰 직선거리와 다른 주민이 {len(mismatched)}명입니다(예: {examples}).\n"
            "  좌표가 맞다면 straight_distance_m 열을 지웁니다. 열이 없으면 좌표로 계산합니다.\n"
            "  값을 남기려면 단위가 m인지(km 아님), 길을 따라 잰 거리가 아니라 직선거리인지 확인합니다. 좌표로 잰 값과 1%(최소 1m) 안에서 맞아야 합니다.")
    return residents, notes


# --- POI와 기존 대여소 ----------------------------------------------------------------------------------
def load_poi(path: Path) -> tuple[list, dict]:
    rows, seen, unknown = [], set(), {}
    for line, rec in enumerate(read_csv(path), start=2):
        pid = pick(rec, ["id", "poi_id"])
        if not pid:
            raise InputError(f"POI {line}행: id가 비었습니다")
        if pid in seen:
            raise InputError(f"POI: id가 겹칩니다({pid})")
        seen.add(pid)
        cat = pick(rec, ["category"], "")
        cat = CATEGORY_ALIASES.get(cat, cat)
        lat_text, lon_text = pick(rec, ["lat", "y", "latitude"]), pick(rec, ["lon", "lng", "x", "longitude"])
        lat, lon = number(lat_text, f"POI {pid} lat"), number(lon_text, f"POI {pid} lon")
        if not (33 <= lat <= 39.5 and 124 <= lon <= 132):
            raise InputError(f"POI {pid}: 좌표가 한국 범위를 벗어납니다(lat={lat}, lon={lon}). 위도·경도 열이 바뀌지 않았는지 확인합니다")
        if cat not in (CAT_SUBWAY, CAT_BUS, CAT_SHOP, CAT_OFFICE, CAT_SCHOOL, CAT_PARK, CAT_STATION):
            unknown[cat] = unknown.get(cat, 0) + 1
        rows.append({"id": pid, "category": cat, "sub_category": pick(rec, ["sub_category"], NA), "name": raw_text(rec, ["name"], NA), "lat": lat, "lon": lon})
    return rows, unknown


def load_stations(path: Path | None, poi: list) -> list:
    """기존 대여소. 따로 준 파일이 있으면 그것을, 없으면 POI의 '기존 따릉이 대여소'를 쓴다."""
    if path is not None:
        out, seen = [], set()
        for line, rec in enumerate(read_csv(path), start=2):
            sid = pick(rec, ["id", "station_id"])
            if not sid or sid in seen:
                raise InputError(f"대여소 {line}행: id가 비었거나 겹칩니다({sid})")
            seen.add(sid)
            out.append({"id": sid, "name": raw_text(rec, ["name", "station_name"], sid), "lat": number(pick(rec, ["lat"]), f"대여소 {sid} lat"), "lon": number(pick(rec, ["lon", "lng"]), f"대여소 {sid} lon")})
        return out
    return [{"id": p["id"], "name": p["name"], "lat": p["lat"], "lon": p["lon"]} for p in poi if p["category"] == CAT_STATION]


# --- 자치구 기초 통계 -----------------------------------------------------------------------------------
def load_profile(inputs_root: Path, name: str | None, population_cli: float | None, ref: dict) -> tuple[dict, list]:
    """인구와 서울서베이 자치구 값. 주지 않은 값은 서울 전체 값으로 대신하고 그 사실을 알린다."""
    warnings = []
    known = read_json(REFERENCE / "district_profiles.json")["districts"]
    path = find_file(inputs_root, "profile")
    given = read_json(path) if path else {}
    name = name or given.get("district_name")
    base = known.get(name, {}) if name else {}
    profile = {"district_name": name, **base, **{k: v for k, v in given.items() if not k.startswith("_")}}
    tt = ref["seoul_survey_2023_ttareungi"]["basic"]
    seoul = dict(zip(tt["_fields"], tt["서울 전체"]))
    # 견본의 0(아직 채우지 않은 값)은 없는 것으로 본다
    survey = profile.get("seoul_survey_2023_ttareungi") or {}
    if not (float(survey.get("n") or 0) > 0 and float(survey.get("ttareungi_pct") or 0) > 0):
        profile.pop("seoul_survey_2023_ttareungi", None)
    shares = profile.get("commute_bike_share_pct") or {}
    if not all(float(shares.get(y) or 0) > 0 for y in ("2023", "2024", "2025")):
        profile.pop("commute_bike_share_pct", None)
    if not float(profile.get("population_13_plus") or 0) > 0:
        profile.pop("population_13_plus", None)
    if not profile.get("seoul_survey_2023_ttareungi"):
        profile["seoul_survey_2023_ttareungi"] = {"n": seoul["n"], "ttareungi_pct": seoul["ttareungi_pct"]}
        warnings.append(f"서울서베이 2023 자치구 따릉이 이용률이 없어 서울 전체 값({seoul['ttareungi_pct']}%)으로 계산했습니다. district_profile.json 의 seoul_survey_2023_ttareungi 에 자기 구의 표본 수 n과 ttareungi_pct를 넣으면 반영됩니다.")
    if not profile.get("commute_bike_share_pct"):
        mm = ref["seoul_survey_commute_main_mode"]
        j = mm["categories"].index("자전거")
        profile["commute_bike_share_pct"] = {y: mm["seoul"][y]["share_pct"][j] for y in ("2023", "2024", "2025")}
        warnings.append("자치구 통근 자전거 분담률이 없어 서울 전체 값(2023~2025)으로 계산했습니다. district_profile.json 의 commute_bike_share_pct 에 넣으면 반영됩니다.")
    population = population_cli or profile.get("population_13_plus")
    if not population:
        summary = find_file(inputs_root, "population_summary")
        if summary:
            s = read_json(summary)
            population = s.get("population_13_plus_estimate")
            profile.setdefault("reference_year", s.get("reference_year"))
    if not population:
        raise InputError("만 13세 이상 인구가 없습니다. district_profile.json 에 \"population_13_plus\": 숫자 를 넣거나 --population-13plus 숫자 로 줍니다(주민등록인구 통계에서 확인).")
    profile["population_13_plus"] = float(population)
    return profile, warnings
