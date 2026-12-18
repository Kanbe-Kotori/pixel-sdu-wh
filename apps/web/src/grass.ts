import {patchAt} from './vegetation';
import * as THREE from 'three';
import {groundHeight,insideRing,type CampusScene,type Point} from '../../../packages/contracts/scene';
import {groundFinishes} from '../../../packages/contracts/ground';
import {createSiteElevation,recessedSections,walkwaySections} from '../../../packages/contracts/site';
import {bounds} from './site-paving';
import {MeshBuilder,color} from './mesh';
import type {SeasonChange} from './environment/seasons';

// A small patch of folded ribbons with light tips and a dark, broad root.
function tuftGeometry() {
  const mesh=new MeshBuilder();
  for(const [x,z,lean,height] of [[0,0,-.055,.13],[.03,.01,.076,.094],[-.07,.04,-.1,.078],[.078,-.05,.042,.117],[0,-.05,-.024,.082]]) {
    const root=color(0x618450),tip=color(0xe8ffb2);
    mesh.triangle([x-.023,-.015,z-.015],[x+.023,-.015,z+.015],[x+lean,height,z-.03],root,root,tip);
    mesh.triangle([x-.018,-.015,z+.022],[x+.018,-.015,z-.022],[x+lean,height,z-.03],root,root,tip);
  }
  return mesh.mesh().geometry;
}

function plantedGround(scene:CampusScene) {
  const site=createSiteElevation(scene),ground=groundFinishes(scene);
  const turf=(scene.site?.terraces ?? []).filter(t=>t.paving==='turf').map(t=>t.outline);
  for(const path of scene.site?.walkways ?? []) {
    const faces=path.bankRise ? recessedSections(path,scene).map(s=>s[0]) :
      path.paving==='turf' ? walkwaySections(path) : [];
    for(const face of faces) turf.push(face.map(([x,y])=>[x,y]));
  }
  const rings=(polys:Point[][])=>polys.map(ring=>({ring,...bounds(ring)}));
  const beds=rings(turf);
  const avoid=rings([
    ...(scene.streets?.surfaces ?? []).filter(s=>s.hedgeHeight).map(s=>s.outline),
    ...scene.land.filter(l=>l.kind==='water').flatMap(l=>l.polygons.map(p=>p[0])),
  ]);
  const cover=scene.groundCover,vegetationAt=patchAt(cover);
  return (p:Point)=>{
    const [x,y]=p;
    const inside=({ring,west,east,north,south}:typeof beds[number])=>
      x>=west && x<=east && y>=south && y<=north && insideRing(p,ring);
    const patch=ground.at(p),bed=beds.some(inside);
    if(!bed && patch && patch.kind!=='lawn') return;
    if(!patch && !bed && !vegetationAt(p)) {
      if(!cover) return;
      const [w,s,e,n]=cover.bounds,[cols,rows]=cover.size;
      const u=(x-w)/(e-w)*cols-.5,v=(n-y)/(n-s)*rows-.5;
      const i=Math.floor(u),j=Math.floor(v),fx=u-i,fy=v-j;
      const tree=(i:number,j:number)=>cover.rows[j]?.[i]==='w' ? 1 : 0;
      const vegetation=(1-fy)*((1-fx)*tree(i,j)+fx*tree(i+1,j))+fy*((1-fx)*tree(i,j+1)+fx*tree(i+1,j+1));
      if(vegetation<.65) return;
    }
    if(avoid.some(inside)) return;
    const floor=site(p);
    if(floor!==undefined) return bed ? floor : undefined;
    return patch ? groundHeight(scene.terrain,x,y)+patch.rise : ground.height(p);
  };
}

// Keep just the nearby 8 m cells. A stable seed per square metre prevents
// grass changing position on a turn, teleport or season change.
export function createGrass(scene:CampusScene,seasonal:SeasonChange[]) {
  const height=plantedGround(scene),size=8,range=3;
  const material=new THREE.MeshBasicMaterial({side:THREE.DoubleSide,vertexColors:true});
  let snowy=false;
  seasonal.push(season=>{
    snowy=season==='winter';
    material.color.setHex(season==='spring'?0x9bc954:season==='autumn'?0xc6a85b:0x83b54f);
  });
  const plants=new THREE.InstancedMesh(tuftGeometry(),material,((2*range+1)*size)**2);
  plants.name='grass-tufts';
  plants.visible=false;
  plants.frustumCulled=false;
  plants.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const pose=new THREE.Object3D(),tint=new THREE.Color();
  type Clump={matrix:THREE.Matrix4;shade:number};
  const tiles=new Map<string,Clump[]>();
  function tile(col:number,row:number) {
    const result:Clump[]=[];
    for(let i=0;i<size;i++) for(let j=0;j<size;j++) {
      const x=col*size+i,y=row*size+j;
      let seed=Math.imul(x,73856093)^Math.imul(y,19349663);
      const rand=()=>((seed=Math.imul(seed^(seed>>>15),0x45d9f3b)+173)>>>0)/4294967296;
      const a=x+rand(),b=y+rand(),h=height([a,b]);
      if(h===undefined) continue;
      pose.position.set(a,h,-b);
      pose.rotation.y=rand()*Math.PI*2;
      pose.scale.setScalar(.6+rand()*.88);
      pose.updateMatrix();
      result.push({matrix:pose.matrix.clone(),shade:.68+rand()*.54});
    }
    return result;
  }
  let last='';
  function update(camera:THREE.Camera) {
    plants.visible=!snowy && camera instanceof THREE.PerspectiveCamera;
    if(!plants.visible) return;
    const x=Math.floor(camera.position.x/size),y=Math.floor(-camera.position.z/size);
    if(last===x+','+y) return;
    last=x+','+y;
    const active=new Set<string>();
    let count=0;
    for(let i=x-range;i<=x+range;i++) for(let j=y-range;j<=y+range;j++) {
      const key=i+','+j;
      active.add(key);
      if(!tiles.has(key)) tiles.set(key,tile(i,j));
      for(const {matrix,shade} of tiles.get(key)!) {
        plants.setMatrixAt(count,matrix);
        plants.setColorAt(count++,tint.setScalar(shade));
      }
    }
    for(const key of tiles.keys()) if(!active.has(key)) tiles.delete(key);
    plants.count=count;
    plants.instanceMatrix.needsUpdate=true;
    if(plants.instanceColor) plants.instanceColor.needsUpdate=true;
  }
  return {plants,update};
}
