import {Color} from 'three';
import {groundHeight, insideRing, type CampusScene, type Point} from '../../../packages/contracts/scene';
import {createSiteElevation,stairPlan} from '../../../packages/contracts/site';
import {perimeterFenceSegments} from '../../../packages/contracts/perimeter';
import {color, interpolate, MeshBuilder, triangulate, vertex} from './mesh';
import {stroke} from './ground-painter';
import {texturedPaving} from './street-details';

export function createSiteMesh(scene: CampusScene) {
  const mesh = new MeshBuilder();
  const finishes = {stone:new MeshBuilder(),turf:new MeshBuilder(),timber:new MeshBuilder()};
  const siteHeight = createSiteElevation(scene);
  const surfaces = [...(scene.streets?.surfaces ?? [])].sort((a,b) => b.rise-a.rise);
  const pavedHeight = (point: Point) => {
    const terrain = groundHeight(scene.terrain,...point);
    const finish = surfaces.find(s => insideRing(point,s.outline));
    return siteHeight(point) ?? terrain + (finish?.rise ?? .22);
  };
  function beam(outline: Point[], base: number, top: number, tint: Color) {
    const corners = outline.map(point => vertex(point,top));
    mesh.quad(corners[0],corners[1],corners[2],corners[3],tint);
    for (let i = 0; i < 4; i++) {
      const end = (i + 1) % 4;
      mesh.quad(vertex(outline[i],base),vertex(outline[end],base),corners[end],corners[i],tint);
    }
  }
  function skirt(a: Point, b: Point, height: number, tint: Color) {
    const segments = Math.ceil(Math.hypot(a[0] - b[0], a[1] - b[1]) / 3);
    for (let i = 0; i < segments; i++) {
      const p = interpolate(a, b, i / segments), q = interpolate(a, b, (i + 1) / segments);
      const aLow = Math.min(height, groundHeight(scene.terrain, ...p) - .05);
      const bLow = Math.min(height, groundHeight(scene.terrain, ...q) - .05);
      if (aLow < height || bLow < height) {
        mesh.quad(vertex(p, aLow), vertex(q, bLow), vertex(q, height), vertex(p, height), tint);
      }
    }
  }
  for (const terrace of scene.site?.terraces ?? []) {
    const ring = [...terrace.outline, terrace.outline[0]];
    const paving = new Color(terrace.color), wall = paving.clone().multiplyScalar(.68);
    for (const triangle of triangulate([ring])) {
      const [a,b,c] = triangle.map(point => vertex(point, terrace.height));
      const surface = terrace.paving ? finishes[terrace.paving] : mesh;
      surface.triangle(a,b,c,paving);
      if (terrace.slab) {
        const [a,b,c] = triangle.map(point => vertex(point,terrace.height-terrace.slab!));
        mesh.triangle(a,b,c,wall);
      }
    }
    for (let i = 1; i < ring.length; i++) {
      const a=ring[i-1], b=ring[i];
      if (terrace.slab) {
        const bottom=terrace.height-terrace.slab;
        mesh.quad(vertex(a,bottom),vertex(b,bottom),vertex(b,terrace.height),vertex(a,terrace.height),wall);
      } else {
        skirt(a,b,terrace.height,wall);
      }
    }
  }
  for (const stairs of scene.site?.stairs ?? []) {
    const plan = stairPlan(stairs);
    const tread = stairs.tint ? new Color(stairs.tint) : color(0xb9b1a4);
    const riser = tread.clone().multiplyScalar(.74);
    const seat = stairs.seating ? new Color(stairs.seating) : null;
    if (stairs.handrail) {
      const steel = color(0x939c9a);
      const poles = Math.max(2,Math.ceil(stairs.steps/3));
      for (const side of [-.45,.45]) {
        const a=plan.point(0,side), b=plan.point(1,side);
        const [p,q,r,s]=stroke(a,b,.074);
        for (const rise of [.37,.65,1.03]) {
          mesh.quad(vertex(p,stairs.bottom+rise),vertex(q,stairs.top+rise),
            vertex(r,stairs.top+rise),vertex(s,stairs.bottom+rise),steel);
          mesh.quad(vertex(p,stairs.bottom+rise-.055),vertex(q,stairs.top+rise-.055),
            vertex(q,stairs.top+rise),vertex(p,stairs.bottom+rise),steel);
        }
        for (let i=0;i<=poles;i++) {
          const t=i/poles, [x,y]=plan.point(t,side);
          const floor=plan.stepHeight(Math.min(stairs.steps,Math.floor(t*stairs.steps)+1));
          beam([[x-.03,y-.03],[x+.03,y-.03],[x+.03,y+.03],[x-.03,y+.03]],floor,floor+.99,steel);
        }
      }
    }
    if (stairs.stoneSides) {
      for (const side of [-1,1]) {
        const edge = .5 * side, face = (.5 + .27 / stairs.width) * side;
        const a = plan.point(0,edge), b = plan.point(1,edge);
        const c = plan.point(1,face), d = plan.point(0,face);
        const low = stairs.bottom + .32, high = stairs.top + .32;
        mesh.quad(vertex(a,low),vertex(b,high),vertex(c,high),vertex(d,low),color(0xc2bdb0));
        const below = (point: Point, level: number) => vertex(point, Math.min(level,groundHeight(scene.terrain,...point) - .05));
        mesh.quad(below(a,stairs.bottom),below(b,stairs.top),vertex(b,high),vertex(a,low),riser);
        mesh.quad(below(d,stairs.bottom),below(c,stairs.top),vertex(c,high),vertex(d,low),riser);
      }
    }
    for (let index = 0; index < stairs.steps; index++) {
      const from = index / stairs.steps, to = (index + 1) / stairs.steps;
      const top = plan.stepHeight(index + 1), below = plan.stepHeight(index);
      for (const [section,{at}] of plan.sections.entries()) {
        const a = at(from,0), b = at(from,1), c = at(to,1), d = at(to,0);
        mesh.quad(vertex(a,top),vertex(b,top),vertex(c,top),vertex(d,top),tread);
        mesh.quad(vertex(a,below),vertex(b,below),vertex(b,top),vertex(a,top),seat ?? riser);
        if (stairs.open) {
          mesh.quad(vertex(d,top-.24),vertex(a,below-.24),vertex(b,below-.24),vertex(c,top-.24),riser);
          if (!section) mesh.quad(vertex(a,below-.24),vertex(d,top-.24),vertex(d,top),vertex(a,top),riser);
          if (section === plan.sections.length-1) mesh.quad(vertex(b,below-.24),vertex(c,top-.24),vertex(c,top),vertex(b,top),riser);
        } else {
          if (!section) skirt(a,d,top,riser);
          if (section === plan.sections.length-1) skirt(b,c,top,riser);
        }
        if (seat) {
          const line = from+(to-from)*.68;
          mesh.quad(vertex(at(line,.02),top+.014),vertex(at(line,.98),top+.014),
            vertex(at(to,.98),top+.014),vertex(at(to,.02),top+.014),seat);
        }
      }
    }
  }
  const iron = color(0x4d5551), wire = color(0x626965), cap = color(0x6e4e3b);
  const fenceIron = color(0x314844), fenceStone = color(0xd4c9ac);
  const rails = [...(scene.site?.railings ?? []).map(rail => ({...rail,perimeter:false})),
    ...perimeterFenceSegments(scene).map(points => ({points,perimeter:true, floor:undefined, courtScreen:undefined, timber:undefined}))];
  for (const {points,floor,courtScreen,timber,perimeter} of rails) {
    const wood = timber ? new Color(timber) : undefined;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const length = Math.hypot(b[0] - a[0],b[1] - a[1]);
      if (length < .01) continue;
      const height = perimeter ? 1.92 : courtScreen ? 3.25 : .985;
      const wires = perimeter ? 0 : courtScreen ? 12 : 4;
      const bays = Math.ceil(length/(perimeter ? 2.9 : courtScreen ? 2.6 : 1.98));
      for (let j=0;j<bays;j++) {
        const start=interpolate(a,b,j/bays), end=interpolate(a,b,(j+1)/bays);
        const low=floor ?? pavedHeight(start), high=floor ?? pavedHeight(end);
        function rail(rise: number, width: number, thickness: number, tint: Color) {
          const [p,q,r,s] = stroke(start,end,width);
          mesh.quad(vertex(p,low+rise),vertex(q,high+rise),vertex(r,high+rise),vertex(s,low+rise),tint);
          mesh.quad(vertex(p,low+rise-thickness),vertex(q,high+rise-thickness),vertex(q,high+rise),vertex(p,low+rise),tint);
          mesh.quad(vertex(s,low+rise-thickness),vertex(r,high+rise-thickness),vertex(r,high+rise),vertex(s,low+rise),tint);
        }
        rail(height+.045,perimeter ? .16 : wood ? .15 : courtScreen ? .07 : .095,.065,
          perimeter ? fenceIron : wood ?? (courtScreen ? iron : cap));
        if (perimeter) {
          rail(.31,.29,.31,fenceStone);
          rail(.56,.09,.055,fenceIron);
          const intervals = Math.max(2,Math.round(length/bays/.37));
          for (let k=1;k<intervals;k++) {
            const t = k/intervals;
            const a = interpolate(start,end,t-.013), b = interpolate(start,end,t+.013);
            const grade = low+(high-low)*t;
            mesh.quad(vertex(a,grade+.29),vertex(b,grade+.29),vertex(b,grade+height),vertex(a,grade+height),fenceIron);
          }
        } else if (wood) {
          rail(.19,.09,.09,wood);
          for (let k=0;k<8;k++) {
            const t=(k+.5)/8, [x,y]=interpolate(start,end,t), z=low+(high-low)*t;
            const slat=stroke([x-(end[0]-start[0])*.033,y-(end[1]-start[1])*.033],
              [x+(end[0]-start[0])*.033,y+(end[1]-start[1])*.033],.065);
            beam(slat,z+.18,z+height,wood);
          }
        } else {
          for (let k=1;k<=wires;k++) rail(height*k/(wires+1),courtScreen ? .012 : .022,.016,wire);
          if (courtScreen) {
            const intervals = Math.max(2,Math.round(length/bays/.24));
            for (let k=1;k<intervals;k++) {
              const t=k/intervals;
              const a=interpolate(start,end,t-.003), b=interpolate(start,end,t+.003);
              const grade=low+(high-low)*t;
              mesh.quad(vertex(a,grade+.08),vertex(b,grade+.08),vertex(b,grade+height),vertex(a,grade+height),wire);
            }
          }
        }
        const post = ([x,y]: Point, z: number) => {
          const half = perimeter ? .115 : .05;
          beam([[x-half,y-half],[x+half,y-half],[x+half,y+half],[x-half,y+half]],
            z,z+height+(perimeter ? .14 : 0),perimeter ? fenceStone : wood ?? iron);
        };
        if (i===1 && j===0) post(start,low);
        post(end,high);
      }
    }
  }
  const slabs = [0x9a968a,0xb3ab9a,0xa6a296].map(color);
  for (const {points,spacing,width,shape} of scene.site?.stonePaths ?? []) {
    let next = spacing/2, stone = 0;
    for (let i=1;i<points.length;i++) {
      const a=points[i-1], b=points[i], length=Math.hypot(b[0]-a[0],b[1]-a[1]);
      if (!length) continue;
      const angle=Math.atan2(b[1]-a[1],b[0]-a[0]);
      for (;next<length;next+=spacing) {
        const [x,y]=interpolate(a,b,next/length);
        const corner=(u: number,v: number): Point => [x+u*Math.cos(angle)-v*Math.sin(angle),y+u*Math.sin(angle)+v*Math.cos(angle)];
        const half=width/2, depth=spacing*.30;
        const ring=shape==='round' ? Array.from({length:8},(_,j)=>
          corner(Math.cos(j*Math.PI/4)*depth,Math.sin(j*Math.PI/4)*half))
          : [corner(-depth,-half),corner(depth,-half),corner(depth,half),corner(-depth,half)];
        for(const offset of shape==='paired' ? [-half*1.14,half*1.14] : [0]) {
          const top=ring.map(([px,py])=>{
            const point:Point=[px-offset*Math.sin(angle),py+offset*Math.cos(angle)];
            return vertex(point,pavedHeight(point)+.027);
          });
          for (let j=1;j<top.length-1;j++) mesh.triangle(top[0],top[j],top[j+1],slabs[stone%slabs.length]);
        }
        stone++;
      }
      next-=length;
    }
  }
  const pads = [0x607b46,0x728b50,0x819151,0x6a834d].map(color);
  for (const {lakeId,center,size} of scene.site?.waterPlants ?? []) {
    const level = scene.waterLevels?.[lakeId];
    const lake = scene.land.find(land => land.id === lakeId);
    if (level === undefined || !lake) continue;
    for (let i=0;i<size[0]*size[1]*1.4;i++) {
      const angle = i * 2.399963;
      const r = Math.sqrt((i + .5)/(size[0]*size[1]*1.4));
      const point: Point = [center[0] + Math.cos(angle)*size[0]*r*.5,center[1] + Math.sin(angle)*size[1]*r*.5];
      if (!lake.polygons.some(([outer,...holes]) => insideRing(point,outer) && !holes.some(hole=>insideRing(point,hole)))) continue;
      const width = .12 + .17 * Math.abs(Math.sin(i*11.37));
      const z = level + .017 + i%5*.001;
      const edge = (k: number) => vertex([point[0]+width*Math.cos(angle+k),point[1]+width*Math.sin(angle+k)],z);
      for (let k=1;k<6;k++) mesh.triangle(vertex(point,z),edge(k),edge(k+1),pads[i%pads.length]);
    }
  }
  const group = mesh.chunked();
  for (const kind of ['stone','turf','timber'] as const) {
    if (finishes[kind].count) group.add(texturedPaving(finishes[kind],kind));
  }
  return group;
}
