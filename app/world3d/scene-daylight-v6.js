import * as T from '../vendor/three/three.module.js';
import {SceneLighting as BaselineLighting} from './observation-lighting-v3.js';

// Presentation only. This is an authored clear-day light rig, not Seoul weather,
// a solar ephemeris, captured HDR imagery, or an alteration of source geography.
export const DAYLIGHT_VERSION = 'clear-day-environment-v6-candidate-r2';
export const DAYLIGHT_BUDGET = Object.freeze({sourceWidth:256,sourceHeight:128,cubeFaceSize:64,
  sourceBytes:256*128*4,filteredBytes:336*256*8,maxShadowRadius:140,maxShadowChunks:12,
  extraSceneMeshes:0,extraPerFrameRenderPasses:0,backgroundDrawCalls:1});
const SUN_OFFSET = new T.Vector3(-110,180,130);
const SUN_DIRECTION = SUN_OFFSET.clone().normalize();
const ZENITH = new T.Color('#73afe3'), HORIZON = new T.Color('#d2e1e9');
const GROUND = new T.Color('#667365'), HORIZON_GROUND = new T.Color('#a4afa3');
const mix=(a,b,t)=>a+(b-a)*t;
const smooth=x=>{x=Math.max(0,Math.min(1,x));return x*x*(3-2*x);};

// A low-frequency radiance field: reflection direction and material roughness,
// rather than recolouring surface albedo, determine the resulting highlights.
export function daylightRadiance(direction,out=new T.Color()) {
  const up=Math.max(-1,Math.min(1,direction.y));
  if(up>=0){
    const t=Math.pow(up,.45);out.copy(HORIZON).lerp(ZENITH,t);
    const facing=Math.max(0,direction.dot(SUN_DIRECTION));
    const glow=Math.pow(facing,18)*.12;
    out.r=Math.min(1,out.r+glow);out.g=Math.min(1,out.g+glow*.86);out.b=Math.min(1,out.b+glow*.58);
  }else out.copy(HORIZON_GROUND).lerp(GROUND,smooth(Math.min(1,-up*5)));
  return out;
}

export function createDaylightTexture() {
  const {sourceWidth:width,sourceHeight:height}=DAYLIGHT_BUDGET,data=new Uint8Array(width*height*4);
  const direction=new T.Vector3(),color=new T.Color();
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    // Three equirectUV uses v=asin(y)/PI+0.5; DataTexture flipY is false.
    const latitude=((y+.5)/height-.5)*Math.PI,longitude=((x+.5)/width-.5)*Math.PI*2;
    direction.set(Math.cos(latitude)*Math.cos(longitude),Math.sin(latitude),Math.cos(latitude)*Math.sin(longitude));
    daylightRadiance(direction,color).convertLinearToSRGB();
    const at=(y*width+x)*4;data[at]=Math.round(color.r*255);data[at+1]=Math.round(color.g*255);data[at+2]=Math.round(color.b*255);data[at+3]=255;
  }
  const texture=new T.DataTexture(data,width,height,T.RGBAFormat,T.UnsignedByteType);
  texture.name='Authored clear-day sky / ground radiance, not surveyed imagery';
  texture.mapping=T.EquirectangularReflectionMapping;texture.colorSpace=T.SRGBColorSpace;
  texture.minFilter=texture.magFilter=T.LinearFilter;texture.generateMipmaps=false;texture.needsUpdate=true;
  return texture;
}

export function daylightShadowRadius(distance,maximum=140) {
  // Keep close-up contact shadows sharp, then spend the same map budget on
  // nearby building receivers when the observation pulls back. No new pass.
  return Math.min(maximum,Math.max(28,distance*.72));
}

export class SceneLighting extends BaselineLighting {
  constructor(scene,hemisphere,sun,renderer) {
    super(scene,hemisphere,sun,renderer);
    this.disposed=false;this.enabled=true;this.active=true;this.environmentSource=null;this.environmentTarget=null;
    this.original={background:scene.background,environment:scene.environment,
      environmentIntensity:scene.environmentIntensity,backgroundIntensity:scene.backgroundIntensity,
      toneMapping:renderer.toneMapping,exposure:renderer.toneMappingExposure,
      hemisphereColor:hemisphere.color.clone(),groundColor:hemisphere.groundColor.clone(),
      normalBias:sun.shadow.normalBias,bias:sun.shadow.bias,radius:sun.shadow.radius};
    this.status={version:DAYLIGHT_VERSION,enabled:true,environmentReady:false,budget:DAYLIGHT_BUDGET,
      basis:'Authored clear daylight, existing geography and albedo; not measured illumination'};
  }

  ensureEnvironment() {
    if(this.environmentTarget||this.disposed)return;
    // Lazy: CPU scenes can exercise all state/geometry contracts without
    // pretending a filtered texture has passed a GPU shader compilation.
    if(!this.renderer.isWebGLRenderer)return;
    this.environmentSource??=createDaylightTexture();
    let generator;
    try{
      generator=new T.PMREMGenerator(this.renderer);
      this.environmentTarget=generator.fromEquirectangular(this.environmentSource);
      this.environmentTarget.texture.name='Clear-day 64px prefiltered sky radiance';
      this.status.environmentReady=true;
      this.status.filteredSize=[this.environmentTarget.width,this.environmentTarget.height];
    }finally{generator?.dispose();}
  }

  setEnabled(value) {
    if(typeof value!=='boolean')return {ok:false,reason:'invalid_value'};
    if(this.disposed)return {ok:false,reason:'disposed'};
    this.enabled=value;this.active=value;this.key=null;this.status.enabled=value;
    if(!value)this.restoreBaselineState();
    return {ok:true,enabled:value};
  }

  restoreBaselineState() {
    const o=this.original;this.scene.background=o.background;this.scene.environment=o.environment;
    this.scene.environmentIntensity=o.environmentIntensity;this.scene.backgroundIntensity=o.backgroundIntensity;
    this.hemisphere.color.copy(o.hemisphereColor);this.hemisphere.groundColor.copy(o.groundColor);
    this.renderer.toneMapping=o.toneMapping;
    this.sun.shadow.normalBias=o.normalBias;this.sun.shadow.bias=o.bias;this.sun.shadow.radius=o.radius;
  }

  update(minutes,{cutaway=false}={}) {
    if(this.disposed)return;
    const active=this.enabled&&!cutaway;
    if(this.active!==active){this.active=active;this.key=null;}
    this.status.mode=active?'exterior-daylight':cutaway?'retained-cutaway-lighting':'baseline';
    if(!active)this.restoreBaselineState();
    // Keep the baseline implementation executable for true same-world A/B.
    // Its clock owns a Color background, so restore that reference first.
    this.scene.background=this.original.background;
    super.update(minutes);
    if(!this.active){this.status.environmentIntensity=this.scene.environmentIntensity;return;}
    this.ensureEnvironment();
    const daylight=this.scene.userData.clockLighting?.daylight??1;
    if(this.environmentTarget){
      this.scene.background=this.environmentTarget.texture;this.scene.environment=this.environmentTarget.texture;
      this.scene.backgroundIntensity=mix(.09,1,daylight);
      this.scene.environmentIntensity=mix(.03,.26,daylight);
    }
    this.hemisphere.color.copy(this.original.hemisphereColor);this.hemisphere.groundColor.copy(this.original.groundColor);
    // Readable sky fill balances shaded streets with sun-facing wall form;
    // the prefiltered sky retains view/roughness-dependent glass response.
    this.hemisphere.intensity=mix(.82,.55,daylight);
    this.sun.intensity=mix(.38,3.05,daylight);
    // Preserve the shipping ACES curve and all unlit route/selection colors.
    this.renderer.toneMappingExposure=1.04;
    if(this.scene.fog)this.scene.fog.color.copy(this.nightSky).lerp(HORIZON,daylight);
    this.status.daylight=daylight;this.status.environmentIntensity=this.scene.environmentIntensity;
  }

  focus(camera,target,scenery) {
    if(this.disposed)return;
    if(!this.active){super.focus(camera,target,scenery);return;}
    const distance=camera.position.distanceTo(target),enabled=this.quality?.dynamicShadows!==false&&distance<(this.quality?.shadowMaxDistance??650);
    // A district overview can see beyond the finite source ground plane. The
    // lower reflection hemisphere is for PBR materials, not invented terrain.
    // Retain the shipping overview backdrop so it does not expose a new seam.
    this.status.backgroundMode=distance>1400?'retained-overview-background':'procedural-sky';
    if(distance>1400){
      this.scene.background=this.original.background;this.scene.backgroundIntensity=this.original.backgroundIntensity;
      if(this.scene.fog)this.scene.fog.color.copy(this.original.background);
    }
    this.renderer.shadowMap.enabled=enabled;this.sun.castShadow=enabled;
    // Stable directional light is also required in light/overview mode. In the
    // baseline the source light could retain a stale target when shadows stop.
    const radius=daylightShadowRadius(distance,this.quality?.shadowMaxRadius??140);
    const texel=radius*2/this.sun.shadow.mapSize.x;
    this.shadowTarget.set(Math.round(target.x/texel)*texel,Math.max(0,target.y-1),Math.round(target.z/texel)*texel);
    this.sun.target.position.copy(this.shadowTarget);this.sun.position.copy(this.shadowTarget).add(SUN_OFFSET);
    if(!enabled){scenery.setShadowFocus?.(target,0);this.status.shadowRadius=0;return;}
    const c=this.sun.shadow.camera;
    if(Math.abs(c.right-radius)>.01){Object.assign(c,{left:-radius,right:radius,top:radius,bottom:-radius,near:.5,far:550});c.updateProjectionMatrix();}
    scenery.setShadowFocus?.(this.shadowTarget,radius);this.status.shadowRadius=radius;
  }

  restoreContext() {
    if(this.disposed)return false;
    this.restoreBaselineState();this.environmentTarget?.dispose();this.environmentTarget=null;
    if(this.environmentSource)this.environmentSource.needsUpdate=true;
    this.status.environmentReady=false;this.key=null;return true;
  }

  dispose() {
    if(this.disposed)return false;this.disposed=true;this.restoreBaselineState();
    this.environmentTarget?.dispose();this.environmentSource?.dispose();
    this.environmentTarget=null;this.environmentSource=null;this.status.environmentReady=false;return true;
  }
}
