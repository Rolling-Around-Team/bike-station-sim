import * as T from '../vendor/three/three.module.js';
import {SceneLighting as ClockLighting} from './scene-lighting.js';

// Presentation only: the clock is not an observed solar or weather model.
// Keep one bounded, texel-snapped shadow map around the current observation,
// rather than around an unrelated selected resident outside the camera view.
export class SceneLighting extends ClockLighting {
  constructor(scene, hemisphere, sun, renderer) {
    super(scene, hemisphere, sun, renderer);
    // Neutral daylight: warmth belongs to selected materials, not a yellow filter.
    this.daySky.set('#e3e9e8');
    this.nightSky.set('#26394a');
    this.warm.set('#f5f6f2');
    this.moon.set('#bccddd');
    hemisphere.color.set('#edf2f2');
    hemisphere.groundColor.set('#87999b');
    this.shadowTarget = new T.Vector3();
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.normalBias = .035;
    sun.shadow.bias = -.00015;
    sun.shadow.radius = 2;
  }

  update(minutes) {
    super.update(minutes);
    const daylight=this.scene.userData.clockLighting?.daylight??1;
    // Preserve directional shape in light mode as well as the shadowed mode.
    // Evening keeps a blue sky and warm materials, with readable cutaways.
    this.hemisphere.intensity=.82+.62*daylight;
    this.sun.intensity=.38+2.42*daylight;
    this.renderer.toneMappingExposure=1.04;
  }

  focus(camera, target, scenery) {
    const distance = camera.position.distanceTo(target);
    const enabled = this.quality?.dynamicShadows !== false && distance < (this.quality?.shadowMaxDistance??650);
    this.renderer.shadowMap.enabled = enabled;
    this.sun.castShadow = enabled;
    if (!enabled) {
      scenery.setShadowFocus?.(target, 0);
      return;
    }
    const radius = Math.min(this.quality?.shadowMaxRadius??140, Math.max(24, distance * .48));
    const texel = radius * 2 / this.sun.shadow.mapSize.x;
    this.shadowTarget.set(
      Math.round(target.x / texel) * texel,
      Math.max(0, target.y - 1),
      Math.round(target.z / texel) * texel
    );
    this.sun.target.position.copy(this.shadowTarget);
    this.sun.position.copy(this.shadowTarget).add(new T.Vector3(-110, 180, 130));
    const shadowCamera = this.sun.shadow.camera;
    if (Math.abs(shadowCamera.right - radius) > .01) {
      Object.assign(shadowCamera, {
        left: -radius, right: radius, top: radius, bottom: -radius,
        near: .5, far: 550
      });
      shadowCamera.updateProjectionMatrix();
    }
    scenery.setShadowFocus?.(this.shadowTarget, radius);
  }
}
