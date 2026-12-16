// 화면 이름표. 다른 화면 모듈을 읽지 않으므로 지도 · 패널 · 3D 어디서나 바로 가져다 쓴다.

/** 거점 분류의 화면 이름. 표에 없는 분류는 자료의 값을 그대로 적는다 */
export const CATEGORY_LABEL = { 버스정류장: '버스정류장', 지하철역: '지하철역', 학교: '학교', 쇼핑시설: '상점·시장', 오피스_업무시설: '업무시설', 공원_여가시설: '공원·여가' };

/** 주민을 가리키는 말. 주민 번호는 화면에 적지 않는다: 프로필이 있으면 '35세 남성', 없으면 '30대 남성', 둘 다 없으면 '주민' */
export const residentWho = r => [Number.isFinite(r?.profile?.age) ? `${r.profile.age}세` : r?.age_band, r?.sex].filter(Boolean).join(' ') || '주민';
