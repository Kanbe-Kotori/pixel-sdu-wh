import * as THREE from 'three';
import type {Vertex} from './mesh';
import naiwa from './media/naiwa.png?inline';

// Local +Z faces the street. The print and its slotted foot are both inside.
export function windowStandee(left:Vertex,right:Vertex,height:number,panes:number) {
  const window=new THREE.Group();
  window.name='naiwa-window';
  window.position.set(...left);
  const dx=right[0]-left[0],dz=right[2]-left[2];
  const width=Math.hypot(dx,dz), center=width/(2*panes);
  window.rotation.y=Math.atan2(-dz,dx);

  const glass=new THREE.Mesh(new THREE.PlaneGeometry(width,height),
    new THREE.MeshBasicMaterial({color:0x9bc7e2,transparent:true,opacity:.105,depthWrite:false}));
  glass.position.set(width/2,height/2,0);
  glass.name='window-glass';
  window.add(glass);

  const size=Math.min(1.01,width/panes-.06,height*.67);
  const base=new THREE.Mesh(new THREE.BoxGeometry(size*.7,.042,.143),
    new THREE.MeshLambertMaterial({color:0xc5d3d4}));
  base.position.set(center,.021,-.17);
  const print=new THREE.TextureLoader().load(naiwa);
  print.colorSpace=THREE.SRGBColorSpace;
  print.anisotropy=4;
  const board=new THREE.Mesh(new THREE.PlaneGeometry(size,size),
    new THREE.MeshBasicMaterial({map:print,alphaTest:.5,side:THREE.DoubleSide}));
  board.name='naiwa-standee';
  board.position.set(center,.04+size/2,-.17);
  window.add(base,board);
  return window;
}
