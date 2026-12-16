import type {CampusScene, Point} from '../../../packages/contracts/scene';
import {nearMotorRoad} from '../../../packages/contracts/roads';
import {outside} from './site-paving';
import type {groundPainter} from './ground-painter';

export {sectionsOf, roadWidth, roadsideIntervals, type Section} from '../../../packages/contracts/roads';

// Use the same joined and tapered cross-sections that supply the road mesh.
// The caller triangulates concave paving first and can also apply site-level cuts.
export function sidewalkBoundary(scene:CampusScene,points:Point[]) {
  let parts=[points];
  for (const road of nearMotorRoad(scene,points)) {
    parts=parts.flatMap(part=>outside(part,road.outline));
    if (!parts.length) break;
  }
  return parts;
}

export function pedestrianPaint(scene:CampusScene,paint:ReturnType<typeof groundPainter>):typeof paint {
  return (points,rise,tint)=>{
    for (const part of sidewalkBoundary(scene,points)) paint(part,rise,tint);
  };
}
