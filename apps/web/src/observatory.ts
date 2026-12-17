import {Color} from 'three';
import type {Point} from '../../../packages/contracts/scene';
import type {BuildingVolume} from '../../../packages/contracts/architecture';
import {MeshBuilder, color, vertex} from './mesh';

// The east dome folds about a horizontal axle. The west dome has a sliding
// shutter over a continuous shell. Both sit on the actual drum perimeter.
export function observatoryRoof(mesh:MeshBuilder, ring:Point[], floor:number, rise:number,
  roof:Color, style:NonNullable<BuildingVolume['observatory']>) {
  const drum=ring.slice(0,-1);
  const [x,y]=drum.reduce(([a,b],[u,v])=>[a+u/drum.length,b+v/drum.length] as Point,[0,0] as Point);
  const radius=drum.reduce((r,[u,v])=>r+Math.hypot(u-x,v-y),0)/drum.length;
  const fan=style==='fan';
  const angle=fan ? -Math.PI/7 : 0;
  const c=Math.cos(angle),s=Math.sin(angle);
  const at=(u:number,v:number,h:number)=>vertex([x+radius*(u*c-v*s),y+radius*(u*s+v*c)],floor+h*rise);
  const shade=color(0x39444b), joint=color(0x77868b);
  for(let i=1;i<ring.length;i++){
    const a=ring[i-1],b=ring[i];
    mesh.triangle(vertex(a,floor),vertex(b,floor),at(0,0,0),shade);
  }
  // A meridian runs from one pivot to the other. Each overlapping leaf
  // has a darker return along its edge, visible from the courtyard.
  const arc=(t:number,p:number,r:number)=>at(r*Math.cos(t),r*Math.sin(t)*Math.cos(p),r*Math.sin(t)*Math.sin(p));
  const strip=(from:number,to:number,inner:number,outer:number,tint:Color)=>{
    for(let i=0;i<16;i++){
      const a=i*Math.PI/16,b=(i+1)*Math.PI/16;
      mesh.quad(arc(a,from,inner),arc(b,from,inner),arc(b,to,outer),arc(a,to,outer),tint);
    }
  };
  for(const side of [0,1]){
    const phi=(t:number)=>side ? Math.PI-t : t;
    const end=fan ? 1.135 : Math.PI/2;
    const count=fan ? 3 : 8;
    for(let i=0;i<count;i++){
      const a=phi(i*end/count),b=phi((i+1)*end/count);
      const r=fan ? .938+i*.031 : 1;
      const tint=roof.clone().multiplyScalar(.83+.22*Math.sin((a+b)/2)+(side ? -.045 : .025));
      strip(a,b,r,r,tint);
      if(fan){
        strip(a,a,r-.04,r,joint);
        strip(b,b,r-.04,r,shade);
        strip(b,a,r-.04,r-.04,shade);
        strip(a,phi(i*end/count+.018),r+.002,r+.002,joint);
      }
    }
  }
  if(fan){
    // Dark telescope cradle and a hollow optical tube in the open slot.
    for(let i=0;i<10;i++){
      const t=i*Math.PI/5,u=(i+1)*Math.PI/5;
      const rim=(a:number,z:number,r:number)=>at(r*Math.cos(a),r*Math.sin(a),z);
      mesh.quad(rim(t,0,.115),rim(u,0,.115),rim(u,.48,.115),rim(t,.48,.115),joint);
      mesh.quad(rim(t,.43,.16),rim(u,.43,.16),rim(u,.57,.16),rim(t,.57,.16),shade);
      mesh.quad(rim(t,.57,.16),rim(u,.57,.16),rim(u,.57,.127),rim(t,.57,.127),roof);
      mesh.triangle(at(0,0,.567),rim(t,.567,.127),rim(u,.567,.127),color(0x182b36));
    }
  }else{
    const half=.165;
    strip(Math.PI/2-half,Math.PI/2+half,1.036,1.036,roof);
    for(const p of [Math.PI/2-half,Math.PI/2+half]){
      strip(p,p,.991,1.036,joint);
      strip(p-.012,p+.012,1.04,1.04,joint);
    }
  }
}
