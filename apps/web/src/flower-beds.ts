import {Color,Group,InstancedMesh,Object3D} from 'three';
import {groundHeight,type CampusScene,type FlowerBed} from '../../../packages/contracts/scene';
import type {SeasonChange} from './environment/seasons';
import {closeTo,color,interpolate,MeshBuilder,type Vertex} from './mesh';

// Named palettes are artistic choices. The winter survey shows pruned bushes.
const petals:Record<FlowerBed, [number,number,number]>={
  cream:[0xffe3b5,0xfff3d7,0xffcc72], gold:[0xfbc86e,0xffb43e,0xf49240],
  rose:[0xffa2b6,0xe74369,0xe46b47], lilac:[0xd6b5ff,0xab87e6,0xdb8ea4],
  coral:[0xffb18f,0xfa6b52,0xda4936],
};

function bush(winter:boolean) {
  const m=new MeshBuilder();
  const wood=color(0x77513d);
  for (const [x,z,h] of [[-.17,0,.39],[.1,.14,.45],[.05,-.15,.35]]) {
    m.quad([-.023,-.035,0],[.023,-.035,0],[x+.014,h,z],[x-.014,h,z],wood);
    m.quad([0,-.035,-.022],[0,-.035,.022],[x,h,z+.013],[x,h,z-.013],wood);
  }
  const dark=color(winter ? 0xb4c5ce : 0x326343);
  const light=color(winter ? 0xeff6fa : 0x659841);
  const radius=winter ? .24 : .44, y=winter ? .045 : .27;
  const rim=(i:number):Vertex=>[Math.cos(i*Math.PI/3)*radius,y+(i%2)*.045,Math.sin(i*Math.PI/3)*radius];
  for(let i=0;i<6;i++){
    m.triangle([0,-.02,0],rim(i),rim(i+1),dark);
    m.triangle(rim(i),rim(i+1),[0,winter ? .135 : .54,0],i%2 ? light : light.clone().multiplyScalar(.76));
  }
  return m.mesh();
}

function blooms() {
  const m=new MeshBuilder();
  // Faceted, open cups with overlapping petals, tilted away from the centre.
  for(const [x,z,y,r] of [[-.17,0,.445,.148],[.1,.14,.505,.122],[.05,-.15,.432,.112]]){
    const rim=(i:number):Vertex=>{
      const a=i*Math.PI/4,dx=Math.cos(a)*r,dz=Math.sin(a)*r;
      return [x+dx,y+.051-(x*dx+z*dz)*1.8-(i%2)*.04,z+dz];
    };
    for(let i=0;i<8;i++) {
      m.triangle([x,y-.075,z],rim(i),rim(i+1),color(i%2 ? 0xfaf4ef : 0xd1cdca));
    }
  }
  return m.mesh();
}

export function createFlowerBeds(scene:CampusScene,seasonal:SeasonChange[]){
  const group=new Group();
  const plants:{x:number;y:number;z:number;seed:number;palette:FlowerBed}[]=[];
  for(const bed of scene.streets?.surfaces ?? []){
    if(!bed.flowerBed)continue;
    const [a,b,c,d]=bed.outline;
    const cols=Math.floor(Math.min(closeTo(a,b),closeTo(d,c))/.96);
    const rows=Math.floor(Math.min(closeTo(a,d),closeTo(b,c))/.94);
    for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
      const u=(i+.5)/cols,v=(j+.5)/rows;
      const [x,z]=interpolate(interpolate(a,b,u),interpolate(d,c,u),v);
      const n=Math.sin(x*67.18+z*16.71)*43758.5453;
      plants.push({x,z,y:groundHeight(scene.terrain,x,z)+bed.rise,seed:n-Math.floor(n),palette:bed.flowerBed});
    }
  }
  // Portable flower boxes rest on the intermediate landing. Keep the
  // central raised pot and its two lower troughs on the same local axes.
  for (const box of scene.fixtures ?? []) {
    if (box.kind!=='flower-box' || box.floor===undefined) continue;
    const angle=(box.bearing ?? 0)*Math.PI/180;
    const [east,north]=box.at;
    for (let i=-3;i<=3;i++) {
      const along=i*box.width/7;
      plants.push({x:east+along*Math.cos(angle),z:north+along*Math.sin(angle),
        y:box.floor+(i===0 ? box.height : .45),seed:.5+.45*Math.cos(east+17*i),
        palette:i===0?'rose':'gold'});
    }
  }
  if (!plants.length) return group;
  const leaves=bush(false), snow=bush(true), flowers=blooms();
  const foliage=new InstancedMesh(leaves.geometry,leaves.material,plants.length);
  const heads=new InstancedMesh(flowers.geometry,flowers.material,plants.length);
  foliage.name='flower-bushes'; heads.name='blossoms';
  const pose=new Object3D(), tint=new Color();
  plants.forEach(({x,y,z,seed},i)=>{
    pose.position.set(x,y,-z);pose.rotation.y=seed*Math.PI*2;
    pose.scale.setScalar(.76+.31*seed);pose.updateMatrix();
    foliage.setMatrixAt(i,pose.matrix);
  });
  seasonal.push(season=>{
    const winter=season==='winter';
    foliage.geometry=winter ? snow.geometry : leaves.geometry;
    heads.visible=!winter;
    const phase=season==='spring'?0:season==='summer'?1:2;
    heads.count=0;
    plants.forEach(({seed,palette},i)=>{
      tint.setHex(winter ? 0xffffff : season==='autumn' ? 0xffc874 : 0xf6ffeb);
      foliage.setColorAt(i,tint.multiplyScalar(.81+seed*.19));
      if(winter||seed<[.35,.08,.49][phase])return;
      foliage.getMatrixAt(i,pose.matrix);
      heads.setMatrixAt(heads.count,pose.matrix);
      heads.setColorAt(heads.count++,tint.setHex(petals[palette][phase]).multiplyScalar(.83+seed*.23));
    });
    foliage.instanceColor!.needsUpdate=true;
    heads.instanceMatrix.needsUpdate=true;
    if(heads.instanceColor) heads.instanceColor.needsUpdate=true;
    heads.computeBoundingSphere();
  });
  group.add(foliage,heads);
  return group;
}
