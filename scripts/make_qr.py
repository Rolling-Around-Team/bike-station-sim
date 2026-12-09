#!/usr/bin/env python3
"""발표 슬라이드에 넣을 QR 코드를 만든다(PNG와 SVG).

    pip install segno
    python scripts/make_qr.py https://<조직>.github.io/<저장소>/
    python scripts/make_qr.py https://<조직>.github.io/<저장소>/ --district gangseo --tab agents --name 협상
    python scripts/make_qr.py https://<조직>.github.io/<저장소>/ --all-districts      # 설정에 있는 자치구마다 한 장씩
    python scripts/make_qr.py --app             # 화면의 「QR 시연」 창에 쓰는 그림을 설정의 배포 주소로 다시 만든다
    python scripts/make_qr.py --app --check     # 고치지 않고, 그 그림이 지금 배포 주소와 맞는지만 본다

결과: qr/ 폴더(바꾸려면 --out). 휴대폰으로 찍으면 2D 지도와 핵심 지표 화면이 열린다.
슬라이드에서는 한 변 4cm 이상, 흰 바탕 위에 두고 주소 글자를 QR 아래에 같이 적어 둔다(인식이 안 될 때 직접 입력).

배포 주소(app/data/app-config.json 의 site_url)를 바꿨다면 --app 을 한 번 돌려 화면의 QR도 같이 바꾼다.
"""
from __future__ import annotations

import argparse
import io
import sys
from pathlib import Path
from urllib.parse import urlencode, urlsplit, urlunsplit, parse_qsl

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _district_lib import REPO, load_config  # noqa: E402


def with_query(url: str, **params) -> str:
    parts = urlsplit(url)
    query = dict(parse_qsl(parts.query))
    query.update({k: v for k, v in params.items() if v})
    path = parts.path or "/"
    return urlunsplit((parts.scheme, parts.netloc, path, urlencode(query), ""))


APP_QR = REPO / "app" / "assets" / "qr-site.svg"


def app_qr_bytes(segno, url: str) -> bytes:
    """화면의 「QR 시연」 창에 쓰는 SVG. 같은 주소면 언제 만들어도 같은 바이트가 나온다."""
    buf = io.BytesIO()
    segno.make(url, error="q", micro=False).save(buf, kind="svg", scale=8, border=3, dark="#16211d", light="#ffffff", xmldecl=False, nl=False)
    return buf.getvalue()


def app_qr(segno, check: bool) -> int:
    url = load_config().get("site_url")
    if not url:
        print("설정(app/data/app-config.json)에 site_url 이 없다")
        return 2
    want = app_qr_bytes(segno, url)
    shown = APP_QR.relative_to(REPO).as_posix()
    if check:
        same = APP_QR.is_file() and APP_QR.read_bytes() == want
        print(f"{shown}: {'배포 주소와 맞는다' if same else '배포 주소와 맞지 않는다. python scripts/make_qr.py --app 으로 다시 만든다'} ({url})")
        return 0 if same else 1
    APP_QR.write_bytes(want)
    print(f"{url}\n  → {shown}")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("url", nargs="?", help="배포 주소(예: https://my-team.github.io/bike-station-sim/)")
    ap.add_argument("--app", action="store_true", help="화면의 「QR 시연」 창에 쓰는 그림(app/assets/qr-site.svg)을 설정의 site_url 로 다시 만든다")
    ap.add_argument("--check", action="store_true", help="--app 과 같이 쓴다. 고치지 않고 지금 그림이 site_url 과 맞는지만 본다(안 맞으면 종료 코드 1)")
    ap.add_argument("--district", help="처음 열 자치구 id(예: gangseo)")
    ap.add_argument("--tab", choices=["compare", "agents", "overview"], help="처음 열 탭")
    ap.add_argument("--all-districts", action="store_true", help="설정에 등록된 자치구마다 한 장씩 만든다")
    ap.add_argument("--name", help="파일 이름에 붙일 말(기본: 자치구 id 또는 site)")
    ap.add_argument("--out", default=str(REPO / "qr"))
    ap.add_argument("--scale", type=int, default=24, help="점 하나의 픽셀 크기(기본 24, 약 1,000px)")
    args = ap.parse_args()
    try:
        import segno
    except ImportError:
        print("segno가 필요하다: pip install segno")
        return 3
    if args.app:
        return app_qr(segno, args.check)
    if not args.url:
        ap.error("배포 주소를 적거나 --app 을 쓴다")
    if not urlsplit(args.url).scheme.startswith("http"):
        print("주소는 https:// 로 시작해야 한다")
        return 2
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    jobs = []
    if args.all_districts:
        for d in load_config()["districts"]:
            jobs.append((d["id"], with_query(args.url, district=d["id"], tab=args.tab)))
    else:
        jobs.append((args.name or args.district or "site", with_query(args.url, district=args.district, tab=args.tab)))
    for name, url in jobs:
        qr = segno.make(url, error="q", micro=False)          # 오류 정정 Q(약 25%): 화면 반사나 축소에 견딘다
        png, svg = out / f"qr_{name}.png", out / f"qr_{name}.svg"
        qr.save(str(png), scale=args.scale, border=4, dark="#16211d", light="#ffffff")
        qr.save(str(svg), scale=10, border=4, dark="#16211d", light="#ffffff")
        print(f"{url}\n  → {png.relative_to(REPO) if png.is_relative_to(REPO) else png} ({qr.symbol_size(scale=args.scale, border=4)[0]}px), {svg.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
