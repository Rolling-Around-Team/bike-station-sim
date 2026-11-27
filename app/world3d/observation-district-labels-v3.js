// View-only place context from supplied geographic boundaries. The recorded
// source coordinate, source place name and synthetic room identity are untouched.
// Coordinates within 0.25 m of any boundary, in an overlap, or outside the
// supplied polygons receive no district label. This is not address geocoding.
const cache = new WeakMap(), boundaryMarginM = .25;
const project = point => [(point[0] - 126.83) * 88160, (37.565 - point[1]) * 111320];
const validPoint = point => Array.isArray(point) && point.length >= 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]) && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90;
function prepare(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.features)) return null;
  const previous = cache.get(data);
  if (previous?.features === data.features) return previous;
  const prepared = {features: data.features, records: [], coordinates: new Map(), valid: true};
  for (const feature of data.features) {
    const geometry = feature?.geometry, name = feature?.properties?.name, sourceId = feature?.properties?.source_id;
    const polygons = geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : null;
    if (!polygons?.length || typeof name !== 'string' || !name.trim() || typeof sourceId !== 'string' || !sourceId) {prepared.valid = false; break;}
    const records = [];
    for (const polygon of polygons) {
      if (!polygon?.length || polygon.some(ring => !Array.isArray(ring) || ring.length < 4 || !ring.every(validPoint) || ring[0][0] !== ring.at(-1)[0] || ring[0][1] !== ring.at(-1)[1])) {prepared.valid = false; break;}
      records.push(polygon.map(ring => ring.map(project)));
    }
    if (!prepared.valid) break;
    prepared.records.push({name, sourceId, polygons: records});
  }
  cache.set(data, prepared); return prepared;
}
function inRing(point, ring) {
  let inside = false;
  for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1], b = ring[i], dx = b[0] - a[0], dz = b[1] - a[1], length = dx * dx + dz * dz;
    const t = length ? Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / length)) : 0;
    if (Math.hypot(point[0] - a[0] - t * dx, point[1] - a[1] - t * dz) <= boundaryMarginM) return {boundary: true, inside: false};
    if ((a[1] > point[1]) !== (b[1] > point[1]) && point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return {boundary: false, inside};
}
export function verifiedDistrictForSpace(space, districts) {
  const coordinate = space?.source_coordinate;
  if (!validPoint(coordinate)) return null;
  const prepared = prepare(districts); if (!prepared?.valid) return null;
  const key = coordinate.slice(0, 2).join(','), known = prepared.coordinates.get(key);
  if (known !== undefined) return known ? {...known} : null;
  const point = project(coordinate), matches = []; let uncertain = false;
  for (const record of prepared.records) {
    let contains = false;
    for (const polygon of record.polygons) {
      const rings = polygon.map(ring => inRing(point, ring));
      if (rings.some(ring => ring.boundary)) {uncertain = true; break;}
      if (rings[0].inside && !rings.slice(1).some(ring => ring.inside)) contains = true;
    }
    if (uncertain) break;
    if (contains) matches.push(record);
  }
  const match = !uncertain && matches.length === 1 ? {name: matches[0].name, sourceId: matches[0].sourceId, basis: 'supplied_boundary_and_recorded_source_coordinate'} : null;
  if (prepared.coordinates.size >= 512) prepared.coordinates.clear();
  prepared.coordinates.set(key, match); return match ? {...match} : null;
}
