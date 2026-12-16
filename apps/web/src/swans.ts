import * as THREE from 'three';
import type {CampusScene} from '../../../packages/contracts/scene';
import {MeshBuilder,color} from './mesh';
import {swanPose} from './swan-motion';

// Model in 5.6 cm blocks, facing local -Z. Each run has a rectangular
// footprint so the neck, stepped wing tips and bill read at map scale.
function blackSwan() {
  const body=new MeshBuilder(), neck=new MeshBuilder();
  function block(mesh:MeshBuilder,x:number,y:number,forward:number,w:number,h:number,d:number,paint:number){
    const left=x-w/2,right=x+w/2,front=-forward-d/2,back=-forward+d/2,top=y+h;
    const upper=color(paint),side=upper.clone().multiplyScalar(.78),end=upper.clone().multiplyScalar(.59);
    mesh.quad([left,top,front],[right,top,front],[right,top,back],[left,top,back],upper);
    mesh.quad([left,y,front],[right,y,front],[right,y,back],[left,y,back],end);
    for(const u of [left,right]) mesh.quad([u,y,front],[u,top,front],[u,top,back],[u,y,back],side);
    for(const z of [front,back]) mesh.quad([left,y,z],[right,y,z],[right,top,z],[left,top,z],end);
  }
  const ink=0x212330;
  block(body,0,-1,-1,8,4,14,ink);
  block(body,0,3,-1,7,2,12,0x30323f);
  block(body,0,0,6,6,4,3,0x242633);
  block(body,0,1,-9,5,2,2,0x252633);
  for(const k of [-1,1]) {
    block(body,k*4.5,1,-1,1,3,10,0x393a48);
    block(body,k*3.75,3,-2,1.5,2,9,0x292b39);
    block(body,k*3.5,2,-7.5,2,1.5,3,0xe4e0cd);
    block(body,k*3.5,3.5,-7,2,1.5,2,ink);
    block(body,k*3,5,-5,2,1,6,0x404250);
    block(body,k*2,6,-7,2,1,4,0x2c2c39);
    block(body,k*1.5,7,-8,1,1,2,0x383845);
  }
  // The whole neck nods about the chest. Consecutive rows overlap in plan.
  block(neck,0,0,0,4,2,4,0x222431);
  block(neck,0,2,1,3,2,3,ink);
  block(neck,0,4,.5,2.5,2,3,0x252532);
  block(neck,0,6,-.5,2,1,3,0x282b36);
  block(neck,0,7,-1.5,2,2,2,ink);
  block(neck,0,9,-2,2,2,2,ink);
  block(neck,0,11,-1.5,2,1,3,0x2b2c38);
  block(neck,0,12,-.25,3,2.5,4,0x1e202a);
  block(neck,0,14.5,0,2,0.5,3,0x2f303d);
  for (const k of [-1,1]) {
    block(neck,k*1.53,13,.72,.12,.65,.65,0xe0714f);
    block(neck,k*1.61,13.08,.8,.06,.49,.42,0x0a0c13);
  }
  block(neck,0,12.1,2.75,1.8,1.2,2,0xff4331);
  block(neck,0,12,4,1.5,1,.5,0xffeed8);
  block(neck,0,11.7,4.65,1.38,1,.8,0xee392a);

  const bird=body.mesh(), head=neck.mesh();
  bird.scale.setScalar(.056);
  head.position.set(0,3,-6);
  bird.add(head);
  return bird;
}

export function createSwans(scene:CampusScene) {
  const home=scene.site?.swanHouse;
  if (!home?.swans.length) return;
  const level=scene.waterLevels?.[home.lakeId];
  if (level===undefined) return;
  const routes=home.swans;
  const group=new THREE.Group();
  group.name='west-lake-swans';
  const template=blackSwan();
  const bounds=new THREE.Box3();
  const birds=routes.map(({center:[x,y],radii:[rx,ry]},index)=>{
    const bird=template.clone();
    bird.name='black-swan-'+index;
    group.add(bird);
    bounds.expandByPoint(new THREE.Vector3(x-rx,level,-y-ry));
    bounds.expandByPoint(new THREE.Vector3(x+rx,level+1,-y+ry));
    return bird;
  });
  bounds.expandByScalar(1.2);

  // All birds share one draw call for their shadows and pixel wakes. Place
  // each mark where the bird passed, so the wake curves behind it in turns.
  const count=6;
  const wake=new THREE.InstancedMesh(new THREE.PlaneGeometry(1,1).rotateX(-Math.PI/2),
    new THREE.MeshBasicMaterial(),routes.length*(1+2*count));
  wake.boundingBox=bounds;
  wake.boundingSphere=bounds.getBoundingSphere(new THREE.Sphere());
  wake.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const stamp=new THREE.Object3D();
  const shades=[0x286973,0xc3e1dc,0xa7d8d6,0x96ccce,0x85c6cb,0x78bfc7,0x70b6bf].map(color);
  for(let i=0;i<wake.count;i++) wake.setColorAt(i,shades[Math.ceil((i%(1+2*count))/2)]);
  group.add(wake);
  const swim=(seconds:number)=>{
    let n=0;
    for (const [i,route] of routes.entries()) {
      const bird=birds[i],head=bird.children[0];
      const {east,north,bearing}=swanPose(route,seconds);
      const beat=seconds*(2.3+i*.23)+i*2.5;
      bird.position.set(east,level+.012*Math.sin(beat),-north);
      bird.rotation.set(0,-bearing,.027*Math.sin(beat+.5),'YXZ');
      head.rotation.x=.04*Math.sin(beat)-.22*Math.pow(.5+.5*Math.cos(beat*.27+i),6);
      head.rotation.y=.33*Math.sin(beat*.43+i);
      stamp.position.set(east,level+.008,-north);
      stamp.rotation.y=-bearing;
      stamp.scale.set(.494,1,.89);
      stamp.updateMatrix();
      wake.setMatrixAt(n++,stamp.matrix);
      for(let j=0;j<count;j++) {
        const age=(j+(seconds*1.8+i*.33)%1)/count;
        const past=swanPose(route,seconds-age*2.8);
        const side=.3+age*.54;
        for(const k of [-1,1]){
          stamp.position.set(past.east+k*side*Math.cos(past.bearing),level+.015,
            -past.north+k*side*Math.sin(past.bearing));
          stamp.rotation.y=-past.bearing+k*.36;
          stamp.scale.set(.047,1,.19-.11*age);
          stamp.updateMatrix();
          wake.setMatrixAt(n++,stamp.matrix);
        }
      }
    }
    wake.instanceMatrix.needsUpdate=true;
  };
  swim(0);
  const frustum=new THREE.Frustum(),projection=new THREE.Matrix4();
  function inView(camera:THREE.OrthographicCamera|THREE.PerspectiveCamera) {
    if (camera instanceof THREE.OrthographicCamera ? camera.top-camera.bottom>180
      : bounds.distanceToPoint(camera.position)>105) return false;
    projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    return frustum.setFromProjectionMatrix(projection).intersectsBox(bounds);
  }
  return {group,inView,swim};
}
