import {CanvasTexture, Color, Mesh, MeshBasicMaterial, NearestFilter, PlaneGeometry, SRGBColorSpace} from 'three';
import {boxRing, modelScale, volumePolygons, type BuildingVolume, type CampusFixture, type CampusSign, type FacadeBand, type FacadeOverride} from '../../../packages/contracts/architecture';
import {entranceCoordinates, entrancePosition, type BuildingEntrance} from '../../../packages/contracts/entrances';
import {groundHeight, insideRing, type Building, type CampusScene, type Point} from '../../../packages/contracts/scene';
import {MeshBuilder, closeTo, color, interpolate, triangulate, vertex, type Vertex} from './mesh';
import {avatarParts} from './avatar';
import {drawFacadeEquipment} from './facade-equipment';
import {makeMinimap} from './minimap';
import {groundPainter, stroke} from './ground-painter';
import {createPavedElevation} from '../../../packages/contracts/site';
import sduSign from './media/sdu-sign.png?inline';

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

// Sweep one storey at a time. A continuous spandrel or pier needs just one
// rectangle, regardless of the number of windows bordering it.
function wallPanels(wall: WallRect, cuts: WallRect[]) {
  const levels = [...new Set([wall.low,wall.high,...cuts.flatMap(c => [c.low,c.high])
    .filter(h => h>wall.low && h<wall.high)])].sort((a,b)=>a-b);
  const panels: WallRect[] = [];
  let previous = new Map<string,WallRect>();
  for (let i=1;i<levels.length;i++) {
    const low=levels[i-1], high=levels[i];
    const holes=cuts.filter(c => c.high>low && c.low<high && c.right>wall.left && c.left<wall.right)
      .sort((a,b)=>a.left-b.left);
    const current=new Map<string,WallRect>();
    function fill(left:number,right:number) {
      if (right-left<.000001) return;
      const key=left+','+right;
      const existing=previous.get(key);
      if (existing) { existing.high=high; current.set(key,existing); }
      else { const panel={left,right,low,high}; panels.push(panel); current.set(key,panel); }
    }
    let start=wall.left;
    for (const hole of holes) {
      fill(start,Math.min(wall.right,hole.left));
      start=Math.max(start,hole.right);
    }
    fill(start,wall.right);
    previous=current;
  }
  return panels;
}

function facadeOverride(volume:BuildingVolume,a:Point,b:Point,index:number): FacadeOverride | undefined {
  for (const {edges,...style} of volume.indexedFacades ?? []) {
    if (edges.includes(index)) return {...style,edge:[a,b]};
    if (edges.includes(-index)) return {...style,edge:[b,a]};
  }
  return volume.facades?.find(({edge:[p,q]}) =>
    (samePoint(a,p) && samePoint(b,q)) || (samePoint(a,q) && samePoint(b,p)));
}

function facadeBands(spec:FacadeOverride) {
  return spec.bands.flatMap(band=>Array.from({length:band.rows ?? 1},(_unused,row)=>{
    const shift = row*(band.step ?? 0);
    return {...band,bottom:band.bottom+shift,top:band.top+shift};
  }));
}

function facadePlan(volume:BuildingVolume,a:Point,b:Point,height:number,authored?:FacadeOverride) {
  if (authored?.recess) return authored;
  const length = closeTo(a,b);
  const depth = Math.min(.18,height*.17);
  if (authored) return {...authored,recess:depth};
  const {facade,floors,spacing = 3.8} = volume;
  if (!facade || !floors || length<2.4 || height<.45) return;
  const bays = Math.max(1,Math.round(length/spacing));
  let bands:FacadeBand[];
  let sill: number | undefined;
  if (facade==='slots') {
    const margin = Math.min(.22,.4/height);
    bands = [.23,.77].map(mid=>({from:mid-.07,to:mid+.07,bottom:margin,top:1-margin}));
  } else if (facade==='fins') {
    const margin = Math.min(.18,.13/height);
    bands = [{from:0,to:1,bottom:margin,top:1-margin,bays,gap:.24}];
  } else {
    const windows = facade==='windows';
    const ribbon = facade==='ribbon';
    const margin = windows ? 0 : .025;
    bands = [{
      from:margin,to:1-margin,bottom:(facade==='glass' ? .1 : .28)/floors,
      top:.92/floors,rows:floors,step:1/floors,
      bays:ribbon ? Math.max(2,Math.round(length/(spacing*.72))) : bays,
      gap:windows ? .38 : undefined,
    }];
    if ((windows || ribbon) && height/floors>2) sill=.065;
  }
  return {edge:[a,b],recess:depth,sill,bands} satisfies FacadeOverride;
}

function recessedFacade(
  mesh:MeshBuilder, a:Point, b:Point, walls:WallRect, base:number,
  ground:(point:Point)=>number, spec:FacadeOverride,
  wall:Color, glass:Color, light:number, portals:WallRect[], finFloors:number, ribbon:boolean,
  exteriorFloor?:(point:Point)=>number,
) {
  const length = closeTo(a,b);
  const height = walls.high - base;
  const flip = !samePoint(a,spec.edge[0]);
  const at = (u:number,y:number,offset = 0) => {
    const [x,z] = interpolate(a,b,u);
    return vertex([x+(b[1]-a[1])*offset/length,z-(b[0]-a[0])*offset/length],y);
  };
  const quad = ({left,right,low,high}:WallRect, tint:Color, offset:number) =>
    mesh.quad(at(left,low,offset),at(right,low,offset),at(right,high,offset),at(left,high,offset),tint);
  const bands = facadeBands(spec);
  const courses = bands.filter(band=>band.flush).map(band=>({
    left:flip ? 1-band.to : band.from,right:flip ? 1-band.from : band.to,
    low:base+band.bottom*height,high:base+band.top*height,
    tint:band.tint ? new Color(band.tint).multiplyScalar(light) : wall,
  }));
  const openings = bands.filter(band=>!band.flush).flatMap((band) => {
    const [left,right] = flip ? [1-band.to,1-band.from] : [band.from,band.to];
    const bays = band.bays ?? 1;
    const count = band.gap || band.arch ? bays : 1;
    const width = (right-left)/count;
    const margin = width*(band.gap ?? 0)*.5;
    const tint = band.tint ? new Color(band.tint).multiplyScalar(light) : glass;
    const panes = (band.subdivisions ?? 1)*bays/count;
    return Array.from({length:count},(_unused,i)=>({
      left:left+i*width+margin, right:left+(i+1)*width-margin,
      low:base+band.bottom*height, high:base+band.top*height,
      tint, panes, arch:band.arch, depth:band.recess ?? spec.recess!,
    }));
  }).filter(opening=>{
    if (exteriorFloor) {
      const samples=[opening.left,(opening.left+opening.right)/2,opening.right];
      const grade=Math.max(...samples.map(t=>exteriorFloor(interpolate(a,b,t))));
      opening.low=Math.max(opening.low,grade+.78);
    }
    return opening.high-opening.low>.42;
  });
  const solidBands = [{left:0,right:1,tint:wall}];
  if (spec.panel) {
    const {from,to,tint} = spec.panel;
    const [left,right] = flip ? [1-to,1-from] : [from,to];
    solidBands.splice(0,1,{left:0,right:left,tint:wall},
      {left,right,tint:new Color(tint).multiplyScalar(light)},{left:right,right:1,tint:wall});
  }
  for (const band of solidBands) {
    const solids = wallPanels({...walls,left:band.left,right:band.right},[...portals,...openings,...courses]);
    for (const {left,right,low,high} of solids) {
      const gl = ground(interpolate(a,b,left)), gr = ground(interpolate(a,b,right));
      mesh.quad(at(left,Math.max(low,gl)),at(right,Math.max(low,gr)),
        at(right,Math.max(high,gr)),at(left,Math.max(high,gl)),band.tint);
    }
  }
  for (const course of courses) {
    for (const panel of wallPanels(course,[...portals,...openings])) quad(panel,course.tint,0);
  }
  const jamb = wall.clone().multiplyScalar(.83);
  const soffit = wall.clone().multiplyScalar(.70);
  if (spec.openEaves) {
    const {depth,bays}=spec.openEaves;
    const beam=(l:number,r:number,back:number,front:number)=>{
      const top=walls.high, low=top-.32;
      mesh.quad(at(l,top,back),at(r,top,back),at(r,top,front),at(l,top,front),wall);
      mesh.quad(at(l,low,back),at(r,low,back),at(r,low,front),at(l,low,front),soffit);
      for (const d of [back,front]) mesh.quad(at(l,low,d),at(r,low,d),at(r,top,d),at(l,top,d),jamb);
      for (const u of [l,r]) mesh.quad(at(u,low,back),at(u,low,front),at(u,top,front),at(u,top,back),jamb);
    };
    beam(0,1,depth-.34,depth);
    for(let i=0;i<=bays;i++) beam(Math.max(0,(i-.065)/bays),Math.min(1,(i+.065)/bays),0,depth-.34);
  }
  const mullion = finFloors ? glass.clone().multiplyScalar(.69) : wall.clone().lerp(glass,.53).multiplyScalar(.89);
  const sillTint = wall.clone().multiplyScalar(1.05);
  for (const [index,opening] of openings.entries()) {
    const {depth}=opening;
    // The arch springs from the full opening. A door cut divides the glass
    // below it without changing the span or turning the transom rectangular.
    if (opening.arch) {
      const {left,right,low,high}=opening;
      const rise=Math.min((right-left)*length*.5,(high-low)*.48);
      const archPoint=(i:number)=>{
        const angle=Math.PI*i/12;
        return [left+(right-left)*(1-Math.cos(angle))*.5,high-rise+Math.sin(angle)*rise];
      };
      for (let i=0;i<12;i++) {
        const [x,y]=archPoint(i),[u,v]=archPoint(i+1);
        mesh.quad(at(x,y),at(u,v),at(u,high),at(x,high),wall);
        mesh.quad(at(x,y),at(u,v),at(u,v,-depth),at(x,y,-depth),soffit);
      }
    }
    const blocked = portals.concat(openings.slice(index+1)).filter(other =>
      other.left<opening.right && other.right>opening.left && other.low<opening.high && other.high>opening.low);
    for (const window of subtractOpenings(opening,blocked)) {
      const {left,right,low,high} = window;
      const faceL = at(left,low), faceR = at(right,low);
      const backL = at(left,low,-depth), backR = at(right,low,-depth);
      if (left===opening.left) mesh.quad(faceL,backL,at(left,high,-depth),at(left,high),jamb);
      if (right===opening.right) mesh.quad(backR,faceR,at(right,high),at(right,high,-depth),jamb);
      if (!opening.arch && high===opening.high) {
        mesh.quad(at(left,high),at(right,high),at(right,high,-depth),at(left,high,-depth),soffit);
      }
      const sill = spec.sill ?? 0;
      if (low===opening.low) {
        mesh.quad(at(left,low,sill),at(right,low,sill),backR,backL,sillTint);
        if (sill) mesh.quad(at(left,low-.06,sill),at(right,low-.06,sill),at(right,low,sill),at(left,low,sill),jamb);
      }
      // Reflected skylight is brighter above the sill. Reuse the two existing
      // glass triangles, leaving masonry a single flat colour.
      const sky=opening.tint.clone().lerp(color(0x9bb4bd),.18);
      const lower=opening.tint.clone().multiplyScalar(.84);
      const upperR=at(right,high,-depth),upperL=at(left,high,-depth);
      mesh.triangle(backL,backR,upperR,lower,lower,sky);
      mesh.triangle(backL,upperR,upperL,lower,sky,sky);
      for (let floor=1;floor<finFloors;floor++) {
        const level = base+height*floor/finFloors;
        if (level>low && level+.18<high) quad({left,right,low:level,high:level+.18},mullion,-depth+.013);
      }
      for (let pane=1;pane<opening.panes;pane++) {
        const mid = opening.left+(opening.right-opening.left)*pane/opening.panes;
        // Continuous strip windows share a single recess and sill per storey.
        // A wider jamb separates bays without cutting up the flat spandrels.
        const bayPost=ribbon && pane%2===0;
        const halfTrim=(bayPost ? .21 : .045)/length;
        if (mid-halfTrim > left && mid+halfTrim < right) {
          quad({left:mid-halfTrim,right:mid+halfTrim,low,high},bayPost ? jamb : mullion,-depth+.015);
        }
      }
    }
  }
}

function stoneJoints(
  mesh:MeshBuilder, a:Point, b:Point, base:number, top:number, wall:Color, openings:WallRect[],
) {
  const length = closeTo(a,b);
  const tint = wall.clone().multiplyScalar(.77);
  const at = (u:number,y:number) => {
    const [x,z] = interpolate(a,b,u);
    return vertex([x+(b[1]-a[1])*.018/length,z-(b[0]-a[0])*.018/length],y);
  };
  const line = (left:number,right:number,low:number,high:number) => {
    for (const part of subtractOpenings({left,right,low,high},openings)) {
      mesh.quad(at(part.left,part.low),at(part.right,part.low),at(part.right,part.high),at(part.left,part.high),tint);
    }
  };
  for (let row=base+.92;row<top-.12;row+=.92) line(0,1,row-.012,row+.012);
  const panels = Math.max(1,Math.round(length/1.1));
  for (let column=1;column<panels;column++) {
    const u=column/panels, half=.012/length;
    line(u-half,u+half,base,top);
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

function drawOpenGallery(mesh: MeshBuilder, a: Point, b: Point, base: number, top: number,
  ground: (point: Point) => number, wall: Color, glass: Color, volume: BuildingVolume, scale: number) {
  const length=closeTo(a,b);
  const depth=1.65;
  const floors=volume.floors ?? 2;
  const upper=base+(volume.galleryFloor ?? (top-base)/floors/scale)*scale;
  const storey=(top-upper)/(floors-1);
  const edge=(t: number,y: number,inset=0) => {
    const [x,z]=interpolate(a,b,t);
    return vertex([x-(b[1]-a[1])*inset/length,z+(b[0]-a[0])*inset/length],y);
  };
  const face=(left: number,right: number,low: number,high: number,inset: number,tint: Color) =>
    mesh.quad(edge(left,low,inset),edge(right,low,inset),edge(right,high,inset),edge(left,high,inset),tint);
  mesh.quad(vertex(a,ground(a)),vertex(b,ground(b)),edge(1,upper),edge(0,upper),wall);
  face(.13,.87,base+.92,upper-.45,-.05,glass);
  const access=volume.galleryAccess;
  const along=access ? ((access.point[0]-a[0])*(b[0]-a[0])+(access.point[1]-a[1])*(b[1]-a[1]))/(length*length) : -1;
  const onEdge=access&&along>0&&along<1&&closeTo(access.point,interpolate(a,b,along))<.48;
  for(let i=1;i<floors;i++) {
    const floor=upper+(i-1)*storey, ceiling=floor+storey-.27;
    const outer=.40;
    face(0,1,floor,floor+outer,0,wall);
    face(0,1,ceiling,ceiling+.27,0,wall);
    face(0,1,floor,ceiling,depth,wall.clone().multiplyScalar(.63));
    face(.12,.88,floor+.32,ceiling-.39,depth-.055,glass.clone().multiplyScalar(.7));
    mesh.quad(edge(0,floor+outer),edge(1,floor+outer),edge(1,floor+outer,depth),edge(0,floor+outer,depth),wall);
    const halfPost=Math.min(.045,.15/length), spans=Math.ceil(length/7);
    const opening=(t: number) => i===1&&onEdge&&Math.abs(t-along)<(access.width/2+.17)/length;
    for(let post=0;post<=spans;post++) {
      const t=post/spans;
      if(opening(t)) continue;
      const left=Math.max(0,t-halfPost),right=Math.min(1,t+halfPost);
      face(left,right,floor+outer,ceiling,0,wall);
      mesh.quad(edge(right,floor+outer),edge(right,floor+outer,depth),edge(right,ceiling,depth),edge(right,ceiling),wall);
    }
    const trim=color(0x76817b);
    const railSections=i===1&&onEdge ? [[.035,along-access.width/(2*length)],[along+access.width/(2*length),.965]] : [[.035,.965]];
    for(const [from,to] of railSections) {
      if(to<=from) continue;
      for(const rise of [.60,.79,.98]) face(from,to,floor+rise,floor+rise+.045,.08,trim);
      const posts=Math.ceil((to-from)*length/2.05);
      for(let post=0;post<=posts;post++) {
        const t=from+(to-from)*post/posts;
        const width=.031/length;
        face(t-width,t+width,floor+outer,floor+1.025,.08,trim);
      }
    }
  }
}

function drawRoofProfile(mesh: MeshBuilder, ring: Point[], base: number, top: number, wall: Color, roof: Color, profile: NonNullable<BuildingVolume['profile']>) {
  const corners = ring.slice(0,-1);
  const center = interpolate(corners[0],corners[2],.5);
  const inset = (rate: number) => corners.map(point => interpolate(point,center,rate));
  function solid(lower: Point[], upper: Point[], low: number, high: number) {
    for (let i=0;i<4;i++) {
      const next = (i+1)%4;
      mesh.quad(vertex(lower[i],low),vertex(lower[next],low),vertex(upper[next],high),vertex(upper[i],high),
        wall.clone().multiplyScalar(1-i%2*.12));
    }
    const [a,b,c,d] = upper.map(point => vertex(point,high));
    mesh.quad(a,b,c,d,roof);
  }
  if (profile === 'hip') {
    solid(corners,inset(.78),base,top);
    return;
  }
  if (profile === 'roof-arch') {
    for (const offset of [.14,.86]) {
      const archPoint = (angle: number, side: number, inner: boolean) => {
        const span = (inner ? .455 : .5)*Math.cos(angle)+.5;
        const from = interpolate(corners[0],corners[1],offset+side);
        const to = interpolate(corners[3],corners[2],offset+side);
        return vertex(interpolate(from,to,span),base+Math.sin(angle)*(top-base)*(inner ? .91 : 1));
      };
      for (let i=0;i<10;i++) {
        const a=i*Math.PI/10,b=(i+1)*Math.PI/10,half=.026;
        for (const side of [-half,half]) {
          mesh.quad(archPoint(a,side,false),archPoint(b,side,false),
            archPoint(b,side,true),archPoint(a,side,true),wall);
        }
        for (const inner of [false,true]) {
          mesh.quad(archPoint(a,-half,inner),archPoint(b,-half,inner),
            archPoint(b,half,inner),archPoint(a,half,inner),roof);
        }
      }
    }
    return;
  }
  if (profile === 'splayed-piers') {
    const head = inset(.49), ledge = base+(top-base)*.77;
    const pier = (edge: Point[], i: number) => {
      const a = edge[i], b = interpolate(a,edge[(i+1)%4],.19), d = interpolate(a,edge[(i+3)%4],.19);
      return [a,b,[b[0]+d[0]-a[0],b[1]+d[1]-a[1]] as Point,d];
    };
    for (let i=0;i<4;i++) solid(pier(corners,i),pier(head,i),base,ledge);
    solid(head,inset(.53),ledge,top);
    return;
  }
  const spring = base+(top-base)*.64, archRise = (top-base)*.24;
  const inside = inset(.135);
  for (let i=0;i<4;i++) {
    const j = (i+1)%4;
    const edge = (t: number, height: number, inner = false) =>
      vertex(interpolate(inner ? inside[i] : corners[i],inner ? inside[j] : corners[j],t),height);
    const shade = wall.clone().multiplyScalar(1-i%2*.13);
    for (const [from,to] of [[0,.17],[.83,1]]) {
      mesh.quad(edge(from,base),edge(to,base),edge(to,top),edge(from,top),shade);
    }
    for (const t of [.17,.83]) {
      mesh.quad(edge(t,base),edge(t,base,true),edge(t,spring,true),edge(t,spring),shade);
    }
    for (let segment=0;segment<10;segment++) {
      const t = segment*Math.PI/10, u = (segment+1)*Math.PI/10;
      const a = .5-.33*Math.cos(t), b = .5-.33*Math.cos(u);
      const low = spring+Math.sin(t)*archRise, high = spring+Math.sin(u)*archRise;
      mesh.quad(edge(a,low),edge(b,high),edge(b,top),edge(a,top),shade);
      mesh.quad(edge(a,low),edge(a,low,true),edge(b,high,true),edge(b,high),shade.clone().multiplyScalar(.8));
    }
  }
  const [a,b,c,d] = corners.map(point => vertex(point,top));
  mesh.quad(a,b,c,d,roof);
}

function drawRoofFrame(mesh: MeshBuilder, frame: NonNullable<BuildingVolume['roofFrame']>, base: number, scale: number) {
  const iron = color(0x657478), shade = color(0x485659);
  const crown = base + frame.height * scale;
  function bar(outline: Point[], bottom: number, top: number) {
    const [a,b,c,d] = outline;
    mesh.quad(vertex(a,top),vertex(b,top),vertex(c,top),vertex(d,top),iron);
    for (const [p,q] of [[a,b],[b,c],[c,d],[d,a]]) {
      mesh.quad(vertex(p,bottom),vertex(q,bottom),vertex(q,top),vertex(p,top),shade);
    }
  }
  const inner = frame.rim.map(p => interpolate(p,frame.center,frame.depth/closeTo(p,frame.center)));
  for (let i=0;i<inner.length;i++) {
    const p = inner[i], q = frame.rim[i];
    bar(boxRing([...p,.26,.26]),base,crown);
    bar(stroke(p,q,.19),crown-.2,crown);
    if (i===0) continue;
    bar(stroke(inner[i-1],p,.21),crown-.24,crown);
    bar(stroke(frame.rim[i-1],q,.24),crown-.28,crown);
  }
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
    if (volume.roofFrame) drawRoofFrame(mesh,volume.roofFrame,top,scale);
    if (volume.profile && volume.box) {
      drawRoofProfile(mesh,boxRing(volume.box),base,top,wall,roof,volume.profile);
      continue;
    }
    for (const polygon of volumePolygons(building,volume)) {
      const [shell,...holes] = polygon;
      const roofRings = volume.eaves ? [overhang(shell,volume.eaves),...holes] : polygon;
      if (volume.roofRise) {
        const ring = roofRings[0];
        const middle: Point = ring.slice(0,-1).reduce(([x,y], [u,v]) =>
          [x+u/(ring.length-1),y+v/(ring.length-1)], [0,0] as Point);
        const bands = volume.hemisphericalRoof ? [0,.309,.588,.809,.951,1] : [0,.22,.43,.64,.81,.96,1];
        const rise = volume.roofRise * scale;
        const roofPoint = (edge: Point, radius: number) => {
          const lift = volume.hemisphericalRoof ? Math.sqrt(1-radius*radius) : Math.cos(radius*Math.PI/2);
          return vertex(interpolate(middle,edge,radius),top+lift*rise);
        };
        for (let band=1;band<bands.length;band++) {
          const from = bands[band-1], to = bands[band];
          for (let i=1;i<ring.length;i++) {
            const a = ring[i-1], b = ring[i];
            const [dx,dy] = interpolate(a,b,.5).map((value, index) => value - middle[index]);
            const edge = Math.hypot(dx,dy) || 1;
            const lighting = 1 + (.13 * dy - .22 * dx) / edge * (from + to) * .5;
            const tint = band === bands.length-1 ? color(0xafb9b7) : roof.clone().multiplyScalar(lighting);
            if (!from) mesh.triangle(roofPoint(a,0),roofPoint(a,to),roofPoint(b,to),tint);
            else mesh.quad(roofPoint(a,from),roofPoint(a,to),roofPoint(b,to),roofPoint(b,from),tint);
          }
        }
      } else {
        for (const [a,b,c] of triangulate(roofRings)) mesh.triangle(vertex(a,top),vertex(b,top),vertex(c,top),roof);
      }
      for (const [index,bed] of (volume.roofBeds ?? []).entries()) {
        const ring = [...bed,bed[0]];
        const lip = overhang(ring,.2);
        const grass = color([0x758951,0x83915a,0x8f8b57][index%3]);
        const border = color(0xb0afa2);
        for (const [a,b,c] of triangulate([ring])) {
          mesh.triangle(vertex(a,top+.13),vertex(b,top+.13),vertex(c,top+.13),grass);
        }
        for (let i=1;i<ring.length;i++) {
          mesh.quad(vertex(lip[i-1],top+.19),vertex(lip[i],top+.19),vertex(ring[i],top+.19),vertex(ring[i-1],top+.19),border);
          mesh.quad(vertex(lip[i-1],top),vertex(lip[i],top),vertex(lip[i],top+.19),vertex(lip[i-1],top+.19),border.clone().multiplyScalar(.75));
        }
      }
      for (const [foot,anchor,rise] of volume.canopyStays ?? []) {
        const [a,b,c,d] = stroke(foot,anchor,.13);
        mesh.quad(vertex(a,top),vertex(b,top+rise*scale),vertex(c,top+rise*scale),vertex(d,top),color(0xb3b9b6));
        mesh.quad(vertex(a,top-.07),vertex(b,top+rise*scale-.07),vertex(b,top+rise*scale),vertex(a,top),color(0x7a8988));
      }
      const suspended=!!volume.bottom && (volume.bottom>0 || !!volume.walkableTop);
      if (suspended) {
        const soffit=volume.soffit ? new Color(volume.soffit) : wall.clone().multiplyScalar(.62);
        for (const [a,b,c] of triangulate(polygon)) mesh.triangle(vertex(a,base),vertex(b,base),vertex(c,base),soffit);
      }
      for (const ring of polygon) {
        for (let i = 1; i < ring.length; i++) {
          const a = ring[i-1], b = ring[i];
          const length = closeTo(a,b);
          if (length < 0.03) continue;
          const light = 0.88 + 0.16*((b[0]-a[0]) + (b[1]-a[1])) / length;
          const ground = (point: Point) => suspended ? base : Math.min(base-0.15,groundHeight(terrain,...point)-0.25);
          const cuts = portals.flatMap((entry) => portalCut(a,b,entry) ?? []);
          const tint = wall.clone().multiplyScalar(light);
          const gallery = volume.galleryEdges?.some(([p,q]) =>
            (samePoint(a,p)&&samePoint(b,q))||(samePoint(a,q)&&samePoint(b,p)));
          if (gallery && volume.floors && !cuts.length) {
            drawOpenGallery(mesh,a,b,base,top,ground,tint,glass,volume,scale);
            continue;
          }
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
          const bounds={left:0,right:1,low:Math.min(ground(a),ground(b)),high:top};
          const authored=facadeOverride(volume,a,b,ring===shell ? i : 0);
          const detail = facadePlan(volume,a,b,top-base,authored);
          const equipment=ring===shell ? volume.equipment?.find(spec=>spec.edge===i-1) : undefined;
          if (detail?.recess && !equipment?.fireEscape) {
            recessedFacade(mesh,a,b,bounds,base,ground,detail,tint,glass.clone().multiplyScalar(light),light,cuts,
              volume.facade==='fins' && !authored ? volume.floors ?? 0 : 0,
              volume.facade==='ribbon' && !authored,
              volume.facade==='windows' && !authored ? p=>groundHeight(terrain,...p)+.97 : undefined);
          } else {
            if (cuts.length) {
              const face = (t: number,y: number) => {
                const point = interpolate(a,b,t);
                return vertex(point,Math.max(ground(point),y));
              };
              for (const {left,right,low,high} of subtractOpenings(bounds,cuts)) {
                mesh.quad(face(left,low),face(right,low),face(right,high),face(left,high),tint);
              }
            } else mesh.quad(vertex(a,ground(a)),vertex(b,ground(b)),vertex(b,top),vertex(a,top),tint);
            if (volume.stonePanels && !equipment?.fireEscape) stoneJoints(mesh,a,b,base,top,tint,cuts);
          }
          if (equipment) drawFacadeEquipment(mesh,a,b,base,top,volume,authored,equipment,cuts,p=>groundHeight(terrain,...p)+.97);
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

function fixture(mesh: MeshBuilder, scene: CampusScene, prop: CampusFixture, elevation:ReturnType<typeof createPavedElevation>) {
  const [x,y] = prop.at;
  const axisMonument = scene.streets && (prop.landmarkId === 'hang-sculpture' || prop.landmarkId === 'motto-stone');
  const floor = scene.site?.terraces.find(({outline}) => insideRing(prop.at,outline))?.height;
  const base=elevation(prop.at,axisMonument || prop.kind==='pergola' ? .99 : .12,prop.rise)
    - (floor!==undefined && prop.kind==='flagpole' ? .82 : 0);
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
  if (prop.kind === 'stone-book') {
    const stone=color(0xb1aaa0), lettering=color(0xa04f45);
    block(-w,w,0,h*.11,-d,d,stone);
    for(const side of [-1,1]) {
      const page=(u:number,z:number,offset=0) => at(side*u*w,-d*(.84-.57*z-.22*u)-offset,h*z);
      mesh.quad(page(0,.1),page(1,.1),page(1,.85),page(0,.98),stone.clone().multiplyScalar(side>0 ? 1.05 : .92));
      mesh.quad(page(1,.1),at(side*w,d,.12*h),at(side*w,d,.88*h),page(1,.85),color(0x817e75));
      mesh.quad(page(0,.98),page(1,.85),at(side*w,d,.88*h),at(0,d,h),color(0xc3beb2));
      for(let i=0;i<4;i++) {
        const z=.24+i*.15;
        mesh.quad(page(.40,z,.012),page(.61,z,.012),page(.61,z+.07,.012),page(.40,z+.09,.012),lettering);
      }
    }
    return;
  }
  if(prop.kind==='stone-disc' || prop.kind==='lifebuoy') {
    const buoy=prop.kind==='lifebuoy', z=buoy ? h*.61 : h*.69, radius=buoy ? w : h*.31;
    if(!buoy) {
      block(-w*.7,w*.7,0,h*.34,-d*.79,d*.79,tint);
      block(-w,w,h*.34,h*.39,-d,d,color(0xc8bfb0));
    }
    const rim=(i:number,r:number,v:number) => at(radius*r*Math.cos(i*Math.PI/8),v,z+radius*r*Math.sin(i*Math.PI/8));
    const depth=buoy ? d : d*.39;
    for(let i=0;i<16;i++) {
      const tone=buoy ? color(i%4===0 ? 0xe3dcc2 : 0xd66c41) : color(0xd0c9b9);
      const inner=buoy ? .59 : 0;
      for(const face of [-depth,depth]) mesh.quad(rim(i,1,face),rim(i+1,1,face),rim(i+1,inner,face),rim(i,inner,face),tone);
      mesh.quad(rim(i,1,-depth),rim(i+1,1,-depth),rim(i+1,1,depth),rim(i,1,depth),tone.clone().multiplyScalar(.81));
    }
    return;
  }
  if(prop.kind==='silver-bud' || prop.kind==='silver-ribbon') {
    const bud=prop.kind==='silver-bud', pedestal=bud ? .38 : .21;
    block(-w*.72,w*.72,0,h*pedestal,-d*.78,d*.78,prop.tint ? tint : color(bud ? 0xa19a8a : 0x88735e));
    if(bud) for(let i=0;i<8;i++) {
      const equator=(j:number)=>at(w*.32*Math.cos(j*Math.PI/4),d*.36*Math.sin(j*Math.PI/4),h*.72);
      mesh.triangle(equator(i),equator(i+1),at(0,0,h*.87),color(0xc5c5b7));
      mesh.triangle(equator(i+1),equator(i),at(0,0,h*.58),color(0x90958a));
    }
    for(let ribbon=0;ribbon<(bud ? 3 : 2);ribbon++) {
      const knot=(i:number,r:number,front:number) => {
        const t=i*Math.PI/10, sin=Math.sin(t),cos=Math.cos(t);
        if(bud) {
          const angle=ribbon*Math.PI/3+.22;
          return at(w*r*cos*Math.cos(angle)+w*.22*sin,d*r*cos*Math.sin(angle)+front,h*(.66+.27*r*sin));
        }
        const tall=ribbon===0;
        return at(w*r*(cos*(tall ? .48 : .63)+sin*(tall ? .54 : -.26)),front+d*ribbon*.21,
          h*((tall ? .61 : .44)+r*(tall ? .38 : .17)*sin));
      };
      for(let i=0;i<20;i++) {
        const silver=color([0xb4b8ad,0xd2d3c5,0x9caaa5,0x899692][Math.floor(i/5)]);
        for(const f of [-.06,.06]) mesh.quad(knot(i,1,f),knot(i+1,1,f),knot(i+1,.71,f),knot(i,.71,f),silver);
        mesh.quad(knot(i,1,-.06),knot(i+1,1,-.06),knot(i+1,1,.06),knot(i,1,.06),silver);
      }
    }
    return;
  }
  if(prop.kind==='vending-pair') {
    for(const side of [-1,1]) {
      const mid=w*.50*side;
      block(mid-.49*w,mid+.49*w,0,h,-d,d,color(0xaaaead));
      block(mid-.42*w,mid+.20*w,h*.22,h*.92,-d-.024,-d,color(0xcddbd6));
      for(let row=0;row<5;row++) for(let col=0;col<5;col++) {
        const u=mid+(-.36+col*.113)*w,z=h*(.26+row*.132);
        block(u,u+w*.07,z,z+h*.078,-d-.034,-d-.025,color([0xbd6654,0x678782,0xc6a257,0x6a82a0][(row*2+col)%4]));
      }
      block(mid+.26*w,mid+.42*w,h*.49,h*.64,-d-.035,-d,color(0x485653));
      block(mid-.37*w,mid+.19*w,h*.07,h*.16,-d-.035,-d,color(0x53615f));
    }
    return;
  }
  if (prop.kind === 'stair-shelter') {
    const steel=color(0x454e4d), concrete=color(0xbcb6a2), vent=color(0x777f79);
    for (let i=0;i<3;i++) {
      block(-.36*w,w,0,.16*(i+1),-d+i*.29,-d+(i+1)*.29,concrete);
    }
    block(-.36*w,w,0,.48,-d+.87,d,concrete);
    block(-w,-.36*w,0,h*.68,-d+.64,d,concrete);
    for (let i=0;i<7;i++) block(-.93*w,-.43*w,h*(.23+i*.053),h*(.26+i*.053),-d+.61,-d+.64,vent);
    for (const u of [-.34*w,.94*w]) for (const v of [-d+.88,d-.12])
      block(u-.055,u+.055,.48,h,v-.055,v+.055,steel);
    block(-.42*w,w,h-.14,h,-d+.63,d,steel);
    return;
  }
  if (prop.kind === 'cycle-charge-shelter' || prop.kind === 'loading-canopy') {
    const steel = color(0xa0a5a2), roof = color(0xc4c8c3), sockets = color(0x535d5b);
    const roofEdge = (u:number,v:number) => at(u,v,h-.18*v/d);
    mesh.quad(roofEdge(-w,-d),roofEdge(w,-d),roofEdge(w,d),roofEdge(-w,d),roof);
    block(-w,w,h-.22,h-.15,d-.08,d,steel);
    block(-w,w,h+.11,h+.18,-d,-d+.08,steel);
    for (const u of [-w+.28,0,w-.28]) {
      block(u-.055,u+.055,0,h-.11,d-.26,d-.15,steel);
      mesh.quad(at(u-.045,d-.21,h-.59),at(u+.045,d-.21,h-.59),
        roofEdge(u+.045,-d+.35),roofEdge(u-.045,-d+.35),steel);
    }
    if (prop.kind === 'loading-canopy') {
      for (const u of [-w+.28,w-.28]) block(u-.065,u+.065,0,h+.12,-d+.12,-d+.25,steel);
      block(-w*.74,-w*.32,0,.85,-d*.2,d*.65,color(0x527465));
      block(-w*.25,w*.34,0,1.08,-d*.22,d*.72,color(0xa4524b));
      return;
    }
    block(-w+.24,w-.24,.97,1.04,d-.36,d-.20,steel);
    for (let u=-w+.68;u<w-.39;u+=.97) {
      block(u-.11,u+.11,.88,1.09,d-.43,d-.31,sockets);
    }
    return;
  }
  if(prop.kind==='cycle-rails') {
    const steel=color(0xb4c2bd);
    for(let i=0;i<5;i++) {
      const u=w*(i/2-1);
      for(const v of [-d,d]) block(u-.034,u+.034,0,h-.06,v-.036,v+.036,steel);
      block(u-.038,u+.038,h-.08,h,-d,d,steel);
    }
    return;
  }
  if(prop.kind==='vine-arch') {
    const timber=color(0x605446);
    for(const u of [-w,w]) block(u-.11,u+.11,0,h-.11,-d,d,timber);
    block(-w-.18,w+.18,h-.24,h,-d,d,timber);
    for(let i=0;i<11;i++) {
      const u=w*(i/5-1);
      block(u-.17,u+.21,h-.30-(i%3)*.10,h+.04,-d-.055,d+.05,color(i%2 ? 0x695e46 : 0x706449));
    }
    return;
  }
  if(prop.kind==='inspection-cover') {
    const polar=(i:number,r:number,z:number)=>at(w*r*Math.cos(i*Math.PI/6),d*r*Math.sin(i*Math.PI/6),z);
    for(let i=0;i<12;i++) {
      mesh.quad(polar(i,1,h),polar(i+1,1,h),polar(i+1,.81,h),polar(i,.81,h),tint);
      mesh.triangle(at(0,0,h+.004),polar(i,.81,h+.004),polar(i+1,.81,h+.004),color(0x535751));
    }
    return;
  }
  if (prop.kind === 'stone-bollard' || prop.kind === 'garden-lamp') {
    // Short rings form turned granite and the frosted bowl of a pedestrian lamp.
    function ring(z: number, radius: number, nextZ: number, nextRadius: number, tone: Color) {
      const point = (i: number, r: number, level: number) =>
        at(Math.cos(i*Math.PI/4)*w*r,Math.sin(i*Math.PI/4)*d*r,level*h);
      for (let i=0;i<8;i++) {
        mesh.quad(point(i,radius,z),point(i+1,radius,z),point(i+1,nextRadius,nextZ),point(i,nextRadius,nextZ),
          tone.clone().multiplyScalar(.84+.14*Math.cos(i*Math.PI/4)));
      }
    }
    if (prop.kind === 'stone-bollard') {
      ring(0,.82,.12,.82,tint);
      ring(.12,.56,.51,1,tint);
      ring(.51,1,.84,.81,tint);
      ring(.84,.81,1,.04,tint);
    } else {
      const iron = color(0x465454);
      ring(0,.33,.08,.25,iron);
      ring(.08,.21,.85,.15,iron);
      ring(.85,.16,.96,1,color(0xe7dfbe));
      ring(.96,1,1,.13,iron);
    }
    return;
  }
  if (prop.kind === 'parallel-bars') {
    const post = color(0x516d77), bar = color(0xbac5c1);
    for (const v of [-d,d]) {
      for (const u of [-w+.16,w-.16]) {
        block(u-.05,u+.05,-.2,h,v-.05,v+.05,post);
      }
      block(-w,w,h-.034,h+.035,v-.034,v+.034,bar);
    }
    return;
  }
  if (prop.kind === 'fitness-bars') {
    const post = prop.tint ? new Color(prop.tint) : color(0x675276);
    const bar = prop.tint ? color(0xb5c0b4) : color(0xc3aa69);
    for (const u of [-w,0,w]) {
      block(u-.06,u+.06,0,h,-.06,.06,post);
      block(u-.08,u+.08,h-.04,h+.025,-.08,.08,bar);
    }
    block(-w,0,h*.78,h*.78+.055,-.035,.035,bar);
    block(0,w,h*.96,h*.96+.055,-.035,.035,bar);
    return;
  }
  if (prop.kind === 'sorting-bins') {
    const binColors = [0x607966,0x526572,0x627960];
    for (let i=0;i<3;i++) {
      const u = (i-1)*w*.68;
      block(u-w*.29,u+w*.29,0,h*.85,-d*.84,d*.84,color(binColors[i]));
      block(u-w*.31,u+w*.31,h*.85,h,-d,d,color(0x3e514c));
      block(u-w*.15,u+w*.15,h*.43,h*.57,-d*.86,-d*.85,color(0xc8c9b8));
    }
    return;
  }
  if (prop.kind === 'notice-case') {
    const frame = color(0x794c45);
    for (const u of [-.94,0,.94]) block(w*u-.055,w*u+.055,0,h,-.055,.055,frame);
    block(-w,w,h*.27,h*.94,-d*.6,d*.6,frame);
    for (const u of [-.5,.5]) {
      block((u-.46)*w,(u+.46)*w,h*.34,h*.86,-d*.74,-d*.6,color(0xb5aa93));
      for (const offset of [-.27,0,.27]) block((u+offset-.096)*w,(u+offset+.096)*w,
        h*.42,h*.75,-d*.82,-d*.74,color(offset===0 ? 0xb5695a : 0xe2d6ba));
    }
    block(-w-.08,w+.08,h*.94,h,-d,d,frame);
    return;
  }
  if (prop.kind === 'lantern-post') {
    const iron=color(0x454b48);
    block(-w*.65,w*.65,0,.13,-d*.65,d*.65,iron);
    block(-w*.36,w*.36,.13,h-.64,-d*.36,d*.36,iron);
    block(-w,w,h-.64,h-.54,-d,d,iron);
    block(-w*.76,w*.76,h-.54,h-.11,-d*.76,d*.76,color(0xd3d6c4));
    for(const u of [-.9,.9]) for(const v of [-.9,.9])
      block(w*(u-.09),w*(u+.09),h-.55,h-.10,d*(v-.09),d*(v+.09),iron);
    block(-w,w,h-.11,h,-d,d,iron);
    return;
  }
  if (prop.kind === 'streetlight' || prop.kind === 'plaza-light') {
    const silver = color(0xb6b9ae), light = color(0xe3dfc9);
    if (prop.kind === 'plaza-light') {
      block(-.065,.065,0,h-.1,-.065,.065,silver);
      if(prop.floodlights) {
        block(-w,w,h-.32,h-.23,-.07,.07,silver);
        for (const position of [-.7,0,.7]) {
          const u=w*position;
          block(u-.24*w,u+.24*w,h-.24,h+.10,-d,d,color(0x515957));
          block(u-.19*w,u+.19*w,h-.18,h+.04,-d-.02,-d,light);
        }
        return;
      }
      block(-w,w,h-.22,h,-d,d,color(0x565e5c));
      block(-w*.86,w*.86,h-.235,h-.219,-d*.81,d*.81,light);
    } else {
      block(-w,-w+.15,0,h,-.07,.07,silver);
      block(-w-.018,-w+.168,.52,h*.4,-.087,.087,color(0x496a87));
      block(-w,w*.72,h-.11,h,-.063,.063,silver);
      block(w*.38,w,h-.185,h-.05,-d,d,color(0x555f5e));
      block(w*.42,w*.97,h-.21,h-.183,-d*.82,d*.82,light);
      if(prop.lanterns) {
        for(const z of [h*.51,h*.71]) {
          block(-w,-w+.83,z+.48,z+.54,-.05,.05,silver);
          block(-w+.44,-w+.68,z+.25,z+.48,-.035,.035,color(0xad905e));
          block(-w+.35,-w+.77,z-.14,z+.23,-.17,.17,color(0xae4943));
          block(-w+.43,-w+.69,z-.22,z+.29,-.14,.14,color(0xc25344));
          block(-w+.53,-w+.59,z-.34,z-.18,-.05,.05,color(0xc5a353));
        }
      }
    }
    return;
  }
  if (prop.kind === 'plaza-compass') {
    const paint = groundPainter(mesh,scene.terrain);
    const slate = color(0x4d5051), rim = color(0x837e72), granite = color(0xb8b3a7);
    const polar = (radius: number, angle: number): Point => [x + w * radius * Math.cos(angle),y + d * radius * Math.sin(angle)];
    const sector = (a: number,b: number,lo: number,hi: number,rise: number,tone: Color) =>
      paint([polar(lo,a),polar(hi,a),polar(hi,b),polar(lo,b)],rise,tone);
    paint([[x-w*1.11,y-d*1.11],[x+w*1.11,y-d*1.11],[x+w*1.11,y+d*1.11],[x-w*1.11,y+d*1.11]],1.037,color(0xc6c1b4));
    for (const side of [-1,1]) {
      for (let i=-4;i<=4;i++) {
        const inset = i*.249;
        const square = (a: number,b: number) => paint([[a-.19,b-.21],[a+.19,b-.21],[a+.19,b+.21],[a-.19,b+.21]],1.046,rim);
        square(x+w*inset,y+side*d*1.084);
        if (Math.abs(i)<4) square(x+side*w*1.084,y+d*inset);
      }
    }
    const delta = Math.PI / 32;
    for (let i=0;i<64;i++) {
      const a=i*delta, b=a+delta;
      sector(a,b,.951,1,1.11,slate);
      sector(a+.008,b-.008,.966,.985,1.118,rim);
      sector(a,b,.709,.733,1.111,slate);
      sector(a,b,.276,.337,1.112,slate);
      sector(a,b,.075,.275,1.075,granite);
      sector(a,b,0,.071,1.11,slate);
    }
    for (let i=0;i<8;i++) {
      const a = i*Math.PI/4;
      sector(a-.036,a+.036,.315,.728,1.113,slate);
      for (let mark=0;mark<3;mark++) {
        const tick = a + .14 + mark * .195;
        sector(tick-.012,tick+.012,.766,mark===1?.928:.877,1.112,slate);
      }
      const center=polar(.538,a+Math.PI/8);
      const corners = i%2 ? 4 : 12;
      const grate=Array.from({length:corners},(_,j):Point=>{
        const angle = j*2*Math.PI/corners+(i%2 ? Math.PI/4 : 0);
        return [center[0]+.81*Math.cos(angle),center[1]+.81*Math.sin(angle)];
      });
      paint(grate,1.112,slate);
      paint(grate.map(point => interpolate(center,point,.61)),1.117,rim);
      paint(grate.map(point => interpolate(center,point,.43)),1.12,slate);
    }
    for (let i=0;i<12;i++) {
      const a=i*Math.PI/6;
      paint([[x,y],polar(.157,a-.23),polar(.252,a-.115),polar(.268,a),polar(.252,a+.115),polar(.157,a+.23)],1.093,tint);
    }
    return;
  }
  if (prop.kind === 'plaza-star') {
    const mark = (angle:number, radius:number, raise:number) => {
      const point: Point = [x+Math.cos(angle)*w*radius,y+Math.sin(angle)*d*radius];
      return vertex(point,floor === undefined ? groundHeight(scene.terrain,...point)+raise : floor+.021);
    };
    const radius = 1;
    for (let i=0;i<8;i++) {
      const a=i*Math.PI/4;
      const p=mark(a,0,1.11), outer=mark(a,radius*(i%2 ? .81 : 1),1.11);
      mesh.triangle(p,mark(a-Math.PI/8,radius*.41,1.11),outer,tint);
      mesh.triangle(p,outer,mark(a+Math.PI/8,radius*.41,1.11),tint.clone().multiplyScalar(1.18));
    }
    return;
  }
  if (prop.kind === 'stone-seat') {
    for (const leg of [-w*.62,w*.62]) block(leg-w*.12,leg+w*.12,0,h*.66,-d*.82,d*.82,tint);
    block(-w,w,h*.65,h,-d,d,tint);
    return;
  }
  if (prop.kind === 'bench') {
    const iron = color(0x565851), wood = color(0x765e4e);
    for (const leg of [-w*.66,w*.66]) {
      block(leg-.07,leg+.07,0,h*.48,-d*.68,d*.74,iron);
      block(leg-.06,leg+.06,h*.43,h,-d,-d*.71,iron);
    }
    for (const position of [-.56,-.19,.19,.56]) block(-w,w,h*.47,h*.54,(position-.15)*d,(position+.15)*d,wood);
    for (const rise of [.69,.82,.95]) block(-w,w,(rise-.045)*h,(rise+.04)*h,-d,-d*.75,wood);
    return;
  }
  if (prop.kind === 'pergola') {
    const stem = prop.tint ? new Color(prop.tint) : color(0xb5a793), trellis = color(0x81745f);
    const foliage = [0x62764a,0x73824c,0x778348].map(color);
    for (const side of [-1,1]) {
      const u=side*(w-.18);
      for (const v of [-.92,-.31,.31,.92]) block(u-.13,u+.13,0,h-.15,v*d-.13,v*d+.13,stem);
      block(u-.09,u+.09,h-.26,h-.12,-d,d,trellis);
    }
    for (let i=0;i<13;i++) {
      const v=-d+2*d*i/12;
      block(-w,w,h-.13,h-.015,v-.066,v+.066,trellis);
      if (i%4===3) continue;
      const u=i%3===0 ? -w+.17 : 0;
      block(u-w*.66,u+w*.66,h-.025,h+.08+(i%3)*.07,v-.26,v+.32,foliage[i%3]);
    }
    return;
  }
  if (prop.kind === 'stand-bench') {
    block(-w,w,0,h*.46,-d,d,color(0x786559));
    block(-w,w,h*.46,h,-d*.16,d,color(0x68574c));
    return;
  }
  if (prop.kind === 'stand-canopy') {
    const post=color(0x74797b), cover=color(0xebe6d8);
    block(-w,w,0,h*.66,d*.91,d,color(0x698da0));
    for (let i=0;i<=3;i++) {
      const u=w*(2*i/3-1);
      for (const v of [-d+.12,d-.12]) block(u-.075,u+.075,0,h*.79,v-.075,v+.075,post);
      if (i===3) break;
      const end=u+2*w/3, crest=at((u+end)/2,0,h);
      const rim=[at(u,-d,h*.76),at(end,-d,h*.76),at(end,d,h*.76),at(u,d,h*.76)];
      for (let edge=0;edge<4;edge++) {
        const a=rim[edge],b=rim[(edge+1)%4];
        mesh.triangle(a,b,crest,cover);
        mesh.triangle(b,a,crest,color(0xb7b5ae));
      }
    }
    return;
  }
  if (prop.kind === 'pavilion') {
    block(-w,w,0,.15,-d,d,color(0x988479));
    block(-w+.16,w-.16,.15,.32,-d+.16,d-.16,tint);
    for (const u of [-w+.44,w-.44]) block(u-.15,u+.15,.72,.84,-d+.4,d-.4,tint);
    for (const u of [-w+.3,w-.3]) for (const v of [-d+.3,d-.3]) {
      block(u-.11,u+.11,.32,h*.76,v-.11,v+.11,tint);
    }
    const roof = color(0x765442), eaves = h*.78;
    block(-w,w,eaves-.16,eaves,-d,d,tint);
    const corners = [at(-w,-d,eaves),at(w,-d,eaves),at(w,d,eaves),at(-w,d,eaves)];
    for (let i=0;i<4;i++) mesh.triangle(corners[i],corners[(i+1)%4],at(0,0,h),roof);
    block(-.1,.1,h-.05,h+.16,-.1,.1,tint);
    return;
  }
  if (prop.kind === 'parcel-lockers') {
    block(-w,w,0,h,-d,d,tint);
    const columns = Math.max(1,Math.round(prop.width/.36));
    const pitch = prop.width/columns;
    for (let column=0;column<columns;column++) {
      const u=-w+pitch*column;
      for (let row=0;row<4;row++) {
        const z=h*(.075+row*.216);
        block(u+.014,u+pitch-.014,z,z+h*.2,-d-.025,-d,color(row%3 ? 0xc2c1b7 : 0x9ea79f));
      }
    }
    return;
  }
  if (prop.kind === 'gate-pier') {
    block(-w,w,0,h*.13,-d,d,color(0xb7b2a9));
    block(-w*.83,w*.83,h*.13,h*.91,-d*.85,d*.85,tint);
    block(-w,w,h*.91,h,-d,d,color(0xc5c0b4));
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
    const plinth = prop.plinthHeight ?? h*(seated ? .34 : .26);
    block(-w,w,0,plinth,-d,d,color(0x4c504d));
    block(-w*.91,w*.91,plinth,plinth+.055,-d*.91,d*.91,color(0x666863));
    const unit=(h-plinth)/(seated ? 2.12 : 2.56);
    avatarParts.forEach(({size:[a,b,c],center:[x,y,z]},i) => {
      const leg=i===3 || i===4;
      const height=seated && !leg ? y-(i<2 ? .45 : .20) : y;
      const horizontal=seated && leg;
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
  if (prop.kind === 'timber-hut') {
    const wall=color(0x79584c), roof=color(0x80564f);
    block(-w,w,-.65,h*.21,-d,d,color(0xdddad0));
    block(-w,w,h*.21,h*.85,-d,d,wall);
    for (const side of [-1,1]) {
      mesh.quad(at(-w-.2,side*(d+.22),h*.84),at(w+.2,side*(d+.22),h*.84),
        at(w+.2,0,h),at(-w-.2,0,h),roof.clone().multiplyScalar(side>0 ? .89 : 1));
      mesh.triangle(at(side*w,-d,h*.85),at(side*w,d,h*.85),at(side*w,0,h),wall);
    }
    return;
  }
  if (prop.kind === 'glass-kiosk' || prop.kind === 'utility-room') {
    const glass = prop.kind === 'glass-kiosk';
    block(-w,w,glass ? 0 : -h*.55,h*.92,-d,d,color(glass ? 0x657e7a : 0xb28d73));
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
  if (prop.kind === 'pierced-stone') {
    block(-w,w,0,h*.13,-d,d,color(0x797771));
    // Matching rings form the irregular opening and its recessed stone reveal.
    const outline: Point[] = [[-.90,.13],[.84,.13],[.75,.40],[.96,.65],[.79,.93],[.14,1],[-.70,.96],[-.99,.67]];
    const hole: Point[] = [[-.53,.49],[.34,.48],[.52,.54],[.55,.65],[.37,.70],[.04,.68],[-.43,.73],[-.63,.62]];
    for (let i=0;i<outline.length;i++) {
      const j=(i+1)%outline.length;
      const corner=(p:Point,depth:number) => at(p[0]*w,depth*d,p[1]*h);
      const a=outline[i], b=outline[j], c=hole[j], e=hole[i];
      const face=tint.clone().multiplyScalar(.9+.035*(i%3));
      mesh.quad(corner(a,-.72),corner(b,-.72),corner(c,-.72),corner(e,-.72),face);
      mesh.quad(corner(b,.72),corner(a,.72),corner(e,.72),corner(c,.72),face);
      mesh.quad(corner(a,.72),corner(b,.72),corner(b,-.72),corner(a,-.72),tint);
      mesh.quad(corner(e,-.72),corner(c,-.72),corner(c,.72),corner(e,.72),tint.clone().multiplyScalar(.72));
    }
    return;
  }
  if (prop.kind === 'granite' || prop.kind === 'bust') {
    if (prop.kind === 'granite' && prop.inscription) {
      const silhouette: Point[] = [[-.83,0],[.87,0],[1,.19],[.87,.53],[.58,.84],
        [.14,1],[-.33,.95],[-.74,.68],[-.97,.31]];
      const face = -.78*d;
      const front = (u: number,z: number) => at(u*w*.87,face,z*h*.94+.018);
      const center = front(0,.48);
      for (let i=0;i<silhouette.length;i++) {
        const [u,z] = silhouette[i], [v,t] = silhouette[(i+1)%silhouette.length];
        const a = front(u,z), b = front(v,t);
        const rear = at(u*w,d*.64,z*h), next = at(v*w,d*.64,t*h);
        mesh.triangle(center,a,b,tint);
        mesh.quad(a,rear,next,b,tint.clone().multiplyScalar(.76+.054*(i%4)));
        mesh.triangle(at(0,d*.64,h*.46),next,rear,tint.clone().multiplyScalar(.84));
      }
      const offset = -face+.007;
      return signMesh({at:[x+offset*s,y-offset*c],elevation:h*.51,size:[prop.width*.22,h*.74],
        text:prop.inscription,bearing:prop.bearing,ink:'#a54238',vertical:true},base);
    }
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
    block(-w*1.04,w*1.04,0,.16,-d*1.04,d*1.04,color(0x626267));
    block(-w,w,.16,.96,-d,d,color(0x3e4040));
    const red = color(0xa82939);
    const curves = [
      [[-.22,.12,.27],[-.64,.28,.23],[-.72,.48,.19],[-.59,.64,.15],[-.31,.77,.12],[.01,.86,.078],[.33,.93,.046],[.56,1,.01]],
      [[-.2,.10,.29],[.37,.19,.25],[.58,.34,.21],[.42,.51,.15],[.12,.68,.092],[-.26,.83,.012]],
      [[.02,.11,.16],[.47,.25,.14],[.72,.44,.12],[.68,.56,.09],[.55,.69,.015]],
    ];
    curves.forEach((curve,side) => {
      const face = (i: number, edge: number, thickness: number) => {
        const [u,z,radius] = curve[i];
        const offset = [-.24,.24,.46][side];
        return at((u + edge*radius)*w,thickness*d*((side === 2 ? .49 : .68)-z*.36)+offset*d,z*h);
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
}

function mapBoardFace(scene:CampusScene,board:CampusFixture,floor:number) {
  const canvas=document.createElement('canvas'), map=document.createElement('canvas');
  canvas.width=512; canvas.height=212; map.width=224; map.height=174;
  makeMinimap(map,scene)(board.at);
  const ctx=canvas.getContext('2d')!;
  ctx.fillStyle='#44769a'; ctx.fillRect(0,0,512,212);
  ctx.drawImage(map,9,30);
  ctx.fillStyle='#f0ead5'; ctx.font='bold 17px sans-serif';
  ctx.fillText('山东大学威海校区示意图',12,22);
  ctx.font='13px sans-serif';
  const names=['主楼','知行楼','学思楼','闻天楼','文学楼','电子楼','文心湖','泰园餐厅','南校门','体育馆','田径场','大学生活动中心'];
  names.forEach((name,i)=>ctx.fillText(String(i+1).padStart(2,'0')+'  '+name,242+Math.floor(i/6)*130,50+(i%6)*27));
  const texture=new CanvasTexture(canvas);
  texture.colorSpace=SRGBColorSpace; texture.magFilter=NearestFilter;
  const face=new Mesh(new PlaneGeometry(board.width*.915,board.height*.466),new MeshBasicMaterial({map:texture}));
  const [x,y]=board.at, angle=(board.bearing ?? 0)*Math.PI/180, depth=board.depth*.5+.033;
  face.position.set(x+Math.sin(angle)*depth,floor+board.height*.533,-y+Math.cos(angle)*depth);
  face.rotation.y=angle;
  return face;
}

function signMesh(sign: CampusSign, base: number) {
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
  if (sign.artwork === 'sdu-name') {
    const artwork = new Image();
    artwork.onload = () => {
      const scale = Math.min(canvas.width*.964/artwork.width,canvas.height*.92/artwork.height);
      const w = artwork.width*scale, h = artwork.height*scale;
      ctx.fillStyle = sign.backing ?? '#fff';
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(artwork,(canvas.width-w)/2,(canvas.height-h)/2,w,h);
      texture.needsUpdate = true;
    };
    artwork.src = sduSign;
  }
  const [x,y] = sign.at;
  const signFace = new Mesh(new PlaneGeometry(width,height),new MeshBasicMaterial({map:texture,alphaTest:.36}));
  signFace.position.set(x,base+sign.elevation,-y);
  signFace.rotation.y = (sign.bearing ?? 0)*Math.PI/180;
  return signFace;
}

export function createFixtures(scene: CampusScene) {
  const mesh = new MeshBuilder();
  const elevation=createPavedElevation(scene);
  const inscriptions = (scene.fixtures ?? []).flatMap(prop => {
    const lettering = fixture(mesh,scene,prop,elevation);
    return lettering ? [lettering] : [];
  });
  const group = mesh.chunked();
  for (const inscription of inscriptions) group.add(inscription);
  for(const board of scene.fixtures ?? []) if(board.kind==='map-board') group.add(mapBoardFace(scene,board,elevation(board.at,.12,board.rise)));
  for (const sign of scene.signs ?? []) {
    const building = sign.buildingId && scene.buildings.find(({id}) => id === sign.buildingId);
    group.add(signMesh(sign,building ? building.base : groundHeight(scene.terrain,...sign.at)));
  }
  return group;
}
