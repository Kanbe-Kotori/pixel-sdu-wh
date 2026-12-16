import type {CampusScene,Point} from '../../../packages/contracts/scene';
import {recessedSections,stairPlan,walkwaySections} from '../../../packages/contracts/site';
import {MeshBuilder,interpolate,triangulate} from './mesh';
import {groundPainter,stroke} from './ground-painter';
import type {Color} from 'three';

import {recessOutline} from '../../../packages/contracts/entrances';
import {sceneEntrances} from './entrance-mesh';
import {bounds} from '../../../packages/contracts/roads';
export {bounds};

export function channelMasks(scene: CampusScene) {
  const channels=scene.land.filter(land=>land.channelDepth).flatMap(land=>land.polygons.map(([ring])=>{
    const points=ring.slice(0,-1);
    return {points,box:bounds(points)};
  }));
  for (const path of scene.site?.walkways ?? []) for (const section of recessedSections(path,scene)) {
    if(path.bankEdge) {
      for(const face of section) {
        const points=face.map(([x,y]):Point=>[x,y]).reverse();
        if(Math.abs((points[1][0]-points[0][0])*(points[3][1]-points[0][1])-
          (points[1][1]-points[0][1])*(points[3][0]-points[0][0]))>1e-6) channels.push({points,box:bounds(points)});
      }
      continue;
    }
    const [west,north]=section[0], [,,east,south]=section[4];
    const points=[west,south,east,north].map(([x,y]):Point=>[x,y]);
    channels.push({points,box:bounds(points)});
  }
  // Excavate the terrain itself as well as the path finishes. A courtyard
  // may turn around a building, so clip one convex triangle at a time.
  for (const {outline,cut} of scene.site?.terraces ?? []) {
    if (!cut) continue;
    for (const [a,b,c] of triangulate([[...outline,outline[0]]])) {
      const ccw=(b[0]-a[0])*(c[1]-a[1])>(b[1]-a[1])*(c[0]-a[0]);
      const points=ccw ? [a,b,c] : [a,c,b];
      channels.push({points,box:bounds(points)});
    }
  }
  // The building supplies its own level floor here. On a hillside both
  // soil and outdoor paving can otherwise climb through a deep recess.
  for(const entry of sceneEntrances(scene)) {
    if(!entry.portal || entry.portal.through || !entry.recess) continue;
    const points=recessOutline(entry);
    channels.push({points,box:bounds(points)});
  }
  return channels;
}

function masksFor(scene:CampusScene) {
  const masks:Point[][]=[];
  for (const terrace of scene.site?.terraces ?? []) {
    if (!terrace.slab && !terrace.cut) for (const [a,b,c] of triangulate([[...terrace.outline,terrace.outline[0]]])) masks.push([a,b,c]);
  }
  for (const stair of scene.site?.stairs ?? []) {
    if (!stair.open) for (const {at} of stairPlan(stair).sections) masks.push([at(0,0),at(1,0),at(1,1),at(0,1)]);
  }
  for (const ramp of scene.site?.ramps ?? []) masks.push(stroke(ramp.from,ramp.to,ramp.width));
  for (const path of scene.site?.walkways ?? []) for (const section of walkwaySections(path)) {
    if (path.bankRise) continue;
    const [a,b,c,d]=section.map(([x,y]):Point=>[x,y]);
    masks.push([a,b,c],[a,c,d]);
  }
  return masks.map(points=>{
    const area=points.reduce((sum,[x,y],i)=>{const [u,v]=points[(i+1)%points.length];return sum+x*v-y*u;},0);
    return {points:area<0 ? points.reverse() : points,box:bounds(points)};
  }).concat(channelMasks(scene));
}

// The subject and cutter are convex. Retire the exterior piece at each edge,
// carrying only the piece still inside that half-plane to the next edge.
export function outside(subject:Point[],cutter:Point[]):Point[][] {
  // At a shared road seam a clipped polygon can have three or more collinear
  // vertices. Its top is invisible, but extruding its edges would leave a kerb
  // standing in the middle of the asphalt.
  const hasArea=(points:Point[])=>{
    if (points.length<3) return false;
    const [x,y]=points[0];
    let twiceArea=0;
    for (let i=2;i<points.length;i++) {
      const a=points[i-1],b=points[i];
      twiceArea+=(a[0]-x)*(b[1]-y)-(a[1]-y)*(b[0]-x);
    }
    return Math.abs(twiceArea)>1e-7;
  };
  if (!hasArea(subject)) return [];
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
    if (!hasArea(next)) return [subject];
    if (hasArea(excluded)) result.push(excluded);
    inside=next;
  }
  return result;
}

const cache=new WeakMap<CampusScene,ReturnType<typeof masksFor>>();

// Cut terrain-following finishes at fixed site floors. Open stairs and suspended
// slabs keep their underlying surface for views and travel beneath them.
export function exposedPaving(scene:CampusScene,points:Point[]) {
  let masks=cache.get(scene);
  if (!masks) { masks=masksFor(scene); cache.set(scene,masks); }
  const box=bounds(points);
  let parts=[points];
  for (const floor of masks) {
    if (floor.box.west>=box.east || floor.box.east<=box.west ||
        floor.box.south>=box.north || floor.box.north<=box.south) continue;
    parts=parts.flatMap(part=>outside(part,floor.points));
    if (!parts.length) break;
  }
  return parts;
}

export function siteGroundPainter(mesh:MeshBuilder,scene:CampusScene) {
  const paint=groundPainter(mesh,scene.terrain);
  return (points:Point[],rise:number,tint:Color) => {
    for (const part of exposedPaving(scene,points)) paint(part,rise,tint);
  };
}
