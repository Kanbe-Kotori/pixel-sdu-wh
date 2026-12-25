import type {Building, Point, Polygon} from './scene.ts';

export type BoxPlan = [east:number, north:number, width:number, depth:number, bearing?:number];
type Facade = 'windows' | 'ribbon' | 'glass' | 'fins' | 'slots';

export interface FacadeBand {
  from: number;
  to: number;
  bottom: number;
  top: number;
  bays?: number;
  subdivisions?: number;
  gap?: number;
  tint?: string;
  recess?: number;
  flush?: boolean;
  louvers?: number;
  standee?: 'naiwa';
  arch?: boolean;
  rows?: number;
  step?: number;
}

export interface FacadeOverride {
  edge: [Point,Point];
  bands: FacadeBand[];
  recess?: number;
  sill?: number;
  openEaves?: {depth:number; bays:number};
  panel?: {from:number; to:number; tint:string};
}

export type RoofFrame = {rim:Point[]; height:number; tint?:string} &
  ({center:Point; depth:number} | {inset:Point});

export interface BuildingVolume {
  box?: BoxPlan;
  ring?: Point[];
  bottom?: number;
  top: number;
  floors?: number;
  facade?: Facade;
  profile?: 'arcade' | 'splayed-piers' | 'hip' | 'sheet-gable' | 'gable' | 'roof-arch';
  spacing?: number;
  wall?: string;
  roof?: string;
  soffit?: string;
  soffitTile?: number;
  eaves?: number;
  roofRise?: number;
  hemisphericalRoof?: boolean;
  observatory?: 'fan' | 'slider';
  roofBeds?: Point[][];
  canopyStays?: [foot:Point, anchor:Point, rise:number][];
  roofFrame?: RoofFrame | RoofFrame[];
  // An inset outline can keep the upper path clear of a ground-level entrance.
  walkableTop?: boolean | Point[];
  /** Paint continues from the tread onto the front riser of a box step. */
  /** The first painted step owns the text across consecutive ascending treads. */
  stairInscription?: {text:string; rows:number; width:number};
  treadPaint?: {rise:number; spans:[from:number,to:number,tint:string][]};
  // A deck can be reached from its landing while the lower route stays usable.
  elevatedDeck?: boolean;
  blocksPassage?: boolean;
  ribbed?: boolean;
  stonePanels?: boolean;
  facades?: FacadeOverride[];
  // Signed, one-based outer-edge numbers retain the direction of asymmetric window bays.
  indexedFacades?: (Omit<FacadeOverride,'edge'> & {edges:number[]})[];
  galleryEdges?: [Point,Point][];
  galleryFloor?: number;
  galleryAccess?: {point:Point; width:number};
  // Edge indices follow the volume's exterior ring, starting at zero.
  equipment?: {edge:number; bays?:number; paired?:boolean; levels?:number; skipFloors?:number; twin?:boolean; pipes?:number; fireEscape?:boolean}[];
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
  kind: 'sit-up-bench' | 'drying-rack' | 'granite' | 'motto' | 'hang' | 'map-board' | 'display' | 'bust' | 'tablet' | 'quotation'
    | 'glass-kiosk' | 'utility-room' | 'timber-hut' | 'figure' | 'seated-figure' | 'wisdom-star' | 'road-sign' | 'bleachers'
    | 'plaza-star' | 'plaza-compass' | 'flower-box' | 'flagpole' | 'streetlight' | 'plaza-light' | 'lantern-post' | 'bench' | 'pergola'
    | 'pavilion' | 'stand-canopy' | 'stand-bench' | 'parcel-lockers' | 'gate-pier' | 'gate-canopy' | 'stone-bollard' | 'steel-bollard' | 'garden-lamp' | 'notice-case' | 'stone-seat'
    | 'fitness-bars' | 'parallel-bars' | 'sorting-bins' | 'stone-book' | 'stone-disc' | 'pierced-stone' | 'silver-bud' | 'silver-ribbon'
    | 'speed-board' | 'direction-post' | 'bamboo' | 'condenser' | 'vending-pair' | 'cycle-rails' | 'cycle-charge-shelter' | 'loading-canopy' | 'stair-shelter' | 'louvered-screen' | 'lifebuoy' | 'vine-arch' | 'inspection-cover';
  at: Point;
  width: number;
  depth: number;
  height: number;
  bearing?: number;
  tint?: string;
  landmarkId?: string;
  rise?: number;
  /** Absolute mounting level for fixtures on suspended building decks. */
  floor?: number;
  plinthHeight?: number;
  lanterns?: boolean;
  floodlights?: boolean;
  inscription?: string;
  reverseInscription?: string;
  horizontal?: boolean;
  ink?: string;
}

export type CampusGroundDetail =
  | {kind:'paver-medallion' | 'paired-slabs' | 'flagstones' | 'courtyard-tiles' | 'three-color-walk' | 'keep-clear'; points:Point[]; width:number; rise:number}
  | {kind:'brick-inlay'; points:Point[]; width:number; rise:number; panelSpacing?:number}
  | {kind:'drain'; points:Point[]; width:number; rise:number; floor?:number}
  | {kind:'utility-cover'; points:Point[]; width:number; rise:number; floor?:number}
  | {kind:'cycle-symbol'; points:Point[]; bearing:number; width:number; rise:number}
  | {kind:'path' | 'steps' | 'plaza'; points:Point[]; width:number}
  | {kind:'garden-path'; points:Point[]; width:number; rise:number; tint?:string; lanes?:'blue'|'red-blue'}
  | {kind:'parking'; points:Point[]; width:number; tint?:string; rise?:number; floor?:number; parallel?:boolean; unmarkedCycles?:boolean; markingsOnly?:boolean}
  | {kind:'paving'; points:Point[]; tint:string; rise?:number; hedgeHeight?:number};

export interface CampusSign {
  at: Point;
  elevation: number;
  buildingId?: string;
  size: [width:number, height:number];
  text: string;
  bearing?: number;
  ink: string;
  backing?: string;
  vertical?: boolean;
  artwork?: 'sdu-name';
}

export interface SportGround {
  terraceId?: string;
  id: string;
  kind: 'surface' | 'track' | 'football' | 'practice' | 'basketball' | 'tennis' | 'badminton' | 'volleyball';
  plan: BoxPlan;
  tone: 'turquoise' | 'rust' | 'grass' | 'hard' | 'sand' | 'blue' | 'sage';
  buildingId?: string;
  shape?: 'oval';
  /** Fenced area beyond the playing surface that also stays free of trees. */
  treeExclusion?: Point[];
  equipment?: boolean;
  keyTone?: SportGround['tone'];
  marked?: boolean;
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
  return building.model ? building.height / Math.max(...building.model.volumes.map(({top,roofRise = 0}) => top + roofRise)) : 1;
}

export function parkingBayCount(length: number, parallel?: boolean) {
  return parallel ? Math.floor(length/5.3) : Math.max(1,Math.round(length/2.65));
}
