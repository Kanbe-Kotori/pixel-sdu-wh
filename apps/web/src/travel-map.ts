import { travelKey,type CampusScene,type Point,type TravelPoint } from '../../../packages/contracts/scene';
import { campusPlan } from './minimap';

export const travelMapHelp='点建筑或地标的标记传送。拖动平移，滚轮或加减按钮缩放。';

export function bindTravelMap(scene: CampusScene,choose: (point: TravelPoint) => void) {
  const canvas=document.querySelector<HTMLCanvasElement>('#campus-map-canvas')!;
  const destinationLayer=document.getElementById('campus-map-destinations')!;
  const ctx=canvas.getContext('2d')!;
  const {width,height}=canvas;
  const {background,at}=campusPlan(scene,width,height,24);
  const buildingNames=new Map(scene.buildings.map(({id,name})=>[id,name]));
  const landmarkNames=new Map(scene.landmarks?.map(({id,name})=>[id,name]));
  let targets: {point:Point;marker:HTMLButtonElement}[]=[];
  let position:Point=[0,0];
  let pan:Point=[0,0];
  let zoom=2.25;
  let drag: {id:number;point:Point}|undefined;

  function draw() {
    ctx.fillStyle='#e8ecdb';
    ctx.fillRect(0,0,width,height);
    ctx.drawImage(background,pan[0],pan[1],width*zoom,height*zoom);
    const [x,y]=position;
    ctx.fillStyle='#ab4533';
    ctx.strokeStyle='#fff2d7';
    ctx.lineWidth=2;
    ctx.beginPath();
    ctx.arc(x*zoom+pan[0],y*zoom+pan[1],6,0,Math.PI*2);
    ctx.fill();
    ctx.stroke();
    for (const {point:[x,y],marker} of targets) {
      const left=x*zoom+pan[0],top=y*zoom+pan[1];
      marker.hidden=left<10 || left>width-10 || top<10 || top>height-10;
      marker.style.left=left/width*100+'%';
      marker.style.top=top/height*100+'%';
      marker.toggleAttribute('data-flipped',left>width*.74);
    }
  }

  function updatePan(x:number,y:number) {
    const bound=(offset:number,size:number)=>Math.max(size*(1-zoom),Math.min(0,offset));
    pan=[bound(x,width),bound(y,height)];
    draw();
  }

  function reset() {
    zoom=2.25;
    const points=targets.map(({point})=>point);
    const xs=points.map(([x])=>x),ys=points.map(([,y])=>y);
    const center=points.length ? [(Math.min(...xs)+Math.max(...xs))/2,(Math.min(...ys)+Math.max(...ys))/2] : position;
    updatePan(width/2-center[0]*zoom,height/2-center[1]*zoom);
  }

  function zoomBy(factor:number,[x,y]:Point=[width/2,height/2]) {
    const previous=zoom;
    zoom=Math.max(1,Math.min(9,zoom*factor));
    updatePan(x-(x-pan[0])*zoom/previous,y-(y-pan[1])*zoom/previous);
  }

  function pointer(event: MouseEvent): Point {
    const rect=canvas.getBoundingClientRect();
    return [(event.clientX-rect.left)*width/rect.width,(event.clientY-rect.top)*height/rect.height];
  }

  document.getElementById('campus-map-zoom-in')!.addEventListener('click',()=>zoomBy(1.35));
  document.getElementById('campus-map-zoom-out')!.addEventListener('click',()=>zoomBy(1/1.35));
  document.getElementById('campus-map-reset')!.addEventListener('click',reset);
  canvas.parentElement!.addEventListener('wheel',(event)=>{
    event.preventDefault();
    zoomBy(Math.exp(Math.max(-120,Math.min(120,-event.deltaY))*.004),pointer(event));
  },{passive:false});
  canvas.addEventListener('pointerdown',(event)=>{
    if (event.button!==0 || drag) return;
    drag={id:event.pointerId,point:pointer(event)};
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove',(event)=>{
    if (drag?.id!==event.pointerId) return;
    const next=pointer(event),[x,y]=drag.point;
    updatePan(pan[0]+next[0]-x,pan[1]+next[1]-y);
    drag.point=next;
  });
  canvas.addEventListener('lostpointercapture',(event)=>{
    if (drag?.id===event.pointerId) drag=undefined;
  });

  return (current: Point,points: TravelPoint[])=>{
    position=at(current);
    targets=points.map((point)=>{
      const name=point.buildingId ? buildingNames.get(point.buildingId) : landmarkNames.get(point.landmarkId!);
      const marker=document.createElement('button');
      const label=document.createElement('span');
      marker.type='button';
      marker.className='campus-map-marker';
      marker.dataset.kind=point.buildingId ? 'building' : 'landmark';
      marker.dataset.destination=travelKey(point);
      label.textContent=name || '未命名地点';
      marker.setAttribute('aria-label','传送至'+label.textContent);
      marker.textContent=point.buildingId ? '▦' : '◆';
      marker.append(label);
      marker.addEventListener('click',()=>choose(point));
      return {point:at(point.arrival),marker};
    });
    destinationLayer.replaceChildren(...targets.map(({marker})=>marker));
    reset();
  };
}
