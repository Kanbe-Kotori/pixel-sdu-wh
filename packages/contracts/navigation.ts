import {boxRing, modelScale, volumePolygons} from './architecture.ts';
import { gateForBuilding, groundHeight, insideRing, travelKey, type CampusScene, type Point, type Polygon } from './scene.ts';
import {createSiteElevation, stairPlan} from './site.ts';

const inside = (point: Point, [outer, ...holes]: Polygon) =>
  insideRing(point, outer) && !holes.some((hole) => insideRing(point, hole));

export function travelTargets(scene: CampusScene) {
  const buildings = new Set(scene.buildings.filter((b) => b.campus && b.status !== 'demolished' && !b.duplicateOf && !b.partOf).map(({id}) => id));
  return new Set([
    ...Array.from(buildings).filter((id) => !gateForBuilding(scene,id)).map((buildingId) => travelKey({buildingId})),
    ...(scene.landmarks ?? []).filter((place) => place.point && (!place.buildingId || buildings.has(place.buildingId)))
      .map(({id}) => travelKey({landmarkId:id})),
  ]);
}

export interface WalkableVestibule {
  buildingId: string;
  floor: Point[];
  door: Point[];
}

export function createWalkable(scene: CampusScene, vestibules: WalkableVestibule[] = []) {
  const passagesByBuilding = new Map<string,Point[][]>();
  for (const {buildingId,floor} of vestibules) {
    passagesByBuilding.set(buildingId,[...(passagesByBuilding.get(buildingId) ?? []),floor]);
  }
  const barriers = [...scene.buildings.filter(({status,duplicateOf}) => status !== 'demolished' && !duplicateOf),
    ...scene.land.filter((land) => ['water', 'coast'].includes(land.kind))]
    .map((feature) => {
      const {polygons} = feature;
      const passages = 'campus' in feature
        ? [...(feature.model?.passages ?? []),...(passagesByBuilding.get(feature.id) ?? [])] : [];
      const outer = polygons.flatMap((polygon) => polygon[0]);
      const x = outer.map(([value]) => value), y = outer.map(([, value]) => value);
      const water = 'kind' in feature && feature.kind === 'water';
      return {polygons,passages,water,bounds:[Math.min(...x),Math.min(...y),Math.max(...x),Math.max(...y)]};
    });
  const guards = (scene.site?.railings ?? []).flatMap(({points}) => points.slice(1).map((b,i) => [points[i],b] as const));
  for (const curb of scene.streets?.curbs ?? []) {
    if (curb.masonry) guards.push(...curb.points.slice(1).map((p,i) => [curb.points[i],p] as const));
  }
  for (const stairs of scene.site?.stairs ?? []) {
    if (!stairs.handrail) continue;
    const plan = stairPlan(stairs);
    for (const side of [-.5,.5]) guards.push([plan.point(0,side),plan.point(1,side)]);
  }
  const decks = (scene.site?.terraces ?? []).filter(terrace => terrace.overWater);
  const plinths = (scene.fixtures ?? []).filter(({kind}) => kind === 'motto' || kind === 'hang' || kind === 'stone-bollard' || kind === 'notice-case')
    .map(({at,width,depth,bearing}) => boxRing([...at,width * 1.06,depth * 1.06,bearing]));
  const onGuard = ([x,y]: Point) => guards.some(([[ax,ay],[bx,by]]) => {
    const dx = bx - ax, dy = by - ay;
    const along = Math.max(0,Math.min(1,((x-ax)*dx + (y-ay)*dy)/(dx*dx + dy*dy || 1)));
    return Math.hypot(x-ax-dx*along,y-ay-dy*along) < .33;
  });

  return (point: Point) => insideRing(point, scene.boundary) &&
    !onGuard(point) &&
    !plinths.some((ring) => insideRing(point,ring)) &&
    !vestibules.some(({door})=>insideRing(point,door)) &&
    !barriers.some(({ bounds: [west, south, east, north], polygons, passages, water }) =>
      point[0] >= west && point[0] <= east && point[1] >= south && point[1] <= north &&
      polygons.some((polygon) => inside(point, polygon)) && !passages.some((ring) => insideRing(point,ring)) &&
      !(water && decks.some(({outline}) => insideRing(point,outline))));
}

export function createWalkElevation(scene: CampusScene) {
  const siteHeight = createSiteElevation(scene);
  const steps = scene.buildings.flatMap((building) => building.status === 'demolished' || building.duplicateOf ? []
    : (building.model?.volumes ?? []).filter((volume) => volume.walkableTop)
      .map((volume) => ({polygons:volumePolygons(building,volume),height:building.base+volume.top*modelScale(building)})));
  return (point: Point) => {
    let height = siteHeight(point) ?? groundHeight(scene.terrain,...point) + .96;
    for (const step of steps) {
      if (step.height > height && step.polygons.some((polygon) => inside(point,polygon))) height = step.height;
    }
    return height;
  };
}
