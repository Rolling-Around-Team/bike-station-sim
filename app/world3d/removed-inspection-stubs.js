// 레거시의 검사·장식 모듈을 뺀 자리. 3D 세계 코드가 같은 이름을 불러도 아무 일도 하지 않는다.
// (건물 외관 검사, 스페이스K·코오롱 예시 외관, 옥상 설비 장식 — scripts/extract_legacy_world.py 참고)
export const FACADE_INSPECTION_MODE = '__removed_facade_inspection__';
export const verifyFacadeInspectionSource = () => ({ ok: false, reason: 'removed' });
export const frameFacadeInspection = () => null;
export const facadeInspectionPoseMatches = () => false;
export const facadeInspectionSentinelValid = () => false;
export const frameRoadInspection = () => null;
export const roadInspectionPoseMatches = () => false;
export const installExteriorLandmarks = () => null;
export const frameSpaceKLandmark = () => null;
export const frameKolonLandmark = () => null;
export const frameKolonSouthGround = () => null;
export const isKolonSouthGroundMode = () => false;
export const installKolonWest = () => null;
export const installRoofComposition = () => null;
