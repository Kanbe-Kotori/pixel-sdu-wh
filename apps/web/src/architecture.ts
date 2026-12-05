import {CanvasTexture, Color, Mesh, MeshBasicMaterial, NearestFilter, PlaneGeometry, SRGBColorSpace} from 'three';
import {boxRing, modelScale, volumePolygons, type BuildingVolume, type CampusFixture, type CampusSign} from '../../../packages/contracts/architecture';
import {entranceCoordinates, entrancePosition, type BuildingEntrance} from '../../../packages/contracts/entrances';
import {groundHeight, type Building, type CampusScene, type Point} from '../../../packages/contracts/scene';
import {MeshBuilder, closeTo, color, interpolate, triangulate, vertex, type Vertex} from './mesh';
import {avatarParts} from './avatar';

type WallRect = {left:number; right:number; low:number; high:number};
const samePoint = (a: Point,b: Point) => closeTo(a,b) < .02;

function portalCut(a:Point,b:Point,entry:BuildingEntrance):WallRect | undefined {
  const [u,d]=entranceCoordinates(entry,a), [v,e]=entranceCoordinates(entry,b);
  let left=0, right=1;
  const bounds = [
    [u,v,-entry.width/2,entry.width/2],
    [d,e,-entry.recess!.depth-.02,.02],
  ];
  for (const [start,end,minimum,maximum] of bounds) {
    if (Math.abs(end-start) < .00001) {
      if (start < minimum || start > maximum) return;
      continue;
    }
    const first=(minimum-start)/(end-start), last=(maximum-start)/(end-start);
    left=Math.max(left,Math.min(first,last));
    right=Math.min(right,Math.max(first,last));
  }
  if (right-left > .0001) return {left,right,low:entry.base,high:entry.base+entry.height};
}

function subtractOpenings(rect: WallRect, openings: WallRect[]) {
  let regions = [rect];
  for (const hole of openings) {
    regions = regions.flatMap(({left,right,low,high}) => {
      const start = Math.max(left,hole.left), end = Math.min(right,hole.right);
      const bottom = Math.max(low,hole.low), top = Math.min(high,hole.high);
      if (start >= end || bottom >= top) return [{left,right,low,high}];
      return [
        {left,right:start,low,high}, {left:end,right,low,high},
        {left:start,right:end,low,high:bottom}, {left:start,right:end,low:top,high},
      ].filter((part) => part.right-part.left > .0001 && part.high-part.low > .001);
    });
  }
  return regions;
}

function facade(
  mesh: MeshBuilder, a: Point, b: Point, base: number, top: number,
  volume: BuildingVolume, wall: Color, glass: Color, light: number, openings: WallRect[],
) {
  const length = closeTo(a,b);
  const override = volume.facades?.find(({edge:[p,q]}) =>
    (samePoint(a,p) && samePoint(b,q)) || (samePoint(a,q) && samePoint(b,p)));
  if (!override && (!volume.facade || !volume.floors || length < 2.4)) return;
  const tintedGlass = glass.clone().multiplyScalar(light);
  const skirt = wall.clone().multiplyScalar(0.83 * light);
  const mullion = wall.clone().multiplyScalar(0.89 * light);
  const band = (left: number, right: number, low: number, high: number, tint: Color, offset = 0.06) => {
    const onFace = (u: number, y: number) => {
      const [x,z] = interpolate(a,b,u);
      return vertex([x + (b[1]-a[1])*offset/length,z - (b[0]-a[0])*offset/length],y);
    };
    for (const part of subtractOpenings({left,right,low,high},openings)) {
      mesh.quad(onFace(part.left,part.low),onFace(part.right,part.low),onFace(part.right,part.high),onFace(part.left,part.high),tint);
    }
  };
  if (override) {
    const flip = !samePoint(a,override.edge[0]);
    for (const spec of override.bands) {
      const [left,right] = flip ? [1-spec.to,1-spec.from] : [spec.from,spec.to];
      const low = base+(top-base)*spec.bottom, high = base+(top-base)*spec.top;
      const bays = spec.bays ?? 1, width = (right-left)/bays, gap = (spec.gap ?? 0)*width*.5;
      const tint = spec.tint ? new Color(spec.tint).multiplyScalar(light) : tintedGlass;
      if (spec.arch) {
        for (let i=0;i<bays;i++) {
          const start=left+width*i+gap, end=left+width*(i+1)-gap;
          const curve=Math.min((end-start)*length*.48,(high-low)*.43);
          const jamb=high-curve;
          const arch=(inset:number,bottom:number,head:number,tint:Color,offset:number) => {
            const width=end-start-2*inset;
            band(start+inset,end-inset,bottom,jamb,tint,offset);
            for (let step=0;step<6;step++) {
              const upper=(step+.5)/6, cap=width*(1-Math.sqrt(1-upper*upper))*.5;
              band(start+inset+cap,end-inset-cap,jamb+(head-jamb)*step/6,jamb+(head-jamb)*upper,tint,offset);
            }
          };
          arch(0,low,high,wall.clone().multiplyScalar(.83*light),.07);
          arch(Math.min(.18/length,(end-start)*.19),low+.13,high-.13,tint,.085);
        }
      } else if (gap) {
        for (let i=0;i<bays;i++) band(left+width*i+gap,left+width*(i+1)-gap,low,high,tint);
      } else {
        band(left,right,low,high,tint);
        for (let i=1;i<bays;i++) {
          const mid=left+i*width, thickness=Math.min(.065/length,width*.09);
          band(mid-thickness,mid+thickness,low,high,mullion,0.09);
        }
      }
    }
    return;
  }
  const floors = volume.floors!;
  const height = (top-base)/floors;
  const columns = Math.max(1,Math.round(length / (volume.spacing ?? 3.8)));
  const strip = volume.facade === 'ribbon' || volume.facade === 'glass';
  const fins = volume.facade === 'fins';
  if (volume.facade === 'slots') {
    for (const center of [0.23,0.77]) band(center-.07,center+.07,base+.4,top-.4,tintedGlass);
    return;
  }
  if (fins) {
    for (let bay = 0; bay < columns; bay++) {
      band((bay+0.12)/columns,(bay+0.88)/columns,base+0.13,top-0.13,tintedGlass);
    }
    for (let floor = 1; floor < floors; floor++) {
      const bottom = base + floor*height;
      band(0.02,0.98,bottom,bottom+height*.14,tintedGlass.clone().multiplyScalar(.71),0.11);
    }
    for (let bay = 1; bay < columns; bay++) {
      const center = bay/columns;
      band(center-0.105/columns,center+0.105/columns,base,top,wall.clone().multiplyScalar(light*1.11),0.17);
    }
    return;
  }
  for (let floor = 0; floor < floors; floor++) {
    const bottom = base + floor*height;
    const sill = bottom + height*(volume.facade === 'glass' ? 0.1 : 0.28);
    const head = bottom + height*0.92;
    if (strip) {
      band(0.025,0.975,sill,head,tintedGlass);
      for (let bay = 1; bay < columns; bay++) {
        const center = bay/columns;
        band(center-0.06/columns,center+0.06/columns,sill,head,mullion,0.09);
      }
    } else {
      const pane = 0.19;
      for (let bay = 0; bay < columns; bay++) {
        band((bay+pane)/columns,(bay+1-pane)/columns,sill,head,tintedGlass);
      }
    }
    if (volume.facade === 'glass') band(0,1,bottom,bottom+height*0.085,skirt,0.07);
  }
}

function overhang(ring: Point[], distance: number): Point[] {
  const count = ring.length-1;
  const normal = (a: Point,b: Point): Point => {
    const length = closeTo(a,b) || 1;
    return [(b[1]-a[1])/length,(a[0]-b[0])/length];
  };
  const outer = ring.slice(0,count).map((point,i): Point => {
    const before = normal(ring[(i+count-1)%count],point), after = normal(point,ring[i+1]);
    const step = distance / Math.max(0.45,1 + before[0]*after[0] + before[1]*after[1]);
    return [point[0] + step*(before[0]+after[0]), point[1] + step*(before[1]+after[1])];
  });
  return [...outer,outer[0]];
}

export function drawArchitecture(mesh: MeshBuilder, building: Building, terrain: CampusScene['terrain'], entrances: BuildingEntrance[]) {
  const model = building.model!;
  const scale = modelScale(building);
  const glass = new Color(model.glass);
  const portals = entrances.filter((entry) => entry.portal && entry.recess);
  for (const entry of portals) {
    const side = entry.width/2;
    const front = [-side,side].map((u) => entrancePosition(entry,u,1.55));
    const lip = [-side,side].map((u) => entrancePosition(entry,u,0));
    mesh.quad(vertex(lip[0],entry.base),vertex(lip[1],entry.base),
      vertex(front[1],groundHeight(terrain,...front[1])+.97),
      vertex(front[0],groundHeight(terrain,...front[0])+.97),color(0x9c9c93));
  }
  for (const volume of model.volumes) {
    const base = building.base + (volume.bottom ?? 0)*scale;
    const top = building.base + volume.top*scale;
    const wall = new Color(volume.wall ?? model.wall);
    const roof = new Color(volume.roof ?? model.roof);
    for (const polygon of volumePolygons(building,volume)) {
      const [shell,...holes] = polygon;
      const roofRings = volume.eaves ? [overhang(shell,volume.eaves),...holes] : polygon;
      for (const [a,b,c] of triangulate(roofRings)) mesh.triangle(vertex(a,top),vertex(b,top),vertex(c,top),roof);
      if (volume.bottom) {
        for (const [a,b,c] of triangulate(polygon)) mesh.triangle(vertex(a,base),vertex(b,base),vertex(c,base),wall.clone().multiplyScalar(0.62));
      }
      for (const ring of polygon) {
        for (let i = 1; i < ring.length; i++) {
          const a = ring[i-1], b = ring[i];
          const length = closeTo(a,b);
          if (length < 0.03) continue;
          const light = 0.88 + 0.16*((b[0]-a[0]) + (b[1]-a[1])) / length;
          const ground = (point: Point) => volume.bottom ? base : Math.min(base-0.15,groundHeight(terrain,...point)-0.25);
          const cuts = portals.flatMap((entry) => portalCut(a,b,entry) ?? []);
          const tint = wall.clone().multiplyScalar(light);
          for (const entry of entrances) {
            if (entry.recess?.volume !== volume || !samePoint(a,entry.recess.edge[0]) || !samePoint(b,entry.recess.edge[1])) continue;
            const along = closeTo(a,entry.point)/length;
            const half = entry.width/(2*length);
            const cut = {left:along-half,right:along+half,low:entry.base,high:entry.base+entry.height};
            if (!entry.portal) cuts.push(cut);
            const corner = (u: number,y: number,d: number) => {
              const [x,z]=interpolate(a,b,u);
              return vertex([x-entry.normal[0]*d,z-entry.normal[1]*d],y);
            };
            const d = entry.recess.depth;
            for (const end of [cut.left,cut.right]) {
              mesh.quad(corner(end,cut.low,0),corner(end,cut.low,d),corner(end,cut.high,d),corner(end,cut.high,0),tint.clone().multiplyScalar(.69));
            }
            mesh.quad(corner(cut.left,cut.high,0),corner(cut.right,cut.high,0),corner(cut.right,cut.high,d),corner(cut.left,cut.high,d),tint.clone().multiplyScalar(.61));
            mesh.quad(corner(cut.left,cut.low,0),corner(cut.right,cut.low,0),corner(cut.right,cut.low,d),corner(cut.left,cut.low,d),tint.clone().multiplyScalar(.85));
          }
          if (cuts.length) {
            const face = (t: number,y: number) => {
              const point = interpolate(a,b,t);
              return vertex(point,Math.max(ground(point),y));
            };
            const bounds={left:0,right:1,low:Math.min(ground(a),ground(b)),high:top};
            for (const {left,right,low,high} of subtractOpenings(bounds,cuts)) {
              mesh.quad(face(left,low),face(right,low),face(right,high),face(left,high),tint);
            }
          } else mesh.quad(vertex(a,ground(a)),vertex(b,ground(b)),vertex(b,top),vertex(a,top),tint);
          facade(mesh,a,b,base,top,volume,wall,glass,light,cuts);
        }
      }
      if (volume.eaves) {
        const ring = roofRings[0];
        for (const [a,b,c] of triangulate(roofRings)) {
          mesh.triangle(vertex(a,top-0.42),vertex(b,top-0.42),vertex(c,top-0.42),roof.clone().multiplyScalar(0.69));
        }
        for (let i = 1; i < ring.length; i++) {
          const a = ring[i-1], b = ring[i];
          mesh.quad(vertex(a,top-0.42),vertex(b,top-0.42),vertex(b,top),vertex(a,top),roof.clone().multiplyScalar(1.15));
        }
      }
    }
  }
}

function fixture(mesh: MeshBuilder, scene: CampusScene, prop: CampusFixture) {
  const [x,y] = prop.at;
  const base = groundHeight(scene.terrain,x,y) + 0.12;
  const angle = (prop.bearing ?? 0)*Math.PI/180;
  const c = Math.cos(angle), s = Math.sin(angle);
  const w = prop.width/2, d = prop.depth/2, h = prop.height;
  const at = (u: number,v: number,z: number): Vertex => vertex([x+u*c-v*s,y+u*s+v*c],base+z);
  function block(left: number, right: number, bottom: number, top: number, front: number, back: number, tint: Color) {
    const ring = [[left,front],[right,front],[right,back],[left,back]];
    const [a,b,c,d] = ring.map(([u,v]) => at(u,v,top));
    mesh.quad(a,b,c,d,tint.clone().multiplyScalar(1.12));
    for (let i = 0; i < ring.length; i++) {
      const [u,v] = ring[i], [U,V] = ring[(i+1)%ring.length];
      mesh.quad(at(u,v,bottom),at(U,V,bottom),at(U,V,top),at(u,v,top),tint.clone().multiplyScalar(0.92 - i*0.055));
    }
  }
  const tint = prop.tint ? new Color(prop.tint) : color(0xb8a594);
  if (prop.kind === 'plaza-star' || prop.kind === 'plaza-compass') {
    const compass = prop.kind === 'plaza-compass';
    const mark = (angle:number, radius:number, raise:number) => {
      const point: Point = [x+Math.cos(angle)*w*radius,y+Math.sin(angle)*d*radius];
      return vertex(point,groundHeight(scene.terrain,...point)+raise);
    };
    if (compass) {
      const slate = color(0x626465);
      for (let i=0;i<32;i++) {
        const a=i*Math.PI/16, b=(i+1)*Math.PI/16;
        mesh.quad(mark(a,.953,1.13),mark(a,1,1.13),mark(b,1,1.13),mark(b,.953,1.13),slate);
      }
      for (let i=0;i<8;i++) {
        const a=i*Math.PI/4;
        for (let j=0;j<6;j++) {
          const near=.30+j*.109, far=near+.109;
          const edge=(radius:number)=>.025+.01*(.954-radius)/.654;
          mesh.quad(mark(a-edge(near),near,1.14),mark(a-edge(far),far,1.14),
            mark(a+edge(far),far,1.14),mark(a+edge(near),near,1.14),slate);
        }
      }
    }
    const radius = compass ? .335 : 1;
    for (let i=0;i<8;i++) {
      const a=i*Math.PI/4;
      const p=mark(a,0,1.11), outer=mark(a,radius*(i%2 ? .81 : 1),1.11);
      mesh.triangle(p,mark(a-Math.PI/8,radius*.41,1.11),outer,tint);
      mesh.triangle(p,outer,mark(a+Math.PI/8,radius*.41,1.11),tint.clone().multiplyScalar(1.18));
    }
    return;
  }
  if (prop.kind === 'flagpole') {
    block(-w,w,.82,1.39,-d,d,color(0x9b6358));
    block(-w*.81,w*.81,1.39,1.58,-d*.82,d*.82,color(0xb38170));
    block(-.105,.105,1.58,h,-.105,.105,color(0x687277));
    const red = tint;
    mesh.quad(at(.064,0,h-.24),at(2.65,-.35,h-.34),at(2.65,-.35,h-1.93),at(.064,0,h-1.9),red);
    return;
  }
  if (prop.kind === 'figure' || prop.kind === 'seated-figure') {
    const seated = prop.kind === 'seated-figure';
    const plinth = h*(seated ? .34 : .26);
    block(-w,w,0,plinth,-d,d,color(0x4c504d));
    block(-w*.91,w*.91,plinth,plinth+.055,-d*.91,d*.91,color(0x666863));
    const unit=(h-plinth)/(seated ? 2.12 : 2.56);
    avatarParts.forEach(({size:[a,b,c],center:[x,y,z]},i) => {
      const sittingY=[1.45,1.97,.86,.32,.32];
      const height=seated?sittingY[i]:y;
      const horizontal=seated&&i>=3;
      const shift=horizontal?-.22:z;
      const base=plinth+(height-(horizontal?c:b)/2)*unit;
      const front=(shift-(horizontal?b:c)/2)*unit;
      block((x-a/2)*unit,(x+a/2)*unit,Math.max(plinth,base),base+(horizontal?c:b)*unit,
        front,front+(horizontal?b:c)*unit,tint.clone().multiplyScalar(i===1?.84:i>=3?.90:1));
    });
    return;
  }
  if (prop.kind === 'bleachers') {
    for (let i=0;i<5;i++) {
      const front=-d+2*d*i/5, rise=(i+1)*h/5;
      block(-w,w,0,rise,front,front+2*d/5,color(0xa8a299));
      block(-w*.95,w*.95,rise,rise+.12,front+d*.20,front+d*.33,tint);
    }
    return;
  }
  if (prop.kind === 'road-sign') {
    for (const u of [-w*.8,w*.8]) block(u-.035,u+.035,0,h,-.042,.042,color(0x60645c));
    block(-w,w,h*.54,h,-d,d,tint);
    return;
  }
  if (prop.kind === 'loop') {
    block(-w*.64,w*.64,0,h*.16,-d,d,color(0x92928c));
    for (const [tilt,tone] of [[-.65,0xce8c2a],[.65,0x9b4654]] as const) {
      const knot=(i:number,inset:number,edge:number)=>{
        const t=i*Math.PI/6, u=Math.cos(t)*w*inset, z=Math.sin(t)*h*.37*inset;
        return at(u*Math.cos(tilt)-z*Math.sin(tilt),edge*d*.21+tilt*d*.2,h*.56+u*Math.sin(tilt)+z*Math.cos(tilt));
      };
      for (let i=0;i<12;i++) {
        for (const side of [-1,1]) mesh.quad(knot(i,1,side),knot(i+1,1,side),
          knot(i+1,.72,side),knot(i,.72,side),color(tone));
        for (const radius of [.72,1]) mesh.quad(knot(i,radius,-1),knot(i+1,radius,-1),
          knot(i+1,radius,1),knot(i,radius,1),color(tone).multiplyScalar(.81));
      }
    }
    return;
  }
  if (prop.kind === 'quotation') {
    const pale = color(0xd7c7af), red = color(0x915a50);
    block(-w,w,0,h*.17,-d,d,color(0xb6a895));
    block(-w,w,h*.17,h*.89,-d*.22,d,color(0x585752));
    block(-w,w,h*.85,h,-d,d,pale);
    block(-w,-w*.89,h*.17,h*.85,-d,d,pale);
    block(w*.89,w,h*.17,h*.85,-d,d,pale);
    block(-w*.89,w*.89,h*.78,h*.86,-d*.83,-d*.2,red);
    block(-w*.85,w*.85,h*.25,h*.78,-d*.79,-d*.28,color(0xad9f8e));
    return;
  }
  if (prop.kind === 'glass-kiosk' || prop.kind === 'utility-room') {
    const glass = prop.kind === 'glass-kiosk';
    block(-w,w,0,h*.92,-d,d,color(glass ? 0x657e7a : 0xb28d73));
    block(-w*1.05,w*1.05,h*.89,h,-d*1.09,d*1.09,color(0x5d6057));
    if (glass) {
      for (const u of [-w*.66,0,w*.66]) {
        block(u-w*.034,u+w*.034,h*.12,h*.9,-d-.041,-d,color(0x434d49));
      }
      block(-w,w,h*.1,h*.21,-d-.028,-d,color(0x777970));
    }
    return;
  }
  if (prop.kind === 'motto' || prop.kind === 'tablet') {
    block(-w*1.08,w*1.08,0,h*0.15,-d*1.15,d*1.15,color(0x908980));
    block(-w,w,h*0.14,h,-d,d,tint);
    return;
  }
  if (prop.kind === 'granite' || prop.kind === 'bust') {
    const foot = boxRing([0,0,w*2,d*2]).slice(0,-1);
    const bottom = prop.kind === 'bust' ? h*0.45 : 0;
    if (bottom) block(-w,w,0,bottom,-d,d,color(0xa39c8b));
    const waist = foot.flatMap(([u,v],i): Point[] => {
      const next = foot[(i+1)%foot.length];
      return [[u*0.72,v*0.72],interpolate([u,v],next,0.55)];
    });
    const chin = waist.map(([u,v],i) => at(u,v,bottom+(h-bottom)*(0.32+(i%3)*0.085)));
    const crown = waist.map(([u,v],i) => at(u*0.60+w*0.11,v*0.56,h*(0.81+(i%4)*0.047)));
    for (let i = 0; i < waist.length; i++) {
      const j = (i+1)%waist.length;
      const shade = tint.clone().multiplyScalar(0.76+i%4*0.064);
      mesh.quad(at(waist[i][0]*0.84,waist[i][1]*0.84,bottom),at(waist[j][0]*0.84,waist[j][1]*0.84,bottom),chin[j],chin[i],shade);
      mesh.quad(chin[i],chin[j],crown[j],crown[i],tint.clone().multiplyScalar(0.94+i%4*0.063));
      mesh.triangle(crown[i],crown[j],at(w*0.13,0,h),tint);
    }
    return;
  }
  if (prop.kind === 'hang') {
    block(-w,w,0,0.85,-d,d,color(0x555351));
    const red = color(0xa82939);
    const curves = [
      [[-.22,.12,.27],[-.64,.28,.23],[-.72,.48,.19],[-.59,.64,.15],[-.31,.77,.12],[.01,.86,.078],[.33,.93,.046],[.56,1,.01]],
      [[-.2,.10,.29],[.37,.19,.25],[.58,.34,.21],[.42,.51,.15],[.12,.68,.092],[-.26,.83,.012]],
    ];
    curves.forEach((curve,side) => {
      const face = (i: number, edge: number, thickness: number) => {
        const [u,z,radius] = curve[i];
        return at((u + edge*radius)*w,thickness*d*(0.68-z*0.36)+(side ? 0.24 : -0.24)*d,z*h);
      };
      for (let i = 1; i < curve.length; i++) {
        for (const back of [-1,1]) mesh.quad(face(i-1,-1,back),face(i-1,1,back),face(i,1,back),face(i,-1,back),
          red.clone().multiplyScalar(back < 0 ? 1.07 : 0.82));
        for (const edge of [-1,1]) mesh.quad(face(i-1,edge,-1),face(i,edge,-1),face(i,edge,1),face(i-1,edge,1),
          red.clone().multiplyScalar(edge < 0 ? 0.68 : 1.24));
      }
    });
    return;
  }
  const frame = color(prop.kind === 'display' ? 0x393f47 : 0x404a47);
  for (const sign of [-1,1]) {
    const leg = sign*w*0.89;
    block(leg-0.13,leg+0.13,0,h,-d,d,frame);
  }
  const bottom = prop.kind === 'display' ? h*0.47 : h*0.25;
  block(-w,w,bottom,h,-d,d,frame);
  if (prop.kind === 'display') {
    block(-w*0.94,w*0.94,bottom+h*.05,h*.96,-d-.018,-d,color(0x29313b));
    return;
  }
  block(-w*0.92,w*0.92,bottom+h*.045,h*.77,-d-.02,-d,color(0x447497));
  block(-w*0.92,w*0.92,h*.83,h*.96,-d-.02,-d,color(0xd8d4bf));
  block(-w*.83,-w*.02,h*.35,h*.71,-d-.035,-d-.021,color(0x7a9b72));
  for (let i = 0; i < 4; i++) {
    const z = h*(0.39+i*0.075);
    block(-w*.68,-w*(0.16+i%2*.07),z,z+h*0.031,-d-.047,-d-.037,color(0xd5dacb));
    block(w*.13,w*.78,z,z+h*0.016,-d-.041,-d-.021,color(0xb7ced3));
  }
}

function signMesh(scene: CampusScene, sign: CampusSign) {
  const [width,height] = sign.size;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width*48);
  canvas.height = Math.round(height*48);
  const ctx = canvas.getContext('2d')!;
  if (sign.backing) {
    ctx.fillStyle = sign.backing;
    ctx.fillRect(0,0,canvas.width,canvas.height);
  }
  const lines = sign.vertical ? [...sign.text] : [sign.text];
  const lineHeight = canvas.height/lines.length;
  ctx.font = `bold ${Math.floor(lineHeight*.76)}px KaiTi, SimSun, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = sign.ink;
  lines.forEach((line,i) => ctx.fillText(line,canvas.width/2,(i+.5)*lineHeight,canvas.width*.96));
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.magFilter = NearestFilter;
  const [x,y] = sign.at;
  const signFace = new Mesh(new PlaneGeometry(width,height),new MeshBasicMaterial({map:texture,alphaTest:.36}));
  signFace.position.set(x,groundHeight(scene.terrain,x,y)+sign.elevation,-y);
  signFace.rotation.y = (sign.bearing ?? 0)*Math.PI/180;
  return signFace;
}

export function createFixtures(scene: CampusScene) {
  const mesh = new MeshBuilder();
  for (const prop of scene.fixtures ?? []) fixture(mesh,scene,prop);
  const group = mesh.chunked();
  group.add(...(scene.signs ?? []).map((sign) => signMesh(scene,sign)));
  return group;
}
