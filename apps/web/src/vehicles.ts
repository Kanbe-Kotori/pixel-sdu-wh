import * as THREE from 'three';
import { carModelScale, type VehicleMode } from '../../../packages/contracts/movement';

const rubber = 0x303a3b, metal = 0xc7d0ca, glass = 0x456b80, accents = 0xe6b65e;

function box(group: THREE.Group, size: [number,number,number], at: [number,number,number], color: number) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size),new THREE.MeshLambertMaterial({color}));
  mesh.position.set(...at);
  group.add(mesh);
  return mesh;
}

function bar(group: THREE.Group, from: THREE.Vector3Tuple, to: THREE.Vector3Tuple, width: number, color: number) {
  const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to);
  const axis = b.clone().sub(a);
  const mesh = box(group,[width,axis.length(),width],a.lerp(b,.5).toArray(),color);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),axis.normalize());
}

function wheel(group: THREE.Group, at: THREE.Vector3Tuple, radius: number, width: number) {
  const axle = new THREE.Group();
  axle.position.set(...at);
  group.add(axle);
  for (const [scale,thickness,color,offset] of [[1,width,rubber,0],[.67,width*.22,metal,width*.55],[.67,width*.22,metal,-width*.55]]) {
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(radius*scale,radius*scale,thickness,10),
      new THREE.MeshLambertMaterial({color}));
    tire.rotation.z = Math.PI/2;
    tire.position.x = offset;
    axle.add(tire);
  }
  box(axle,[width*1.05,radius*.28,radius*.28],[0,.45*radius,0],rubber);
  return axle;
}

// Models use campus metres, with the nose pointing along -Z.
export function createVehicle(mode: VehicleMode, paint = mode==='car' ? 0xb46a49 : mode==='bicycle' ? 0x2d8b7f : 0x6f89b0) {
  const group = new THREE.Group(), wheels: THREE.Group[] = [];
  if (mode==='car') {
    group.scale.setScalar(carModelScale);
    box(group,[1.9,.67,3.94],[0,.69,0],paint);
    box(group,[1.52,.71,1.93],[0,1.31,.14],glass);
    box(group,[1.6,.14,1.92],[0,1.72,.14],paint);
    box(group,[1.85,.13,1.12],[0,1.04,-1.36],paint);
    for (const side of [-1,1]) {
      box(group,[.105,.73,.12],[side*.77,1.32,.2],paint);
      box(group,[.26,.18,.12],[side*.69,.85,-1.99],0xffe8b5);
      box(group,[.26,.17,.12],[side*.69,.77,1.99],0xa33831);
      for (const nose of [-1.26,1.28]) wheels.push(wheel(group,[side*.94,.37,nose],.37,.24));
    }
    box(group,[1.28,.15,.12],[0,.49,-2.02],rubber);
    box(group,[1.28,.15,.12],[0,.49,2.02],rubber);
  } else {
    const bicycle = mode==='bicycle';
    const radius = bicycle ? .5 : .38;
    const front: THREE.Vector3Tuple = [0,radius,-.97], rear: THREE.Vector3Tuple = [0,radius,.97];
    wheels.push(wheel(group,front,radius,bicycle ? .12 : .19),wheel(group,rear,radius,bicycle ? .12 : .19));
    const handles: THREE.Vector3Tuple = [0,1.46,-.68];
    bar(group,front,handles,.11,metal);
    box(group,[bicycle ? .8 : 1,.11,.13],handles,rubber);
    if (bicycle) {
      const center: THREE.Vector3Tuple = [0,.57,.13], saddle: THREE.Vector3Tuple = [0,1.22,.36];
      bar(group,rear,saddle,.11,paint);
      bar(group,rear,center,.095,paint);
      bar(group,saddle,center,.13,paint);
      bar(group,center,[0,1.26,-.72],.13,paint);
      bar(group,saddle,[0,1.26,-.72],.12,paint);
      box(group,[.39,.13,.43],[0,1.29,.36],rubber);
      box(group,[.55,.09,.2],center,metal);
    } else {
      box(group,[.7,.28,1.62],[0,.51,.04],paint);
      box(group,[.61,.55,.72],[0,.84,.58],paint);
      box(group,[.55,.16,.72],[0,1.16,.58],rubber);
      box(group,[.45,.59,.25],[0,1.0,-.62],paint);
      box(group,[.36,.18,.12],[0,1.19,-.77],0xffe8b5);
      box(group,[.28,.15,.10],[0,.89,1],0xaa4032);
    }
  }
  return {group, wheels};
}

export function createQuadcopter() {
  const group = new THREE.Group(), motors: THREE.Group[] = [];
  box(group,[1.37,.46,1.7],[0,0,0],0x516975);
  box(group,[.82,.16,1.14],[0,.28,.01],metal);
  box(group,[.47,.31,.41],[0,-.14,-.85],rubber);
  box(group,[.22,.2,.12],[0,-.14,-1.08],glass);
  for (const x of [-1,1]) for (const z of [-1,1]) {
    const end: THREE.Vector3Tuple = [x*1.29,.11,z*1.18];
    bar(group,[x*.43,0,z*.49],end,.21,0x687b83);
    box(group,[.4,.24,.4],end,z<0 ? accents : 0x7a9a91);
    const spin = new THREE.Group();
    spin.position.set(end[0],.31,end[2]);
    box(spin,[1.31,.053,.15],[0,0,0],rubber);
    box(spin,[.15,.053,1.31],[0,0,0],rubber);
    group.add(spin);
    motors.push(spin);
  }
  return {group,motors};
}
