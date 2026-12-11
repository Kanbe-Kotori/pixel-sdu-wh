import * as THREE from 'three';
import {modelScale,volumePolygons} from '../../../packages/contracts/architecture';
import type {CampusScene,Point,Polygon} from '../../../packages/contracts/scene';
import {bounds} from './site-paving';

// The camera can move down to paving level. Bake occlusion into the receiving
// material so it follows the same surface as the grass, kerbs and road markings.
export function shadeGround(scene:CampusScene,ground:THREE.Object3D[],sun:THREE.Vector3) {
  const casters=scene.buildings.filter(building=>building.campus && building.status!=='demolished' && !building.duplicateOf);
  if (!casters.length) return () => {};
  const limits=bounds(casters.flatMap(building=>building.polygons.flatMap(polygon=>polygon[0])));
  const east=-sun.x/sun.y, north=sun.z/sun.y;
  const margin=Math.max(...casters.map(building=>building.height))*Math.max(Math.abs(east),Math.abs(north))+16;
  const left=limits.west-margin, top=limits.north+margin;
  const width=limits.east-left+margin, height=top-limits.south+margin;
  const scale=Math.min(1.6,2048/Math.max(width,height));
  const canvas=document.createElement('canvas');
  canvas.width=Math.ceil(width*scale);
  canvas.height=Math.ceil(height*scale);
  const ctx=canvas.getContext('2d',{willReadFrequently:true})!;
  ctx.fillStyle='#fff';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle='#a9a9a9';
  const pixel=([x,y]:Point,h:number):Point=>[(x+h*east-left)*scale,(top-y-h*north)*scale];
  const ring=(points:Point[])=>{
    ctx.moveTo(...points[0]);
    for (let i=1;i<points.length;i++) ctx.lineTo(...points[i]);
    ctx.closePath();
  };
  function cast(polygon:Polygon,base:number,roof:number) {
    ctx.beginPath();
    for (const outline of polygon) ring(outline.map(p=>pixel(p,roof)));
    ctx.fill('evenodd');
    for (const outline of polygon) for (let i=1;i<outline.length;i++) {
      const a=outline[i-1], b=outline[i];
      ctx.beginPath();
      ring([pixel(a,base),pixel(b,base),pixel(b,roof),pixel(a,roof)]);
      ctx.fill();
    }
  }
  for (const building of casters) {
    if (building.model) {
      const unit=modelScale(building);
      for (const volume of building.model.volumes) for (const polygon of volumePolygons(building,volume)) {
        cast(polygon,(volume.bottom ?? 0)*unit,volume.top*unit);
      }
    } else for (const polygon of building.polygons) cast(polygon,0,building.height);
  }
  const rgba=ctx.getImageData(0,0,canvas.width,canvas.height).data;
  const levels=new Uint8Array(canvas.width*canvas.height);
  for (let i=0;i<levels.length;i++) levels[i]=rgba[i*4];
  const texture=new THREE.DataTexture(levels,canvas.width,canvas.height,THREE.RedFormat);
  texture.channel=1;
  texture.magFilter=texture.minFilter=THREE.LinearFilter;
  texture.unpackAlignment=1;
  texture.needsUpdate=true;

  const receivers:THREE.Mesh<THREE.BufferGeometry,THREE.MeshBasicMaterial>[]=[];
  for (const group of ground) group.traverse(object=>{
    if (!(object instanceof THREE.Mesh) || !(object.material instanceof THREE.MeshBasicMaterial)) return;
    const geometry=object.geometry, pos=geometry.getAttribute('position');
    // Ground builders emit campus coordinates directly into their vertices.
    const uv=new Float32Array(pos.count*2);
    for (let i=0;i<pos.count;i++) {
      uv[2*i]=(pos.getX(i)-left)*scale/canvas.width;
      uv[2*i+1]=(top+pos.getZ(i))*scale/canvas.height;
    }
    geometry.setAttribute('uv1',new THREE.BufferAttribute(uv,2));
    receivers.push(object);
  });
  // Summer and winter swap some paving materials. The source materials are
  // also used by walls, so only their ground instances receive the texture.
  const materials=new Map<THREE.MeshBasicMaterial,THREE.MeshBasicMaterial>();
  const apply=()=>{
    for (const [source,shaded] of materials) shaded.map=source.map;
    for (const mesh of receivers) {
      const original=mesh.material;
      if (original.aoMap===texture) continue;
      let shaded=materials.get(original);
      if (!shaded) {
        shaded=original.clone();
        shaded.aoMap=texture;
        materials.set(original,shaded);
      }
      shaded.map=original.map;
      mesh.material=shaded;
    }
  };
  apply();
  return apply;
}
