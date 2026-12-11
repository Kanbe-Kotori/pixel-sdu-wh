import type {Color} from 'three';
import type {Point, Terrain} from '../../../packages/contracts/scene';
import {MeshBuilder, closeTo, interpolate, vertex} from './mesh';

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

export function groundPainter(mesh: MeshBuilder, terrain: Terrain) {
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

export function stroke(a: Point,b: Point,width: number): Point[] {
  const length = Math.hypot(b[0]-a[0],b[1]-a[1]);
  if (!length) return [];
  const u=(b[1]-a[1])*width/(2*length), v=(a[0]-b[0])*width/(2*length);
  return [[a[0]+u,a[1]+v],[b[0]+u,b[1]+v],[b[0]-u,b[1]-v],[a[0]-u,a[1]-v]];
}

export function pathJoins(points:Point[]):Point[] {
  const normals=points.slice(1).map((p,i):Point=>{
    const prev=points[i],length=closeTo(prev,p)||1;
    return [(prev[1]-p[1])/length,(p[0]-prev[0])/length];
  });
  const closed = points.length>3 && closeTo(points[0],points[points.length-1])<.01;
  return points.map((_,i):Point=>{
    const l=normals[closed && i===0 ? normals.length-1 : Math.max(0,i-1)];
    const r=normals[closed && i===normals.length ? 0 : Math.min(i,normals.length-1)];
    if (!l || !r) return [0,0];
    const scale=Math.max(.5,1+l[0]*r[0]+l[1]*r[1]);
    return [(l[0]+r[0])/scale,(l[1]+r[1])/scale];
  });
}
