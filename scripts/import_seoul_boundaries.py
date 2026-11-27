#!/usr/bin/env python3
"""서울 25개 자치구 경계를 레거시 시뮬레이터의 nationwide 자료에서 꺼내 저장소에 넣는다(한 번만 하면 된다).

    python scripts/import_seoul_boundaries.py [nationwide 폴더]

기본 위치: legacy_sim/dist/candidate/r20261005-1702/data/nationwide
결과: data_sources/seoul_gu_boundaries/kr-11XXX.geojson, index.json, LICENSE-DATA.txt
경계 자료: vuski/admdongkor(CC BY 4.0), 원자료 통계청 SGIS(공공누리 제1유형, 출처표시)
"""
from __future__ import annotations

import gzip
import json
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _district_lib import BOUNDARY_SOURCE, REPO, write_json  # noqa: E402


def main() -> int:
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else REPO / "legacy_sim/dist/candidate/r20261005-1702/data/nationwide"
    if not (src / "district-index.json").exists():
        print(f"nationwide 자료를 찾지 못했다: {src}")
        return 1
    BOUNDARY_SOURCE.mkdir(parents=True, exist_ok=True)
    rows = []
    for d in json.loads((src / "district-index.json").read_text(encoding="utf-8")):
        if d.get("province_id") != "kr-11":
            continue
        code = d["source_code"]
        feature = json.loads(gzip.open(src / "districts" / f"kr-{code}.geojson.gz").read())
        feature["properties"] = {"name": d["full_name"], "code": code, "source": "vuski/admdongkor (원자료: 통계청 SGIS)", "source_version": d["source_version"], "license": "CC BY 4.0, 공공누리 제1유형"}
        write_json(BOUNDARY_SOURCE / f"kr-{code}.geojson", feature)
        rows.append({"code": code, "name": d["name"], "full_name": d["full_name"], "bbox": d["bbox"], "center": d["center"]})
    write_json(BOUNDARY_SOURCE / "index.json", {"source": "vuski/admdongkor", "source_version": rows and feature["properties"]["source_version"], "districts": rows}, compact=False)
    shutil.copyfile(src / "LICENSE-DATA.txt", BOUNDARY_SOURCE / "LICENSE-DATA.txt")
    print(f"자치구 경계 {len(rows)}개 → {BOUNDARY_SOURCE.relative_to(REPO)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
