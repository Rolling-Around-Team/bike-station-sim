import * as T from '../vendor/three/three.module.js';

// Display-only candidate. The source geographic geometry is never edited.
// Its downward extrusion cap sits at exactly the modeled floor height and
// can compete with that floor in the depth buffer. Keep its vertical walls,
// roof and holes, and retain the source envelope as a thin architectural line.
export function createCutawayDisplay(source) {
  if(source.index)throw Error('Cutaway display expects the existing non-indexed geographic extrusion');
  const position=source.attributes.position,normal=source.attributes.normal;
  if(!position||!normal||position.count%3)throw Error('Cutaway display needs complete position/normal triangles');
  const kept=[],removed=[];
  for(let i=0;i<position.count;i+=3){
    const bottom=[i,i+1,i+2].every(v=>normal.getY(v)<-.99&&Math.abs(position.getY(v))<1e-5);
    (bottom?removed:kept).push(i,i+1,i+2);
  }
  const geometry=new T.BufferGeometry();
  for(const[name,attribute]of Object.entries(source.attributes)){
    if(attribute.isInterleavedBufferAttribute)throw Error('Interleaved source not supported');
    const values=new attribute.array.constructor(kept.length*attribute.itemSize);
    for(let target=0;target<kept.length;target++)for(let c=0;c<attribute.itemSize;c++)values[target*attribute.itemSize+c]=attribute.array[kept[target]*attribute.itemSize+c];
    geometry.setAttribute(name,new T.BufferAttribute(values,attribute.itemSize,attribute.normalized));
  }
  geometry.computeBoundingBox();geometry.computeBoundingSphere();
  const envelope=new T.EdgesGeometry(source,20);envelope.computeBoundingBox();envelope.computeBoundingSphere();
  return {geometry,envelope,report:{sourceTriangles:position.count/3,displayTriangles:kept.length/3,removedBottomTriangles:removed.length/3,envelopeSegments:envelope.attributes.position.count/2,basis:'original_geographic_envelope_with_display_only_bottom_cap_omission'}};
}
