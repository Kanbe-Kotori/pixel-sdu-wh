import * as THREE from 'three';
import {climate,type SeasonChange} from './seasons';

export function lakeMaterial(changes: SeasonChange[]) {
  const material=new THREE.MeshBasicMaterial({side:THREE.DoubleSide,depthFunc:THREE.AlwaysDepth});
  changes.push(season=>{material.color.setHex(climate[season].lake);});
  material.onBeforeCompile=shader=>{
    shader.vertexShader='varying vec3 lakePoint;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      lakePoint=position;
    `);
    shader.fragmentShader='varying vec3 lakePoint;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      vec2 p=lakePoint.xz;
      // Short variable-length glints break up long rows of parallel waves.
      vec2 cell=p*vec2(.47,2.7);
      cell.x+=sin(floor(cell.y)*28.51)*9.;
      vec2 tile=floor(cell);
      float seed=fract(dot(fract(tile*vec2(.309,.617)),vec2(41.37,19.61)));
      vec2 q=fract(cell)-vec2(.5,.31+.38*seed);
      float ripple=length(q*vec2(1.,3.6));
      float zoom=1.-smoothstep(.09,.53,length(fwidth(p)));
      float wash=sin(p.x*.086+sin(p.y*.19))*sin(p.y*.27)*.09;
      float glint=(1.-smoothstep(.04,.37,ripple))*smoothstep(.65,.87,seed+wash)*zoom;
      float ripples=sin(p.y*5.+sin(p.x*1.8))*sin(p.x*.9+p.y*2.4)*zoom;
      float angle=isOrthographic?.64:normalize(cameraPosition-lakePoint).y;
      diffuseColor.rgb *= 1.+wash+.048*ripples;
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.56,.83,.91),.46*glint+.38*pow(1.-clamp(angle,0.,1.),4.));
    `);
  };
  return material;
}
