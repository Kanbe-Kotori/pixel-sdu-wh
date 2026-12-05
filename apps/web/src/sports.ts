import type {Color} from 'three';
import {boxRing, type SportGround} from '../../../packages/contracts/architecture';
import {groundHeight, type CampusScene, type Point, type Terrain} from '../../../packages/contracts/scene';
import {MeshBuilder, color, interpolate, vertex} from './mesh';

const palette: Record<SportGround['tone'],string> = {
  turquoise:'#659591', rust:'#ad6956', grass:'#688e54', hard:'#aea492', sand:'#c9b48e', blue:'#527dab',
};
const white = color(0xeee7cb);
const trackLanes = 6;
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
  if (ground.kind === 'surface') return [];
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
  if (ground.kind === 'volleyball') lines.push([[-w,-h/3],[w,-h/3]],[[-w,h/3],[w,h/3]]);
  return lines;
}

function clipToTriangle(points: Point[], triangle: Point[]) {
  for (let i=0;i<3 && points.length;i++) {
    const [x,y] = triangle[i], [u,v] = triangle[(i+1)%3];
    const side = ([a,b]: Point) => (u-x)*(b-y)-(v-y)*(a-x);
    const clipped: Point[] = [];
    let previous = points[points.length-1], prev = side(previous);
    for (const point of points) {
      const now = side(point);
      if ((prev <= 0) !== (now <= 0)) clipped.push(interpolate(previous,point,prev/(prev-now)));
      if (now <= 0) clipped.push(point);
      previous = point;
      prev = now;
    }
    points = clipped;
  }
  return points;
}

function groundPainter(mesh: MeshBuilder, terrain: Terrain) {
  const [columns,rows] = terrain.size;
  const [west,south,east,north] = terrain.bounds;
  const dx = (east-west)/(columns-1), dy = (north-south)/(rows-1);
  return (points: Point[], raise: number, tint: Color) => {
    const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
    const left = Math.max(0,Math.floor((Math.min(...xs)-west)/dx));
    const right = Math.min(columns-2,Math.floor((Math.max(...xs)-west)/dx));
    const top = Math.max(0,Math.floor((north-Math.max(...ys))/dy));
    const bottom = Math.min(rows-2,Math.floor((north-Math.min(...ys))/dy));
    for (let row=top;row<=bottom;row++) {
      for (let col=left;col<=right;col++) {
        const x=west+dx*col, y=north-dy*row, index=row*columns+col;
        const [a,b,c,d]: Point[] = [[x,y],[x+dx,y],[x+dx,y-dy],[x,y-dy]];
        const [ha,hb,hc,hd] = [index,index+1,index+columns+1,index+columns].map((i) => terrain.heights[i]);
        // Match the two triangles used by the terrain mesh so painted layers share one surface.
        const draw = (plane: Point[], slopeX: number, slopeY: number) => {
          const polygon = clipToTriangle(points,plane).map(([u,v]) =>
            vertex([u,v],ha+slopeX*(u-x)/dx+slopeY*(y-v)/dy+raise));
          for (let i=2;i<polygon.length;i++) mesh.triangle(polygon[0],polygon[i-1],polygon[i],tint);
        };
        draw([a,b,c],hb-ha,hc-hb);
        draw([a,c,d],hc-hd,hd-ha);
      }
    }
  };
}

function stroke(a: Point,b: Point,width: number): Point[] {
  const length = Math.hypot(b[0]-a[0],b[1]-a[1]);
  if (!length) return [];
  const u=(b[1]-a[1])*width/(2*length), v=(a[0]-b[0])*width/(2*length);
  return [[a[0]+u,a[1]+v],[b[0]+u,b[1]+v],[b[0]-u,b[1]-v],[a[0]-u,a[1]-v]];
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
  const paint = groundPainter(mesh,scene.terrain);
  for (const ground of scene.sportsGrounds ?? []) {
    if (ground.buildingId) continue;
    const surface = ground.kind === 'surface', track = ground.kind === 'track';
    const apron = ground.tone === 'rust' ? .97 : ground.tone === 'blue' ? .96 : .93;
    const raise = surface ? apron : track ? .98 : 1.015;
    const tint = color(0).set(palette[ground.tone]);
    const [,,w,h] = ground.plan;
    const project = toCampus(ground);
    const ring = track || ground.shape === 'oval' ? oval(w,h) : rectangle(-w/2,-h/2,w/2,h/2);
    paint(ring.slice(0,-1).map(project),raise,ground.kind === 'tennis' ? tint.clone().multiplyScalar(1.17) : tint);
    if (track) {
      const inner = trackEdge+trackLanes*laneWidth+.18;
      paint(oval(w-2*inner,h-2*inner).slice(0,-1).map(project),raise+.009,color(0x748b58));
    }
    if (ground.kind === 'football' || ground.kind === 'practice') {
      const lighter = tint.clone().multiplyScalar(1.13);
      for (let i=1;i<10;i+=2) {
        const v=i*h/10-h/2;
        paint(rectangle(-w/2,v,w/2,v+h/10).slice(0,-1).map(project),raise+.014,lighter);
      }
    }
    const width = ground.kind === 'football' ? .33 : .20;
    for (const line of markings(ground)) {
      for (let i=1;i<line.length;i++) {
        const polygon = stroke(project(line[i-1]),project(line[i]),width);
        if (polygon.length) paint(polygon,raise+.055,white);
      }
    }
    if (ground.equipment) drawEquipment(mesh,scene.terrain,ground,project);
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
