import * as T from '../vendor/three/three.module.js';
import {mergeGeometries} from '../vendor/three/BufferGeometryUtils.js';

// Bake each existing fixture's local transform, without changing its shape or
// placement, and merge only static meshes sharing the same material. Animated
// residents and instanced decorative details remain separate.
export function batchIndoorGeometry(group) {
  const materials=new Map();let sourceMeshes=0,triangles=0;
  for(const mesh of [...group.children]){
    if(!mesh.isMesh||mesh.isInstancedMesh||Array.isArray(mesh.material))continue;
    mesh.updateMatrix();
    const state={castShadow:mesh.castShadow,receiveShadow:mesh.receiveShadow,renderOrder:mesh.renderOrder,visible:mesh.visible,layerMask:mesh.layers.mask},key=mesh.material.uuid+'|'+JSON.stringify(state);
    const entry=materials.get(key)??{material:mesh.material,state,sources:[],geometries:[],parts:[],vertices:0,indices:0};
    const geometry=mesh.geometry.clone().applyMatrix4(mesh.matrix),vertices=geometry.attributes.position.count,indices=geometry.index?.count??vertices;
    entry.parts.push({name:mesh.name,vertex_start:entry.vertices,vertex_count:vertices,index_start:entry.indices,index_count:indices,source_center:mesh.position.toArray(),source_matrix:mesh.matrix.toArray()});
    entry.vertices+=vertices;entry.indices+=indices;entry.sources.push(mesh);entry.geometries.push(geometry);materials.set(key,entry);
    sourceMeshes++;triangles+=indices/3;
  }
  let batches=0;
  for(const entry of materials.values()){
    const {material,state}=entry;
    const geometry=mergeGeometries(entry.geometries,false);
    if(!geometry){entry.geometries.forEach(g=>g.dispose());continue;}
    geometry.computeBoundingBox();geometry.computeBoundingSphere();
    const mesh=new T.Mesh(geometry,material);
    mesh.name='Modeled static interior batch '+batches;
    Object.assign(mesh,{castShadow:state.castShadow,receiveShadow:state.receiveShadow,renderOrder:state.renderOrder,visible:state.visible});mesh.layers.mask=state.layerMask;mesh.userData={source_status:'exact_existing_modeled_fixture_geometry',parts:entry.parts};
    group.add(mesh);
    const originals=new Set(entry.sources.map(m=>m.geometry));
    entry.sources.forEach(m=>group.remove(m));originals.forEach(g=>g.dispose());entry.geometries.forEach(g=>g.dispose());batches++;
  }
  return {source_meshes:sourceMeshes,render_batches:batches,triangles,basis:'existing_fixture_shapes_and_local_transforms_preserved'};
}

// Keep source fixture identity recoverable from a merged geometry ray hit.
// The current app does not select furniture, but batching must not lose it.
export function indoorPartFromHit(hit){
 if(!Number.isInteger(hit?.faceIndex))return null;
 const offset=hit.faceIndex*3;
 return hit.object?.userData.parts?.find(p=>offset>=p.index_start&&offset<p.index_start+p.index_count)??null;
}
