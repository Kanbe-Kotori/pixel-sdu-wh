import type {WebGLProgramParametersWithUniforms} from 'three';

// UVs are metres from the motif centre. Quantise the number of stones on
// each ring so the radial joints meet cleanly across the polar seam.
export function radialStone(shader:WebGLProgramParametersWithUniforms) {
  shader.vertexShader='varying vec2 court;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
    #include <begin_vertex>
    court=uv;
  `);
  shader.fragmentShader='varying vec2 court;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
    float radius=length(court);
    float angle=atan(court.y,court.x+.00001)/6.2831853+.5;
    float course=radius/.53;
    float row=floor(course);
    float cell=angle*max(8.,floor((row+.5)*4.8))+.5*mod(row,2.);
    float pixel=clamp(length(fwidth(court)),.001,1.);
    float detail=1.-smoothstep(.12,.46,pixel);
    vec2 joint=abs(fract(vec2(course,cell)+.5)-.5)*vec2(.53,.69);
    float seam=1.-smoothstep(.0,.016+pixel*.65,min(joint.x,joint.y));
    float speck=fract(dot(fract(vec2(row,floor(cell))*.1031),vec2(43.13,19.27)));
    float trim=abs(fract(course/12.+.5)-.5)*12.;
    float line=1.-smoothstep(.44,.55+pixel,trim);
    float rim=1.-smoothstep(.82,.96+pixel,abs(radius-39.3));
    vec3 granite=mix(vec3(.535,.506,.474),vec3(.32,.337,.343),.23*line+.39*rim);
    granite*=1.+detail*(.14*(speck-.5)-.26*seam);
    diffuseColor.rgb=mix(vec3(.49,.36,.315),granite,smoothstep(5.95,6.12+pixel,radius));
  `);
}
