import {Color} from 'three';
import {groundHeight, insideRing, type CampusScene, type Point} from '../../../packages/contracts/scene';
import {stairPlan} from '../../../packages/contracts/site';
import {color, interpolate, MeshBuilder, triangulate, vertex} from './mesh';
import {stroke} from './ground-painter';
import {texturedPaving} from './street-details';

export function createSiteMesh(scene: CampusScene) {
  const mesh = new MeshBuilder();
  const finishes = {stone:new MeshBuilder(),turf:new MeshBuilder()};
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
  for (const {points,floor,courtScreen} of scene.site?.railings ?? []) {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const length = Math.hypot(b[0] - a[0],b[1] - a[1]);
      if (length < .01) continue;
      const height = courtScreen ? 3.25 : .985;
      beam(stroke(a,b,courtScreen ? .07 : .095),floor+height-.02,floor+height+.045,courtScreen ? iron : cap);
      const wires = courtScreen ? 12 : 4;
      for (let k=1;k<=wires;k++) {
        const level = floor+height*k/(wires+1);
        beam(stroke(a,b,courtScreen ? .012 : .022),level,level+.016,wire);
      }
      const bays = Math.ceil(length/(courtScreen ? 2.6 : 1.98));
      for (let j = i === 1 ? 0 : 1; j <= bays; j++) {
        const [x,y] = interpolate(a,b,j / bays);
        beam([[x-.034,y-.034],[x+.034,y-.034],[x+.034,y+.034],[x-.034,y+.034]],floor,floor+height,iron);
      }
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
  for (const kind of ['stone','turf'] as const) {
    if (finishes[kind].count) group.add(texturedPaving(finishes[kind],kind));
  }
  return group;
}
