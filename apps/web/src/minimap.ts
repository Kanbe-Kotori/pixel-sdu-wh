import type { CampusScene, Point } from '../../../packages/contracts/scene';

export function campusPlan(scene: CampusScene,width: number,height: number,margin: number, focus=scene.boundary) {
  const background = document.createElement('canvas');
  background.width = width;
  background.height = height;
  const ctx = background.getContext('2d')!;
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
  ctx.fillStyle = '#e8ecdb';
  ctx.fillRect(0, 0, width, height);
  ctx.beginPath();
  trace(scene.boundary);
  ctx.closePath();
  ctx.fillStyle = '#b7cd9a';
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = '#80afaf';
  for (const land of scene.land) if (land.kind === 'water') for (const polygon of land.polygons) {
    ctx.beginPath();
    for (const ring of polygon) { trace(ring); ctx.closePath(); }
    ctx.fill('evenodd');
  }
  ctx.strokeStyle = '#789077';
  ctx.lineWidth = width>300 ? 1.2 : .7;
  ctx.beginPath();
  scene.roads.forEach(({ points }) => trace(points));
  ctx.stroke();
  ctx.fillStyle = '#55715f';
  for (const building of scene.buildings.filter((item) => item.campus && item.status !== 'demolished')) {
    for (const polygon of building.polygons) {
      ctx.beginPath();
      for (const ring of polygon) { trace(ring); ctx.closePath(); }
      ctx.fill('evenodd');
    }
  }
  ctx.restore();

  return {background,at};
}

export function makeMinimap(canvas: HTMLCanvasElement,scene: CampusScene,
  annotate?: (context:CanvasRenderingContext2D, at:(point:Point)=>Point)=>void) {
  const context=canvas.getContext('2d')!;
  const {background,at}=campusPlan(scene,canvas.width,canvas.height,14);
  let marked = background;
  if (annotate) {
    marked = background.cloneNode() as HTMLCanvasElement;
    const layer = marked.getContext('2d')!;
    layer.drawImage(background,0,0);
    annotate(layer,at);
  }

  let lastPosition: Point | undefined;
  let lastDrone: Point | undefined;
  let lastGate: number | undefined;
  let lastMarked: boolean | undefined;
  return (position?: Point, drone?: Point, course?: Point[], gate?: number, showMarks = true) => {
    if (position===lastPosition && drone?.[0]===lastDrone?.[0] && drone?.[1]===lastDrone?.[1] && gate===lastGate && showMarks===lastMarked && position) return;
    lastPosition = position;
    lastDrone = drone;
    lastGate = gate;
    lastMarked = showMarks;
    context.drawImage(showMarks ? marked : background, 0, 0);
    if (course && gate!==undefined) drawFlightRoute(context,at,course,gate);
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
