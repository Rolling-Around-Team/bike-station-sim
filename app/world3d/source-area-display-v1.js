import * as T from '../vendor/three/three.module.js';
const kinds={campus:{color:'#b6ad96',y:-.016},pitch:{color:'#9d9981',y:-.012},playground:{color:'#ae9684',y:-.008}};
const ringsOf=f=>f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.type==='MultiPolygon'?f.geometry.coordinates:[];
function illustrativeBumpTexture(){
 const size=128,pixels=new Uint8Array(size*size*4),hash=(x,y)=>(((Math.imul(x,374761393)^Math.imul(y,668265263))>>>0)%101)/100;
 const noise=(x,y,cell)=>{const ix=Math.floor(x/cell),iy=Math.floor(y/cell),count=size/cell,sx=(x/cell)%1,sy=(y/cell)%1,u=sx*sx*(3-2*sx),v=sy*sy*(3-2*sy),a=hash(ix%count,iy%count),b=hash((ix+1)%count,iy%count),c=hash(ix%count,(iy+1)%count),d=hash((ix+1)%count,(iy+1)%count);return (a*(1-u)+b*u)*(1-v)+(c*(1-u)+d*u)*v;};
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){const value=Math.round(128+36*(noise(x,y,16)-.5)+18*(noise(x,y,4)-.5));pixels.set([value,value,value,255],(y*size+x)*4);}
 const texture=new T.DataTexture(pixels,size,size,T.RGBAFormat);texture.wrapS=texture.wrapT=T.RepeatWrapping;texture.magFilter=T.LinearFilter;texture.minFilter=T.LinearMipmapLinearFilter;texture.generateMipmaps=true;texture.needsUpdate=true;texture.name='Illustrative microrelief only; surface material unobserved';return texture;
}
export class SourceAreaDisplay {
 constructor(scene,data,{project,texture=null}={}){
  if(data?.schema!=='source_area_display_v1'||data.display_only!==true||typeof project!=='function')throw Error('Verified campus display data required');
  this.scene=scene;this.data=data;this.group=new T.Group();this.group.name='Display-only sourced school/pitch/playground areas, materials unknown';this.group.userData.provenance=data.provenance;this.group.userData.engineConnected=false;this.disposed=false;this.enabled=false;this.geometries=[];this.materials=[];this.records=[];this.bumpTexture=illustrativeBumpTexture();
  try{for(const [kind,style]of Object.entries(kinds)){
   const positions=[],uv=[];for(const feature of data.features.filter(f=>f.properties.category===kind))for(const rings of ringsOf(feature)){
    const shape=new T.Shape(rings[0].map(p=>{const[x,z]=project(p);return new T.Vector2(x,-z)}));for(const ring of rings.slice(1))shape.holes.push(new T.Path(ring.map(p=>{const[x,z]=project(p);return new T.Vector2(x,-z)})));
    const g=new T.ShapeGeometry(shape,1);g.rotateX(-Math.PI/2);const p=g.attributes.position,index=g.index,start=positions.length/3;for(let i=0;i<(index?.count??p.count);i++){const j=index?index.getX(i):i,x=p.getX(j),z=p.getZ(j);positions.push(x,style.y,z);uv.push(x/8,z/8);}this.records.push({sourceId:feature.properties.source_id,category:kind,vertices:positions.length/3-start,surfaceKnown:feature.properties.surface_known,sourceVersion:feature.properties.source_version});g.dispose();
   }
   if(!positions.length)continue;const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(positions,3));g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.computeVertexNormals();g.computeBoundingSphere();
   const mat=new T.MeshStandardMaterial({color:style.color,roughness:.96,map:texture,bumpMap:this.bumpTexture,bumpScale:kind==='pitch'?.035:.025,polygonOffset:true,polygonOffsetFactor:0,polygonOffsetUnits:0});mat.name='Semantic '+kind+' tone, no surveyed surface-material claim';const mesh=new T.Mesh(g,mat);mesh.name='Clipped source '+kind+' polygons';mesh.receiveShadow=true;mesh.castShadow=false;this.geometries.push(g);this.materials.push(mat);this.group.add(mesh);
  }if(this.stats.triangles>16000||this.stats.geometryBytes>2*1024*1024)throw Error('Campus display budget exceeded');scene.add(this.group);this.group.visible=false;}catch(e){this.dispose();throw e;}
 }
 setEnabled(enabled){if(this.disposed)return false;this.enabled=Boolean(enabled);this.group.visible=this.enabled;return true;}
 update(camera,target,{quality='balanced',interior=false}={}){if(this.disposed)return;
  const light=quality==='light';if(this.quality!==quality){for(const mat of this.materials){mat.bumpMap=light?null:this.bumpTexture;mat.needsUpdate=true;}this.quality=quality;}
  const near=camera.distanceTo(target)<(light?1400:2200);this.group.visible=this.enabled&&near&&!interior;
 }
 get stats(){return {features:this.data.features.length,sourceParts:this.records.length,drawCalls:this.group.visible?this.group.children.length:0,allocatedMeshCount:this.group.children.length,triangles:this.geometries.reduce((n,g)=>n+g.attributes.position.count/3,0),geometryBytes:this.geometries.reduce((n,g)=>n+Object.values(g.attributes).reduce((s,a)=>s+a.array.byteLength,0),0),ownedTextures:this.disposed?0:1,textureBaseBytes:this.disposed?0:65536,textureMipBytes:this.disposed?0:87380,textureOwnership:'one illustrative microrelief map; existing color map borrowed and never disposed here',enabled:this.enabled,quality:this.quality??'balanced',sourceRetrieved:this.data.provenance.retrieved_utc,surfaceMaterials:'unknown; schematic category colors only'};}
 dispose(){if(this.disposed)return;this.disposed=true;this.group.removeFromParent();for(const g of this.geometries)g.dispose();for(const m of this.materials)m.dispose();this.bumpTexture?.dispose();this.bumpTexture=null;this.group.clear();this.geometries=[];this.materials=[];}
}
