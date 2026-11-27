import {BufferAttribute, BufferGeometry} from '../vendor/three/three.module.js';

// Visual shell subtraction only. No route, clock, footprint, or source edits.
export const PORTAL_SHELL_VERSION = 'portal-shell-subtraction-v1';
const EMPTY = Object.freeze([]);
const KINDS = new Set(['synthetic_portal', 'abstract_footprint_portal']);
const finite3 = p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
const bytes = g => Object.values(g.attributes).reduce((n, a) => n + a.array.byteLength, 0);
const positive = (v, name) => {
  if (!Number.isFinite(v) || v <= 0) throw new TypeError(`${name} must be finite and positive`);
  return v;
};

/** Compile frozen descriptors without retaining or modifying them.
 * Positions and source geometry must share the same world XYZ coordinate frame.
 * The 2.1m opening height is an explicit visual assumption, not observed data.
 * Other building IDs are protected by default. A separately reviewed mapping
 * may opt in with additionalBuildingIdsByPortalId: { [portalId]: [buildingId] }.
 * No coincidence, proximity, or name heuristic ever authorizes that mapping.
 */
export function compilePortalOpenings(descriptor, options = {}) {
  const height = positive(options.openingHeight ?? 2.1, 'openingHeight');
  const width = positive(options.doorWidth ?? 1.15, 'doorWidth');
  const padding = positive(options.depthPadding ?? .02, 'depthPadding');
  const floorPadding = positive(options.floorPadding ?? .01, 'floorPadding');
  const byBuilding = Object.create(null), unique = new Map(), skipped = [], occurrences = [], explicitBindings = [];
  const places = Array.isArray(descriptor?.places) ? descriptor.places : Object.values(descriptor?.places ?? {});
  for (const place of places) {
    const handoff = place.portal_handoff;
    if (!KINDS.has(handoff?.kind)) continue;
    const id = place.building_id ?? place.shared_building_id ?? handoff.shared_building_id;
    const center = handoff.portal_position, outside = handoff.position, inside = handoff.inside_position;
    const fail = reason => skipped.push(Object.freeze({placeId: place.place_id ?? null, reason}));
    if (typeof id !== 'string' || !id || !finite3(center) || !finite3(outside) || !finite3(inside)) {
      fail('Missing building identity or finite world XYZ portal endpoints'); continue;
    }
    const dx = outside[0] - center[0], dz = outside[2] - center[2], length = Math.hypot(dx, dz);
    if (length <= 1e-7) { fail('Portal has no horizontal outward direction'); continue; }
    const nx = dx / length, nz = dz / length, tx = -nz, tz = nx;
    const inward = (inside[0] - center[0]) * nx + (inside[2] - center[2]) * nz;
    if (inward >= -1e-7) { fail('Inside endpoint is not inward from the portal'); continue; }
    const doorWidth = positive(handoff.door_width_m ?? width, 'door_width_m');
    const halfWidth = doorWidth / 2, lower = -floorPadding, depthMin = inward - padding, depthMax = length + padding;
    const key = JSON.stringify([id, ...center, nx, nz, doorWidth, height, depthMin, depthMax, lower]);
    const portalId = handoff.portal_id ?? place.place_id;
    occurrences.push(Object.freeze({portalId, placeId: place.place_id ?? null, buildingId: id, openingKey: key}));
    const additional = options.additionalBuildingIdsByPortalId?.[portalId] ?? EMPTY;
    if (!Array.isArray(additional) || additional.some(extra => typeof extra !== 'string' || !extra)) throw new TypeError('additionalBuildingIdsByPortalId entries must be arrays of explicit building IDs');
    const bind = opening => {
      for (const extra of additional) {
        if (extra === id) continue;
        const list = byBuilding[extra] ??= [];
        if (!list.includes(opening)) list.push(opening);
        explicitBindings.push(Object.freeze({portalId, primaryBuildingId: id, additionalBuildingId: extra, openingKey: key}));
      }
    };
    if (unique.has(key)) { bind(unique.get(key)); continue; }
    // Planes operate in centered coordinates to avoid cancellation at map extents.
    const planes = [[tx, 0, tz, halfWidth], [-tx, 0, -tz, halfWidth],
      [0, 1, 0, height], [0, -1, 0, -lower],
      [nx, 0, nz, depthMax], [-nx, 0, -nz, -depthMin]].map(Object.freeze);
    const xs = [], zs = [];
    for (const side of [-halfWidth, halfWidth]) for (const depth of [depthMin, depthMax]) {
      xs.push(center[0] + tx * side + nx * depth); zs.push(center[2] + tz * side + nz * depth);
    }
    const opening = Object.freeze({key, portalId, buildingId: id, center: Object.freeze([...center]),
      outward: Object.freeze([nx, 0, nz]), tangent: Object.freeze([tx, 0, tz]),
      width: doorWidth, height, depthMin, depthMax, lower, planes: Object.freeze(planes),
      bounds: Object.freeze([Math.min(...xs), center[1] + lower, Math.min(...zs), Math.max(...xs), center[1] + height, Math.max(...zs)])});
    unique.set(key, opening);
    (byBuilding[id] ??= []).push(opening);
    bind(opening);
  }
  for (const id of Object.keys(byBuilding)) byBuilding[id] = Object.freeze(byBuilding[id].sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return Object.freeze({version: PORTAL_SHELL_VERSION, byBuilding: Object.freeze(byBuilding),
    openings: Object.freeze([...unique.values()].sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)), skipped: Object.freeze(skipped),
    occurrences: Object.freeze(occurrences), explicitBindings: Object.freeze(explicitBindings),
    placeCount: places.length});
}

function splitPolygon(polygon, plane, center, positionOffset, epsilon) {
  const distances = polygon.map(v => {
    const d = plane[0] * (v[positionOffset] - center[0]) + plane[1] * (v[positionOffset + 1] - center[1]) + plane[2] * (v[positionOffset + 2] - center[2]) - plane[3];
    return Math.abs(d) <= epsilon ? 0 : d;
  });
  if (distances.every(d => d <= 0)) return [polygon, EMPTY];
  if (distances.every(d => d >= 0)) return [EMPTY, polygon];
  const inner = [], outer = [];
  for (let i = 0; i < polygon.length; i++) {
    const j = (i + 1) % polygon.length, a = polygon[i], b = polygon[j], da = distances[i], db = distances[j];
    if (da <= 0) inner.push(a);
    if (da >= 0) outer.push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
      const t = da / (da - db), v = a.map((value, k) => value + (b[k] - value) * t);
      inner.push(v); outer.push(v);
    }
  }
  return [inner, outer];
}

function areaSquared(a, b, c, p) {
  const ux = b[p] - a[p], uy = b[p + 1] - a[p + 1], uz = b[p + 2] - a[p + 2];
  const vx = c[p] - a[p], vy = c[p + 1] - a[p + 1], vz = c[p + 2] - a[p + 2];
  return (uy * vz - uz * vy) ** 2 + (uz * vx - ux * vz) ** 2 + (ux * vy - uy * vx) ** 2;
}

function hasArea(polygon, offset, areaEpsilonSquared) {
  for (let i = 1; i < polygon.length - 1; i++) if (areaSquared(polygon[0], polygon[i], polygon[i + 1], offset) > areaEpsilonSquared) return true;
  return false;
}

function subtractPolygon(polygon, opening, offset, epsilon, areaEpsilonSquared) {
  let inner = polygon; const outside = [];
  for (const plane of opening.planes) {
    const [next, outer] = splitPolygon(inner, plane, opening.center, offset, epsilon);
    if (next.length < 3) return [polygon]; // No intersection: preserve original triangle exactly.
    if (outer.length >= 3) outside.push(outer);
    inner = next;
  }
  if (!hasArea(inner, offset, areaEpsilonSquared)) return [polygon];
  return outside;
}

function triangleOverlapsBounds(position, start, b, epsilon) {
  for (let axis = 0; axis < 3; axis++) {
    const a = position.array[start * 3 + axis], c = position.array[(start + 1) * 3 + axis], d = position.array[(start + 2) * 3 + axis];
    if (Math.max(a, c, d) < b[axis] - epsilon || Math.min(a, c, d) > b[axis + 3] + epsilon) return false;
  }
  return true;
}

function validateSource(source, ranges) {
  if (!source?.isBufferGeometry || source.index || !source.attributes.position || source.attributes.position.itemSize !== 3) throw new TypeError('Expected nonindexed world-space triangle BufferGeometry');
  const count = source.attributes.position.count;
  if (count % 3 || source.groups.length || source.drawRange.start !== 0 || (Number.isFinite(source.drawRange.count) && source.drawRange.count !== count)) throw new TypeError('Expected complete triangle geometry without material groups');
  if (Object.keys(source.morphAttributes).length) throw new TypeError('Morph attributes are not supported');
  for (const [name, a] of Object.entries(source.attributes)) {
    if (a.isInterleavedBufferAttribute || a.isFloat16BufferAttribute || a.count !== count || !ArrayBuffer.isView(a.array)) throw new TypeError(`Unsupported ${name} attribute`);
  }
  let end = 0;
  for (const range of ranges) {
    if (typeof range.id !== 'string' || !Number.isInteger(range.start) || !Number.isInteger(range.count) || range.start < end || range.start % 3 || range.count < 0 || range.count % 3 || range.start + range.count > count) throw new TypeError('Building ranges must be ordered, nonoverlapping triangle ranges');
    end = range.start + range.count;
  }
}

/** Subtract finite oriented doorway prisms, preserving every unaffected triangle.
 * A changed result owns a new BufferGeometry; an unchanged result borrows source.
 * Call result.dispose() only after all meshes using that result have released it.
 * No source attribute, metadata, bounds, range, material, or descriptor is mutated.
 */
export function subtractPortalOpenings(source, ranges, compiled, options = {}) {
  validateSource(source, ranges);
  if (!compiled?.byBuilding) throw new TypeError('Expected compilePortalOpenings result');
  const epsilon = positive(options.epsilon ?? 1e-8, 'epsilon');
  const areaEpsilonSquared = positive(options.areaEpsilonSquared ?? 1e-18, 'areaEpsilonSquared');
  const maxOutputVertices = positive(options.maxOutputVertices ?? Math.max(source.attributes.position.count * 2, 10000), 'maxOutputVertices');
  const maxFragmentsPerTriangle = positive(options.maxFragmentsPerTriangle ?? 4096, 'maxFragmentsPerTriangle');
  const attributes = Object.entries(source.attributes), position = source.attributes.position;
  let stride = 0; const layout = attributes.map(([name, attribute]) => {
    const entry = {name, attribute, offset: stride}; stride += attribute.itemSize; return entry;
  });
  const positionOffset = layout.find(a => a.name === 'position').offset;
  const segments = [], buildingRanges = [], changedBuildingIds = new Set();
  const stats = {sourceVertices: position.count, outputVertices: 0, candidateTriangles: 0, changedTriangles: 0,
    preservedTriangles: 0, changedBuildingIds: [], ownedBytes: 0};
  function appendOriginal(start, count) {
    if (!count) return;
    const last = segments.at(-1);
    if (last && !last.vertices && last.start + last.count === start) last.count += count;
    else segments.push({start, count});
    stats.outputVertices += count;
  }
  function appendVertices(vertices) {
    if (stats.outputVertices + vertices.length > maxOutputVertices) throw new RangeError('Portal subtraction exceeded maxOutputVertices');
    if (vertices.length) segments.push({vertices, count: vertices.length});
    stats.outputVertices += vertices.length;
  }
  let cursor = 0;
  for (const range of ranges) {
    appendOriginal(cursor, range.start - cursor);
    const start = stats.outputVertices, openings = compiled.byBuilding[range.id] ?? EMPTY;
    if (!openings.length) appendOriginal(range.start, range.count);
    else for (let i = range.start; i < range.start + range.count; i += 3) {
      const nearby = openings.filter(o => triangleOverlapsBounds(position, i, o.bounds, epsilon));
      if (!nearby.length) { appendOriginal(i, 3); continue; }
      stats.candidateTriangles++;
      const triangle = [0, 1, 2].map(j => {
        const vertex = [];
        for (const {attribute: a} of layout) for (let k = 0; k < a.itemSize; k++) vertex.push(a.array[(i + j) * a.itemSize + k]);
        return vertex;
      });
      let fragments = [triangle];
      for (const opening of nearby) {
        fragments = fragments.flatMap(poly => subtractPolygon(poly, opening, positionOffset, epsilon, areaEpsilonSquared));
        if (fragments.length > maxFragmentsPerTriangle) throw new RangeError('Portal subtraction exceeded maxFragmentsPerTriangle');
      }
      if (fragments.length === 1 && fragments[0] === triangle) { appendOriginal(i, 3); continue; }
      const vertices = [];
      for (const polygon of fragments) for (let j = 1; j < polygon.length - 1; j++) {
        const tri = [polygon[0], polygon[j], polygon[j + 1]];
        if (areaSquared(...tri, positionOffset) > areaEpsilonSquared) vertices.push(...tri);
      }
      appendVertices(vertices); stats.changedTriangles++; changedBuildingIds.add(range.id);
    }
    buildingRanges.push(Object.freeze({...range, start, count: stats.outputVertices - start}));
    cursor = range.start + range.count;
  }
  appendOriginal(cursor, position.count - cursor);
  stats.preservedTriangles = position.count / 3 - stats.changedTriangles;
  stats.changedBuildingIds = Object.freeze([...changedBuildingIds].sort());
  const changed = stats.changedTriangles > 0;
  let geometry = source;
  if (changed) {
    if (stats.outputVertices > maxOutputVertices) throw new RangeError('Portal subtraction exceeded maxOutputVertices');
    geometry = new BufferGeometry();
    for (const {name, attribute: a, offset} of layout) {
      const values = new a.array.constructor(stats.outputVertices * a.itemSize); let target = 0;
      for (const segment of segments) {
        if (segment.vertices) for (const vertex of segment.vertices) {
          for (let k = 0; k < a.itemSize; k++) values[target++] = vertex[offset + k];
        } else {
          const chunk = a.array.subarray(segment.start * a.itemSize, (segment.start + segment.count) * a.itemSize);
          values.set(chunk, target); target += chunk.length;
        }
      }
      const attribute = new BufferAttribute(values, a.itemSize, a.normalized);
      attribute.name = a.name; attribute.setUsage(a.usage); attribute.gpuType = a.gpuType;
      geometry.setAttribute(name, attribute);
    }
    geometry.name = source.name;
    geometry.userData = {...source.userData, buildingRanges};
    geometry.computeBoundingBox(); geometry.computeBoundingSphere();
    stats.ownedBytes = bytes(geometry);
  }
  let disposed = false;
  return Object.freeze({geometry, buildingRanges: Object.freeze(buildingRanges), changed, stats: Object.freeze(stats),
    get disposed() { return disposed; },
    dispose() { if (!disposed) { if (changed) geometry.dispose(); disposed = true; } }});
}

/** One owner per immutable descriptor snapshot. Warm patch calls reuse geometry.
 * No automatic eviction: callers may still have meshes using cached output.
 * Restore/detach those meshes before release(source), clear(), or dispose().
 * Build overview by merging patched chunks (returned ranges supply new offsets),
 * and extract selected shells from those same outputs. Alternatively patch the
 * original overview with original offset-adjusted ranges for identical vertices.
 */
export class PortalShellGeometryOwner {
  constructor(compiled, options = {}) {
    if (!compiled?.byBuilding) throw new TypeError('Expected compilePortalOpenings result');
    this.compiled = compiled; this.options = {...options}; this.cache = new Map();
    this.maxEntries = positive(options.maxEntries ?? 4096, 'maxEntries');
    this.maxBytes = positive(options.maxBytes ?? 128 * 1024 * 1024, 'maxBytes');
    this.ownedBytes = 0; this.builds = 0; this.hits = 0; this.disposed = false;
  }
  patch(source, ranges) {
    if (this.disposed) throw new Error('PortalShellGeometryOwner is disposed');
    const key = JSON.stringify(ranges), entry = this.cache.get(source);
    if (entry && !entry.result.disposed) {
      if (entry.key !== key) throw new Error('Release source before changing its building ranges');
      this.hits++; return entry.result;
    }
    if (entry) this.release(source);
    if (this.cache.size >= this.maxEntries) throw new RangeError('Portal shell cache exceeded maxEntries; release unused sources');
    const result = subtractPortalOpenings(source, ranges, this.compiled, this.options);
    if (this.ownedBytes + result.stats.ownedBytes > this.maxBytes) { result.dispose(); throw new RangeError('Portal shell cache exceeded maxBytes; release unused sources'); }
    this.cache.set(source, {key, result}); this.ownedBytes += result.stats.ownedBytes; this.builds++;
    return result;
  }
  release(source) {
    const entry = this.cache.get(source);
    if (!entry) return false;
    this.cache.delete(source); this.ownedBytes -= entry.result.stats.ownedBytes; entry.result.dispose(); return true;
  }
  clear() { for (const source of this.cache.keys()) this.release(source); }
  dispose() { this.clear(); this.disposed = true; }
  get stats() { return {entries: this.cache.size, ownedBytes: this.ownedBytes, builds: this.builds, hits: this.hits, disposed: this.disposed}; }
}
