#!/usr/bin/env python3
"""배포 폴더(app/)의 정적 점검. 브라우저 없이 돌아간다(표준 라이브러리만 사용).

    python scripts/check_site.py            # 결과 요약 출력, 문제 있으면 종료 코드 1
    python scripts/check_site.py --json out.json

점검 항목
1. 깨진 참조: HTML·CSS·JS·JSON이 가리키는 로컬 파일이 실제로 있는가
2. 루트 절대경로: "/data/.." 처럼 사이트 루트를 가정한 주소가 남아 있는가(하위 경로 배포에서 404가 된다)
3. 레거시 경로: "/living-world", "/candidate/", 확장자 없는 화면 주소가 남아 있는가
4. 금지 파일: Pyodide·파이썬 엔진·검수 기록 등 배포에 넣지 않기로 한 것이 섞였는가
5. 용량: 파일별 상한과 전체 용량
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from urllib.parse import unquote, urlsplit

REPO_ROOT = Path(__file__).resolve().parent.parent
for _stream in (sys.stdout, sys.stderr):      # 윈도우 콘솔에서 표시 못 하는 글자가 있어도 멈추지 않게
    try:
        _stream.reconfigure(errors="replace")
    except (AttributeError, ValueError):
        pass
TEXT_EXT = {".html", ".css", ".js", ".mjs", ".json", ".geojson", ".svg", ".webmanifest", ".txt", ".md"}
REF_EXT = (
    "js|mjs|css|json|geojson|glb|gltf|bin|png|jpg|jpeg|webp|svg|gif|ico|woff2?|ttf|wasm|html|csv|txt|md|webmanifest|mp3|ogg"
)
MAX_FILE_MB = 25.0       # GitHub은 50MB부터 경고, 100MB부터 거부한다. 모바일 로딩을 생각해 더 낮게 잡는다.
FORBIDDEN_NAME = re.compile(r"(pyodide|\.py$|\.pyc$|\.whl$|/qa/|sample\.json$|\.map$)", re.I)
LEGACY_ROUTE = re.compile(r"""(?<![\w.-])/(living-world|candidate/r\d{8}-\d{4}|research-v1/)""")

# 참조 추출 규칙 ---------------------------------------------------------------
HTML_ATTR = re.compile(r"""(?:src|href|poster|data-src)\s*=\s*(?:"([^"]*)"|'([^']*)')""", re.I)
CSS_URL = re.compile(r"""url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]+))\s*\)""", re.I)
CSS_IMPORT = re.compile(r"""@import\s+(?:url\()?\s*(?:"([^"]*)"|'([^']*)')""", re.I)
JS_IMPORT = re.compile(
    r"""(?:\bimport\s*(?:[\w*${}\s,]+\s*from\s*)?|\bexport\s*[\w*${}\s,]+\s*from\s*|\bimport\s*\(\s*|importScripts\s*\(\s*|new\s+(?:Shared)?Worker\s*\(\s*)(?:"([^"\n]+)"|'([^'\n]+)'|`([^`$\n]+)`)"""
)
# new URL('x', import.meta.url): 이 파일 기준 상대 주소. 다른 기준을 쓰는 new URL은 문자열 규칙으로만 본다.
JS_URL_META = re.compile(r"""new\s+URL\(\s*(?:"([^"\n]+)"|'([^'\n]+)')\s*,\s*import\.meta\.url""")
JS_STRING_PATH = re.compile(
    r"""(?:"|'|`)((?:\.{1,2}/|/)?[\w@%+~-][\w@%+~./-]*\.(?:""" + REF_EXT + r"""))(?:\?[^"'`]*)?(?:"|'|`)""", re.I
)


def is_external(ref: str) -> bool:
    low = ref.lower()
    return low.startswith(("http://", "https://", "//", "data:", "blob:", "mailto:", "tel:", "javascript:", "#", "about:"))


def collect_refs(path: Path, text: str) -> list[tuple[str, str]]:
    """(참조 문자열, 종류) 목록. 종류: tag·css·import·string"""
    ext = path.suffix.lower()
    refs: list[tuple[str, str]] = []
    if ext == ".html":
        for m in HTML_ATTR.finditer(text):
            refs.append((m.group(1) or m.group(2) or "", "tag"))
    if ext in (".css", ".html"):
        for m in CSS_URL.finditer(text):
            refs.append((m.group(1) or m.group(2) or m.group(3) or "", "css"))
        for m in CSS_IMPORT.finditer(text):
            refs.append((m.group(1) or m.group(2) or "", "css"))
    if ext in (".js", ".mjs", ".html"):
        for m in JS_IMPORT.finditer(text):
            refs.append((m.group(1) or m.group(2) or m.group(3) or "", "import"))
        for m in JS_URL_META.finditer(text):
            refs.append((m.group(1) or m.group(2) or "", "import"))
        for m in JS_STRING_PATH.finditer(text):
            refs.append((m.group(1), "string"))
    if ext in (".json", ".webmanifest"):
        for m in JS_STRING_PATH.finditer(text):
            if "/" in m.group(1):          # 구분자 없는 파일 이름은 출처 기록인 경우가 많아 참조로 보지 않는다
                refs.append((m.group(1), "string"))
    return [(r.strip(), k) for r, k in refs if r and r.strip()]


def check(app: Path, max_file_mb: float = MAX_FILE_MB) -> dict:
    files = sorted(p for p in app.rglob("*") if p.is_file())
    rel = {p.relative_to(app).as_posix() for p in files}
    broken, root_abs, legacy, forbidden, too_big = [], [], [], [], []
    n_refs = 0
    for p in files:
        r = p.relative_to(app).as_posix()
        size_mb = p.stat().st_size / 1e6
        if size_mb > max_file_mb:
            too_big.append({"file": r, "mb": round(size_mb, 2)})
        if FORBIDDEN_NAME.search("/" + r):
            forbidden.append(r)
        if p.suffix.lower() not in TEXT_EXT or p.suffix.lower() == ".geojson" or size_mb > 8:
            continue
        try:
            text = p.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        is_vendor = r.startswith("vendor/")
        for m in LEGACY_ROUTE.finditer(text):
            line = text.count("\n", 0, m.start()) + 1
            legacy.append({"file": r, "line": line, "text": text[max(0, m.start() - 30):m.end() + 30].replace("\n", " ")})
        for ref, kind in collect_refs(p, text):
            if is_external(ref) or "${" in ref or ref.startswith("{"):
                continue
            url = urlsplit(ref)
            target = unquote(url.path)
            if not target:
                continue
            if target.startswith("/"):
                if kind == "string" and (is_vendor or not re.search(r"\.(" + REF_EXT + r")$", target, re.I)):
                    continue
                root_abs.append({"file": r, "ref": ref, "kind": kind})
                continue
            if kind == "string":
                # 문자열 속 경로는 코드가 기준 경로를 붙여 쓰는 경우가 많다: 사이트 루트·현재 파일 기준 둘 다 없을 때만 보고한다
                cand = [(p.parent / target), (app / target)]
                if is_vendor or any(c.resolve().is_file() for c in cand):
                    n_refs += 1
                    continue
                # 데이터 폴더 안의 상대 이름(자치구 폴더 기준 등)은 어디에든 같은 이름의 파일이 있으면 통과
                if any(x.endswith("/" + target) or x == target for x in rel):
                    n_refs += 1
                    continue
                broken.append({"file": r, "ref": ref, "kind": kind})
                continue
            if kind == "import" and not target.startswith("."):
                if is_vendor:
                    continue            # 벤더 파일 주석 속의 예시 import
                broken.append({"file": r, "ref": ref, "kind": "bare-import"})   # 브라우저는 './'로 시작하지 않는 지정자를 풀지 못한다
                continue
            n_refs += 1
            dest = (p.parent / target).resolve()
            if dest.is_dir() and (kind == "import" or target.endswith("/")):
                continue                # 폴더를 기준 주소로 쓰는 경우(new URL('../data/', import.meta.url))
            if dest.is_dir():
                dest = dest / "index.html"
            if not dest.is_file():
                broken.append({"file": r, "ref": ref, "kind": kind})
    total_mb = sum(p.stat().st_size for p in files) / 1e6
    by_ext: dict[str, list] = {}
    for p in files:
        e = p.suffix.lower() or "(없음)"
        by_ext.setdefault(e, [0, 0.0])
        by_ext[e][0] += 1
        by_ext[e][1] += p.stat().st_size / 1e6
    largest = sorted(((p.stat().st_size / 1e6, p.relative_to(app).as_posix()) for p in files), reverse=True)[:12]
    ok = not (broken or root_abs or legacy or forbidden or too_big)
    return {
        "ok": ok,
        "app": str(app),
        "files": len(files),
        "total_mb": round(total_mb, 2),
        "references_checked": n_refs,
        "broken_references": broken,
        "root_absolute_references": root_abs,
        "legacy_route_strings": legacy,
        "forbidden_files": forbidden,
        "files_over_limit": too_big,
        "size_by_extension_mb": {k: [v[0], round(v[1], 2)] for k, v in sorted(by_ext.items(), key=lambda kv: -kv[1][1])},
        "largest_files_mb": [[round(s, 2), n] for s, n in largest],
    }


def main() -> None:
    ap = argparse.ArgumentParser(description="app/ 정적 점검")
    ap.add_argument("--app", default=str(REPO_ROOT / "app"))
    ap.add_argument("--json", help="결과를 JSON 파일로도 저장")
    ap.add_argument("--max-file-mb", type=float, default=MAX_FILE_MB)
    args = ap.parse_args()
    app = Path(args.app).resolve()
    if not (app / "index.html").is_file():
        sys.exit(f"index.html이 없다: {app}")
    rep = check(app, args.max_file_mb)
    if args.json:
        Path(args.json).write_text(json.dumps(rep, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"파일 {rep['files']}개, 전체 {rep['total_mb']}MB, 확인한 참조 {rep['references_checked']}건")
    for key, label in (("broken_references", "깨진 참조"), ("root_absolute_references", "루트 절대경로"),
                       ("legacy_route_strings", "레거시 경로 문자열"), ("forbidden_files", "금지 파일"),
                       ("files_over_limit", "용량 초과 파일")):
        items = rep[key]
        print(f"- {label}: {len(items)}건")
        for it in items[:15]:
            print("    ", json.dumps(it, ensure_ascii=False))
        if len(items) > 15:
            print(f"     … 외 {len(items) - 15}건")
    print("가장 큰 파일:", ", ".join(f"{n} {s}MB" for s, n in rep["largest_files_mb"][:5]))
    print("정적 점검 통과" if rep["ok"] else "정적 점검 실패")
    sys.exit(0 if rep["ok"] else 1)


if __name__ == "__main__":
    main()
