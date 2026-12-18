import {courtSurface} from '../../../packages/contracts/ground';
import {roadWidth} from '../../../packages/contracts/roads';
import type { CampusScene, Point } from '../../../packages/contracts/scene';

export function campusPlan(scene: CampusScene,width: number,height: number,margin: number, focus=scene.boundary,resolution=1) {
  const background = document.createElement('canvas');
  background.width = width*resolution;
  background.height = height*resolution;
  const ctx = background.getContext('2d')!;
  ctx.scale(resolution,resolution);
  const xs = focus.map(([x]) => x), ys = focus.map(([, y]) => y);
  const west = Math.min(...xs), east = Math.max(...xs);
  const south = Math.min(...ys), north = Math.max(...ys);
  const scale = Math.min((width - margin) / (east - west), (height - margin) / (north - south));
  const at = ([x, y]: Point): Point => [
    width / 2 + (x - (west + east) / 2) * scale,
    height / 2 - (y - (south + north) / 2) * scale,
  ];
  function trace(points: Point[]) {
    ctx.moveTo(...at(points[0]));
    for (const point of points.slice(1)) ctx.lineTo(...at(point));
  }
  const detail=width>300;
  ctx.fillStyle = detail?'#e7eee7':'#e8ecdb';
  ctx.fillRect(0, 0, width, height);
  if(detail) {
    ctx.fillStyle='#ccdacf';
    for(let x=0;x<width;x+=12) for(let y=0;y<height;y+=12) ctx.fillRect(x,y,.8,.8);
  }
  ctx.beginPath();
  trace(scene.boundary);
  ctx.closePath();
  if(detail) {
    ctx.strokeStyle='#a1bcae';ctx.lineWidth=2.6;ctx.stroke();
    ctx.strokeStyle='#fafaf1';ctx.lineWidth=1.7;ctx.stroke();
  }
  ctx.fillStyle = detail?'#d5e6c8':'#b7cd9a';
  ctx.fill();
  ctx.save();
  ctx.clip();
  if(detail) {
    const fill=(outline:Point[],color:string)=>{
      ctx.beginPath();trace(outline);ctx.closePath();ctx.fillStyle=color;ctx.fill();
    };
    for(const a of scene.streets?.surfaces ?? []) {
      fill(a.outline,['planting','turf','mulch','dormant'].includes(a.material)?'#b6d3a4':'#eae6d6');
    }
    for(const t of scene.site?.terraces ?? []) fill(t.outline,t.paving==='turf'?'#aad099':'#ede7da');
    for(const ground of scene.sportsGrounds ?? []) if(!ground.buildingId) {
      fill(courtSurface(ground).outline,ground.kind==='track'?'#d89779':
        ground.kind==='football'?'#91bf82':ground.kind==='surface'?'#b6d5c6':'#91b7ad');
      ctx.strokeStyle='#fff9ed';ctx.lineWidth=.45;ctx.stroke();
    }
  }
  ctx.fillStyle = detail?'#83c7dc':'#80afaf';
  for (const land of scene.land) if (land.kind === 'water') for (const polygon of land.polygons) {
    ctx.beginPath();
    for (const ring of polygon) { trace(ring); ctx.closePath(); }
    if(detail) { ctx.lineWidth=1.9;ctx.strokeStyle='#f8f7e8';ctx.stroke(); }
    ctx.fill('evenodd');
  }
  ctx.lineJoin='round';
  ctx.lineCap='round';
  for(const pass of detail?[0,1]:[1]) for(const road of scene.roads) {
    const meters=scene.streets?.roads[road.id]?.width ?? roadWidth(road.kind);
    ctx.beginPath();
    ctx.strokeStyle=detail ? (!pass?'#c7cdbc':meters>=4?'#fffdf5':'#f4f6e8') : '#789077';
    ctx.lineWidth=detail ? Math.max(.8,meters*scale)+(pass?0:.8) : .7;
    trace(road.points);
    ctx.stroke();
  }
  ctx.fillStyle = detail?'#899f99':'#55715f';
  ctx.strokeStyle='#607d78';ctx.lineWidth=.45;
  for (const building of scene.buildings.filter((item) => item.campus && item.status !== 'demolished')) {
    for (const polygon of building.polygons) {
      ctx.beginPath();
      for (const ring of polygon) { trace(ring); ctx.closePath(); }
      if(detail) {
        ctx.save();ctx.translate(0,1);
        ctx.strokeStyle='#53736966';ctx.lineWidth=1.4;ctx.stroke();ctx.restore();
      }
      ctx.fill('evenodd');
      if(detail) ctx.stroke();
    }
  }
  ctx.restore();

  return {background,at};
}

export function drawWalkRoute(ctx:CanvasRenderingContext2D,at:(p:Point)=>Point,route:Point[],size=4) {
  ctx.save();
  ctx.beginPath();
  route.forEach((p,i)=>i ? ctx.lineTo(...at(p)) : ctx.moveTo(...at(p)));
  ctx.lineJoin='round';
  ctx.strokeStyle='#fff6de';
  ctx.lineWidth=size+2;
  ctx.stroke();
  ctx.strokeStyle='#126e76';
  ctx.lineWidth=size;
  ctx.stroke();
  for(const i of [0,route.length-1]) {
    ctx.beginPath();
    ctx.arc(...at(route[i]),size*1.55,0,Math.PI*2);
    ctx.fillStyle=i===0?'#126e76':'#bd5124';
    ctx.fill();
    ctx.strokeStyle='#fff6de';
    ctx.lineWidth=2;
    ctx.stroke();
  }
  ctx.restore();
}

export function makeMinimap(canvas: HTMLCanvasElement,scene: CampusScene) {
  const context=canvas.getContext('2d')!;
  const {background,at}=campusPlan(scene,canvas.width,canvas.height,14);

  let lastPosition: Point | undefined;
  let lastDrone: Point | undefined;
  let lastGate: number | undefined;
  let lastPath:Point[]|undefined;
  return (position?: Point, drone?: Point, course?: Point[], gate?: number, path?:Point[]) => {
    if (lastPath===path && position===lastPosition && drone?.[0]===lastDrone?.[0] && drone?.[1]===lastDrone?.[1] && gate===lastGate && position) return;
    lastPath=path;
    lastPosition = position;
    lastDrone = drone;
    lastGate = gate;
    context.drawImage(background, 0, 0);
    if (course && gate!==undefined) drawFlightRoute(context,at,course,gate);
    if(path && gate===undefined) drawWalkRoute(context,at,path,2.4);
    if (!position) return;
    const [x, y] = at(position);
    context.beginPath();
    context.arc(x, y, 4.3, 0, Math.PI * 2);
    context.fillStyle = '#a7462a';
    context.fill();
    context.strokeStyle = '#ffefce';
    context.lineWidth = 1.6;
    context.stroke();
    if (drone) {
      const [x,y]=at(drone);
      context.beginPath();
      context.moveTo(x,y-5);
      context.lineTo(x+4,y);
      context.lineTo(x,y+5);
      context.lineTo(x-4,y);
      context.closePath();
      context.fillStyle='#295f83';
      context.fill();
      context.stroke();
    }
  };
}

export function drawFlightRoute(context: CanvasRenderingContext2D, at: (point:Point)=>Point,
  course: Point[], active?: number) {
  context.beginPath();
  course.forEach((point,i)=>{
    if (i===0) context.moveTo(...at(point));
    else context.lineTo(...at(point));
  });
  context.lineWidth=1.8;
  context.strokeStyle='#9f6824';
  context.setLineDash([4,3]);
  context.stroke();
  context.setLineDash([]);
  if (active!==undefined) {
    context.beginPath();
    context.arc(...at(course[active]),4,0,Math.PI*2);
    context.fillStyle='#ffc75f';
    context.fill();
    context.stroke();
    return;
  }
  context.font='bold 9px system-ui';
  context.textAlign='center';
  context.textBaseline='middle';
  const stops=course.map(at);
  for (const point of stops) {
    context.beginPath();
    context.arc(...point,2.7,0,Math.PI*2);
    context.fillStyle='#8d5827';
    context.fill();
  }
  const placed:Point[]=[];
  stops.forEach(([x,y],i)=>{
    const nearby=([a,b]:Point,radius:number)=>Math.hypot(a-x,b-y)<radius;
    const directions:Point[]=stops.some((stop,j)=>j!==i && nearby(stop,14))
      ? [[0,-13],[13,0],[0,13],[-13,0],[17,-13],[-17,-13],[17,13],[-17,13]] : [[0,0]];
    const candidate=directions.map(([u,v]):Point=>[x+u,y+v]).find(([a,b])=>
      a>=8 && b>=8 && a<context.canvas.width-8 && b<context.canvas.height-8 &&
      !placed.some(([c,d])=>Math.hypot(a-c,b-d)<16) &&
      !stops.some(([c,d],j)=>j!==i && Math.hypot(a-c,b-d)<8));
    if (!candidate) return;
    placed.push(candidate);
    context.beginPath();
    context.moveTo(x,y);
    context.lineTo(...candidate);
    context.stroke();
    context.beginPath();
    context.arc(...candidate,7,0,Math.PI*2);
    context.fillStyle='#f9d49b';
    context.fill();
    context.stroke();
    context.fillStyle='#422c20';
    context.fillText(String(i+1),candidate[0],candidate[1]+.5);
  });
}
