"""4·5편 파이썬 엔진을 불러 쓰기 위한 실행 폴더 준비(전처리 스크립트 공용).

저장소에는 엔진 원본을 넣지 않는다. 로컬에 아래 두 폴더가 있을 때만 전처리를 다시 돌릴 수 있다.
    step4_5_engine/        4·5편 통합 패키지(코드·산출물)
    gangseo_base_inputs/   1·3편 입력 13개(주민 원본, 평일 시나리오, POI·경계 등)

엔진 코드는 "자기 폴더 기준 상대 경로"로 입력을 읽으므로, 두 폴더를 .cache/engine_run/ 한곳에 합쳐 복사한 뒤
그 사본을 import 한다. 원본 두 폴더는 읽기만 한다.
"""
from __future__ import annotations

import hashlib
import json
import shutil
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
ENGINE_DIR = REPO_ROOT / "step4_5_engine"
INPUTS_DIR = REPO_ROOT / "gangseo_base_inputs"
RUN_DIR = REPO_ROOT / ".cache" / "engine_run"
MANIFEST = "package_manifest_step4_5.json"
SKIP_SUFFIX = {".ipynb", ".png", ".ttf"}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _find_input(rel: str, want_sha: str) -> Path:
    """필요 입력을 gangseo_base_inputs에서 찾는다. 같은 상대 경로가 없으면 파일 이름과 해시로 찾는다."""
    direct = INPUTS_DIR / rel
    if direct.is_file() and sha256_file(direct) == want_sha:
        return direct
    name = Path(rel).name
    for cand in sorted(INPUTS_DIR.rglob(name)):
        if cand.is_file() and sha256_file(cand) == want_sha:
            return cand
    for cand in sorted(ENGINE_DIR.rglob(name)):  # 엔진 폴더에 입력을 함께 풀어 둔 경우
        if cand.is_file() and sha256_file(cand) == want_sha:
            return cand
    raise FileNotFoundError(
        f"필요한 1·3편 입력을 찾지 못했다(이름 또는 내용이 다르다): {rel}\n"
        f"  gangseo_base_inputs/ 아래에 SHA-256 {want_sha[:16]}… 인 '{name}' 파일이 있어야 한다."
    )


def prepare_engine_run(verbose: bool = True) -> Path:
    """엔진과 입력을 합친 실행 폴더를 새로 만들고 그 경로를 돌려준다."""
    if not (ENGINE_DIR / MANIFEST).is_file():
        raise FileNotFoundError(f"엔진 패키지가 없다: {ENGINE_DIR} (4·5편 통합 zip을 이 폴더에 풀어 둔다)")
    if not INPUTS_DIR.is_dir():
        raise FileNotFoundError(f"기초 입력 폴더가 없다: {INPUTS_DIR}")
    manifest = json.loads((ENGINE_DIR / MANIFEST).read_text(encoding="utf-8"))
    if RUN_DIR.exists():
        shutil.rmtree(RUN_DIR)
    RUN_DIR.mkdir(parents=True)
    n_engine = 0
    for row in manifest["files"]:
        rel = row["path"]
        src = ENGINE_DIR / rel
        if Path(rel).suffix.lower() in SKIP_SUFFIX:
            continue
        if not src.is_file():
            raise FileNotFoundError(f"엔진 패키지 파일이 없다: {rel}")
        if sha256_file(src) != row["sha256"]:
            raise RuntimeError(f"엔진 패키지 파일이 매니페스트와 다르다(수정된 것 같다): {rel}")
        dst = RUN_DIR / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dst)
        n_engine += 1
    n_inputs = 0
    for row in manifest["required_part1_3_inputs"]:
        rel = row["path"]
        if Path(rel).suffix.lower() == ".png":
            continue  # 배경 지도 그림은 5편 그림을 그릴 때만 쓴다
        src = _find_input(rel, row["sha256"])
        dst = RUN_DIR / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dst)
        n_inputs += 1
    if verbose:
        print(f"[엔진 실행 폴더] {RUN_DIR.relative_to(REPO_ROOT)}: 엔진 {n_engine}개 + 입력 {n_inputs}개 파일(해시 확인)")
    return RUN_DIR


def import_engine(run_dir: Path | None = None) -> dict:
    """실행 폴더의 엔진 모듈을 import 해서 돌려준다."""
    run_dir = run_dir or RUN_DIR
    if str(run_dir) not in sys.path:
        sys.path.insert(0, str(run_dir))
    import step4_common as sc4  # noqa: E402
    import step4_model as sm  # noqa: E402
    import step5_common as s5  # noqa: E402
    import build_station_candidates as bsc  # noqa: E402
    import step5_counterfactual_model as cf  # noqa: E402
    import carbon_and_cost_engine as ce  # noqa: E402
    import optimize_and_evaluate_step5 as opt  # noqa: E402
    for mod in (sc4, sm, s5, bsc, cf, ce, opt):
        if Path(mod.__file__).resolve().parent != run_dir.resolve():
            raise RuntimeError(f"엔진 모듈이 실행 폴더가 아닌 곳에서 불려 왔다: {mod.__file__}")
    return {"sc4": sc4, "sm": sm, "s5": s5, "bsc": bsc, "cf": cf, "ce": ce, "opt": opt}
