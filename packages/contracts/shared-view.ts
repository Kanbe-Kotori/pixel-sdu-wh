import {insideRing,type CampusScene,type Point} from './scene.ts';
import type {createWalkable,createWalkElevation} from './navigation.ts';

export type SharedView={point:Point;floor:number;yaw:number;pitch:number};
export const maxPitch=1.56;

export function packView({point:[x,y],floor,yaw,pitch}:SharedView) {
  return [x,y,floor,yaw,pitch].map(value=>Number(value.toFixed(7))).join(',');
}

export function unpackView(raw:unknown):SharedView|undefined {
  if(typeof raw!=='string' || raw.length>128) return;
  const parts=raw.split(',');
  if(parts.length!==5 || !parts.every(p=>/^-?\d+(?:\.\d+)?(?:e-\d+)?$/.test(p) && Number.isFinite(Number(p)))) return;
  const [x,y,floor,yaw,pitch]=parts.map(Number);
  if(Math.abs(yaw)>2*Math.PI+.000001 || Math.abs(pitch)>maxPitch) return;
  return {point:[x,y],floor,yaw,pitch};
}

// A floor hint can select a bridge deck but can never create an arbitrary height.
export function resolveView(scene:CampusScene,walkable:ReturnType<typeof createWalkable>,
    elevation:ReturnType<typeof createWalkElevation>,candidate:SharedView|undefined) {
  if(!candidate || !insideRing(candidate.point,scene.boundary)) return;
  const floor=elevation(candidate.point,candidate.floor);
  if(Math.abs(candidate.floor-floor)>.35 || !walkable.atHeight(candidate.point,floor)) return;
  return {...candidate,floor};
}
