import {groundHeight, insideRing, type CampusScene, type Point, type Terrain} from './scene.ts';
import {bounds, pathJoins, roadsideIntervals, roadRise, sectionsOf, walkRise} from './roads.ts';
import {boxRing,type SportGround} from './architecture.ts';

export const pathRise = .905;
export const courtyardId = 'osm:way/970258577';
export const courtyardRise = .915;
const soilRise = .89;
const grades = new WeakMap<CampusScene,Terrain>();

// The DEM is the construction datum. Fill to just below the roadbed, except
// where a surveyed lower finish, waterline or structure needs the space.
// Constrain grid nodes, then use the same diagonal in the mesh and the walker.
export function finishedGround(scene:CampusScene):Terrain {
  const cached=grades.get(scene);
  if (cached) return cached;
  const source=scene.terrain;
  const [west,south,east,north]=source.bounds, [cols,rows]=source.size;
  const dx=(east-west)/(cols-1), dy=(north-south)/(rows-1);
  const heights=source.heights.map((h,i)=>h+(insideRing([west+i%cols*dx,north-Math.floor(i/cols)*dy],scene.boundary) ? soilRise : 0));
  const limit=(points:Point[],cap:number,relative=false,pad=0)=>{
    const b=bounds(points);
    const left=Math.max(0,Math.floor((b.west-pad-west)/dx)),right=Math.min(cols-1,Math.ceil((b.east+pad-west)/dx));
    const top=Math.max(0,Math.floor((north-b.north-pad)/dy)),bottom=Math.min(rows-1,Math.ceil((north-b.south+pad)/dy));
    for(let i=top;i<=bottom;i++) for(let j=left;j<=right;j++) {
      const k=i*cols+j,h=source.heights[k];
      heights[k]=Math.min(heights[k],Math.max(h,(relative ? h : 0)+cap-.04));
    }
  };
  for(const land of scene.land) {
    if(land.kind==='water' || land.channelDepth) {
      for(const [ring] of land.polygons) limit(ring,0,true);
    } else if(land.kind==='pitch' && !scene.sportSurfaceLandIds?.includes(land.id)) {
      for(const [ring] of land.polygons) limit(ring,.67,true);
    }
  }
  for(const surface of scene.streets?.surfaces ?? []) {
    if(surface.rise<soilRise+.04) limit(surface.outline,surface.rise,true);
  }
  for(const t of scene.site?.terraces ?? []) {
    if(!t.cut && !t.slab) limit(t.outline,t.height);
  }
  // Width is perpendicular to travel. Isotropic padding on a broad flight
  // would excavate a whole court in front of the bottom step.
  const ends=(a:Point,b:Point,width:number):Point[]=>{
    const scale=width/(2*Math.hypot(b[0]-a[0],b[1]-a[1]));
    const u=(b[1]-a[1])*scale,v=(a[0]-b[0])*scale;
    return [[a[0]+u,a[1]+v],[a[0]-u,a[1]-v],[b[0]-u,b[1]-v],[b[0]+u,b[1]+v]];
  };
  for(const s of scene.site?.stairs ?? []) {
    if(s.open) continue;
    if(s.lowerEdge) {
      limit(s.lowerEdge,s.bottom);
      continue;
    }
    // Cap each strip at its tread. Extending the lowest elevation to the
    // top landing would create a trench beside long flights on hillsides.
    const at=(t:number):Point=>[s.lower[0]+(s.upper[0]-s.lower[0])*t,s.lower[1]+(s.upper[1]-s.lower[1])*t];
    for(let i=0;i<s.steps;i++) {
      limit(ends(at(i/s.steps),at((i+1)/s.steps),s.width),s.bottom+(s.top-s.bottom)*i/s.steps);
    }
  }
  for(const r of scene.site?.ramps ?? []) limit(ends(r.from,r.to,r.width),Math.min(r.startHeight,r.endHeight));
  for(const p of scene.site?.walkways ?? []) for(let i=1;i<p.points.length;i++) {
    const [x,y,h]=p.points[i-1], [u,v,k]=p.points[i];
    limit([[x,y],[u,v]],Math.min(h,k),false,p.width/2);
  }
  const terrain={...source,heights};
  grades.set(scene,terrain);
  return terrain;
}

// Rendering and navigation use the same stadium oval, including both turns.
export function courtSurface(ground:SportGround) {
  const [x,y,w,h,angle=0]=ground.plan;
  const apron=ground.tone==='rust' ? .97 : ground.tone==='blue' ? .96 : .93;
  const rise=ground.kind==='surface' && !ground.marked ? apron : ground.kind==='track' ? .98 : 1.015;
  if(ground.kind!=='track' && ground.shape!=='oval') return {rise,outline:boxRing(ground.plan).slice(0,-1)};
  const theta=angle*Math.PI/180,cos=Math.cos(theta),sin=Math.sin(theta);
  const outline=Array.from({length:34},(_,i):Point=>{
    const a=(i%17)*Math.PI/16+(i<17 ? 0 : Math.PI);
    const u=Math.cos(a)*w/2,v=Math.sin(a)*w/2+(i<17 ? 1 : -1)*(h-w)/2;
    return [x+u*cos-v*sin,y+u*sin+v*cos];
  });
  return {rise,outline};
}

type Finish = {
  outline:Point[];
  rise:number;
  driveway?:boolean;
  kind:'road'|'walk'|'apron'|'surface'|'lawn'|'path'|'court';
};
const layers = new WeakMap<CampusScene,ReturnType<typeof buildFinishes>>();

function buildFinishes(scene:CampusScene) {
  const cells=new Map<string,Finish[]>();
  function add(outline:Point[],rise:number,kind:Finish['kind'],driveway=false) {
    const b=bounds(outline),patch={outline,rise,kind,driveway};
    for(let x=Math.floor(b.west/24);x<=Math.floor(b.east/24);x++) {
      for(let y=Math.floor(b.south/24);y<=Math.floor(b.north/24);y++) {
        const key=x+','+y;
        if(!cells.has(key)) cells.set(key,[]);
        cells.get(key)!.push(patch);
      }
    }
  }
  const courtyard=scene.roads.find(r=>r.id===courtyardId);
  const paved=courtyard && scene.groundDetails?.some(d=>d.kind==='paving' && courtyard.points.every(p=>insideRing(p,d.points)));
  for(const s of sectionsOf(scene)) {
    if(s.road===courtyardId && paved) continue;
    const motor=s.width>=4;
    add(s.roadbed,roadRise,motor?'road':'path');
    const h=s.width/2;
    add(s.band(h+s.sidewalk,h),walkRise(s,1),motor?'walk':'path');
    add(s.band(-h,-h-s.sidewalk),walkRise(s,-1),motor?'walk':'path');
  }
  if(courtyard && !paved) add(courtyard.points,courtyardRise,'surface');
  for(const s of scene.streets?.surfaces ?? []) {
    add(s.outline,s.rise,s.material==='asphalt' ? 'apron' :
      ['planting','turf','dormant','mulch','ornamental-grass'].includes(s.material) ? 'lawn' : 'surface',s.driveway);
  }
  // Low edging around beds and forecourts is a tread, just like a raised
  // footway. Tall masonry uses the navigation guards instead.
  for(const curb of scene.streets?.curbs ?? []) {
    const {points,width,base,height,masonry,taper}=curb;
    if(masonry || height>=.3 || taper) continue;
    for(let i=1;i<points.length;i++) {
      const a=points[i-1],b=points[i],dx=b[0]-a[0],dy=b[1]-a[1];
      const length=Math.hypot(dx,dy);
      if(length<.001) continue;
      for(const [l,r] of roadsideIntervals(scene,a,b,width/2)) {
        const t=(l+r)/2;
        add(boxRing([a[0]+dx*t,a[1]+dy*t,length*(r-l),width,Math.atan2(dy,dx)*180/Math.PI]),
          base+height,'surface');
      }
    }
  }
  for(const d of scene.groundDetails ?? []) {
    if(d.kind==='paving') add(d.points,d.rise ?? 1,'surface');
    if(d.kind!=='path' && d.kind!=='plaza' && d.kind!=='garden-path' && d.kind!=='courtyard-tiles'
      && d.kind!=='three-color-walk' && d.kind!=='brick-inlay' && d.kind!=='flagstones') continue;
    const joins=pathJoins(d.points);
    const edge=(i:number,side:number):Point=>[d.points[i][0]+joins[i][0]*side*d.width/2,d.points[i][1]+joins[i][1]*side*d.width/2];
    for(let i=1;i<d.points.length;i++) add([edge(i-1,-1),edge(i,-1),edge(i,1),edge(i-1,1)],'rise' in d ? d.rise : pathRise,'path');
  }
  for(const s of scene.sportsGrounds ?? []) {
    if(s.buildingId) continue;
    const {outline,rise}=courtSurface(s);
    // The boundary line is painted ten centimetres beyond a rectangular court.
    const [x,y,w,h,angle]=s.plan;
    add(outline.length===4 ? boxRing([x,y,w+.2,h+.2,angle]) : outline,rise,'court');
  }
  for(const l of scene.land) if(l.kind==='pitch' && !scene.sportSurfaceLandIds?.includes(l.id)) {
    for(const [ring] of l.polygons) add(ring,.67,'court');
  }
  const soil=finishedGround(scene);
  // Motor roads cut pedestrian finishes. A driveway mouth may replace both
  // with an asphalt apron. Elsewhere the upper exposed finish takes priority.
  function at(point:Point) {
    let road:Finish|undefined,apron:Finish|undefined,other:Finish|undefined;
    const list=cells.get(Math.floor(point[0]/24)+','+Math.floor(point[1]/24));
    if(list) for(const f of list) {
      if(!insideRing(point,f.outline)) continue;
      if(f.kind==='road' || f.kind==='walk') {
        if(!road || road.kind==='walk') road=f;
      } else if(f.kind==='apron') {
        if(!apron || apron.rise<f.rise) apron=f;
      } else if(!other || other.rise<f.rise) other=f;
    }
    const top=road ?? other;
    return apron && (!top || top.rise<apron.rise || top.kind==='walk' && apron.driveway) ? apron : top;
  }
  function height(point:Point,finish=at(point)) {
    return finish ? groundHeight(scene.terrain,...point)+finish.rise : groundHeight(soil,...point);
  }
  return {at,height};
}

export function groundFinishes(scene:CampusScene) {
  let value=layers.get(scene);
  if(!value) {value=buildFinishes(scene);layers.set(scene,value);}
  return value;
}
