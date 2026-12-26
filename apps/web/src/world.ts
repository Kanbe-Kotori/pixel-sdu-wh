import {vegetationMask,patchAt} from './vegetation';
import {climate,type Season, type SeasonChange} from './environment/seasons';
import {installSky} from './environment/sky';
import {createPrecipitation} from './environment/precipitation';
import {facadeMaterial} from './environment/architecture';
import {lakeMaterial} from './environment/lake';
import * as THREE from 'three';
import { createParkedVehicles } from './parked-vehicles';
import {isEvergreen,treeGeometry, type TreeForm} from './trees';
import {
  groundHeight, insideRing, type Building, type CampusScene, type Point, type Polygon,
} from '../../../packages/contracts/scene';

import {MeshBuilder, closeTo, color, interpolate, tileKey, triangulate, vertex, type Vertex} from './mesh';
import {drawArchitecture} from './architecture';
import {createFixtures} from './fixtures';
import {boxRing, parkingBayCount, volumePolygons} from '../../../packages/contracts/architecture';
import {createEntranceMesh} from './entrance-mesh';
import type {BuildingEntrance} from '../../../packages/contracts/entrances';
import {drawSportsGrounds} from './sports';
import {createSiteMesh} from './site';
import {createFlowerBeds} from './flower-beds';
import {createSwanHouse} from './swan-house';
import {createGrass} from './grass';
import {createSwans} from './swans';
import {createSiteElevation,recessedSections} from '../../../packages/contracts/site';
import {stroke} from './ground-painter';
import {bounds,channelMasks,outside,siteGroundPainter} from './site-paving';
import {drawChannel} from './channels';
import {createRoads} from './roads';
import {pedestrianPaint,roadWidth} from './road-layout';
import {createStreetDetails} from './street-details';
import {drawPathFinish} from './path-finishes';
import {shadeGround, type Canopy} from './ground-shadows';

import {courtyardId as courtyardRoadId, courtyardRise, finishedGround, groundFinishes, pathRise} from '../../../packages/contracts/ground';
const trackId = 'osm:way/110498057';
const soccerId = 'osm:way/970258572';

function hasPavedCourtyard(scene: CampusScene, outline: Point[]) {
  return scene.groundDetails?.some((detail) =>
    detail.kind === 'paving' && outline.every((point) => insideRing(point,detail.points)));
}

function groundCoverAt(cover: NonNullable<CampusScene['groundCover']>, x: number, y: number) {
  const [west, south, east, north] = cover.bounds;
  const [columns, rows] = cover.size;
  return [
    THREE.MathUtils.clamp((x - west) / (east - west) * columns - .5, 0, columns - 1),
    THREE.MathUtils.clamp((north - y) / (north - south) * rows - .5, 0, rows - 1),
  ];
}

function createTerrain(scene: CampusScene) {
  const mesh = new MeshBuilder();
  const grade = finishedGround(scene);
  const [columns, rows] = grade.size;
  const [west, south, east, north] = scene.terrain.bounds;
  const ground = color(0xb1aea3);
  const cover = scene.groundCover;
  const channels=channelMasks(scene);
  const dx = (east - west) / (columns - 1), dy = (north - south) / (rows - 1);
  const points: Vertex[] = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      points.push(vertex([west + dx*x,north - dy*y],grade.heights[y*columns+x]));
    }
  }
  for (let y = 0; y < rows - 1; y++) {
    for (let x = 0; x < columns - 1; x++) {
      const a = y * columns + x, b = a + 1, d = a + columns, c = d + 1;
      const cellWest=points[a][0], cellEast=points[c][0], cellSouth=-points[c][2], cellNorth=-points[a][2];
      const cuts=channels.filter(({box})=>box.east>cellWest && box.west<cellEast && box.north>cellSouth && box.south<cellNorth);
      if (!cuts.length) {
        mesh.quad(points[a],points[b],points[c],points[d],ground);
        continue;
      }
      for (const indices of [[a,b,c],[a,c,d]]) {
        let faces=[indices.map((i):Point=>[points[i][0],-points[i][2]])];
        for (const cut of cuts) faces=faces.flatMap(face=>outside(face,cut.points));
        for (const face of faces) {
          const v=face.map(p=>vertex(p,groundHeight(grade,...p)));
          for (let i=2;i<v.length;i++) mesh.triangle(v[0],v[i-1],v[i],ground);
        }
      }
    }
  }
  if (!cover) return mesh.chunked();
  const {mask,width,height}=vegetationMask(cover);
  const texture=new THREE.DataTexture(mask,width,height,THREE.RedFormat);
  texture.magFilter=texture.minFilter=THREE.LinearFilter;
  texture.unpackAlignment=1;
  texture.needsUpdate=true;
  const material=new THREE.MeshBasicMaterial({map:texture,side:THREE.DoubleSide});
  material.name='land-cover';
  const tiles = mesh.chunked(material);
  const [left,bottom,right,top] = cover.bounds;
  for (const tile of tiles.children) {
    const geometry = (tile as THREE.Mesh).geometry;
    const pos = geometry.getAttribute('position');
    const uv = new Float32Array(pos.count*2);
    for(let i=0;i<pos.count;i++) {
      uv[2*i] = (pos.getX(i)-left)/(right-left);
      uv[2*i+1] = (top+pos.getZ(i))/(top-bottom);
    }
    geometry.setAttribute('uv',new THREE.BufferAttribute(uv,2));
  }
  return tiles;
}

function createSurfaces(scene: CampusScene, seasonal:SeasonChange[]) {
  const mesh = new MeshBuilder();
  const lakes = new MeshBuilder();
  const paint = siteGroundPainter(mesh, scene);
  const pedestrian = pedestrianPaint(scene,paint);
  const level = (point: Point, extra: number) => vertex(point, groundHeight(scene.terrain, ...point) + extra);
  function triangle(a: Point, b: Point, c: Point, tint: THREE.Color, raise: number, depth: number, maxEdge = 34) {
    if (depth && Math.max(closeTo(a, b), closeTo(b, c), closeTo(c, a)) > maxEdge) {
      const ab = interpolate(a, b, 0.5), bc = interpolate(b, c, 0.5), ca = interpolate(c, a, 0.5);
      triangle(a, ab, ca, tint, raise, depth - 1,maxEdge);
      triangle(ab, b, bc, tint, raise, depth - 1,maxEdge);
      triangle(ca, bc, c, tint, raise, depth - 1,maxEdge);
      triangle(ab, bc, ca, tint, raise, depth - 1,maxEdge);
    } else {
      mesh.triangle(level(a, raise), level(b, raise), level(c, raise), tint);
    }
  }
  const palette = { water: 0x619699, green: 0x98ae75, wood: 0x7e9467, pitch: 0x6e985e, coast: 0x7ba8a9, sand: 0xdccda7 };
  const elevation = { water: 0.84, green: 0.4, wood: 0.5, pitch: 0.67, coast: 1.1, sand: 0.92 };
  const soccer = scene.land.find((feature) => feature.id === soccerId)?.polygons[0][0];
  const replaced = new Set(scene.sportSurfaceLandIds);
  for (const land of scene.land) {
    if (replaced.has(land.id)) continue;
    if (land.channelDepth) {
      drawChannel(mesh,scene.terrain,land);
      continue;
    }
    // OSM park boundaries describe a place, often including paved paths and plazas.
    if (scene.groundCover && (land.kind === 'green' || land.kind === 'wood')) continue;
    const waterLevel = scene.waterLevels?.[land.id];
    if (waterLevel !== undefined) {
      for (const polygon of land.polygons) {
        for (const [a,b,c] of triangulate(polygon)) {
          lakes.triangle(vertex(a,waterLevel),vertex(b,waterLevel),vertex(c,waterLevel),color(0x70979a));
        }
      }
      continue;
    }
    const track = land.id === trackId;
    const tint = color(track && !scene.sportsGrounds ? 0xa86a52 : palette[land.kind]);
    const raise = track ? 0.56 : elevation[land.kind];
    for (const polygon of land.polygons) {
      const shape = track && soccer?.every((point) => insideRing(point, polygon[0])) ? [...polygon, soccer] : polygon;
      for (const face of triangulate(shape)) {
        if (land.kind === 'coast' || land.kind === 'sand' || land.kind === 'water') triangle(...face,tint,raise,5);
        else paint([...face],raise,tint);
      }
    }
  }
  const courtyard = scene.roads.find((road) => road.id === courtyardRoadId);
  if (courtyard && !hasPavedCourtyard(scene,courtyard.points)) {
    for (const face of triangulate([courtyard.points])) paint([...face],courtyardRise,color(0xdac8a7));
  }
  for (const detail of scene.groundDetails ?? []) {
    if (detail.kind !== 'paving') continue;
    const ring = [...detail.points,detail.points[0]];
    const tint = new THREE.Color(detail.tint);
    const rise = detail.rise ?? 1;
    const hedge = detail.hedgeHeight ?? 0;
    if (!hedge) {
      for (const face of triangulate([ring])) pedestrian([...face], rise, tint);
      continue;
    }
    const center = detail.points.reduce(([x,y],[u,v]) =>
      [x+u/detail.points.length,y+v/detail.points.length] as Point, [0,0] as Point);
    const crown = ring.map(point => interpolate(point,center,.09));
    for (const face of triangulate([crown])) pedestrian([...face], rise + hedge, tint.clone().multiplyScalar(1.16));
    for (let i = 1; i < ring.length; i++) {
      const a = ring[i-1], b = ring[i], c = crown[i], d = crown[i-1];
      const length = closeTo(a,b);
      const sides = Math.max(1,Math.ceil(length/1.7));
      for (let j=0;j<sides;j++) {
        const u=j/sides, v=(j+1)/sides;
        mesh.quad(level(interpolate(a,b,u),rise),level(interpolate(a,b,v),rise),
          level(interpolate(d,c,v),rise+hedge),level(interpolate(d,c,u),rise+hedge),tint.clone().multiplyScalar(i%2 ? .82 : .94));
      }
    }
  }
  const group = mesh.chunked();
  if (lakes.count) {
    // The surveyed waterline overrides the coarse DEM between shoreline samples.
    // Draw after bare terrain and before every deck, planting bed and railing.
    const water = lakes.mesh(lakeMaterial(seasonal));
    water.name='lake';
    water.renderOrder = -1;
    group.add(water);
  }
  return group;
}

function groundStripe(mesh: MeshBuilder, scene: CampusScene, a: Point, b: Point, width: number, rise: number, tint: THREE.Color) {
  if (closeTo(a,b)>.02) siteGroundPainter(mesh,scene)(stroke(a,b,width),rise,tint);
}

function createGroundDetails(scene: CampusScene) {
  const mesh = new MeshBuilder();
  const pedestrian=pedestrianPaint(scene,siteGroundPainter(mesh,scene));
  drawSportsGrounds(mesh,scene);
  const stripe = color(0xead9a9);
  const track = !scene.sportsGrounds && scene.land.find((feature) => feature.id === trackId)?.polygons[0][0];
  if (track) {
    const centroid: Point = [
      track.reduce((sum, point) => sum + point[0], 0) / track.length,
      track.reduce((sum, point) => sum + point[1], 0) / track.length,
    ];
    for (const radius of [0.91, 0.95, 0.986]) {
      const line = track.map((point) => interpolate(centroid, point, radius));
      for (let i = 1; i < line.length; i++) groundStripe(mesh, scene, line[i - 1], line[i], 0.5, 0.92, stripe);
    }
  }
  const pitch = !scene.sportsGrounds && scene.land.find((feature) => feature.id === soccerId)?.polygons[0][0];
  if (pitch) {
    const x = pitch.map((point) => point[0]), y = pitch.map((point) => point[1]);
    const [west, east] = [Math.min(...x) + 6, Math.max(...x) - 6];
    const [south, north] = [Math.min(...y) + 9, Math.max(...y) - 9];
    const mid = (south + north) / 2;
    const ring: Point[] = [[west, south], [east, south], [east, north], [west, north], [west, south]];
    for (let i = 1; i < ring.length; i++) groundStripe(mesh, scene, ring[i - 1], ring[i], 0.65, 1, stripe);
    groundStripe(mesh, scene, [west, mid], [east, mid], 0.65, 1, stripe);
    const center: Point = [(west + east) / 2, mid];
    const circle: Point[] = Array.from({ length: 21 }, (_, i) => [
      center[0] + 9 * Math.cos(i * Math.PI / 10), center[1] + 9 * Math.sin(i * Math.PI / 10),
    ]);
    for (let i = 1; i < circle.length; i++) groundStripe(mesh, scene, circle[i - 1], circle[i], 0.6, 1, stripe);
  }
  for (const detail of scene.groundDetails ?? []) {
    if(detail.kind==='paver-medallion') {
      // Alternating radial pavers on the dorm 24 forecourt.
      const [x,y]=detail.points[0],radius=detail.width/2;
      const palette=[0xbe986a,0x969692,0xaaa69f,0x777e81,0xa8a39a,0xbbada2,0x9c6556,0xb9b1a6,0x898884,0x879fa0,0xbdb6aa,0xa5a09e].map(color);
      const bands=Math.ceil(radius/.29);
      for(let band=0;band<bands;band++) {
        const count=Math.min(48,6*(band+1));
        const corner=(k:number,j:number):Point=>[
          x+Math.cos((k+band*.37)*2*Math.PI/count)*radius*j/bands,
          y+Math.sin((k+band*.37)*2*Math.PI/count)*radius*j/bands,
        ];
        for(let k=0;k<count;k++) {
          const tile=[corner(k,band+1),corner(k+1,band+1),corner(k+1,band)];
          if(band) tile.push(corner(k,band));
          pedestrian(tile,detail.rise+band*.00012,palette[band%palette.length].clone().multiplyScalar(k%3===1 ? .89 : 1));
        }
      }
      continue;
    }
    if (detail.kind === 'paving' || drawPathFinish(mesh,scene.terrain,detail,pedestrian)) continue;
    const {kind,points,width} = detail;
    for (let i = 1; i < points.length; i++) {
      const a = points[i-1], b = points[i];
      if (kind === 'path' || kind === 'plaza') {
        if (closeTo(a,b)>.01) pedestrian(stroke(a,b,width),pathRise,color(kind === 'path' ? 0xcabb9a : 0xcac1a9));
        continue;
      }
      const length = closeTo(a,b);
      if (!length) continue;
      const normal: Point = [(b[1]-a[1])/length,(a[0]-b[0])/length];
      const side = ([x,y]: Point,offset: number): Point => [x+normal[0]*offset,y+normal[1]*offset];
      if (kind === 'parking') {
        if (detail.unmarkedCycles) continue;
        const painted = detail.tint ? new THREE.Color(detail.tint) : color(0xeae6d9);
        const rise = detail.rise ?? 1.20;
        const floor = detail.floor;
        const slots = parkingBayCount(length,detail.parallel);
        if (!slots) continue;
        const stripe = (from: Point,to: Point) => {
          if (floor === undefined) groundStripe(mesh,scene,from,to,.13,rise,painted);
          else {
            const [a,b,c,d] = stroke(from,to,.13).map(point => vertex(point,floor+.016));
            mesh.quad(a,b,c,d,painted);
          }
        };
        stripe(a,b);
        if (detail.parallel) stripe(side(a,width),side(b,width));
        for (let j = 0; j <= slots; j++) {
          const start = interpolate(a,b,j/slots);
          stripe(start,side(start,width));
        }
        continue;
      }
      const steps = Math.max(3, Math.round(length/0.55));
      const edge = (point: Point, sign: number, rise: number) => {
        const corner = side(point,sign*width/2);
        return vertex(corner,groundHeight(scene.terrain,...corner)+rise);
      };
      for (let j = 0; j < steps; j++) {
        const start = interpolate(a,b,j/steps), end = interpolate(a,b,(j+1)/steps);
        const rise = 0.18 + 0.95*(j+1)/steps, previous = rise-0.95/steps;
        mesh.quad(edge(start,-1,rise),edge(start,1,rise),edge(end,1,rise),edge(end,-1,rise),color(0xb3a792));
        mesh.quad(edge(start,-1,previous),edge(start,1,previous),edge(start,1,rise),edge(start,-1,rise),color(0x817965));
      }
    }
  }
  return mesh.chunked();
}

function drawBuilding(mesh: MeshBuilder, building: Building, scene: CampusScene, entrances: BuildingEntrance[]) {
  const {terrain} = scene;
  if (building.model) {
    drawArchitecture(mesh,building,scene,entrances);
    return;
  }
  if (building.roofShape === 'dome') {
    const roofStart=mesh.count;
    const ring = building.polygons[0][0];
    const levels = [0,Math.PI/6,Math.PI/3,Math.PI/2];
    const dome = (point: Point, angle: number) => vertex(interpolate(building.center,point,Math.cos(angle)),
      building.base + Math.sin(angle)*building.height);
    for (let i = 1; i < levels.length; i++) {
      const tint = color(0xc5c2ae).multiplyScalar(0.81 + i*0.05);
      for (let j = 1; j < ring.length; j++) {
        mesh.quad(dome(ring[j-1],levels[i-1]),dome(ring[j],levels[i-1]),
          dome(ring[j],levels[i]),dome(ring[j-1],levels[i]),tint);
      }
    }
    mesh.markRoof(roofStart);
    return;
  }
  const campus = building.campus;
  const wall = color(campus ? 0xd5d1bf : 0xa5afa4);
  const roof = building.roofColor ? new THREE.Color(building.roofColor) : color(campus ? 0xa7a89c : 0xb5bcb0);
  const top = building.base + building.height;
  for (const polygon of building.polygons) {
    const roofStart=mesh.count;
    for (const [a, b, c] of triangulate(polygon)) mesh.triangle(vertex(a, top), vertex(b, top), vertex(c, top), roof);
    mesh.markRoof(roofStart);
    for (const ring of polygon) {
      for (let i = 1; i < ring.length; i++) {
        const a = ring[i - 1], b = ring[i];
        const length = closeTo(a, b);
        if (length < 0.02) continue;
        const from = vertex(a, Math.min(building.base, groundHeight(terrain, ...a)) - 0.3);
        const to = vertex(b, Math.min(building.base, groundHeight(terrain, ...b)) - 0.3);
        mesh.quad(from, to, vertex(b, top), vertex(a, top), wall);
      }
    }
  }
}

function createBuildings(scene: CampusScene, entrances: BuildingEntrance[], seasonal:SeasonChange[]) {
  const material=facadeMaterial(seasonal);
  const tiles = new Map<string, Building[]>();
  for (const building of scene.buildings) {
    if (building.status === 'demolished' || building.duplicateOf) continue;
    const key = String(building.campus) + ':' + tileKey(...building.center);
    const tile = tiles.get(key);
    if (tile) tile.push(building);
    else tiles.set(key, [building]);
  }
  return [...tiles.values()].map((buildings) => {
    const mesh = new MeshBuilder();
    const ends = buildings.map((building) => {
      drawBuilding(mesh, building, scene,
        entrances.filter((entry) => entry.building.id === building.id && entry.recess));
      return mesh.count;
    });
    return { mesh: mesh.buildingMesh(material), buildings, ends, campus: buildings[0].campus };
  });
}

// Only test geometry near a candidate trunk. Each bin preserves source order
// so a higher surface still wins when two planting areas overlap.
function nearby<T>(items: T[], box: (item:T) => ReturnType<typeof bounds>) {
  const cells = new Map<string,T[]>();
  const cell = (n:number) => Math.floor(n / 24);
  for (const item of items) {
    const {west,east,south,north} = box(item);
    for (let x=cell(west); x<=cell(east); x++) for (let y=cell(south); y<=cell(north); y++) {
      const key = x+','+y;
      const bin = cells.get(key);
      if (bin) bin.push(item);
      else cells.set(key,[item]);
    }
  }
  const empty: readonly T[] = [];
  return ([x,y]:Point) => cells.get(cell(x)+','+cell(y)) ?? empty;
}

function segmentClearance(paths: {points: Point[]; radius: number}[]) {
  const segments = paths.flatMap(({points,radius}) => points.slice(1).map(([x,y],i) => {
    const [ax,ay] = points[i], dx = x-ax, dy = y-ay;
    return {ax,ay,dx,dy,squared: dx*dx+dy*dy || 1,radius,
      west:Math.min(x,ax)-radius,east:Math.max(x,ax)+radius,
      south:Math.min(y,ay)-radius,north:Math.max(y,ay)+radius};
  }));
  const candidates = nearby(segments, s=>s);
  return ([x,y]: Point, inset=0) => !candidates([x,y]).some(s => {
    if (x<s.west || x>s.east || y<s.south || y>s.north) return false;
    const along = THREE.MathUtils.clamp(((x-s.ax)*s.dx+(y-s.ay)*s.dy)/s.squared,0,1);
    return Math.hypot(x-s.ax-along*s.dx,y-s.ay-along*s.dy) < s.radius-inset;
  });
}

function createTrees(scene: CampusScene, seasonal: SeasonChange[], canopies:Canopy[]) {
  type Tree = {point: Point; type: TreeForm; pit?: boolean | 'grate'; size?: number};
  const points: Tree[] = [];
  const replacedPitch = new Set(scene.sportSurfaceLandIds);
  const excluded = nearby([
    ...scene.buildings.filter(b => b.status !== 'demolished' && !b.duplicateOf).flatMap(b => b.polygons),
    ...scene.land.filter(land => ['water', 'pitch', 'coast', 'sand'].includes(land.kind) && !replacedPitch.has(land.id))
      .flatMap(land => land.polygons),
  ], polygon => bounds(polygon[0]));
  const enclosures=(scene.sportsGrounds ?? []).flatMap(g=>g.treeExclusion ? [g.treeExclusion] : []);
  const sports = nearby((scene.sportsGrounds ?? []).filter(({buildingId}) => !buildingId)
    .map(({plan,kind}) => ({ring:boxRing(plan),kind})), area=>bounds(area.ring));
  const woods = scene.land.filter((land) => land.kind === 'wood');
  const courtyard = scene.roads.find((road) => road.id === courtyardRoadId);
  const details = scene.groundDetails ?? [];
  const pavedAreas = nearby(details.filter(detail => detail.kind === 'paving'), area=>bounds(area.points));
  const streetSurfaces = [...(scene.streets?.surfaces ?? [])].sort((a, b) => b.rise - a.rise);
  const plantingSurface = (surface: typeof streetSurfaces[number]) => ['turf', 'planting', 'mulch', 'dormant'].includes(surface.material);
  const surfaces = nearby(streetSurfaces, surface=>bounds(surface.outline));
  const surfaceAt = (point: Point) => surfaces(point).find(({outline}) => insideRing(point, outline));
  const planterAt = (point: Point) => scene.streets?.planters?.find(({at,radius,square}) => {
    const distance = square ? Math.max(Math.abs(at[0]-point[0]),Math.abs(at[1]-point[1])) : closeTo(at,point);
    return distance < radius - .21;
  });
  const terraces = scene.site?.terraces ?? [];
  const pavedTerraces = nearby(terraces.filter(t=>t.paving !== 'turf'), t=>bounds(t.outline));
  const plantedTerraces = nearby(terraces.filter(t=>t.paving === 'turf'), t=>bounds(t.outline));
  const banks=channelMasks(scene);
  const plantableBanks=(scene.site?.walkways ?? []).flatMap(path=>recessedSections(path,scene).map(section=>{
    const points=section[0].map(([x,y]):Point=>[x,y]);
    return {points,box:bounds(points)};
  }));
  const cuts=(scene.site?.terraces ?? []).filter(t=>t.cut).map(t=>bounds(t.outline));
  const siteFloor=createSiteElevation(scene);
  const soil=finishedGround(scene);
  const finishes=groundFinishes(scene);
  const clearOfRoads = segmentClearance([
    ...scene.roads.map(({id,points,kind}) => ({points, radius:(scene.streets?.roads[id]?.width ?? roadWidth(kind)) / 2 + 3})),
    ...details.flatMap(detail => detail.kind === 'paving' ? [] : [{points:detail.points,radius:Math.abs(detail.width)/2+2.5}]),
  ]);
  const clearOfPaths = segmentClearance([
    ...(scene.site?.stonePaths ?? []).map(p => ({
      points:p.points,radius:p.width*(p.shape?.startsWith('paired') ? 1.13 : .5)+.65,
    })),
    ...(scene.site?.railings ?? []).map(p => ({points:p.points,radius:p.wallHeight ? 4 : .78})),
    ...(scene.site?.stairs ?? []).map(p => ({points:[p.lower,p.upper],radius:p.width/2+.35})),
    ...(scene.site?.walkways ?? []).map(p => ({points:p.points.map(([x,y]):Point=>[x,y]),radius:p.width/2+.38})),
  ]);
  const fixtureBases = nearby((scene.fixtures ?? [])
    .filter(f => f.kind !== 'plaza-star' && f.kind !== 'plaza-compass')
    .map(f => boxRing([...f.at,f.width+.5,f.depth+.5,f.bearing])), bounds);
  const [west, south, east, north] = scene.terrain.bounds;
  const random = (x: number, y: number) => {
    const n = Math.sin(x * 83.78 + y * 127.1) * 43758.5453;
    return n - Math.floor(n);
  };
  const inPolygons = (point: Point, polygons: readonly Polygon[]) => polygons.some(
    ([outer, ...holes]) => insideRing(point, outer) && !holes.some((hole) => insideRing(point, hole)),
  );
  function canPlant(point: Point, type: Tree['type'], inPlanter = false) {
    const surface = surfaceAt(point);
    // A surveyed bed may overlap the rectangular court surround, never the playing area.
    const bank=plantableBanks.some(({box,points})=>point[0]>=box.west && point[0]<=box.east &&
      point[1]>=box.south && point[1]<=box.north && insideRing(point,points));
    const planted=plantedTerraces(point).some(t=>insideRing(point,t.outline));
    // A surveyed upper bed or planted bank replaces the broad underlying
    // plaza. Keep respecting walls, paths, stair flights and fixtures.
    const bed = surface?.material==='planting' || planted;
    const inBed=planted || bank;
    // A surveyed planter can occupy a cutout in a stair flight. Keep the
    // normal clearance around the remaining treads for all other trees.
    const raisedPlanter = inPlanter && (planterAt(point)?.height ?? 0) > .2;
    return !inPolygons(point, excluded(point)) &&
      !enclosures.some(ring=>insideRing(point,ring)) &&
      !sports(point).some(({ring,kind}) => (!bed || kind!=='surface') && insideRing(point, ring)) &&
      // The rectangular clearance of a wide curved stair also covers the
      // raised planters between flights. Their own outline confines shrubs.
      (clearOfPaths(point) || raisedPlanter || type==='topiary' && plantedTerraces(point).some(t=>
        t.hedgeHeight && insideRing(point,t.outline))) && !fixtureBases(point).some(r => insideRing(point,r)) &&
      (inBed || !(courtyard && insideRing(point, courtyard.points)) &&
      !pavedAreas(point).some(({points}) => insideRing(point, points)) &&
      (inPlanter || !surface || plantingSurface(surface)) &&
      !pavedTerraces(point).some(({outline}) => insideRing(point, outline)) &&
      clearOfRoads(point, inPlanter ? 2.8 : bed ? 2 : type === 'street-tree' ? 1.5 : type === 'hedge' ? 1.3 : 0));
  }
  for (const row of scene.site?.treeRows ?? []) {
    const planter = row.points.length === 1 && Boolean(planterAt(row.points[0]));
    if (row.points.length === 1 && canPlant(row.points[0],row.type,planter || !!row.pit)) {
      points.push({point:row.points[0],type:row.type,pit:row.pit,size:row.size});
    }
    let distance = row.spacing / 2;
    for (let i = 1; i < row.points.length; i++) {
      const a = row.points[i - 1], b = row.points[i], length = closeTo(a, b);
      for (; distance < length; distance += row.spacing) {
        const point = interpolate(a, b, distance / length);
        if (canPlant(point, row.type, !!row.pit)) points.push({point, type: row.type, pit:row.pit, size:row.size});
      }
      distance -= length;
    }
  }
  const sightlines=(scene.fixtures ?? []).filter(f=>f.inscription && f.kind!=='inspection-cover').map(f=>{
    const angle=(f.bearing ?? 0)*Math.PI/180;
    const span=f.kind==='granite' ? 8 : 4;
    return boxRing([f.at[0]+Math.sin(angle)*span/2,f.at[1]-Math.cos(angle)*span/2,
      f.width+1.6,span+f.depth+1,f.bearing]);
  });
  const nearbySigns=nearby(sightlines,bounds);
  const obscuresText=(point:Point)=>nearbySigns(point).some(r=>insideRing(point,r));
  for(let i=points.length-1;i>=0;i--) {
    if(obscuresText(points[i].point)) points.splice(i,1);
  }
  const planted = points.slice();
  // Bin trunks so the infill pass only checks trees within one cell.
  const trunks=new Map<string,Point[]>();
  function register(point:Point) {
    const key=Math.floor(point[0]/5)+','+Math.floor(point[1]/5);
    if(!trunks.has(key)) trunks.set(key,[]);
    trunks.get(key)!.push(point);
  }
  function crowded(point:Point) {
    const x=Math.floor(point[0]/5),y=Math.floor(point[1]/5);
    for(let i=x-1;i<=x+1;i++) for(let j=y-1;j<=y+1;j++) {
      if(trunks.get(i+','+j)?.some(q=>closeTo(q,point)<5)) return true;
    }
    return false;
  }
  for(const tree of planted) register(tree.point);
  // The cover raster describes crowns. Give generated woodland a crown radius
  // beyond campus walls while preserving individually placed trees.
  const decks=scene.buildings.flatMap(b=>(b.model?.volumes ?? [])
    .filter(v=>v.elevatedDeck)
    .flatMap(v=>volumePolygons(b,v).map(([ring])=>ring)));
  const clearOfStructures=segmentClearance([
    ...scene.buildings.filter(b=>b.campus && b.status!=='demolished' && !b.duplicateOf)
      .flatMap(b=>b.polygons.map(([points])=>({points,radius:8}))),
    ...decks.map(points=>({points,radius:8})),
  ]);
  const cover = scene.groundCover;
  const vegetationAt=patchAt(cover);
  // Preserve the original forest outside the surveyed strips. Regenerate
  // woodland inside them with tighter spacing and a gap between trunks.
  for(const infill of [false,true]) {
    if(infill) for(let i=planted.length;i<points.length;i++) register(points[i].point);
    const step = infill ? 6.35 : cover ? 9.6 : 13.5;
    for (let x = west + 26; x < east - 26; x += step) {
      for (let y = south + 26; y < north - 26; y += step) {
        const point: Point = [x + random(x, y) * step, y + random(y, x) * step];
        const patch=vegetationAt(point);
        if (infill ? patch!=='wood' : !!patch) continue;
        const ground = groundHeight(scene.terrain, ...point);
        if (ground < 2 || (!infill && random(y * 2, x) < .22)) continue;
        const [column, row] = cover ? groundCoverAt(cover, ...point).map(Math.round) : [0, 0];
        const wooded = cover ? cover.rows[row]?.[column] === 'w' : woods.some((land) => inPolygons(point, land.polygons));
        if (!wooded && !infill) continue;
        if(obscuresText(point)) continue;
        if(crowded(point)) continue;
        if(infill && (finishes.at(point) || siteFloor(point)!==undefined)) continue;
        // A classified forest cell can overlap a recently landscaped courtyard.
        if (surfaceAt(point) || plantedTerraces(point).some(t => insideRing(point,t.outline))) continue;
        const type = random(y, x) < .34 ? 'conifer' : 'deciduous';
        if (!canPlant(point, type)) continue;
        // Adjacent wooded cells support a closed canopy. Keep scattered edge trees smaller.
        const interior = cover && [[-1,0],[1,0],[0,-1],[0,1]].every(
          ([dx,dy]) => cover.rows[row+dy]?.[column+dx] === 'w');
        const size=(interior ? 4.8 : 3.3) + 1.7 * random(x,-y);
        if (clearOfStructures(point,8-size*1.2) && !decks.some(r=>insideRing(point,r))) {
          points.push({point,type,size});
          if(infill) register(point);
        }
      }
    }
  }
  const tiles = new Map<string, Tree[]>();
  for (const tree of points) {
    const key = tree.type + ':' + tileKey(...tree.point);
    const tile = tiles.get(key);
    if (tile) tile.push(tree);
    else tiles.set(key, [tree]);
  }
  const models=new Map<string,THREE.BufferGeometry>();
  function shape(form:TreeForm,season:Season) {
    const evergreen=isEvergreen(form);
    const key=form+':'+(evergreen && season!=='winter' ? 'summer' : season);
    let geometry=models.get(key);
    if (!geometry) {
      geometry=treeGeometry(form,season);
      models.set(key,geometry);
    }
    return geometry;
  }
  const material = new THREE.MeshLambertMaterial({flatShading: true, vertexColors: true});
  const forest = new THREE.Group();
  const pose = new THREE.Object3D();
  const variation = new THREE.Color();
  const shadows = new MeshBuilder();
  const summerShadows = new MeshBuilder();
  const winterShadows = new MeshBuilder();
  const pits = new MeshBuilder();
  const paintPit = siteGroundPainter(pits,scene);
  const shadowTint = color(0x324137);
  for (const tile of tiles.values()) {
    const form = tile[0].type;
    const instances = new THREE.InstancedMesh(shape(form,'summer'), material, tile.length);
    instances.name = form;
    const deciduous = form === 'deciduous' || form === 'street-tree' || form === 'winter-tree' || form === 'pollard';
    seasonal.push(season=>{
      instances.geometry=shape(form,season);
      tile.forEach(({point:[x,y]},i)=>{
        const shade = .82 + .18 * random(x,-y);
        const seed = random(y,x);
        variation.setRGB(shade,shade*(.94+.06*seed),shade*.95);
        if (deciduous && season==='autumn') {
          variation.g*=(seed<.26 ? .39 : seed<.59 ? .91 : 1.42);
          variation.r*=seed>.86 ? .59 : 1;
        }
        instances.setColorAt(i,variation);
      });
      instances.instanceColor!.needsUpdate=true;
      instances.computeBoundingSphere();
    });
    tile.forEach(({point, pit, size: specified}, i) => {
      const [x,y] = point;
      const surface = surfaceAt(point);
      const planter = planterAt(point);
      const finish=finishes.at(point);
      const curbTree=!pit && !planter && (form==='street-tree'||form==='winter-tree') &&
        (!finish || finish.kind==='surface' || finish.kind==='walk') && siteFloor(point)===undefined &&
        insideRing(point,scene.boundary);
      // A grate set wholly in one sidewalk follows that sidewalk, including on slopes.
      // Keep the raised surround where the pit straddles different surfaces.
      const flushGrate=pit==='grate' && finish?.kind==='walk' &&
        [-.91,.91].every(dx=>[-.91,.91].every(dy=>finishes.at([x+dx,y+dy])===finish));
      const rise = flushGrate ? finish.rise :
        pit ? Math.max(finish?.rise ?? 1.026,pit==='grate' ? 1.105 : 0) + .02 :
        planter ? planter.base + planter.height : surface && plantingSurface(surface) ? surface.rise : 0;
      const terrace = plantedTerraces(point).find(t => insideRing(point,t.outline));
      // The retaining wall replaces the original terrain on both sides of a sunken path.
      const onBank=!pit && !planter && banks.some(({box,points})=>
        x>=box.west && x<=box.east && y>=box.south && y<=box.north && insideRing(point,points));
      const base = terrace?.height ?? (onBank ? siteFloor(point) : undefined) ?? (rise ? groundHeight(scene.terrain,x,y)+rise : finishes.height(point,finish));
      if(curbTree) {
        // Small stone collars sit on the actual paving or tree strip. Don't
        // extend a planter across the kerb or a lowered walkway.
        const edge=.67;
        const corners:Point[]=[[x-edge,y-edge],[x+edge,y-edge],[x+edge,y+edge],[x-edge,y+edge]];
        if(corners.every(p=>finishes.at(p)===finish && siteFloor(p)===undefined)) {
          const at=(p:Point,r:number,z:number)=>{
            const q=interpolate(point,p,r);
            return vertex(q,finishes.height(q)+z);
          };
          for(const [i,p] of corners.entries()){
            const q=corners[(i+1)%4];
            pits.quad(at(p,1,.038),at(q,1,.038),at(q,.8,.038),at(p,.8,.038),color(0xb8ad98));
            pits.quad(at(p,1,.038),at(q,1,.038),at(q,1,-.06),at(p,1,-.06),color(0x8e8678));
            pits.triangle(at(p,.8,.022),at(q,.8,.022),at(point,0,.022),color(0x75624d));
          }
        }
      }
      if (pit) {
        for (const [half,z,tint] of [[.91,.008,0xada89c],[.77,.016,0x625b4b],[.61,.021,0x574d3d]]) {
          paintPit([[x-half,y-half],[x+half,y-half],[x+half,y+half],[x-half,y+half]],rise+z,color(tint));
        }
        if(pit==='grate') {
          const green=color(0x578878);
          for(let j=-4;j<=4;j++) {
            const off=j*.16;
            for(const [lo,hi] of Math.abs(j)<2 ? [[-.75,-.27],[.27,.75]] : [[-.75,.75]]) {
              paintPit([[x+lo,y+off-.045],[x+hi,y+off-.045],[x+hi,y+off+.045],[x+lo,y+off+.045]],rise+.036,green);
            }
          }
        }
      }
      const size = specified ?? (form === 'hedge' ? .86 : form === 'street-tree' ? 3.25 : 3.55) *
        (.86 + .50 * random(x,y));
      pose.position.set(x,base,-y);
      pose.rotation.y = random(y,x) * Math.PI * 2;
      pose.scale.setScalar(size);
      pose.scale.y *= .94 + .12 * random(-x,y);
      pose.updateMatrix();
      instances.setMatrixAt(i,pose.matrix);
      // Small contact shadows follow the slope. Keep shoreline shadows off lake water.
      if (!insideRing(point,scene.boundary)) return;
      if (form==='hedge') { canopies.push({point,size:size*.71,deciduous:false}); return; }
      canopies.push({point,size,deciduous});
      const shadow = (mesh: MeshBuilder, radius: number) => {
        const offset = radius * .27;
        // A contact shadow on the garden rim must stop at the retaining wall.
        const reach=radius+offset;
        if (cuts.some(b=>x+reach>b.west && x-reach<b.east && y+reach>b.south && y-reach<b.north)) {
          const ring=Array.from({length:7},(_,i):Point=>[
            x+offset+Math.cos(i*Math.PI*2/7)*radius,y+offset*.65+Math.sin(i*Math.PI*2/7)*radius*.73,
          ]);
          siteGroundPainter(mesh,scene)(ring,rise+.024,shadowTint);
          return;
        }
        const shadePoint = (angle: number) => {
          const p: Point = [x+offset+Math.cos(angle)*radius,y+offset*.65+Math.sin(angle)*radius*.73];
          return vertex(p,terrace ? base+.021 : ((onBank ? siteFloor(p) : undefined) ?? (rise ? groundHeight(scene.terrain,...p)+rise : groundHeight(soil,...p)))+.024);
        };
        const first = shadePoint(0);
        for (let j=1;j<6;j++) mesh.triangle(first,shadePoint(j*Math.PI*2/7),shadePoint((j+1)*Math.PI*2/7),shadowTint);
      };
      shadow(deciduous ? summerShadows : shadows, size * .43);
      if (deciduous) shadow(winterShadows,size * .31);
    });
    forest.add(instances);
  }
  forest.add(pits.chunked());
  const shadeMaterial = new THREE.MeshBasicMaterial({
    vertexColors:true, side:THREE.DoubleSide, transparent:true, opacity:.22, depthWrite:false,
  });
  const leafyShade = summerShadows.chunked(shadeMaterial), bareShade = winterShadows.chunked(shadeMaterial);
  bareShade.visible = false;
  seasonal.push(season => {
    const winter=season==='winter';
    leafyShade.visible = !winter;
    bareShade.visible = winter;
  });
  forest.add(shadows.chunked(shadeMaterial),leafyShade,bareShade);
  return forest;
}

export async function createWorld(model: CampusScene, stage:(percent:number,label:string)=>Promise<void>) {
  await stage(22,'正在生成地形');
  const seasonal: SeasonChange[] = [];
  const scene = new THREE.Scene();
  const setSky=installSky(scene);
  const sunshine = new THREE.DirectionalLight(0xffead2, 2.56);
  sunshine.position.set(-600, 900, 430);
  scene.add(new THREE.HemisphereLight(0xe0efff, 0xb4cbe1, 2.32), sunshine);
  const weather=createPrecipitation(scene);
  const terrain = createTerrain(model);
  terrain.children.forEach(tile => { tile.renderOrder = -2; });
  await stage(30,'正在搭建校园建筑');
  const doors = createEntranceMesh(model);
  const groups = createBuildings(model,doors.entrances,seasonal);
  const courtyard=model.roads.find(road=>road.id===courtyardRoadId);
  const pavedCourtyard=courtyard && hasPavedCourtyard(model,courtyard.points) ? courtyard.id : undefined;
  await stage(42,'正在铺设道路和广场');
  const ground=[terrain,createSurfaces(model,seasonal),createRoads(model,seasonal,pavedCourtyard),createGroundDetails(model)];
  await stage(51,'正在布置街道和步道');
  ground.push(createStreetDetails(model,seasonal));
  if (model.site) terrain.add(createSiteMesh(model,seasonal));
  const canopies:Canopy[]=[];
  await stage(60,'正在种植校园树木');
  const trees=createTrees(model,seasonal,canopies);
  await stage(68,'正在计算地面光影');
  seasonal.push(shadeGround(model,ground,sunshine.position,canopies));
  await stage(77,'正在布置花坛和湖岸');
  scene.add(...ground,...groups.map(group=>group.mesh),doors.mesh,createFixtures(model),trees,
    createFlowerBeds(model,seasonal),createParkedVehicles(model));
  const grass=createGrass(model,seasonal);
  scene.add(grass.plants);
  const prepareSky=scene.onBeforeRender;
  scene.onBeforeRender=(...args)=>{
    prepareSky.apply(scene,args);
    grass.update(args[2]);
    if (weather.enabled) weather.prepare(args[0],args[2]);
  };
  const house=createSwanHouse(model);
  if (house) scene.add(house);
  const swans=createSwans(model);
  if (swans) scene.add(swans.group);
  let current:Season|undefined;
  function setPrecipitation(enabled:boolean) {
    const season=current ?? 'summer';
    weather.set(enabled,season==='winter');
    setSky(season,enabled);
    sunshine.color.setHex(enabled?0xd4e4f0:climate[season].sun);
    sunshine.intensity=enabled?1.2:2.56;
  }
  function setSeason(season:Season) {
    if(current===season) return;
    seasonal.forEach(apply=>apply(season));
    current=season;
    setPrecipitation(weather.enabled);
  }
  setSeason('summer');
  return {scene,groups,terrain,doors,setSeason,swans,weather,setPrecipitation,
    // Retain the two-season interface used by the archived survey camera.
    setWinter:(winter:boolean)=>setSeason(winter?'winter':'summer')};
}
