import * as THREE from 'three';
import { groundHeight, insideRing, type CampusScene, type Point } from '../../../packages/contracts/scene';
import type { createWorld } from './world';

export type DroneCrash = 'building' | 'water';

// The drone is 2.3 m across, with shallow rotor guards. Samples sweep with the
// drone so a fast pass still hits the facade, including piers under a bridge.
const probes = [
  [0,0,0],[.95,0,0],[-.95,0,0],[0,0,.95],[0,0,-.95],[0,.28,0],[0,-.28,0],
].map(([x,y,z])=>new THREE.Vector3(x,y,z));

export function createFlightCollision(scene:CampusScene, groups:Awaited<ReturnType<typeof createWorld>>['groups']) {
  const buildings=groups.flatMap(({mesh,ends})=>{
    const vertices=mesh.geometry.getAttribute('position');
    const vertex=new THREE.Vector3();
    return ends.map((end,i)=>{
      const start=(ends[i-1] ?? 0)*3, stop=end*3;
      const box=new THREE.Box3();
      for (let v=start;v<stop;v++) box.expandByPoint(vertex.fromBufferAttribute(vertices,v));
      return {mesh,vertices,start,stop,box};
    });
  });
  const waters=scene.land.filter(({kind})=>kind==='water' || kind==='coast').flatMap(({id,kind,polygons})=>
    polygons.map(([outer,...holes])=>({id,kind,outer,holes,box:new THREE.Box2().setFromPoints(outer.map(p=>new THREE.Vector2(...p)))})));
  const point2=new THREE.Vector2();
  const waterHeight=(point:Point) => {
    point2.set(...point);
    const water=waters.find(({box,outer,holes})=>box.containsPoint(point2) && insideRing(point,outer) &&
      !holes.some(hole=>insideRing(point,hole)));
    if (water) return scene.waterLevels?.[water.id] ?? groundHeight(scene.terrain,...point)+(water.kind==='coast' ? 1.1 : .84);
  };
  const bounds=new THREE.Box3(), a=new THREE.Vector3(), b=new THREE.Vector3(), c=new THREE.Vector3();
  const rays=probes.map(()=>new THREE.Ray());
  const direction=new THREE.Vector3(), sample=new THREE.Vector3(), contact=new THREE.Vector3();
  const buildingHit=(from:THREE.Vector3,to:THREE.Vector3) => {
    const length=direction.subVectors(to,from).length();
    if (!length) return false;
    bounds.min.copy(from).min(to).addScalar(-.96);
    bounds.max.copy(from).max(to).addScalar(.96);
    const candidates=buildings.filter(({mesh,box})=>mesh.visible && box.intersectsBox(bounds));
    if (!candidates.length) return false;
    direction.divideScalar(length);
    rays.forEach((ray,i)=>{ray.origin.copy(from).add(probes[i]);ray.direction.copy(direction);});
    const {min,max}=bounds;
    for (const {vertices,start,stop} of candidates) for (let j=start;j<stop;j+=3) {
      a.fromBufferAttribute(vertices,j);
      b.fromBufferAttribute(vertices,j+1);
      c.fromBufferAttribute(vertices,j+2);
      if (Math.max(a.x,b.x,c.x)<min.x || Math.min(a.x,b.x,c.x)>max.x ||
          Math.max(a.y,b.y,c.y)<min.y || Math.min(a.y,b.y,c.y)>max.y ||
          Math.max(a.z,b.z,c.z)<min.z || Math.min(a.z,b.z,c.z)>max.z) continue;
      if (rays.some(ray=>ray.intersectTriangle(a,b,c,false,contact) && ray.origin.distanceToSquared(contact)<=length**2)) return true;
    }
    return false;
  };
  function hit(from:THREE.Vector3,to:THREE.Vector3): DroneCrash | undefined {
    if (buildingHit(from,to)) return 'building';
    const steps=Math.max(1,Math.ceil(from.distanceTo(to)/.45));
    for (let i=1;i<=steps;i++) {
      sample.lerpVectors(from,to,i/steps);
      const level=waterHeight([sample.x,-sample.z]);
      if (level!==undefined && sample.y-.28<=level) return 'water';
    }
  }
  return {buildingHit,waterHeight,hit};
}
