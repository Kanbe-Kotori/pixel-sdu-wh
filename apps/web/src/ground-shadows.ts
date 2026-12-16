import {climate,type SeasonChange} from './environment/seasons';
import * as THREE from 'three';
import {modelScale,volumePolygons} from '../../../packages/contracts/architecture';
import type {CampusScene,Point,Polygon} from '../../../packages/contracts/scene';
import {bounds} from './site-paving';
import {radialStone} from './environment/paving';

export interface Canopy {point:Point; size:number; deciduous:boolean}

// The camera can move down to paving level. Bake occlusion into the receiving
// material so it follows the same surface as the grass, kerbs and road markings.
export function shadeGround(scene:CampusScene,ground:THREE.Object3D[],sun:THREE.Vector3,canopies:Canopy[]):SeasonChange {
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
  ctx.fillStyle='#868686';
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
  // One AO texture for all receiving surfaces. Trees are projected along
  // the same sunlight vector, including where a crown crosses a kerb.
  const buildings=ctx.getImageData(0,0,canvas.width,canvas.height);
  const levels=new Uint8Array(canvas.width*canvas.height);
  const texture=new THREE.DataTexture(levels,canvas.width,canvas.height,THREE.RedFormat);
  texture.channel=1;
  texture.magFilter=texture.minFilter=THREE.LinearFilter;
  texture.unpackAlignment=1;
  let bare:boolean|undefined;
  function bake(winter:boolean) {
    if (bare===winter) return;
    bare=winter;
    ctx.putImageData(buildings,0,0);
    ctx.fillStyle='#a2a2a2';
    ctx.globalCompositeOperation='darken';
    ctx.beginPath();
    for (const {point,size,deciduous} of canopies) {
      if (winter && deciduous) continue;
      const [x,y]=pixel(point,size*1.7);
      const r=size*scale*(deciduous ? 1 : .81);
      ctx.moveTo(x+r,y);
      for(let j=1;j<=9;j++) {
        const a=j*2*Math.PI/9;
        ctx.lineTo(x+r*(Math.cos(a)-.22*Math.sin(a)),y+r*Math.sin(a)*.94);
      }
      ctx.closePath();
    }
    ctx.fill();
    const rgba=ctx.getImageData(0,0,canvas.width,canvas.height).data;
    for(let i=0;i<levels.length;i++) levels[i]=rgba[4*i];
    texture.needsUpdate=true;
  }

  const receivers:THREE.Mesh<THREE.BufferGeometry,THREE.MeshBasicMaterial>[]=[];
  for (const group of ground) group.traverse(object=>{
    if (object.name==='lake' || !(object instanceof THREE.Mesh) || !(object.material instanceof THREE.MeshBasicMaterial)) return;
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
  const materials=new Map<THREE.MeshBasicMaterial,THREE.MeshBasicMaterial>();
  const lawn={value:new THREE.Color()}, snow={value:0};
  for (const mesh of receivers) {
    const source=mesh.material;
    let material=materials.get(source);
    if (!material) {
      material=source.clone();
      material.aoMap=texture;
      const cover=material.name==='land-cover';
      const radial=material.name==='radial-stone';
      material.customProgramCacheKey=()=>cover ? 'cover' : radial ? 'radial-stone' : 'paved';
      material.onBeforeCompile=shader=>{
        if(radial) radialStone(shader);
        if(cover) {
          Object.assign(shader.uniforms,{lawn,snow,sunDirection:{value:sun.clone().normalize()}});
          shader.vertexShader='varying vec3 gradePoint;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
            #include <begin_vertex>
            gradePoint=position;
          `);
          shader.fragmentShader='varying vec3 gradePoint; uniform vec3 sunDirection; uniform vec3 lawn; uniform float snow;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
            float mask=texture2D(map,vMapUv).r;
            vec2 cell=floor(vMapUv*vec2(3100.,2650.));
            float grain=fract(dot(fract(cell*.1031),vec2(17.3,57.7)));
            float planted=smoothstep(.43,.57,mask);
            vec3 base=mix(vec3(.504,.49,.447),vec3(.649,.706,.769),snow*.85);
            // Match the triangulated hillside, including cuts along terraces.
            vec3 face=normalize(cross(dFdx(gradePoint),dFdy(gradePoint)));
            float exposure=dot(face*sign(face.y),sunDirection)-sunDirection.y;
            vec3 slope=mix(base,lawn,planted);
            slope*=1.+clamp(.64*exposure,-.32,.16);
            vec2 blade=floor(gradePoint.xz*9.);
            vec3 seed=fract(blade.xyx*vec3(.1031,.1030,.0973));
            seed+=dot(seed,seed.yzx+33.33);
            float fleck=fract((seed.x+seed.y)*seed.z);
            float nearView=1.-smoothstep(12.,47.,distance(cameraPosition,gradePoint));
            float grass=planted*(1.-snow)*nearView;
            diffuseColor.rgb=slope*(.95+grain*.10+grass*(.17*(fleck-.5)+.14*(grain-.5)));
          `);
        }
        shader.fragmentShader=shader.fragmentShader.replace('#include <aomap_fragment>',`
          #include <aomap_fragment>
          reflectedLight.indirectDiffuse*=mix(vec3(.71,.93,1.28),vec3(1.04,1.045,1.048),ambientOcclusion);
        `);
      };
      materials.set(source,material);
    }
    mesh.material=material;
  }
  return season=>{
    bake(season==='winter');
    lawn.value.setHex(climate[season].lawn);
    snow.value=climate[season].snow;
  };
}
