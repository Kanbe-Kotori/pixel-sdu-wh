import {Color} from 'three';
import {observatoryRoof} from './observatory';
import {boxRing, modelScale, volumePolygons, type BuildingVolume, type FacadeBand, type FacadeOverride, type RoofFrame} from '../../../packages/contracts/architecture';
import {outside} from './site-paving';
import {entranceCoordinates, entrancePosition, recessOutline, type BuildingEntrance} from '../../../packages/contracts/entrances';
import {groundHeight, insideRing, type Building, type CampusScene, type Point} from '../../../packages/contracts/scene';
import {MeshBuilder, closeTo, color, interpolate, triangulate, vertex, type Vertex} from './mesh';
import {drawFacadeEquipment} from './facade-equipment';
import {windowStandee} from './window-standee';
import {stroke} from './ground-painter';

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
  wall:Color, glass:Color, portals:WallRect[], finFloors:number, ribbon:boolean,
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
    tint:band.tint ? new Color(band.tint) : wall,
  }));
  const openings = bands.filter(band=>!band.flush).flatMap((band) => {
    const [left,right] = flip ? [1-band.to,1-band.from] : [band.from,band.to];
    const bays = band.bays ?? 1;
    const count = band.gap || band.arch ? bays : 1;
    const width = (right-left)/count;
    const margin = width*(band.gap ?? 0)*.5;
    const tint = band.tint ? new Color(band.tint) : glass;
    const panes = (band.subdivisions ?? 1)*bays/count;
    return Array.from({length:count},(_unused,i)=>({
      left:left+i*width+margin, right:left+(i+1)*width-margin,
      low:base+band.bottom*height, high:base+band.top*height,
      tint, panes, arch:band.arch, depth:band.recess ?? spec.recess!, standee:band.standee, louvers:band.louvers,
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
      {left,right,tint:new Color(tint)},{left:right,right:1,tint:wall});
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
  const jamb = wall.clone().multiplyScalar(.65);
  const soffit = wall.clone().multiplyScalar(.54);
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
      const display=opening.standee==='naiwa' && left===opening.left && low===opening.low;
      // Keep the frame in line with the neighbouring windows. Only the
      // opaque backdrop moves indoors, leaving room behind the clear pane.
      const back=display ? depth+.38 : depth;
      const faceL = at(left,low), faceR = at(right,low);
      const backL = at(left,low,-back), backR = at(right,low,-back);
      if (left===opening.left) mesh.quad(faceL,backL,at(left,high,-back),at(left,high),jamb);
      if (right===opening.right) mesh.quad(backR,faceR,at(right,high),at(right,high,-back),jamb);
      if (!opening.arch && high===opening.high) {
        mesh.quad(at(left,high),at(right,high),at(right,high,-back),at(left,high,-back),soffit);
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
      const upperR=at(right,high,-back),upperL=at(left,high,-back);
      mesh.triangle(backL,backR,upperR,lower,lower,sky);
      mesh.triangle(backL,upperR,upperL,lower,sky,sky);
      const paneWidth=(right-left)*length;
      const divisions=Math.max(1,Math.round(Math.max(opening.panes,paneWidth/1.48)));
      // The indoor backdrop must not draw a second post behind the real mullion.
      mesh.markGlass(display ? 1 : divisions);
      if (display) {
        mesh.buildingDetails.push(windowStandee(at(left,low,-depth),at(right,low,-depth),
          high-low,opening.panes));
      }
      // The blades span the outer reveals, in front of the recessed glazing.
      const blades=opening.louvers ?? 0;
      for (let i=1;i<=blades;i++) {
        const y=low+(high-low)*i/(blades+1);
        quad({left,right,low:y-.046,high:y+.046},sillTint,.045);
        mesh.quad(at(left,y+.046,.045),at(right,y+.046,.045),at(right,y+.09,-.18),at(left,y+.09,-.18),sillTint);
        mesh.quad(at(left,y-.046,.045),at(right,y-.046,.045),at(right,y,-.18),at(left,y,-.18),jamb);
      }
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
    mesh.markRoof(mesh.count-2);
  }
  if (profile === 'hip') {
    solid(corners,inset(.78),base,top);
    return;
  }
  if (profile === 'gable' || profile === 'sheet-gable') {
    const [a,b,c,d] = corners.map(p=>vertex(p,base));
    const front=vertex(interpolate(corners[0],corners[1],.5),top);
    const back=vertex(interpolate(corners[2],corners[3],.5),top);
    mesh.triangle(a,b,front,wall);
    mesh.triangle(c,d,back,wall);
    const start=mesh.count;
    mesh.quad(a,front,back,d,roof);
    mesh.quad(front,b,c,back,roof);
    if (profile === 'sheet-gable') {
      // Standing seams run from the ridge down both slopes.
      const [p,q,r,s]=corners;
      const count=Math.ceil(closeTo(p,s)/.72);
      const seam = roof.clone().multiplyScalar(1.42);
      const sheet = (u:number,v:number) => vertex(interpolate(interpolate(p,s,u),interpolate(q,r,u),v),
        base+(top-base)*(1-Math.abs(2*v-1))+.018);
      for(let j=0;j<count;j++) {
        const l=(j+.45)/count,h=(j+.55)/count;
        for(const v of [0,1]) mesh.quad(sheet(l,v),sheet(l,.5),sheet(h,.5),sheet(h,v),seam);
      }
      mesh.quad(sheet(0,.48),sheet(1,.48),sheet(1,.52),sheet(0,.52),seam);
    }
    mesh.markRoof(start);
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
  mesh.markRoof(mesh.count-2);
}

function drawRoofFrame(mesh: MeshBuilder, frame: RoofFrame, base: number, scale: number) {
  const iron = frame.tint ? new Color(frame.tint) : color(0x657478);
  const shade = frame.tint ? iron.clone().multiplyScalar(.8) : color(0x485659);
  const crown = base + frame.height * scale;
  function bar(outline: Point[], bottom: number, top: number) {
    const [a,b,c,d] = outline;
    mesh.quad(vertex(a,top),vertex(b,top),vertex(c,top),vertex(d,top),iron);
    for (const [p,q] of [[a,b],[b,c],[c,d],[d,a]]) {
      mesh.quad(vertex(p,bottom),vertex(q,bottom),vertex(q,top),vertex(p,top),shade);
    }
  }
  const inner = frame.rim.map((p):Point => 'inset' in frame
    ? [p[0]+frame.inset[0],p[1]+frame.inset[1]]
    : interpolate(p,frame.center,frame.depth/closeTo(p,frame.center)));
  for (let i=0;i<inner.length;i++) {
    const p = inner[i], q = frame.rim[i];
    bar(boxRing([...p,.26,.26]),base,crown);
    if ('inset' in frame) bar(boxRing([...q,.32,.32]),base,crown);
    bar(stroke(p,q,.19),crown-.2,crown);
    if (i===0) continue;
    bar(stroke(inner[i-1],p,.21),crown-.24,crown);
    bar(stroke(frame.rim[i-1],q,.24),crown-.28,crown);
  }
}

export function drawArchitecture(mesh: MeshBuilder, building: Building, scene: CampusScene, entrances: BuildingEntrance[]) {
  const {terrain} = scene;
  const model = building.model!;
  const scale = modelScale(building);
  const glass = new Color(model.glass);
  const portals = entrances.filter((entry) => entry.portal && entry.recess);
  // Doorways can span two volumes. Cut both horizontal faces of the
  // intermediate slab as well as the wall, keeping the threshold itself.
  const slabs = (rings:Point[][],height:number,tint:Color) => {
    const holes=portals.filter(e=>height>e.base+.001 && height<e.base+e.height-.001).map(recessOutline);
    for(const triangle of triangulate(rings)) {
      let pieces:Point[][]=[[...triangle]];
      for(const hole of holes) pieces=pieces.flatMap(part=>outside(part,hole));
      for(const [a,...rest] of pieces) {
        for(let i=1;i<rest.length;i++) mesh.triangle(vertex(a,height),vertex(rest[i-1],height),vertex(rest[i],height),tint);
      }
    }
  };
  for (const entry of portals) {
    // Keep the wall cut, but don't draw a second sloping lip through a level landing.
    const toe = entrancePosition(entry,0,.2);
    const level = (height: number) => Math.abs(height-entry.base)<.025;
    if (scene.site?.terraces.some(t => level(t.height) && insideRing(toe,t.outline)) ||
        model.volumes.some(v => v.walkableTop && level(building.base+v.top*scale) &&
          (Array.isArray(v.walkableTop) ? insideRing(toe,v.walkableTop) :
            volumePolygons(building,v).some(([ring])=>insideRing(toe,ring))))) continue;
    const side = entry.width/2;
    const front = [side,-side].map((u) => entrancePosition(entry,u,1.55));
    const lip = [-side,side].map((u) => entrancePosition(entry,u,0));
    const corners = [...lip,...front];
    const top = corners.map((p,i) => vertex(p,i < 2 ? entry.base : groundHeight(terrain,...p)+.97));
    const bottom = corners.map((p,i) => vertex(p,Math.min(top[i][1],groundHeight(terrain,...p)-.04)));
    mesh.quad(top[0],top[1],top[2],top[3],color(0x9c9c93));
    for (let i=1;i<4;i++) {
      const j=(i+1)%4;
      mesh.quad(bottom[i],bottom[j],top[j],top[i],color(0x878780));
    }
  }
  for (const volume of model.volumes) {
    const base = building.base + (volume.bottom ?? 0)*scale;
    const top = building.base + volume.top*scale;
    const wall = new Color(volume.wall ?? model.wall);
    const roof = new Color(volume.roof ?? model.roof);
    if (volume.roofFrame) {
      const frames=Array.isArray(volume.roofFrame) ? volume.roofFrame : [volume.roofFrame];
      for (const frame of frames) drawRoofFrame(mesh,frame,top,scale);
    }
    if (volume.profile && volume.box) {
      drawRoofProfile(mesh,boxRing(volume.box),base,top,wall,roof,volume.profile);
      continue;
    }
    for (const polygon of volumePolygons(building,volume)) {
      const [shell,...holes] = polygon;
      const roofRings = volume.eaves ? [overhang(shell,volume.eaves),...holes] : polygon;
      const roofStart = mesh.count;
      if (volume.roofRise && volume.observatory) {
        observatoryRoof(mesh,roofRings[0],top,volume.roofRise*scale,roof,volume.observatory);
      } else if (volume.roofRise) {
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
        slabs(roofRings,top,roof);
      }
      if (!volume.walkableTop) mesh.markRoof(roofStart);
      if (volume.treadPaint && volume.box) {
        const [a,b,c,d]=shell;
        const front=(u:number,y:number)=>vertex(interpolate(interpolate(a,b,u),interpolate(d,c,u),-.009),y);
        for (const [from,to,tint] of volume.treadPaint.spans) {
          const paint=new Color(tint), y=top+.007, low=top-volume.treadPaint.rise*scale;
          mesh.quad(front(from,y),front(to,y),vertex(interpolate(d,c,to),y),vertex(interpolate(d,c,from),y),paint);
          mesh.quad(front(from,low),front(to,low),front(to,y),front(from,y),paint.clone().multiplyScalar(.84));
        }
      }
      for (const [index,bed] of (volume.roofBeds ?? []).entries()) {
        const ring = [...bed,bed[0]];
        const lip = overhang(ring,.2);
        const bedStart=mesh.count;
        const grass = color([0x758951,0x83915a,0x8f8b57][index%3]);
        const border = color(0xb0afa2);
        for (const [a,b,c] of triangulate([ring])) {
          mesh.triangle(vertex(a,top+.13),vertex(b,top+.13),vertex(c,top+.13),grass);
        }
        mesh.markRoof(bedStart);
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
        slabs(polygon,base,soffit);
        if (volume.box && volume.soffitTile && volume.soffitTile>0) {
          const joint=soffit.clone().multiplyScalar(.68);
          const [a,b,c,d]=shell;
          for (const [p,q,r,s] of [[a,b,c,d],[b,c,d,a]]) {
            const count=Math.round(closeTo(p,q)/volume.soffitTile);
            for(let i=1;i<count;i++){
              const line=stroke(interpolate(p,q,i/count),interpolate(s,r,i/count),.023);
              const [u,v,w,x]=line.map(point=>vertex(point,base-.014));
              mesh.quad(u,v,w,x,joint);
            }
          }
        }
      }
      for (const ring of polygon) {
        for (let i = 1; i < ring.length; i++) {
          const a = ring[i-1], b = ring[i];
          const length = closeTo(a,b);
          if (length < 0.03) continue;
          const ground = (point: Point) => suspended ? base : Math.min(base-0.15,groundHeight(terrain,...point)-0.25);
          const cuts = portals.flatMap((entry) => portalCut(a,b,entry) ?? []);
          if (volume.ribbed && length>.4) {
            const n=Math.ceil(length/.32), shade=wall.clone().multiplyScalar(1.4);
            const offset:Point=[(b[1]-a[1])*.022/length,(a[0]-b[0])*.022/length];
            const rib=(u:number):Point=>{
              const [x,y]=interpolate(a,b,u);
              return [x+offset[0],y+offset[1]];
            };
            for(let j=0;j<n;j++) {
              const p=rib((j+.37)/n),q=rib((j+.63)/n);
              mesh.quad(vertex(p,base),vertex(q,base),vertex(q,top),vertex(p,top),shade);
            }
          }
          const tint = wall;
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
            if (!entry.portal?.through) {
              // A landing can extend under the sill. Keep the interior tile
              // clear of the coincident exterior surface at that seam.
              const sill=cut.low+.008;
              mesh.quad(corner(cut.left,sill,0),corner(cut.right,sill,0),corner(cut.right,sill,d),corner(cut.left,sill,d),tint.clone().multiplyScalar(.85));
            }
          }
          const bounds={left:0,right:1,low:Math.min(ground(a),ground(b)),high:top};
          const authored=facadeOverride(volume,a,b,ring===shell ? i : 0);
          const detail = facadePlan(volume,a,b,top-base,authored);
          const equipment=ring===shell ? volume.equipment?.find(spec=>spec.edge===i-1) : undefined;
          if (detail?.recess && !equipment?.fireEscape) {
            recessedFacade(mesh,a,b,bounds,base,ground,detail,tint,glass,cuts,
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
        // A narrow cap follows the existing overhang without extending the footprint.
        const cap = wall.clone().multiplyScalar(1.06);
        if (!volume.roofRise && !volume.walkableTop && volume.eaves>=.12) {
          for (let i=1;i<ring.length;i++) {
            const a=ring[i-1], b=ring[i];
            mesh.quad(vertex(a,top+.035),vertex(b,top+.035),vertex(shell[i],top+.035),vertex(shell[i-1],top+.035),cap);
          }
        }
        slabs(roofRings,top-.42,roof.clone().multiplyScalar(.69));
        for (let i = 1; i < ring.length; i++) {
          const a = ring[i-1], b = ring[i];
          mesh.quad(vertex(a,top-0.42),vertex(b,top-0.42),vertex(b,top),vertex(a,top),roof.clone().multiplyScalar(1.15));
        }
      }
    }
  }
}
