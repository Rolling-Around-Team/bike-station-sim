import * as T from '../vendor/three/three.module.js';
// A presentation of the recorded clock, not a solar model or behavior input.
export class SceneLighting {
 constructor(scene,hemisphere,sun,renderer){Object.assign(this,{scene,hemisphere,sun,renderer});this.daySky=new T.Color('#dce8e8');this.nightSky=new T.Color('#25394e');this.warm=new T.Color('#ffe7c4');this.moon=new T.Color('#bdcfea');this.key=null;}
 update(minutes){if(!Number.isFinite(minutes))return;const key=Math.floor(minutes*60);if(key===this.key)return;this.key=key;const hour=((minutes%1440)+1440)%1440/60;const ramp=x=>{x=Math.max(0,Math.min(1,x));return x*x*(3-2*x);};const daylight=ramp((hour-5.5)/1.5)*(1-ramp((hour-17.5)/1.5));
 this.scene.background.copy(this.nightSky).lerp(this.daySky,daylight);if(this.scene.fog)this.scene.fog.color.copy(this.scene.background);if(this.hemisphere)this.hemisphere.intensity=1.35+.85*daylight;if(this.sun){this.sun.intensity=.25+2.75*daylight;this.sun.color.copy(this.moon).lerp(this.warm,daylight);}this.renderer.toneMappingExposure=1.1;this.scene.userData.clockLighting={minute:minutes,daylight,nightReadableFill:true,basis:'synthetic_visual_clock_not_solar_observation'};
 }
}
