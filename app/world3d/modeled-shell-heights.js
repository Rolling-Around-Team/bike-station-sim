// Display-only envelopes for synthetic indoor floors. These heights are not
// observations and must never be written back to the source building features.
const positive = value => typeof value === 'number' && Number.isFinite(value) && value > 0;
const lookup = (collection, id) => collection instanceof Map ? collection.get(id) : collection?.[id];
const values = collection => collection instanceof Map ? [...collection.values()] : Array.isArray(collection) ? collection : Object.values(collection ?? {});

/**
 * Return a building-id-sorted Map of synthetic minimum shell heights in metres.
 * Accepts a coupled bundle, a raw spaces dictionary/array/Map, a single space,
 * or an exact geometry companion. Only explicitly unknown source heights enter
 * this map; an observed height remains the geometry owner's authority.
 */
export function collectModeledHeightRequirements(input) {
  const spaces = input?.policies
    ? ['baseline', 'scenario'].flatMap(policy => values(input.policies[policy]?.spaces))
    : input?.spaces_by_geometry_hash ? values(input.spaces_by_geometry_hash)
    : input?.spaces ? values(input.spaces)
    : input?.building_id ? [input] : values(input);
  const requirements = new Map();
  for (const space of spaces) {
    if (!space || typeof space.building_id !== 'string' || !space.building_id || space.assumptions?.source_height_known !== false) continue;
    const modeled = space.assumptions?.modeled_height_m ?? space.modeled_height_m;
    const floors = Number.isInteger(space.floor_count) && space.floor_count > 0 && positive(space.floor_height_m)
      ? space.floor_count * space.floor_height_m : 0;
    const height = Math.max(positive(modeled) ? modeled : 0, Number.isFinite(floors) ? floors : 0);
    if (height > 0) requirements.set(space.building_id, Math.max(requirements.get(space.building_id) ?? 0, height));
  }
  return new Map([...requirements].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Raise eligible nonoverlapping vertex ranges about Y=0, preserving X/Z and
 * every other geometry attribute. Ranges use vertex offsets (not index offsets).
 * Metadata is Map/object id -> {height, sourceHeightKnown}; heightKnown is an
 * accepted alias. Only an explicit false allows changing a displayed height.
 *
 * The returned geometry is borrowed when changed=false. When changed=true it
 * is an independently owned clone; call the idempotent result.dispose() after
 * detaching it. This helper owns no source geometry, cache, scene, or metadata.
 */
export function raiseUnknownBuildingShells(sourceGeometry, buildingRanges, buildingMetadata, requirements) {
  const position = sourceGeometry?.getAttribute?.('position');
  if (!sourceGeometry?.isBufferGeometry || !position || position.itemSize !== 3 || position.normalized) {
    throw new TypeError('Modeled shell heights require a BufferGeometry with unnormalized XYZ positions');
  }
  if (!Array.isArray(buildingRanges)) throw new TypeError('Building ranges must be an array of vertex ranges');
  const sorted = [...buildingRanges].sort((a, b) => a.start - b.start);
  let end = 0;
  for (const range of sorted) {
    if (!range || typeof range.id !== 'string' || !Number.isInteger(range.start) || !Number.isInteger(range.count)
      || range.start < 0 || range.count < 0 || range.start + range.count > position.count) {
      throw new RangeError('Invalid building vertex range');
    }
    if (range.count && range.start < end) throw new RangeError('Building vertex ranges must not overlap');
    end = Math.max(end, range.start + range.count);
  }
  const stats = {
    classification: 'synthetic_modeled_shell_height_not_observed',
    inputVertices: position.count, examinedRanges: buildingRanges.length,
    changedRanges: 0, changedVertices: 0, changedBuildingIds: [], adjustments: [], diagnostics: [],
  };
  const adjustments = [];
  for (const range of sorted) {
    const required = lookup(requirements, range.id);
    if (required == null || !range.count) continue;
    const metadata = lookup(buildingMetadata, range.id), height = metadata?.height;
    const diagnose = (code, extra = {}) => stats.diagnostics.push(Object.freeze({code, buildingId: range.id, requestedHeight: required, displayedHeight: height ?? null, ...extra}));
    if (!positive(required)) { diagnose('invalid_modeled_height'); continue; }
    // A conflicting true flag always wins over a false alias.
    if (metadata?.sourceHeightKnown === true || metadata?.heightKnown === true) {
      diagnose('known_source_height_protected', {conflict: positive(height) && required > height});
      continue;
    }
    if (!(metadata?.sourceHeightKnown === false || metadata?.heightKnown === false)) {
      diagnose('source_height_unknown_not_explicit'); continue;
    }
    if (!positive(height)) { diagnose('invalid_displayed_height'); continue; }
    if (required <= height) continue;
    let minY = Infinity, maxY = -Infinity, valid = true;
    for (let i = range.start; i < range.start + range.count; i++) {
      const y = position.getY(i);
      if (!Number.isFinite(y)) valid = false;
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    const tolerance = Math.max(1e-5, height * 1e-6);
    if (!valid || Math.abs(maxY - height) > tolerance || Math.abs(minY) > tolerance) {
      diagnose('source_geometry_height_mismatch', {geometryMinY: minY, geometryMaxY: maxY}); continue;
    }
    adjustments.push({range, height, required, scale: required / height});
  }
  const changed = adjustments.length > 0, geometry = changed ? sourceGeometry.clone() : sourceGeometry;
  if (changed) {
    const target = geometry.getAttribute('position');
    for (const {range, height, required, scale} of adjustments) {
      for (let i = range.start; i < range.start + range.count; i++) target.setY(i, position.getY(i) * scale);
      stats.changedRanges++; stats.changedVertices += range.count;
      stats.adjustments.push(Object.freeze({buildingId: range.id, start: range.start, count: range.count, originalHeight: height, modeledHeight: required, scale}));
    }
    target.needsUpdate = true;
    geometry.computeBoundingBox(); geometry.computeBoundingSphere();
    stats.changedBuildingIds = [...new Set(adjustments.map(({range}) => range.id))].sort();
    geometry.userData.modeledShellHeightAssumptions = {
      classification: stats.classification, observed: false,
      buildingIds: [...stats.changedBuildingIds],
    };
  }
  for (const key of ['changedBuildingIds', 'adjustments', 'diagnostics']) Object.freeze(stats[key]);
  let disposed = false;
  return Object.freeze({geometry, changed, stats: Object.freeze(stats), dispose() {
    if (changed && !disposed) { disposed = true; geometry.dispose(); }
  }});
}
