import {CanvasTexture,CircleGeometry,Mesh,MeshBasicMaterial,SRGBColorSpace} from 'three';
import type {CampusFixture} from '../../../packages/contracts/architecture';
import {groundHeight,type CampusScene} from '../../../packages/contracts/scene';

// Cast lettering and tread are drawn once, so the offline map needs no photo.
function ironFace(inscription:string){
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=512;
  const ctx=canvas.getContext('2d')!;
  ctx.translate(256,256);
  ctx.fillStyle='#554c43';
  ctx.fillRect(-256,-256,512,512);
  ctx.lineJoin='round';
  ctx.lineCap='round';
  ctx.textAlign='center';
  ctx.textBaseline='middle';
  ctx.font='bold 70px "Microsoft YaHei", "PingFang SC", sans-serif';
  const ring=(r:number,width:number)=>{
    ctx.lineWidth=width;
    ctx.beginPath();ctx.arc(0,0,r,0,2*Math.PI);ctx.stroke();
  };
  const text=Array.from(inscription);
  for(const [offset,ink] of [[4,'#221f1d'],[-2,'#c3a477'],[0,'#8c7660']] as const){
    ctx.save();
    ctx.translate(offset,offset);
    ctx.strokeStyle=ink;
    ctx.fillStyle=offset===0 ? '#eed6a9' : ink;
    ring(247,12); ring(232,4);ring(147,6);ring(80,9);ring(62,4);
    for (let i=0;i<4;i++){
      ctx.save();
      ctx.rotate(i*Math.PI/2);
      ctx.beginPath();ctx.arc(0,0,120,.05,1.32);ctx.lineWidth=26;ctx.stroke();
      ctx.restore();
    }
    for(let i=-10;i<=10;i++){
      ctx.save();
      ctx.rotate(Math.PI+i*.213);
      ctx.beginPath();ctx.moveTo(-13,-165);ctx.lineTo(7,-191);ctx.lineTo(-13,-216);
      ctx.lineWidth=9;ctx.stroke();
      ctx.restore();
    }
    ctx.lineWidth=9;
    ctx.beginPath();ctx.moveTo(-41,0);ctx.lineTo(-20,-30);ctx.lineTo(32,-30);
    ctx.lineTo(14,-3);ctx.lineTo(42,-3);ctx.lineTo(18,28);ctx.lineTo(-32,28);ctx.lineTo(-12,0);ctx.closePath();ctx.stroke();
    text.forEach((ch,i)=>{
      ctx.save();ctx.rotate((i-(text.length-1)/2)*.416);
      ctx.fillText(ch,0,-191);ctx.restore();
    });
    ctx.restore();
  }
  ctx.fillStyle='#201e1a';
  ctx.beginPath();ctx.arc(54,116,12,0,2*Math.PI);ctx.fill();
  // Repeatable flecks of oxidised iron.
  for(let i=1;i<=7400;i++){
    ctx.fillStyle=i%3 ? '#f3b16522' : '#190f0740';
    ctx.fillRect(Math.sin(i*322.42)*256,Math.cos(i*672.27)*256,1+i%4,2);
  }
  const texture=new CanvasTexture(canvas);
  texture.colorSpace=SRGBColorSpace;
  texture.anisotropy=4;
  return texture;
}

export function inscribedCover(scene:CampusScene,prop:CampusFixture,base:number){
  const geometry=new CircleGeometry(1,48);
  const pos=geometry.getAttribute('position');
  const [x,y]=prop.at,angle=(prop.bearing ?? 0)*Math.PI/180;
  const c=Math.cos(angle),s=Math.sin(angle);
  const rise=base-groundHeight(scene.terrain,x,y)+prop.height;
  for(let i=0;i<pos.count;i++){
    const u=pos.getX(i)*prop.width/2,v=pos.getY(i)*prop.depth/2;
    const east=x+c*u-s*v,north=y+s*u+c*v;
    pos.setXYZ(i,east,groundHeight(scene.terrain,east,north)+rise,-north);
  }
  geometry.computeVertexNormals();
  const mesh=new Mesh(geometry,new MeshBasicMaterial({map:ironFace(prop.inscription!)}));
  mesh.name='inscribed-cover';
  return mesh;
}
