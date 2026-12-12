import type { CampusScene, Point } from './scene.ts';

type Segment = [Point, Point];

export function perimeterFenceSegments(scene: CampusScene): Segment[] {
  if (!scene.perimeterGates || scene.boundary.length < 3) return [];
  let perimeterLength = 0;
  const edges = scene.boundary.flatMap((from,i) => {
    const to = scene.boundary[(i+1)%scene.boundary.length];
    const delta: Point = [to[0]-from[0],to[1]-from[1]];
    const length = Math.hypot(...delta);
    if (!length) return [];
    const start = perimeterLength;
    perimeterLength += length;
    return [{from,to,delta,length,start}];
  });
  if (!perimeterLength) return [];
  const openings: [number,number][] = [];
  for (const gate of scene.landmarks ?? []) {
    const width = scene.perimeterGates[gate.id];
    if (gate.kind!=='gate' || !gate.point || !width) continue;
    let nearest = Infinity;
    let center = 0;
    for (const {from,delta,length,start} of edges) {
      const x = gate.point[0]-from[0], y = gate.point[1]-from[1];
      const fraction = Math.max(0,Math.min(1,(x*delta[0]+y*delta[1])/(length*length)));
      const distance = Math.hypot(x-fraction*delta[0],y-fraction*delta[1]);
      if (distance >= nearest) continue;
      nearest = distance;
      center = start + fraction*length;
    }
    const [back,forward] = Array.isArray(width) ? width : [width/2,width/2];
    for (const offset of [-perimeterLength,0,perimeterLength]) {
      const left = Math.max(0,center-back+offset);
      const right = Math.min(perimeterLength,center+forward+offset);
      if (left < right) openings.push([left,right]);
    }
  }
  openings.sort(([a],[b])=>a-b);
  const segments: Segment[] = [];
  for (const {from,to,delta,length,start} of edges) {
    const end = start+length;
    const at = (distance:number): Point => {
      if (distance===start) return from;
      if (distance===end) return to;
      const t = (distance-start)/length;
      return [from[0]+t*delta[0],from[1]+t*delta[1]];
    };
    let cursor = start;
    for (const [left,right] of openings) {
      if (right <= cursor) continue;
      if (left >= end) break;
      if (left > cursor) segments.push([at(cursor),at(left)]);
      cursor = Math.max(cursor,right);
    }
    if (cursor < end) segments.push([at(cursor),to]);
  }
  return segments;
}
