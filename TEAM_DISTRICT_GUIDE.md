# 자치구 자료 넣는 법 (팀원용)

자기 구의 파일 서너 개를 넣고 명령 한 줄을 실행하면, 강서구와 같은 화면(2D 지도에서 움직이는 주민, 자전거 배치, 내 핀과 네 에이전트 심사, 나머지 자리의 AI 맞춤 추천, 탄소 감축 효과, AI 에이전트 평가)이 자기 구 탭에서 그대로 동작합니다. 화면 코드는 고치지 않습니다. 3D 장면이 없어도 됩니다.

아래 다섯 단계를 위에서부터 그대로 따라 하면 됩니다. `yangcheon`과 `양천구`가 나오는 곳만 자기 구의 영문 id와 이름으로 바꿉니다.

| 단계 | 하는 일 |
|---|---|
| 1 | 저장소를 내 컴퓨터로 받는다 |
| 2 | 내 브랜치와 작업 폴더를 만든다 |
| 3 | 작업 폴더에 내 구의 파일을 넣는다 |
| 4 | 변환·검증 명령 한 줄을 실행하고 화면으로 확인한다 |
| 5 | 올리고(push) PR을 연다 |

## 준비물

- Git, 파이썬 3.10 이상. Node 18 이상이 있으면 계산 엔진까지 내 컴퓨터에서 미리 돌려 봅니다(없어도 됩니다. PR을 올리면 자동 검사가 대신 돌립니다).
- 파이썬 패키지를 따로 설치할 필요는 없습니다.
- 맥·리눅스에서 `python`이 없다고 나오면 `python3`로 바꿔 칩니다.

Git을 처음 쓴다면 이름과 메일을 한 번 등록합니다.

```bash
git config --global user.name "홍길동"
git config --global user.email "me@example.com"
```

## 1단계. 저장소 받기

```bash
git clone https://github.com/Rolling-Around-Team/bike-station-sim.git
```

```bash
cd bike-station-sim
```

받을 때 로그인 창이 뜨면 GitHub 계정으로 로그인합니다. 권한이 없다고 나오면 저장소 초대를 아직 수락하지 않은 것이니, 메일로 온 초대를 먼저 수락합니다.

## 2단계. 브랜치와 작업 폴더 만들기

브랜치 이름은 꼭 `feat/<자치구 id>` 꼴로 짓습니다. 자동 검사가 이 이름에서 어느 구인지 읽습니다. 우리 팀의 id는 이렇게 정해 두었습니다.

| 자치구 | id | 브랜치 |
|---|---|---|
| 강서구 | `gangseo` | (실제 자료가 이미 들어 있음) |
| 양천구 | `yangcheon` | `feat/yangcheon` |
| 광진구 | `gwangjin` | `feat/gwangjin` |
| 송파구 | `songpa` | `feat/songpa` |

세 구의 탭에는 지금 "샘플 미리보기"(임의로 만든 견본 자료)가 들어 있습니다. 아래 순서로 실제 자료를 올리면 그 자리를 대신합니다.

```bash
git checkout -b feat/yangcheon
python scripts/build_district_pack.py --district yangcheon --name 양천구 --init
```

두 번째 줄이 `workspaces/yangcheon/inputs/` 폴더를 만들고 견본 파일을 넣어 줍니다. 견본은 형식을 보여 주는 예시이니, 3단계에서 자기 파일로 바꿉니다.

## 3단계. 작업 폴더에 파일 넣기

`workspaces/yangcheon/inputs/` 안에 아래 파일을 넣습니다. 파일 이름이 조금 달라도 찾아 읽습니다(예: `yangcheon_resident_weekday_scenarios.csv`, `yangcheon_poi_data.csv`). 강서구가 쓴 실제 예시는 `workspaces/gangseo/inputs/`에 있습니다.

| 파일 | 꼭 필요한가 | 내용 |
|---|---|---|
| `weekday_scenarios.csv` | 예 | 주민 100명의 평일 왕복 통행. 한 줄에 한 명 |
| `poi.csv` 또는 `poi/` 폴더 | 예 | 구 안의 POI. 기존 따릉이 대여소도 여기에 같이 넣습니다. 종류별 파일이 여러 개면 `poi/` 폴더에 모아 넣습니다(아래 "이미 만든 파일이 있다면") |
| `district_profile.json` | 예(인구) | 만 13세 이상 인구와 서울서베이 자치구 값 |
| `residents.csv` | 권장 | 주민 고유 번호와 학력 |

CSV는 UTF-8로 저장합니다. 엑셀에서는 "다른 이름으로 저장 → CSV UTF-8(쉼표로 분리)"를 고릅니다.

### weekday_scenarios.csv (주민 한 명이 한 줄)

| 열 | 필수 | 값과 뜻 |
|---|---|---|
| `resident_id` | 예 | 주민 번호(예: YC001). 실명이나 별명을 쓰지 않습니다. 이 열 없이 `uuid`만 있으면 파일 순서대로 번호를 붙여 줍니다 |
| `sex` | 예 | `남자` 또는 `여자` |
| `age` | 예 | 만 나이. 12세 이하도 넣을 수 있습니다. 따릉이는 만 13세부터 혼자 빌릴 수 있어, 그 주민은 지도에만 보이고 계산에서는 뺍니다 |
| `occupation` | 예 | 직업 이름(예: 경영 기획 사무원, 무직, 고등학교 재학생) |
| `commute_status` | 권장 | 통근·통학을 하면 `함`, 아니면 `안함`. 열이 없으면 모두 `함`으로 봅니다 |
| `baseline_travel_mode` | 예 | 평소 수단. 아래 "평소 수단 값" 가운데 하나 |
| `home_lon`, `home_lat` | 예 | 집 좌표(경도, 위도). 3편처럼 `home_x_lon`, `home_y_lat`라고 써도 됩니다 |
| `place_lon`, `place_lat` | 예 | 목적지 좌표. `place_x_lon`, `place_y_lat`도 됩니다 |
| `departure_time` | 예 | 집에서 나서는 시각 `HH:MM` |
| `return_departure_time` | 예 | 목적지에서 돌아오려고 나서는 시각 `HH:MM` |
| `place_name` | 권장 | 목적지 이름 |
| `place_category` | 권장 | 목적지 종류. 아래 "POI 종류 값"과 같은 값 |
| `scope` | 아니오 | 구 안에서 끝나는 이동이면 `internal`(기본), 역·정류장까지 가서 구 밖으로 나가면 `external` |
| `baseline_access_mode` | 아니오 | `scope`가 `external`일 때 역·정류장까지 가는 수단. 없으면 버스로 봅니다 |
| `carbon_reduction_excluded` | 아니오 | 승용차 이용자인데 전환 후보에서 빼려면 `True`. 기본은 `False` |
| `straight_distance_m` | 아니오 | 집과 목적지의 직선거리(m). 없으면 좌표로 계산합니다. 넣는다면 좌표로 잰 값과 1% 안에서 맞아야 하니, 확실하지 않으면 이 열을 빼는 편이 쉽습니다 |

평소 수단 값(쉼표까지 그대로): `걸어서`, `자전거`, `승용차,승합차(벤)`, `시내,좌석,마을버스`, `전철,지하철`, `복합수단`, `통근,통학차량`, `트럭`, `기타`. 값에 쉼표가 있으니 CSV에서는 큰따옴표로 감쌉니다(엑셀로 저장하면 알아서 감쌉니다). `도보`, `버스`, `지하철`, `승용차`, `자차`, `버스류`, `철도류`, `승용차·승합차`, `기타류`처럼 써도 알아듣습니다. `트럭`과 `기타`는 수단을 고정한 주민으로 보아 계산에서 변하지 않습니다.

### poi.csv (POI 한 곳이 한 줄)

| 열 | 필수 | 값과 뜻 |
|---|---|---|
| `id` | 예 | POI 번호. 겹치면 안 됩니다 |
| `category` | 예 | 아래 "POI 종류 값" 가운데 하나 |
| `name` | 예 | 이름 |
| `lat`, `lon` | 예 | 위도, 경도. 서울이면 위도는 37.4~37.7, 경도는 126.7~127.2 근처입니다 |

POI 종류 값: `지하철역`, `버스정류장`, `쇼핑시설`, `오피스_업무시설`, `학교`, `공원_여가시설`, `기존 따릉이 대여소`.

- 앞의 다섯 가지가 신규 대여소 후보가 됩니다. `공원_여가시설`은 목적지로만 쓰고 후보에서는 뺍니다.
- `기존 따릉이 대여소`는 꼭 있어야 합니다. 대여소를 `stations.csv`(열: `id`, `name`, `lat`, `lon`)로 따로 줘도 됩니다.

### 이미 만든 파일이 있다면 (열 이름이나 값이 달라도 읽습니다)

각자 1~3편에서 만든 파일을 위 표에 맞춰 새로 만들 필요는 없습니다. 아래 범위 안이면 그대로 넣어도 됩니다.

주민 파일(`weekday_scenarios.csv`)에서 같은 뜻으로 읽는 열 이름입니다.

| 표준 이름 | 이렇게 써도 됩니다 |
|---|---|
| `resident_id` | `id`. 둘 다 없고 `uuid`만 있으면 번호를 붙여 줍니다 |
| `sex`, `age` | `성별`, `나이` |
| `baseline_travel_mode` | `transport`, `transport_group`, `교통수단` |
| `home_lon`, `home_lat` | `lon`, `lat` |
| `place_lon`, `place_lat` | `dest_lon`, `dest_lat` |
| `place_name` | `목적지` |
| `occupation`, `education_level` | `직업`, `학력` |

- 파일 이름은 `weekday_scenarios.csv`로 바꿔 넣습니다. 집·목적지 좌표와 출발·귀가 시각(`departure_time`, `return_departure_time`)이 한 파일에 같이 있어야 합니다.
- 직업은 페르소나 자료의 직업 이름(예: `경영 기획 사무원`, `전직 주방장, 현재 구직중`) 그대로 두면 됩니다. 낱말을 보고 서울서베이 구분으로 나눕니다.
- `persona` 같은 서술형 열은 계산에 쓰지 않습니다. 저장소에 올릴 때는 빼는 것을 권합니다(있으면 알려만 줍니다).

POI가 종류별 파일로 나뉘어 있으면 `workspaces/<id>/inputs/poi/` 폴더를 만들고 그 안에 모두 넣습니다. CSV와 GeoJSON을 섞어 넣어도 됩니다.

```text
workspaces/yangcheon/inputs/poi/
  bike.csv        bus.csv        subway.csv
  shopping.csv    school.csv     park.csv
```

| 항목 | 읽는 방법 |
|---|---|
| 열 이름 | `id` 대신 `facility_id`, `lat`·`lon` 대신 `latitude`·`longitude`(또는 `위도`·`경도`)도 됩니다 |
| 종류 값 | 영문도 됩니다: `subway`, `bus`, `bike`, `shopping`, `office`, `school`, `park`, `leisure`. `school_work`는 세부 유형(`subcategory`)에 `school`이 있으면 학교, `office`가 있으면 오피스로 봅니다 |
| 종류 열이 없는 파일 | 파일 이름으로 읽습니다: `bike_stations` → 기존 따릉이 대여소, `bus_stops` → 버스정류장, `subway` → 지하철역, `shopping` → 쇼핑시설, `offices` → 오피스, `schools` → 학교, `parks`·`leisure` → 공원·여가 |
| GeoJSON | 점은 그대로, 선·면은 가운데 점 하나로 읽습니다. 좌표계는 위경도(EPSG:4326)여야 합니다. geopandas라면 `gdf.to_crs(4326)` 뒤에 저장합니다 |
| id가 없거나 숫자뿐일 때 | 파일 이름을 앞에 붙여 겹치지 않게 합니다(예: `bike_stations:500`) |
| POI가 아닌 파일 | 도로망(`roads.geojson`)처럼 종류를 알 수 없는 파일은 건너뛰고, 건너뛴 사실을 알려 줍니다 |

### district_profile.json (자치구 기초 통계)

```json
{
  "district_name": "양천구",
  "population_13_plus": 395000,
  "reference_year": 2025,
  "seoul_survey_2023_ttareungi": { "n": 1500, "ttareungi_pct": 4.1 },
  "commute_bike_share_pct": { "2023": 1.2, "2024": 1.5, "2025": 2.0 }
}
```

위 숫자는 형식을 보여 주는 예시입니다. 자기 구의 실제 값으로 바꿉니다.

| 항목 | 필수 | 뜻 |
|---|---|---|
| `district_name` | 예 | 탭에 보일 이름. 서울 자치구 이름이면 경계를 자동으로 가져옵니다 |
| `population_13_plus` | 예 | 만 13세 이상 인구(주민등록인구 통계). 주민 100명이 이 인구를 대표합니다 |
| `reference_year` | 아니오 | 그 인구가 몇 년 기준인지 |
| `seoul_survey_2023_ttareungi` | 권장 | 서울서베이 2023에서 자기 구 응답자 수 `n`과 따릉이 이용 경험률 `ttareungi_pct`(%) |
| `commute_bike_share_pct` | 권장 | 서울서베이 통근·통학 주수단에서 '자전거' 비중(%), 2023~2025년 |

권장 항목을 모르면 그 항목을 통째로 지웁니다. 서울 전체 값으로 대신 계산하고 그 사실을 결과에 알려 줍니다.

### residents.csv (주민 한 명이 한 줄, 권장)

| 열 | 값과 뜻 |
|---|---|
| `resident_id` | 시나리오 파일과 같은 주민 번호 |
| `uuid` | 주민 고유 번호. 없으면 `<자치구 id>-<주민 번호>`로 만듭니다 |
| `education_level` | `무학`, `초등학교`, `중학교`, `고등학교`, `2~3년제 전문대학`, `4년제 대학교`, `대학원` 가운데 하나 |

1편의 주민 JSON(`residents_original.json`)을 그대로 넣어도 읽습니다.

### 더 넣을 수 있는 파일 (없어도 됩니다)

| 파일 | 있으면 |
|---|---|
| `boundary.geojson` | 이 경계를 씁니다. 없으면 저장소에 든 서울 25개 자치구 경계에서 이름으로 찾습니다 |
| `admin_dongs.geojson` | 후보지에 행정동 이름을 붙이고 지도에 동 경계를 그립니다(속성 `dong_name`) |
| `exclusion_masks.geojson` | 수면·공항·공원 부지·군사 구역 안의 POI를 후보에서 뺍니다(속성 `mask_category`: `water`, `airport_restricted`, `park_sport`, `military`) |
| `labels/occupation_mapping.csv` | 직업을 서울서베이 13구간으로 직접 지정합니다(열: `occupation`, `dq3_13`) |
| `labels/qualitative_coding.json` | 4편의 정성 보정 라벨. 없으면 보정 없이 계산합니다 |

## 4단계. 변환하고 확인하기

```bash
python scripts/build_district_pack.py --district yangcheon
```

이 한 줄이 네 가지를 차례로 합니다.

1. 사각지대 후보지 고르기: POI 가운데 경계 안에 있고 기존 대여소와 200m 이상 떨어진 곳을 고르고, 50m 안에 겹친 곳은 하나로 합칩니다.
2. 4편 모형 계산: 서울서베이 기저율에서 주민별 따릉이 성향을 구하고, 수단별 효용을 계산한 뒤, 평소 수단 분포에 맞게 상수를 보정합니다.
3. 표준 자료 쓰기: `app/data/districts/yangcheon/` 아래에 화면이 읽는 JSON을 만들고, `app/data/app-config.json`에 탭을 올립니다.
4. 무결성 검사: `scripts/validate_district_data.py`와 같은 검사를 돌립니다.

끝에 `완료`가 나오면 된 것입니다. `[입력 오류]`나 `[오류]`가 나오면 그 줄이 무엇을 고쳐야 하는지 알려 줍니다. 고친 뒤 같은 명령을 다시 실행합니다. `알아 둘 것`에 나오는 항목은 읽어 보고 판단하면 됩니다.

화면으로 확인합니다.

```bash
python scripts/serve.py
```

브라우저에서 `http://127.0.0.1:8000/?district=yangcheon` 을 엽니다. 볼 것은 네 가지입니다.

- 지도에 주민과 기존 대여소가 자기 구 안에 제대로 찍혔는지(후보지는 `+ 지도에 핀 찍기`를 켜면 보입니다)
- 아래 재생 단추를 누르면 주민이 움직이는지(배속은 1배부터 60배, 훑어볼 때는 300배)
- `자전거 배치` · `탄소 감축 효과` · `AI 에이전트 평가` 탭에 숫자가 나오는지(`설치 전`을 누르면 지도 왼쪽 위 한 줄의 `대여소 N곳`이 자기 구의 기존 대여소 수와 같은지)
- `+ 지도에 핀 찍기`를 켜고 구 안의 한 곳을 눌렀을 때 핀이 놓이고, 핀 카드에 네 에이전트의 심사 배지가, 그 아래에 나머지 자리의 추천 카드가 나오는지

끄려면 터미널에서 `Ctrl + C`를 누릅니다.

### 자주 나는 오류

| 메시지 | 고치는 법 |
|---|---|
| 좌표가 한국 범위를 벗어납니다 | `lat`과 `lon` 열이 서로 바뀌었는지 봅니다 |
| 평소 수단 '…'를 알 수 없습니다 | 위의 "평소 수단 값" 가운데 하나로 바꿉니다 |
| POI 파일을 찾지 못했습니다 | `poi.csv` 하나를 넣거나, 종류별 파일을 `poi/` 폴더에 모아 넣습니다 |
| 좌표계가 위도·경도(EPSG:4326)가 아닙니다 | GeoJSON을 `gdf.to_crs(4326)`로 바꿔 다시 저장합니다 |
| 기존 따릉이 대여소가 없습니다 | `poi.csv`의 `category`에 `기존 따릉이 대여소` 행을 넣거나 `stations.csv`를 줍니다 |
| 만 13세 이상 인구가 없습니다 | `district_profile.json`의 `population_13_plus`에 숫자를 넣습니다 |
| straight_distance_m 이 … 직선거리와 다른 주민이 …명입니다 | `weekday_scenarios.csv`에서 `straight_distance_m` 열을 지웁니다(좌표로 계산합니다). 값을 남기려면 단위가 km가 아니라 m인지 봅니다 |
| 최종 후보가 몇 곳뿐입니다 | POI가 자기 구 좌표인지, `category` 값이 위 일곱 가지와 같은지 봅니다 |
| 대여소 …곳이 경계 밖이다 | 다른 구의 좌표이거나 `district_name`이 다른 구입니다 |

## 5단계. 올리고 PR 열기

바뀐 것을 확인하고, 자기 구의 파일만 담아 올립니다.

```bash
git status
```

```bash
git add workspaces/yangcheon app/data/districts/yangcheon app/data/app-config.json
```

```bash
git commit -m "Feat: 양천구 자료 추가"
```

```bash
git push -u origin feat/yangcheon
```

그다음 GitHub 저장소 화면에 뜨는 `Compare & pull request` 단추를 눌러 PR을 엽니다.

- 제목은 `[양천구] Feat: 실제 자료 추가`처럼 씁니다.
- 본문에는 양식이 자동으로 뜹니다. 빈칸을 채우고 확인한 항목에 체크합니다.
- 커밋 메시지와 PR 제목을 쓰는 법은 [협업 규칙](CONTRIBUTING.md)에 표로 정리해 두었습니다.

PR을 열면 자동 검사가 돌고, 몇 분 뒤 PR 화면 아래에 결과가 나옵니다.

- 초록색 체크: 통과입니다. 단톡에 알려 확인을 받은 뒤 `Merge pull request`로 합칩니다. `main`에 합쳐지면 사이트에 자동으로 배포됩니다.
- 빨간색 X: `Details`를 누르면 무엇이 잘못됐는지 한국어 요약이 나옵니다. 내 컴퓨터에서 고치고 4단계 명령을 다시 실행한 뒤, 위의 `git add` → `git commit` → `git push`를 한 번 더 하면 검사가 다시 돕니다(`git push`는 두 번째부터 `git push`만 쳐도 됩니다).

지킬 것은 세 가지입니다.

- 다른 구의 폴더(`app/data/districts/<다른 id>/`, `workspaces/<다른 id>/`)는 건드리지 않습니다.
- 입력 파일을 고쳤으면 4단계 명령을 다시 실행해 결과까지 같이 올립니다. 입력과 결과가 서로 다르면 자동 검사가 알려 줍니다.
- 실명이나 실제 주소가 든 파일은 올리지 않습니다.

`main`이 그사이 바뀌어 `app-config.json`이 겹친다고 나오면 아래처럼 최신 내용을 받아 합칩니다.

```bash
git pull origin main
```

겹친 곳이 표시되면 두 구의 줄을 모두 남기고 저장한 뒤 `git add app/data/app-config.json`, `git commit`, `git push`를 합니다.

## 자동 검사가 보는 것

PR마다 `.github/workflows/validate-pr.yml`이 아래를 실행합니다. 내 컴퓨터에서도 같은 명령으로 미리 볼 수 있습니다.

| 검사 | 명령 | 잡아내는 것 |
|---|---|---|
| 자료 검사 | `python scripts/validate_district_data.py yangcheon` | 파일 누락, 좌표 오류(뒤바뀐 위도·경도, 경계 밖), 겹친 id, 거리 재계산 불일치, 계산 엔진 구동 실패 |
| 입력 대조 | `python scripts/check_pack_reproducible.py yangcheon` | 입력을 고치고 변환을 다시 돌리지 않은 경우 |
| 범위 확인 | `python scripts/check_pr_scope.py --branch feat/yangcheon` | 다른 구의 파일을 건드린 경우(알림만) |
| 정적 점검 | `python scripts/check_site.py` | 깨진 참조, 올리면 안 되는 파일 |

## 자주 묻는 것

**3D로도 볼 수 있나요.**
3D 장면(건물, 도로, 방 안)은 강서구만 있습니다. 다른 구는 2D 지도에서 주민 캐릭터가 집 → 대여소 → 대여소 → 목적지로 움직이는 모습으로 봅니다. 지표, 비교, 협상 기능은 같습니다.

**전략 A·B·C를 따로 계산해 넣어야 하나요.**
아니요. 변환할 때 화면과 같은 엔진으로 미리 계산해 넣습니다(Node가 있을 때). 없으면 화면이 같은 규칙으로 직접 고릅니다.

**직업이 엉뚱하게 분류된 것 같습니다.**
변환이 끝나면 `workspaces/<id>/build_report.json`의 `occupation_classification`에 직업마다 어떻게 나눴는지 나옵니다. 틀린 것은 `inputs/labels/occupation_mapping.csv`에 `occupation,dq3_13` 두 열로 적으면 그 값이 우선합니다. `dq3_13`에 쓸 수 있는 값: 관리자, 전문가, 사무, 서비스, 판매, 농림어업, 기능원, 장치·기계, 단순노무, 학생, 주부, 무직, 기타.

**후보지가 왜 빠졌는지 알고 싶습니다.**
`workspaces/<id>/candidate_filter.csv`에 POI마다 후보가 됐는지와 빠진 까닭(경계 밖, 기존 대여소와 200m 미만, 중복 병합)이 있습니다.

**탄소·비용 계수를 구마다 다르게 할 수 있나요.**
지금은 `app/data/model-params.json` 한 벌을 모든 구가 같이 씁니다(배출계수, 재배치 배출, 대여소 운영비, 강서구 대여소 평균 처리량 98.3건). 구별 값이 필요하면 팀에서 정한 뒤 이 파일을 구별로 나누는 작업이 필요합니다.

**탭 이름이나 순서를 바꾸고 싶습니다.**
`app/data/app-config.json`의 `districts` 배열을 고칩니다. `id`는 폴더 이름이자 주소의 `?district=` 값이고, `name`이 탭에 보이는 이름입니다. `status`는 `ready`(실제 자료), `sample`(견본 자료), `pending`(경계만) 가운데 하나입니다.

## 다른 방법: 선택 확률을 이미 갖고 있을 때

4편에 해당하는 계산을 따로 해서 주민별 대안 7개의 선택 확률을 이미 갖고 있다면, 확률을 그대로 넣는 변환 도구를 쓸 수 있습니다. 견본은 `templates/district_csv/`에 있습니다.

```bash
python scripts/make_district_from_csv.py --id mapo --name 마포구 --residents my/residents.csv --stations my/stations.csv --candidates my/candidates.csv --population-13plus 330000
```

`residents.csv`의 열은 이렇습니다.

| 열 | 뜻 |
|---|---|
| `id`, `sex`, `age_band`, `occupation` | 주민 번호와 표시용 특성(예: 여성, 30대, 사무직) |
| `home_lon`, `home_lat`, `place_lon`, `place_lat` | 집과 목적지 좌표 |
| `place_name`, `place_category`, `purpose` | 목적지 이름·종류, 목적(`commute_transfer`, `leisure`, `near_errand`) |
| `depart`, `return_depart` | 나서는 시각, 돌아오는 시각(`HH:MM`) |
| `baseline_mode`, `base_alt` | 평소 수단(글자)과 대안 이름(`walk`, `bike`, `tt`, `car`, `bus`, `rail`, `taxi`). `tt`가 따릉이입니다 |
| `direct_car`, `model_type` | 승용차 전환 후보 여부, 모형 종류(`access` 또는 `neighborhood`) |
| `p_walk` … `p_taxi` | 설치 전 대안별 선택 확률. 합이 1 |
| `t_walk` … `t_taxi` | 대안별 통행시간(분). 재생 속도에만 씁니다 |

`stations.csv`는 `id`, `name`, `lon`, `lat`, `candidates.csv`는 여기에 `category`, `admin_dong`, `transit_hub`, `density_300m`을 더한 열을 씁니다. 자리만 먼저 만들거나 견본 자료로 화면을 맞춰 보려면 `python scripts/new_district.py --id <id> --name <구 이름> --sample`을 씁니다.

## 표준 파일 형식 (참고)

변환 도구가 만드는 파일입니다. 직접 고칠 일은 거의 없습니다. 강서구 폴더가 완성된 예입니다.

| 파일 | 내용 |
|---|---|
| `boundary.geojson` | 자치구 경계. 좌표는 [경도, 위도] |
| `residents.json` | 주민별 좌표, 시각, 평소 수단, 대안 7개의 효용 `U`(순서: walk, bike, tt, car, bus, rail, taxi), 가장 가까운 기존 대여소까지 거리 `h0`·`g0` |
| `existing_stations.json` | 기존 대여소 `id`, `name`, `lon`, `lat` |
| `candidates.json` | 신규 후보지와 고른 규칙(`rules.spacing_new_m`: 신규끼리 최소 거리, 기본 250) |
| `precomputed_summary.json` | 상태, 개수, 미리 계산한 전략. 없어도 화면은 동작합니다 |

꼭 있어야 하는 것은 앞의 네 파일입니다. 선택 파일(`dongs.geojson`, `routes.json`, `basemap.json`, `indoor.json`)은 넣었다면 `precomputed_summary.json`의 `optional_files`에 이름을 적어야 화면이 읽습니다. `indoor.json`은 3D 장면이 있는 구의 방 안 기록이며 `node scripts/build_indoor_record.mjs <id>`로 만듭니다.
