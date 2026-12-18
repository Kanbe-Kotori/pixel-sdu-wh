import type {CampusScene, Point, StreetDetails, StreetEdge} from './scene.ts';

const closeTo = (a:Point,b:Point)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const interpolate = (a:Point,b:Point,t:number):Point=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];

export function bounds(points:Point[]) {
  const xs=points.map(p=>p[0]), ys=points.map(p=>p[1]);
  return {west:Math.min(...xs),east:Math.max(...xs),south:Math.min(...ys),north:Math.max(...ys)};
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

export const roadRise = .93;
// Heights are measured from the asphalt. Open shoulders are continuous with it.
const kerbs = {
  open:   {width:0,   height:0,    joint:0,   tint:0xffffff},
  flush:  {width:.12, height:.025, joint:.52, tint:0xc0b5a4},
  narrow: {width:.15, height:.075, joint:.62, tint:0xe6d9c5},
  block:  {width:.19, height:.135, joint:1,   tint:0xdfe8ee},
  sawn:   {width:.21, height:.095, joint:.85, tint:0xf1eee7},
  drain:  {width:.17, height:.095, joint:.8,  tint:0xd3dce3},
  avenue: {width:.26, height:.175, joint:.9,  tint:0xfff9ea},
};
export function streetEdge(section:Section,sign:number) {
  const side = sign>0 ? 'left' : 'right';
  const rule=section.profile?.edges?.find(e=>(!e.side || e.side===side) &&
    (!e.sections || e.sections.includes(section.index)));
  const kind:StreetEdge['kerb']=rule?.kerb ?? (section.profile?.fourLanes ? 'avenue' : 'narrow');
  return {...kerbs[kind],kind,paving:rule?.paving ?? (section.profile?.bluePavers ? 'blue' : undefined)};
}
export const walkRise = (section:Section,sign:number) =>
  section.width<4 ? 1.025 : roadRise+streetEdge(section,sign).height;

export function roadWidth(kind:string) {
  if (kind.startsWith('primary')) return 13;
  if (kind.startsWith('secondary')) return 10;
  if (kind==='service' || kind==='residential' || kind.startsWith('tertiary')) return 6.5;
  return 3.1;
}

type Profile = StreetDetails['roads'][string];
export interface Section {
  road:string; order:number; index:number; width:number; sidewalk:number; profile?:Profile;
  length:number; roadbed:Point[]; outline:Point[]; box:ReturnType<typeof bounds>;
  band:(left:number,right:number,start?:number,end?:number)=>Point[];
}

const sidewalkWidth=(profile:Profile|undefined,index:number)=>
  profile?.sidewalkWidths?.[index] ?? profile?.sidewalk ?? .8;

const cachedSections=new WeakMap<CampusScene,Section[]>();
export function sectionsOf(scene:CampusScene) {
  const cached=cachedSections.get(scene);
  if (cached) return cached;
  const result:Section[]=[];
  const covered=new Set(scene.streets?.coveredRoads);
  const roads=scene.roads.filter(road=>!covered.has(road.id));
  type Arm={id:string; other:Point; width:number; sidewalk:number};
  const junctions=new Map<string,Arm[]>();
  for (const road of roads) {
    const profile=scene.streets?.roads[road.id],width=profile?.width ?? roadWidth(road.kind);
    const attach=(point:Point,other:Point,sidewalk:number)=>{
      const key=point.join(','), arms=junctions.get(key) ?? [];
      arms.push({id:road.id,other,width,sidewalk});
      junctions.set(key,arms);
    };
    for (let i=1;i<road.points.length;i++) {
      const a=road.points[i-1], b=road.points[i];
      if (closeTo(a,b)>.01) {
        const sidewalk=sidewalkWidth(profile,i);
        attach(a,b,sidewalk); attach(b,a,sidewalk);
      }
    }
  }
  for (const [order,road] of roads.entries()) {
    const points=road.points.filter((p,i,a)=>!i || closeTo(p,a[i-1])>.01);
    if (points.length<2) continue;
    const profile=scene.streets?.roads[road.id];
    const width=profile?.width ?? roadWidth(road.kind);
    const continuation=(p:Point)=>{
      const arms=junctions.get(p.join(','));
      return arms?.length===2 ? arms.find(arm=>arm.id!==road.id && (arm.width>=4)===(width>=4)) : undefined;
    };
    const coords:Point[]=[], widths:number[]=[], walks:(number|undefined)[]=[];
    const first=continuation(points[0]),last=continuation(points[points.length-1]);
    function push(point:Point,adjacent?:Arm) {
      coords.push(point);
      widths.push(Math.max(width,adjacent?.width ?? width));
      walks.push(adjacent && adjacent.width>width ? adjacent.sidewalk : undefined);
    }
    // At a sharp turn the inner corner can extend beyond the usual taper.
    // In that case transition over the whole segment to avoid a folded quad.
    function taper(adjacent:Arm,a:Point,b:Point) {
      const length=closeTo(a,b),run=Math.min(.3*length,6);
      const [nx,ny]=pathJoins([adjacent.other,a,b])[1];
      const inset=Math.abs(nx*(b[0]-a[0])+ny*(b[1]-a[1]))/length;
      if (inset*(adjacent.width/2+adjacent.sidewalk)<run)
        push(interpolate(a,b,run/length));
    }
    for (let j=0;j<points.length;j++) {
      if (j===points.length-1 && j>0 && last && last.width>width)
        taper(last,points[j],points[j-1]);
      push(points[j],j===0 ? first : j===points.length-1 ? last : undefined);
      if (j===0 && points.length>1 && first && first.width>width)
        taper(first,points[0],points[1]);
    }
    const joins=pathJoins(coords);
    if (first) joins[0]=pathJoins([first.other,coords[0],coords[1]])[1];
    if (last) joins[coords.length-1]=pathJoins([coords[coords.length-2],coords[coords.length-1],last.other])[1];
    for (let i=1;i<coords.length;i++) {
      const a=coords[i-1], b=coords[i], length=closeTo(a,b);
      const sidewalk=sidewalkWidth(profile,i);
      const offset=(j:number,d:number):Point=>{
        const inset=Math.abs(d)-width/2;
        const radius=inset<=0 ? d*widths[j]/width : Math.sign(d)*(widths[j]/2+inset*(walks[j] ?? sidewalk)/sidewalk);
        return [coords[j][0]+joins[j][0]*radius,coords[j][1]+joins[j][1]*radius];
      };
      const along=(d:number,t:number)=>interpolate(offset(i-1,d),offset(i,d),t);
      const band=(left:number,right:number,start=0,end=1)=>
        [along(right,start),along(right,end),along(left,end),along(left,start)];
      const half=width/2;
      const roadbed=band(half,-half), outline=band(half+sidewalk,-half-sidewalk);
      result.push({road:road.id,order,index:i,profile,width,sidewalk,length,roadbed,outline,box:bounds(outline),band});
    }
  }
  cachedSections.set(scene,result);
  return result;
}

const motorCache=new WeakMap<CampusScene,Section[]>();
export function nearMotorRoad(scene:CampusScene,points:Point[],margin=0) {
  let roads=motorCache.get(scene);
  if (!roads) {
    roads=sectionsOf(scene).filter(s=>s.width>=4);
    motorCache.set(scene,roads);
  }
  const b=bounds(points);
  return roads.filter(({box})=>box.west<b.east+margin && box.east>b.west-margin &&
    box.south<b.north+margin && box.north>b.south-margin);
}

// Intersect the curb centerline with each convex corridor, allowing for its
// half-width. Side faces and hedge skirts then end at the same edge as their tops.
export function roadsideIntervals(scene:CampusScene,a:Point,b:Point,margin=0) {
  let kept=[[0,1]];
  for (const road of nearMotorRoad(scene,[a,b],margin)) {
    let enter=0,leave=1;
    for (let i=0;i<road.outline.length;i++) {
      const p=road.outline[i], q=road.outline[(i+1)%road.outline.length];
      const dx=q[0]-p[0],dy=q[1]-p[1],pad=margin*Math.hypot(dx,dy);
      const h=dx*(a[1]-p[1])-dy*(a[0]-p[0])+pad;
      const delta=dx*(b[1]-a[1])-dy*(b[0]-a[0]);
      if (Math.abs(delta)<1e-9) { if (h<0) leave=-1; }
      else if (delta>0) enter=Math.max(enter,-h/delta);
      else leave=Math.min(leave,-h/delta);
      if (enter>=leave) break;
    }
    if (enter<leave) kept=kept.flatMap(([lo,hi])=>
      [[lo,Math.min(hi,enter)],[Math.max(lo,leave),hi]].filter(([l,r])=>r-l>1e-6));
    if (!kept.length) break;
  }
  return kept;
}
