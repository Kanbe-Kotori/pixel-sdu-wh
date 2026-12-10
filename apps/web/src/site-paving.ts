import type {CampusScene,Point} from '../../../packages/contracts/scene';
import {stairPlan,walkwaySections} from '../../../packages/contracts/site';
import {MeshBuilder,interpolate,triangulate} from './mesh';
import {groundPainter,stroke} from './ground-painter';
import type {Color} from 'three';

function bounds(points:Point[]) {
  const xs=points.map(p=>p[0]), ys=points.map(p=>p[1]);
  return {west:Math.min(...xs),east:Math.max(...xs),south:Math.min(...ys),north:Math.max(...ys)};
}

function masksFor(scene:CampusScene) {
  const masks:Point[][]=[];
  for (const terrace of scene.site?.terraces ?? []) {
    if (!terrace.slab) for (const [a,b,c] of triangulate([[...terrace.outline,terrace.outline[0]]])) masks.push([a,b,c]);
  }
  for (const stair of scene.site?.stairs ?? []) {
    if (!stair.open) for (const {at} of stairPlan(stair).sections) masks.push([at(0,0),at(1,0),at(1,1),at(0,1)]);
  }
  for (const ramp of scene.site?.ramps ?? []) masks.push(stroke(ramp.from,ramp.to,ramp.width));
  for (const path of scene.site?.walkways ?? []) for (const section of walkwaySections(path)) {
    const [a,b,c,d]=section.map(([x,y]):Point=>[x,y]);
    masks.push([a,b,c],[a,c,d]);
  }
  return masks.map(points=>{
    const area=points.reduce((sum,[x,y],i)=>{const [u,v]=points[(i+1)%points.length];return sum+x*v-y*u;},0);
    return {points:area<0 ? points.reverse() : points,box:bounds(points)};
  });
}

// The subject and cutter are convex. Retire the exterior piece at each edge,
// carrying only the piece still inside that half-plane to the next edge.
function outside(subject:Point[],cutter:Point[]):Point[][] {
  let inside=subject;
  const result:Point[][]=[];
  for (let i=0;i<cutter.length;i++) {
    const a=cutter[i], b=cutter[(i+1)%cutter.length];
    const distance=([x,y]:Point)=>(b[0]-a[0])*(y-a[1])-(b[1]-a[1])*(x-a[0]);
    const next:Point[]=[], excluded:Point[]=[];
    let p=inside[inside.length-1], previous=distance(p);
    for (const q of inside) {
      const current=distance(q);
      if ((current<0)!==(previous<0)) {
        const intersection=interpolate(p,q,previous/(previous-current));
        excluded.push(intersection); next.push(intersection);
      }
      (current<0 ? excluded : next).push(q);
      p=q; previous=current;
    }
    if (next.length<3) return [subject];
    if (excluded.length>=3) result.push(excluded);
    inside=next;
  }
  return result;
}

const cache=new WeakMap<CampusScene,ReturnType<typeof masksFor>>();

// Cut terrain-following finishes at fixed site floors. Open stairs and suspended
// slabs keep their underlying surface for views and travel beneath them.
export function siteGroundPainter(mesh:MeshBuilder,scene:CampusScene) {
  const paint=groundPainter(mesh,scene.terrain);
  let masks=cache.get(scene);
  if (!masks) { masks=masksFor(scene); cache.set(scene,masks); }
  const floors=masks;
  return (points:Point[],rise:number,tint:Color) => {
    const box=bounds(points);
    let parts=[points];
    for (const floor of floors) {
      if (floor.box.west>=box.east || floor.box.east<=box.west ||
          floor.box.south>=box.north || floor.box.north<=box.south) continue;
      parts=parts.flatMap(part=>outside(part,floor.points));
      if (!parts.length) break;
    }
    for (const part of parts) paint(part,rise,tint);
  };
}
