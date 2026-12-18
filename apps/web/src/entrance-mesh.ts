import type {Color} from 'three';
import {campusEntrances, entrancePosition} from '../../../packages/contracts/entrances';
import type {CampusScene} from '../../../packages/contracts/scene';
import {MeshBuilder, color, vertex} from './mesh';

const layouts = new WeakMap<CampusScene,ReturnType<typeof campusEntrances>>();

// Wall cuts, doors and terrain cutouts must use the same resolved opening.
export function sceneEntrances(scene:CampusScene) {
  let entries=layouts.get(scene);
  if(!entries) {
    entries=campusEntrances(scene);
    layouts.set(scene,entries);
  }
  return entries;
}

export function createEntranceMesh(scene: CampusScene) {
  const entrances = sceneEntrances(scene);
  const geometry = new MeshBuilder();
  const frame = color(0x535752), glass = color(0x688893);
  const mullion = color(0x989d96), handle = color(0xd6bc8a);
  const ends = entrances.map((entrance) => {
    const {base,width,height,recess,canopy,portal} = entrance;
    const leaf = portal?.kickPlate ? color(0x3e5062) : frame;
    const at = (u: number,v: number,depth: number) => vertex(entrancePosition(entrance,u,depth),base+v);
    const panel = (left: number,right: number,bottom: number,top: number,offset: number,tint: Color) => {
      if (right <= left || top <= bottom) return;
      const depth = recess ? -recess.depth+offset-.24 : offset;
      geometry.quad(at(left,bottom,depth),at(right,bottom,depth),at(right,top,depth),at(left,top,depth),tint);
      if (portal?.through) {
        const back = depth - 2*(offset-.28);
        geometry.quad(at(right,bottom,back),at(left,bottom,back),at(left,top,back),at(right,top,back),tint);
      }
    };
    const half = width/2;
    const doorHalf = Math.min(half,(portal?.doorWidth ?? width)/2);
    const doorTop = Math.min(height,portal?.doorHeight ?? height);
    const border = Math.min(.16,doorHalf*.16);
    if (portal) {
      if (portal.through) {
        panel(-half,-doorHalf,0,doorTop,.28,frame);
        panel(doorHalf,half,0,doorTop,.28,frame);
        panel(-half,half,doorTop,height,.28,frame);
      } else {
        panel(-half,half,0,height,.28,leaf);
      }
      if (portal.glazed) {
        panel(-half+.10,-doorHalf-.06,.22,height-.12,.31,glass);
        panel(doorHalf+.06,half-.10,.22,height-.12,.31,glass);
        panel(-doorHalf+.10,doorHalf-.10,doorTop+.08,height-.12,.31,glass);
      }
    }
    if (portal?.through) {
      // Park the glass leaves at the sides, leaving a sight line down the corridor.
      for (const side of [-1,1]) {
        const u=side*(doorHalf+.13);
        panel(u-.024,u+.024,.83,1.36,.39,handle);
        panel(u-.045,u+.045,.52,.57,.39,mullion);
      }
    } else {
      panel(-doorHalf,doorHalf,0,doorTop,.33,leaf);
      const leaves = portal?.leaves ?? 2;
      const leafWidth = 2*doorHalf/leaves;
      for (let i=0;i<leaves;i++) {
        const left = -doorHalf+i*leafWidth+border*.56;
        const right = left+leafWidth-border*1.12;
        panel(left,right,portal?.kickPlate ? doorTop*.47 : border,doorTop-border,.36,glass);
        if (portal?.kickPlate) panel(left,right,.12,doorTop*.39,.36,color(0x486074));
        else panel(left,right,doorTop*.24,doorTop*.24+.06,.39,mullion);
        const grip = i%2 ? left+.16 : right-.16;
        panel(grip-.025,grip+.025,doorTop*.39,doorTop*.52,.41,handle);
      }
    }
    if (canopy) {
      const glazed=typeof canopy==='object' && 'bays' in canopy;
      const depth=typeof canopy==='number' ? canopy : canopy.depth;
      const right=typeof canopy==='number' ? half+.38 : canopy.width/2, left=-right;
      const y=height+(portal ? .06 : .21);
      const plate=color(glazed ? 0x708f87 : 0x687779);
      geometry.quad(at(left,y,-.08),at(right,y,-.08),at(right,y,depth),at(left,y,depth),plate);
      geometry.quad(at(left,y,depth),at(right,y,depth),at(right,y+.15,depth),at(left,y+.15,depth),frame);
      if (typeof canopy==='object' && 'rise' in canopy) {
        const tile=color(parseInt(canopy.tint.slice(1),16)), edge=y+.15, peak=edge+canopy.rise;
        geometry.quad(at(left,edge,depth),at(right,edge,depth),at(right,peak,0),at(left,peak,0),tile);
        for (const u of [left,right]) geometry.triangle(at(u,y,0),at(u,peak,0),at(u,edge,depth),tile);
      }
      if (glazed) for (let i=0;i<=canopy.bays;i++) {
        const u=left+(right-left)*i/canopy.bays;
        geometry.quad(at(u-.05,y-.085,0),at(u+.05,y-.085,0),at(u+.05,y-.085,depth),at(u-.05,y-.085,depth),frame);
        for (const x of [u-.05,u+.05]) {
          geometry.quad(at(x,y-.085,0),at(x,y-.085,depth),at(x,y,depth),at(x,y,0),frame);
        }
        geometry.quad(at(u,y,depth-.28),at(u,y+.09,depth-.28),at(u,y+1.02,0),at(u,y+.93,0),frame);
      }
    }
    return geometry.count;
  });
  return {mesh:geometry.mesh(),entrances,ends};
}
