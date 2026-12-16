import {boxRing, modelScale, volumePolygons} from './architecture.ts';
import { gateForBuilding, groundHeight, insideRing, travelKey, type CampusScene, type Point, type Polygon } from './scene.ts';
import {createSiteElevation, shoreRailings, stairPlan, walkwaySections} from './site.ts';
import {canPlaceVehicle, type TravelMode} from './movement.ts';
import {perimeterFenceSegments} from './perimeter.ts';

const inside = (point: Point, [outer, ...holes]: Polygon) =>
  insideRing(point, outer) && !holes.some((hole) => insideRing(point, hole));

export function travelTargets(scene: CampusScene) {
  const buildings = new Set(scene.buildings.filter((b) => b.campus && b.status !== 'demolished' && !b.duplicateOf && !b.partOf).map(({id}) => id));
  return new Set([
    ...Array.from(buildings).filter((id) => !gateForBuilding(scene,id)).map((buildingId) => travelKey({buildingId})),
    ...(scene.landmarks ?? []).filter((place) => place.point && (!place.buildingId || buildings.has(place.buildingId)))
      .map(({id}) => travelKey({landmarkId:id})),
  ]);
}

export interface WalkableVestibule {
  buildingId: string;
  floor: Point[];
  door: Point[];
}

export function createWalkable(scene: CampusScene, vestibules: WalkableVestibule[] = [], includeExterior = false) {
  const passagesByBuilding = new Map<string,Point[][]>();
  for (const {buildingId,floor} of vestibules) {
    passagesByBuilding.set(buildingId,[...(passagesByBuilding.get(buildingId) ?? []),floor]);
  }
  const barriers = [...scene.buildings.filter(({status,duplicateOf}) => status !== 'demolished' && !duplicateOf),
    ...scene.land.filter((land) => ['water', 'coast'].includes(land.kind))]
    .map((feature) => {
      const {polygons} = feature;
      const passages = 'campus' in feature
        ? [...(feature.model?.passages ?? []),...(passagesByBuilding.get(feature.id) ?? [])] : [];
      const water = 'kind' in feature && feature.kind === 'water';
      const supports = 'campus' in feature
        ? (feature.model?.volumes ?? []).filter(({blocksPassage}) => blocksPassage)
          .flatMap(volume => volumePolygons(feature,volume).map(polygon=>({
            polygon, top:feature.base+volume.top*modelScale(feature),
            bottom:volume.bottom ? feature.base+volume.bottom*modelScale(feature) : -Infinity,
          })))
        : [];
      const outer = [...polygons,...supports.map(s=>s.polygon)].flatMap(polygon => polygon[0]);
      const x = outer.map(([value]) => value), y = outer.map(([, value]) => value);
      return {polygons,passages,supports,water,bounds:[Math.min(...x),Math.min(...y),Math.max(...x),Math.max(...y)]};
    });
  const perimeter = perimeterFenceSegments(scene);
  const guards: (readonly [Point,Point,number?,number?])[] = [...perimeter,
    ...(scene.site?.railings ?? []).flatMap(({points,floor,floors,endFloor,courtScreen}) =>
      points.slice(1).map((b,i) => [points[i],b,courtScreen ? undefined : floors?.[i] ?? floor,
        courtScreen ? undefined : floors?.[i+1] ?? (i===points.length-2 ? endFloor : undefined) ?? floor] as const))];
  for (const {outline,cut} of scene.site?.terraces ?? []) {
    for (const i of cut?.retainedEdges ?? []) guards.push([outline[i],outline[(i+1)%outline.length]]);
  }
  for (const curb of scene.streets?.curbs ?? []) {
    if (curb.masonry) guards.push(...curb.points.slice(1).map((p,i) => [curb.points[i],p] as const));
  }
  for (const rail of shoreRailings(scene)) rail.points.slice(1).forEach((b,i)=>
    guards.push([rail.points[i],b,rail.floors[i],rail.floors[i+1]]));
  for (const path of scene.site?.walkways ?? []) {
    if (!path.bankRise) continue;
    walkwaySections(path).forEach(([a,b],i)=>{
      if (Math.min(path.bankRise![i],path.bankRise![i+1])>.4) guards.push([[a[0],a[1]],[b[0],b[1]]]);
    });
  }
  for (const stairs of scene.site?.stairs ?? []) {
    if (!stairs.handrail) continue;
    const plan = stairPlan(stairs);
    for (const side of [-.5,.5]) guards.push([plan.point(0,side),plan.point(1,side),
      stairs.open ? stairs.bottom : undefined, stairs.open ? stairs.top : undefined]);
  }
  const decks = (scene.site?.terraces ?? []).filter(terrace => terrace.overWater);
  const plinths = (scene.fixtures ?? []).filter(({kind}) => kind === 'motto' || kind === 'hang' || kind === 'stone-bollard' || kind === 'notice-case' || kind === 'timber-hut' || kind === 'stand-bench' || kind === 'louvered-screen')
    .map(({at,width,depth,bearing,kind}) => {
      const scale=kind==='timber-hut' ? 1 : 1.06;
      return boxRing([...at,width*scale,depth*scale,bearing]);
    });
  for (const {kind,at:[x,y],width,depth,bearing=0} of scene.fixtures ?? []) {
    if (kind==='stand-canopy') {
      const a=bearing*Math.PI/180;
      const obstruction=(u:number,v:number,w:number,d:number)=>boxRing([
        x+u*Math.cos(a)-v*Math.sin(a),y+u*Math.sin(a)+v*Math.cos(a),w,d,bearing,
      ]);
      // The rear screen is continuous. Leave the front bays open between posts.
      plinths.push(obstruction(0,depth*.4775,width+.36,depth*.045+.36));
      for (let i=0;i<=3;i++) plinths.push(obstruction(width*(i/3-.5),-depth/2+.12,.51,.51));
    }
    if (kind==='sit-up-bench' || kind==='parallel-bars') {
      plinths.push(boxRing([x,y,width+.32,depth+.32,bearing]));
    }
    if (kind==='drying-rack' || kind==='fitness-bars') {
      const a=bearing*Math.PI/180;
      for (const u of kind==='fitness-bars' ? [-.5,0,.5] : [-.5,.5]) {
        plinths.push(boxRing([x+u*width*Math.cos(a),y+u*width*Math.sin(a),.51,.51,bearing]));
      }
    }
  }
  const siteHeight=createSiteElevation(scene);
  const raisedBeds=(scene.streets?.planters ?? []).filter(bed=>bed.height>.2);
  const inRaisedBed=([x,y]:Point,feet?:number) => raisedBeds.some(({at,radius,square,base,height}) => {
    const dx=Math.abs(x-at[0]), dy=Math.abs(y-at[1]);
    if ((square ? Math.max(dx,dy) : Math.hypot(dx,dy)) > radius+.21) return false;
    const ground=groundHeight(scene.terrain,x,y);
    const level=feet ?? siteHeight([x,y]) ?? ground+.96;
    return level < ground+base+height && level+1.65 > ground+base;
  });
  const onGuard = (point: Point, floor?:number) => guards.some(([[ax,ay],[bx,by],bottom,top]) => {
    const [x,y]=point;
    const dx = bx - ax, dy = by - ay;
    const along = Math.max(0,Math.min(1,((x-ax)*dx + (y-ay)*dy)/(dx*dx + dy*dy || 1)));
    if (Math.hypot(x-ax-dx*along,y-ay-dy*along) >= .33) return false;
    if (bottom===undefined || top===undefined) return true;
    const railFoot=bottom+(top-bottom)*along;
    const feet=floor ?? siteHeight(point) ?? groundHeight(scene.terrain,x,y)+.96;
    return feet<railFoot+1.2 && feet+1.65>railFoot;
  });

  const [west,south,east,north] = scene.terrain.bounds;
  const allowedArea = includeExterior && perimeter.length
    ? ([x,y]:Point) => x>=west && x<=east && y>=south && y<=north
    : (point:Point) => insideRing(point,scene.boundary);
  const atHeight = (point: Point, floor?:number) => allowedArea(point) &&
    !onGuard(point,floor) && !inRaisedBed(point,floor) &&
    !plinths.some((ring) => insideRing(point,ring)) &&
    !vestibules.some(({door})=>insideRing(point,door)) &&
    !barriers.some(({ bounds: [west, south, east, north], polygons, passages, supports, water }) =>
      point[0] >= west && point[0] <= east && point[1] >= south && point[1] <= north &&
      (supports.some(({polygon,bottom,top}) => {
        if (!inside(point,polygon)) return false;
        const feet=floor ?? siteHeight(point) ?? groundHeight(scene.terrain,...point)+.96;
        return feet<top && feet+1.65>bottom;
      }) ||
       polygons.some((polygon) => inside(point, polygon)) && !passages.some((ring) => insideRing(point,ring))) &&
      !(water && decks.some(({outline}) => insideRing(point,outline))));
  return Object.assign((point:Point)=>atHeight(point),{atHeight});
}

type WalkElevation = (point:Point, previousHeight?:number)=>number;
type Walkable = ((point:Point)=>boolean) & {atHeight?:(point:Point,height:number)=>boolean};

export function moveHeight(before:Point, after:Point, travel:TravelMode, yaw:number,
  walkable:Walkable, elevation:WalkElevation, fromHeight?:number) {
  const dx = after[0]-before[0], dy = after[1]-before[1];
  // Sample at intervals smaller than the collision margin so both clients and
  // the room server reject a move that crosses a fence between two positions.
  const samples = Math.max(1,Math.ceil(Math.hypot(dx,dy)/.35));
  const permits=walkable.atHeight ?? walkable;
  let previousHeight = elevation(before,fromHeight);
  for (let step=1;step<=samples;step++) {
    const t = step/samples;
    const point:Point = [before[0]+dx*t,before[1]+dy*t];
    const nextHeight = elevation(point,previousHeight);
    if (!permits(point,nextHeight)) return undefined;
    if (Math.abs(nextHeight-previousHeight)>.95 ||
        (travel!=='walk' && !canPlaceVehicle(travel,point,yaw,p=>permits(p,nextHeight),p=>elevation(p,nextHeight)))) return undefined;
    previousHeight = nextHeight;
  }
  return previousHeight;
}

export function canMoveBetween(before:Point, after:Point, travel:TravelMode, yaw:number,
  walkable:(point:Point)=>boolean, elevation:WalkElevation) {
  return moveHeight(before,after,travel,yaw,walkable,elevation)!==undefined;
}

// Keep the lower passage when a bridge overlaps it. Teleports without a
// previous floor land on the lower level, walking follows the nearest deck.
export interface WalkSurface {
  kind: 'terrain' | 'paving' | 'site' | 'step' | 'deck';
  height: number;
  buildingId?: string;
}

export function createSurfaceQuery(scene: CampusScene) {
  const siteHeight = createSiteElevation(scene);
  const paths = (scene.streets?.surfaces ?? []).filter(surface => surface.walkable)
    .sort((a,b) => b.rise-a.rise);
  const steps = scene.buildings.flatMap((building) => building.status === 'demolished' || building.duplicateOf ? []
    : (building.model?.volumes ?? []).filter((volume) => volume.walkableTop)
      .map((volume) => ({
        polygons:Array.isArray(volume.walkableTop) ? [[volume.walkableTop]] : volumePolygons(building,volume),
        buildingId:building.id,
        height:building.base+volume.top*modelScale(building),
        deck:volume.elevatedDeck,
      })));
  return (point:Point):WalkSurface[] => {
    const site = siteHeight(point);
    const path = site === undefined ? paths.find(({outline})=>insideRing(point,outline)) : undefined;
    let floor:WalkSurface = {
      kind: site !== undefined ? 'site' : path ? 'paving' : 'terrain',
      height: site ?? groundHeight(scene.terrain,...point) + (path?.rise ?? .96),
    };
    const decks:WalkSurface[] = [];
    for (const step of steps) {
      if (step.height<=floor.height || !step.polygons.some(polygon=>inside(point,polygon))) continue;
      const {height, buildingId} = step;
      if (step.deck) decks.push({kind:'deck',height,buildingId});
      else floor = {kind:'step',height,buildingId};
    }
    // Adjacent slabs can share a landing. Ignore sub-millimetre rounding
    // differences when a model height is reconstructed from base + offset.
    const layers=[floor];
    for (const deck of decks) {
      if (deck.height>floor.height && layers.every(layer=>Math.abs(layer.height-deck.height)>.001)) layers.push(deck);
    }
    return layers;
  };
}

export function createWalkElevation(scene: CampusScene) {
  const surfaces = createSurfaceQuery(scene);
  return (point: Point, previousHeight?:number) => {
    const layers = surfaces(point);
    let height = layers[0].height;
    if (previousHeight !== undefined) {
      for (let i=1;i<layers.length;i++) {
        const next = layers[i].height;
        if (Math.abs(next-previousHeight)<Math.abs(height-previousHeight)) height=next;
      }
    }
    return height;
  };
}
