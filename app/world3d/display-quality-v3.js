// Display settings only. Never change the population, sampler, simulation
// speed, selected resident, camera, source geometry or route visibility.
const presets=Object.freeze({
 high:Object.freeze({key:'high',label:'높음',dynamicShadows:true,maxPixelRatio:2,shadowMapSize:2048,shadowMaxDistance:650,shadowMaxRadius:140,buildingDetailRadius:120,treeDetailRadius:140}),
 balanced:Object.freeze({key:'balanced',label:'균형',dynamicShadows:true,maxPixelRatio:1.5,shadowMapSize:1024,shadowMaxDistance:650,shadowMaxRadius:140,buildingDetailRadius:120,treeDetailRadius:140}),
 light:Object.freeze({key:'light',label:'가볍게 · 그림자 끔',dynamicShadows:false,maxPixelRatio:.85,shadowMapSize:512,shadowMaxDistance:350,shadowMaxRadius:80,buildingDetailRadius:80,treeDetailRadius:100})
});
export function displayQualityPreset(key='balanced'){return typeof key==='string'&&Object.hasOwn(presets,key)?presets[key]:null;}
export function displayPixelRatio(key,deviceRatio=globalThis.devicePixelRatio??1){const p=displayQualityPreset(key)??presets.balanced;return Math.min(Number.isFinite(deviceRatio)&&deviceRatio>0?deviceRatio:1,p.maxPixelRatio);}
export function readDisplayQuality(world){
 const preset=displayQualityPreset(world.displayQualityKey)??presets.balanced;
 return {key:preset.key,label:preset.label,pixelRatio:world.renderer?.getPixelRatio?.()??displayPixelRatio(preset.key),settings:{...preset,shadowMapSize:world.sun?.shadow?.mapSize?.x??preset.shadowMapSize}};
}
export function applyDisplayQuality(world,key){
 const preset=displayQualityPreset(key);if(!preset)return {ok:false,reason:'unknown_quality'};
 if(world.disposed)return {ok:false,reason:'disposed'};
 if(world.contextLost)return {ok:false,reason:'context_lost',...readDisplayQuality(world)};
 const ratio=displayPixelRatio(key),renderer=world.renderer,sun=world.sun;
 if(!renderer||!sun||!world.clockLighting||!world.scenery)return {ok:false,reason:'not_initialized'};
 const maximum=renderer.capabilities?.maxTextureSize??preset.shadowMapSize,mapSize=Math.min(preset.shadowMapSize,2**Math.floor(Math.log2(Math.max(1,maximum))));
 const changed=world.displayQualityKey!==key||renderer.getPixelRatio()!==ratio||sun.shadow.mapSize.x!==mapSize;
 const previous={key:world.displayQualityKey??'balanced',ratio:renderer.getPixelRatio(),mapSize:sun.shadow.mapSize.x,lighting:world.clockLighting.quality,scenery:world.scenery.quality};
 try{
 world.displayQualityKey=key;world.clockLighting.quality=preset;world.scenery.quality=preset;
 if(renderer.getPixelRatio()!==ratio)renderer.setPixelRatio(ratio);
 if(sun.shadow.mapSize.x!==mapSize||sun.shadow.mapSize.y!==mapSize){
  const targets=new Set([sun.shadow.map,sun.shadow.mapPass].filter(Boolean));for(const target of targets)target.dispose();sun.shadow.map=null;sun.shadow.mapPass=null;sun.shadow.mapSize.set(mapSize,mapSize);sun.shadow.needsUpdate=true;renderer.shadowMap.needsUpdate=true;
 }
 if(changed){world.scenery.detailKey=null;world.shadowCache?.invalidate?.('manual-display-quality');world.render?.();}
 return {ok:true,...readDisplayQuality(world)};
 }catch(error){
  // Revert the selected preset on a failed allocation/submission. Disposed
  // shadow targets are rebuilt at the original size on the next valid frame.
  world.displayQualityKey=previous.key;world.clockLighting.quality=previous.lighting;world.scenery.quality=previous.scenery;world.scenery.detailKey=null;
  try{if(renderer.getPixelRatio()!==previous.ratio)renderer.setPixelRatio(previous.ratio);if(sun.shadow.mapSize.x!==previous.mapSize){for(const target of new Set([sun.shadow.map,sun.shadow.mapPass].filter(Boolean)))target.dispose();sun.shadow.map=null;sun.shadow.mapPass=null;sun.shadow.mapSize.set(previous.mapSize,previous.mapSize);sun.shadow.needsUpdate=true;renderer.shadowMap.needsUpdate=true;}}catch(rollbackError){return {ok:false,reason:'quality_recovery_failed',key:previous.key,error:String(rollbackError.message??rollbackError)};}
  return {ok:false,reason:'quality_update_failed',...readDisplayQuality(world),error:String(error.message??error)};
 }
}

// Keep the original 120m candidate set, then reduce only facades that are
// genuinely distant. A large building can have a distant center but a nearby
// wall, which must not disappear merely because the light preset is selected.
export function buildingDetailWithinRadius(building,x,z,radius=120){
 const distance=Math.hypot(building.center[0]-x,building.center[1]-z);
 if(distance>120)return false;if(radius>=120||distance<=radius)return true;
 const points=building.coords??[];
 for(let i=0;i<points.length;i++){const a=points[i],b=points[(i+1)%points.length],dx=b[0]-a[0],dz=b[1]-a[1],length=dx*dx+dz*dz,t=length?Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[1])*dz)/length)):0;if(Math.hypot(x-a[0]-dx*t,z-a[1]-dz*t)<=radius)return true;}
 return false;
}
