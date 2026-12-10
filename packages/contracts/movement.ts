import type { Point } from './scene.ts';

export const travelModes = {
  walk: {speed:8, eye:1.65, width:0, length:0},
  bicycle: {speed:12, eye:3.1, width:.85, length:2.8},
  scooter: {speed:19, eye:3.0, width:1.1, length:3.1},
  car: {speed:29, eye:2.02, width:2.47, length:4.95},
} as const;

export const carModelScale = 1.10;

export type TravelMode = keyof typeof travelModes;
export type VehicleMode = Exclude<TravelMode,'walk'>;
export type ViewMode = 'default' | 'first-person' | 'drone';
export type Direction = 'up' | 'down' | 'left' | 'right';

const directions: Partial<Record<string,Direction>> = {
  w:'up', s:'down', a:'left', d:'right',
};

export function directionFor(key: string) {
  return directions[key.length===1 ? key.toLowerCase() : key];
}

export function movementVector(input: Iterable<Direction>, angle: number, stick?: Point) {
  const pressed = new Set(input);
  const right = stick?.[0] ?? (Number(pressed.has('right'))-Number(pressed.has('left')));
  const forward = stick?.[1] ?? (Number(pressed.has('up'))-Number(pressed.has('down')));
  const length = Math.max(1,Math.hypot(right,forward));
  return [(right*Math.cos(angle)-forward*Math.sin(angle))/length,
    (right*Math.sin(angle)+forward*Math.cos(angle))/length] as Point;
}

export function isTravelMode(value: unknown): value is TravelMode {
  return typeof value==='string' && Object.hasOwn(travelModes,value);
}

export function canPlaceVehicle(mode: VehicleMode, point: Point, yaw: number,
  walkable: (point: Point) => boolean, elevation: (point: Point) => number) {
  const {width,length} = travelModes[mode];
  const x = Math.sin(yaw), y = Math.cos(yaw), height = elevation(point);
  for (const side of [-width/2,width/2]) for (const nose of [-length/2,length/2]) {
    const corner: Point = [point[0]+side*y-nose*x,point[1]+side*x+nose*y];
    if (!walkable(corner) || Math.abs(elevation(corner)-height)>.48) return false;
  }
  return true;
}
