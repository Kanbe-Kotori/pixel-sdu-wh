import type {Color} from 'three';
import {campusEntrances, entrancePosition} from '../../../packages/contracts/entrances';
import type {CampusScene} from '../../../packages/contracts/scene';
import {MeshBuilder, color, vertex} from './mesh';

export function createEntranceMesh(scene: CampusScene) {
  const entrances = campusEntrances(scene);
  const geometry = new MeshBuilder();
  const frame = color(0x535752), glass = color(0x688893);
  const mullion = color(0x989d96), handle = color(0xd6bc8a);
  const ends = entrances.map((entrance) => {
    const {base,width,height,recess,canopy,portal} = entrance;
    const at = (u: number,v: number,depth: number) => vertex(entrancePosition(entrance,u,depth),base+v);
    const panel = (left: number,right: number,bottom: number,top: number,offset: number,tint: Color) => {
      if (right <= left || top <= bottom) return;
      const depth = recess ? -recess.depth+offset-.24 : offset;
      geometry.quad(at(left,bottom,depth),at(right,bottom,depth),at(right,top,depth),at(left,top,depth),tint);
    };
    const half = width/2;
    const doorHalf = Math.min(half,(portal?.doorWidth ?? width)/2);
    const doorTop = Math.min(height,portal?.doorHeight ?? height);
    const border = Math.min(.16,doorHalf*.16);
    if (portal) {
      panel(-half,half,0,height,.28,frame);
      if (portal.glazed) {
        panel(-half+.10,-doorHalf-.06,.22,height-.12,.31,glass);
        panel(doorHalf+.06,half-.10,.22,height-.12,.31,glass);
        panel(-doorHalf+.10,doorHalf-.10,doorTop+.08,height-.12,.31,glass);
      }
    }
    panel(-doorHalf,doorHalf,0,doorTop,.33,frame);
    const leaves = portal?.leaves ?? 2;
    const leafWidth = 2*doorHalf/leaves;
    for (let i=0;i<leaves;i++) {
      const left = -doorHalf+i*leafWidth+border*.56;
      const right = left+leafWidth-border*1.12;
      panel(left,right,border,doorTop-border,.36,glass);
      panel(left,right,doorTop*.24,doorTop*.24+.06,.39,mullion);
      const grip = i%2 ? left+.16 : right-.16;
      panel(grip-.025,grip+.025,doorTop*.39,doorTop*.52,.41,handle);
    }
    if (canopy) {
      const left = -half-.38, right = half+.38, y = height + (portal ? .06 : .21);
      const plate = color(0x687779);
      geometry.quad(at(left,y,-.08),at(right,y,-.08),at(right,y,canopy),at(left,y,canopy),plate);
      geometry.quad(at(left,y,canopy),at(right,y,canopy),at(right,y+.15,canopy),at(left,y+.15,canopy),frame);
    }
    return geometry.count;
  });
  return {mesh:geometry.mesh(),entrances,ends};
}
