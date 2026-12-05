import {modelScale, volumePolygons} from './architecture.ts';
import { gateForBuilding, groundHeight, insideRing, travelKey, type CampusScene, type Point, type Polygon } from './scene.ts';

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
      return { polygons, passages, bounds: [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)] };
    });

  return (point: Point) => insideRing(point, scene.boundary) &&
    !vestibules.some(({door})=>insideRing(point,door)) &&
    !barriers.some(({ bounds: [west, south, east, north], polygons, passages }) =>
      point[0] >= west && point[0] <= east && point[1] >= south && point[1] <= north &&
      polygons.some((polygon) => inside(point, polygon)) && !passages.some((ring) => insideRing(point,ring)));
}

export function createWalkElevation(scene: CampusScene) {
  const steps = scene.buildings.flatMap((building) => building.status === 'demolished' || building.duplicateOf ? []
    : (building.model?.volumes ?? []).filter((volume) => volume.walkableTop)
      .map((volume) => ({polygons:volumePolygons(building,volume),height:building.base+volume.top*modelScale(building)})));
  return (point: Point) => {
    let height = groundHeight(scene.terrain,...point);
    for (const step of steps) {
      if (step.height > height && step.polygons.some((polygon) => inside(point,polygon))) height = step.height;
    }
    return height;
  };
}
