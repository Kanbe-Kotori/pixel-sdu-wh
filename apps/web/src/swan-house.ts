import type {CampusScene} from '../../../packages/contracts/scene';
import {MeshBuilder,color,type Vertex} from './mesh';

export function createSwanHouse(scene:CampusScene){
  const home=scene.site?.swanHouse;
  const level=home && scene.waterLevels?.[home.lakeId];
  if (!home || level===undefined) return;
  const mesh=new MeshBuilder();
  const [east,north]=home.at;
  const angle=home.bearing*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);
  const p=(x:number,y:number,z:number):Vertex=>[east+x*c+z*s,level+y,-north+x*s-z*c];
  function box(x:number,z:number,w:number,d:number,low:number,high:number,paint:number){
    const corners=(h:number)=>[p(x-w/2,h,z-d/2),p(x+w/2,h,z-d/2),p(x+w/2,h,z+d/2),p(x-w/2,h,z+d/2)];
    const [a,b,c,d1]=corners(high), rim=[a,b,c,d1],base=corners(low);
    const tint=color(paint);
    mesh.quad(a,b,c,d1,tint);
    for(let i=0;i<4;i++){
      const j=(i+1)%4;
      mesh.quad(base[i],base[j],rim[j],rim[i],tint.clone().multiplyScalar(.68+.09*i));
    }
  }
  // Floating timber deck, with an exposed landing facing the open water.
  box(0,0,3.14,4.14,.004,.012,0x3a6666);
  box(0,0,2.96,3.95,.017,.14,0x59493b);
  for(let i=0;i<18;i++) box(0,(i-8.5)*.22,3,.211,.14,.192,[0x9d805e,0xb69c77,0x95795e][i%3]);
  for (const x of [-1.43,1.43]) for (const z of [-1.9,1.9]) box(x,z,.12,.12,.05,.29,0x64513e);
  // Gables face along the shore. Each side has three arched openings.
  box(0,0,1.53,2.68,.19,1.31,0x538065);
  for(const k of [-1,1]){
    const gable=(x:number,y:number)=>p(x,y,k*1.344);
    mesh.triangle(gable(-.79,1.305),gable(.79,1.305),gable(0,1.894),color(0xe2a635));
    for(let i=-3;i<=3;i++){
      const x=i*.201;
      mesh.quad(gable(x,.195),gable(x+.012,.195),gable(x+.012,1.309),gable(x,1.309),color(0x345947));
    }
    for(const z of [-.847,0,.847]){
      const wall=(u:number,v:number)=>p(k*.771,v,z+u);
      const dark=color(0x172f2c);
      mesh.quad(wall(-.218,.2),wall(.218,.2),wall(.218,.812),wall(-.218,.812),dark);
      const arc=(i:number)=>wall(.218*Math.cos(i*Math.PI/8),.812+.242*Math.sin(i*Math.PI/8));
      for(let i=0;i<8;i++)mesh.triangle(wall(0,.812),arc(i),arc(i+1),dark);
      box(k*.832,z,.13,.48,.193,.232,0xb7986e);
    }
    const roof=(t:number,z:number,h=0)=>p(k*t*.93,1.94-t*.69+h,z);
    mesh.quad(roof(0,-1.48),roof(1,-1.48),roof(1,1.48),roof(0,1.48),color(k>0?0xc74549:0xb63540));
    for(const end of [-1.48,1.48]){
      mesh.quad(roof(0,end),roof(1,end),roof(1,end,-.07),roof(0,end,-.07),color(0x77232a));
    }
    for(let i=-6;i<=6;i++){
      const z=i*.235;
      mesh.quad(roof(0,z,.012),roof(1,z,.012),roof(1,z+.022,.012),roof(0,z+.022,.012),color(0xe66c66));
    }
    box(k*.921,0,.026,2.96,1.18,1.25,0x80262c);
  }
  box(0,0,.082,3.04,1.91,1.978,0x922939);
  box(-.791,-1.225,.038,.198,.877,1.18,0xc53832);
  const result=mesh.mesh();
  result.name='swan-house';
  return result;
}
