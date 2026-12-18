import type {BuildingVolume,FacadeOverride} from '../../../packages/contracts/architecture';
import type {Point} from '../../../packages/contracts/scene';
import {MeshBuilder, closeTo, color, vertex} from './mesh';

type Equipment = NonNullable<BuildingVolume['equipment']>[number];

export function drawFacadeEquipment(mesh:MeshBuilder, a:Point, b:Point, base:number, top:number,
  volume:BuildingVolume, facade:FacadeOverride | undefined, spec:Equipment, openings:{left:number; right:number; low:number; high:number}[],
  floorAt:(p:Point)=>number) {
  const length=closeTo(a,b), dx=(b[0]-a[0])/length, dy=(b[1]-a[1])/length;
  const at=(u:number,z:number,out:number) => vertex([a[0]+u*dx+dy*out,a[1]+u*dy-dx*out],z);
  const metal=color(0x999d96), shade=color(0x6d7877), shell=color(0xd1d0c4), fan=color(0x626d70);
  function box(l:number,r:number,lo:number,hi:number,back:number,front:number,tone=metal) {
    mesh.quad(at(l,lo,front),at(r,lo,front),at(r,hi,front),at(l,hi,front),tone);
    mesh.quad(at(l,hi,back),at(r,hi,back),at(r,hi,front),at(l,hi,front),tone.clone().multiplyScalar(1.1));
    mesh.quad(at(l,lo,back),at(r,lo,back),at(r,lo,front),at(l,lo,front),shade);
    for (const end of [l,r]) mesh.quad(at(end,lo,back),at(end,lo,front),at(end,hi,front),at(end,hi,back),tone.clone().multiplyScalar(.78));
  }
  function disk(u:number,z:number,r:number,depth:number,tone:typeof metal) {
    const rim=(i:number) => at(u+Math.cos(i*Math.PI/4)*r,z+Math.sin(i*Math.PI/4)*r,depth);
    for(let i=1;i<7;i++) mesh.triangle(rim(0),rim(i),rim(i+1),tone);
  }
  const crossesDoor=(u:number,lo:number,hi:number) => openings.some(o => u+.5>o.left*length && u-.5<o.right*length && lo<o.high && hi>o.low);
  const floors=spec.levels ?? volume.floors ?? 1, bays=spec.bays ?? 0, pitch=(top-base)/floors;
  const columns=Math.max(2,Math.round(length/(volume.spacing ?? 3.8)));
  const reversed=facade && closeTo(a,facade.edge[0])>.02;
  // Align each stack with a window division. On repeated bands the sill
  // belongs to the current storey, including on reversed polygon edges.
  for(let row=spec.skipFloors ?? 0;row<floors;row++) {
    const occupied:number[]=[];
    for(let col=0;col<bays;col++) {
      const fraction=(col+.5)/bays;
      const f=reversed ? 1-fraction : fraction;
      let position=columns>bays ? Math.max(1,Math.min(columns-1,Math.round(f*columns)))/columns : f;
      let sill=base+(row+.23)*pitch;
      for(const band of facade?.bands ?? []) {
        if(f<band.from || f>band.to) continue;
        const repeat=band.step ?? 0;
        const index=repeat ? Math.round(((row+.45)/floors-(band.bottom+band.top)/2)/repeat) : 0;
        if(index<0 || index>=(band.rows ?? 1)) continue;
        const level=((band.top+band.bottom)/2+repeat*index)*floors;
        if(level<row || level>row+1) continue;
        if((band.bays ?? 1)>bays) {
          const step=(band.to-band.from)/band.bays!;
          position=band.from+Math.round((f-band.from)/step)*step;
        }
        sill=base+(band.bottom+repeat*index)*(top-base);
        break;
      }
      const center=length*(reversed ? 1-position : position);
      const height=spec.twin ? 1.32 : .60;
      const lo=spec.twin ? base+(row+.20)*pitch : Math.max(base+.09,sill-height-.07);
      const hi=lo+height;
      for(const offset of spec.paired ? [-.49,.49] : [0]) {
        const u=center+offset;
        if(u<.53 || u>length-.53 || occupied.some(v=>Math.abs(v-u)<.94)) continue;
        const point:Point=[a[0]+u*dx+dy*.52,a[1]+u*dy-dx*.52];
        if(crossesDoor(u,lo-.09,hi) || lo-.09<floorAt(point)+.24) continue;
        occupied.push(u);
        box(u-.46,u+.46,lo-.08,lo,0,.49,shade);
        box(u-.42,u+.42,lo,hi,.025,.45,shell);
        for(const z of spec.twin ? [lo+.34,hi-.34] : [lo+.30]) {
          disk(u-.065,z,.246,.459,fan);
          disk(u-.065,z,.077,.465,metal);
        }
      }
    }
  }
  for(let i=0;i<(spec.pipes ?? 0);i++) {
    const u=length*(i+.23)/spec.pipes!;
    if(crossesDoor(u,base,top)) continue;
    box(u-.083,u+.083,base+.12,top-.07,.075,.29,shell);
    for(let z=base+1.9;z<top-.35;z+=pitch) box(u-.099,u+.099,z,z+.07,.07,.31,metal);
  }
  if (!spec.fireEscape) return;
  const left=length*.18,right=length*.79,landing=1.32, iron=color(0x42515b);
  for (let f=0;f<floors;f++) {
    const lo=base+.15+f*pitch;
    box(right-.26,right+.68,lo,lo+Math.min(2.1,pitch*.85),.01,.10,shade);
  }
  // The flights rise in the same direction. Each rear return gallery leads to the next flight.
  for(let f=0;f<floors-1;f++) {
    const lo=base+.15+f*pitch, hi=lo+pitch, steps=Math.ceil(pitch/.19);
    for(let j=0;j<steps;j++) {
      const u=left+(right-left)*j/steps, end=left+(right-left)*(j+1)/steps, z=lo+pitch*(j+1)/steps;
      box(u,end,z-.075,z,1.28,2.32,shade);
    }
    mesh.quad(at(left,lo,2.34),at(right,hi,2.34),at(right,hi-.26,2.34),at(left,lo-.26,2.34),iron);
    mesh.quad(at(left,lo+.94,2.34),at(right,hi+.94,2.34),at(right,hi+1.01,2.34),at(left,lo+1.01,2.34),metal);
    for(let j=0;j<=steps;j+=2) {
      const u=left+(right-left)*j/steps,z=lo+pitch*j/steps;
      box(u-.022,u+.022,z,z+.98,2.28,2.33,metal);
    }
    box(left-landing,right+landing,hi-.18,hi,.03,1.28,shade);
    for(const u of [left-landing,right]) {
      box(u,u+landing,hi-.18,hi,1.28,2.36,shade);
      box(u,u+landing,hi+.92,hi+.99,2.28,2.35,metal);
      for (const pos of [u,u+landing*.5,u+landing]) box(pos-.02,pos+.02,hi,hi+.96,2.28,2.34,metal);
    }
  }
}
