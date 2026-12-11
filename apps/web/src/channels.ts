import {groundHeight, type Land, type Point, type Terrain} from '../../../packages/contracts/scene';
import {MeshBuilder, closeTo, color, interpolate, vertex} from './mesh';

// Section order is shared with the footprint used for navigation and clipping.
export function drawChannel(mesh:MeshBuilder, terrain:Terrain, channel:Land) {
  const depth=channel.channelDepth!;
  const masonry=color(0x827e71), coping=color(0xb1aa98), bed=color(0x888477), wet=color(0x627875);
  for (const [i,[ring]] of channel.polygons.entries()) {
    const [right,nextRight,nextLeft,left]=ring;
    const panels=Math.ceil(Math.max(closeTo(right,nextRight),closeTo(left,nextLeft))/2.8);
    function section(t:number) {
      const a=interpolate(right,nextRight,t), b=interpolate(left,nextLeft,t);
      return (across:number,rise:number)=>{
        const p=interpolate(a,b,across);
        return vertex(p,groundHeight(terrain,...p)+rise);
      };
    }
    for (let j=0;j<panels;j++) {
      const a=section(j/panels), b=section((j+1)/panels);
      const strip=(u:number,v:number,z:number,Z:number,tint:typeof bed)=>
        mesh.quad(a(u,z),b(u,z),b(v,Z),a(v,Z),tint);
      for (const side of [0,1]) {
        const inside=side===0 ? 1 : -1;
        strip(side,side,0,.86,masonry);
        strip(side,side+inside*.038,.86,.86,coping);
        strip(side+inside*.038,side+inside*.13,.86,-depth,masonry);
      }
      strip(.13,.42,-depth,-depth-.04,bed);
      strip(.42,.72,-depth-.04,-depth-.04,wet);
      strip(.72,.87,-depth-.04,-depth,bed);
      if (channel.pipedSections?.includes(i)) {
        const width=closeTo(right,left);
        for (let k=0;k<8;k++) {
          const u=k*Math.PI/4, v=(k+1)*Math.PI/4;
          strip(.12+.22*Math.cos(u)/width,.12+.22*Math.cos(v)/width,
            .31+.22*Math.sin(u),.31+.22*Math.sin(v),color(k<4 ? 0xa5a59a : 0x75776e));
        }
      }
    }
    for (const t of [0,1]) {
      if ((t===0 && i!==0) || (t===1 && i!==channel.polygons.length-1)) continue;
      const end=section(t);
      mesh.quad(end(0,.03),end(1,.03),end(.87,-depth),end(.13,-depth),masonry);
    }
  }
}
