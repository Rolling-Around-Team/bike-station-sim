import * as T from '../vendor/three/three.module.js';

// Restore only the active source footprint as a visual support surface. This
// is not a room layout. Source positions are copied verbatim, never modified.
// Reverse only the display triangle winding so its +Y normals face the sky.
// A display-only -12mm offset plus positive depth bias keeps it below modeled
// floors at y=0 and above the unrelated support ground at y=-20mm.
export function createCutawayFootprint(source,map=null){
 const p=source.attributes.position,n=source.attributes.normal,indices=[];
 for(let i=0;i<p.count;i+=3)if([i,i+1,i+2].every(j=>n.getY(j)<-.99&&Math.abs(p.getY(j))<1e-5))indices.push(i,i+2,i+1);
 if(!indices.length)return null;
 const positions=new Float32Array(indices.length*3),normals=new Float32Array(indices.length*3),uv=new Float32Array(indices.length*2);
 indices.forEach((j,i)=>{positions.set([p.getX(j),p.getY(j),p.getZ(j)],i*3);normals.set([0,1,0],i*3);uv.set([p.getX(j)/3,p.getZ(j)/3],i*2);});
 const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.BufferAttribute(positions,3));geometry.setAttribute('normal',new T.BufferAttribute(normals,3));geometry.setAttribute('uv',new T.BufferAttribute(uv,2));geometry.computeBoundingBox();geometry.computeBoundingSphere();
 const material=new T.MeshStandardMaterial({color:'#a6b1ae',roughness:.94,map,side:T.DoubleSide,polygonOffset:true,polygonOffsetFactor:0,polygonOffsetUnits:2});
 const mesh=new T.Mesh(geometry,material);mesh.position.y=-.012;mesh.receiveShadow=true;mesh.name='Active source footprint mineral base; illustrative finish only';
 mesh.userData={source_status:'display_only_existing_source_bottom_cap',sourceTriangles:indices.length/3,displayVerticalOffsetM:-.012,modeledFloorUnchanged:true,notObservedInterior:true};
 return mesh;
}
export function disposeCutawayFootprint(city){if(!city.cutawayFootprint)return;city.cutawayFootprint.removeFromParent();city.cutawayFootprint.geometry.dispose();city.cutawayFootprint.material.dispose();city.cutawayFootprint=null;}
