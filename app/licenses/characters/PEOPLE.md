# 3D 주민 캐릭터

- 원본: Quaternius, Ultimate Animated Character Pack (2019년 11월)
- 라이선스: CC0 1.0 Universal (묶음 안의 License.txt) https://creativecommons.org/publicdomain/zero/1.0/
- 파일: `app/assets/characters/people/*.glb` (캐릭터 9종)
- 바꾼 점: glTF를 GLB로 바꾸고, 쓰지 않는 동작과 모자를 뺐습니다. 색, 빌려 쓴 머리카락, 헬멧은 `app/js/world/resident-look.js`가 화면에서 입힙니다.
- 겉모습은 보기 좋게 꾸민 것이며 이동 계산에 쓰지 않습니다. 성별만 주민 정보와 맞추고, 60세 이상에는 흰머리가 섞입니다.
