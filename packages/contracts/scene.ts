import type {BuildingModel, CampusFixture, CampusGroundDetail, CampusSign, SportGround} from './architecture.ts';
import type {EntranceSpec} from './entrances.ts';

export type Point = [east: number, north: number];
export type Polygon = Point[][];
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
  updated: string | null;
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
}

export interface CampusScene {
  schema: 1;
  origin: [longitude: number, latitude: number];
  sourceDate: string;
  environmentSource: string;
  travelPoints: TravelPoint[];
  boundary: Point[];
  terrain: Terrain;
  buildings: Building[];
  roads: Road[];
  land: Land[];
  landmarks?: Landmark[];
  fixtures?: CampusFixture[];
  groundDetails?: CampusGroundDetail[];
  signs?: CampusSign[];
  sportsGrounds?: SportGround[];
  sportSurfaceLandIds?: string[];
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
  const a = values[index] * (1 - fx) + values[index + 1] * fx;
  const b = values[index + width] * (1 - fx) + values[index + width + 1] * fx;
  return a * (1 - fy) + b * fy;
}

