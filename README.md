# 따릉이 입지 시뮬레이터

멀티 AI 에이전트 기반 공공자전거 대여소 입지 최적화·탄소 감축 시뮬레이터입니다. 빌드 과정이 없는 정적 웹이라 `app/` 폴더를 그대로 GitHub Pages에 올리면 동작합니다.

- 합성 주민의 평일 왕복 통행을 지도 위에서 재생합니다. 강서구는 데스크톱에서 3D 생활세계(방 안의 주민, 대여소에서 따릉이를 빌려 타고 반납하는 장면)로, 다른 자치구와 휴대폰은 2D 지도의 주민 캐릭터로 봅니다.
- 신규 대여소를 놓으면 주민별 따릉이 선택 확률이 어떻게 바뀌는지, 순 탄소감축과 비용이 얼마인지 바로 계산합니다.
- 후보지 가운데 어디에 놓을지는 네 에이전트(탄소감축, 교통복지, 예산효율, 정책조정)가 협상해 정합니다.

**주민 한 명 한 명의 수단 선택은 LLM이 아니라 수식 모형(보정된 다항 로짓)이 계산합니다.** 에이전트는 그 계산값을 근거로 입지만 협상합니다. 협상도 기본은 규칙 엔진이라 API 키 없이 동작하고, 키를 넣었을 때만 LLM이 발언 문장을 새로 씁니다.

## 바로 실행

```bash
python -m http.server 8000 --directory app
```

브라우저에서 `http://localhost:8000/` 을 엽니다. 파이썬 3만 있으면 됩니다.

GitHub Pages처럼 저장소 이름이 주소에 붙는 상황을 미리 보려면 이렇게 띄웁니다.

```bash
python scripts/serve.py --port 8000 --base /bike-station-sim/
```

이때 주소는 `http://localhost:8000/bike-station-sim/` 입니다.

주소 뒤에 붙일 수 있는 값입니다.

| 값 | 뜻 | 예 |
|---|---|---|
| `district` | 처음 열 자치구 | `?district=yangcheon` |
| `tab` | 처음 열 탭(`overview`, `compare`, `agents`, `model`, `sources`) | `?tab=agents` |
| `view` | `2d` 또는 `3d` | `?view=2d` |
| `n` | 에이전트가 고를 입지 수(3~10, 기본 5) | `?n=7` |
| `strategy`, `k` | 합의안 대신 5편 전략으로 시작(`A`, `B`, `C`, `none`) | `?strategy=C&k=10` |
| `basis`, `boundary` | 승용차 대체 기준과 배출 경계 | `?basis=survey&boundary=lca` |
| `resident`, `t` | 선택할 주민과 시작 시각 | `?resident=GS039&t=15:40` |

## 화면

| 위치 | 내용 |
|---|---|
| 머리말 | 자치구 탭 4개. 이름과 순서는 `app/data/app-config.json`에서 바꿉니다. |
| 왼쪽 | 3D 생활세계와 2D 연구 지도 전환. 배속은 1배(실제 속도)~60배, 하루를 훑어볼 때는 300·900배. 폭 768px 이하이거나 WebGL2가 없으면 2D 지도만 씁니다. |
| 왼쪽 위 "따릉이 이동" | 신규 대여소로 따릉이 확률이 뚜렷이 오른 주민 목록. 고르면 그 주민이 집을 나서기 직전으로 옮겨 따라갑니다. |
| 탭 "설치 전후 비교" | 입지안(전략 A·B·C, 합의안, 직접 선택)을 한 번에 바꿔 가며 추가 이용량, 승용차 대체 비중, 순감축 워터폴, 손익분기 자가용 대체율을 봅니다. 추가 이용량과 순감축에는 95% 부트스트랩 구간이 붙습니다. |
| 탭 "에이전트 협상" | 네 에이전트의 단독안, 5라운드 협상 과정(제안, 반박, 양보, 기각), 최종 합의안과 설치 권고 순서 |
| 탭 "주민·모형" | 선택한 주민의 대안별 확률과 계산 과정, 파이썬 원본과의 대조 결과 |

## 재생에서 보이는 것

- 2D 지도: 주민은 수단마다 그림이 다른 배지(걷기, 따릉이, 개인 자전거, 승용차, 대중교통, 머무는 중)로 움직입니다. 주민을 고르면 집 → 빌리는 대여소 → 반납하는 대여소 → 목적지 경로가 그려집니다. 3D 자산 없이 표준 자료만으로 동작합니다.
- 3D 생활세계(강서구): 주민은 집과 직장 안에서 사람 모습으로 생활하고(건물의 지붕과 벽을 낮춰 보여 줍니다), 공원이나 시장처럼 건물 밖 목적지에서는 그 자리에 서 있습니다. 따릉이로 이동하는 주민은 대여소까지 걸어가 자전거를 빌리고, 타고 가서, 반납 대여소 앞에서 내려 끌고 가 세웁니다. 대여소의 자전거 수도 따라 바뀝니다.
- 설치 전에는 모든 주민이 평소 수단으로 움직입니다. 설치 후에는 따릉이 확률이 1%p 넘게 오른 주민(최대 12명)이 따릉이로 이동합니다. 모형의 결과는 확률이라 100명 가운데 누가 바꾼다고 딱 떨어지지 않으므로, 새 대여소가 누구의 어떤 이동을 바꾸는지 보여 주려고 이렇게 그립니다. 이용 건수와 순감축 같은 수치는 이 표시와 무관하게 확률로 계산합니다.
- 방 안의 가구와 동선은 건물 외곽선에 맞춘 가상 배치입니다. 한 번 계산하는 데 1~2분이 걸려 미리 만들어 둔 파일(`indoor.json`)을 씁니다. 주민 자료를 바꾸면 `node scripts/build_indoor_record.mjs gangseo`로 다시 만듭니다.

## 폴더

```
app/                     배포되는 전부(이 폴더만 Pages에 올라간다)
  index.html             진입 파일 하나
  js/engine/             계산 엔진: 로짓 모형, 탄소·비용, 부트스트랩, 협상(DOM 없이 Node에서도 돈다)
  js/ui/, js/world/      화면: 지도, 패널, 차트, 3D 연결
  js/llm/                선택 기능: Anthropic(공식 SDK), OpenAI 호출
  world3d/, assets/      3D 생활세계(레거시 시뮬레이터에서 필요한 모듈만 추출)
  vendor/                Leaflet, three.js, Anthropic SDK 묶음
  data/app-config.json   자치구 목록과 이름
  data/model-params.json 탄소·비용 계수(5편)
  data/districts/<id>/   자치구 표준 자료
workspaces/<id>/inputs/  자치구별 1~3편 기본 파일을 넣는 곳(강서구 예시와 견본 포함)
data_sources/            서울 25개 자치구 경계 원본(새 자치구를 만들 때 쓴다)
scripts/                 자료 변환, 검증, QR, 로컬 서버
scripts/district_pack/   원클릭 변환 도구의 계산 모듈(4편 모형, 후보지 필터)과 참조 표
templates/district_csv/  선택 확률을 직접 넣을 때 쓰는 CSV 견본
tests/fixtures/          파이썬 4·5편 엔진이 낸 기준값(엔진 대조용)
.github/workflows/       GitHub Pages 배포(deploy-pages.yml), PR 자동 검증(validate-pr.yml)
```

## 자치구 자료

자치구마다 `app/data/districts/<id>/` 아래 표준 파일만 있으면 같은 화면, 지도, 에이전트 엔진이 그대로 동작합니다. 3D 건물 자료나 인물 모델은 필요 없습니다.

`boundary.geojson` · `residents.json` · `existing_stations.json` · `candidates.json` (+ `precomputed_summary.json`. 없어도 화면이 전략을 직접 계산합니다)

팀원은 자기 구의 1~3편 기본 파일(평일 통행 시나리오 CSV, POI CSV, 주민 CSV, 기초 통계)을 `workspaces/<id>/inputs/`에 넣고 한 줄을 실행하면 됩니다.

```bash
python scripts/build_district_pack.py --district yangcheon
```

이 한 줄이 사각지대 후보지 고르기, 4편 모형 계산(기저율·효용·상수 보정), 표준 자료 쓰기, 무결성 검사를 차례로 합니다. 강서구 입력으로 돌리면 기존 강서구 자료와 같은 값이 나옵니다(효용 차이 1e-9 이내, 후보지 307곳 동일).

| 자치구 | 상태 | 뜻 |
|---|---|---|
| 강서구 | `ready` | 실제 분석 자료(합성 주민 100명, 기존 대여소 195곳, 후보지 307곳) |
| 양천구, 광진구, 송파구 | `sample` | 샘플 미리보기. 임의로 만든 견본 자료로 화면만 보여 줍니다. 담당 팀원이 실제 자료를 올리면 `ready`로 바뀝니다. |

자치구 id는 `gangseo`, `yangcheon`, `gwangjin`, `songpa`입니다. 브랜치 이름(`feat/<id>`), 폴더 이름, 주소의 `?district=` 값에 모두 이 id를 씁니다. 자료가 아직 없는 구를 새로 등록하면 상태가 `pending`(데이터 연동 준비 중)이고 경계 지도만 보입니다.

자기 구 자료를 넣는 방법(저장소 받기부터 PR 올리기까지 다섯 단계)은 [TEAM_DISTRICT_GUIDE.md](TEAM_DISTRICT_GUIDE.md)에 있습니다. `feat/<자치구 id>` 브랜치로 PR을 올리면 `.github/workflows/validate-pr.yml`이 자료를 자동으로 검사합니다.

## 검증

```bash
python scripts/check_site.py
```

```bash
python scripts/validate_district_data.py
```

```bash
node scripts/test_engine_parity.mjs
```

```bash
node scripts/test_negotiation.mjs
```

```bash
node scripts/test_world_day.mjs
```

```bash
python scripts/test_district_pack.py
```

| 명령 | 확인하는 것 |
|---|---|
| `check_site.py` | 깨진 참조, 루트 절대경로(`/…`), 금지 파일이 0건인지 |
| `validate_district_data.py` | 자치구 표준 파일의 형식과 값, 같은 자료로 엔진이 도는지 |
| `test_engine_parity.mjs` | JS 계산 엔진이 4·5편 파이썬 값과 `1e-6` 이내로 같은지(부트스트랩 구간 포함) |
| `test_negotiation.mjs` | 합의안이 규칙을 지키는지, 5편 전략 재현, 한 곳 교체 전수 검산, 키 없는 실행 |
| `test_world_day.mjs` | 따릉이 이동(걷기 → 대여 → 주행 → 반납 → 걷기)의 시각·위치, 대여소 자전거 수, 3D 실내 기록이 지금 주민 자료와 맞는지 |
| `test_district_pack.py` | 원클릭 변환 도구가 강서구 입력으로 기존 결과를 다시 만드는지, 잘못된 입력을 알아듣게 거절하는지 |

브라우저까지 포함한 전체 검증과 요약 보고서는 한 번에 돌립니다.

```bash
python scripts/verify_all.py
```

브라우저 점검에는 Node 18 이상과 Playwright가 필요합니다. 없으면 그 부분만 건너뜁니다.

```bash
npm install --no-save playwright
```

```bash
npx playwright install chromium
```

결과는 `reports/FINAL_VERIFICATION.md`에 남습니다. Phase별 점검은 `scripts/verify_phase1.py` ~ `verify_phase6.py`입니다(5: 3D 생활세계와 표준 자료만으로 도는 2D, 6: 원클릭 변환·PR 자동 검증·가이드).

## GitHub Pages 배포

1. 팀 공용 저장소를 만들고 이 폴더 전체를 `main` 브랜치에 올립니다.
2. 저장소 Settings → Pages → Build and deployment → Source를 **GitHub Actions**로 바꿉니다.
3. `main`에 올릴 때마다 `.github/workflows/deploy-pages.yml`이 위 점검 여섯 가지를 돌리고, 통과하면 `app/`을 배포합니다. 점검이 실패하면 배포하지 않습니다.
4. 주소는 `https://<조직 또는 계정>.github.io/<저장소 이름>/` 입니다. 모든 경로가 상대 경로라 저장소 이름이 무엇이든 그대로 동작합니다.

`app/` 전체는 약 30MB입니다(압축 전). 데스크톱 첫 화면은 3D 장면과 방 안 기록까지 약 29MB를 받는데, GitHub Pages가 JSON·JS를 압축해 보내므로 실제 전송량은 그보다 훨씬 작습니다(방 안 기록 10.6MB는 압축하면 약 0.6MB). 휴대폰은 3D를 받지 않아 약 0.9MB입니다.

### 발표용 QR

```bash
pip install segno
```

```bash
python scripts/make_qr.py https://<조직>.github.io/<저장소>/ --district gangseo --tab agents
```

`qr/` 폴더에 PNG와 SVG가 생깁니다. `--all-districts`를 주면 자치구마다 한 장씩 만듭니다.

## LLM 문장 생성(선택)

"에이전트 협상" 탭의 "문장 생성 설정"에서 Anthropic 또는 OpenAI 키를 넣고 "LLM으로 대화 생성"을 누르면, 같은 협상 결과를 바탕으로 각 에이전트의 발언을 LLM이 새로 씁니다.

- 입지와 수치는 바뀌지 않습니다. LLM 문장에 원문에 없던 수가 나오면 그 발언은 규칙 엔진 문장을 그대로 둡니다.
- 키는 그 탭의 메모리에만 있고 저장하지 않습니다. 새로 고치면 지워집니다. 저장소나 배포 주소에 키를 넣지 마세요.
- 요청은 브라우저에서 해당 회사 API로 바로 가고 요금은 키의 계정에 붙습니다. 협상 한 번에 요청 5건입니다.
- Anthropic 쪽은 공식 SDK를 쓰고 기본 모델은 `claude-opus-5-5`입니다. 요청이 안전 분류기에 거절되면 서버가 권장 모델로 한 번 더 돌리는 폴백(`fallbacks: "default"`, 베타)을 켜 두었습니다. 설정 창에서 더 싼 모델로 바꿀 수 있습니다.
- OpenAI 쪽 기본 모델 이름은 `gpt-5.4-mini`로 넣어 두었습니다. 모델 목록은 자주 바뀌니 설정 창에서 현재 쓰는 이름으로 고쳐 쓰면 됩니다.
- 이 기능은 실제 API가 아니라 가짜 서버로 요청 형식과 실패 처리만 확인했습니다. 발표 전에 본인 키로 한 번 눌러 보세요.

## 계산 방식 요약

- 수단 선택: 대안 7개(걷기, 개인 자전거, 따릉이, 승용차, 버스, 지하철, 택시)의 다항 로짓. 신규 대여소는 따릉이 효용의 접근·이탈 도보시간 항만 바꿉니다(가중 1.84, 직선 1m당 0.016분).
- 순감축: 외부사업 방법론 07A-009-Ver02의 공식 경계(승용차 대체 감축 − 재배치 연료)와, 제조·유지보수·거치대까지 뺀 확장 LCA 경계. 승용차 대체는 모형 직접 산출(상한)과 설문 6.67% 보정(보수) 두 기준을 토글로 봅니다.
- 95% 구간: 주민 단위 부트스트랩 1,000회(고정 시드 20261221).
- 협상: 탄소감축은 확장 LCA 순감축, 교통복지는 추가 이용 건수, 예산효율은 대여소 1곳당 평일 대여·반납 상한(기존 평균 98.3건의 대여+반납)을 넣은 순감축으로 잽니다. 정책조정은 각자의 단독안을 100%로 놓은 만족도 가운데 가장 낮은 값을 가장 높이는 N곳을 고릅니다. 신규 대여소끼리는 250m 이상 떨어집니다.

## 강서구 자료를 다시 만들 때

저장소에는 결과물만 들어 있습니다. 다시 만들려면 원본 세 폴더(`legacy_sim/`, `step4_5_engine/`, `gangseo_base_inputs/`)를 저장소 루트에 두고 돌립니다. 이 폴더들은 용량과 라이선스 때문에 `.gitignore`로 제외했습니다.

```bash
python scripts/build_gangseo_data.py
```

```bash
python scripts/extract_legacy_world.py
```

앞의 것은 4·5편 파이썬 엔진을 불러 강서구 표준 자료와 대조용 기준값을 만들고, 뒤의 것은 레거시 시뮬레이터에서 3D에 필요한 파일만 추출합니다. 주민의 집·목적지나 출발·도착 시각이 바뀌었으면 방 안 기록도 다시 만듭니다.

```bash
node scripts/build_indoor_record.mjs gangseo
```

## 자료와 라이선스

| 자료 | 출처와 조건 |
|---|---|
| 지도 바탕, 도로·건물 | © OpenStreetMap contributors (ODbL) |
| 따릉이 대여소 | 서울특별시 공공데이터 |
| 자치구 경계 | 통계청 SGIS(공공누리 제1유형)를 가공한 vuski/admdongkor (CC BY 4.0). `data_sources/seoul_gu_boundaries/LICENSE-DATA.txt` |
| 인물·차량 3D 모델 | Quaternius (CC0) |
| three.js, Leaflet | MIT, BSD-2-Clause |
| @anthropic-ai/sdk | Apache-2.0 (`app/vendor/anthropic/LICENSE`) |

## 한계

- 주민은 합성 인물이고 집 위치는 가상 배정 지점입니다. 이름이나 서술형 설정은 배포 자료에 넣지 않았습니다.
- 연간 값은 주민 1명이 수천 명을 대표한다고 보고 곱한 값이라 절대 크기는 상한에 가깝습니다. 입지안 사이의 비교용입니다.
- 입지를 같은 주민 표본에 맞춰 골랐기 때문에 생기는 낙관 편향은 95% 구간에 들어 있지 않습니다.
- 지도에 그려지는 경로는 도로망 최단경로로 만든 표시용 경로입니다.
- 3D 생활세계는 강서구만 있습니다. 다른 자치구는 2D 지도로 봅니다.
- 재생에서 따릉이로 이동하는 주민은 확률이 뚜렷이 오른 주민을 골라 보여 주는 것입니다. 모형이 계산한 전환 기대값은 주민 100명 가운데 1명에 못 미칩니다(주민 1명이 약 5천 명을 대표합니다).
- 따릉이로 이동하는 주민의 출발·도착 시각은 평소와 같게 두었습니다(방 안 기록을 설치 전·후가 함께 쓰기 위해서입니다). 화면의 이동 속도는 표시용입니다.
- 방 안의 구조와 가구, 대여소 거치대의 자전거 수(기존 6대로 표시, 신규 12대는 5편의 비용 가정)는 표시용 가정입니다.
- 공식 인증용 산정이 아닙니다.
