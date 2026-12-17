// 3D 생활세계(레거시 World3D)를 필요할 때만 불러와 구동한다.
// 이 파일은 가볍고, 무거운 것(three.js, 3D 모듈, 건물·도로 자료, 인물 모델, 실내 기록)은 createWorldHost()를 부를 때 처음 받는다.
// 모바일·WebGL2 미지원 기기에서는 main.js가 이 함수를 부르지 않는다.
import { stationInventory, daySignature } from './day-builder.js';
import { residentWho } from '../ui/labels.js';

const WORLD_MODULE = new URL('../../world3d/world3d.observation-v2.js', import.meta.url).href;
const WORLD_DATA = new URL('../../data/world/', import.meta.url);
const DISTRICT_DATA = new URL('../../data/districts/', import.meta.url);
const ASSETS = new URL('../../assets/', import.meta.url);
const SCENE_FILES = ['buildings', 'roads', 'greenspaces', 'water', 'boundary', 'dongs', 'landmarks', 'facilities', 'transit', 'avatars'];
const INDOOR_FILE = 'indoor.json';
const NEW_STATION_BIKES = 12;       // 신규 대여소당 자전거 수(5편의 비용 가정과 같다)
const EXISTING_STATION_BIKES = 6;   // 기존 대여소 거치대에 세워 두는 자전거 수(표시용. 실제 거치 대수 자료는 쓰지 않는다)
const STATIONARY = ['home', 'activity', 'next_departure_wait'];

export function webgl2Available() {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

async function fetchScene(districtId, onStatus) {
  const dir = new URL(`${districtId}/`, WORLD_DATA);
  let done = 0;
  const entries = await Promise.all(SCENE_FILES.map(async name => {
    const response = await fetch(new URL(`${name}.json`, dir));
    if (!response.ok) throw new Error(`3D 장면 자료를 받지 못했습니다: ${name}.json (HTTP ${response.status})`);
    const json = await response.json();
    done += 1;
    onStatus?.(`3D 장면 자료를 받는 중 ${done}/${SCENE_FILES.length}`, 0.5 * done / SCENE_FILES.length);
    return [name, json];
  }));
  return Object.fromEntries(entries);
}

/**
 * @param onIndoor (state, detail) 실내 장면 준비 상태가 바뀔 때 부른다. state: 'loading' | 'ready' | 'skipped'
 */
export async function createWorldHost({ canvas, district, onStatus, onSelect, onViewChange, onIndoor }) {
  if (!district.entry.world3d) throw new Error('이 자치구는 3D 장면 자료가 없습니다');
  const scene = await fetchScene(district.id, onStatus);
  onStatus?.('3D 모듈을 받는 중', 0.5);
  const { World3D } = await import(WORLD_MODULE);
  const { project } = await import(new URL('../../world3d/city-scenery.js', import.meta.url).href);   // 경위도 → 3D 평면 좌표

  // 레거시 결과 객체의 world 자리. 장소-건물 연결은 실내 기록(indoor.json)이 맡는다.
  const modelWorld = { name: district.name, stations: [], home_candidates: [], poi_candidates: {} };
  const geography = {
    buildings: scene.buildings, roads: scene.roads, greenspaces: scene.greenspaces, water: scene.water,
    boundary: scene.boundary, districts: scene.dongs, landmarks: scene.landmarks, modelStations: [], modelWorld,
  };
  const world = new World3D(canvas, {
    select: id => onSelect?.(id),
    station: () => {},
    evidence: id => onSelect?.(id),
    onViewChange: mode => onViewChange?.(mode),
  });
  await world.load(geography, {
    profiles: scene.avatars.profiles,
    facilityData: scene.facilities,
    transitNetwork: scene.transit,
    assetManifest: { models: { female: new URL('characters/female.glb', ASSETS).href, male: new URL('characters/male.glb', ASSETS).href } },
    onProgress: fraction => onStatus?.(`건물·도로를 세우는 중 ${Math.round(fraction * 100)}%`, 0.5 + 0.5 * fraction),
  });

  const { dressResidents } = await import('./resident-look.js');      // 3D를 켤 때만 받는다
  const undress = await dressResidents(world, district.residents);

  // 3D의 주민 목록: 아바타와 id·uuid가 같아야 한다(레거시의 신원 검사). 이름표에는 주민 번호 대신 '35세 남성' 같은 말을 쓴다.
  const people = district.residents.map(r => ({ resident_id: r.id, uuid: r.uuid, name: residentWho(r), home: r.home }));
  // 결과 식별자는 자치구마다 하나로 고정한다. 입지안이 바뀌어도 실내 기록(같은 식별자)이 그대로 유지된다.
  const resultId = `world:${district.id}`;
  const policies = new WeakMap();     // 하루 기록(day) → 3D용 정책 객체(객체가 같아야 3D 쪽 캐시가 유지된다)
  const results = new WeakMap();      // 설치 전 하루 기록 → 결과 객체
  let disposed = false;

  function policyFor(day) {
    let policy = policies.get(day);
    if (!policy) {
      policy = { trips: day.trips, events: day.events, stations: day.stations.map(s => ({ ...s })) };
      policies.set(day, policy);
    }
    return policy;
  }
  function resultFor(days) {
    const baseline = policyFor(days.asis), scenario = days.tobe ? policyFor(days.tobe) : baseline;
    let result = results.get(days.asis);
    if (!result || result.scenario !== scenario) {
      result = { applied_result_id: resultId, baseline, scenario, manifest: {}, world: modelWorld };
      results.set(days.asis, result);
    }
    return result;
  }

  // --- 실내 장면: 미리 계산한 기록을 3D가 준비된 뒤에 받아 붙인다 --------------------------------------
  const indoor = { state: 'idle', detail: '' };
  const setIndoorState = (state, detail = '') => { indoor.state = state; indoor.detail = detail; onIndoor?.(state, detail); };
  async function loadIndoor(asisDay) {
    if (indoor.state !== 'idle') return;
    if (!(district.summary?.optional_files ?? []).includes(INDOOR_FILE)) { setIndoorState('skipped', '이 자치구에는 실내 기록이 없습니다'); return; }
    setIndoorState('loading');
    try {
      const [record, binder, spatial] = await Promise.all([
        fetch(new URL(`${district.id}/${INDOOR_FILE}`, DISTRICT_DATA)).then(response => {
          if (!response.ok) throw new Error(`실내 기록을 받지 못했습니다(HTTP ${response.status})`);
          return response.json();
        }),
        import(new URL('../../world3d/indoor-model/spatial/bind-activity.mjs', import.meta.url).href),
        import(new URL('../../world3d/indoor-model/spatial/indoor-spatial.mjs', import.meta.url).href),
      ]);
      if (disposed) return;
      if (record.transport_result_id !== resultId) throw new Error('실내 기록이 다른 자치구의 것입니다');
      // 실내 기록은 "언제 집에 있고 언제 목적지에 있는지"가 같을 때만 맞는다. 주민 자료가 바뀌었으면 쓰지 않는다.
      if (record.base_day_signature !== daySignature(asisDay)) throw new Error('실내 기록이 지금 주민 자료와 맞지 않습니다(node scripts/build_indoor_record.mjs 로 다시 만들어야 합니다)');
      for (const space of Object.values(record.policy.spaces)) for (const fixture of space.fixtures) fixture.geometry_parts = spatial.fixtureSolids(fixture);
      const bundle = {
        schema_version: 'integrated_indoor_overlay_v1', transport_result_id: resultId, mode: record.mode,
        policies: { baseline: record.policy, scenario: record.policy },      // 설치 전·후의 머무는 시간표가 같다
        places: record.places ?? {},
      };
      world.setIndoorModel(bundle, binder.spatialEpisodeStateAt);
      setIndoorState('ready');
    } catch (error) {
      console.warn('[3D] 실내 장면 없이 진행합니다:', error);
      if (!disposed) setIndoorState('skipped', error.message);
    }
  }

  // 따라가기. 방 안에 있는 주민은 레거시의 근접 시점(방 안이 보인다)으로, 이동 중이거나 야외에 있으면 주변이 보이는 거리에서 따라간다.
  function follow(id) {
    const actor = world.actors?.find(a => a.id === id);
    if (!actor) return false;
    const view = world.presentation(actor);
    const stationary = STATIONARY.includes(actor.phase);
    if (stationary && view.indoor?.space) { world.track(id); return true; }
    const [x, z] = project(view.coordinate ?? actor.coordinate);
    const [dx, dy, dz] = stationary ? [14, 12, 20] : [9, 7, 13];
    world.controls.target.set(x, 1, z);
    world.camera.position.set(x + dx, dy, z + dz);
    world.controls.update();
    world.track(id, { keepDistance: true });
    return true;
  }

  return {
    world,
    get indoor() { return { ...indoor }; },
    /**
     * @param days {asis, tobe}  하루 기록(설치 전·후). tobe가 없으면 설치 전만 그린다.
     * @param policy 'asis' | 'tobe'
     */
    setFrame({ days, policy = 'asis', time, selected, playing = false, showRoutes = true }) {
      const result = resultFor(days);
      const showTobe = policy === 'tobe' && Boolean(days.tobe);
      const day = showTobe ? days.tobe : days.asis, active = showTobe ? result.scenario : result.baseline;
      // 대여소 자전거 수: 대여하면 줄고 반납하면 는다. 신규 대여소는 표지에 수를 적고, 기존 대여소는 거치대의 자전거로만 보여 준다.
      const inventory = stationInventory(day, time, s => (s.is_new ? NEW_STATION_BIKES : EXISTING_STATION_BIKES));
      for (const s of active.stations) s.label = s.is_new ? `신규 ${inventory[String(s.station_id)]}대` : '따릉이';
      const out = world.setFrame({
        people, policy: active, time, selected, inventory, playing, showRoutes,
        editing: false, candidates: [], modelWorld, resultSnapshot: result,
      });
      if (indoor.state === 'idle') loadIndoor(days.asis);      // 첫 프레임 뒤에 시작한다(3D가 결과 식별자를 알고 있어야 붙는다)
      return out;
    },
    view(mode, arg) {
      if (mode === 'overview') world.fit();
      else if (mode === 'neighborhood') world.clusterView();
      else if (mode === 'follow') return follow(arg ?? world.selected);
      else if (mode === 'station') return world.stationView(arg);
      else if (mode === 'place' && arg) world.goPlace(arg);
      else world.freeView();
      return true;
    },
    // 검증용: 한 주민이 지금 어떻게 그려지는지(방 안 / 야외 / 표식)
    describe(id) {
      const actor = world.actors?.find(a => a.id === id);
      if (!actor) return null;
      const view = world.presentation(actor);
      const body = world.characters?.get(id);
      return {
        id, phase: actor.phase, mode: actor.mode, label: world.displayLabel?.(actor) ?? actor.label,
        place: view.place?.status ?? null, space: view.indoor?.space?.space_id ?? null, place_kind: view.indoor?.space?.place_kind ?? null,
        open_air: Boolean(view.openAir), activity: view.indoor?.episode?.label_ko ?? null,
        body_visible: Boolean(body?.root.visible), marker: world.markerIds?.includes(id) ?? false,
      };
    },
    get cameraMode() { return world.cameraMode; },
    zoom: factor => world.zoom(factor),
    rotate: angle => world.rotate(angle),
    northUp: () => world.northUp(),
    resize: () => world.resize(),
    setQuality: key => world.setDisplayQuality?.(key),
    dispose: () => { disposed = true; world.dispose(); undress(); },
  };
}
