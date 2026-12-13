import * as THREE from 'three';
import {climate, type SeasonChange} from './seasons';

// Coordinates are in pane units, independent of the wall direction. Keeping
// them per vertex preserves hit indices and a single draw call per tile.
export function facadeMaterial(changes: SeasonChange[]) {
  const material = new THREE.MeshLambertMaterial({flatShading:true,vertexColors:true,side:THREE.DoubleSide});
  const snow = {value:0}, sky = {value:new THREE.Color()};
  changes.push(season=>{
    snow.value=climate[season].snow;
    sky.value.setHex(climate[season].sky);
  });
  material.onBeforeCompile = shader=>{
    Object.assign(shader.uniforms,{roofSnow:snow,skyTint:sky});
    shader.vertexShader = `
      attribute vec3 finish;
      varying vec3 vFinish;
      varying vec3 vSite;
    ` + shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      vSite = position;
      vFinish = finish;
    `);
    shader.fragmentShader = `
      varying vec3 vFinish;
      varying vec3 vSite;
      uniform float roofSnow;
      uniform vec3 skyTint;

      float joint(float x, float radius) {
        float pixel = max(fwidth(x), 0.0001);
        float d = abs(fract(x+.5)-.5);
        return (1.-smoothstep(radius-pixel*.52,radius+pixel*.52,d))
          * (1.-smoothstep(.18,.85,pixel));
      }
    ` + shader.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      if(vFinish.z > 1.5) {
        // Only exposed roof skins carry snow. The undersides, openings and
        // vertical fascias have separate vertices.
        vec2 p = vSite.xz;
        float seam = max(joint(p.x*.35,.008),joint(p.y*.35,.008));
        float fleck = sin(p.x*1.4+p.y)*sin(p.y*1.7)*.017;
        diffuseColor.rgb *= vec3(.88,.96,1.06)*(1.+fleck-.13*seam);
        diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.74,.83,.92)+fleck,roofSnow*.94);
      } else if(vFinish.z < .5) {
        vec3 dp = normalize(cross(dFdx(vSite),dFdy(vSite)));
        float u = dot(vSite.xz,normalize(vec2(dp.z,-dp.x)+.00001));
        float seam = max(joint(u/1.28,.006),joint(vSite.y/.82,.008));
        diffuseColor.rgb *= 1.-.135*seam*(1.-smoothstep(.1,.6,abs(dp.y)));
      }
    `).replace('#include <opaque_fragment>',`
      if(vFinish.z>.5 && vFinish.z<1.5) {
        // A stylised reflection of the sky and the distant tree line.
        vec2 uv = vFinish.xy;
        vec3 n = normalize(cross(dFdx(vSite),dFdy(vSite)));
        vec3 eye = isOrthographic ? vec3(viewMatrix[0][2],viewMatrix[1][2],viewMatrix[2][2]) : normalize(cameraPosition-vSite);
        float grazing = pow(1.-clamp(abs(dot(n,eye)),0.,1.),3.);
        float h = vSite.y*.072+uv.y*.4;
        float ribbon = smoothstep(.54,.91,sin(vSite.x*.095+vSite.z*.092+h*1.8));
        float gleam = smoothstep(.8,1.,sin(vSite.x*.38-vSite.z*.35+vSite.y*.66));
        vec3 reflection = mix(vec3(.028,.094,.145),skyTint,smoothstep(.0,1.,uv.y)*.48+.21*ribbon+.17*grazing);
        vec3 pane = mix(outgoingLight*.71,reflection,.53)+.047*gleam;
        float post = joint(uv.x,.018);
        float rail = joint(uv.y-.71,.012);
        float rim = max(joint(uv.y,.026),post);
        pane *= .68+.32*smoothstep(.0,.13,min(uv.y,1.-uv.y));
        outgoingLight = mix(pane,vec3(.033,.073,.106),max(rim,rail)*.84);
        outgoingLight += vec3(.095,.114,.13)*joint(uv.x-.023,.008);
      }
      #include <opaque_fragment>
    `);
  };
  return material;
}
