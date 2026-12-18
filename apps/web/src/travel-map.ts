import {isDormName,travelKey,type CampusScene,type Point,type TravelPoint} from '../../../packages/contracts/scene';
import {campusPlan,drawWalkRoute} from './minimap';
import {planView} from './plan-view';

export const travelMapHelp='红点是你。点标记传送，拖动平移，滚轮、双指或加减按钮缩放。';

export function bindTravelMap(scene: CampusScene,choose: (point: TravelPoint) => void) {
  const canvas=document.querySelector<HTMLCanvasElement>('#campus-map-canvas')!;
  const controls=document.querySelector<HTMLElement>('#campus-map-viewport .campus-map-zoom')!;
  const destinationLayer=document.getElementById('campus-map-destinations')!;
  const ctx=canvas.getContext('2d')!;
  const {width,height}=canvas;
  const {background,at}=campusPlan(scene,width,height,24,scene.boundary,4);
  const buildingNames=new Map(scene.buildings.map(({id,name})=>[id,name]));
  const landmarkNames=new Map(scene.landmarks?.map(({id,name})=>[id,name]));
  let targets: {point:Point;marker:HTMLButtonElement}[]=[];
  let route:Point[]|undefined;
  let housingView=false;
  let position:Point=[0,0];
  const view=planView(canvas,draw);
  function draw() {
    view.paint(ctx,background);
    if(route) drawWalkRoute(ctx,p=>view.project(at(p)),route);
    const [x,y]=view.project(position);
    const size=canvas.clientWidth;
    if(!size) return;
    const scale=size/width,h=height*scale;
    // Reserve the compass, zoom controls and player. Move only the marker on screen,
    // drawing a leader back to the exact arrival when two stops are very close.
    const boxes=[
      [size-54,0,size,38],
      [x*scale-9,y*scale-9,x*scale+9,y*scale+9],
    ];
    if(controls.offsetTop<h-1) boxes.push([controls.offsetLeft-3,controls.offsetTop-3,size,h]);
    const fits=(cx:number,cy:number,rx:number,ry:number)=>cx-rx>=0 && cx+rx<=size && cy-ry>=0 && cy+ry<=h &&
      boxes.every(([l,t,r,b])=>cx+rx<=l || cx-rx>=r || cy+ry<=t || cy-ry>=b);
    const pins:{marker:HTMLButtonElement;cx:number;cy:number}[]=[];
    for(const {point,marker} of targets) {
      const [a,b]=view.project(point);
      marker.hidden=a<0 || a>width || b<0 || b>height;
      if(marker.hidden) continue;
      let cx=a*scale,cy=b*scale;
      if(!fits(cx,cy,15,15)) {
        findSpot: for(let r=8;r<=88;r+=8) {
          for(let i=0;i<16;i++) {
            const angle=i*Math.PI/8;
            const u=cx+r*Math.cos(angle),v=cy+r*Math.sin(angle);
            if(fits(u,v,15,15)) { cx=u;cy=v;break findSpot; }
          }
        }
        ctx.beginPath();
        ctx.moveTo(a,b);ctx.lineTo(cx/scale,cy/scale);
        ctx.strokeStyle='#fffbe8';ctx.lineWidth=3/scale;ctx.stroke();
        ctx.strokeStyle='#35584e';ctx.lineWidth=1.2/scale;ctx.stroke();
      }
      marker.style.left=cx+'px';
      marker.style.top=cy+'px';
      boxes.push([cx-14,cy-14,cx+14,cy+14]);
      pins.push({marker,cx,cy});
    }
    // Place names after all pins so labels never cover a neighbouring button.
    for(const {marker,cx,cy} of pins) {
      if(housingView) continue;
      const half=((marker.lastElementChild?.textContent?.length ?? 0)*11+12)/2;
      const direction=[1,-1].find(sign=>fits(cx+sign*(15+half),cy,half,11));
      marker.toggleAttribute('data-compact',!direction);
      marker.toggleAttribute('data-flipped',direction ? direction<0 : cx>size/2);
      if(direction) {
        const mid=cx+direction*(15+half);
        boxes.push([mid-half,cy-11,mid+half,cy+11]);
      }
    }
    ctx.fillStyle='#c2462b';
    ctx.strokeStyle='#fff9eb';
    ctx.lineWidth=2/scale;
    ctx.beginPath();ctx.arc(x,y,6/scale,0,Math.PI*2);ctx.fill();ctx.stroke();
  }

  function reset() {
    const points=route?.map(at) ?? targets.map(t=>t.point);
    const xs=points.map(([x])=>x),ys=points.map(([,y])=>y);
    const zoom=Math.min(route || housingView ? 7 : 2.25,.85*width/Math.max(1,Math.max(...xs)-Math.min(...xs)),
      .85*height/Math.max(1,Math.max(...ys)-Math.min(...ys)));
    view.set(zoom,points.length ? [(Math.min(...xs)+Math.max(...xs))/2,(Math.min(...ys)+Math.max(...ys))/2] : position);
  }
  document.getElementById('campus-map-zoom-in')!.onclick=()=>view.by(1.35);
  document.getElementById('campus-map-zoom-out')!.onclick=()=>view.by(1/1.35);
  document.getElementById('campus-map-reset')!.onclick=reset;
  new ResizeObserver(draw).observe(canvas);

  const nameFor=(point:TravelPoint)=>point.buildingId ? buildingNames.get(point.buildingId) : landmarkNames.get(point.landmarkId!);
  const common=document.getElementById('map-common')!,dorms=document.getElementById('map-dorms')!;
  function show(points:TravelPoint[],residential:boolean) {
    housingView=residential;
    common.setAttribute('aria-pressed',String(!residential));
    dorms.setAttribute('aria-pressed',String(residential));
    targets=points.map((point)=>{
      const name=nameFor(point);
      const marker=document.createElement('button');
      const label=document.createElement('span');
      marker.type='button';
      marker.className='campus-map-marker';
      marker.dataset.kind=residential ? 'dorm' : point.buildingId ? 'building' : 'landmark';
      marker.dataset.destination=travelKey(point);
      label.textContent=name || '未命名地点';
      marker.setAttribute('aria-label','传送至'+label.textContent);
      marker.title=label.textContent;
      marker.textContent=residential ? label.textContent.slice(1) : point.buildingId ? '▦' : '◆';
      if(!residential) marker.append(label);
      marker.addEventListener('click',()=>choose(point));
      return {point:at(point.arrival),marker};
    });
    destinationLayer.replaceChildren(...targets.map(({marker})=>marker));
    reset();
  }
  return (current:Point,points:TravelPoint[],path?:Point[])=>{
    route=path;
    position=at(current);
    const regular=points.filter(p=>!isDormName(nameFor(p)));
    const housing=points.filter(p=>isDormName(nameFor(p)));
    document.getElementById('map-groups')!.hidden=!housing.length || !regular.length;
    common.onclick=()=>show(regular,false);
    dorms.onclick=()=>show(housing,true);
    show(regular.length ? regular : housing,!regular.length);
  };
}
