#!/usr/bin/env python3
"""레거시 시뮬레이터(legacy_sim/)에서 3D 생활세계에 실제로 필요한 파일만 app/으로 옮긴다.

    python scripts/extract_legacy_world.py

하는 일
1. 3D 세계 진입 모듈(world3d.observation-v2.js)에서 import를 따라가 필요한 모듈만 고른다(스냅샷 중복·검수 기록·Pyodide·
   파이썬 엔진·레거시 화면 껍데기는 대상이 아니다).
2. 복사하면서 루트 절대경로(/candidate/...)를 상대 경로로 바꾼다.
3. 핵심 주제와 무관한 검사·장식 모듈(건물 외관 검사, 스페이스K·코오롱 표시, 옥상 장식, 건축물대장 높이 검토)은
   옮기지 않고, 같은 이름을 내보내는 빈 대체 모듈(removed-inspection-stubs.js)로 연결한다.
4. three.js·Leaflet 벤더, 인물·차량 모델, 강서구 도형 자료, 라이선스 문서를 정해진 자리에 복사한다.

원본 폴더는 읽기만 한다. 결과 목록은 reports/legacy_extraction.json에 남는다.
"""
from __future__ import annotations

import hashlib
import json
import re
import shutil
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
LEGACY_DIST = REPO_ROOT / "legacy_sim" / "dist"
APP = REPO_ROOT / "app"
MANIFEST_PATH = REPO_ROOT / "reports" / "legacy_extraction.json"   # 무엇을 어디서 옮겼는지의 기록(배포 폴더 밖에 둔다)
R13 = "candidate/r20261005-1337"   # 지도 도형·three.js·남성 인물 모델
R14 = "candidate/r20261005-1437"   # 강서구 대중교통망
R19 = "candidate/r20261005-2019"   # 최신 화면 모듈

# 3D 세계와 재생에 쓰는 진입 모듈(새 화면이 직접 import 하는 것)
ENTRY_MODULES = ["world3d.observation-v2.js"]

# 옮기지 않는 모듈: 핵심 주제와 무관한 검사 시점·예시 외관·옥상 장식
REMOVED_MODULES = {
    "apartment-facade-inspection-camera-v1.js": "아파트 외관 검사 시점",
    "road-inspection-camera-v1.js": "도로 표면 검사 시점",
    "magok-street-inspection-camera-v1.js": "마곡 가로 검사 시점",
    "exterior-landmarks-integration-v1.js": "스페이스K·식물원 온실 예시 외관 설치기",
    "exterior-landmark-shell-mask-v1.js": "예시 외관용 재질 마스크",
    "botanic-conservatory-display-v1.js": "식물원 온실 예시 외관",
    "botanic-conservatory-shell-mask-v1.js": "식물원 온실 재질 마스크",
    "landmark-badge-focus-v1.js": "랜드마크 배지",
    "spacek-landmark-display-v1.js": "스페이스K 예시 외관·시점",
    "kolon-west-display-v1.js": "코오롱 서측 예시 외피·시점",
    "kolon-west-integration-v1.js": "코오롱 예시 외피 설치기",
    "kolon-south-ground-view-v1.js": "코오롱 남측 지상 시점",
    "roof-composition-v1.js": "옥상 설비 장식",
}
STUB_NAME = "removed-inspection-stubs.js"
STUB_SOURCE = """// 레거시의 검사·장식 모듈을 뺀 자리. 3D 세계 코드가 같은 이름을 불러도 아무 일도 하지 않는다.
// (건물 외관 검사, 스페이스K·코오롱 예시 외관, 옥상 설비 장식 — scripts/extract_legacy_world.py 참고)
export const FACADE_INSPECTION_MODE = '__removed_facade_inspection__';
export const verifyFacadeInspectionSource = () => ({ ok: false, reason: 'removed' });
export const frameFacadeInspection = () => null;
export const facadeInspectionPoseMatches = () => false;
export const facadeInspectionSentinelValid = () => false;
export const frameRoadInspection = () => null;
export const roadInspectionPoseMatches = () => false;
export const installExteriorLandmarks = () => null;
export const frameSpaceKLandmark = () => null;
export const frameKolonLandmark = () => null;
export const frameKolonSouthGround = () => null;
export const isKolonSouthGroundMode = () => false;
export const installKolonWest = () => null;
export const installRoofComposition = () => null;
"""

VENDOR_THREE = ["three.module.js", "three.core.js", "OrbitControls.js", "GLTFLoader.js", "SkeletonUtils.js", "BufferGeometryUtils.js"]
OLD_VENDOR_PREFIX = "/candidate/r20261005-1337/vendor/"
NEW_VENDOR_PREFIX = "../vendor/three/"

# 3D 장면 자료: (배포 경로, 원본 경로). 확장자를 .json으로 통일해 호스팅에서 압축 전송되게 한다(내용은 그대로).
SCENE_DATA = [
    ("data/world/gangseo/buildings.json", f"{R13}/data/gangseo/buildings.runtime.geojson"),
    ("data/world/gangseo/roads.json", f"{R13}/data/gangseo/roads.runtime.geojson"),
    ("data/world/gangseo/greenspaces.json", f"{R13}/data/gangseo/greenspaces.runtime.geojson"),
    ("data/world/gangseo/water.json", f"{R13}/engine_bundle/engine/free_layout_provenance_candidate/data/known_water.geojson"),
    ("data/world/gangseo/boundary.json", f"{R13}/data/gangseo/boundary.geojson"),
    ("data/world/gangseo/dongs.json", f"{R13}/data/gangseo/districts.runtime.geojson"),
    ("data/world/gangseo/landmarks.json", f"{R13}/data/landmarks.geojson"),
    ("data/world/gangseo/facilities.json", f"{R13}/data/transport/facilities.geojson"),
    ("data/world/gangseo/transit.json", f"{R14}/engine_bundle/gangseo_network_extension/processed/transit_osm_candidate.json"),
]
TAG_URL_REWRITES = {
    "transport-road-tags-v5.json": [('"/candidate/r20261005-1337/data/gangseo/roads.runtime.geojson"', '"../data/world/gangseo/roads.json"')],
    "landscape-tags-v5.json": [
        ('"/candidate/r20261005-1337/data/gangseo/greenspaces.runtime.geojson"', '"../data/world/gangseo/greenspaces.json"'),
        ('"/candidate/r20261005-1337/data/gangseo/water.runtime.geojson"', '"../data/world/gangseo/water.json"'),
    ],
}
AVATARS = ("data/world/gangseo/avatars.json", f"{R13}/data/avatars.json")
BINARY_ASSETS = [
    ("assets/characters/female.glb", f"{R19}/assets/characters/female-r3-heel-contour-89520692cb95.glb"),
    ("assets/characters/male.glb", f"{R13}/assets/characters/male.glb"),
    ("assets/vehicles/quaternius-normalcar1.glb", f"{R19}/assets/vehicles/quaternius-normalcar1.glb"),
    ("assets/vehicles/LICENSE-Quaternius-CC0.txt", f"{R19}/assets/vehicles/LICENSE-Quaternius-CC0.txt"),
]
LEAFLET = [
    ("vendor/leaflet/leaflet.js", f"{R19}/station-layout-editor/vendor/leaflet.js"),
    ("vendor/leaflet/leaflet.css", f"{R19}/station-layout-editor/vendor/leaflet.css"),
    ("vendor/leaflet/LICENSE.txt", f"{R19}/station-layout-editor/vendor/LEAFLET-LICENSE"),
]
LICENSES = [("licenses/THREE-LICENSE.txt", "licenses/THREE-LICENSE.txt")]
# 실내 활동·공간 모형(순수 JS). 주민이 집·직장 안에서 무엇을 하는지와 방·가구 배치를 만든다.
# 3D 화면은 여기의 표본 함수(spatialEpisodeStateAt)로 실내 위치를 읽고, scripts/build_indoor_record.mjs가 같은 모듈로 실내 기록을 미리 계산한다.
INDOOR_MODEL = ["activity_model.mjs", "spatial/bind-activity.mjs", "spatial/indoor-spatial.mjs"]

IMPORT_RE = re.compile(
    r"""(?:\bimport\s*(?:[\w*${}\s,]+?\s*from\s*)?|\bexport\s*[\w*${}\s,]+?\s*from\s*|\bimport\s*\(\s*)(?:"([^"\n]+)"|'([^'\n]+)')"""
)
URL_REF_RE = re.compile(r"""new\s+URL\(\s*['"](\./[^'"]+)['"]\s*,\s*import\.meta\.url""")


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def read_legacy(rel: str) -> bytes:
    p = LEGACY_DIST / rel
    if not p.is_file():
        sys.exit(f"레거시 파일이 없다: {rel} (legacy_sim/ 폴더가 simulator-public110 원본인지 확인)")
    return p.read_bytes()


def replace_once(text: str, old: str, new: str, where: str) -> str:
    if text.count(old) != 1:
        sys.exit(f"{where}: 바꿀 문자열이 정확히 한 번 나와야 하는데 {text.count(old)}번 나온다 → {old[:70]}")
    return text.replace(old, new)


def rewrite_module(name: str, text: str) -> str:
    """모듈 한 개에 적용하는 수정. 무엇을 바꾸는지 여기 한곳에 모아 둔다."""
    # (1) three.js 벤더의 루트 절대 import → 상대 경로
    text = text.replace(OLD_VENDOR_PREFIX, NEW_VENDOR_PREFIX)
    # (2) 제거한 모듈을 가리키는 import → 빈 대체 모듈
    for removed in REMOVED_MODULES:
        text = text.replace(f"'./{removed}'", f"'./{STUB_NAME}'").replace(f'"./{removed}"', f'"./{STUB_NAME}"')
    if name == "world3d.observation-v2.js":
        # (3) 건축물대장 높이 검토 표시를 끈다(원자료 높이 그대로 그린다)
        text = replace_once(text, "{legacyRoads:'deferred'}", "{legacyRoads:'deferred',registerHeightReview:false}", name)
        # (3-1) 대여소 표지에 글자 라벨을 쓸 수 있게 한다(예: '신규'). 라벨이 없으면 예전처럼 'N대'를 적는다.
        text = replace_once(text, "const number=inventory[id]??'+';", "const number=s.label??inventory[id]??'+';", name)
        text = replace_once(text, "c.fillStyle='#245c50';c.font='bold 38px sans-serif';c.textAlign='center';c.fillText(number==='+'?'+':number+'대',64,47)",
                            "const long=typeof number==='string'&&number.length>3;c.fillStyle=s.is_new?'#8c0f58':'#245c50';c.font='bold '+(long?24:38)+'px sans-serif';c.textAlign='center';"
                            "c.fillText(typeof number==='string'?number:number+'대',64,long?42:47)", name)
        # (3-2) 신규 대여소는 기둥·표지 색을 달리해 기존 대여소와 구분한다
        text = replace_once(text, "box(.06,1.7,.06,material('#467c6b'),2.6,.85,0),box(.55,.4,.07,material('#467c6b'),2.6,1.5,0)",
                            "box(.06,1.7,.06,material(s.is_new?'#b0126f':'#467c6b'),2.6,.85,0),box(.55,.4,.07,material(s.is_new?'#b0126f':'#467c6b'),2.6,1.5,0)", name)
        # (3-3) 야외 활동(공원, 시장 골목 등 건물 안으로 연결되지 않은 목적지)은 원반 표식 대신 그 자리에 서 있는 사람으로 그린다.
        #       실내 기록의 에피소드에 open_air 표시가 있을 때만 해당한다(scripts/build_indoor_record.mjs).
        text = replace_once(text, "return {coordinate:indoor.coordinate,worldPosition:indoor.position,place:bound,indoor,visualOffsetMeters:[0,0]};",
                            "return {coordinate:indoor.coordinate,worldPosition:indoor.position,place:bound,indoor,visualOffsetMeters:[0,0],openAir:Boolean(!space&&indoor.episode?.open_air)};", name)
        stationary_unassigned = "['home','activity','next_departure_wait'].includes(a.phase)&&this.presentation(a).place?.status!=='assigned'"
        if text.count(stationary_unassigned) != 2:
            sys.exit(f"{name}: 머무는 주민의 표식 조건이 두 번 나와야 하는데 {text.count(stationary_unassigned)}번 나온다")
        text = text.replace(stationary_unassigned, stationary_unassigned + "&&!this.presentation(a).openAir")
        # (3-5) 대여소가 200곳 안팎이라, 멀리 있는 대여소는 그리지 않는다(구 전체를 볼 때는 점으로도 보이지 않는 크기다)
        text = replace_once(text, "g.userData.stationName=s.name??id;g.visible=!this.showInterior;",
                            "g.userData.stationName=s.name??id;g.visible=!this.showInterior&&g.position.distanceTo(this.camera.position)<1500;", name)
        # (3-6) 화면 아래 안내 문구를 쉬운 말로
        text = replace_once(text, "'합성 실내 '+(interior.floor+1)+'층 · 지붕과 벽을 낮춰 표시'", "'건물 안 '+(interior.floor+1)+'층 · 지붕과 벽을 낮춰 표시'", name)
        text = replace_once(text, "'활동 위치 표시 · 연결된 건물 미확인'", "(this.presentation(chosen).openAir?'건물 밖 활동 위치':'환승 지점 · 구 밖에 나가 있음')", name)
    if name == "living-state.js":
        # (3-4) 대여소에서 자전거를 잡고 서 있는 동안의 상태 문구
        text = replace_once(text, "label:phase==='waiting'?'승차를 기다리는 중':phase==='access_walk'&&String(s.mode).includes('bicycle')?'자전거를 끌고 이동'",
                            "label:phase==='waiting'?(s.mode==='shared_bicycle'?'따릉이를 빌리는 중':'승차를 기다리는 중'):phase==='access_walk'&&String(s.mode).includes('bicycle')?'자전거를 끌고 이동'", name)
    if name == "road-display-metadata-v5.js":
        # (5) 도로·조경 표시 태그의 바이트 해시 대조를 뺀다. 태그 파일 안의 레거시 주소(runtime_url)를 고쳐 쓰기 때문이고,
        #     Git 줄바꿈 변환으로 초기화가 멈추는 일도 막는다. 구조 검사(원자료 id 대조)는 그대로 남는다.
        text = replace_once(text, "||await digest(bytes)!==ROAD_DISPLAY_SHA256", "", name)
        text = replace_once(text, "||await digest(bytes)!==LANDSCAPE_DISPLAY_SHA256", "", name)
    if name == "register-height-display-review-v1.js":
        # (4) 층 리듬 계산 함수 때문에 파일은 남기되, 쓰지 않는 검토 자료의 루트 절대 주소를 없앤다
        text = replace_once(text, "'/candidate/r20261005-2019/register-height-review-v1.json'", "''", name)
    if name == "source-area-display-lifecycle-v1.js":
        # (6) 싣지 않는 보관 파일로 가는 링크를 글자로 바꾼다(이 안내문은 새 화면에는 표시되지 않는다)
        text = replace_once(text, '<a href="source-area-original-20261011.geojson" target="_blank" rel="noopener">보관된 원천 도형</a>',
                            '보관된 원천 도형', name)
    return text


def module_closure() -> tuple[list[str], list[str]]:
    """진입 모듈에서 상대 import를 따라간 모듈 목록과, 모듈이 import.meta.url 기준으로 읽는 보조 파일 목록."""
    seen: dict[str, str] = {}
    aux: set[str] = set()
    queue = list(ENTRY_MODULES)
    while queue:
        name = queue.pop()
        if name in seen or name in REMOVED_MODULES or name == STUB_NAME:
            continue
        text = rewrite_module(name, read_legacy(f"{R19}/{name}").decode("utf-8"))
        seen[name] = text
        for m in IMPORT_RE.finditer(text):
            spec = (m.group(1) or m.group(2)).split("?")[0]
            if spec.startswith("./"):
                if "/" in spec[2:]:
                    sys.exit(f"{name}: 하위 폴더 import는 평탄화 대상이 아니다 → {spec}")
                queue.append(spec[2:])
            elif spec.startswith(NEW_VENDOR_PREFIX):
                if spec[len(NEW_VENDOR_PREFIX):] not in VENDOR_THREE:
                    sys.exit(f"{name}: 목록에 없는 벤더 파일을 import 한다 → {spec}")
            else:
                sys.exit(f"{name}: 처리 규칙이 없는 import → {spec}")
        for m in URL_REF_RE.finditer(text):
            aux.add(m.group(1)[2:])
    return sorted(seen), sorted(aux)


def write(rel: str, data: bytes) -> None:
    dst = APP / rel
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_bytes(data)


def main() -> None:
    if not LEGACY_DIST.is_dir():
        sys.exit(f"레거시 원본이 없다: {LEGACY_DIST}")
    records: list[dict] = []

    def put(rel: str, src_rel: str | None, data: bytes, note: str = "") -> None:
        src = read_legacy(src_rel) if src_rel else b""
        write(rel, data)
        records.append({
            "path": rel, "bytes": len(data), "sha256": sha256(data),
            "source": f"legacy_sim/dist/{src_rel}" if src_rel else "(생성)",
            "source_sha256": sha256(src) if src_rel else "",
            "modified": bool(src_rel) and src != data, "note": note,
        })

    # 이전 추출물 정리(이 스크립트가 만드는 폴더만 비운다)
    for d in ("world3d", "vendor/three", "vendor/leaflet", "assets", "data/world", "licenses"):
        if (APP / d).exists():
            shutil.rmtree(APP / d)

    modules, aux = module_closure()
    for name in modules:
        src_rel = f"{R19}/{name}"
        text = rewrite_module(name, read_legacy(src_rel).decode("utf-8"))
        if "/candidate/" in text or "/living-world" in text or "/research-v1/" in text:
            sys.exit(f"{name}: 루트 절대경로가 남아 있다")
        put(f"world3d/{name}", src_rel, text.encode("utf-8"), "모듈")
    put(f"world3d/{STUB_NAME}", None, STUB_SOURCE.encode("utf-8"), "제거한 검사·장식 모듈의 빈 대체")
    for name in aux:
        if name == "register-height-review-v1.json":
            continue  # 검토 표시를 껐으므로 싣지 않는다
        src_rel = f"{R19}/{name}"
        data = read_legacy(src_rel)
        if name == "vehicle-assets-v5.json":
            # 차량 모델을 app/assets/ 아래에 두므로 목록 안의 상대 주소를 맞춘다(목록 자체는 해시로 묶여 있지 않다)
            text = data.decode("utf-8")
            text = replace_once(text, '"./assets/vehicles/quaternius-normalcar1.glb"', '"../assets/vehicles/quaternius-normalcar1.glb"', name)
            text = replace_once(text, '"./assets/vehicles/LICENSE-Quaternius-CC0.txt"', '"../assets/vehicles/LICENSE-Quaternius-CC0.txt"', name)
            data = text.encode("utf-8")
        if name in TAG_URL_REWRITES:
            # 태그 파일에 메타데이터로 남은 레거시 주소를 새 자료 위치로 바꾼다(가져오지는 않는 값이다)
            text = data.decode("utf-8")
            for old, new in TAG_URL_REWRITES[name]:
                text = replace_once(text, old, new, name)
            data = text.encode("utf-8")
        put(f"world3d/{name}", src_rel, data, "표시 보조 자료")

    for name in VENDOR_THREE:
        put(f"vendor/three/{name}", f"{R13}/vendor/{name}", read_legacy(f"{R13}/vendor/{name}"), "three.js r180")
    for rel, src_rel in LEAFLET:
        put(rel, src_rel, read_legacy(src_rel), "Leaflet 1.9.4")
    leaflet_images = LEGACY_DIST / R19 / "station-layout-editor" / "vendor" / "images"
    for img in sorted(leaflet_images.glob("*")):
        if img.is_file():
            src_rel = img.relative_to(LEGACY_DIST).as_posix()
            put(f"vendor/leaflet/images/{img.name}", src_rel, img.read_bytes(), "Leaflet 기본 아이콘")
    for name in INDOOR_MODEL:
        src_rel = f"{R19}/indoor-model/{name}"
        data = read_legacy(src_rel)
        if b"/candidate/" in data or b"/living-world" in data:
            sys.exit(f"indoor-model/{name}: 루트 절대경로가 남아 있다")
        put(f"world3d/indoor-model/{name}", src_rel, data, "실내 활동·공간 모형(내용 그대로)")
    for rel, src_rel in BINARY_ASSETS + LICENSES:
        put(rel, src_rel, read_legacy(src_rel), "모델·라이선스")
    char_lic = LEGACY_DIST / "licenses" / "characters"
    for f in sorted(char_lic.rglob("*")):
        if f.is_file():
            src_rel = f.relative_to(LEGACY_DIST).as_posix()
            put(f"licenses/characters/{f.relative_to(char_lic).as_posix()}", src_rel, f.read_bytes(), "인물 모델 라이선스")
    for rel, src_rel in SCENE_DATA:
        put(rel, src_rel, read_legacy(src_rel), "3D 장면 자료(내용 그대로, 확장자만 .json)")

    # 아바타: 외형 정보만 남기고 이름·직업 서술은 싣지 않는다(공개 사이트용)
    av = json.loads(read_legacy(AVATARS[1]).decode("utf-8"))
    av.pop("provenance", None)        # 레거시 내부 파일 경로 기록
    av.pop("asset_options", None)     # 레거시 자산 폴더 경로 기록(3D 모듈은 profiles만 읽는다)
    for p in av["profiles"]:
        p["display"] = {"name": p["resident_id"]}
        p.pop("source_persona_sha256", None)
    put(AVATARS[0], AVATARS[1], (json.dumps(av, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8"),
        "주민 100명의 3D 외형(이름·직업 서술 제거)")

    manifest = {
        "note": "scripts/extract_legacy_world.py가 legacy_sim/dist에서 옮긴 파일 목록. 손으로 고치지 않는다.",
        "legacy_release": "simulator-public110 / candidate r20261005-2019",
        "entry_modules": ENTRY_MODULES,
        "removed_modules": REMOVED_MODULES,
        "disabled_features": {"register_height_review": "건축물대장 높이 검토 표시(원자료 높이로 그림)"},
        "file_count": len(records),
        "total_bytes": sum(r["bytes"] for r in records),
        "files": sorted(records, key=lambda r: r["path"]),
    }
    MANIFEST_PATH.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    total_legacy = sum(p.stat().st_size for p in LEGACY_DIST.rglob("*") if p.is_file())
    by: dict[str, list] = {}
    for r in records:
        top = r["path"].split("/")[0] + ("/" + r["path"].split("/")[1] if r["path"].startswith(("data/", "vendor/", "assets/")) else "")
        by.setdefault(top, [0, 0])
        by[top][0] += 1
        by[top][1] += r["bytes"]
    print(f"옮긴 파일 {len(records)}개, {manifest['total_bytes'] / 1e6:.2f} MB (레거시 dist {total_legacy / 1e6:.1f} MB의 {100 * manifest['total_bytes'] / total_legacy:.1f}%)")
    for k, (n, b) in sorted(by.items(), key=lambda kv: -kv[1][1]):
        print(f"  {k:24s} {n:4d}개 {b / 1e6:7.2f} MB")
    print(f"모듈 {len(modules)}개(+대체 모듈 1개), 내용 수정 {sum(1 for r in records if r['modified'])}개, 제외한 검사·장식 모듈 {len(REMOVED_MODULES)}개")


if __name__ == "__main__":
    main()
