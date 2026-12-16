import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {paints} from '../../../packages/contracts/parking';
import {parkedVehiclePlacements} from '../../../packages/contracts/navigation';
import type {CampusScene} from '../../../packages/contracts/scene';
import {createVehicle} from './vehicles';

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
