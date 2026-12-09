// Node에서 도는 시험·도구가 app/data의 자치구 자료를 브라우저(app/js/data.js)와 같은 모양으로 읽는다.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const readJson = rel => JSON.parse(readFileSync(path.join(ROOT, rel), 'utf8'));
const optional = rel => (existsSync(path.join(ROOT, rel)) ? readJson(rel) : null);

// 저장소 밖(임시 폴더 등)의 자치구 폴더도 같은 모양으로 읽는다
export function loadDistrictFromDir(folder, id = path.basename(folder)) {
  const read = name => { const file = path.join(folder, name); return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null; };
  const residentsFile = read('residents.json'), candidatesFile = read('candidates.json');
  const candidates = candidatesFile?.candidates ?? [], residents = residentsFile?.residents ?? [];
  return {
    id, residents, residentById: new Map(residents.map(r => [r.id, r])),
    model: residentsFile?.model ?? null, population: residentsFile?.population ?? null,
    stations: read('existing_stations.json')?.stations ?? [],
    candidates, candidateById: new Map(candidates.map((c, index) => [c.id, { ...c, index }])),
    candidateRules: candidatesFile?.rules ?? null,
    routes: read('routes.json')?.routes ?? {},
    summary: read('precomputed_summary.json'),
    name: id, boundary: read('boundary.geojson'), dongs: read('dongs.geojson'), zones: read('exclusion_masks.geojson'),
  };
}

export function loadDistrictFromDisk(id) {
  const dir = `app/data/districts/${id}/`;
  const residentsFile = optional(dir + 'residents.json');
  const candidatesFile = optional(dir + 'candidates.json');
  const candidates = candidatesFile?.candidates ?? [];
  const residents = residentsFile?.residents ?? [];
  return {
    id, residents, residentById: new Map(residents.map(r => [r.id, r])),
    model: residentsFile?.model ?? null, population: residentsFile?.population ?? null,
    stations: optional(dir + 'existing_stations.json')?.stations ?? [],
    candidates, candidateById: new Map(candidates.map((c, index) => [c.id, { ...c, index }])),
    candidateRules: candidatesFile?.rules ?? null,
    routes: optional(dir + 'routes.json')?.routes ?? {},
    summary: optional(dir + 'precomputed_summary.json'),
    // 지도에 직접 찍은 지점의 심사(engine/review.js)가 쓰는 도형
    name: readJson('app/data/app-config.json').districts.find(d => d.id === id)?.name ?? id,
    boundary: optional(dir + 'boundary.geojson'), dongs: optional(dir + 'dongs.geojson'), zones: optional(dir + 'exclusion_masks.geojson'),
  };
}

export const loadParams = () => readJson('app/data/model-params.json');
