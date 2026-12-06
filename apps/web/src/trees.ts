import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import type {CampusScene} from '../../../packages/contracts/scene';

export type TreeForm = NonNullable<CampusScene['site']>['treeRows'][number]['type'];

// One model per silhouette, shared by every instance. Units are crown radii.
export function treeGeometry(form: TreeForm) {
  const parts: THREE.BufferGeometry[] = [];
  function add(shape: THREE.BufferGeometry, tint: number) {
    const geometry = shape.index ? shape.toNonIndexed() : shape;
    const count = geometry.getAttribute('position').count;
    const rgb = new THREE.Color(tint);
    const colors = new Float32Array(3 * count);
    for (let i = 0; i < count; i++) rgb.toArray(colors, 3 * i);
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    parts.push(geometry);
  }
  function crown(x: number, y: number, z: number, width: number, height: number, depth: number, tint: number) {
    add(new THREE.IcosahedronGeometry(1).rotateY(x * 1.8 + .32).scale(width, height, depth).translate(x, y, z), tint);
  }
  function stem(a: number[], b: number[], bottom: number, top: number, tint: number) {
    const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b);
    const axis = end.clone().sub(start);
    const piece = new THREE.CylinderGeometry(top, bottom, axis.length(), 5, 1, false);
    piece.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.normalize()));
    add(piece.translate(...start.lerp(end, .5).toArray()), tint);
  }
  const bark = 0x655747;
  if (form === 'hedge') {
    // A level clipped top with bevelled shoulders; successive plants meet along hedge rows.
    add(new THREE.CylinderGeometry(.97, 1.09, 1.02, 8).scale(1, 1, .88).translate(0,.59,0), 0x63834c);
  } else if (form === 'conifer') {
    stem([0,0,0], [0,2.3,0], .083,.043,bark);
    for (const [base,radius,height,tint] of [[.5,.91,1.22,0x365f50],[1,.78,1.36,0x426d52],[1.58,.55,1.3,0x577f52]]) {
      add(new THREE.ConeGeometry(radius,height,7).rotateY(base).translate(0,base+height/2,0), tint);
    }
  } else if (form === 'pine') {
    stem([0,0,0], [.15,2.5,.03], .095,.039,bark);
    for (const [x,y,z,w] of [[-.52,1.65,.12,.72],[.46,1.95,.24,.8],[-.2,2.18,-.29,.69],[.12,2.59,0,.67]]) {
      stem([.09,y-.54,0], [x,y,z], .06,.028,bark);
      crown(x,y,z,w,.34,w*.89,y>2.15 ? 0x63845b : 0x406b54);
    }
  } else if (form === 'winter-tree') {
    stem([0,0,0],[0,.44,0],.093,.081,0xdcd9c7);
    stem([0,.44,0],[.05,1.13,0],.082,.067,bark);
    // The mature avenue trees fork above the whitewashed base.
    for (let i=0;i<5;i++) {
      const angle=i*2.4, dx=Math.cos(angle), dz=Math.sin(angle);
      const spread=.67+.1*(i%3), height=1.53+i*.11;
      const fork=[spread*.62*dx,height,spread*.62*dz];
      stem([.035,.93+.05*i,0],fork,.065,.046,bark);
      const tip=[spread*dx,height+.49,spread*dz];
      stem(fork,tip,.047,.029,bark);
      stem(tip,[tip[0]+.19*dx,height+.95,tip[2]+.17*dz],.029,.009,bark);
      stem(fork,[fork[0]-.25*dz,height+.52,fork[2]+.25*dx],.032,.012,bark);
      stem(tip,[tip[0]-.26*dz,height+.69,tip[2]+.26*dx],.025,.008,bark);
    }
  } else if (form === 'pollard') {
    stem([0,0,0], [.02,.58,0], .15,.115,0xd7d2bd);
    stem([.02,.58,0], [-.035,1.07,0], .115,.14,bark);
    for (const [x,y,z] of [[-.38,1.56,.12],[.28,1.64,.22],[.13,1.52,-.39],[-.21,1.71,-.19]]) {
      stem([-.035,1.03,0],[x,y,z],.115,.082,bark);
      stem([x*.91,y-.11,z],[x*1.23,y+.21,z*.97],.043,.018,0x71644d);
    }
  } else if (form === 'topiary') {
    stem([0,0,0], [0,.72,0],.11,.075,bark);
    add(new THREE.SphereGeometry(1,8,5).scale(.98,.81,.95).translate(0,1.02,0),0x65854d);
  } else {
    const avenue = form === 'street-tree';
    stem([0,0,0],[0,avenue ? .44 : 1.53,0],.087,avenue ? .078 : .045,avenue ? 0xd7d6c3 : bark);
    if (avenue) stem([0,.44,0],[0,1.5,0],.078,.055,bark);
    for (const [x,y,z] of [[-.48,1.47,.13],[.49,1.63,-.17]]) {
      if (avenue) stem([0,.8,0],[x,y,z],.063,.031,bark);
      crown(x,y+.16,z,.72,.69,.75,avenue ? 0x8b9c56 : 0x648552);
    }
    crown(-.07,2.09,.02,.87,.86,.85,avenue ? 0xa8ad61 : 0x83a05f);
  }
  return mergeGeometries(parts);
}
