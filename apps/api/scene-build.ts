import { groundHeight, insideRing, travelKey, type Building, type CampusScene, type Point } from '../../packages/contracts/scene.ts';
import { createWalkable, travelTargets } from '../../packages/contracts/navigation.ts';
import type { SceneChange } from '../../packages/contracts/publication.ts';

function crossing(a: Point, b: Point, c: Point, d: Point) {
  const turn = (p: Point, q: Point, r: Point) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const between = (p: Point, q: Point, r: Point) => r.every((v, i) => v >= Math.min(p[i], q[i]) && v <= Math.max(p[i], q[i]));
  const abC = turn(a,b,c), abD = turn(a,b,d), cdA = turn(c,d,a), cdB = turn(c,d,b);
  return (abC * abD < 0 && cdA * cdB < 0) ||
    (abC === 0 && between(a,b,c)) || (abD === 0 && between(a,b,d)) ||
    (cdA === 0 && between(c,d,a)) || (cdB === 0 && between(c,d,b));
}

function footprint(scene: CampusScene, input: Point[]) {
  const [west,south,east,north] = scene.terrain.bounds;
  if (input.some(([x,y]) => x < west || x > east || y < south || y > north)) throw new Error('轮廓顶点超出场景范围。');
  const vertices = input.map(([x,y]): Point => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
  const same = (a: Point, b: Point) => a[0] === b[0] && a[1] === b[1];
  if (same(vertices[0], vertices[vertices.length - 1])) vertices.pop();
  const count = vertices.length;
  if (count < 3 || new Set(vertices.map((p) => p.join(','))).size !== count) throw new Error('轮廓需要至少三个不同的顶点，且顶点不能重复。');
  let twiceArea = 0, eastSum = 0, northSum = 0;
  for (let i = 0; i < count; i++) {
    const a = vertices[i], b = vertices[(i + 1) % count];
    for (let j = i + 2; j < count; j++) {
      if (i === 0 && j === count - 1) continue;
      if (crossing(a,b,vertices[j],vertices[(j + 1) % count])) throw new Error('轮廓边相交或重叠。');
    }
    const cross = a[0] * b[1] - b[0] * a[1];
    twiceArea += cross;
    eastSum += (a[0] + b[0]) * cross;
    northSum += (a[1] + b[1]) * cross;
  }
  if (Math.abs(twiceArea) < 2) throw new Error('轮廓面积须达到 1 平方米。');
  const center: Point = [eastSum / (3 * twiceArea), northSum / (3 * twiceArea)];
  if (twiceArea < 0) vertices.reverse();
  const polygons = [[ [...vertices, vertices[0]] ]];
  return { polygons, center, area: Math.round(Math.abs(twiceArea) / 2),
    base: Math.round(groundHeight(scene.terrain,...center) * 100) / 100 };
}

export function buildRevision(base: CampusScene, change: SceneChange) {
  const { buildingId, edits, newName } = change;
  const before = base.buildings.find(({ id }) => id === buildingId) ?? null;
  const geometry = edits.footprint && footprint(base,edits.footprint);
  let after: Building;
  if (before) {
    if (geometry && (before.polygons.length !== 1 || before.polygons[0].length !== 1)) {
      throw new Error('这栋建筑有内洞或多块轮廓，请保留原几何，待复杂轮廓编辑支持。');
    }
    after = { ...before, ...geometry };
  } else {
    if (!newName || !geometry || !edits.height) throw new Error('缺楼须填写名称、高度与轮廓。');
    after = { ...geometry, id: buildingId, sourceId: buildingId, name: newName,
      height: 0, levels: null, heightSource: 'reviewed', landmark: null, updated: null,
      campus: insideRing(geometry.center,base.boundary) };
  }
  if (edits.campus !== undefined) after.campus = edits.campus;
  if (edits.status === 'existing') delete after.status;
  else if (edits.status !== undefined) after.status = edits.status;
  if (edits.height) {
    const {measure,value} = edits.height;
    after.levels = measure === 'levels' ? value : after.levels;
    after.height = measure === 'levels' ? Math.round(value * 35) / 10 : value;
    after.heightSource = measure === 'levels' ? 'reviewed_levels' : 'reviewed';
  }
  if (edits.levels !== undefined) after.levels = edits.levels;
  if (before && JSON.stringify(before) === JSON.stringify(after)) throw new Error('草稿与原有数据相同。');
  const buildings = before ? base.buildings.map((b) => b.id === buildingId ? after : b) : [...base.buildings,after];
  const scene = { ...base, buildings };
  const walkable = createWalkable(scene);
  const targets = travelTargets(scene);
  scene.travelPoints = base.travelPoints.filter((point) => targets.has(travelKey(point)) && walkable(point.arrival));
  const archivedTravelPoints = base.travelPoints.filter((point) => !scene.travelPoints.includes(point))
    .map((point) => point.buildingId ?? point.landmarkId);
  return { scene, before, after, archivedTravelPoints };
}
