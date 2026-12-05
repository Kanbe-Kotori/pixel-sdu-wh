import type {Building, Point, Polygon} from './scene.ts';

export type BoxPlan = [east:number, north:number, width:number, depth:number, bearing?:number];
type Facade = 'windows' | 'ribbon' | 'glass' | 'fins' | 'slots';

export interface FacadeBand {
  from: number;
  to: number;
  bottom: number;
  top: number;
  bays?: number;
  gap?: number;
  tint?: string;
  arch?: boolean;
}

export interface FacadeOverride {
  edge: [Point,Point];
  bands: FacadeBand[];
}

export interface BuildingVolume {
  box?: BoxPlan;
  ring?: Point[];
  bottom?: number;
  top: number;
  floors?: number;
  facade?: Facade;
  spacing?: number;
  wall?: string;
  roof?: string;
  eaves?: number;
  walkableTop?: boolean;
  facades?: FacadeOverride[];
}

export interface BuildingModel {
  wall: string;
  roof: string;
  glass: string;
  volumes: BuildingVolume[];
  passages?: Point[][];
  review?: string;
}

export interface CampusFixture {
  kind: 'granite' | 'motto' | 'hang' | 'map-board' | 'display' | 'bust' | 'tablet' | 'quotation'
    | 'glass-kiosk' | 'utility-room' | 'figure' | 'seated-figure' | 'loop' | 'road-sign' | 'bleachers'
    | 'plaza-star' | 'plaza-compass' | 'flagpole';
  at: Point;
  width: number;
  depth: number;
  height: number;
  bearing?: number;
  tint?: string;
  landmarkId?: string;
}

export type CampusGroundDetail =
  | {kind:'path' | 'steps' | 'parking' | 'plaza'; points:Point[]; width:number}
  | {kind:'paving'; points:Point[]; tint:string; rise?:number};

export interface CampusSign {
  at: Point;
  elevation: number;
  size: [width:number, height:number];
  text: string;
  bearing?: number;
  ink: string;
  backing?: string;
  vertical?: boolean;
}

export interface SportGround {
  id: string;
  kind: 'surface' | 'track' | 'football' | 'practice' | 'basketball' | 'tennis' | 'badminton' | 'volleyball';
  plan: BoxPlan;
  tone: 'turquoise' | 'rust' | 'grass' | 'hard' | 'sand' | 'blue';
  buildingId?: string;
  shape?: 'oval';
  equipment?: boolean;
}

export function boxRing([x,y,width,depth,bearing = 0]: BoxPlan): Point[] {
  const angle = bearing * Math.PI / 180;
  const c = Math.cos(angle), s = Math.sin(angle);
  const u = width/2, v = depth/2;
  return [[-u,-v],[u,-v],[u,v],[-u,v],[-u,-v]].map(([a,b]) =>
    [x + a*c - b*s,y + a*s + b*c]);
}

export function volumePolygons(building: Building, volume: BuildingVolume): Polygon[] {
  if (volume.box) return [[boxRing(volume.box)]];
  if (volume.ring) return [[volume.ring]];
  return building.polygons;
}

export function modelScale(building: Building) {
  return building.model ? building.height / Math.max(...building.model.volumes.map(({top}) => top)) : 1;
}
