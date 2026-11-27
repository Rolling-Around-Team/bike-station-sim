import * as T from '../vendor/three/three.module.js';

// Small illustrative work/study props on existing modeled table surfaces.
// They do not supply collision/support geometry or feed back into the model.
export function addDeskDetails(group, fixtures, anchors, ownedMaterials) {
  const batches=new Map(),matrix=new T.Matrix4(),quaternion=new T.Quaternion();
  const colors={case:'#425654',screen:'#92aaa6',metal:'#72857d',paper:'#e5e0d0'};
  const box=(kind,x,y,z,w,h,d,yaw=0)=>{
    const rows=batches.get(kind)??[];rows.push({x,y,z,w,h,d,yaw});batches.set(kind,rows);
  };
  for(const fixture of fixtures){
    if(!/work_desk|study/.test(fixture.role)||!Number.isFinite(fixture.height_m))continue;
    const anchor=anchors.find(a=>a.fixture_id===fixture.fixture_id);
    if(!anchor?.local)continue;
    const bounds=fixture.bounds,cx=(bounds.min[0]+bounds.max[0])/2,cz=(bounds.min[1]+bounds.max[1])/2;
    const width=bounds.max[0]-bounds.min[0],depth=bounds.max[1]-bounds.min[1];
    if(width<.6||depth<.4)continue;
    let dx=cx-anchor.local[0],dz=cz-anchor.local[1];const length=Math.hypot(dx,dz);
    if(length<.01)continue;dx/=length;dz/=length;
    const yaw=Math.atan2(dx,dz),top=fixture.height_m;
    if(/study/.test(fixture.role)){
      box('paper',cx-dx*.10,top+.016,cz-dz*.10,.23,.032,.17,yaw);continue;
    }
    const mx=cx+dx*.13,mz=cz+dz*.13;
    box('metal',mx,top+.012,mz,.17,.024,.115,yaw);
    box('metal',mx,top+.115,mz,.036,.20,.028,yaw);
    box('case',mx,top+.23,mz,.34,.205,.029,yaw);
    box('screen',mx-dx*.019,top+.234,mz-dz*.019,.302,.164,.007,yaw);
    box('case',cx-dx*.16,top+.009,cz-dz*.16,.24,.018,.115,yaw);
  }
  if(!batches.size)return;
  const geometry=new T.BoxGeometry(1,1,1);
  for(const [kind,rows]of batches){
    const material=kind==='screen'?new T.MeshBasicMaterial({color:colors[kind],toneMapped:false}):new T.MeshStandardMaterial({color:colors[kind],roughness:.82});
    ownedMaterials.add(material);
    const mesh=new T.InstancedMesh(geometry,material,rows.length);
    mesh.name='Illustrative desk detail '+kind;
    mesh.userData={visualAssumption:true,source_status:'illustrative_props_on_existing_modeled_fixture',notSimulationGeometry:true};
    rows.forEach((p,i)=>{quaternion.setFromAxisAngle(new T.Vector3(0,1,0),p.yaw);matrix.compose(new T.Vector3(p.x,p.y,p.z),quaternion,new T.Vector3(p.w,p.h,p.d));mesh.setMatrixAt(i,matrix);});
    mesh.computeBoundingSphere();mesh.receiveShadow=kind!=='screen';group.add(mesh);
  }
}
