import type {BuildingModel, CampusFixture, CampusGroundDetail, CampusSign, SportGround} from './architecture.ts';
import type {EntranceSpec} from './entrances.ts';

export type Point = [east: number, north: number];
export type Polygon = Point[][];
export const maxTravelPoints=80;
export const isDormName=(name:string|undefined)=>/^学\d+$/.test(name ?? '');
export type TravelTarget = {buildingId:string;landmarkId?:never} | {landmarkId:string;buildingId?:never};
export type TravelPoint = TravelTarget & {arrival:Point};
export type TravelConfig = { revision: number; points: TravelPoint[] };
export const travelKey = (target: TravelTarget) =>
  target.buildingId !== undefined ? 'building:' + target.buildingId : 'landmark:' + target.landmarkId;

export interface Terrain {
  size: [columns: number, rows: number];
  bounds: [west: number, south: number, east: number, north: number];
  heights: number[];
}

export interface Building {
  id: string;
  sourceId: string;
  name: string;
  polygons: Polygon[];
  center: Point;
  area: number;
  base: number;
  height: number;
  heightSource: 'osm' | 'osm_levels' | '3d_globfp' | 'estimate' | 'photo_estimate' | 'imagery_estimate' | 'reviewed' | 'reviewed_levels';
  campus: boolean;
  levels: number | null;
  updated?: string | null;
  landmark: string | null;
  aliases?: string[];
  namesSource?: string;
  description?: string;
  status?: 'demolished' | 'construction';
  checked?: boolean;
  footprintNeedsReview?: boolean;
  duplicateOf?: string;
  partOf?: string;
  roofShape?: 'dome';
  roofColor?: string;
  model?: BuildingModel;
  entrances?: EntranceSpec[];
}

export interface Landmark {
  id: string;
  name: string;
  aliases?: string[];
  kind: 'sports' | 'water' | 'monument' | 'sculpture' | 'building-part' | 'gate' | 'facility';
  point?: Point;
  buildingId?: string;
  description?: string;
}

export interface Road {
  id: string;
  kind: string;
  name: string;
  points: Point[];
}

export interface Land {
  id: string;
  kind: 'water' | 'green' | 'pitch' | 'wood' | 'coast' | 'sand';
  polygons: Polygon[];
  // Channel quads run up the right bank and return along the left bank.
  channelDepth?: number;
  pipedSections?: number[];
}

export interface Terrace {
  id: string;
  height: number;
  outline: Point[];
  /** Excavated paving. Edge numbers start at zero, the grade starts at outline[0]. */
  // Retaining edges start at the indexed vertices. Other edges meet a
  // foundation, a landing or an adjoining passage. Slopes start at vertex 0.
  cut?: {retainedEdges: number[]; northSlope?: number; rimHeight?: number};
  color: string;
  paving?: 'stone' | 'turf' | 'timber' | 'brick';
  /** Centre of concentric stone courses in campus coordinates. */
  radial?: Point;
  /** Thin paving bands on the finished surface, independent of the terrain below. */
  inlays?: {points:Point[]; width:number; tint:string}[];
  stoneBase?: boolean;
  /** Clipped foliage above a raised stone planter. Height includes the foliage. */
  hedgeHeight?: number;
  overWater?: boolean;
  slab?: number;
}

export interface SiteStairs {
  lower: Point;
  upper: Point;
  width: number;
  bottom: number;
  top: number;
  steps: number;
  seating?: string;
  stoneSides?: boolean;
  edgeStripe?: string | [string,string];
  lowerEdge?: Point[];
  /** Paired with lowerEdge for tiers that fan out around a bend. */
  upperEdge?: Point[];
  tint?: string;
  open?: boolean;
  handrail?: boolean | string;
}

export interface SiteRamp {
  tint?: string;
  from: Point;
  to: Point;
  width: number;
  startHeight: number;
  endHeight: number;
}

export type WalkwayPoint = [east: number, north: number, height: number];

export interface SiteWalkway {
  id: string;
  points: WalkwayPoint[];
  width: number;
  color: string;
  paving: 'turf' | 'stone' | 'brick';
  stoneEdge?: 'left' | 'right';
  // Bank height above the tread at each station, ordered with the land on the left.
  bankRise?: number[];
  // Outer edge of the upper planted slope where it meets an adjacent path.
  bankEdge?: WalkwayPoint[];
  overWater?: boolean;
}

export type FlowerBed = 'cream' | 'gold' | 'rose' | 'lilac' | 'coral';

export interface StreetEdge {
  /** Left/right relative to the surveyed polyline. The first matching rule wins. */
  side?: 'left' | 'right';
  sections?: number[];
  kerb: 'open' | 'flush' | 'narrow' | 'block' | 'sawn' | 'drain' | 'avenue';
  paving?: 'blue' | 'brick' | 'interlocking' | 'rubber';
}

export interface StreetDetails {
  roads: Record<string, {
    width: number; sidewalk: number; centerLine?: boolean; edgeLines?: boolean; fourLanes?: boolean; bluePavers?: boolean;
    /** Width on each side in metres, keyed by the same section index as edges. */
    sidewalkWidths?: Record<number, number>;
    /** Unmarked concrete stretches, indexed by the endpoint in the road polyline. */
    concreteSections?: number[];
    /** Override the width-based finish without changing the walkable cross-section. */
    surface?: 'asphalt' | 'concrete';
    dashed?: boolean;
    edges?: StreetEdge[];
  }>;
  coveredRoads: string[];
  surfaces: {outline: Point[]; material: 'stone' | 'mosaic' | 'timber' | 'brick' | 'interlocking' | 'turf' | 'asphalt' | 'relief' | 'planting' | 'ornamental-grass' | 'mulch' | 'dormant' | 'clinker' | 'blue-rubber' | 'red-rubber' | 'rubber-tiles' | 'gravel' | 'concrete' | 'white-pavers' | 'blue-pavers' | 'grass-pavers' | 'granite'; rise: number; driveway?: boolean; hedgeHeight?: number; walkable?: boolean; flowerBed?: FlowerBed}[];
  curbs: {points: Point[]; width: number; height: number; base: number; masonry?: boolean; taper?: number}[];
  crossings: {from: Point; to: Point; width: number; rise?: number}[];
  diamondLines: {from: Point; to: Point; size: number; rise: number}[];
  markings?: {from: Point; to: Point; width: number; rise: number; tint: string; dash?: [number, number]}[];
  planters?: {at: Point; radius: number; base: number; height: number; rim?: string; square?:boolean}[];
}

export interface SwanRoute {
  center:Point;
  radii:Point;
  phase:number; // degrees from east
  period:number; // seconds per lap
  clockwise?:boolean;
}

export interface CampusScene {
  schema: 1;
  origin: [longitude: number, latitude: number];
  sourceDate: string;
  environmentSource: string;
  travelPoints: TravelPoint[];
  boundary: Point[];
  /** Total width, or distances back and forward along the surveyed perimeter. */
  perimeterGates?: Record<string, number | [number, number]>;
  terrain: Terrain;
  groundCover?: {
    bounds: [west: number, south: number, east: number, north: number];
    size: [columns: number, rows: number];
    rows: string[];
    patches?: {cover:'wood'|'lawn'; outline:Point[]}[];
  };
  buildings: Building[];
  roads: Road[];
  land: Land[];
  landmarks?: Landmark[];
  fixtures?: CampusFixture[];
  groundDetails?: CampusGroundDetail[];
  signs?: CampusSign[];
  sportsGrounds?: SportGround[];
  sportSurfaceLandIds?: string[];
  waterLevels?: Record<string, number>;
  streets?: StreetDetails;
  site?: {
    terraces: Terrace[];
    stairs: SiteStairs[];
    ramps?: SiteRamp[];
    walkways?: SiteWalkway[];
    railings?: {points: Point[]; floor?: number; endFloor?: number; floors?: number[]; courtScreen?: boolean; wallHeight?:number; lettering?:string; timber?:string; pickets?:string; capColor?:string; bedRise?: number}[];
    stonePaths?: {points: Point[]; spacing: number; width: number; shape?: 'round' | 'paired' | 'paired-round'}[];
    waterPlants?: {lakeId: string; center: Point; size: Point}[];
    swanHouse?: {lakeId:string; at:Point; bearing:number; swans:SwanRoute[]};
    treeRows: {points: Point[]; spacing: number; type: 'deciduous' | 'conifer' | 'cypress' | 'hedge' | 'street-tree' | 'pine' | 'pollard' | 'topiary' | 'winter-tree'; pit?: boolean | 'grate'; size?: number}[];
  };
}

export function gateForBuilding(scene: CampusScene, buildingId: string) {
  return scene.landmarks?.find((place) => place.kind === 'gate' && place.buildingId === buildingId);
}

export function insideRing([x, y]: Point, ring: Point[]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[j];
    if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

function ecef([longitude, latitude]: Point) {
  const lon = longitude * Math.PI / 180, lat = latitude * Math.PI / 180;
  const radius = 6378137 / Math.sqrt(1 - 0.0066943799901413165 * Math.sin(lat) ** 2);
  return [
    radius * Math.cos(lat) * Math.cos(lon),
    radius * Math.cos(lat) * Math.sin(lon),
    radius * (1 - 0.0066943799901413165) * Math.sin(lat),
  ];
}

export function projectLonLat(point: Point, origin: Point): Point {
  const [x0, y0, z0] = ecef(origin);
  const [x, y, z] = ecef(point);
  const lon = origin[0] * Math.PI / 180, lat = origin[1] * Math.PI / 180;
  const dx = x - x0, dy = y - y0;
  return [
    -Math.sin(lon) * dx + Math.cos(lon) * dy,
    -Math.sin(lat) * (Math.cos(lon) * dx + Math.sin(lon) * dy) + Math.cos(lat) * (z - z0),
  ];
}

export function unproject(point: Point, origin: Point): Point {
  const lonScale = 111320 * Math.cos(origin[1] * Math.PI / 180);
  const coordinates: Point = [...origin];
  for (let i = 0; i < 4; i++) {
    const current = projectLonLat(coordinates, origin);
    coordinates[0] += (point[0] - current[0]) / lonScale;
    coordinates[1] += (point[1] - current[1]) / 111000;
  }
  return coordinates.map((value) => Math.round(value * 1e7) / 1e7) as Point;
}

export function groundHeight(terrain: Terrain, x: number, y: number) {
  const [width, height] = terrain.size;
  const [west, south, east, north] = terrain.bounds;
  const col = Math.max(0, Math.min(width - 1, (x - west) / (east - west) * (width - 1)));
  const row = Math.max(0, Math.min(height - 1, (north - y) / (north - south) * (height - 1)));
  const i = Math.min(Math.floor(col), width - 2);
  const j = Math.min(Math.floor(row), height - 2);
  const fx = col - i;
  const fy = row - j;
  const index = j * width + i;
  const values = terrain.heights;
  const a = values[index], c = values[index + width + 1];
  const b = values[index + 1], d = values[index + width];
  return fx >= fy ? a + (b - a) * fx + (c - b) * fy : a + (c - d) * fx + (d - a) * fy;
}

