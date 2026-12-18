import type {SeasonChange} from './environment/seasons';
import {Color, DoubleSide, Float32BufferAttribute, MeshBasicMaterial} from 'three';
import {groundHeight, insideRing, type CampusScene, type Point, type WalkwayPoint} from '../../../packages/contracts/scene';
import {createPavedElevation,recessedSections,shoreRailings,stairPlan,terraceHeight,walkwayRim,walkwaySections} from '../../../packages/contracts/site';
import {perimeterFenceSegments} from '../../../packages/contracts/perimeter';
import {color, interpolate, MeshBuilder, triangulate, vertex} from './mesh';
import {pathJoins,stroke} from './ground-painter';
import {texturedPaving} from './street-details';

export function createSiteMesh(scene: CampusScene, seasonal: SeasonChange[]) {
  const mesh = new MeshBuilder();
  const courts = new MeshBuilder();
  const hedges = new MeshBuilder();
  const retainingWalls = new MeshBuilder();
  const courtUV:number[] = [];
  const finishes = {stone:new MeshBuilder(),turf:new MeshBuilder(),timber:new MeshBuilder(),brick:new MeshBuilder()};
  const elevation=createPavedElevation(scene);
  const pavedHeight=(point:Point)=>elevation(point,.22);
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
    const joins = terrace.cut && pathJoins(ring);
    const paving = new Color(terrace.color), wall = paving.clone().multiplyScalar(.68);
    for (const triangle of triangulate([ring])) {
      const [a,b,c] = triangle.map(point => vertex(point, terraceHeight(terrace,point)));
      if (terrace.radial) {
        courts.triangle(a,b,c,paving);
        for (const [x,y] of triangle) courtUV.push(x-terrace.radial[0],y-terrace.radial[1]);
      } else {
        const surface = terrace.hedgeHeight ? hedges : terrace.paving ? finishes[terrace.paving] : mesh;
        surface.triangle(a,b,c,paving);
      }
      if (terrace.slab) {
        const [a,b,c] = triangle.map(point => vertex(point,terrace.height-terrace.slab!));
        mesh.triangle(a,b,c,wall);
      }
    }
    for (const band of terrace.inlays ?? []) {
      const ink = new Color(band.tint);
      for (let j=1;j<band.points.length;j++) {
        const [a,b,c,d]=stroke(band.points[j-1],band.points[j],band.width);
        const paint=(p:Point)=>vertex(p,terraceHeight(terrace,p)+.012);
        mesh.quad(paint(a),paint(b),paint(c),paint(d),ink);
      }
    }
    for (let i = 1; i < ring.length; i++) {
      const a=ring[i-1], b=ring[i];
      if (joins && terrace.cut?.retainedEdges.includes(i-1)) {
        const n=ring.length-1;
        const {rimHeight}=terrace.cut;
        const start=terrace.cut.retainedEdges.includes((i+n-2)%n);
        const end=terrace.cut.retainedEdges.includes(i%n);
        const offset=(p:Point,j:number,d:number):Point=>[p[0]+joins[j][0]*d,p[1]+joins[j][1]*d];
        const count=Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/.75);
        for (let j=0;j<count;j++) {
          const p=interpolate(a,b,j/count), q=interpolate(a,b,(j+1)/count);
          const low=(p:Point)=>terraceHeight(terrace,p)-.035;
          const high=(p:Point)=>rimHeight ?? Math.max(low(p)+.19,groundHeight(scene.terrain,...p)+1.12);
          let [u,v,w,z]=stroke(p,q,.32);
          if (!j && start) {u=offset(p,i-1,-.16); z=offset(p,i-1,.16);}
          if (j===count-1 && end) {v=offset(q,i,-.16); w=offset(q,i,.16);}
          const h=high(p), k=high(q);
          for (const [s,t] of [[u,v],[z,w]]) {
            retainingWalls.quad(vertex(s,low(p)),vertex(t,low(q)),vertex(t,k),vertex(s,h),color(0xffffff));
            mesh.quad(vertex(s,h),vertex(t,k),vertex(t,k+.12),vertex(s,h+.12),color(0xb9ae99));
          }
          mesh.quad(vertex(u,h+.12),vertex(v,k+.12),vertex(w,k+.12),vertex(z,h+.12),color(0xd5ccb8));
          if (!j && !start) mesh.quad(vertex(z,low(p)),vertex(u,low(p)),vertex(u,h+.12),vertex(z,h+.12),wall);
          if (j===count-1 && !end) mesh.quad(vertex(v,low(q)),vertex(w,low(q)),vertex(w,k+.12),vertex(v,k+.12),wall);
        }
      } else if (terrace.cut?.northSlope) {
        // Follow the sloped top at both ends, including the narrow seam
        // with a neighbouring walkway. Never rise above the lower landing.
        const low=(p:Point)=>vertex(p,Math.min(terraceHeight(terrace,p)-.02,groundHeight(scene.terrain,...p)-.05));
        mesh.quad(low(a),low(b),vertex(b,terraceHeight(terrace,b)),vertex(a,terraceHeight(terrace,a)),wall);
      } else if (terrace.stoneBase) {
        const edge=terrace.height-(terrace.hedgeHeight ?? .27);
        skirt(a,b,edge,color(0xaaa59c));
        beam(stroke(a,b,.16),edge-.08,edge+.04,color(0xd9d4c5));
        const length=Math.hypot(a[0]-b[0],a[1]-b[1]);
        const count=Math.ceil(length/.55);
        for (let j=0;j<count;j++) {
          const p=interpolate(a,b,j/count),q=interpolate(a,b,(j+1)/count);
          const shade=.67+.14*Math.sin(31*p[0]-13*p[1]);
          const leaves=paving.clone().multiplyScalar(shade);
          const lowP=vertex(p,edge),lowQ=vertex(q,edge),highP=vertex(p,terrace.height),highQ=vertex(q,terrace.height);
          if (terrace.hedgeHeight) {
            const green=leaves.clone().multiplyScalar(.78);
            mesh.quad(lowP,lowQ,highQ,highP,green);
            continue;
          }
          mesh.triangle(lowP,lowQ,highQ,wall,wall,leaves);
          mesh.triangle(lowP,highQ,highP,wall,leaves,leaves);
        }
      } else if (terrace.slab) {
        const bottom=terrace.height-terrace.slab;
        mesh.quad(vertex(a,bottom),vertex(b,bottom),vertex(b,terrace.height),vertex(a,terrace.height),wall);
      } else {
        skirt(a,b,terrace.height,wall);
      }
    }
  }
  for (const ramp of scene.site?.ramps ?? []) {
    const [a,b,c,d] = stroke(ramp.from,ramp.to,ramp.width);
    const high = [vertex(a,ramp.startHeight),vertex(b,ramp.endHeight),
      vertex(c,ramp.endHeight),vertex(d,ramp.startHeight)] as const;
    const sides = color(0x8e8578);
    if (ramp.tint) mesh.quad(...high,new Color(ramp.tint));
    else finishes.stone.quad(...high,color(0xbdb5a7));
    for (const [i,j] of [[0,1],[1,2],[2,3],[3,0]]) {
      const points = [a,b,c,d];
      mesh.quad(vertex(points[i],Math.min(groundHeight(scene.terrain,...points[i]),high[i][1])),
        vertex(points[j],Math.min(groundHeight(scene.terrain,...points[j]),high[j][1])),high[j],high[i],sides);
    }
  }
  for (const path of scene.site?.walkways ?? []) {
    const tint=new Color(path.color), edge=tint.clone().multiplyScalar(.75);
    const top=([x,y,z]:WalkwayPoint)=>vertex([x,y],z);
    const bottom=([x,y,z]:WalkwayPoint)=>vertex([x,y],Math.min(z-.03,groundHeight(scene.terrain,x,y)-.04));
    if (path.bankRise) {
      const sections=recessedSections(path,scene);
      for (const [lawn,cap,wall,tread,shore] of sections) {
        if(path.bankEdge) {
          mesh.quad(bottom(lawn[0]),bottom(lawn[1]),top(lawn[1]),top(lawn[0]),edge);
        }
        for (const [surface,face,tone] of [
          [finishes.turf,lawn,color(0x97ac76)],[mesh,cap,color(0xb6b0a0)],
          [retainingWalls,wall,color(0xffffff)],[path.paving==='turf' ? finishes.turf : mesh,tread,tint],[mesh,shore,color(0x948b74)],
        ] as const) surface.quad(top(face[0]),top(face[1]),top(face[2]),top(face[3]),tone);
      }
      // Close the ends of the terrain cut, including the wedge beside the bridge stairs.
      for (const [section,i,j] of [[sections[0],0,3],[sections.at(-1)!,1,2]] as const) {
        for (const face of section) {
          const a=face[i], b=face[j];
          const ground=(p:WalkwayPoint)=>vertex([p[0],p[1]],groundHeight(scene.terrain,p[0],p[1]));
          mesh.quad(top(a),top(b),ground(b),ground(a),edge);
        }
      }
      continue;
    }
    for (const [a,b,c,d] of walkwaySections(path)) {
      finishes[path.paving].quad(top(a),top(b),top(c),top(d),tint);
      for (const [from,to] of [[a,b],[d,c]]) mesh.quad(bottom(from),bottom(to),top(to),top(from),edge);
      if (path.stoneEdge) {
        const rim=walkwayRim(path,[a,b,c,d]);
        const raised=rim.map(top);
        mesh.quad(raised[0],raised[1],raised[2],raised[3],color(0xc1bcac));
        const foot=([x,y,z]:WalkwayPoint)=>vertex([x,y],z-.21);
        for (const [i,j] of [[0,1],[2,3]]) mesh.quad(foot(rim[i]),foot(rim[j]),raised[j],raised[i],color(0xa19b8c));
      }
    }
  }
  for (const stairs of scene.site?.stairs ?? []) {
    const plan = stairPlan(stairs);
    const tread = stairs.tint ? new Color(stairs.tint) : color(0xb9b1a4);
    const riser = tread.clone().multiplyScalar(.74);
    const stripes = stairs.edgeStripe ? [stairs.edgeStripe].flat().map(ink=>new Color(ink)) : [];
    const seat = stairs.seating ? new Color(stairs.seating) : null;
    const lip = seat?.clone().multiplyScalar(1.24);
    const seatBase = seat?.clone().multiplyScalar(.56);
    const handrail = stairs.handrail;
    if (handrail) {
      const timber = typeof handrail === 'string';
      const tint = timber ? new Color(handrail) : color(0x939c9a);
      const poles = timber ? stairs.steps + 2 : Math.max(2,Math.ceil(stairs.steps/3));
      for (const side of timber ? [-.5,.5] : [-.45,.45]) {
        const a=plan.point(0,side), b=plan.point(1,side);
        const [p,q,r,s]=stroke(a,b,.074);
        for (const rise of timber ? [.25,1.03] : [.37,.65,1.03]) {
          mesh.quad(vertex(p,stairs.bottom+rise),vertex(q,stairs.top+rise),
            vertex(r,stairs.top+rise),vertex(s,stairs.bottom+rise),tint);
          mesh.quad(vertex(p,stairs.bottom+rise-.055),vertex(q,stairs.top+rise-.055),
            vertex(q,stairs.top+rise),vertex(p,stairs.bottom+rise),tint);
        }
        for (let i=0;i<=poles;i++) {
          const t=i/poles, [x,y]=plan.point(t,side);
          const floor=plan.stepHeight(Math.min(stairs.steps,Math.floor(t*stairs.steps)+1));
          const top = timber ? stairs.bottom+(stairs.top-stairs.bottom)*t+1.03 : floor+.99;
          beam([[x-.03,y-.03],[x+.03,y-.03],[x+.03,y+.03],[x-.03,y+.03]],floor,top,tint);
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
      const stripe = stripes.length ? stripes[index%stripes.length] : undefined;
      const from = index / stairs.steps, to = (index + 1) / stairs.steps;
      const top = plan.stepHeight(index + 1), below = plan.stepHeight(index);
      for (const [section,{at}] of plan.sections.entries()) {
        const a = at(from,0), b = at(from,1), c = at(to,1), d = at(to,0);
        if (seat && lip && seatBase) {
          // The same paint continues around each nosing. Darken the inner
          // corner and keep the highlight continuous across sector boundaries.
          const edge=from+(to-from)*.092;
          const left=vertex(at(edge,0),top), right=vertex(at(edge,1),top);
          mesh.quad(vertex(a,top),vertex(b,top),right,left,stripe ?? lip);
          mesh.triangle(left,right,vertex(c,top),tread,tread,seatBase);
          mesh.triangle(left,vertex(c,top),vertex(d,top),tread,seatBase,seatBase);
          mesh.triangle(vertex(a,below),vertex(b,below),vertex(b,top),seatBase,seatBase,seat);
          mesh.triangle(vertex(a,below),vertex(b,top),vertex(a,top),seatBase,seat,seat);
        } else if (stripe) {
          const edge = from + (to-from)*.16;
          const innerA = vertex(at(edge,0),top), innerB = vertex(at(edge,1),top);
          mesh.quad(vertex(a,top),vertex(b,top),innerB,innerA,stripe);
          mesh.quad(innerA,innerB,vertex(c,top),vertex(d,top),tread);
        } else {
          mesh.quad(vertex(a,top),vertex(b,top),vertex(c,top),vertex(d,top),tread);
        }
        if (!seat) mesh.quad(vertex(a,below),vertex(b,below),vertex(b,top),vertex(a,top),riser);
        if (seatBase && !index && !stairs.open) skirt(a,b,below,seatBase);
        if (stairs.open) {
          mesh.quad(vertex(d,top-.24),vertex(a,below-.24),vertex(b,below-.24),vertex(c,top-.24),riser);
          if (!section) mesh.quad(vertex(a,below-.24),vertex(d,top-.24),vertex(d,top),vertex(a,top),riser);
          if (section === plan.sections.length-1) mesh.quad(vertex(b,below-.24),vertex(c,top-.24),vertex(c,top),vertex(b,top),riser);
        } else {
          if (!section) skirt(a,d,top,riser);
          if (section === plan.sections.length-1) skirt(b,c,top,riser);
        }
      }
    }
  }
  const iron = color(0x4d5551), wire = color(0x626965), cap = color(0x6e4e3b);
  const fenceIron = color(0x314844), fenceStone = color(0xd4c9ac);
  const rails = [...(scene.site?.railings ?? []).concat(shoreRailings(scene)).map(rail => ({...rail,perimeter:false})),
    ...perimeterFenceSegments(scene).map(points => ({points,perimeter:true, floor:undefined, floors:undefined, endFloor:undefined, courtScreen:undefined, timber:undefined,pickets:undefined,capColor:undefined}))];
  for (const railing of rails) {
    const {points,floor,floors,endFloor,courtScreen,timber,pickets,perimeter,capColor}=railing;
    const bedRise='bedRise' in railing ? railing.bedRise : undefined;
    const handrailTint=capColor ? new Color(capColor) : undefined;
    const slatColor = timber || pickets ? new Color(timber ?? pickets) : undefined;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const length = Math.hypot(b[0] - a[0],b[1] - a[1]);
      if (length < .01) continue;
      const height = perimeter ? 1.92 : courtScreen ? 3.25 : bedRise!==undefined ? .67 : .985;
      const wires = perimeter ? 0 : courtScreen ? 12 : 4;
      const bays = Math.ceil(length/(perimeter ? 2.9 : courtScreen ? 2.6 : 1.98));
      const landing = floors?.[i] ?? (i===points.length-1 ? endFloor : undefined);
      const startFloor = floors?.[i-1] ?? floor ?? pavedHeight(a);
      const floorAt = (point: Point, fraction: number) => bedRise!==undefined
        ? groundHeight(scene.terrain,...point)+bedRise : landing === undefined
        ? floor ?? pavedHeight(point) : startFloor+(landing-startFloor)*fraction;
      for (let j=0;j<bays;j++) {
        const start=interpolate(a,b,j/bays), end=interpolate(a,b,(j+1)/bays);
        const low=floorAt(start,j/bays), high=floorAt(end,(j+1)/bays);
        function rail(rise: number, width: number, thickness: number, tint: Color, target=mesh) {
          const [p,q,r,s] = stroke(start,end,width);
          target.quad(vertex(p,low+rise),vertex(q,high+rise),vertex(r,high+rise),vertex(s,low+rise),tint);
          target.quad(vertex(p,low+rise-thickness),vertex(q,high+rise-thickness),vertex(q,high+rise),vertex(p,low+rise),tint);
          target.quad(vertex(s,low+rise-thickness),vertex(r,high+rise-thickness),vertex(r,high+rise),vertex(s,low+rise),tint);
        }
        if ('wallHeight' in railing && railing.wallHeight) {
          rail(.01,.42,railing.wallHeight,color(0xffffff),retainingWalls);
          rail(.09,.52,.17,color(0xbcb5a5));
        }
        rail(height+.045,perimeter ? .16 : timber ? .15 : courtScreen ? .07 : .095,.065,
          perimeter ? fenceIron : slatColor ?? handrailTint ?? (courtScreen ? iron : cap));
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
        } else if (slatColor) {
          rail(.19,pickets ? .045 : .09,pickets ? .04 : .09,slatColor);
          const halfSlat=pickets ? .009 : .033;
          for (let k=0;k<8;k++) {
            const t=(k+.5)/8, [x,y]=interpolate(start,end,t), z=low+(high-low)*t;
            const slat=stroke([x-(end[0]-start[0])*halfSlat,y-(end[1]-start[1])*halfSlat],
              [x+(end[0]-start[0])*halfSlat,y+(end[1]-start[1])*halfSlat],pickets ? .032 : .065);
            beam(slat,z+.18,z+height,slatColor);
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
            z,z+height+(perimeter ? .14 : bedRise!==undefined ? .105 : 0),perimeter ? fenceStone : slatColor ?? iron);
        };
        if (i===1 && j===0 && bedRise===undefined) post(start,low);
        post(end,high);
      }
    }
  }
  const slabs = [0x9a968a,0xb3ab9a,0xa6a296].map(color);
  for (const {points,spacing,width,shape} of scene.site?.stonePaths ?? []) {
    const paired = shape === 'paired' || shape === 'paired-round';
    const rounded = shape === 'round' || shape === 'paired-round';
    let next = spacing/2, stone = 0;
    for (let i=1;i<points.length;i++) {
      const a=points[i-1], b=points[i], length=Math.hypot(b[0]-a[0],b[1]-a[1]);
      if (!length) continue;
      const angle=Math.atan2(b[1]-a[1],b[0]-a[0]);
      for (;next<length;next+=spacing) {
        const [x,y]=interpolate(a,b,next/length);
        const corner=(u: number,v: number): Point => [x+u*Math.cos(angle)-v*Math.sin(angle),y+u*Math.sin(angle)+v*Math.cos(angle)];
        const half=width/2, depth=spacing*.30;
        const ring=rounded ? Array.from({length:8},(_,j)=>
          corner(Math.cos(j*Math.PI/4)*depth,Math.sin(j*Math.PI/4)*half))
          : [corner(-depth,-half),corner(depth,-half),corner(depth,half),corner(-depth,half)];
        for(const side of paired ? [-1,1] : [0]) {
          const offset = side * half * 1.26;
          const stagger = side * spacing * .15;
          const top=ring.map(([px,py])=>{
            const point:Point=[px+stagger*Math.cos(angle)-offset*Math.sin(angle),
              py+stagger*Math.sin(angle)+offset*Math.cos(angle)];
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
    const seed = center[0]*13.23+center[1]*17.17;
    const random = (index: number) => {
      const value = Math.sin(seed+index*78.233)*43758.5453;
      return value-Math.floor(value);
    };
    for (let i=0;i<size[0]*size[1]*.71;i++) {
      const angle = 2*Math.PI*random(3*i);
      const radius = Math.sqrt(random(3*i+1));
      const x = Math.cos(angle)*radius, y = Math.sin(angle)*radius;
      if (random(3*i+2) < .36 + Math.sin(x*13+y*11)*.29) continue;
      const point: Point = [center[0]+x*size[0]*.5,center[1]+y*size[1]*.5];
      if (!lake.polygons.some(([outer,...holes]) => insideRing(point,outer) && !holes.some(hole=>insideRing(point,hole)))) continue;
      const width = .12 + .26 * random(3*i+2);
      const z = level + .017 + i%5*.001;
      const edge = (k: number) => vertex([point[0]+width*Math.cos(angle+k),point[1]+width*Math.sin(angle+k)],z);
      for (let k=1;k<6;k++) mesh.triangle(vertex(point,z),edge(k),edge(k+1),pads[i%pads.length]);
    }
  }
  const group = mesh.chunked();
  if (hedges.count) group.add(texturedPaving(hedges,'planting',seasonal));
  if (retainingWalls.count) group.add(texturedPaving(retainingWalls,'masonry',seasonal));
  if (courts.count) {
    const material=new MeshBasicMaterial({side:DoubleSide});
    material.name='radial-stone';
    const plaza=courts.mesh(material);
    plaza.geometry.setAttribute('uv',new Float32BufferAttribute(courtUV,2));
    group.add(plaza);
  }
  for (const kind of ['stone','turf','timber','brick'] as const) {
    if (finishes[kind].count) group.add(texturedPaving(finishes[kind],kind,seasonal));
  }
  return group;
}
