import * as T from '../vendor/three/three.module.js';

// Visual finish of the modeled room, never a claim about a real interior.
// Finishes use existing geometry. There are no new fixtures or floor bounds.
export function createIndoorFinishTextures(){
 const size=128,wood=new Uint8Array(size*size*4),tile=new Uint8Array(size*size*4);
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const board=Math.floor(x/32),joint=x%32<1||(y+board*29)%128<1;
  const grain=Math.sin(y*.32+Math.sin(x*.27)*2)*1.8+Math.sin(y*.81+x*.08)*.6;
  const shade=joint?-29:grain+[0,-4,3,-2][board];
  wood.set([242+shade,235+shade,221+shade,255].map(v=>Math.round(v)),(y*size+x)*4);
  const seam=x<1||y<1,grainTile=((x*17+y*13)%7)*.24;
  tile.set(seam?[224,227,217,255]:[248-grainTile,248-grainTile,241-grainTile,255],(y*size+x)*4);
 }
 const make=(pixels,name)=>{const t=new T.DataTexture(pixels,size,size,T.RGBAFormat);t.colorSpace=T.SRGBColorSpace;t.wrapS=t.wrapT=T.RepeatWrapping;t.magFilter=T.LinearFilter;t.minFilter=T.LinearMipmapLinearFilter;t.generateMipmaps=true;t.needsUpdate=true;t.name=name;return t;};
 return {wood:make(wood,'Illustrative warm timber boards'),tile:make(tile,'Illustrative quiet mineral floor')};
}
export function setFloorFinishUV(geometry,home){
 const p=geometry.attributes.position,uv=new Float32Array(p.count*2);
 for(let i=0;i<p.count;i++){uv[i*2]=p.getX(i)/(home?.8:1.2);uv[i*2+1]=p.getZ(i)/(home?2.4:1.2);}
 geometry.setAttribute('uv',new T.BufferAttribute(uv,2));
}
