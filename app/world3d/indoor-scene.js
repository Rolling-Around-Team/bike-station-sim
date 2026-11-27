import * as T from '../vendor/three/three.module.js';
import {addDeskDetails} from './indoor-desk-details-v3.js';
import {createIndoorFinishTextures,setFloorFinishUV} from './indoor-materials-v4.js';
import {batchIndoorGeometry} from './indoor-static-batches-v3.js';
// Geometry here is a view of model bounds. It never chooses paths or positions.
export class IndoorScene {
 constructor(scene){this.scene=scene;this.group=new T.Group();this.group.name='Modeled indoor geometry';scene.add(this.group);this.key=null;this.materials=new Set();this.finishTextures=null;}
 clear(){const geometries=new Set(),materials=new Set();this.group.traverse(o=>{if(o.isInstancedMesh)o.dispose();if(o.geometry)geometries.add(o.geometry);if(o.material)materials.add(o.material)});this.group.clear();geometries.forEach(x=>x.dispose());for(const m of this.materials)materials.add(m);materials.forEach(x=>x.dispose());this.materials.clear();if(this.finishTextures)Object.values(this.finishTextures).forEach(t=>t.dispose());this.finishTextures=null;this.key=null;this.space=null;this.stairClipPlane=null;}
 show(space,floor,{cutaway=true}={}){const key=space?`${space.space_id}:${floor}:${cutaway}`:null;if(key===this.key&&space===this.space)return;if(!space){this.clear();return;}this.clear();this.key=key;this.space=space;const origin=space.geometry_origin_world??space.origin_world;this.group.position.set(origin[0],floor*space.floor_height_m,origin[2]);this.group.rotation.y=-space.heading;
  const mat=color=>{const m=new T.MeshStandardMaterial({color,roughness:.9});this.materials.add(m);return m;};const isHome=space.place_kind==='home';this.finishTextures=createIndoorFinishTextures();const floorMat=mat(isHome?'#c3a27d':'#c8ccbc'),wallMat=mat('#eee8d9'),wood=mat('#a58059'),mint=mat('#90aaa0'),fabric=mat('#52766b'),white=mat('#f4ecd8');floorMat.map=isHome?this.finishTextures.wood:this.finishTextures.tile;wood.map=this.finishTextures.wood;wood.roughness=.72;white.roughness=.97;wallMat.roughness=.93;
  const box=(bounds,height,material,y=height/2,name='')=>{const w=bounds.max[0]-bounds.min[0],d=bounds.max[1]-bounds.min[1];if(w<=0||d<=0||height<=0)return null;const mesh=new T.Mesh(new T.BoxGeometry(w,height,d),material);mesh.position.set((bounds.min[0]+bounds.max[0])/2,y,(bounds.min[1]+bounds.max[1])/2);mesh.name=name;mesh.receiveShadow=true;this.group.add(mesh);return mesh;};
  const floorMesh=box({min:[-space.width_m/2,-space.depth_m/2],max:[space.width_m/2,space.depth_m/2]},.025,floorMat,-.0125,'Modeled suite and circulation floor');if(floorMesh)setFloorFinishUV(floorMesh.geometry,isHome);
  for(const wall of space.walls.filter(r=>r.floor===floor))box(wall.bounds??wall,cutaway?Math.min(.65,wall.height_m):wall.height_m,wallMat,undefined,'Modeled wall '+(wall.wall_id??''));
  for(const fixture of space.fixtures.filter(r=>r.floor===floor)){
   if(!fixture.geometry_parts)throw Error('Missing authoritative fixture geometry: '+fixture.fixture_id);
   for(const part of fixture.geometry_parts){if(part.shape!=='box')throw Error('Unsupported modeled fixture primitive');const [x,y,z]=part.center_local_xyz,[w,h,d]=part.size_xyz;const color=part.part_id.endsWith(':mattress')?white:part.part_id.endsWith(':seat')?fabric:/wash/.test(fixture.role)?mint:wood;box({min:[x-w/2,z-d/2],max:[x+w/2,z+d/2]},h,color,y,part.part_id);}
  }
  addDeskDetails(this.group,space.fixtures.filter(f=>f.floor===floor),space.anchors.filter(a=>a.floor===floor),this.materials);
  // Only the display support is clipped. Portal endpoints and sampled feet stay authoritative.
  this.stairClipPlane=cutaway?new T.Plane(new T.Vector3(0,-1,0),floor*space.floor_height_m+.65):null;let stairMaterial=null;
  const cs=Math.cos(space.heading),sn=Math.sin(space.heading),local=p=>new T.Vector3((p[0]-origin[0])*cs+(p[2]-origin[2])*sn,p[1]-floor*space.floor_height_m,-(p[0]-origin[0])*sn+(p[2]-origin[2])*cs);
  for(const portal of space.portals.filter(p=>p.kind==='stairs'&&(p.from_floor===floor||p.to_floor===floor))){const a=local(portal.points[0]),b=local(portal.points.at(-1)),direction=b.clone().sub(a),length=direction.length();if(!length)continue;if(!stairMaterial){stairMaterial=mat('#789b8e');if(this.stairClipPlane)stairMaterial.clippingPlanes=[this.stairClipPlane];}const mesh=new T.Mesh(new T.BoxGeometry(portal.width_m??.9,.08,length),stairMaterial);mesh.quaternion.setFromUnitVectors(new T.Vector3(0,0,1),direction.normalize());mesh.position.copy(a).add(b).multiplyScalar(.5).add(new T.Vector3(0,-.04,0).applyQuaternion(mesh.quaternion));mesh.name='Modeled continuous stair-flight support '+portal.portal_id;this.group.add(mesh);}
  this.batchReport=batchIndoorGeometry(this.group);
  this.group.userData={static_batching:this.batchReport,space_id:space.space_id,floor,source_status:'synthetic_geometry_from_computed_model',decorative_details:'illustrative_work_study_props_not_simulation_geometry'};
 }
 setSupportHeight(worldHeight){if(this.stairClipPlane&&Number.isFinite(worldHeight))this.stairClipPlane.constant=Math.max(this.group.position.y+.65,worldHeight+.12);}
 setVisible(visible){this.group.visible=visible;}
 dispose(){this.clear();this.group.removeFromParent();}
}
