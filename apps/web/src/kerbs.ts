import {BufferAttribute, CanvasTexture, DoubleSide, MeshBasicMaterial, NearestFilter, RepeatWrapping, SRGBColorSpace} from 'three';
import {groundHeight, type CampusScene,type Point} from '../../../packages/contracts/scene';
import {closeTo,color,interpolate,MeshBuilder,vertex} from './mesh';
import {groundPainter} from './ground-painter';
import type {streetEdge} from '../../../packages/contracts/roads';
import {exposedPaving} from './site-paving';

// Sample courses along the street, so joints run across each block even on
// diagonal roads. One material covers both the stone cap and the vertical face.
export function createKerbs(scene:CampusScene) {
  const mesh=new MeshBuilder(),uv:number[]=[];
  const paint=groundPainter(mesh,scene.terrain);

  function draw(points:Point[],a:Point,b:Point,level:number,edge:ReturnType<typeof streetEdge>) {
    const length=closeTo(a,b);
    if(length<.02) return;
    const tx=(b[0]-a[0])/length,ty=(b[1]-a[1])/length;
    const start=mesh.coordinates.length;
    const top=level+(edge.kind==='flush' ? .005 : .014);
    const stone=color(edge.tint),side=stone.clone().multiplyScalar(.6);
    for(const part of exposedPaving(scene,points)) {
      paint(part,top,stone);
      for(let i=0;i<part.length;i++) {
        const from=part[i],to=part[(i+1)%part.length];
        const steps=Math.ceil(closeTo(from,to)/1.5);
        for(let j=0;j<steps;j++) {
          const p=interpolate(from,to,j/steps),q=interpolate(from,to,(j+1)/steps);
          const h=groundHeight(scene.terrain,...p),k=groundHeight(scene.terrain,...q);
          mesh.quad(vertex(p,h+.89),vertex(q,k+.89),vertex(q,k+top),vertex(p,h+top),side);
        }
      }
    }
    for(let i=start;i<mesh.coordinates.length;i+=3) {
      const dx=mesh.coordinates[i]-a[0],dy=-mesh.coordinates[i+2]-a[1];
      uv.push((dx*tx+dy*ty)/(4*edge.joint),Math.abs(dx*ty-dy*tx)/edge.width);
    }
  }
  function build() {
    const canvas=document.createElement('canvas');
    canvas.width=128; canvas.height=8;
    const ctx=canvas.getContext('2d')!;
    for(let x=0;x<128;x++) {
      ctx.fillStyle=['#d5cfc0','#c5c2b7','#cbc9bf','#d1cbbf'][x>>5];
      ctx.fillRect(x,0,1,8);
      ctx.fillStyle='#bdb9b1';
      ctx.fillRect(x,(x*37 ^ x>>1)&7,1,1);
    }
    ctx.fillStyle='#eee8d9';ctx.fillRect(0,7,128,1);
    ctx.fillStyle='#918e83';ctx.fillRect(0,0,128,1);
    for(let x=0;x<128;x+=32) {
      ctx.fillStyle='#77766e';ctx.fillRect(x,0,1,8);
      ctx.fillStyle='#e7e3da';ctx.fillRect(x+1,0,1,8);
    }
    const map=new CanvasTexture(canvas);
    map.colorSpace=SRGBColorSpace;
    map.magFilter=NearestFilter;
    map.wrapS=RepeatWrapping;
    const object=mesh.mesh(new MeshBasicMaterial({map,side:DoubleSide,vertexColors:true}));
    object.geometry.setAttribute('uv',new BufferAttribute(new Float32Array(uv),2));
    object.name='street-kerbs';
    return object;
  }
  return {draw,build};
}
