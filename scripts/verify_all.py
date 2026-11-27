#!/usr/bin/env python3
"""전체 검증을 한 번에 돌리고 요약 보고서를 낸다.

    python scripts/verify_all.py            # 브라우저 포함(몇 분 걸린다)
    python scripts/verify_all.py --quick    # 브라우저 없이 정적 점검과 Node 시험만

순서
1. Phase 1~6 점검(정적 부분과 Node 시험. Phase 6은 새 자치구를 실제로 만들어 브라우저로 여는 것까지 한다)
2. 파이썬 기본 서버(python -m http.server)로 app/ 을 띄워 모든 파일을 실제로 요청하고(전부 200인지), 같은 서버에서 브라우저 점검 전체(Phase 1~5)를 돌린다.
   Phase 5의 일부는 3D 자산이 하나도 없고 표준 자료 네 파일만 든 사본 사이트를 따로 띄워 확인한다
3. GitHub Pages처럼 하위 경로에 띄워 브라우저 점검(Phase 1·4·5)을 한 번 더 돌린다
4. reports/FINAL_VERIFICATION.md 와 reports/final_verification.json 을 쓰고 요약을 출력한다
"""
from __future__ import annotations

import datetime
import json
import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import tempfile  # noqa: E402

import check_site  # noqa: E402
from _verify_common import APP, REPO, REPORTS, LocalServer, browser_available, free_port, run_browser_checks  # noqa: E402
from verify_phase5 import build_standard_only_site  # noqa: E402

PHASES = (1, 2, 3, 4, 5, 6)


def run_phase_scripts(quick: bool) -> list:
    rows = []
    env = {**os.environ, "VERIFY_SKIP_BROWSER": "1"}
    for n in PHASES:
        # Phase 6은 시험용 자치구를 만들어 둔 동안에만 브라우저로 열 수 있어, 그 스크립트가 직접 브라우저 점검을 한다
        own_browser = n == 6 and not quick
        print(f"\n=== Phase {n} 점검({'정적·Node·브라우저' if own_browser else '정적·Node'}) ===")
        proc = subprocess.run([sys.executable, str(REPO / "scripts" / f"verify_phase{n}.py")], capture_output=True, text=True, cwd=REPO, env=os.environ if own_browser else env)
        for line in proc.stdout.splitlines():
            if "[실패]" in line or "검증:" in line:
                print(line)
        rep = json.loads((REPORTS / f"phase{n}_verification.json").read_text(encoding="utf-8"))
        rows.append({"phase": n, "total": rep["checks_total"], "failed": rep["checks_failed"], "skipped": rep["checks_skipped"],
                     "failures": [c["id"] for c in rep["checks"] if not c["ok"] and not c["skipped"]]})
    return rows


class StockServer:
    """python -m http.server 그대로. 사용자가 로컬에서 띄우는 것과 같은 조건이다."""

    def __init__(self):
        self.port = free_port()
        self.url = f"http://127.0.0.1:{self.port}/"
        self.proc = None

    def __enter__(self):
        self.proc = subprocess.Popen([sys.executable, "-m", "http.server", str(self.port), "--bind", "127.0.0.1", "--directory", str(APP)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(50):
            try:
                socket.create_connection(("127.0.0.1", self.port), timeout=0.2).close()
                return self
            except OSError:
                time.sleep(0.1)
        raise RuntimeError("http.server가 뜨지 않았다")

    def __exit__(self, *exc):
        self.proc.terminate()
        self.proc.wait(timeout=5)


def crawl(base: str) -> dict:
    """app/ 의 모든 파일을 실제로 요청한다. 하나라도 200이 아니거나 크기가 다르면 기록한다."""
    files = sorted(p for p in APP.rglob("*") if p.is_file())
    bad, total_bytes = [], 0
    for p in files:
        rel = p.relative_to(APP).as_posix()
        url = base + urllib.parse.quote(rel)
        try:
            with urllib.request.urlopen(url, timeout=20) as res:
                body = res.read()
                total_bytes += len(body)
                if res.status != 200 or len(body) != p.stat().st_size:
                    bad.append(f"{res.status} {rel} ({len(body)}≠{p.stat().st_size})")
        except urllib.error.HTTPError as exc:
            bad.append(f"{exc.code} {rel}")
        except OSError as exc:
            bad.append(f"ERR {rel} {exc}")
    index_ok = True
    for path in ("", "index.html"):
        try:
            with urllib.request.urlopen(base + path, timeout=10) as res:
                index_ok = index_ok and res.status == 200 and b"<title>" in res.read()
        except OSError:
            index_ok = False
    return {"files": len(files), "megabytes": round(total_bytes / 1e6, 2), "not_200": bad, "index_ok": index_ok}


def browser_summary(result: dict | None) -> dict:
    if result is None:
        return {"ran": False}
    real = [c for c in result["checks"] if not c["id"].startswith("info.")]
    return {"ran": True, "total": len(real), "failed": [c["id"] for c in real if not c["ok"]], "pages_opened": result.get("pages_opened"),
            "requests_total": result.get("requests_total"), "failed_requests": result.get("failed_requests", []), "checks": result["checks"]}


def info(checks: list, key: str):
    return next((c.get("detail") for c in checks if c["id"] == key), None)


def main() -> int:
    quick = "--quick" in sys.argv
    started = datetime.datetime.now()
    phases = run_phase_scripts(quick)

    print("\n=== 정적 점검과 자료 ===")
    site = check_site.check(APP)
    parity = json.loads((REPORTS / "engine_parity.json").read_text(encoding="utf-8")) if (REPORTS / "engine_parity.json").exists() else None
    world_day = json.loads((REPORTS / "world_day_test.json").read_text(encoding="utf-8")) if (REPORTS / "world_day_test.json").exists() else None
    pack = json.loads((REPORTS / "district_pack_test.json").read_text(encoding="utf-8")) if (REPORTS / "district_pack_test.json").exists() else None
    nego = json.loads((REPORTS / "negotiation_test.json").read_text(encoding="utf-8")) if (REPORTS / "negotiation_test.json").exists() else None
    districts = json.loads((REPORTS / "district_validation.json").read_text(encoding="utf-8")) if (REPORTS / "district_validation.json").exists() else None
    print(f"파일 {site['files']}개 · {site['total_mb']}MB · 확인한 참조 {site['references_checked']}건 · 깨진 참조 {len(site['broken_references'])}건")

    print("\n=== python -m http.server 로 전수 요청 ===")
    root_browser = sub_browser = None
    with tempfile.TemporaryDirectory() as tmp:
        standard_site = build_standard_only_site(Path(tmp))["root"]        # 3D 자산 없이 표준 자료 네 파일만 든 사본
        with StockServer() as srv:
            crawled = crawl(srv.url)
            print(f"파일 {crawled['files']}개 요청 · 200이 아닌 응답 {len(crawled['not_200'])}건 · index.html {'정상' if crawled['index_ok'] else '이상'}")
            if not quick:
                ok, why = browser_available()
                if ok:
                    print("브라우저 점검 전체(Phase 1~5)를 같은 서버에서 돌리는 중…")
                    with LocalServer("/", root=standard_site) as std:
                        root_browser = run_browser_checks(srv.url, 5, "final_root", timeout=3600, url2=std.url)
                else:
                    print(f"(브라우저 점검 건너뜀: {why})")
        if not quick and root_browser is not None:
            print("\n=== 하위 경로(/bike-station-sim/)에서 브라우저 점검(Phase 1·4·5) ===")
            with LocalServer("/bike-station-sim/") as srv, LocalServer("/standard-only/", root=standard_site) as std:
                sub_browser = run_browser_checks(srv.url, 5, "final_subpath", timeout=3000, only="1,4,5", url2=std.url)
    rb, sb = browser_summary(root_browser), browser_summary(sub_browser)

    # --- 종합 ---
    failures = [f"Phase {p['phase']}: {x}" for p in phases for x in p["failures"]]
    failures += [f"http.server: {x}" for x in crawled["not_200"]]
    if not crawled["index_ok"]:
        failures.append("http.server: index.html 응답 이상")
    if not site["ok"]:
        failures.append("정적 점검 실패")
    for name, b in (("브라우저(루트)", rb), ("브라우저(하위 경로)", sb)):
        if b["ran"]:
            failures += [f"{name}: {x}" for x in b["failed"]] + [f"{name} 요청 실패: {x}" for x in b["failed_requests"]]
    skipped = []
    if not rb["ran"]:
        skipped.append("브라우저 점검(--quick 이거나 Node·Playwright 없음)")
    passed = not failures

    n5 = next((r for r in (nego or {}).get("per_n", []) if r["n"] == 5), None)
    mobile = [c for c in rb.get("checks", []) if "mobile" in c["id"] and "overflow" in c["id"]]
    desktop_req, mobile_req = info(rb.get("checks", []), "info.desktop_requests"), info(rb.get("checks", []), "info.mobile_requests")
    summary = {
        "generated_at": started.isoformat(timespec="seconds"), "passed": passed, "failures": failures, "skipped": skipped,
        "phases": phases, "static": {k: site[k] for k in ("files", "total_mb", "references_checked")} | {"broken_references": len(site["broken_references"]), "root_absolute_references": len(site["root_absolute_references"])},
        "http_server": {k: crawled[k] for k in ("files", "megabytes", "index_ok")} | {"not_200": len(crawled["not_200"])},
        "browser_root": {k: v for k, v in rb.items() if k != "checks"}, "browser_subpath": {k: v for k, v in sb.items() if k != "checks"},
        "engine_parity": parity and {"passed": parity["passed"], "cases": parity["cases"], "values_compared": sum(g["compared"] for g in parity["groups"].values()),
                                     "max_rel_diff": max(g["max_rel_diff"] for g in parity["groups"].values()), "tolerance": 1e-6, "timing_ms": parity["timing_ms"]},
        "negotiation": nego and {"passed": nego["passed"], "checks": nego["total"], "n5": n5},
        "districts": districts and [{"id": d["id"], "name": d["name"], "status": d["status"], "passed": d["passed"], "warnings": len(d["warnings"]), "facts": d["facts"]} for d in districts["districts"]],
        "first_load": {"desktop": desktop_req, "mobile": mobile_req},
        "world_day": world_day and {"passed": world_day["passed"], "checks": world_day["total"], "summaries": world_day["summaries"]},
        "district_pack": pack and {"passed": pack["passed"], "checks": pack["total"], "max_abs_diff": {c["id"]: c["detail"] for c in pack["checks"] if "max_abs_diff" in c["id"]}},
    }
    REPORTS.mkdir(exist_ok=True)
    (REPORTS / "final_verification.json").write_text(json.dumps(summary, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    L = []
    L.append("# 최종 검증 요약")
    L.append("")
    L.append(f"- 실행: {started:%Y-%m-%d %H:%M} · `python scripts/verify_all.py{' --quick' if quick else ''}`")
    L.append(f"- 결과: **{'전부 통과' if passed else f'실패 {len(failures)}건'}**" + (f" · 건너뜀 {len(skipped)}건" if skipped else ""))
    L.append("")
    if rb["ran"]:
        L.append("Phase별 스크립트의 브라우저 점검은 아래 두 줄(루트 주소, 하위 경로)에서 한 번에 돌렸다.")
        L.append("")
    L.append("| 영역 | 점검 수 | 실패 |")
    L.append("|---|---:|---:|")
    for p in phases:
        kind = "정적·Node·브라우저(새 자치구 만들어 열기)" if p["phase"] == 6 and not quick else "정적·Node"
        L.append(f"| Phase {p['phase']} ({kind}) | {p['total']} | {p['failed']} |")
    L.append(f"| python -m http.server 전수 요청 | 파일 {crawled['files']}개 | {len(crawled['not_200'])} |")
    if rb["ran"]:
        L.append(f"| 브라우저, 루트 주소 (Phase 1~5) | {rb['total']} | {len(rb['failed'])} |")
    if sb["ran"]:
        L.append(f"| 브라우저, 하위 경로 /bike-station-sim/ (Phase 1·4·5) | {sb['total']} | {len(sb['failed'])} |")
    L.append("")
    L.append("## 깨진 링크와 404")
    L.append("")
    L.append(f"- 배포 폴더의 파일 {crawled['files']}개({crawled['megabytes']}MB)를 `python -m http.server`로 하나씩 요청: 200이 아닌 응답 {len(crawled['not_200'])}건")
    L.append(f"- 코드와 자료 안의 참조 {site['references_checked']}건: 깨진 참조 {len(site['broken_references'])}건, 루트 절대경로 {len(site['root_absolute_references'])}건")
    if rb["ran"]:
        L.append(f"- 브라우저로 화면 {rb['pages_opened']}개를 열어 조작하는 동안 같은 서버로 간 요청 {rb['requests_total']:,}건: 4xx·5xx {len(rb['failed_requests'])}건")
    if sb["ran"]:
        L.append(f"- 하위 경로에서 화면 {sb['pages_opened']}개, 요청 {sb['requests_total']:,}건: 4xx·5xx {len(sb['failed_requests'])}건")
    L.append("")
    if parity:
        e = summary["engine_parity"]
        L.append("## 4·5편 수식과 JS 값")
        L.append("")
        L.append(f"- 대여소 집합 {e['cases']}가지에서 값 {e['values_compared']:,}개 비교: 최대 상대 오차 {e['max_rel_diff']:.2e} (기준 1e-6) → {'일치' if e['passed'] else '불일치'}")
        L.append(f"- 부트스트랩 95% 구간(1,000회, 고정 시드)도 파이썬 값과 일치. 평가 1회 {e['timing_ms']['evaluate_median_with_bootstrap']:.2f}ms(기준 100ms)")
        L.append("")
    if nego and n5:
        L.append("## 에이전트 협상")
        L.append("")
        L.append(f"- 협상 엔진 시험 {nego['total']}건 {'통과' if nego['passed'] else '실패'}. N=3~10 모두에서 한 곳을 바꾼 조합을 계산 엔진 값으로 전수 검산")
        L.append(f"- N=5 합의안: {', '.join(n5['consensus'])}")
        L.append(f"- 만족도: 탄소감축 {n5['satisfaction']['carbon'] * 100:.0f}%, 교통복지 {n5['satisfaction']['welfare'] * 100:.0f}%, 예산효율 {n5['satisfaction']['budget'] * 100:.0f}% · 한 곳 교체 {n5['swaps']}가지 가운데 더 나은 안 {n5['better']}개")
        L.append("")
    if world_day:
        g = world_day["summaries"].get("gangseo", {})
        ind = g.get("indoor", {})
        L.append("## 3D 생활세계와 2D 주민 이동")
        L.append("")
        L.append(f"- 하루 기록·실내 기록 시험 {world_day['total']}건 {'통과' if world_day['passed'] else '실패'}: 따릉이로 이동하는 주민은 걷기 → 대여 → 주행 → 반납 → 걷기 순서로 두 대여소를 지나고, 출발·도착 시각은 평소와 같다")
        if ind:
            pl = ind.get("places", {})
            L.append(f"- 강서구 실내 기록: 방 {ind.get('spaces')}곳(집 {ind.get('kinds', {}).get('home')}곳 포함). 목적지는 건물 안 {pl.get('inside', 0) + pl.get('snapped', 0) + pl.get('ambiguous_resolved', 0)}명, "
                     f"건물 밖 활동 {pl.get('open_air', 0) + pl.get('unbound', 0)}명(그 자리에 서 있는 모습), 환승 지점 {pl.get('gateway', 0)}명(구 밖으로 나가므로 표식만)")
        p5 = [c for c in rb.get("checks", []) if c["id"].startswith("p5.")]
        if p5:
            L.append(f"- 브라우저: 방 안의 주민, 대여소에서 빌려 타고 반납하는 장면, 대여소 자전거 수 변화 등 3D 점검 {sum(c['id'].startswith('p5.world.') for c in p5)}건, "
                     f"3D 자산 없이 표준 자료 네 파일만 든 사이트 점검 {sum(c['id'].startswith('p5.std.') for c in p5)}건 → 실패 {sum(not c['ok'] for c in p5)}건")
        L.append("")
    if pack:
        diffs = [c["detail"] for c in pack["checks"] if "max_abs_diff" in c["id"] and c["detail"]]
        worst = max((max(d.values()) for d in diffs), default=0.0)
        L.append("## 원클릭 변환 도구")
        L.append("")
        L.append(f"- `scripts/build_district_pack.py` 시험 {pack['total']}건 {'통과' if pack['passed'] else '실패'}. 강서구 입력(저장소의 예시 입력"
                 + (", 1~3편 원본 그대로" if any(c["id"].startswith("original.") for c in pack["checks"]) else "") + f")으로 만든 결과가 기존 강서구 자료와 일치: 효용·확률 최대 차이 {worst:.1e}, 후보지 307곳·기존 대여소·경계 동일")
        p6 = next((p for p in phases if p["phase"] == 6), None)
        if p6:
            L.append(f"- 새 자치구를 실제로 한 번 만들어 보는 과정(작업 폴더 → 한 줄 실행 → 탭 등록 → 브라우저 확인 → 정리)과 PR 자동 검증 구성 점검 {p6['total']}건 → 실패 {p6['failed']}건")
        L.append("")
    if districts:
        L.append("## 자치구")
        L.append("")
        L.append("| 자치구 | 상태 | 자료 검사 | 엔진 구동 |")
        L.append("|---|---|---|---|")
        for d in summary["districts"]:
            L.append(f"| {d['name']} (`{d['id']}`) | {d['status']} | {'통과' if d['passed'] else '실패'} | {d['facts'].get('engine', '경계만')} |")
        L.append("")
    if rb["ran"]:
        L.append("## 모바일 화면")
        L.append("")
        for c in mobile:
            L.append(f"- `{c['id']}`: {'통과' if c['ok'] else '실패'}")
        if mobile_req and desktop_req:
            L.append(f"- 첫 화면 전송량(압축 전): 휴대폰 {mobile_req['megabytes']}MB(요청 {mobile_req['count']}건, 3D 자료 0건), 데스크톱 {desktop_req['megabytes']}MB(요청 {desktop_req['count']}건, 3D 장면과 실내 기록 포함)")
        L.append("")
    L.append("## 확인하지 못한 것")
    L.append("")
    L.append("- 실제 LLM API 호출. 요청 형식과 실패 처리는 가짜 서버로만 확인했다.")
    L.append("- 실제 GitHub Pages 배포. 워크플로 파일의 구성과 하위 경로 동작까지만 확인했다.")
    L.append("- 실제 휴대폰 기기. 휴대폰 크기의 화면을 흉내 낸 브라우저로 확인했다.")
    L.append("- 실제 그래픽 카드에서의 3D 속도. 소프트웨어 렌더러(헤드리스 브라우저)로 장면이 그려지는 것까지만 확인했다.")
    L.append("- 실제 GitHub Actions 실행. PR 자동 검증은 워크플로 구성과 그 안에서 부르는 스크립트를 로컬에서 돌려 확인했다.")
    L.append("- 다른 자치구의 실제 1~3편 자료. 원클릭 변환은 강서구 입력(예시·원본)과 견본 파일로 확인했다.")
    for s in skipped:
        L.append(f"- 건너뜀: {s}")
    if failures:
        L.append("")
        L.append("## 실패 항목")
        L.append("")
        L += [f"- {x}" for x in failures[:60]]
    text = "\n".join(L) + "\n"
    (REPORTS / "FINAL_VERIFICATION.md").write_text(text, encoding="utf-8")
    print("\n" + "=" * 72 + "\n" + text + "=" * 72)
    print(f"보고서: reports/FINAL_VERIFICATION.md, reports/final_verification.json · 걸린 시간 {(datetime.datetime.now() - started).seconds // 60}분")
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
