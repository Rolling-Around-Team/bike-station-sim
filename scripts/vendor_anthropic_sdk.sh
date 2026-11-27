#!/usr/bin/env bash
# Anthropic 공식 SDK를 브라우저용 ES 모듈 한 개로 묶어 app/vendor/anthropic/ 에 둔다.
#   bash scripts/vendor_anthropic_sdk.sh [버전, 기본 1.14.0]
# 필요: Node 18 이상, npm(레지스트리 접속)
set -euo pipefail
VERSION="${1:-1.14.0}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$ROOT/.cache/sdkbuild"
mkdir -p "$WORK" "$ROOT/app/vendor/anthropic"
cd "$WORK"
[ -f package.json ] || npm init -y >/dev/null
npm install --no-audit --no-fund "@anthropic-ai/sdk@$VERSION" esbuild >/dev/null
printf "export { default } from '@anthropic-ai/sdk';\n" > entry.mjs
npx esbuild entry.mjs --bundle --format=esm --platform=browser --target=es2022 --minify --legal-comments=none \
  --outfile="$ROOT/app/vendor/anthropic/anthropic-sdk.mjs"
cp node_modules/@anthropic-ai/sdk/LICENSE "$ROOT/app/vendor/anthropic/LICENSE"
echo "묶음 완료: app/vendor/anthropic/anthropic-sdk.mjs (@anthropic-ai/sdk $VERSION). README.md의 버전 표기도 함께 고친다."
