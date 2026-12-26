import * as THREE from 'three';
import {climate,type Season} from './seasons';

// A camera-centred sky is only visible in pedestrian and flight views.
// The overview camera sits 3100 m away, so fog there is relative to its focus.
export function installSky(scene:THREE.Scene) {
  let overcast=false;
  const horizon=new THREE.Color(), zenith=new THREE.Color();
  scene.background=horizon;
  const fog=new THREE.Fog(0xffffff);
  scene.fog=fog;
  const sky=new THREE.Mesh(new THREE.SphereGeometry(2600,32,20),new THREE.ShaderMaterial({
    uniforms:{ horizon:{value:horizon}, zenith:{value:zenith} },
    side:THREE.BackSide,depthWrite:false,
    vertexShader:`
      varying vec3 vDir;
      void main(){
        vDir=position;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      uniform vec3 horizon;
      uniform vec3 zenith;
      varying vec3 vDir;
      float hash(vec2 p) {
        vec3 r=fract(p.xyx*vec3(.1031,.11369,.13787));
        r+=dot(r,r.yzx+19.19);
        return fract((r.x+r.y)*r.z);
      }
      float field(vec2 p) {
        vec2 i=floor(p), f=smoothstep(vec2(0.),vec2(1.),fract(p));
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
                   mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
      }
      void main() {
        vec3 d=normalize(vDir);
        vec3 col=mix(horizon,zenith,smoothstep(-.06,.65,d.y));
        vec2 p=d.xz/max(.09,d.y)*vec2(1.72,2.45);
        float cloud=field(p)*.61+field(p*2.8)*.25+field(p*7.)*.14;
        col=mix(col,vec3(1.,.988,.953),smoothstep(.54,.72,cloud)*smoothstep(.08,.29,d.y)*.88);
        gl_FragColor=vec4(col,1.);
        #include <colorspace_fragment>
      }`,
  }));
  sky.renderOrder=-10;
  sky.frustumCulled=false;
  scene.add(sky);
  scene.onBeforeRender=(_renderer,_scene,camera)=>{
    const ortho=camera instanceof THREE.OrthographicCamera;
    sky.visible=!ortho;
    sky.position.copy(camera.position);
    sky.updateMatrixWorld();
    // The ridge is up to a kilometre behind the southern viewpoints.
    fog.near=ortho ? (overcast?3020:3150) : (overcast?38:110);
    fog.far=ortho ? (overcast?3900:4220) : (overcast?480:1330);
  };
  return (season:Season,wet:boolean)=>{
    overcast=wet;
    const winter=season==='winter';
    horizon.setHex(wet ? (winter?0xd5e1ea:0xbcced4) : climate[season].horizon);
    zenith.setHex(wet ? (winter?0x91a8bd:0x748b9c) : climate[season].sky);
    fog.color.copy(horizon);
  };
}
