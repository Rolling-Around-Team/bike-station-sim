import {createBotanicGateFacade,BOTANIC_GATE_VERTEX_DECLARATION,BOTANIC_GATE_VERTEX,BOTANIC_GATE_FRAGMENT} from './botanic-gate-facade-v1.js';
import * as T from '../vendor/three/three.module.js';
import {createMagokStreetComposition,MAGOK_STREET_VERTEX_DECLARATION,MAGOK_STREET_VERTEX,MAGOK_STREET_FRAGMENT} from './magok-street-portal-aware-v1.js';
import {createCommercialFacadePilot,COMMERCIAL_PILOT_VERTEX_DECLARATION,COMMERCIAL_PILOT_VERTEX,COMMERCIAL_PILOT_FRAGMENT} from './commercial-facade-pilot-v1.js';

// Display-only architectural treatment. No surveyed use, floorplan, tenant,
// entrance, roof equipment, source buffer, footprint or height is inferred.
const VERSION = 'building-surface-refinement-v5-commercial-pilot-v3-magok-street-portal-aware-v1-botanic-gate-v1';
const BASE_KEY = 'neighborhood-facade-atlas-v1';
const controllers = new WeakMap();
const MAP_MARKER = 'vec4 facadeSample = texture2D(map, vMapUv);';
const between = (v, a, b) => v > a && v < b;

function facadePixel(family, u, v) {
  // Two 3.2m bays, one existing modeled storey. Broad tonal structure is
  // intentional; high-frequency aggregate noise would shimmer at city scale.
  if (family === 3) {
    let c = 228;
    if (v < .13) c = 207;
    else if (v > .87) c = 238;
    else if (u < .018 || between(u, .493, .507)) c = 218;
    return [c, c + 1, c, 255];
  }
  let rgb = [247, 247, 243], glazing = false;
  if (v < .035) rgb = [223, 226, 221];
  else if (v < .065) rgb = [251, 252, 246];
  const apertures = family === 0 ? [[.135, .365, .30, .81], [.635, .865, .30, .81]]
    : family === 1 ? [[.125, .875, .37, .76]]
      : [[.185, .405, .28, .77], [.595, .815, .28, .77]];
  for (const [left, right, low, high] of apertures) {
    if (!between(u, left - .025, right + .025) || !between(v, low - .028, high + .025)) continue;
    rgb = [213, 219, 215];
    if (between(u, left - .012, right + .012) && between(v, low - .012, high + .012)) rgb = [244, 246, 240];
    if (between(u, left, right) && between(v, low, high)) {
      glazing = true;
      const t = (v - low) / (high - low);
      rgb = [87 + 13 * t, 112 + 14 * t, 116 + 15 * t];
      // A broad, low-contrast sky reflection gives recessed glass a surface.
      if (between(u, left + (right - left) * .14, left + (right - left) * .26)) rgb = [111 + 9 * t, 133 + 9 * t, 134 + 9 * t];
      const divisions = family === 1 ? 4 : 2;
      for (let k = 1; k < divisions; k++) if (Math.abs(u - left - (right - left) * k / divisions) < .006) {
        rgb = [204, 215, 210]; glazing = false;
      }
    }
    if (between(u, left - .022, right + .022) && between(v, low - .04, low - .025)) {rgb = [187, 197, 191]; glazing = false;}
  }
  return [...rgb, glazing ? 0 : 255];
}

function dataTexture(name, size, pixel) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) data.set(pixel(x, y).map(n => Math.max(0, Math.min(255, Math.round(n)))), (y * size + x) * 4);
  const texture = new T.DataTexture(data, size, size, T.RGBAFormat);
  texture.colorSpace = T.SRGBColorSpace;
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.name = name;
  texture.needsUpdate = true;
  return texture;
}

export function createBuildingSurfaceTextures() {
  const facade = dataTexture('Illustrative architectural atlas: three window rhythms and low mineral plinth', 256, (x, y) => {
    const column = Math.floor(x / 128), row = Math.floor(y / 128);
    // Four-pixel repeated borders keep the atlas cells quiet through mipmaps.
    return facadePixel(row * 2 + column, Math.max(0, Math.min(1, (x % 128 - 4 + .5) / 120)), Math.max(0, Math.min(1, (y % 128 - 4 + .5) / 120)));
  });
  const roof = dataTexture('Illustrative matte roof: broad six-metre panel seams, no invented equipment', 128, (x, y) => {
    const u = x / 128, v = y / 128;
    const seam = u < .013 || v < .013;
    const broad = 1.5 * Math.sin(u * Math.PI * 2) * Math.sin(v * Math.PI * 2);
    return seam ? [226, 232, 229, 255] : [240 + broad, 244 + broad, 241 + broad, 255];
  });
  return {facade, roof};
}

function replaceRequired(source, search, replacement, label) {
  if (!source.includes(search)) throw new Error(`${VERSION}: incompatible ${label} shader hook`);
  return source.replace(search, replacement);
}

export function composeBuildingSurfaceShader(shader, source, textures, renderer, pilot, street, botanic) {
  // Explicit composition, not silent callback replacement. The supported
  // source callback retains its normal-based roof selection and uniforms.
  source.onBeforeCompile.call(source, shader, renderer);
  if (!shader.uniforms.neighborhoodRoofMap) throw new Error(`${VERSION}: roof uniform missing`);
  shader.uniforms.neighborhoodRoofMap.value = textures.roof;
  shader.uniforms.commercialPilotEnabled = pilot?.enabled ?? {value: 0};
  shader.uniforms.botanicGateEnabled = botanic?.enabled ?? {value: 0};
  shader.vertexShader = replaceRequired(shader.vertexShader, '#include <common>', '#include <common>\n'+BOTANIC_GATE_VERTEX_DECLARATION, 'botanic vertex declaration');
  shader.vertexShader = replaceRequired(shader.vertexShader, '#include <begin_vertex>', '#include <begin_vertex>\n'+BOTANIC_GATE_VERTEX, 'botanic vertex coordinates');
  shader.fragmentShader = replaceRequired(shader.fragmentShader, '#include <common>', '#include <common>\n'+BOTANIC_GATE_FRAGMENT, 'botanic fragment function');
  shader.uniforms.magokStreetEnabled = street?.enabled ?? {value: 0};
  shader.vertexShader = replaceRequired(shader.vertexShader, '#include <common>', '#include <common>\n'+MAGOK_STREET_VERTEX_DECLARATION, 'street vertex declaration');
  shader.vertexShader = replaceRequired(shader.vertexShader, '#include <begin_vertex>', '#include <begin_vertex>\n'+MAGOK_STREET_VERTEX, 'street vertex coordinates');
  shader.fragmentShader = replaceRequired(shader.fragmentShader, '#include <common>', '#include <common>\n'+MAGOK_STREET_FRAGMENT, 'street fragment function');
  shader.vertexShader = replaceRequired(shader.vertexShader, '#include <common>', '#include <common>\n'+COMMERCIAL_PILOT_VERTEX_DECLARATION, 'pilot vertex declaration');
  shader.vertexShader = replaceRequired(shader.vertexShader, '#include <begin_vertex>', '#include <begin_vertex>\n'+COMMERCIAL_PILOT_VERTEX, 'pilot vertex coordinates');
  shader.fragmentShader = replaceRequired(shader.fragmentShader, '#include <common>', '#include <common>\n'+COMMERCIAL_PILOT_FRAGMENT, 'pilot fragment function');
  shader.vertexShader = replaceRequired(shader.vertexShader, '#include <common>', '#include <common>\nvarying float vBuildingV5Family;', 'vertex common');
  shader.vertexShader = replaceRequired(shader.vertexShader, '#include <begin_vertex>', `#include <begin_vertex>
    // Existing source palette is constant up to a uniform height shade.
    // Ratios preserve that original, deterministic per-building grouping.
    vBuildingV5Family = color.g > color.r * 1.01 ? 1.0 : (color.r > color.g * 1.17 ? 2.0 : 0.0);`, 'vertex position');
  shader.fragmentShader = replaceRequired(shader.fragmentShader, '#include <common>', '#include <common>\nvarying float vBuildingV5Family;', 'fragment common');
  shader.fragmentShader = replaceRequired(shader.fragmentShader, MAP_MARKER, `
      float buildingV5Plinth = 1.0 - step(0.24, vMapUv.y);
      float buildingV5Family = mix(floor(vBuildingV5Family + 0.5), 3.0, buildingV5Plinth);
      vec2 buildingV5Cell = vec2(mod(buildingV5Family, 2.0), floor(buildingV5Family / 2.0));
      vec2 buildingV5Local = vec2(fract(vMapUv.x * 0.5), fract(vMapUv.y));
      buildingV5Local.y = mix(buildingV5Local.y, clamp(vMapUv.y / 0.24, 0.0, 1.0), buildingV5Plinth);
      vec2 buildingV5Uv = (buildingV5Cell * 128.0 + 4.0 + buildingV5Local * 120.0) / 256.0;
      vec4 facadeSample = texture2D(map, buildingV5Uv);
      float buildingV5Glazing = (1.0 - facadeSample.a) * (1.0 - vNeighborhoodRoof);
      // This runs after any composed near-owner sample. It never changes alpha.
      #ifdef USE_COLOR
        facadeSample.rgb = commercialPilotOpaque(facadeSample,vColor.rgb,vMapUv);
        facadeSample.rgb = magokStreetOpaque(facadeSample,vColor.rgb,vMapUv);
        facadeSample.rgb = botanicGateGlass(facadeSample,vColor.rgb);
      #else
        facadeSample.rgb = commercialPilotOpaque(facadeSample,vec3(1.),vMapUv);
        facadeSample.rgb = magokStreetOpaque(facadeSample,vec3(1.),vMapUv);
        facadeSample.rgb = botanicGateGlass(facadeSample,vec3(1.));
      #endif
      facadeSample.a = 1.0;`, 'facade sample');
  shader.fragmentShader = replaceRequired(shader.fragmentShader, '#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
    #ifdef USE_MAP
      roughnessFactor = mix(roughnessFactor, 0.42, buildingV5Glazing);
      roughnessFactor = mix(roughnessFactor, 0.96, vNeighborhoodRoof);
    #endif`, 'roughness');
  return shader;
}

function supportedSource(material) {
  return material?.isMeshStandardMaterial && material.vertexColors === true && material.map
    && material.customProgramCacheKey?.() === BASE_KEY;
}

export function createBuildingSurfaceRefinement(city) {
  const existing = controllers.get(city);
  if (existing && !existing.disposed) return existing;
  if (!city || !Array.isArray(city.chunks) || !Array.isArray(city.coarse)) throw new TypeError(`${VERSION}: loaded scenery required`);
  const meshes = [...city.chunks, ...city.coarse], originals = new Map(meshes.map(mesh => [mesh, mesh.material]));
  const sources = new Set(originals.values());
  if (!sources.size || [...sources].some(source => !supportedSource(source))) throw new Error(`${VERSION}: unsupported source facade material`);
  // Validate every callback before changing the scene. This uses shader source
  // composition only, not a WebGL compile or a fake raster-success claim.
  const textures = createBuildingSurfaceTextures(), replacements = new Map(), pilot = createCommercialFacadePilot(city), street = createMagokStreetComposition(city), botanic = createBotanicGateFacade(city);
  try {
    for (const source of sources) {
      const probe = {uniforms: {}, vertexShader: T.ShaderLib.standard.vertexShader, fragmentShader: T.ShaderLib.standard.fragmentShader};
      composeBuildingSurfaceShader(probe, source, textures, undefined, pilot, street, botanic);
      const material = source.clone();
      material.name = 'Display-only mineral plinth / grouped fenestration / matte roof';
      material.map = textures.facade;
      material.roughness = .9;
      material.onBeforeCompile = (shader, renderer) => composeBuildingSurfaceShader(shader, source, textures, renderer, pilot, street, botanic);
      material.customProgramCacheKey = () => `${BASE_KEY}:${VERSION}`;
      replacements.set(source, material);
    }
  } catch (error) {
    for (const material of replacements.values()) material.dispose();
    textures.facade.dispose(); textures.roof.dispose(); pilot.dispose(); street.dispose(); botanic.dispose();
    throw error;
  }
  const stats = Object.freeze({version: VERSION, sourceMeshCount: meshes.length, sharedMaterialCount: sources.size,
    addedMeshes: 0, addedDrawCalls: 0, addedTriangles: 0, ownedTextures: 2,
    textureBaseBytes: (256 * 256 + 128 * 128) * 4,
    textureBytesWithMipmaps: ((256 * 256 * 4 - 1) + (128 * 128 * 4 - 1)) * 4 / 3,
    sourceGeometryAttributesUnchanged: true, get commercialPilot(){return pilot.report;}, get magokStreet(){return street.report;}, get botanicGate(){return botanic.report;},
    basis: 'Illustrative exterior architecture using existing source palette and UVs; no surveyed facade or occupancy claim'});
  const controller = {
    disposed: false, stats,
    invalidateSourceIndex() {
      if(this.disposed)return false;
      const original = pilot.invalidateSourceIndex(), added = street.invalidateSourceIndex();
      const botanicResult = botanic.invalidateSourceIndex();
      return original && added && botanicResult;
    },
    withSourceChange(operation,bundle=null,result=null) { botanic.suspendView(); return street.withSourceChange(operation,bundle,result); },
    sourceChangeFailed() { botanic.invalidateSourceIndex(); return street.sourceChangeFailed(); },
    suspendView() { botanic.suspendView(); return street.suspendView(); },
    update(world) {
      if (this.disposed) return false;
      pilot.update(); street.update(world); botanic.update(world);
      // Existing geometries can be replaced by portal/cutaway ownership; only
      // their unchanged mesh material is relevant here. Never touch buffers.
      for (const [mesh, source] of originals) if (mesh.material === source) mesh.material = replacements.get(source);
      return true;
    },
    dispose() {
      if (this.disposed) return false;
      this.disposed = true;
      pilot.dispose(); street.dispose(); botanic.dispose();
      for (const [mesh, source] of originals) if (mesh.material === replacements.get(source)) mesh.material = source;
      for (const material of replacements.values()) material.dispose();
      textures.facade.dispose(); textures.roof.dispose();
      originals.clear(); replacements.clear(); controllers.delete(city); city = null;
      return true;
    }
  };
  street.bindMaterialOwners(replacements);
  for (const [mesh, source] of originals) if (mesh.material === source) mesh.material = replacements.get(source);
  controller.update(); controllers.set(city, controller);
  return controller;
}
