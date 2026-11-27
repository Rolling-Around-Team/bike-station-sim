// Read-only observation framing in projected metres. No resident, building,
// route, or simulation coordinate is moved to make a more convenient picture.
const TAU = Math.PI * 2;

export function buildingBlocksSegment(camera, target, building) {
  const [cx, cy, cz] = camera, [tx, ty, tz] = target;
  const dx = tx - cx, dz = tz - cz;
  const cross = (ax, az, bx, bz) => ax * bz - az * bx;
  const ring = building.coords;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const ex = b[0] - a[0], ez = b[1] - a[1];
    const denominator = cross(dx, dz, ex, ez);
    if (Math.abs(denominator) < 1e-9) continue;
    const ax = a[0] - cx, az = a[1] - cz;
    const t = cross(ax, az, ex, ez) / denominator;
    const u = cross(ax, az, dx, dz) / denominator;
    const y = cy + (ty - cy) * t;
    if (t > .001 && t < .999 && u >= 0 && u <= 1 && y >= 0 && y <= building.height) return true;
  }
  return false;
}

export function frameObservedCluster(cluster, aspect = 1, buildings = [], points = []) {
  const verticalFov = 42 * Math.PI / 180;
  const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * Math.max(.2, aspect));
  const distance = Math.max(155, (cluster.spread + 30) / Math.sin(Math.min(verticalFov, horizontalFov) / 2) * 1.12);
  const [x, z] = cluster.center;
  const nearby = buildings.filter(b => Math.hypot(b.center[0] - x, b.center[1] - z) < Math.max(180, cluster.spread + 100));
  const tallest = Math.max(0, ...nearby.map(b => b.height));
  const elevation = Math.max(distance * .84, tallest + 36);
  const horizontal = distance * .54;
  const target = [x, 1, z];
  const subjects = points.length ? points : [target];
  let best = null;
  // Eight deterministic angles. Prefer visible observed people; tie-breaking
  // keeps the default south-east orientation stable between equal candidates.
  for (let i = 0; i < 8; i++) {
    const angle = Math.PI / 8 + i * TAU / 8;
    const position = [x + Math.sin(angle) * horizontal, 1 + elevation, z + Math.cos(angle) * horizontal];
    const blocked = subjects.filter(point => nearby.some(b => buildingBlocksSegment(position, point, b))).length;
    const candidate = {position, target, blocked, angleIndex: i};
    if (!best || candidate.blocked < best.blocked) best = candidate;
  }
  return {...best, neighborhoodRoofHeight: tallest, subjectCount: subjects.length, minimumRoofClearance: 36};
}

export function frameDistrictBounds(bounds, aspect = 1) {
  const min = bounds.min, max = bounds.max;
  const target = [(min[0] + max[0]) / 2, 0, (min[1] + max[1]) / 2];
  // North-up, tilted enough to retain building height while preserving the
  // district's plan. Fit all source boundary corners inside both frustum axes.
  const norm = Math.hypot(1, .52), dy = 1 / norm, dz = .52 / norm;
  const tanV = Math.tan(42 * Math.PI / 360), tanH = tanV * Math.max(.2, aspect);
  let distance = 1;
  for (const x of [min[0], max[0]]) for (const z of [min[1], max[1]]) for (const y of [0, 200]) {
    const px = x - target[0], pz = z - target[2];
    const depth = y * dy + pz * dz, up = y * dz - pz * dy;
    distance = Math.max(distance, depth + Math.abs(px) / tanH, depth + Math.abs(up) / tanV);
  }
  distance *= 1.1;
  return {target, position: [target[0], distance * dy, target[2] + distance * dz], distance};
}

export function livingFacilityClusters(actors, presentation, project) {
  const groups=new Map();
  for(const actor of actors){
    const view=presentation(actor),indoor=view.indoor,space=indoor?.space;
    if(!space||view.place?.status!=='assigned')continue;
    const key=space.space_id+':'+indoor.floor;
    const group=groups.get(key)??{kind:'facility',key,space,floor:indoor.floor,buildingId:space.building_id,ids:[],points:[]};
    const[x,z]=project(view.coordinate);
    group.ids.push(actor.id);group.points.push([x,(view.worldPosition?.[1]??0)+1.2,z]);groups.set(key,group);
  }
  return [...groups.values()].filter(g=>g.ids.length>=3).map(g=>{
    const center=[0,0];for(const p of g.points){center[0]+=p[0]/g.points.length;center[1]+=p[2]/g.points.length;}
    return {...g,center,spread:Math.max(8,...g.points.map(p=>Math.hypot(p[0]-center[0],p[2]-center[1])))};
  }).sort((a,b)=>b.ids.length-a.ids.length||a.key.localeCompare(b.key));
}

export function frameLivingFacility(cluster,aspect=1,buildings=[]) {
  // Fit recorded members, rather than a padded radius with a 38 m floor.
  // Keep head/feet and toolbar clearance, without moving any resident or room.
  const tanV=Math.tan(42*Math.PI/360)*.72,tanH=Math.tan(42*Math.PI/360)*Math.max(.2,aspect)*.83;
  const points=cluster.points?.length?cluster.points:[[cluster.center[0],cluster.floor*(cluster.space.floor_height_m??3)+1.2,cluster.center[1]]];
  const x=(Math.min(...points.map(p=>p[0]))+Math.max(...points.map(p=>p[0])))/2;
  const z=(Math.min(...points.map(p=>p[2]))+Math.max(...points.map(p=>p[2])))/2;
  const y=(Math.min(...points.map(p=>p[1]))+Math.max(...points.map(p=>p[1])))/2;
  const nearby=buildings.filter(b=>b.id!==cluster.buildingId&&Math.hypot(b.center[0]-x,b.center[1]-z)<180);
  let best;
  for(let i=0;i<8;i++){
    const angle=Math.PI/4+i*Math.PI/4,dy=.72,horizontal=Math.sqrt(1-dy*dy),dx=Math.sin(angle)*horizontal,dz=Math.cos(angle)*horizontal;
    let distance=12;
    for(const point of points)for(const ox of [-.7,.7])for(const oy of [-1.3,1])for(const oz of [-.7,.7]){
      const px=point[0]+ox-x,py=point[1]+oy-y,pz=point[2]+oz-z;
      const depth=px*dx+py*dy+pz*dz;
      const right=px*Math.cos(angle)-pz*Math.sin(angle);
      const up=-px*Math.sin(angle)*dy+py*horizontal-pz*Math.cos(angle)*dy;
      distance=Math.max(distance,depth+Math.abs(right)/tanH,depth+Math.abs(up)/tanV);
    }
    const position=[x+dx*distance,y+dy*distance,z+dz*distance];
    const blockers=new Set(nearby.filter(b=>points.some(p=>buildingBlocksSegment(position,p,b))).map(b=>b.id));
    if(!best||blockers.size<best.blockers)best={position,target:[x,y,z],blockers:blockers.size,angleIndex:i};
  }
  return {...best,subjectCount:cluster.ids.length,blocked:best.blockers,neighborhoodRoofHeight:null,cutaway:true};
}
