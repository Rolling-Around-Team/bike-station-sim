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
    "승용차": MODE_CAR, "자가용": MODE_CAR, "자차": MODE_CAR, "자동차": MODE_CAR, "승용차,승합차": MODE_CAR, "승용차·승합차": MODE_CAR, "car": MODE_CAR,
    "버스": MODE_BUS, "버스류": MODE_BUS, "시내버스": MODE_BUS, "마을버스": MODE_BUS, "bus": MODE_BUS,
    "지하철": MODE_RAIL, "전철": MODE_RAIL, "철도류": MODE_RAIL, "전철·지하철": MODE_RAIL, "전철·지하철·기차": MODE_RAIL, "subway": MODE_RAIL, "rail": MODE_RAIL,
    "버스+지하철": MODE_MULTI, "복합": MODE_MULTI, "환승": MODE_MULTI,
    "통근버스": MODE_SHUTTLE, "통학버스": MODE_SHUTTLE, "셔틀": MODE_SHUTTLE,
    "화물차": MODE_TRUCK, "truck": MODE_TRUCK, "기타류": MODE_OTHER, "택시": MODE_OTHER, "other": MODE_OTHER,
}
# 따릉이는 만 13세부터 혼자 빌릴 수 있다. 그보다 어린 주민은 지도에는 보이되 계산에는 넣지 않는다.
MIN_TTAREUNGI_AGE = 13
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
    "따릉이 대여소": CAT_STATION, "따릉이대여소": CAT_STATION, "따릉이": CAT_STATION, "대여소": CAT_STATION, "공공자전거 대여소": CAT_STATION, "기존 대여소": CAT_STATION,
    "여가": CAT_PARK, "공원·여가": CAT_PARK, "문화시설": CAT_PARK,
    # 영문(소문자로 견준다)
    "subway": CAT_SUBWAY, "subway_station": CAT_SUBWAY, "subway_exit": CAT_SUBWAY, "metro": CAT_SUBWAY,
    "bus": CAT_BUS, "bus_stop": CAT_BUS, "bus_stops": CAT_BUS,
    "shopping": CAT_SHOP, "shop": CAT_SHOP, "retail": CAT_SHOP, "market": CAT_SHOP,
    "office": CAT_OFFICE, "offices": CAT_OFFICE, "work": CAT_OFFICE, "workplace": CAT_OFFICE,
    "school": CAT_SCHOOL, "schools": CAT_SCHOOL,
    "park": CAT_PARK, "parks": CAT_PARK, "leisure": CAT_PARK, "culture": CAT_PARK,
    "bike": CAT_STATION, "bike_station": CAT_STATION, "bike_stations": CAT_STATION, "ttareungi": CAT_STATION,
}
ALL_CATEGORIES = (CAT_SUBWAY, CAT_BUS, CAT_SHOP, CAT_OFFICE, CAT_SCHOOL, CAT_PARK, CAT_STATION)
# 파일 이름에서 종류를 읽을 때 쓰는 낱말(위에서부터 먼저 맞는 것). 종류 열이 없는 파일(예: bus_stops.geojson)에 쓴다.
FILE_CATEGORY_HINTS = [
    (CAT_STATION, ("bike", "ttareungi", "따릉이", "대여소")),
    (CAT_SUBWAY, ("subway", "metro", "지하철", "전철")),
    (CAT_BUS, ("bus", "버스", "정류장")),
    (CAT_SHOP, ("shop", "retail", "market", "쇼핑", "상가", "상점")),
    (CAT_OFFICE, ("office", "오피스", "업무시설", "회사")),
    (CAT_SCHOOL, ("school", "학교")),
    (CAT_PARK, ("park", "leisure", "culture", "공원", "여가", "문화")),
]
# 공개 저장소에 올릴 필요가 없는 서술형 페르소나 열(계산에 쓰지 않는다)
NARRATIVE_COLUMNS = ("persona", "professional_persona", "sports_persona", "arts_persona", "travel_persona", "culinary_persona", "family_persona",
                     "cultural_background", "skills_and_expertise", "hobbies_and_interests", "career_goals_and_ambitions")

# 직업 13구간 → 4구간(서울서베이 표의 표본 수와 대조해 확인한 묶음)
GROUP4_OF_DQ3 = {"관리자": "관리전문직", "전문가": "관리전문직", "사무": "화이트칼라", "판매": "화이트칼라",
                 "서비스": "블루칼라", "기능원": "블루칼라", "장치·기계": "블루칼라", "단순노무": "블루칼라",
                 "학생": "기타", "주부": "기타", "무직": "기타", "기타": "기타", "농림어업": "기타"}
# 사전에 없는 직업을 나누는 낱말 규칙(위에서부터 먼저 맞는 것). 틀리면 labels/occupation_mapping.csv 로 바로잡는다.
OCCUPATION_RULES = [
    ("판매", ["소규모 상점", "노점"]),            # '소규모 상점 경영자'는 관리자가 아니라 판매로 본다(아래 '경영자'보다 먼저)
    ("학생", ["재학생", "학생", "대학원생", "수험생"]),
    ("주부", ["주부", "전업", "가사"]),
    ("무직", ["무직", "구직", "은퇴", "퇴직", "취업 준비", "취업준비", "휴직"]),
    ("관리자", ["임원", "대표", "관리자", "경영자", "부서장", "이사", "점장", "지배인"]),
    ("단순노무", ["경비", "청소", "미화", "배달", "택배", "노무", "하역", "주차", "검침", "가사 도우미", "포장원"]),
    ("장치·기계", ["운전원", "운전기사", "기관사", "조작원", "조립원", "지게차", "크레인", "기계 조작"]),
    ("기능원", ["기능", "정비", "용접", "목수", "배관", "설치원", "수리원", "전기공", "제빵", "제과", "재단", "미장", "도장", "인쇄", "세공"]),
    ("판매", ["판매", "영업", "매장", "계산원", "캐셔", "상인", "중개", "텔레마케", "쇼핑", "모집인", "홍보 도우미", "판촉"]),
    ("서비스", ["조리", "요리", "미용", "이용사", "간병", "요양", "돌봄", "승무원", "서비스", "경찰", "소방", "간호조무", "보육", "웨이터", "바리스타", "안내원", "플래너", "트레이너"]),
    ("사무", ["사무", "경리", "회계 사무", "행정", "총무", "비서", "접수", "보조원", "관제", "상담원"]),
    ("전문가", ["의사", "약사", "간호사", "교사", "교수", "강사", "연구원", "개발자", "프로그래머", "엔지니어", "기술자", "디자이너", "변호사", "회계사", "세무사", "변리사",
               "기자", "작가", "번역", "컨설턴트", "전문가", "기획자", "설계", "제도사", "분석가", "감독", "큐레이터", "상담사", "사서", "영양사", "치료사", "안전원",
               "사정관", "기사"]),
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
            rows.append({"resident_id": pick(it, ["resident_id", "id"]), "uuid": pick(it, ["uuid"]), "education_level": pick(it, ["education_level", "education", "학력"])})
    out = {}
    for r in rows:
        value = {"uuid": (str(r["uuid"]).strip() if r["uuid"] else None), "education_level": (str(r["education_level"]).strip() if r["education_level"] else None)}
        for key in (r["resident_id"], r["uuid"]):          # 주민 번호로도, uuid로도 찾는다(시나리오 파일에 uuid만 있는 경우)
            if key:
                out.setdefault(str(key).strip(), value)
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
# 같은 뜻으로 읽는 열 이름(앞의 것이 우선). 팀원마다 파일을 만든 방식이 달라 넉넉하게 받는다.
MODE_COLUMNS = ["baseline_travel_mode", "baseline_mode", "transport", "transport_group", "교통수단", "주교통수단"]
HOME_LON, HOME_LAT = ["home_x_lon", "home_lon", "lon", "lng", "경도"], ["home_y_lat", "home_lat", "lat", "위도"]
PLACE_LON, PLACE_LAT = ["place_x_lon", "place_lon", "dest_lon", "destination_lon"], ["place_y_lat", "place_lat", "dest_lat", "destination_lat"]


def in_korea(lon: float, lat: float) -> bool:
    return 124 <= lon <= 132 and 33 <= lat <= 39.5


def point_of(rec: dict, lon_names: list, lat_names: list, what: str) -> list:
    """[경도, 위도]. 열이 없거나 한국 밖이면 무엇을 고칠지 알려 준다."""
    lon_text, lat_text = pick(rec, lon_names), pick(rec, lat_names)
    if lon_text is None or lat_text is None:
        raise InputError(f"{what} 좌표 열이 없습니다. 경도는 {lon_names[1]}, 위도는 {lat_names[1]} 로 넣습니다")
    lon, lat = number(lon_text, f"{what} 경도"), number(lat_text, f"{what} 위도")
    if not in_korea(lon, lat):
        raise InputError(f"{what}: 좌표가 한국 범위를 벗어납니다(경도={lon}, 위도={lat}). 경도(126~127대)와 위도(37대) 열이 바뀌지 않았는지, "
                         "위경도(EPSG:4326)가 맞는지 확인합니다")
    return [lon, lat]


def derive_residents(scenario_rows: list[dict], extras: dict, district_id: str, occupation_overrides: dict, haversine) -> tuple[list, dict]:
    """평일 시나리오 한 줄(주민 한 명)을 4편 모형이 쓰는 속성으로 바꾼다. 규칙은 강서구 4편(명세 2절)과 같다."""
    seed = read_json(REFERENCE / "occupation_seed.json")["items"]
    residents, seen, notes = [], set(), {"occupation_basis": {}, "defaults_used": {}, "education_missing": 0, "below_min_age": [], "narrative_columns": [], "uuid_generated": 0}
    mismatched: list[tuple] = []          # 적어 준 직선거리가 좌표와 맞지 않는 주민(끝에서 한꺼번에 알린다)

    def used_default(name: str) -> None:
        notes["defaults_used"][name] = notes["defaults_used"].get(name, 0) + 1

    if scenario_rows:
        notes["narrative_columns"] = [c for c in NARRATIVE_COLUMNS if c in scenario_rows[0]]
    id_prefix = re.sub(r"[^a-z]", "", district_id.lower())[:2].upper() or "R"
    for line, rec in enumerate(scenario_rows, start=2):
        rid, given_uuid = pick(rec, ["resident_id", "id"]), pick(rec, ["uuid"])
        if not rid:
            if not given_uuid:
                raise InputError(f"시나리오 {line}행: resident_id가 비었습니다")
            rid = f"{id_prefix}{line - 1:03d}"          # uuid만 있는 파일: 화면에 보일 짧은 번호를 파일 순서대로 붙인다
            used_default(f"resident_id={id_prefix}001부터 파일 순서대로 붙임(uuid는 그대로 둠)")
        where = f"시나리오 {rid}"
        if rid in seen:
            raise InputError(f"{where}: resident_id가 겹칩니다")
        seen.add(rid)
        sex = pick(rec, ["sex", "gender", "성별"], "")
        sex = SEX_ALIASES.get(sex.lower(), sex)
        if sex not in SEX_LABEL:
            raise InputError(f"{where}: sex는 '남자' 또는 '여자'여야 합니다({sex!r})")
        age = int(number(pick(rec, ["age", "나이", "연령"]), f"{where} age"))
        if not 0 < age < 120:
            raise InputError(f"{where}: 나이가 이상합니다(age={age})")
        below_min_age = age < MIN_TTAREUNGI_AGE
        if below_min_age:
            notes["below_min_age"].append(rid)
        mode = pick(rec, MODE_COLUMNS, "")
        mode = MODE_ALIASES.get(mode.lower(), mode)
        if mode not in ALL_MODES:
            raise InputError(f"{where}: 평소 수단 '{mode}'를 알 수 없습니다(열 이름: {', '.join(MODE_COLUMNS[:3])} 등). 쓸 수 있는 값: {' / '.join(ALL_MODES)} "
                             "(도보·버스·지하철·승용차·자차처럼 짧게 써도 됩니다)")
        commute = pick(rec, ["commute_status", "commutes"])
        if commute is None:
            commute = "함"
            used_default("commute_status=함(통근·통학을 한다고 봄. 하지 않는 주민은 '안함'으로 적습니다)")
        commute = COMMUTE_ALIASES.get(commute.lower().replace(" ", ""), commute)
        if commute not in ("함", "안함"):
            raise InputError(f"{where}: commute_status는 '함' 또는 '안함'이어야 합니다({commute!r})")
        scope = pick(rec, ["scope"])
        if scope is None:
            scope = "internal"
            used_default("scope=internal")
        if scope not in ("internal", "external"):
            raise InputError(f"{where}: scope는 internal(구 안에서 끝나는 이동) 또는 external(구 밖으로 나가는 이동)이어야 합니다({scope!r})")
        home, place = point_of(rec, HOME_LON, HOME_LAT, f"{where} 집"), point_of(rec, PLACE_LON, PLACE_LAT, f"{where} 목적지")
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
        depart = pick(rec, ["departure_time", "depart", "depart_time", "출발시각"])
        if depart is None:
            raise InputError(f"{where}: departure_time(집에서 나서는 시각, 예: 08:10)이 없습니다")
        depart = normalize_time(depart, f"{where} departure_time")
        back = pick(rec, ["return_departure_time", "return_depart", "return_time", "귀가출발시각"])
        if back is None:
            raise InputError(f"{where}: return_departure_time(목적지에서 돌아오려고 나서는 시각)이 없습니다")
        back = normalize_time(back, f"{where} return_departure_time")
        access_mode = pick(rec, ["baseline_access_mode"], NA)
        access_mode = MODE_ALIASES.get(access_mode.lower(), access_mode)
        excluded = to_bool(pick(rec, ["carbon_reduction_excluded"]), default=False)
        place_category = canonical_category(pick(rec, ["place_category", "dest_category"], NA))
        extra = extras.get(rid) or extras.get(given_uuid or "") or {}
        edu_raw = extra.get("education_level") or pick(rec, ["education_level", "education", "학력"])
        edu_raw = EDUCATION_ALIASES.get(edu_raw, edu_raw) if edu_raw else None
        if edu_raw and edu_raw not in EDUCATION_DQ1:
            raise InputError(f"{where}: 학력 '{edu_raw}'를 알 수 없습니다. 쓸 수 있는 값: {' / '.join(EDUCATION_DQ1)}")
        if not edu_raw:
            notes["education_missing"] += 1
        edu = EDUCATION_DQ1[edu_raw] if edu_raw else NA
        own_uuid = extra.get("uuid") or given_uuid
        if not own_uuid:
            notes["uuid_generated"] += 1
        occupation = pick(rec, ["occupation", "job", "직업"], "기타")
        occ, basis = classify_occupation(occupation, occupation_overrides, seed)
        notes["occupation_basis"].setdefault(basis, {})[occupation] = occ["dq3_13"]

        fixed = mode in FIXED_MODES
        model_type = "fixed_constraint" if fixed else ("access" if scope == "external" else "neighborhood")
        main_alt = MAIN_ALT_BY_MODE.get(mode, NA)
        base_alt = NA if fixed else main_alt if model_type == "neighborhood" else ("car" if access_mode == MODE_CAR else "bus")
        q17b = Q17B_NONCOMMUTE if commute == "안함" else Q17B_BY_MODE.get(mode, NA)
        purpose = "commute_transfer" if commute == "함" else "leisure" if place_category == CAT_PARK else "near_errand"
        residents.append({
            "resident_id": rid, "uuid": own_uuid or f"{district_id}-{rid}", "below_min_age": below_min_age,
            "sex": sex, "sex_label": SEX_LABEL[sex], "male": 1 if sex == "남자" else 0, "age": age, "age_band6": age_band6(age),
            "education_dq1": edu, "education4": EDUCATION4[edu] if edu != NA else NA,
            "occupation": occupation, "occupation_dq3": occ["dq3_13"], "occupation4": occ["group4"],
            "commute_status": commute, "baseline_travel_mode": mode, "scope": scope,
            "place_category": place_category, "place_name": raw_text(rec, ["place_name", "dest_name", "목적지"], NA),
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
POI_ID = ["id", "poi_id", "facility_id", "대여소번호", "osmid", "osm_id"]
POI_NAME = ["name", "시설명", "상호명", "대여소명", "학교명", "공원명", "정류장명", "역명", "station_name"]
POI_LAT, POI_LON = ["lat", "latitude", "위도", "y"], ["lon", "lng", "longitude", "경도", "x"]


def canonical_category(category: str, sub_category: str = "") -> str:
    """POI 종류를 표준 표기로. 모르는 값은 그대로 돌려준다(부르는 쪽이 집계해 알린다)."""
    c = (category or "").strip()
    if c in ALL_CATEGORIES:
        return c
    low = c.lower()
    if low in ("school_work", "school-work", "school/work"):         # 학교와 직장을 한 종류로 묶고 세부 유형으로 나눈 자료
        sub = (sub_category or "").lower()
        if "school" in sub or "학교" in sub:
            return CAT_SCHOOL
        if any(w in sub for w in ("office", "work", "company", "업무", "오피스", "회사")):
            return CAT_OFFICE
        return c
    return CATEGORY_ALIASES.get(c) or CATEGORY_ALIASES.get(low) or c


def category_from_filename(path: Path) -> str | None:
    stem = path.stem.lower()
    for category, words in FILE_CATEGORY_HINTS:
        if any(w in stem for w in words):
            return category
    return None


def find_poi_files(root: Path) -> list[Path]:
    """POI 파일. inputs/poi/ 폴더에 파일이 있으면 그 안의 CSV·GeoJSON 전부, 없으면 poi.csv 하나."""
    folder = root / "poi"
    if folder.is_dir():
        files = sorted(f for f in folder.iterdir() if f.is_file() and f.suffix.lower() in (".csv", ".geojson", ".json"))
        if files:
            return files
    single = find_file(root, "poi")
    return [single] if single else []


def _representative_point(geometry: dict):
    """도형을 점 하나로. 점은 그대로, 선은 가운데 꼭짓점, 면은 바깥 고리 꼭짓점의 평균."""
    kind, c = geometry.get("type"), geometry.get("coordinates")
    try:
        if kind == "Point":
            return float(c[0]), float(c[1])
        if kind == "LineString":
            mid = c[len(c) // 2]
            return float(mid[0]), float(mid[1])
        if kind in ("MultiPoint", "Polygon", "MultiLineString", "MultiPolygon"):
            pts = c if kind == "MultiPoint" else c[0] if kind == "Polygon" else max(c, key=len) if kind == "MultiLineString" else max((poly[0] for poly in c), key=len)
            if len(pts) > 1 and pts[0] == pts[-1]:
                pts = pts[:-1]
            return sum(float(q[0]) for q in pts) / len(pts), sum(float(q[1]) for q in pts) / len(pts)
    except (TypeError, IndexError, ValueError, ZeroDivisionError):
        return None
    return None


def _geojson_records(path: Path) -> list[dict]:
    data = read_json(path)
    if not isinstance(data, dict) or not isinstance(data.get("features"), list):
        raise InputError(f"{path.name}: GeoJSON(FeatureCollection)이 아닙니다")
    crs = str(((data.get("crs") or {}).get("properties") or {}).get("name") or "")
    if crs and not any(tag in crs for tag in ("CRS84", "4326")):
        raise InputError(f"{path.name}: 좌표계가 위도·경도(EPSG:4326)가 아닙니다({crs}). geopandas라면 gdf.to_crs(4326) 로 바꿔 저장합니다")
    records = []
    for feature in data["features"]:
        point = _representative_point(feature.get("geometry") or {})
        if point is None:
            continue
        rec = {str(k): ("" if v is None else str(v)) for k, v in (feature.get("properties") or {}).items()}
        rec["__lon"], rec["__lat"] = point
        records.append(rec)
    return records


def load_poi(paths: list[Path] | Path) -> tuple[list, dict, list]:
    """POI를 읽는다. 돌려주는 것: 행 목록, 모르는 종류 집계, 알림.

    파일이 하나면(poi.csv) 열이 엄격하다: id, category, name, lat, lon.
    poi/ 폴더에 여러 개를 넣었으면 종류 열이 없는 파일은 파일 이름으로 종류를 읽고(bus_stops.geojson → 버스정류장),
    숫자뿐이거나 없는 id에는 파일 이름을 앞에 붙여 겹치지 않게 한다.
    """
    paths = [paths] if isinstance(paths, Path) else list(paths)
    many = len(paths) > 1 or any(f.suffix.lower() != ".csv" for f in paths)
    rows, seen, unknown, notes = [], set(), {}, []
    for path in paths:
        is_geo = path.suffix.lower() != ".csv"
        records = _geojson_records(path) if is_geo else read_csv(path)
        file_category = category_from_filename(path)
        if not records:
            notes.append(f"{path.name}: 읽을 행이 없어 건너뜀")
            continue
        has_category = any(k in records[0] for k in ("category", "종류", "범주"))
        has_point = is_geo or (pick(records[0], POI_LAT) is not None and pick(records[0], POI_LON) is not None)
        if many and (not has_point or not (has_category or file_category)):
            notes.append(f"{path.name}: {'좌표 열이 없어' if not has_point else '종류를 알 수 없어'} 건너뜀(POI 파일이 아니면 그대로 두어도 됩니다)")
            continue
        count = 0
        for line, rec in enumerate(records, start=2):
            pid = pick(rec, POI_ID)
            if many and (not pid or pid.replace(".", "").isdigit()):
                pid = f"{path.stem}:{pid or line - 1}"
            if not pid:
                raise InputError(f"POI {line}행: id가 비었습니다")
            if pid in seen:
                raise InputError(f"POI: id가 겹칩니다({pid})")
            seen.add(pid)
            sub = pick(rec, ["sub_category", "subcategory"], NA)
            cat_text = pick(rec, ["category", "종류", "범주"])
            cat = canonical_category(cat_text, sub) if cat_text is not None else (file_category or "")
            if "__lon" in rec:
                lon, lat = rec["__lon"], rec["__lat"]
            else:
                lat_text, lon_text = pick(rec, POI_LAT), pick(rec, POI_LON)
                if lat_text is None or lon_text is None:
                    raise InputError(f"POI {pid}: 위도·경도 열이 없습니다(lat, lon 또는 latitude, longitude)")
                lat, lon = number(lat_text, f"POI {pid} lat"), number(lon_text, f"POI {pid} lon")
            if not in_korea(lon, lat):
                raise InputError(f"POI {pid}: 좌표가 한국 범위를 벗어납니다(lat={lat}, lon={lon}). 위도·경도 열이 바뀌지 않았는지, 위경도(EPSG:4326)가 맞는지 확인합니다")
            if cat not in ALL_CATEGORIES:
                unknown[cat] = unknown.get(cat, 0) + 1
            name = raw_text(rec, POI_NAME, f"{cat or 'POI'}({pid.split(':')[-1]})" if many else NA)
            rows.append({"id": pid, "category": cat, "sub_category": sub, "name": name, "lat": lat, "lon": lon})
            count += 1
        if many:
            notes.append(f"{path.name}: {count}곳")
    return rows, unknown, notes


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
