#!/usr/bin/env python3
"""Phase 5 검증: 3D 생활세계 복구와, 3D 자산 없이 표준 자료만으로 도는 2D 전체 기능.

    python scripts/verify_phase5.py

확인하는 것
- 하루 기록: 따릉이로 이동하는 주민(걷기 → 대여 → 주행 → 반납 → 걷기), 대여소 자전거 수, 설치 전·후 같은 시간표
- 실내 기록(indoor.json): 지금 주민 자료와 맞는지, 모든 주민이 하루 종일 빠짐없이 그려지는지
- 표준 자료 네 파일만 든 사본 사이트(3D 모듈·건물 자료·인물 모델·경로·요약 파일이 전혀 없다)를 만들어
  브라우저에서 전체 흐름(핀 찍기, 에이전트 심사, 같은 곳수 비교, 재생)이 오류 없이 돌고, 입지와 숫자가 강서구 원본과 같은지
- 브라우저: 원본 사이트에서 3D 생활세계로 전환, WebGL2가 안 되는 기기
  화면 전수 점검(scripts/browser_check.cjs)을 사본에는 flow · parity 구간과 원본 대조로, 원본에는 3d 구간으로 돌린다
"""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import _district_lib as lib  # noqa: E402
import validate_district_data as validator  # noqa: E402
from _verify_common import APP, REPO, Checks, LocalServer, add_browser_result, run_browser_checks  # noqa: E402

STANDARD_ID = "std100"
REQUIRED_FOUR = ["boundary.geojson", "residents.json", "existing_stations.json", "candidates.json"]
HEAVY_3D = ["world3d", "vendor/three", "data/world", "assets"]


def build_standard_only_site(dest: Path, source_id: str = "gangseo") -> dict:
    """app/ 에서 3D에 쓰는 것을 모두 빼고, 자치구 하나에 표준 자료 네 파일만 넣은 사본을 만든다.

    요약(precomputed_summary.json), 경로, 바탕 지도, 행정동 경계, 실내 기록도 넣지 않는다.
    """
    site = dest / "app"
    skip = {(APP / h).resolve() for h in HEAVY_3D} | {(APP / "data" / "districts").resolve()}

    def ignore(folder: str, names: list[str]) -> list[str]:
        return [n for n in names if (Path(folder) / n).resolve() in skip]

    shutil.copytree(APP, site, ignore=ignore)
    folder = site / "data" / "districts" / STANDARD_ID
    folder.mkdir(parents=True)
    for name in REQUIRED_FOUR:
        shutil.copyfile(lib.DISTRICTS / source_id / name, folder / name)
    config = lib.load_config()
    source = next(d for d in config["districts"] if d["id"] == source_id)
    config["districts"] = [{"id": STANDARD_ID, "name": "표준자료구", "sgg_code": source.get("sgg_code"), "status": "ready", "world3d": False, "summary": False}]
    config["default_district"] = STANDARD_ID
    (site / "data" / "app-config.json").write_text(json.dumps(config, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return {"root": site, "files": sorted(p.name for p in folder.iterdir()), "megabytes": round(sum(p.stat().st_size for p in site.rglob("*") if p.is_file()) / 1e6, 2),
            "heavy_left": [h for h in HEAVY_3D if (site / h).exists()], "entry": config["districts"][0]}


def static_checks(c: Checks) -> None:
    print("하루 기록과 실내 기록(Node)")
    if not shutil.which("node"):
        c.add("world_day.node_test", True, "node 없음", skipped=True)
    else:
        proc = subprocess.run(["node", str(REPO / "scripts" / "test_world_day.mjs"), "--json"], capture_output=True, text=True, cwd=REPO)
        try:
            rep = json.loads(proc.stdout)
            failed = [x["id"] for x in rep["checks"] if not x["ok"]]
            c.add("world_day.node_test", rep["passed"] and proc.returncode == 0, failed[:6] or None)
            c.rows.append({"id": "world_day.info.summaries", "ok": True, "skipped": False, "detail": rep["summaries"]})
        except json.JSONDecodeError:
            c.add("world_day.node_test", False, (proc.stdout + proc.stderr)[-400:])

    print("3D 생활세계 구성")
    config = lib.load_config()
    for d in config["districts"]:
        if not d.get("world3d"):
            continue
        folder = lib.DISTRICTS / d["id"]
        record = folder / "indoor.json"
        summary = lib.read_json(folder / "precomputed_summary.json")
        size = record.stat().st_size / 1e6 if record.exists() else 0
        c.add(f"world.{d['id']}.indoor_record_listed_and_reasonable_size", record.exists() and "indoor.json" in summary.get("optional_files", []) and 0.5 < size < 25, {"megabytes": round(size, 2)})
        c.add(f"world.{d['id']}.scene_data_present", all((APP / "data" / "world" / d["id"] / f"{n}.json").exists() for n in ("buildings", "roads", "avatars")))
    model = APP / "world3d" / "indoor-model"
    c.add("world.indoor_model_modules_shipped", all((model / p).exists() for p in ("activity_model.mjs", "spatial/bind-activity.mjs", "spatial/indoor-spatial.mjs")))
    world = (APP / "world3d" / "world3d.observation-v2.js").read_text(encoding="utf-8")
    living = (APP / "world3d" / "living-state.js").read_text(encoding="utf-8")
    c.add("world.display_patches_applied", world.count("openAir") >= 3 and "s.is_new?'#b0126f'" in world and "따릉이를 빌리는 중" in living and "distanceTo(this.camera.position)<1500" in world)
    host = (APP / "js" / "world" / "world-host.js").read_text(encoding="utf-8")
    c.add("world.host_attaches_indoor_record", "setIndoorModel" in host and "base_day_signature" in host and "stationInventory" in host)
    mobile_safe = "indoor.json" not in (APP / "js" / "data.js").read_text(encoding="utf-8")
    c.add("world.indoor_record_not_loaded_by_2d_path", mobile_safe, "data.js가 실내 기록을 직접 받으면 휴대폰에서도 내려받게 된다")
    builder = (REPO / "scripts" / "build_indoor_record.mjs").exists()
    c.add("world.indoor_builder_script_exists", builder)

    print("표준 자료 네 파일만 든 자치구")
    with tempfile.TemporaryDirectory() as tmp:
        info = build_standard_only_site(Path(tmp))
        c.add("std.site_has_no_3d_assets", not info["heavy_left"], info["heavy_left"])
        c.add("std.district_folder_has_exactly_four_files", info["files"] == sorted(REQUIRED_FOUR), info["files"])
        c.rows.append({"id": "std.info.site_megabytes", "ok": True, "skipped": False, "detail": info["megabytes"]})
        real_root = validator.DISTRICTS
        validator.DISTRICTS = info["root"] / "data" / "districts"
        try:
            rep = validator.check_district(info["entry"], run_engine=False)
            c.add("std.validator_accepts_four_files", not rep.errors and not rep.warnings, rep.errors[:2] or rep.warnings[:2])
            entry = {k: v for k, v in info["entry"].items() if k != "summary"}
            rep = validator.check_district(entry, run_engine=False)
            c.add("std.validator_warns_when_summary_missing_and_not_declared", not rep.errors and any("precomputed_summary.json" in w for w in rep.warnings), rep.errors[:2] or rep.warnings[:2])
        finally:
            validator.DISTRICTS = real_root
    loader = (APP / "js" / "data.js").read_text(encoding="utf-8")
    c.add("std.loader_skips_summary_when_declared", "entry.summary === false" in loader)


def standard_only_browser_checks(c: Checks, tag: str = "phase5_standard_only") -> dict | None:
    """표준 자료 네 파일만 든 사본을 띄워 전체 흐름을 돌리고, 원본 사이트와 입지 · 숫자가 같은지 본다."""
    with tempfile.TemporaryDirectory() as tmp:
        info = build_standard_only_site(Path(tmp))
        with LocalServer("/") as srv, LocalServer("/standard-only/", root=info["root"]) as std:
            result = run_browser_checks(std.url, tag, timeout=1200, only="flow,parity", same_as=srv.url)
    add_browser_result(c, "browser.standard_only", result)
    if result is not None:
        ids = {x["id"] for x in result["checks"]}
        c.add("browser.standard_only.compared_with_original_site", any(i.startswith("same.") for i in ids) and any(i.startswith(f"d.{STANDARD_ID}.") for i in ids) and any(i.startswith(f"m.{STANDARD_ID}.") for i in ids), sorted(ids)[:4])
    return result


def main() -> int:
    c = Checks("Phase 5 검증")
    static_checks(c)
    print("브라우저 점검")
    standard_only_browser_checks(c)
    with LocalServer("/") as srv:
        result = run_browser_checks(srv.url, "phase5_3d", timeout=900, only="3d")
    add_browser_result(c, "browser.world", result)
    return c.finish("phase5_verification.json")


if __name__ == "__main__":
    sys.exit(main())
