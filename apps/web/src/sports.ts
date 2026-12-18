import {courtSurface} from '../../../packages/contracts/ground';
import type {Color} from 'three';
import {boxRing, type SportGround} from '../../../packages/contracts/architecture';
import {groundHeight, type CampusScene, type Point, type Terrain} from '../../../packages/contracts/scene';
import {MeshBuilder, color, vertex} from './mesh';
import {groundPainter, stroke} from './ground-painter';

const palette: Record<SportGround['tone'],string> = {
  turquoise:'#659591', rust:'#ad6956', grass:'#688e54', hard:'#aea492', sand:'#c9b48e', blue:'#527dab', sage:'#89977b',
};
const white = color(0xeee7cb);
const trackLanes = 8;
const laneWidth = 1.22;
const trackEdge = 2.1;

function toCampus(ground: SportGround) {
  const [x,y,,,angle=0] = ground.plan;
  const radians = angle*Math.PI/180;
  const c = Math.cos(radians), s = Math.sin(radians);
  return ([u,v]: Point): Point => [x+u*c-v*s,y+u*s+v*c];
}

const rectangle = (left: number,bottom: number,right: number,top: number): Point[] =>
  [[left,bottom],[right,bottom],[right,top],[left,top],[left,bottom]];
const arc = (x: number,y: number,r: number,start = 0,end = Math.PI*2,segments = 24): Point[] =>
  Array.from({length:segments+1},(_,i) => {
    const a = start+(end-start)*i/segments;
    return [x+Math.cos(a)*r,y+Math.sin(a)*r];
  });

function oval(width: number,length: number) {
  const radius = width/2, center = length/2-radius;
  const loop = [...arc(0,center,radius,0,Math.PI,16),...arc(0,-center,radius,Math.PI,2*Math.PI,16)];
  return [...loop,loop[0]];
}

function markings(ground: SportGround): Point[][] {
  const [,,width,length] = ground.plan;
  const w = width/2, h = length/2;
  if (ground.kind === 'surface') return ground.marked ? [rectangle(-w,-h,w,h),[[-w,0],[w,0]]] : [];
  if (ground.kind === 'track') {
    return Array.from({length:trackLanes+1},(_,i) => {
      const inset = trackEdge + i*laneWidth;
      return oval(width-2*inset,length-2*inset);
    });
  }
  const lines: Point[][] = [rectangle(-w,-h,w,h)];
  if (!ground.equipment || !['tennis','badminton','volleyball'].includes(ground.kind)) {
    lines.push([[-w,0],[w,0]]);
  }
  if (ground.kind === 'football' || ground.kind === 'practice') {
    lines.push(arc(0,0,Math.min(w*.27,h*.17)));
    if (ground.kind === 'football') {
      for (const end of [-1,1]) {
        const direction = end > 0 ? Math.PI : 0;
        const spot = h * .79, arcRadius = Math.min(9.15,w*.27);
        const sweep = Math.asin(Math.min(.97,(h*.156*2-(h-spot))/arcRadius));
        lines.push(
          rectangle(-w*.59,end*h,w*.59,end*(h-length*.156)),
          rectangle(-w*.27,end*h,w*.27,end*(h-length*.052)),
          arc(-w,end*h,Math.min(width*.02,2),end > 0 ? -Math.PI/2 : 0,end > 0 ? 0 : Math.PI/2,8),
          arc(w,end*h,Math.min(width*.02,2),end > 0 ? Math.PI : Math.PI/2,end > 0 ? Math.PI*1.5 : Math.PI,8),
          arc(0,end*spot,arcRadius,direction+sweep,direction+Math.PI-sweep,14),
        );
      }
    } else {
      for (const end of [-1,1]) {
        const area = Array.from({length:19},(_,i):Point => {
          const t = i*Math.PI/18;
          return [w*.67*Math.cos(t),end*(h-Math.min(4.2,h*.21)*Math.sin(t))];
        });
        lines.push(area);
      }
    }
  }
  if (ground.kind === 'basketball') {
    lines.push(arc(0,0,Math.min(w*.25,1.8)));
    const key = Math.min(w*.40,2.45), free = Math.min(h*.47,5.8);
    const three = Math.min(w*.94,6.7);
    for (const end of [-1,1]) {
      const line = end*(h-free);
      lines.push(rectangle(-key,end*h,key,line));
      lines.push(arc(0,line,Math.min(key,1.72),end > 0 ? Math.PI : 0,end > 0 ? Math.PI*2 : Math.PI,12));
      lines.push(arc(0,end*(h-Math.min(1.25,h*.17)),three,
        end > 0 ? Math.PI+.16 : .16,end > 0 ? Math.PI*2-.16 : Math.PI-.16,21));
    }
  }
  if (ground.kind === 'tennis' || ground.kind === 'badminton') {
    const tennis = ground.kind === 'tennis';
    const singles = w*(tennis ? .75 : .85), service = h*(tennis ? .54 : .29);
    lines.push([[-singles,-h],[-singles,h]],[[singles,-h],[singles,h]]);
    if (tennis) lines.push([[0,-service],[0,service]],[[-singles,-service],[singles,-service]],[[-singles,service],[singles,service]]);
    else for (const end of [-1,1]) lines.push([[-w,end*service],[w,end*service]],[[0,end*service],[0,end*h]],
      [[-w,end*h*.89],[w,end*h*.89]]);
  }
  if (ground.kind === 'volleyball' && ground.tone !== 'sand') lines.push([[-w,-h/3],[w,-h/3]],[[-w,h/3],[w,h/3]]);
  return lines;
}

function drawEquipment(mesh:MeshBuilder, terrain:Terrain, ground:SportGround, project:ReturnType<typeof toCampus>) {
  const [,,width,length] = ground.plan;
  const w=width/2, h=length/2;
  const frame=color(0x667b75), cord=color(0x85877c), tape=color(0xe4e1cb);
  const at = (u:number,v:number,z:number) => {
    const point=project([u,v]);
    return vertex(point,groundHeight(terrain,...point)+z);
  };
  const block = (left:number,right:number,a:number,b:number,bottom:number,top:number,tint:Color) => {
    const ring = rectangle(left,Math.min(a,b),right,Math.max(a,b));
    const roof = ring.map(([u,v])=>at(u,v,top));
    mesh.quad(roof[0],roof[1],roof[2],roof[3],tint);
    for (let i=1;i<ring.length;i++) {
      const [u,v]=ring[i-1], [s,t]=ring[i];
      mesh.quad(at(u,v,bottom),at(s,t,bottom),roof[i],roof[i-1],tint);
    }
  };
  const post = (u:number,v:number,size:number,to:number,tint:Color) =>
    block(u-size/2,u+size/2,v-size/2,v+size/2,.78,to,tint);

  if (ground.kind === 'basketball') {
    for (const sign of [-1,1]) {
      const pole = sign*(h+.62), board=sign*(h-1.19), rim=sign*(h-1.54);
      post(0,pole,.15,4.58,frame);
      block(-.055,.055,pole,board,4.34,4.47,frame);
      block(-.88,.88,board-.035,board+.035,3.87,4.88,tape);
      const outside=arc(0,rim,.24,0,Math.PI*2,12), inside=arc(0,rim,.206,0,Math.PI*2,12);
      for (let i=1;i<outside.length;i++) {
        const mark = ([u,v]:Point)=>at(u,v,4.05);
        mesh.quad(mark(inside[i-1]),mark(outside[i-1]),mark(outside[i]),mark(inside[i]),color(0xb26146));
      }
    }
  } else if (ground.kind === 'football' || ground.kind === 'practice') {
    const side = Math.min(w*.20,ground.kind==='football'?3.66:1.57);
    const bar = ground.kind==='football'?3.45:2.63;
    for (const sign of [-1,1]) {
      const line = sign*h;
      post(-side,line,.10,bar,tape);
      post(side,line,.10,bar,tape);
      block(-side,side,line-.05,line+.05,bar-.08,bar,tape);
      for (const u of [-side,side]) {
        const rear = line+sign*.86;
        mesh.quad(at(u-.04,line,bar),at(u+.04,line,bar),at(u+.04,rear,1.10),at(u-.04,rear,1.10),cord);
      }
      block(-side,side,line+sign*.80,line+sign*.86,1.05,1.11,cord);
    }
  } else {
    const side = w+(ground.kind==='tennis'?.70:.12);
    const top = ground.kind==='tennis'?2.04:ground.kind==='badminton'?2.54:3.31;
    const bottom = ground.kind==='tennis'?1.09:top-.80;
    post(-side,0,.12,top+.04,frame);
    post(side,0,.12,top+.04,frame);
    for (const z of [bottom,bottom+(top-bottom)*.36,bottom+(top-bottom)*.70,top-.04]) {
      block(-side,side,-.019,.019,z,z+.029,z===top-.04?tape:cord);
    }
    for (let i=1;i<13;i++) {
      const u = -side+2*side*i/13;
      block(u-.014,u+.014,-.012,.012,bottom,top-.03,cord);
    }
  }
}

export function drawSportsGrounds(mesh: MeshBuilder, scene: CampusScene) {
  const terrainPaint = groundPainter(mesh,scene.terrain);
  const decks=new Map(scene.site?.terraces.map(t=>[t.id,t.height]));
  for (const ground of scene.sportsGrounds ?? []) {
    if (ground.buildingId) continue;
    // Fixed decks carry the apron, painted lines and nets together over the DEM.
    const level=ground.terraceId && decks.get(ground.terraceId);
    const terrain:Terrain=typeof level==='number'
      ? {size:[2,2],bounds:scene.terrain.bounds,heights:Array(4).fill(level-.91)}
      : scene.terrain;
    const paint=terrain===scene.terrain ? terrainPaint : groundPainter(mesh,terrain);
    const {rise:raise,outline}=courtSurface(ground);
    const tint = color(0).set(palette[ground.tone]);
    const [,,w,h] = ground.plan;
    const project = toCampus(ground);
    paint(outline,raise,ground.kind === 'tennis' ? tint.clone().multiplyScalar(1.17) : tint);
    // The football rectangle supplies the grass. Both D-shaped ends inside
    // the running lanes are surfaced in red rubber.
    if (ground.kind === 'football' || ground.kind === 'practice') {
      const lighter = tint.clone().multiplyScalar(1.13);
      for (let i=1;i<10;i+=2) {
        const v=i*h/10-h/2;
        paint(rectangle(-w/2,v,w/2,v+h/10).slice(0,-1).map(project),raise+.014,lighter);
      }
    }
    if (ground.kind === 'basketball' && ground.keyTone) {
      const key = Math.min(w*.20,2.45), free = Math.min(h*.235,5.8);
      const keyColor = color(0).set(palette[ground.keyTone]);
      paint(rectangle(-key,-h/2,key,-h/2+free).slice(0,-1).map(project),raise+.012,keyColor);
      paint(rectangle(-key,h/2-free,key,h/2).slice(0,-1).map(project),raise+.012,keyColor);
      paint(arc(0,0,Math.min(w*.125,1.8)).slice(0,-1).map(project),raise+.012,keyColor);
    }
    if(ground.kind==='track') {
      // The sprint starts on the extension of the west straight, facing south.
      const left=-w/2+trackEdge, right=left+trackLanes*laneWidth;
      const tangent=(h-w)/2, start=tangent+19.5;
      function stripe(x:number,y:number,X:number,Y:number) {
        paint(rectangle(x,y,X,Y).slice(0,-1).map(project),raise+.087,white);
      }
      paint(rectangle(left-.28,tangent,right+.28,start+1.9).slice(0,-1).map(project),raise+.018,tint);
      // Keep the bend markings out of the number boxes at the starting line.
      paint(rectangle(left-.2,start-.04,right+.2,start+1.9).slice(0,-1).map(project),raise+.068,tint);
      stripe(left,start,right,start+.11);
      for(let i=0;i<=trackLanes;i++) {
        const x=right-i*laneWidth;
        stripe(x-.039,tangent,x+.039,start+1.9);
        if(i===trackLanes) continue;
        const u=x-laneWidth/2, v=start+.94;
        const segments=[[-2,-4,2,-4],[-2,-4,-2,0],[-2,0,-2,4],[-2,4,2,4],[2,0,2,4],[2,-4,2,0],[-2,0,2,0]];
        for(const part of ['12','01643','01623','5612','05623','056423','012','0123456'][i]) {
          const [a,b,c,d]=segments[Number(part)];
          stripe(u+a*.115-.046,v+b*.14-.046,u+c*.115+.046,v+d*.14+.046);
        }
      }
    }
    const width = ground.kind === 'football' ? .33 : ground.kind==='track' ? .105 : .20;
    for (const line of markings(ground)) {
      for (let i=1;i<line.length;i++) {
        const polygon = stroke(project(line[i-1]),project(line[i]),width);
        if (polygon.length) paint(polygon,raise+.055,white);
      }
    }
    if (ground.equipment) drawEquipment(mesh,terrain,ground,project);
  }
}

export function drawIndoorCourts(canvas: HTMLCanvasElement, grounds: SportGround[]) {
  const ctx = canvas.getContext('2d');
  if (!ctx || !grounds.length) return;
  const outline = grounds.flatMap(({plan}) => boxRing(plan));
  const west = Math.min(...outline.map((p) => p[0])), east = Math.max(...outline.map((p) => p[0]));
  const south = Math.min(...outline.map((p) => p[1])), north = Math.max(...outline.map((p) => p[1]));
  canvas.width = 520;
  canvas.height = 440;
  const scale = Math.min(452/(east-west),374/(north-south));
  const draw = (points: Point[]) => {
    ctx.beginPath();
    points.forEach(([x,y],i) => {
      const u = canvas.width/2+(x-(west+east)/2)*scale;
      const v = canvas.height/2-(y-(south+north)/2)*scale;
      if (i === 0) ctx.moveTo(u,v); else ctx.lineTo(u,v);
    });
  };
  ctx.fillStyle = '#dbccb2';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#f3ecd6';
  for (const ground of grounds) {
    draw(boxRing(ground.plan));
    ctx.fillStyle = palette[ground.tone];
    ctx.fill();
    for (const line of markings(ground)) {
      draw(line.map(toCampus(ground)));
      ctx.stroke();
    }
  }
}
