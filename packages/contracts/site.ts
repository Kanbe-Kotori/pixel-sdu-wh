import {groundFinishes} from './ground.ts';
import {groundHeight, insideRing, type CampusScene, type Point, type SiteStairs, type SiteWalkway, type Terrace, type WalkwayPoint} from './scene.ts';

export function walkwaySections({points,width}: SiteWalkway) {
  const normals = points.slice(1).map(([x,y],i):Point => {
    const dx=x-points[i][0], dy=y-points[i][1], length=Math.hypot(dx,dy);
    return [-dy/length,dx/length];
  });
  const sides = points.map(([x,y,z],i): [WalkwayPoint,WalkwayPoint] => {
    const a=normals[Math.max(0,i-1)], b=normals[Math.min(i,normals.length-1)];
    const miter=width/2/Math.max(.25,1+a[0]*b[0]+a[1]*b[1]);
    const dx=(a[0]+b[0])*miter, dy=(a[1]+b[1])*miter;
    return [[x+dx,y+dy,z],[x-dx,y-dy,z]];
  });
  return sides.slice(1).map(([c,d],i):[WalkwayPoint,WalkwayPoint,WalkwayPoint,WalkwayPoint] =>
    [sides[i][0],c,d,sides[i][1]]);
}

export function walkwayRim(path:SiteWalkway,[a,b,c,d]:ReturnType<typeof walkwaySections>[number]) {
  const [from,to,farEnd,farStart]=path.stoneEdge==='left'?[a,b,c,d]:[d,c,b,a];
  const toward=(p:WalkwayPoint,q:WalkwayPoint):WalkwayPoint =>
    [p[0]+(q[0]-p[0])*.27/path.width,p[1]+(q[1]-p[1])*.27/path.width,p[2]];
  return [from,to,toward(to,farEnd),toward(from,farStart)].map(([x,y,h]):WalkwayPoint=>[x,y,h+.21]);
}

export function recessedSections(path:SiteWalkway, {terrain,land,waterLevels}:CampusScene) {
  const rise=path.bankRise;
  if (!rise) return [];
  const lakes=land.filter(l=>waterLevels?.[l.id]!==undefined);
  const offset=(p:WalkwayPoint,q:WalkwayPoint,metres:number):WalkwayPoint=>[
    p[0]+(p[0]-q[0])*metres/path.width,p[1]+(p[1]-q[1])*metres/path.width,p[2]];
  function section(left:WalkwayPoint,right:WalkwayPoint,i:number) {
    const h=rise![i];
    const cap:WalkwayPoint=[left[0],left[1],left[2]+h];
    const rim=offset(left,right,.24); rim[2]=cap[2];
    const lawn=path.bankEdge?.[i] ?? offset(left,right,4.3);
    if(!path.bankEdge) lawn[2]=groundHeight(terrain,lawn[0],lawn[1])+.08;
    const toe=offset(right,left,3.65);
    const point:Point=[toe[0],toe[1]];
    const lake=lakes.find(l=>l.polygons.some(([outer,...holes])=>
      insideRing(point,outer) && !holes.some(h=>insideRing(point,h))));
    // The terrain grid averages land and water close to the shore. Submerge
    // the lake end of the slope, keeping the cut on dry land tied to the DEM.
    const water=lake && waterLevels?.[lake.id];
    toe[2]=water===undefined ? groundHeight(terrain,...point) : water-.9;
    return [lawn,rim,cap,left,right,toe];
  }
  return walkwaySections(path).map(([a,b,c,d],i)=> {
    const from=section(a,d,i),to=section(b,c,i+1);
    return from.slice(1).map((_,j):[WalkwayPoint,WalkwayPoint,WalkwayPoint,WalkwayPoint]=>
      [from[j],to[j],to[j+1],from[j+1]]);
  });
}

export function shoreRailings(scene:CampusScene) {
  return (scene.site?.walkways ?? []).filter(path=>path.bankRise).map(path=>{
    const sections=walkwaySections(path);
    const edge=[sections[0][3],...sections.map(s=>s[2])];
    return {points:edge.map(([x,y]):Point=>[x,y]),floors:edge.map(p=>p[2]),capColor:'#745448'};
  });
}

function triangleHeight([x,y]: Point, a: WalkwayPoint, b: WalkwayPoint, c: WalkwayPoint) {
  const bx=b[0]-a[0], by=b[1]-a[1], cx=c[0]-a[0], cy=c[1]-a[1];
  const determinant=bx*cy-by*cx;
  if (Math.abs(determinant)<1e-6) return undefined;
  const u=((x-a[0])*cy-(y-a[1])*cx)/determinant;
  const v=((y-a[1])*bx-(x-a[0])*by)/determinant;
  if (u>=-1e-7 && v>=-1e-7 && u+v<=1+1e-7) return a[2]+u*(b[2]-a[2])+v*(c[2]-a[2]);
  return undefined;
}

export function stairPlan(stairs: SiteStairs) {
  const dx = stairs.upper[0] - stairs.lower[0], dy = stairs.upper[1] - stairs.lower[1];
  const length = Math.hypot(dx, dy);
  const point = (along: number, across: number): Point => [
    stairs.lower[0] + dx * along - dy / length * stairs.width * across,
    stairs.lower[1] + dy * along + dx / length * stairs.width * across,
  ];
  const edge = stairs.lowerEdge ?? [point(0,-.5),point(0,.5)];
  const sections = edge.slice(1).map((b,i) => {
    const a = edge[i];
    if (stairs.upperEdge) {
      const c = stairs.upperEdge[i], d = stairs.upperEdge[i+1];
      const at = (along:number, across:number):Point=>{
        const x=a[0]+(c[0]-a[0])*along, y=a[1]+(c[1]-a[1])*along;
        return [x+(b[0]+(d[0]-b[0])*along-x)*across,y+(b[1]+(d[1]-b[1])*along-y)*across];
      };
      // The front and back need not be parallel. Test the same radial
      // sides and tread edges used by the mesh, including shared seams.
      const side = ([x,y]:Point,[u,v]:Point) =>
        ([px,py]:Point)=>(u-x)*(py-y)-(v-y)*(px-x);
      const sign = Math.sign(side(a,b)(c));
      const left=side(c,a),right=side(b,d);
      const lines=Array.from({length:stairs.steps+1},(_,j)=>side(at(j/stairs.steps,0),at(j/stairs.steps,1)));
      return {at, stepAt:(p:Point)=>{
        if (sign*left(p)<-1e-7 || sign*right(p)<-1e-7 ||
            sign*lines[0](p)<-1e-7 || sign*lines[stairs.steps](p)>1e-7) return 0;
        for (let j=1;j<stairs.steps;j++) if (sign*lines[j](p)<-1e-7) return j;
        return stairs.steps;
      }};
    }
    const sx = b[0]-a[0], sy = b[1]-a[1], determinant = dx*sy-dy*sx;
    return {
      at: (along: number, across: number): Point => [a[0]+along*dx+across*sx,a[1]+along*dy+across*sy],
      stepAt: ([x,y]: Point) => {
        const u = x-a[0], v = y-a[1];
        const across = (dx*v-dy*u)/determinant;
        if (across<0 || across>1) return 0;
        const along = (u*sy-v*sx)/determinant;
        // A shared riser belongs to the higher tread, even when a decimal
        // position projects a few floating-point units short of the edge.
        return along>=-1e-10 && along<=1+1e-10
          ? Math.min(stairs.steps,1+Math.floor(Math.max(0,along)*stairs.steps+1e-8)) : 0;
      },
    };
  });
  return {
    point: stairs.upperEdge && sections.length===1
      ? (along:number, across:number)=>sections[0].at(along,across+.5)
      : point,
    sections,
    stepHeight: (index: number) => stairs.bottom + (stairs.top - stairs.bottom) * index / stairs.steps,
    stepAt: (position: Point) => {
      for (const section of sections) {
        const step = section.stepAt(position);
        if (step) return step;
      }
      return 0;
    },
  };
}

export function terraceHeight(terrace: Terrace, point: Point) {
  return terrace.height + (terrace.cut?.northSlope ?? 0) * (point[1] - terrace.outline[0][1]);
}

export function createSiteElevation(scene: CampusScene) {
  const stairs = (scene.site?.stairs ?? []).map(stairPlan);
  const terraces = [...(scene.site?.terraces ?? [])].sort((a,b)=>b.height-a.height);
  const walkways = (scene.site?.walkways ?? []).flatMap(p=>p.bankRise
    ? recessedSections(p,scene).flatMap(section=>[section[3],section[0],section[1],section[4]])
    : walkwaySections(p).flatMap(face=>p.stoneEdge ? [walkwayRim(p,face),face] : [face]));
  const ramps = (scene.site?.ramps ?? []).map(({from:[x,y],to,width,startHeight,endHeight}) => {
    const dx = to[0] - x, dy = to[1] - y;
    const length = Math.hypot(dx,dy);
    return ([east,north]: Point) => {
      const u = east - x, v = north - y;
      const along = (dx*u + dy*v) / length;
      const across = (dx*v - dy*u) / length;
      if (along >= 0 && along <= length && Math.abs(across) <= width / 2) {
        return startHeight + (endHeight - startHeight) * along / length;
      }
    };
  });
  return (point: Point) => {
    for (const flight of stairs) {
      const index = flight.stepAt(point);
      if (index) return flight.stepHeight(index);
    }
    for (const ramp of ramps) {
      const height = ramp(point);
      if (height !== undefined) return height;
    }
    for (const [a,b,c,d] of walkways) {
      const height=triangleHeight(point,a,b,c) ?? triangleHeight(point,a,c,d);
      if (height !== undefined) return height;
    }
    const terrace = terraces.find(({outline}) => insideRing(point, outline));
    return terrace && terraceHeight(terrace,point);
  };
}

export function createPavedElevation(scene:CampusScene) {
  const siteHeight=createSiteElevation(scene);
  const finishes=groundFinishes(scene);
  return (point:Point,fallback:number,authoredRise?:number) => {
    const floor=siteHeight(point);
    if (floor!==undefined) return floor;
    const finish=finishes.at(point);
    const z=finishes.height(point,finish);
    if(authoredRise!==undefined) return Math.max(z,groundHeight(scene.terrain,...point)+authoredRise);
    return finish ? z : Math.max(z,groundHeight(scene.terrain,...point)+fallback);
  };
}
