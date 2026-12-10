import {groundHeight, insideRing, type CampusScene, type Point, type SiteStairs, type SiteWalkway, type WalkwayPoint} from './scene.ts';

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
    const sx = b[0]-a[0], sy = b[1]-a[1], determinant = dx*sy-dy*sx;
    return {
      at: (along: number, across: number): Point => [a[0]+along*dx+across*sx,a[1]+along*dy+across*sy],
      fraction: ([x,y]: Point) => {
        const u = x-a[0], v = y-a[1];
        const across = (dx*v-dy*u)/determinant;
        return across >= 0 && across <= 1 ? (u*sy-v*sx)/determinant : -1;
      },
    };
  });
  return {
    point, sections,
    stepHeight: (index: number) => stairs.bottom + (stairs.top - stairs.bottom) * index / stairs.steps,
    stepAt: (position: Point) => {
      for (const section of sections) {
        const along = section.fraction(position);
        if (along >= 0 && along <= 1) return Math.min(stairs.steps, 1 + Math.floor(along * stairs.steps));
      }
      return 0;
    },
  };
}

export function createSiteElevation(scene: CampusScene) {
  const stairs = (scene.site?.stairs ?? []).map(stairPlan);
  const terraces = [...(scene.site?.terraces ?? [])].sort((a,b)=>b.height-a.height);
  const walkways = (scene.site?.walkways ?? []).flatMap(walkwaySections);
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
    return terrace?.height;
  };
}

export function createPavedElevation(scene:CampusScene) {
  const siteHeight=createSiteElevation(scene);
  const surfaces=[
    ...(scene.streets?.surfaces ?? []).map(s=>({outline:s.outline,rise:s.rise})),
    ...(scene.groundDetails ?? []).flatMap(d=>d.kind==='paving' ? [{outline:d.points,rise:d.rise ?? 1}] : []),
  ].sort((a,b)=>b.rise-a.rise);
  return (point:Point,fallback:number,authoredRise?:number) => {
    const floor=siteHeight(point);
    if (floor!==undefined) return floor;
    const rise=authoredRise ?? surfaces.find(s=>insideRing(point,s.outline))?.rise ?? fallback;
    return groundHeight(scene.terrain,...point)+rise;
  };
}
