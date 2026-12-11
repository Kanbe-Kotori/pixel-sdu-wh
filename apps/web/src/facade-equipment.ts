import type {BuildingVolume} from '../../../packages/contracts/architecture';
import type {Point} from '../../../packages/contracts/scene';
import {MeshBuilder, closeTo, color, vertex} from './mesh';

type Equipment = NonNullable<BuildingVolume['equipment']>[number];

export function drawFacadeEquipment(mesh:MeshBuilder, a:Point, b:Point, base:number, top:number,
  volume:BuildingVolume, spec:Equipment, openings:{left:number; right:number; low:number; high:number}[],
  floorAt:(p:Point)=>number) {
  const length=closeTo(a,b), dx=(b[0]-a[0])/length, dy=(b[1]-a[1])/length;
  const at=(u:number,z:number,out:number) => vertex([a[0]+u*dx+dy*out,a[1]+u*dy-dx*out],z);
  const metal=color(0x999d96), shade=color(0x6d7877), shell=color(0xd1d0c4), fan=color(0x626d70);
  function box(l:number,r:number,lo:number,hi:number,back:number,front:number,tone=metal) {
    mesh.quad(at(l,lo,front),at(r,lo,front),at(r,hi,front),at(l,hi,front),tone);
    mesh.quad(at(l,hi,back),at(r,hi,back),at(r,hi,front),at(l,hi,front),tone.clone().multiplyScalar(1.1));
    for (const end of [l,r]) mesh.quad(at(end,lo,back),at(end,lo,front),at(end,hi,front),at(end,hi,back),tone.clone().multiplyScalar(.78));
  }
  function disk(u:number,z:number,r:number,depth:number,tone:typeof metal) {
    const rim=(i:number) => at(u+Math.cos(i*Math.PI/4)*r,z+Math.sin(i*Math.PI/4)*r,depth);
    for(let i=1;i<7;i++) mesh.triangle(rim(0),rim(i),rim(i+1),tone);
  }
  const crossesDoor=(u:number,lo:number,hi:number) => openings.some(o => u+.5>o.left*length && u-.5<o.right*length && lo<o.high && hi>o.low);
  const floors=volume.floors ?? 1, bays=spec.bays ?? 0, pitch=(top-base)/floors;
  const columns=Math.max(2,Math.round(length/(volume.spacing ?? 3.8)));
  const facade=volume.facades?.find(({edge:[p,q]})=>(closeTo(a,p)<.02 && closeTo(b,q)<.02)||(closeTo(b,p)<.02 && closeTo(a,q)<.02));
  for(let col=0;col<bays;col++) {
    const fraction=(col+.5)/bays;
    for(let row=0;row<floors;row++) {
      const lo=base+(row+(volume.facade==='ribbon' ? .12 : .27))*pitch, hi=lo+(spec.twin ? 1.32 : .68);
      let position=Math.max(1,Math.min(columns-1,Math.round(fraction*columns)))/columns;
      if(facade) {
        position=fraction;
        const reversed=closeTo(a,facade.edge[0])>.02;
        const f=reversed ? 1-fraction : fraction;
        const level=(lo+.32-base)/(top-base);
        const band=facade.bands.find(k=>f>=k.from && f<=k.to && level>=k.bottom && level<=k.top && (k.gap ?? 0)>.10);
        if(band) {
          const step=(band.to-band.from)/(band.bays ?? 1);
          const pier=band.from+Math.round((f-band.from)/step)*step;
          position=reversed ? 1-pier : pier;
        }
      }
      const u=length*position;
      const point:Point=[a[0]+u*dx+dy*.52,a[1]+u*dy-dx*.52];
      if (crossesDoor(u,lo,hi) || lo-.09<floorAt(point)+.24) continue;
      box(u-.51,u+.51,lo-.09,lo,.02,.52,shade);
      box(u-.43,u+.43,lo,hi,.1,.48,shell);
      for(const z of spec.twin ? [lo+.35,hi-.35] : [lo+.34]) {
        disk(u-.065,z,.264,.493,fan);
        disk(u-.065,z,.095,.50,metal);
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
