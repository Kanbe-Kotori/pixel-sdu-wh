import * as THREE from 'three';

// A periodic volume of particles in world space. Camera movement reveals new
// particles at the far edge, while the terrain and buildings occlude nearer ones.
export function createPrecipitation(scene:THREE.Scene) {
  const overviewTarget=new THREE.Vector3();
  const uniforms={
    seconds:{value:0}, snow:{value:false}, overview:{value:false},
    center:{value:new THREE.Vector3()}, extent:{value:36},
    viewport:{value:new THREE.Vector4()},
  };
  function createLayer() {
    const geometry=new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute([
      -1,-1,0, 1,-1,0, 1,1,0, -1,1,0
    ],3));
    geometry.setIndex([0,1,2,0,2,3]);
    // All motion is computed on the GPU in one draw call.
    const seeds=new Float32Array(6400*4);
    for(let i=0;i<seeds.length;i++) seeds[i]=Math.random();
    geometry.setAttribute('seed',new THREE.InstancedBufferAttribute(seeds,4));
    const material=new THREE.ShaderMaterial({
      uniforms,transparent:true,depthWrite:false,
      vertexShader:`
        attribute vec4 seed;
        uniform vec3 center;
        uniform vec4 viewport;
        uniform float seconds,extent;
        uniform bool snow,overview;
        varying float opacity;
        varying vec2 corner;
        void main(){
          float speed=snow ? .043 : .32;
          float drop=seconds*speed*(.8+.4*seed.w);
          vec3 drift=vec3(.17,-1.,.055)*drop;
          if(snow) drift.xz+=.015*vec2(sin(1.3*seconds+seed.x*16.),cos(.92*seconds+seed.z*17.));
          vec3 offset=fract(seed.xyz+drift-center/extent)-.5;
          vec4 eye=viewMatrix*vec4(center+offset*extent,1.);
          vec4 clip=projectionMatrix*eye;
          float fade=1.-smoothstep(.39,.5,max(max(abs(offset.x),abs(offset.y)),abs(offset.z)));
          float nearFactor=overview ? seed.y : 1.-smoothstep(.8,extent*.55,-eye.z);
          if(!overview) fade*=smoothstep(.3,1.7,-eye.z);
          float scale=.55+.62*nearFactor+.20*seed.w;
          vec2 axis=(viewMatrix*vec4(.17,-1.,.055,0.)).xy;
          float slope=length(axis);
          axis=snow || slope<.01 ? vec2(0.,1.) : axis/slope;
          vec2 across=vec2(axis.y,-axis.x);
          float halfWidth=snow ? 1.75 : .56;
          float halfLength=snow ? halfWidth : 1.+6.*slope;
          vec2 pixel=across*position.x*halfWidth+axis*position.y*halfLength;
          clip.xy+=pixel*scale*2.*clip.w/viewport.zw;
          gl_Position=clip;
          corner=position.xy;
          opacity=fade*(snow ? .83 : .39)*(.63+.37*nearFactor);
        }`,
      fragmentShader:`
        varying vec2 corner;
        varying float opacity;
        uniform bool snow;
        void main(){
          if(snow && min(abs(corner.x),abs(corner.y))>.57) discard;
          float alpha=snow ? opacity : opacity*(.72+.28*corner.y);
          gl_FragColor=vec4(snow ? vec3(1.) : vec3(.68,.84,1.),alpha);
          #include <colorspace_fragment>
        }`,
    });
    const mesh=new THREE.Mesh(geometry,material);
    mesh.frustumCulled=false;
    mesh.renderOrder=5;
    scene.add(mesh);
    return mesh;
  }
  let layer:ReturnType<typeof createLayer>|undefined;
  return {
    overviewTarget,
    get enabled(){ return !!layer?.visible; },
    set(enabled:boolean,snow:boolean) {
      uniforms.snow.value=snow;
      if(enabled) layer??=createLayer();
      if(layer) layer.visible=enabled;
    },
    prepare(renderer:THREE.WebGLRenderer,camera:THREE.Camera) {
      if(!layer?.visible) return;
      const ortho=camera instanceof THREE.OrthographicCamera;
      uniforms.overview.value=ortho;
      uniforms.seconds.value=performance.now()/1000;
      const viewport=renderer.getViewport(uniforms.viewport.value);
      const center=uniforms.center.value;
      if(ortho) {
        const span=Math.max(camera.top-camera.bottom,camera.right-camera.left);
        uniforms.extent.value=span*1.38;
        // Put most particles in front of the focus, even for a close doorway view.
        camera.getWorldDirection(center).multiplyScalar(-span*.29).add(overviewTarget);
      } else {
        uniforms.extent.value=36;
        center.copy(camera.position);
      }
      const density=Math.min(1,Math.sqrt(viewport.z*viewport.w/850000));
      layer.geometry.instanceCount=Math.round((ortho ? 2100 : 6400)*density*(uniforms.snow.value ? .7 : 1));
    },
  };
}
