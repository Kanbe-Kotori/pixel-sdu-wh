import * as THREE from 'three';
import type { Pose } from '../../../packages/contracts/community';

type Dimensions = [number, number, number];
export const pedestrianScale = .76;

export const avatarParts: {size:Dimensions; center:Dimensions; color:number}[] = [
  {size:[.82,.83,.72],center:[0,1.90,0],color:0xeec595},
  {size:[.95,.28,.84],center:[0,2.42,-.04],color:0xb26947},
  {size:[1.05,.88,.68],center:[0,1.06,0],color:0x3c7067},
  {size:[.36,.63,.45],center:[-.28,.31,0],color:0x334038},
  {size:[.36,.63,.45],center:[.28,.31,0],color:0x334038},
  {size:[.27,.74,.31],center:[-.67,1.09,0],color:0xeec595},
  {size:[.27,.74,.31],center:[.67,1.09,0],color:0xeec595},
];

export function createAvatar(remote = false) {
  const avatar = new THREE.Group();
  for (const [index,{size,center,color}] of avatarParts.entries()) {
    const part = new THREE.Mesh(new THREE.BoxGeometry(...size),new THREE.MeshLambertMaterial({color:remote && index===2 ? 0x557aa4 : color}));
    part.position.set(...center);
    avatar.add(part);
  }
  avatar.scale.setScalar(pedestrianScale);
  return avatar;
}

export function poseAvatar(avatar: THREE.Group, pose: Pose, time = 0) {
  const [head,hat,body,left,right,leftArm,rightArm] = avatar.children;
  const sitting = pose === 'sitting';
  head.position.y = sitting ? 1.45 : 1.9;
  hat.position.y = sitting ? 1.97 : 2.42;
  body.position.y = sitting ? .61 : 1.06;
  const speed = pose === 'running' ? 13 : pose === 'walking' ? 9 : 0;
  const stride = Math.sin(time * speed) * (speed ? .48 : 0);
  left.rotation.x = sitting ? Math.PI/2 : stride;
  right.rotation.x = sitting ? Math.PI/2 : -stride;
  for (const leg of [left,right]) leg.position.set(leg.position.x,sitting ? .22 : .31,sitting ? -.34 : 0);
  leftArm.position.y = rightArm.position.y = sitting ? .66 : 1.09;
  leftArm.rotation.x = -stride;
  rightArm.rotation.x = stride;
  rightArm.rotation.z = pose === 'waving' ? 2.2 + Math.sin(time * 12) * .35 : 0;
}
