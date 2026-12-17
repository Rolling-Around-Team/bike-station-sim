#!/usr/bin/env python3
"""전체 검증을 한 번에 돌리고 요약 보고서를 낸다.

    python scripts/verify_all.py            # 브라우저 포함(10분 안팎)
    python scripts/verify_all.py --quick    # 브라우저 없이 정적 점검과 Node 시험만

순서
1. Phase 1~6 점검(정적 부분과 Node 시험). Phase 5·6은 그 스크립트만 할 수 있는 브라우저 점검도 여기서 한다.
   Phase 5: 3D 자산 없이 표준 자료 네 파일만 든 사본 사이트를 따로 띄워, 같은 자료의 원래 사이트와 같은 입지 · 같은 수치가 나오는지 본다
   Phase 6: 새 자치구를 실제로 만들어 화면에서 여는 것까지 한다
2. 파이썬 기본 서버(python -m http.server)로 app/ 을 띄워 모든 파일을 실제로 요청하고(전부 200인지),
   같은 서버에서 화면 전수 점검(scripts/browser_check.cjs)을 모든 구간 · 모든 자치구로 돌린다
3. GitHub Pages처럼 하위 경로에 띄워 화면 전수 점검을 한 번 더 돌린다(모든 구간, 자치구는 기본 자치구 하나)
4. reports/FINAL_VERIFICATION.md 와 reports/final_verification.json 을 쓰고 요약을 출력한다
"""
from __future__ import annotations

import datetime
import json
import os
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import check_site  # noqa: E402
from _verify_common import APP, REPO, REPORTS, LocalServer, browser_available, free_port, run_browser_checks  # noqa: E402

PHASES = (1, 2, 3, 4, 5, 6)
# 이 두 단계의 브라우저 점검은 그 스크립트만 할 수 있다(사본 사이트를 만들어 띄우기, 새 자치구를 만들어 열기).
# 나머지 단계의 브라우저 점검은 아래 2 · 3번의 화면 전수 점검에 모두 들어 있어 여기서는 다시 돌리지 않는다.
OWN_BROWSER = (5, 6)
OWN_BROWSER_NOTE = {5: "표준 자료 네 파일만 든 사본 사이트", 6: "새 자치구 만들어 열기"}


def run_phase_scripts(quick: bool) -> list:
    rows = []
    skip_env = {**os.environ, "VERIFY_SKIP_BROWSER": "1"}
    for n in PHASES:
        own_browser = n in OWN_BROWSER and not quick
        print(f"\n=== Phase {n} 점검({'정적·Node·브라우저' if own_browser else '정적·Node'}) ===")
        proc = subprocess.run([sys.executable, str(REPO / "scripts" / f"verify_phase{n}.py")], capture_output=True, text=True, cwd=REPO, env=os.environ if own_browser else skip_env)
        for line in proc.stdout.splitlines():
            if "[실패]" in line or "검증:" in line:
                print(line)
        rep = json.loads((REPORTS / f"phase{n}_verification.json").read_text(encoding="utf-8"))
        rows.append({"phase": n, "own_browser": own_browser, "total": rep["checks_total"], "failed": rep["checks_failed"], "skipped": rep["checks_skipped"],
                     "failures": [c["id"] for c in rep["checks"] if not c["ok"] and not c["skipped"]],
                     "browser_checks": sum(c["id"].startswith("browser.") and not c["skipped"] and ".info." not in c["id"] for c in rep["checks"])})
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
    """화면 전수 점검 결과에서 보고서에 쓸 것만 추린다. 이름이 info. 로 시작하는 것은 참고 값이라 점검 수에 넣지 않는다."""
    if result is None:
        return {"ran": False}
    real = [c for c in result["checks"] if not c["id"].startswith("info.")]
    return {"ran": True, "total": len(real), "failed": [c["id"] for c in real if not c["ok"]], "districts": result.get("districts", []), "sections": result.get("sections", []),
            "pages_opened": result.get("pages_opened"), "requests_total": result.get("requests_total"), "failed_requests": result.get("failed_requests", []),
            "problems": len(result.get("problems", [])), "phrases": result.get("phrases"), "seconds": result.get("seconds"), "checks": result["checks"]}


def info(checks: list, key: str):
    return next((c.get("detail") for c in checks if c["id"] == key), None)


def count(checks: list, test) -> tuple:
    """조건에 맞는 점검의 (개수, 실패 수). 참고 값은 세지 않는다."""
    hit = [c for c in checks if not c["id"].startswith("info.") and test(c["id"])]
    return len(hit), sum(not c["ok"] for c in hit)


def flow_name(check_id: str) -> str | None:
    """자치구별 화면 조작 점검(d.<자치구>.<이름>, m.<자치구>.<이름>)의 이름 부분. 그 꼴이 아니면 None."""
    parts = check_id.split(".", 2)
    return parts[2] if len(parts) == 3 and parts[0] in ("d", "m") else None


# 보고서에서 항목별로 묶어 세기 위한 이름들(scripts/browser_check.cjs 의 점검 이름)
BEFORE_FLOW = {"before_hides_new_stations_and_rings", "before_banner_is_current_operation", "before_keeps_panel_and_numbers", "after_restores_placement", "before_hides_my_pins_too",
               "placement_action_switches_to_after"}
BEFORE_OTHER = {"first.single_before_after_control", "url.policy=asis", "3d.before_after_works_in_3d", "3d.same_resident_before_install_uses_usual_mode"}
# 목표 대여소 수(숫자 입력칸 하나)와, 걷어 낸 조작기 · 화면이 정말 없는지
TARGET_FLOW = {"first_k_default_all_recs_on", "k_input_sets_target_everywhere", "k_input_corrects_out_of_range", "k_grows_when_pin_added_at_target", "k_lower_bound_is_my_pin_count",
               "k_above_pins_brings_recs_back_following_the_switch", "no_sliders_plan_buttons_or_tables", "four_zones_only_in_order", "one_line_banner", "reset_returns_to_first_state",
               "mobile_first_screen_kpis_and_pin_button"}
TARGET_OTHER = {"first.single_number_input_sets_target", "first.no_sliders_or_quick_buttons", "first.starts_with_k_default_and_all_recs_on", "first.toolbar_has_only_view_controls",
                "first.single_pin_button", "first.one_line_banner", "first.four_zones_in_order", "first.place_panel_fits_without_scrolling", "url.k=10", "url.k=99", "url.k=3&recs=off"}
# 나머지 추천 카드의 스위치 · 지도 카메라 · 실시간 수치
REC_FLOW = {"rec_cards_number_name_switch_and_tags_only", "map_numbers_match_rec_cards", "first_pin_makes_pins_the_base_and_recs_wait_off", "recs_avoid_my_pin_and_existing_stations",
            "rec_switch_on_zooms_in_off_returns_and_numbers_match", "rec_switches_accumulate_and_numbers_match", "all_switch_keeps_whole_district", "all_on_stays_when_pin_added",
            "my_pins_fill_target_shows_done_line", "zero_new_stations_state_is_clean", "five_step_carbon_flow", "carbon_steps_add_up", "carbon_steps_equal_engine", "kpi_matches_engine",
            "net_emission_flag_is_red_when_lca_negative", "positive_lca_shows_no_flag", "tiny_net_values_keep_a_visible_digit"}
REC_OTHER = {"first.rec_cards_two_columns_all_on", "first.two_kpi_cards", "3d.rec_switch_moves_3d_camera", "3d.numbers_follow_switch_in_3d"}
AGENTS_PREFIX = ("agents_tab_", "full_log_", "site_link_", "joint_review_")
PIN_FLOW_EXTRA = {"outside_boundary_blocked_with_toast"}


def is_before(i: str) -> bool:
    return flow_name(i) in BEFORE_FLOW or i in BEFORE_OTHER


def is_target(i: str) -> bool:
    return flow_name(i) in TARGET_FLOW or i in TARGET_OTHER


def is_rec(i: str) -> bool:
    return flow_name(i) in REC_FLOW or i in REC_OTHER or (i.startswith("size.") and i.endswith(".number_input_pin_and_rec_switch_work"))


def is_agents(i: str) -> bool:
    name = flow_name(i)
    return name is not None and name.startswith(AGENTS_PREFIX)


def is_pin(i: str) -> bool:
    name = flow_name(i)
    if name is None or is_before(i) or is_target(i) or is_rec(i) or is_agents(i):
        return False
    return "pin" in name or name in PIN_FLOW_EXTRA


def toggle_table(checks: list, district: str) -> list:
    """내 핀 1곳을 찍은 뒤 나머지 추천 카드를 하나씩 켜고 끈 기록(넓은 화면)을 표로. 없으면 빈 목록."""
    trace = info(checks, f"info.d.{district}.rec_toggle_trace") or []
    rows = [t for t in trace if t.get("pass") == "한 곳씩"]
    if not rows:
        return []
    out = ["| 카드 | 조작 | 지도 확대 수준 | 지도 위치 | 화면의 5단계 값(①~⑤, 톤/년) | 엔진 값과 |", "|---:|---|---:|---|---|---|"]
    for t in rows:
        where = f"그 후보지(거리 {t['to_site_m']:.0f}m)" if t["action"] == "ON" and t["at_site"] else "구 전체 보기" if t["action"] == "OFF" and t["at_home"] else "어긋남"
        shown = " · ".join(f"{float(v):.4f}" for v in t["steps_shown"])
        same = "같음" if t["exact"] and t["recomputed"] and t["kpi_exact"] else "다름"
        out.append(f"| {t['card']} | {'켬' if t['action'] == 'ON' else '끔'} | {t['zoom']} | {where} | {shown} | {same} |")
    return out


def phase_report(n: int) -> list:
    path = REPORTS / f"phase{n}_verification.json"
    return json.loads(path.read_text(encoding="utf-8"))["checks"] if path.exists() else []


def main() -> int:
    quick = "--quick" in sys.argv
    started = datetime.datetime.now()
    phases = run_phase_scripts(quick)

    print("\n=== 정적 점검과 자료 ===")
    site = check_site.check(APP)
    load = lambda name: json.loads((REPORTS / name).read_text(encoding="utf-8")) if (REPORTS / name).exists() else None  # noqa: E731
    parity, world_day, pack = load("engine_parity.json"), load("world_day_test.json"), load("district_pack_test.json")
    nego, pins, districts = load("negotiation_test.json"), load("pins_review_test.json"), load("district_validation.json")
    config = json.loads((APP / "data" / "app-config.json").read_text(encoding="utf-8"))
    default = config["default_district"]
    print(f"파일 {site['files']}개 · {site['total_mb']}MB · 확인한 참조 {site['references_checked']}건 · 깨진 참조 {len(site['broken_references'])}건")

    print("\n=== python -m http.server 로 전수 요청 ===")
    root_browser = sub_browser = None
    why_no_browser = "--quick" if quick else None
    with StockServer() as srv:
        crawled = crawl(srv.url)
        print(f"파일 {crawled['files']}개 요청 · 200이 아닌 응답 {len(crawled['not_200'])}건 · index.html {'정상' if crawled['index_ok'] else '이상'}")
        if not quick:
            ok, why = browser_available()
            if ok:
                print("화면 전수 점검(모든 구간 · 모든 자치구)을 같은 서버에서 돌리는 중…")
                root_browser = run_browser_checks(srv.url, "final_root", timeout=3600)
            else:
                why_no_browser = why
                print(f"(브라우저 점검 건너뜀: {why})")
    if not quick and root_browser is not None:
        print(f"\n=== 하위 경로(/bike-station-sim/)에서 화면 전수 점검(모든 구간 · {default}) ===")
        with LocalServer("/bike-station-sim/") as srv:
            sub_browser = run_browser_checks(srv.url, "final_subpath", timeout=3000, districts=default)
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
            failures += [f"{name}: {x}" for x in b["failed"]]
    skipped = []
    if not rb["ran"]:
        skipped.append(f"브라우저 점검({why_no_browser or 'Node·Playwright 없음'})")
    passed = not failures

    n5 = next((r for r in (nego or {}).get("per_n", []) if r["n"] == 5), None)
    rc = rb.get("checks", [])
    load_phone, load_wide = info(rc, "info.first.load_phone"), info(rc, "info.first.load_wide")
    summary = {
        "generated_at": started.isoformat(timespec="seconds"), "passed": passed, "failures": failures, "skipped": skipped,
        "phases": phases, "static": {k: site[k] for k in ("files", "total_mb", "references_checked")} | {"broken_references": len(site["broken_references"]), "root_absolute_references": len(site["root_absolute_references"])},
        "http_server": {k: crawled[k] for k in ("files", "megabytes", "index_ok")} | {"not_200": len(crawled["not_200"])},
        "browser_root": {k: v for k, v in rb.items() if k != "checks"}, "browser_subpath": {k: v for k, v in sb.items() if k != "checks"},
        "engine_parity": parity and {"passed": parity["passed"], "cases": parity["cases"], "values_compared": sum(g["compared"] for g in parity["groups"].values()),
                                     "max_rel_diff": max(g["max_rel_diff"] for g in parity["groups"].values()), "tolerance": 1e-6, "timing_ms": parity["timing_ms"]},
        "negotiation": nego and {"passed": nego["passed"], "checks": nego["total"], "n5": n5},
        "pins_review": pins and {"passed": pins["passed"], "checks": pins["total"]},
        "districts": districts and [{"id": d["id"], "name": d["name"], "status": d["status"], "passed": d["passed"], "warnings": len(d["warnings"]), "facts": d["facts"]} for d in districts["districts"]],
        "first_load": {"phone": load_phone, "wide": load_wide},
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
        L.append("Phase 1~4의 브라우저 점검은 아래 화면 전수 점검 두 줄(루트 주소, 하위 경로)에 모두 들어 있다. "
                 "Phase 5·6은 그 단계에서만 만들 수 있는 사이트(네 파일만 든 사본, 새로 만든 자치구)를 직접 띄워 본다.")
        L.append("")
    L.append("| 영역 | 점검 수 | 실패 |")
    L.append("|---|---:|---:|")
    for p in phases:
        kind = f"정적·Node·브라우저: {OWN_BROWSER_NOTE[p['phase']]}" if p["own_browser"] else "정적·Node"
        L.append(f"| Phase {p['phase']} ({kind}) | {p['total']} | {p['failed']} |")
    L.append(f"| python -m http.server 전수 요청 | 파일 {crawled['files']}개 | {len(crawled['not_200'])} |")
    if rb["ran"]:
        L.append(f"| 화면 전수 점검, 루트 주소 (자치구 {len(rb['districts'])}곳) | {rb['total']} | {len(rb['failed'])} |")
    if sb["ran"]:
        L.append(f"| 화면 전수 점검, 하위 경로 /bike-station-sim/ (자치구 {len(sb['districts'])}곳) | {sb['total']} | {len(sb['failed'])} |")
    L.append("")
    L.append("## 깨진 링크와 404")
    L.append("")
    L.append(f"- 배포 폴더의 파일 {crawled['files']}개({crawled['megabytes']}MB)를 `python -m http.server`로 하나씩 요청: 200이 아닌 응답 {len(crawled['not_200'])}건")
    L.append(f"- 코드와 자료 안의 참조 {site['references_checked']}건: 깨진 참조 {len(site['broken_references'])}건, 루트 절대경로 {len(site['root_absolute_references'])}건")
    if rb["ran"]:
        L.append(f"- 브라우저로 화면 {rb['pages_opened']}개를 열어 조작하는 동안 같은 서버로 간 요청 {rb['requests_total']:,}건: 4xx·5xx·실패 {len(rb['failed_requests'])}건, 콘솔·페이지 오류 {rb['problems'] - len(rb['failed_requests'])}건")
    if sb["ran"]:
        L.append(f"- 하위 경로에서 화면 {sb['pages_opened']}개, 요청 {sb['requests_total']:,}건: 4xx·5xx·실패 {len(sb['failed_requests'])}건, 콘솔·페이지 오류 {sb['problems'] - len(sb['failed_requests'])}건")
    L.append("")
    if rb["ran"]:
        ph = rb["phrases"] or {}
        first_total, first_bad = count(rc, lambda i: i.startswith("first."))
        modal_total, modal_bad = count(rc, lambda i: i.startswith(("modal.", "qr.", "basis.")))
        asis_total, asis_bad = count(rc, is_before)
        k_total, k_bad = count(rc, is_target)
        rec_total, rec_bad = count(rc, is_rec)
        ag_total, ag_bad = count(rc, is_agents)
        pin_total, pin_bad = count(rc, is_pin)
        L.append("## 화면(첫 화면 · 설치 전 · 목표 대여소 수 · 내 핀 · 추천 카드 스위치 · 협상 탭 · 화면에 나오는 글자)")
        L.append("")
        L.append(f"- 자치구 {len(rb['districts'])}곳({', '.join(rb['districts'])})을 넓은 화면과 휴대폰 화면에서 각각 처음부터 끝까지 조작: "
                 f"넓은 화면 {count(rc, lambda i: i.startswith('d.'))[0]}건, 휴대폰 화면 {count(rc, lambda i: i.startswith('m.'))[0]}건 → 실패 {count(rc, lambda i: i.startswith(('d.', 'm.')))[1]}건")
        L.append(f"- 첫 화면(2D 지도 · 08:00 · 세 탭 · 경계 밖 가림 · 한 줄 범례 등) {first_total}건 → 실패 {first_bad}건. QR 창 · 모형·기준 창을 여는 자리가 없는지 · 산정 기준 주소 인자 {modal_total}건 → 실패 {modal_bad}건")
        L.append(f"- 설치 전 전환(신규 대여소 · 내 핀 · 접근 단축 테두리가 사라지고 지도 왼쪽 위 한 줄이 '대여소 N곳'(기존 대여소 수)으로 바뀌는지) {asis_total}건 → 실패 {asis_bad}건")
        L.append(f"- 목표 대여소 수(숫자 입력칸 하나, 1~10곳): 슬라이더 · 빠른 선택 단추 · 입지안 고르기 · 비교 표 · 겹치는 핀 찍기 단추가 없는지, 범위 밖 입력 보정, "
                 f"내 핀 수가 하한이고 목표를 채운 뒤 핀을 더 찍으면 따라 늘어나는지, 초기화 {k_total}건 → 실패 {k_bad}건")
        L.append(f"- 내 핀(누른 자리에 놓이는지 · 경계 밖 막기 · 최대 10곳 · 삭제 · 끌어 옮기기 · 찍으면 상세 심사가 펼쳐지고 핀 카드로 접고 펼치며 지도 이동)과 네 에이전트의 O/△/X 심사 {pin_total}건 → 실패 {pin_bad}건")
        L.append(f"- 나머지 추천 카드(내 핀 · 기존 대여소 200m 회피, 켜면 그 동네로 확대 · 끄면 구 전체 보기, '전체 켜기'는 구 전체 보기 유지)와 "
                 f"켜고 끌 때마다 탄소 감축 과정 5단계 · 핵심 숫자가 엔진 값과 글자 그대로 같은지 {rec_total}건 → 실패 {rec_bad}건")
        L.append(f"- 협상 탭(조건 한 줄 · 만족도 · 설득 대화 4~5개 · 접어 둔 전체 기록, 조절기 · 표 · 이동 단추가 없는지, 목표를 핀으로 다 채웠을 때 합동 총평) {ag_total}건 → 실패 {ag_bad}건")
        L.append(f"- 화면에 한 번이라도 그려진 글자 {ph.get('strings', 0):,}개({ph.get('characters', 0):,}자)에서 개발용 · 발표용 문구, 조작 설명 문구, 걷어 낸 조작기 이름 {ph.get('hits', 0)}건"
                 + (f" (편의점 이름에 든 '○편' {ph['storeNames']}건은 금지 문구가 아니어서 따로 셌다)" if ph.get("storeNames") else ""))
        L.append("")
        table = toggle_table(rc, default)
        if table:
            L.append(f"### 내 핀 1곳을 찍은 뒤 나머지 추천 카드를 하나씩 켜고 끈 기록({default}, 넓은 화면)")
            L.append("")
            L += table
            L.append("")
            L.append("'엔진 값과 같음'은 화면에 실린 다섯 값이 계산 엔진의 값과 글자 그대로 같고, 그때 켜져 있는 배치(내 핀 + 켠 추천)로 엔진을 따로 다시 돌린 값과도 같으며, 핵심 숫자 카드 2개도 같다는 뜻이다. "
                     "표의 값은 소수 넷째 자리까지 줄여 적었다.")
            L.append("")
    if parity:
        e = summary["engine_parity"]
        L.append("## 파이썬 원본 수식과 JS 값")
        L.append("")
        L.append(f"- 대여소 집합 {e['cases']}가지에서 값 {e['values_compared']:,}개 비교: 최대 상대 오차 {e['max_rel_diff']:.2e} (기준 1e-6) → {'일치' if e['passed'] else '불일치'}")
        L.append(f"- 부트스트랩 95% 구간(1,000회, 고정 시드)도 파이썬 값과 일치. 평가 1회 {e['timing_ms']['evaluate_median_with_bootstrap']:.2f}ms(기준 100ms)")
        if rb["ran"]:
            par_total, par_bad = count(rc, lambda i: i.startswith("parity."))
            L.append(f"- 브라우저 안에서 실제로 돈 엔진의 값도 같은 기준값과 대조: {par_total}건 → 실패 {par_bad}건")
        L.append("")
    if nego and n5:
        L.append("## 에이전트 협상과 핀 심사")
        L.append("")
        L.append(f"- 협상 엔진 시험 {nego['total']}건 {'통과' if nego['passed'] else '실패'}. N=1~10 모두에서 한 곳을 바꾼 조합을 계산 엔진 값으로 전수 검산. "
                 "요약 파일이 있을 때와 없을 때(표준 자료 네 파일만) 같은 합의안이 나오는지도 본다")
        L.append(f"- N=5 합의안: {', '.join(n5['consensus'])}")
        L.append(f"- 만족도: 탄소감축 {n5['satisfaction']['carbon'] * 100:.0f}%, 교통복지 {n5['satisfaction']['welfare'] * 100:.0f}%, 예산효율 {n5['satisfaction']['budget'] * 100:.0f}% · 한 곳 교체 {n5['swaps']}가지 가운데 더 나은 안 {n5['better']}개")
        if pins:
            L.append(f"- 목표 수 · 내 핀 · 나머지 추천 시험 {pins['total']}건 {'통과' if pins['passed'] else '실패'}(추천을 켜고 끌 때의 수치가 '내 핀 + 켠 추천'의 엔진 값과 같은지, "
                     "임의 좌표의 재계산, O/△/X 판정 규칙, 200m 중복 · 설치제한구역 · 대안 제안, 협상 탭 대화와 합동 총평)")
        if rb["ran"]:
            llm_total, llm_bad = count(rc, lambda i: i.startswith("llm."))
            L.append(f"- 선택 기능인 LLM 연결은 설정 창을 화면에서 열 수 없어, LLM 조작이 화면에 없고 바깥 API를 부르지 않는지만 확인: {llm_total}건 → 실패 {llm_bad}건")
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
        if rb["ran"]:
            w_total, w_bad = count(rc, lambda i: i.startswith("3d."))
            L.append(f"- 브라우저: 지도 위 보조 단추로 3D 열기, 방 안의 주민, 대여소에서 빌려 타고 반납하는 장면, 대여소 자전거 수 변화, 설치 전의 같은 주민, WebGL이 없을 때 2D 유지 등 {w_total}건 → 실패 {w_bad}건")
        p5 = phase_report(5)
        std = [c for c in p5 if c["id"].startswith("browser.standard_only.") and not c["skipped"] and ".info." not in c["id"]]
        if std:
            same = [c for c in std if ".same." in c["id"]]
            L.append(f"- 3D 자산 없이 표준 자료 네 파일만 든 사본 사이트를 넓은 화면 · 휴대폰에서 처음부터 끝까지 조작: {len(std)}건"
                     f"(그 가운데 같은 자료의 원래 사이트와 입지 · 연간 수치 · 신뢰구간 · 핀 심사를 견준 것 {len(same)}건) → 실패 {sum(not c['ok'] for c in std)}건")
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
            opened = f"(그 자치구를 화면에서 조작한 점검 {p6['browser_checks']}건 포함)" if p6["own_browser"] else "(브라우저 확인은 건너뜀)"
            L.append(f"- 새 자치구를 실제로 한 번 만들어 보는 과정(작업 폴더 → 한 줄 실행 → 탭 등록 → 브라우저 확인 → 정리)과 PR 자동 검증 구성 점검 {p6['total']}건{opened} → 실패 {p6['failed']}건")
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
        L.append("## 화면 크기별 배치와 첫 화면 전송량")
        L.append("")
        lay_total, lay_bad = count(rc, lambda i: flow_name(i) in ("no_horizontal_scroll_or_overlap", "mobile_order_tabs_map_playbar_panel"))
        size_ids = [c["id"] for c in rc if c["id"].startswith("size.")]
        size_total, size_bad = count(rc, lambda i: i.startswith("size."))
        sizes = sorted({i.split(".")[1] for i in size_ids}, key=lambda t: int(t.split("x")[0]))
        L.append(f"- 자치구마다 넓은 화면(1440×900)과 휴대폰 화면(390×844)에서 가로 스크롤 · 겹침이 없는지, 휴대폰에서 자치구 탭 → 지도와 재생 줄 → 탭 3개 순서인지: {lay_total}건 → 실패 {lay_bad}건")
        L.append(f"- 화면 크기 {len(sizes)}가지({', '.join(sizes)})에서 탭 3개 · 숫자 입력 · 핀 한 곳 · 추천 카드 스위치(확대 ↔ 구 전체 보기) · 핀 심사 펼침까지 가로 스크롤 · 겹침 · 잘린 글자가 없는지, "
                 f"768px 이하에서 자치구 탭이 한 줄에 들어가는지: {size_total}건 → 실패 {size_bad}건")
        if load_phone and load_wide:
            L.append(f"- 첫 화면 전송량(압축 전): 휴대폰 {load_phone['megabytes']}MB(요청 {load_phone['requests']}건), 넓은 화면 {load_wide['megabytes']}MB(요청 {load_wide['requests']}건). "
                     "두 화면 모두 2D 지도로 시작하고, 3D 자료는 '3D 생활세계'를 눌렀을 때만 받는다")
        L.append("")
    L.append("## 확인하지 못한 것")
    L.append("")
    L.append("- LLM 연결 기능. 설정 창을 화면에서 열 수 없어 키 입력 · 요청 형식 · 실패 처리를 점검하지 않았다.")
    L.append("- 실제 GitHub Pages 배포와 GitHub Actions 실행. 이 점검은 실행한 컴퓨터 안에서만 돈다. 워크플로 파일의 구성, 하위 경로 동작, 워크플로가 부르는 스크립트까지만 본다. 실제 실행 결과는 저장소의 Actions 탭에 있다.")
    L.append("- 실제 휴대폰 기기. 휴대폰 크기의 화면을 흉내 낸 브라우저로 확인했다(손가락 누르기는 터치 입력으로 흉내 냈다).")
    L.append("- 실제 그래픽 카드에서의 3D 속도. 소프트웨어 렌더러(헤드리스 브라우저)로 장면이 그려지는 것까지만 확인했다.")
    L.append("- 다른 자치구의 실제 1~3편 자료. 원클릭 변환은 강서구 입력과 견본 파일로 확인했다.")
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
