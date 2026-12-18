import {modelScale, volumePolygons, type BuildingVolume} from './architecture.ts';
import {createWalkable,type WalkableVestibule} from './navigation.ts';
import {groundHeight, insideRing, type Building, type CampusScene, type Point, type Polygon} from './scene.ts';

export interface EntranceSpec {
  id: string;
  near: Point;
  facing: number;
  label?: string;
  width?: number;
  height?: number;
  threshold?: number;
  floor?: number;
  estimated?: boolean;
  landmarkId?: string;
  recess?: number;
  canopy?: number | {depth:number; width:number; bays:number}
    | {depth:number; width:number; rise:number; tint:string};
  portal?: EntrancePortal;
}

interface EntrancePortal {
  doorWidth: number;
  doorHeight: number;
  leaves?: number;
  glazed?: boolean;
  kickPlate?: boolean;
  /** Keep the clear opening free. The building's passage continues behind the jambs. */
  through?: boolean;
}

export interface BuildingEntrance {
  building: Building;
  id: string;
  label: string;
  point: Point;
  normal: Point;
  approach: Point;
  base: number;
  width: number;
  height: number;
  estimated: boolean;
  landmarkId?: string;
  canopy?: EntranceSpec['canopy'];
  portal?: EntrancePortal;
  recess?: {depth:number; volume:BuildingVolume; edge:[Point,Point]};
}

export function entrancePosition({point:[x,y],normal:[nx,ny]}:BuildingEntrance,lateral:number,depth:number):Point {
  return [x-ny*lateral+nx*depth,y+nx*lateral+ny*depth];
}

/** Counterclockwise footprint, shared by terrain cuts and intermediate floor slabs. */
export function recessOutline(entry:BuildingEntrance) {
  const w=entry.width/2, d=-entry.recess!.depth;
  return [entrancePosition(entry,-w,0),entrancePosition(entry,w,0),
    entrancePosition(entry,w,d),entrancePosition(entry,-w,d)];
}

// A shallow recessed entrance has its own floor and a closed back.
// Through passages instead use the continuous floor of the gallery.
export function walkVestibules(entries:BuildingEntrance[]):WalkableVestibule[] {
  return entries.flatMap(entry=>{
    if(!entry.portal || entry.portal.through || !entry.recess) return [];
    const depth=entry.recess.depth,half=entry.width/2;
    const rectangle=(width:number,front:number,back:number)=>[
      entrancePosition(entry,-width,back),entrancePosition(entry,width,back),
      entrancePosition(entry,width,front),entrancePosition(entry,-width,front),
    ];
    return [{
      buildingId:entry.building.id,height:entry.base,
      floor:rectangle(half-.24,.15,-depth+.28),door:rectangle(half,-depth+.28,-depth-.42),
    }];
  });
}

export function entranceCoordinates({point:[x,y],normal:[nx,ny]}:BuildingEntrance,[px,py]:Point):Point {
  return [-(px-x)*ny+(py-y)*nx,(px-x)*nx+(py-y)*ny];
}

type Wall = {a:Point; b:Point; normal:Point; length:number; polygon:Polygon; volume?:BuildingVolume};
type WallPlan = {polygon:Polygon; volume?:BuildingVolume};
const offset = ([x,y]: Point,[dx,dy]: Point, distance: number): Point => [x+dx*distance,y+dy*distance];
const distance = (a: Point,b: Point) => Math.hypot(a[0]-b[0],a[1]-b[1]);

function walls(plans: WallPlan[]) {
  return plans.flatMap(({polygon,volume}) => polygon.flatMap((ring) => ring.slice(1).flatMap((b,i): Wall[] => {
    const a = ring[i];
    const length = distance(a,b);
    return length < .6 ? [] : [{a,b,length,polygon,volume,normal:[(b[1]-a[1])/length,(a[0]-b[0])/length]}];
  })));
}

function closest(point: Point, a: Point, b: Point, margin = 0): Point {
  const dx = b[0]-a[0], dy = b[1]-a[1];
  const along = ((point[0]-a[0])*dx + (point[1]-a[1])*dy)/(dx*dx + dy*dy || 1);
  const t = Math.max(margin,Math.min(1-margin,along));
  return [a[0]+dx*t,a[1]+dy*t];
}

const contains = (point: Point,[outer,...holes]: Polygon) =>
  insideRing(point,outer) && !holes.some((hole) => insideRing(point,hole));

export function campusEntrances(scene: CampusScene): BuildingEntrance[] {
  const walkable = createWalkable(scene);
  const roads = scene.roads.flatMap(({points}) => points.slice(1).map((b,i) => [points[i],b] as const));
  return scene.buildings.flatMap((building) => {
    if (!building.campus || building.status || building.duplicateOf || building.partOf ||
      building.height < 3 || building.entrances?.length === 0) return [];

    function resolve(spec?: EntranceSpec): BuildingEntrance | null {
      const threshold = spec?.floor === undefined ? (spec?.threshold ?? .96) : (spec.floor-building.base)/modelScale(building);
      const atDoorHeight = building.model?.volumes.filter((v) =>
        (v.bottom ?? 0) < threshold+.6 && v.top > threshold+1.65);
      const plans: WallPlan[] = atDoorHeight?.length
        ? atDoorHeight.flatMap((volume) => volumePolygons(building,volume).map((polygon) => ({polygon,volume})))
        : building.polygons.map((polygon) => ({polygon}));
      const angle = (spec?.facing ?? 0)*Math.PI/180;
      const direction: Point = [Math.sin(angle),Math.cos(angle)];
      let best: BuildingEntrance | null = null, bestScore = Infinity;
      for (const {a,b,normal,length,polygon,volume} of walls(plans)) {
        if (!spec && length < 3) continue;
        const width = spec?.width ?? Math.min(3,length*.68);
        if (spec?.recess && (!volume || width+.18 >= length)) continue;
        const point = spec ? closest(spec.near,a,b,spec.recess ? (width+.12)/(2*length) : .03)
          : [(a[0]+b[0])/2,(a[1]+b[1])/2] as Point;
        const here = offset(point,normal,.6);
        if (plans.some(({polygon:other}) => other !== polygon && contains(here,other))) continue;
        const approach = [1.8,3,4.5].map((step) => offset(point,normal,step)).find(walkable);
        if (!approach) continue;
        const base = spec?.floor ?? groundHeight(scene.terrain,...point)+threshold;
        const height = spec?.height ?? Math.min(2.8,building.height*.78);
        if (spec?.recess && volume && building.base + volume.top*modelScale(building) < base+height+.10) continue;
        const alignment = normal[0]*direction[0]+normal[1]*direction[1];
        let score: number;
        if (spec) {
          const error = distance(point,spec.near);
          if (alignment < .45 || error > 14) continue;
          score = error + (1-alignment)*5;
        } else {
          let roadDistance = 100;
          for (const [from,to] of roads) {
            if (approach[0] < Math.min(from[0],to[0])-roadDistance || approach[0] > Math.max(from[0],to[0])+roadDistance ||
                approach[1] < Math.min(from[1],to[1])-roadDistance || approach[1] > Math.max(from[1],to[1])+roadDistance) continue;
            roadDistance = Math.min(roadDistance,distance(approach,closest(approach,from,to)));
          }
          score = roadDistance - .22*Math.min(length,24);
        }
        if (score >= bestScore) continue;
        bestScore = score;
        best = {building,id:spec?.id ?? 'main',label:spec?.label ?? '主入口',point,normal,approach,
          base,width,height,estimated:!spec || !!spec.estimated,landmarkId:spec?.landmarkId,canopy:spec?.canopy,
          portal:spec?.portal,
          recess:spec?.recess && volume ? {depth:spec.recess,volume,edge:[a,b]} : undefined};
      }
      return best;
    }

    const surveyed = (building.entrances ?? []).flatMap((spec) => resolve(spec) ?? []);
    return surveyed.length ? surveyed : resolve() ?? [];
  });
}
