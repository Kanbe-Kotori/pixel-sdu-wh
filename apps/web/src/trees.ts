import type {Season} from './environment/seasons';
import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import type {CampusScene} from '../../../packages/contracts/scene';

export type TreeForm = NonNullable<CampusScene['site']>['treeRows'][number]['type'];

export function isEvergreen(form:TreeForm) {
  return ['pine','conifer','cypress','topiary','hedge'].includes(form);
}

// One model per silhouette, shared by every instance. Units are crown radii.
export function treeGeometry(form: TreeForm, season:Season) {
  const winter=season==='winter';
  const evergreen=isEvergreen(form);
  const tones = evergreen ? [0x19544d,0x36805b,0x71a65f]
    : season==='spring' ? [0x3e8150,0x80c367,0xb7db78]
    : season==='autumn' ? [0x943d2b,0xde742b,0xffbf43]
    : [0x226d56,0x479d58,0x90c654];
  const parts: THREE.BufferGeometry[] = [];
  function add(shape: THREE.BufferGeometry, tint: number, leaves=false) {
    const geometry = shape.index ? shape.toNonIndexed() : shape;
    const count = geometry.getAttribute('position').count;
    const rgb = new THREE.Color(tint);
    const colors = new Float32Array(3 * count);
    if (leaves) {
      geometry.computeBoundingBox();
      const {min,max}=geometry.boundingBox!, pos=geometry.getAttribute('position');
      const shade=new THREE.Color();
      for (let i=0;i<count;i+=3) {
        const level=((pos.getY(i)+pos.getY(i+1)+pos.getY(i+2))/3-min.y)/(max.y-min.y);
        const tier=level>.66 ? 2 : level<.36 ? 0 : 1;
        shade.setHex(tones[tier]).lerp(rgb,.14);
        if (winter && level>.57) shade.setHex(0xe4f1fa);
        if (season==='spring' && form==='deciduous' && level>.54 && i%9===0) shade.setHex(0xffd9c6);
        for (let j=i;j<i+3;j++) shade.toArray(colors,3*j);
      }
    } else for (let i=0;i<count;i++) rgb.toArray(colors,3*i);
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    parts.push(geometry);
  }
  function crown(x: number, y: number, z: number, width: number, height: number, depth: number, tint: number) {
    add(new THREE.IcosahedronGeometry(1).rotateY(x * 1.8 + .32).scale(width, height, depth).translate(x, y, z), tint,true);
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
    add(new THREE.CylinderGeometry(1.02, .97, .74, 8).scale(1,1,.88).translate(0,.38,0),0x4c733e);
    add(new THREE.CylinderGeometry(.74,1.02,.26,8).scale(1,1,.88).translate(0,.88,0),winter?0xe4f1fa:0x799747);
  } else if (form === 'cypress') {
    // Narrow, densely branched crowns leave the adjacent fence and drain clear.
    stem([0,0,0],[0,1.3,0],.095,.065,bark);
    add(new THREE.CylinderGeometry(.65,.86,1.72,7).translate(0,1.07,0),0x265443);
    for (const [x,z,h] of [[0,0,2.38],[.32,.19,1.63],[-.29,-.17,1.86]]) {
      add(new THREE.ConeGeometry(.59,h,6).translate(x,1.54+h/2,z),0x36664b);
      if (winter) add(new THREE.ConeGeometry(.38,h*.59,6).translate(x,1.58+h*.705,z),0xe1eef4);
    }
  } else if (form === 'conifer') {
    stem([0,0,0], [0,2.3,0], .083,.043,bark);
    for (const [base,radius,height,tint] of [[.5,.91,1.22,0x365f50],[1,.78,1.36,0x426d52],[1.58,.55,1.3,0x577f52]]) {
      add(new THREE.ConeGeometry(radius,height,7).rotateY(base).translate(0,base+height/2,0), tint);
      if (winter) add(new THREE.ConeGeometry(radius*.77,height*.73,7).rotateY(base)
        .translate(0,base+height*.635+.025,0),0xe4f1fa);
    }
  } else if (form === 'pine') {
    stem([0,0,0], [.15,2.5,.03], .095,.039,bark);
    for (const [x,y,z,w] of [[-.52,1.65,.12,.72],[.46,1.95,.24,.8],[-.2,2.18,-.29,.69],[.12,2.59,0,.67]]) {
      stem([.09,y-.54,0], [x,y,z], .06,.028,bark);
      crown(x,y,z,w,.34,w*.89,y>2.15 ? 0x63845b : 0x406b54);
    }
  } else if (form === 'pollard') {
    stem([0,0,0], [.02,.58,0], .15,.115,0xd7d2bd);
    stem([.02,.58,0], [-.035,1.07,0], .115,.14,bark);
    for (const [x,y,z] of [[-.38,1.56,.12],[.28,1.64,.22],[.13,1.52,-.39],[-.21,1.71,-.19]]) {
      stem([-.035,1.03,0],[x,y,z],.115,.082,bark);
      stem([x*.91,y-.11,z],[x*1.23,y+.21,z*.97],.043,.018,0x71644d);
      if (!winter) crown(x*1.2,y+.26,z*1.2,.48,.46,.45,0x829656);
    }
  } else if (form === 'topiary') {
    stem([0,0,0], [0,.72,0],.11,.075,bark);
    add(new THREE.SphereGeometry(1,8,5).scale(.98,.81,.95).translate(0,1.02,0),0x65854d,true);
  } else {
    const avenue = form === 'street-tree' || form === 'winter-tree';
    stem([0,0,0],[0,.44,0],.093,.081,avenue ? 0xdcd9c7 : bark);
    stem([0,.44,0],[.05,1.28,0],.082,.059,bark);
    for (let i=0;i<5;i++) {
      const angle=i*2.4, dx=Math.cos(angle), dz=Math.sin(angle);
      const spread=.46+.09*(i%3), height=1.43+i*.09;
      const fork=[spread*.64*dx,height,spread*.64*dz];
      const tip=[spread*dx,height+.38,spread*dz];
      stem([.035,.86+.06*i,0],fork,.058,.039,bark);
      stem(fork,tip,.039,.025,bark);
      stem(tip,[tip[0]+.13*dx,height+.75,tip[2]+.13*dz],.025,.008,bark);
      stem(fork,[fork[0]-.24*dz,height+.44,fork[2]+.24*dx],.027,.009,bark);
      if (!winter) crown(tip[0],tip[1]+.13,tip[2],.58,.61,.59,avenue ? 0x8b9c56 : 0x648552);
    }
    if (!winter) crown(-.07,2.22,.02,.75,.68,.72,avenue ? 0xa8ad61 : 0x83a05f);
  }
  return mergeGeometries(parts);
}
