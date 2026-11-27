#!/usr/bin/env python3
"""GitHub Pages 프로젝트 사이트와 같은 조건으로 app/ 폴더를 띄우는 로컬 서버.

    python scripts/serve.py                 # http://127.0.0.1:8000/  (python -m http.server 와 같은 동작)
    python scripts/serve.py --base /my-repo/   # http://127.0.0.1:8000/my-repo/  (하위 경로 배포 흉내)

- 하위 경로(--base) 밖의 주소는 모두 404로 돌려준다. 루트 절대경로(/data/..)를 쓰는 코드가 남아 있으면 바로 드러난다.
- 확장자 없는 주소를 .html로 바꿔 주지 않는다(폴더 주소만 index.html로 연결).
- 표준 라이브러리만 쓴다.
"""
from __future__ import annotations

import argparse
import sys
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

REPO_ROOT = Path(__file__).resolve().parent.parent
for _stream in (sys.stdout, sys.stderr):      # 윈도우 콘솔에서 표시 못 하는 글자가 있어도 멈추지 않게
    try:
        _stream.reconfigure(errors="replace")
    except (AttributeError, ValueError):
        pass


class PagesLikeHandler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".json": "application/json",
        ".geojson": "application/geo+json",
        ".glb": "model/gltf-binary",
        ".wasm": "application/wasm",
        ".svg": "image/svg+xml",
        ".webmanifest": "application/manifest+json",
    }
    base = "/"
    quiet = False
    log_lines: list[str] = []
    log_lock = threading.Lock()

    def translate_path(self, path: str) -> str:
        root = Path(self.directory).resolve()
        url_path = unquote(urlsplit(path).path)
        if not url_path.startswith(self.base):
            # 사이트 밖 주소: 존재하지 않는 파일로 보내 404가 나게 한다
            return str(root / "__outside_base__")
        rel = url_path[len(self.base):]
        target = (root / rel).resolve()
        if target != root and root not in target.parents:
            return str(root / "__outside_root__")
        return str(target)

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt: str, *args) -> None:
        line = fmt % args
        with self.log_lock:
            self.log_lines.append(line)
        if not self.quiet:
            sys.stderr.write(line + "\n")


def make_server(root: Path, port: int, base: str = "/", quiet: bool = False) -> ThreadingHTTPServer:
    if not base.startswith("/"):
        base = "/" + base
    if not base.endswith("/"):
        base += "/"
    handler = type("Handler", (PagesLikeHandler,), {"base": base, "quiet": quiet, "log_lines": []})
    return ThreadingHTTPServer(("127.0.0.1", port), partial(handler, directory=str(root)))


def main() -> None:
    ap = argparse.ArgumentParser(description="app/ 폴더를 GitHub Pages와 같은 조건으로 띄운다")
    ap.add_argument("--root", default=str(REPO_ROOT / "app"), help="배포 루트 폴더(기본: app)")
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--base", default="/", help="사이트가 놓일 하위 경로. 예: /my-repo/")
    ap.add_argument("--quiet", action="store_true", help="요청 기록을 화면에 찍지 않는다")
    args = ap.parse_args()
    root = Path(args.root).resolve()
    if not (root / "index.html").is_file():
        ap.error(f"index.html이 없다: {root}")
    server = make_server(root, args.port, args.base, args.quiet)
    base = args.base if args.base.startswith("/") else "/" + args.base
    base = base if base.endswith("/") else base + "/"
    print(f"열기: http://127.0.0.1:{server.server_port}{base}  (끝내려면 Ctrl+C)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
