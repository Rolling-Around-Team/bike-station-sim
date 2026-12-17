// 3D 주민의 겉모습. 동작의 기준(걷기·앉기·자전거)은 app/world3d의 원래 인물이 그대로 계산하고,
// 여기서는 그 인물을 화면에서 숨긴 뒤 같은 자리에 작은 캐릭터를 세워 자세를 따라 하게 한다.
// 보기 좋게 꾸민 것일 뿐이며 이동 계산에는 쓰지 않는다. 캐릭터: Quaternius, Ultimate Animated Character Pack (CC0)
import * as T from '../../vendor/three/three.module.js';
import { GLTFLoader } from '../../vendor/three/GLTFLoader.js';
import { clone as cloneSkeleton } from '../../vendor/three/SkeletonUtils.js';

const PEOPLE = new URL('../../assets/characters/people/', import.meta.url);
const MEN = ['casual_male', 'casual2_male', 'casual3_male', 'worker_male'];
const WOMEN = ['casual_female', 'casual2_female', 'casual3_female', 'worker_female'];
const BALD = 'casual_bald';
const HAIR_FROM = { casual2_male: 'casual_male', worker_male: 'casual3_male', worker_female: 'casual_female' };   // 모자를 벗겨 머리가 빈 캐릭터는 다른 캐릭터의 머리를 쓴다

const SKIN = ['#ffdfc8', '#ffdfc8', '#f2c09a', '#f2c09a', '#cf9468'];
const SHIRT = ['#f4efe4', '#7cc9a8', '#2f8f6b', '#86bdea', '#3d6bb0', '#f08d70', '#f2c657', '#b3a0e0', '#f0a9b4'];
const PANTS = ['#4d71a3', '#33466b', '#c2ae8c', '#4b5059', '#7d6650'];
const HAIR = ['#2b2523', '#2b2523', '#3d2f28', '#54392b', '#6d4a34'];
const HAIR_SENIOR = ['#9a958d', '#c2bdb3', '#6b6661', '#3a3431'];
const SHOES = ['#f7f5ef', '#34383d', '#8a6a50', '#d9573f'];
const HELMET = ['#ffffff', '#1f9a6c', '#f2c657', '#5aa9e6'];
const FACE = '#2c211d';

const TALL = 1.58;                 // 캐릭터의 기본 키(m)
const MODEL_TALL = 3.13, BASE_TALL = 1.6955;
const BIKE = .8, SADDLE = .74;    // 다리가 짧아 자전거와 안장을 낮춘다
const SHOE_LINE = .2;              // 이 높이 아래의 발을 신발 색으로 칠한다(모델 좌표)
const RIDING = new Set(['ride', 'mount', 'dismount']);

function hash(text, salt) {
  let h = 2166136261;
  for (const c of `${salt}|${text}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h ^= h >>> 15; h = Math.imul(h, 2246822519); h ^= h >>> 13;
  return h >>> 0;
}
const pick = (list, key, salt) => list[hash(key, salt) % list.length];
const V = (x, y, z) => new T.Vector3(x, y, z);

/** 주민마다 늘 같은 모습을 정한다. 성별만 화면의 주민 정보와 맞추고, 피부색·옷·머리는 고르게 섞는다. */
function lookOf(resident) {
  const key = resident.uuid ?? resident.id, senior = /^[67]/.test(resident.age_band ?? '');
  const female = resident.sex === '여성';
  const model = female ? pick(WOMEN, key, 'model') : senior && hash(key, 'bald') % 4 === 0 ? BALD : pick(MEN, key, 'model');
  return {
    model,
    Skin: pick(SKIN, key, 'skin'), Shirt: pick(SHIRT, key, 'shirt'), Pants: pick(PANTS, key, 'pants'), Vest: pick(['#8a5f43', '#4d71a3', '#5d6b57'], key, 'vest'),
    Hair: pick(senior ? HAIR_SENIOR : HAIR, key, 'hair'), Shoes: pick(SHOES, key, 'shoes'), Belt: '#4a372b', Face: FACE, helmet: pick(HELMET, key, 'helmet'),
  };
}

/** 피부 메시에서 발 부분의 삼각형을 뒤로 모아, 신발 색을 따로 칠할 수 있게 둘로 나눈다 */
function splitShoes(geometry) {
  const p = geometry.attributes.position, index = geometry.index, skin = [], shoes = [];
  for (let i = 0; i < index.count; i += 3) {
    const t = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    ((p.getY(t[0]) + p.getY(t[1]) + p.getY(t[2])) / 3 < SHOE_LINE ? shoes : skin).push(...t);
  }
  geometry.setIndex([...skin, ...shoes]); geometry.clearGroups();
  geometry.addGroup(0, skin.length, 0); geometry.addGroup(skin.length, shoes.length, 1);
}

/** 헬멧: 머리를 덮는 껍질과 테두리. 모델의 기본 자세 좌표로 만든다 */
function helmetParts() {
  const centre = V(0, 2.74, .06), rows = 14, cols = 48;
  const rim = a => .02 + .2 * Math.max(0, Math.cos(a));          // 앞은 이마가 보이게 조금 높다
  const surface = (from, to, grow) => {
    const position = [], index = [];
    for (let i = 0; i <= rows; i++) for (let j = 0; j <= cols; j++) {
      const a = j / cols * Math.PI * 2, e = T.MathUtils.lerp(from(a), to(a), i / rows);
      const groove = 1 - .03 * Math.max(0, Math.cos(a * 6)) * T.MathUtils.smoothstep(e, .4, .7) * (1 - T.MathUtils.smoothstep(e, 1.2, 1.45));
      const k = grow * groove;
      position.push(centre.x + Math.sin(a) * Math.cos(e) * .68 * k, centre.y + Math.sin(e) * .74 * k, centre.z + Math.cos(a) * Math.cos(e) * .86 * k);
    }
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) { const a = i * (cols + 1) + j, b = a + cols + 1; index.push(a, a + 1, b, a + 1, b + 1, b); }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(position, 3)); g.setIndex(index); g.computeVertexNormals();
    return g;
  };
  return { shell: surface(rim, () => Math.PI / 2, 1), band: surface(a => rim(a) - .03, a => rim(a) + .09, 1.015) };
}

/** 새 캐릭터 파일을 받아, 이후 만들어지는 인물에 입힌다. @returns 정리 함수 */
export async function dressResidents(world, residents) {
  const names = [...MEN, BALD, ...WOMEN], loader = new GLTFLoader();
  const loaded = new Map(await Promise.all(names.map(async n => [n, await loader.loadAsync(new URL(`${n}.glb`, PEOPLE).href)])));
  for (const g of loaded.values()) g.scene.traverse(o => { if (o.isMesh && o.material.name === 'Skin') splitShoes(o.geometry); });
  const clips = new Map(loaded.get('casual_male').animations.map(c => [c.name, { duration: c.duration, tracks: c.tracks.map(t => { const [bone, property] = t.name.split('.'); return { bone, property, at: t.createInterpolant() }; }) }]));
  const looks = new Map(residents.map(r => [r.id, lookOf(r)]));
  const helmet = helmetParts(), paints = new Map(), dressed = new Set();
  const paint = (color, roughness = .85) => {
    const key = color + roughness;
    if (!paints.has(key)) paints.set(key, new T.MeshStandardMaterial({ color, roughness, metalness: 0, side: T.DoubleSide }));
    return paints.get(key);
  };
  const hairOf = name => { let hair = null; loaded.get(name).scene.traverse(o => { if (o.isSkinnedMesh && o.material.name === 'Hair') hair = o; }); return hair; };

  function build(c, look) {
    const body = cloneSkeleton(loaded.get(look.model).scene), group = new T.Group(), bones = new Map(), rest = new Map(), borrowed = HAIR_FROM[look.model];
    let skeleton = null;
    const meshes = [];
    body.traverse(o => { if (o.isBone) { bones.set(o.name, o); rest.set(o.name, [o.position.clone(), o.quaternion.clone(), o.scale.clone()]); } if (o.isSkinnedMesh) { meshes.push(o); skeleton ??= o.skeleton; } });
    for (const m of meshes) {
      const name = m.material.name;
      m.material = name === 'Skin' ? [paint(look.Skin), paint(look.Shoes)] : paint(look[name] ?? '#888888');
      m.frustumCulled = false; m.receiveShadow = true;
      if (name === 'Hair') m.visible = !borrowed;
    }
    if (borrowed) {
      const m = new T.SkinnedMesh(hairOf(borrowed).geometry, paint(look.Hair));
      m.frustumCulled = false; meshes[0].parent.add(m); m.bind(skeleton, meshes[0].bindMatrix);
    }
    const head = bones.get('Head'), inverse = skeleton.boneInverses[skeleton.bones.indexOf(head)];
    const gear = [[helmet.shell, paint(look.helmet, .45)], [helmet.band, paint('#39424a', .7)]].map(([g, m]) => { const o = new T.Mesh(g, m); o.matrixAutoUpdate = false; o.matrix.copy(inverse); o.visible = false; head.add(o); return o; });
    group.name = 'resident-look'; group.add(body); c.root.add(group);
    // 원래 인물은 자세 계산에만 쓰고 그리지 않는다
    c.model.traverse(o => { if (o.isMesh) o.layers.disableAll(); });
    const bindAt = name => new T.Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(bones.get(name))].clone().invert());
    const shin = bindAt('LowerLegL').distanceTo(bindAt('FootL'));
    return { c, group, bones, rest, gear, shin, scale: TALL * ((c.profile.visual?.height_m ?? BASE_TALL) / BASE_TALL) / MODEL_TALL, walked: 0, seconds: 0 };
  }

  // --- 자세 ------------------------------------------------------------------------------------------
  const a = V(), b = V(), t = V(), q1 = new T.Quaternion(), q2 = new T.Quaternion();
  const at = (p, name) => p.bones.get(name).getWorldPosition(V());
  function turn(bone, from, to) {      // 뼈를 from 방향에서 to 방향으로 돌린다(세계 좌표)
    q1.setFromUnitVectors(from.normalize(), to.normalize()).multiply(bone.getWorldQuaternion(q2));
    bone.quaternion.copy(bone.parent.getWorldQuaternion(q2).invert().multiply(q1)); bone.updateWorldMatrix(false, true);
  }
  /** 두 마디(팔·다리)의 끝을 target에 놓는다. 닿지 않으면 그쪽으로 곧게 편다 */
  function reach(p, upper, lower, target, pole, end, length, again = false) {
    const u = p.bones.get(upper), l = p.bones.get(lower);
    u.getWorldPosition(a); l.getWorldPosition(b);
    const l1 = a.distanceTo(b), tip = () => (end ? at(p, end) : l.localToWorld(V(0, p.shin, 0))), l2 = end ? b.distanceTo(tip()) : length;
    // 조금 모자라면 팔다리를 늘여 손잡이와 페달에 닿게 한다
    const stretch = Math.min(1.45, a.distanceTo(target) / ((l1 + l2) * .97));
    if (stretch > 1 && !again) {
      l.position.multiplyScalar(stretch);
      if (end) p.bones.get(end).position.multiplyScalar(stretch); else l.scale.y *= stretch;
      u.updateWorldMatrix(false, true);
      reach(p, upper, lower, target, pole, end, length * stretch, true); return;
    }
    const way = t.copy(target).sub(a), d = Math.min(Math.max(way.length(), Math.abs(l1 - l2) + 1e-3), l1 + l2 - 1e-3), axis = way.clone().normalize();
    const side = pole.clone().sub(a); side.addScaledVector(axis, -side.dot(axis)).normalize();
    const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d), knee = a.clone().addScaledVector(axis, along).addScaledVector(side, Math.sqrt(Math.max(0, l1 * l1 - along * along)));
    turn(u, b.clone().sub(a), knee.clone().sub(a));
    const joint = l.getWorldPosition(V()); turn(l, tip().sub(joint), target.clone().sub(joint));
  }
  function play(p, name, time) {
    for (const [n, bone] of p.bones) { const r = p.rest.get(n); bone.position.copy(r[0]); bone.quaternion.copy(r[1]); bone.scale.copy(r[2]); }
    const clip = clips.get(name), x = ((time % clip.duration) + clip.duration) % clip.duration;
    for (const k of clip.tracks) { const bone = p.bones.get(k.bone); if (bone) bone[k.property].fromArray(k.at.evaluate(x)); }
  }
  function placeHips(p, local) {       // 엉덩이를 인물 좌표의 한 자리에 놓는다
    const now = p.c.root.worldToLocal(at(p, 'Hips'));
    p.group.position.add(local.clone().sub(now)); p.group.updateWorldMatrix(false, true);
  }
  const lean = (p, name, angle) => { const bone = p.bones.get(name), axis = V(1, 0, 0).applyQuaternion(p.c.root.getWorldQuaternion(q2)); q1.setFromAxisAngle(axis, angle).multiply(bone.getWorldQuaternion(new T.Quaternion())); bone.quaternion.copy(bone.parent.getWorldQuaternion(q2).invert().multiply(q1)); bone.updateWorldMatrix(false, true); };
  function foot(p, side, local, pole) {
    const { c } = p, target = c.root.localToWorld(local.clone());
    reach(p, `UpperLeg${side}`, `LowerLeg${side}`, target, c.root.localToWorld(pole.clone()), null, p.shin * p.scale);
    const bone = p.bones.get(`Foot${side}`); bone.position.copy(bone.parent.worldToLocal(p.bones.get(`LowerLeg${side}`).localToWorld(V(0, p.shin, 0)))); bone.updateWorldMatrix(false, true);
  }
  function hand(p, side, local) {
    const { c } = p, s = side === 'L' ? 1 : -1;
    reach(p, `UpperArm${side}`, `LowerArm${side}`, c.root.localToWorld(local.clone()), c.root.localToWorld(V(s * .9, .2, -.2)), `Fist${side}`);
  }

  function follow(p) {
    const { c, group, scale } = p, kind = c.kind ?? 'idle', indoor = kind.startsWith('indoor_') ? kind.slice(7) : '';
    group.visible = c.model.visible;
    const riding = kind === 'ride' || ((kind === 'mount' || kind === 'dismount') && p.mount > .8);
    c.bike.scale.setScalar(BIKE);
    if (c.bike.visible) {
      const u = c.bike.userData; u.seat.position.y = SADDLE - .03; u.seatpost.visible = false;
      if (!riding) c.bike.position.x = .46;
    }
    const helmetOn = RIDING.has(kind);
    for (const m of p.gear) m.visible = helmetOn;
    if (!group.visible) return;
    group.scale.setScalar(scale); group.position.set(0, 0, 0); group.quaternion.identity();
    const walking = kind === 'walk' || kind === 'push' || kind === 'enter' || indoor === 'walk';
    play(p, walking ? 'Walk' : 'Idle', walking ? p.walked / (2.18 * scale) * clips.get('Walk').duration : p.seconds);
    c.root.updateWorldMatrix(true, true);
    const pelvis = c.root.worldToLocal(c.bone('pelvis').getWorldPosition(V()));
    if (riding) {
      const bike = c.bike.position, u = c.bike.userData;
      placeHips(p, V(bike.x, SADDLE * BIKE + .2 * scale, -.2 * BIKE));
      lean(p, 'Abdomen', .3); lean(p, 'Head', -.22);
      for (const [side, i] of [['L', 1], ['R', 0]]) { const pedal = c.root.worldToLocal(u.pedals[i].getWorldPosition(V())); foot(p, side, pedal.add(V(0, .035, 0)), V(pedal.x, 1, 1.4)); }
      hand(p, 'L', u.grips[0].clone().multiplyScalar(BIKE).add(bike)); hand(p, 'R', u.grips[1].clone().multiplyScalar(BIKE).add(bike));
    } else if (indoor === 'lying') {
      group.quaternion.copy(c.model.quaternion); group.updateWorldMatrix(false, true);
      placeHips(p, pelvis.add(V(0, .1, 0)));
    } else if (kind === 'seated' || indoor === 'seated' || indoor === 'long_sit') {
      placeHips(p, pelvis.clone().add(V(0, .01, 0)));
      const flat = indoor === 'long_sit', drop = Math.min(pelvis.y - .06, .3);
      for (const [side, s] of [['L', 1], ['R', -1]]) foot(p, side, pelvis.clone().add(flat ? V(s * .13, -.04, .45) : V(s * .13, -drop, .24)), pelvis.clone().add(V(s * .13, .6, .8)));
    } else {
      group.position.set(pelvis.x, 0, pelvis.z); group.updateWorldMatrix(false, true);
      if ((kind === 'push' || kind === 'hold' || RIDING.has(kind)) && c.bike.visible) hand(p, 'L', c.bike.userData.grips[1].clone().multiplyScalar(BIKE).add(c.bike.position));
    }
    // 실내에서 손을 앞으로 내미는 동작(컴퓨터, 요리 등)은 원래 인물의 손 위치를 따라간다
    if (indoor && indoor !== 'lying' && indoor !== 'walk') for (const [side, name] of [['L', 'hand_l'], ['R', 'hand_r']]) {
      const h = c.root.worldToLocal(c.bone(name).getWorldPosition(V()));
      if (h.z - pelvis.z > .2) hand(p, side, h);
    }
    group.updateMatrixWorld(true);       // 스킨 메시의 기준 행렬까지 함께 갱신한다
  }

  const create = world.assets.create.bind(world.assets);
  world.assets.create = profile => {
    const c = create(profile), look = looks.get(profile.resident_id);
    if (!look) return c;
    const p = build(c, look), setPose = c.setPose.bind(c), dispose = c.dispose.bind(c);
    dressed.add(p);
    c.setPose = (kind, seconds, options = {}) => {
      const out = setPose(kind, seconds, options);
      p.seconds = Number.isFinite(seconds) ? seconds : 0; p.mount = options.mount ?? 1;
      p.walked = Number.isFinite(options.distance_m) ? options.distance_m : p.seconds * (options.speed ?? 1.25);
      return out;
    };
    c.dispose = () => { dressed.delete(p); p.group.traverse(o => o.skeleton?.dispose()); p.group.removeFromParent(); dispose(); };
    return c;
  };
  // 그리기 바로 앞에서 자세를 맞춘다(실내 자세는 여러 단계를 거쳐 정해지므로 마지막 모습을 봐야 한다)
  const before = world.scene.onBeforeRender;
  world.scene.onBeforeRender = (...args) => { before.apply(world.scene, args); for (const p of dressed) if (p.c.root.visible && !p.c.disposed) follow(p); };

  return () => {
    for (const g of loaded.values()) g.scene.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
    for (const m of paints.values()) m.dispose();
    helmet.shell.dispose(); helmet.band.dispose();
  };
}
