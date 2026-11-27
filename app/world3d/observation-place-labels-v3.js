// Human-readable identifiers for synthetic rooms. Numbers come from the whole
// current result, never the changing order/count of its visible occupants.
const catalogs = new WeakMap();
const category = space => ['school', 'study', 'education'].includes(space.place_kind) ? 'education' : ['home', 'work'].includes(space.place_kind) ? space.place_kind : 'other';
const names = {home: '합성 주거', work: '합성 직장', education: '합성 학습공간', other: '합성 생활공간'};

export function syntheticSpaceLabel(space, bundle) {
  const id = String(space.space_id ?? ''), kind = category(space);
  if (!bundle?.policies) return names[kind] + ' 01';
  const sources = ['baseline', 'scenario'].map(key => bundle.policies[key]?.spaces ?? null);
  const size = sources.reduce((total, source) => total + Object.keys(source ?? {}).length, 0);
  let catalog = catalogs.get(bundle);
  if (!catalog || catalog.sources.some((source, i) => source !== sources[i]) || catalog.size !== size || !catalog.labels.has(id)) {
    const all = new Map();
    for (const source of sources) for (const item of Object.values(source ?? {})) if (item?.space_id) all.set(String(item.space_id), item);
    all.set(id, space);
    const counts = {home: 0, work: 0, education: 0, other: 0}, labels = new Map();
    for (const key of [...all.keys()].sort()) {
      const type = category(all.get(key)), number = String(++counts[type]).padStart(2, '0');
      labels.set(key, names[type] + ' ' + number);
    }
    catalog = {sources, size, labels}; catalogs.set(bundle, catalog);
  }
  return catalog.labels.get(id);
}
