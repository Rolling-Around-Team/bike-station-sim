# 작업 폴더 (workspaces)

자치구마다 1~3편 기본 파일을 넣어 두는 곳입니다. 여기의 파일에서 화면이 읽는 표준 자료(`app/data/districts/<id>/`)를 만듭니다.

```
workspaces/
  _template/inputs/     견본 파일(형식 보기용)
  gangseo/inputs/       강서구의 실제 입력(완성된 예)
  <자치구 id>/inputs/    자기 구의 파일을 넣는 곳
```

작업 폴더 만들기와 변환은 명령 두 줄입니다.

```bash
python scripts/build_district_pack.py --district yangcheon --name 양천구 --init
```

```bash
python scripts/build_district_pack.py --district yangcheon
```

파일마다 어떤 열이 필요한지는 저장소 맨 위의 `TEAM_DISTRICT_GUIDE.md`에 있습니다.

- POI는 `poi.csv` 하나로 넣거나, 종류별 파일(CSV·GeoJSON)을 `inputs/poi/` 폴더에 모아 넣습니다. 열 이름이 조금 달라도 읽습니다(안내서의 "이미 만든 파일이 있다면").

- `gangseo/inputs/`는 강서구 1~3편 원본에서 변환 도구가 읽는 열만 남긴 사본입니다. 이 입력으로 만든 결과가 `app/data/districts/gangseo/`와 같은지는 `python scripts/test_district_pack.py`가 확인합니다.
- 변환이 끝나면 작업 폴더에 `build_report.json`(요약, 직업 분류, 경고)과 `candidate_filter.csv`(POI별 후보 여부와 빠진 까닭)가 생깁니다. 이 두 파일은 저장소에 올리지 않습니다.
- 강서구의 표준 자료는 4·5편 원본 엔진으로 만든 것이라, `--district gangseo`로 덮어쓰려 하면 멈춥니다(`--out <폴더>`로 따로 만들어 볼 수는 있습니다).
