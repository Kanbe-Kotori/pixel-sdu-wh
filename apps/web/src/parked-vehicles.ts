import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { parkingBayCount } from '../../../packages/contracts/architecture';
import { canPlaceVehicle } from '../../../packages/contracts/movement';
import { createWalkable, createWalkElevation } from '../../../packages/contracts/navigation';
import type { CampusScene, Point } from '../../../packages/contracts/scene';
import { createVehicle } from './vehicles';

export const parkingOccupancy = { car: .30, bicycle: .55 };
const paints = {car:[0x8398a4,0xd4d0bd,0x52615e,0xa75f50],bicycle:[0x386a65,0x9d8960,0x67758b],
  scooter:[0xa7c1b2,0x586876,0xe2d9c7,0xb4888b]};
type ParkedKind = keyof typeof paints;

function randomAt([x,north]: Point, salt: number) {
  const seed=Math.round(x*100)*7381+Math.round(north*100)*7919+salt;
  const hash=Math.imul(seed^(seed>>>16),0x45d9f3b);
  return ((hash^(hash>>>16))>>>0)/0x100000000;
}

export function parkedVehiclePlacements(scene: CampusScene) {
  const walkable=createWalkable(scene), elevation=createWalkElevation(scene);
  const placements: {mode: ParkedKind; point: Point; height: number; yaw: number; paint: number}[] = [];
  for (const detail of scene.groundDetails ?? []) {
    if (detail.kind!=='parking' || detail.markingsOnly || Math.abs(detail.width)<1.7) continue;
    const {points,width,floor,parallel,unmarkedCycles}=detail;
    const car=!unmarkedCycles && (parallel || Math.abs(width)>=4.1);
    for (const [i,a] of points.slice(0,-1).entries()) {
      const b=points[i+1], dx=b[0]-a[0], dn=b[1]-a[1];
      const length=Math.hypot(dx,dn);
      if (length<1.325) continue;
      const count=unmarkedCycles ? Math.floor(length/1.23) : parkingBayCount(length,parallel);
      const side=width>0 ? 1 : -1;
      const heading=parallel ? Math.atan2(-dx,dn) : Math.atan2(-dn*side,dx*-side);
      for (let j=0;j<count;j++) {
        const along=(j+.5)/count;
        const depth=width*.5+(unmarkedCycles ? (randomAt(a,j*17)-.5)*.45 : 0);
        const point: Point=[a[0]+dx*along+dn/length*depth,a[1]+dn*along-dx/length*depth];
        const mode: ParkedKind=car ? 'car' : unmarkedCycles && randomAt(point,412)<.73 ? 'scooter' : 'bicycle';
        const yaw=heading+(unmarkedCycles ? (randomAt(point,901)-.5)*.38 : 0);
        const occupancy=unmarkedCycles ? .82 : parkingOccupancy[car ? 'car' : 'bicycle'];
        if (randomAt(point,107)>=occupancy || !walkable(point) ||
            !canPlaceVehicle(mode,point,yaw,walkable,floor===undefined ? elevation : () => floor) ||
            placements.some(({point:[x,n],mode:other})=>
              Math.hypot(point[0]-x,point[1]-n)<(mode!=='car' && other!=='car' ? 1.05 : 2.35))) continue;
        const palette=paints[mode], paint=palette[Math.floor(randomAt(point,621)*palette.length)];
        placements.push({mode,point,height:floor ?? elevation(point),yaw,paint});
      }
    }
  }
  return placements;
}

export function createParkedVehicles(scene: CampusScene) {
  const group=new THREE.Group();
  const placements=parkedVehiclePlacements(scene);
  const finish=new THREE.MeshLambertMaterial({vertexColors:true});
  const transform=new THREE.Object3D();
  for (const kind of ['car','bicycle','scooter'] as const) for (const paint of paints[kind]) {
    const parked=placements.filter(item=>item.mode===kind && item.paint===paint);
    if (!parked.length) continue;
    const vehicle=createVehicle(kind,paint).group;
    const parts: THREE.BufferGeometry[]=[];
    vehicle.updateMatrixWorld(true);
    vehicle.traverse((object)=>{
      if (!(object instanceof THREE.Mesh)) return;
      const geometry=object.geometry.clone().applyMatrix4(object.matrixWorld) as THREE.BufferGeometry;
      const color=object.material.color as THREE.Color;
      const colors=new Float32Array(geometry.attributes.position.count*3);
      for (let i=0;i<colors.length;i+=3) color.toArray(colors,i);
      geometry.setAttribute('color',new THREE.BufferAttribute(colors,3));
      parts.push(geometry);
      object.geometry.dispose();
      object.material.dispose();
    });
    const geometry=mergeGeometries(parts)!;
    parts.forEach(part=>part.dispose());
    const mesh=new THREE.InstancedMesh(geometry,finish,parked.length);
    for (const [i,{point,height,yaw}] of parked.entries()) {
      transform.position.set(point[0],height,-point[1]);
      transform.rotation.y=yaw;
      transform.updateMatrix();
      mesh.setMatrixAt(i,transform.matrix);
    }
    group.add(mesh);
  }
  return group;
}
