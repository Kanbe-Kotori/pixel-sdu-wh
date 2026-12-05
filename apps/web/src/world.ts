import * as THREE from 'three';
import {
  groundHeight, insideRing, type Building, type CampusScene, type Point, type Polygon,
} from '../../../packages/contracts/scene';

import {MeshBuilder, closeTo, color, interpolate, tileKey, triangulate, vertex, type Vertex} from './mesh';
import {drawArchitecture, createFixtures} from './architecture';
import {createEntranceMesh} from './entrance-mesh';
import type {BuildingEntrance} from '../../../packages/contracts/entrances';
import {drawSportsGrounds} from './sports';

const courtyardRoadId = 'osm:way/970258577';
const trackId = 'osm:way/110498057';
const soccerId = 'osm:way/970258572';

function hasPavedCourtyard(scene: CampusScene, outline: Point[]) {
  return scene.groundDetails?.some((detail) =>
    detail.kind === 'paving' && outline.every((point) => insideRing(point,detail.points)));
}

function createTerrain(scene: CampusScene) {
  const mesh = new MeshBuilder();
  const [columns, rows] = scene.terrain.size;
  const [west, south, east, north] = scene.terrain.bounds;
  const at = (x: number, y: number): Vertex => [
    west + (east - west) * x / (columns - 1),
    scene.terrain.heights[y * columns + x],
    -north + (north - south) * y / (rows - 1),
  ];
  for (let y = 0; y < rows - 1; y++) {
    for (let x = 0; x < columns - 1; x++) {
      const a = at(x, y), b = at(x + 1, y), c = at(x + 1, y + 1), d = at(x, y + 1);
      const height = (a[1] + b[1] + c[1] + d[1]) / 4;
      const campus = insideRing([(a[0] + c[0]) / 2, -(a[2] + c[2]) / 2], scene.boundary);
      const tint = color(campus ? 0xb7c98e : 0xb6c6aa).lerp(
        color(0x628963), Math.max(0, Math.min(0.72, (height - 14) / 95)),
      );
      tint.multiplyScalar(1 + Math.max(-0.1, Math.min(0.1, (a[1] - c[1]) * 0.012)));
      mesh.quad(a, b, c, d, tint);
    }
  }
  return mesh.chunked();
}

function createSurfaces(scene: CampusScene) {
  const mesh = new MeshBuilder();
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
  const palette = { water: 0x619699, green: 0x9ab66f, wood: 0x77985e, pitch: 0x6e985e, coast: 0x7ba8a9, sand: 0xdccda7 };
  const elevation = { water: 0.84, green: 0.4, wood: 0.5, pitch: 0.67, coast: 1.1, sand: 0.92 };
  const soccer = scene.land.find((feature) => feature.id === soccerId)?.polygons[0][0];
  const replaced = new Set(scene.sportSurfaceLandIds);
  for (const land of scene.land) {
    if (replaced.has(land.id)) continue;
    const track = land.id === trackId;
    const tint = color(track && !scene.sportsGrounds ? 0xa86a52 : palette[land.kind]);
    const raise = track ? 0.56 : elevation[land.kind];
    for (const polygon of land.polygons) {
      const shape = track && soccer?.every((point) => insideRing(point, polygon[0])) ? [...polygon, soccer] : polygon;
      for (const [a, b, c] of triangulate(shape)) triangle(a, b, c, tint, raise, 5);
    }
  }
  const courtyard = scene.roads.find((road) => road.id === courtyardRoadId);
  if (courtyard && !hasPavedCourtyard(scene,courtyard.points)) {
    for (const [a, b, c] of triangulate([courtyard.points])) triangle(a, b, c, color(0xdac8a7), 0.74, 4);
  }
  for (const detail of scene.groundDetails ?? []) {
    if (detail.kind !== 'paving') continue;
    const ring = [...detail.points,detail.points[0]];
    const tint = new THREE.Color(detail.tint);
    for (const [a,b,c] of triangulate([ring])) triangle(a,b,c,tint,detail.rise ?? 1,5,5);
  }
  return mesh.chunked();
}

function groundStripe(mesh: MeshBuilder, scene: CampusScene, a: Point, b: Point, width: number, rise: number, tint: THREE.Color) {
  const length = closeTo(a, b);
  if (length < 0.02) return;
  const offset: Point = [(b[1] - a[1]) / length * width / 2, (a[0] - b[0]) / length * width / 2];
  const at = (point: Point, sign: number) => {
    const side: Point = [point[0] + offset[0] * sign, point[1] + offset[1] * sign];
    return vertex(side, groundHeight(scene.terrain, ...side) + rise);
  };
  const steps = Math.ceil(length / 5);
  for (let i = 0; i < steps; i++) {
    const from = interpolate(a, b, i / steps), to = interpolate(a, b, (i + 1) / steps);
    mesh.quad(at(from, 1), at(to, 1), at(to, -1), at(from, -1), tint);
  }
}

function createGroundDetails(scene: CampusScene) {
  const mesh = new MeshBuilder();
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
    if (detail.kind === 'paving') continue;
    const {kind,points,width} = detail;
    for (let i = 1; i < points.length; i++) {
      const a = points[i-1], b = points[i];
      if (kind === 'path' || kind === 'plaza') {
        groundStripe(mesh,scene,a,b,width,0.73,color(kind === 'path' ? 0xcabb9a : 0xcac1a9));
        continue;
      }
      const length = closeTo(a,b);
      if (!length) continue;
      const normal: Point = [(b[1]-a[1])/length,(a[0]-b[0])/length];
      const side = ([x,y]: Point,offset: number): Point => [x+normal[0]*offset,y+normal[1]*offset];
      if (kind === 'parking') {
        const painted = color(0xeae6d9);
        const slots = Math.max(1,Math.round(length/2.65));
        groundStripe(mesh,scene,a,b,0.13,1.20,painted);
        for (let j = 0; j <= slots; j++) {
          const start = interpolate(a,b,j/slots);
          groundStripe(mesh,scene,start,side(start,width),0.13,1.20,painted);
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

function roadWidth(kind: string) {
  if (kind.startsWith('primary')) return 13;
  if (kind.startsWith('secondary')) return 10;
  if (kind === 'service' || kind === 'residential' || kind.startsWith('tertiary')) return 6.5;
  return 3.1;
}

function createRoads(scene: CampusScene) {
  const mesh = new MeshBuilder();
  for (const road of scene.roads) {
    if (road.id === courtyardRoadId && hasPavedCourtyard(scene,road.points)) continue;
    const width = roadWidth(road.kind);
    const path = width < 4;
    const pavement = color(path ? 0xd6c4a3 : 0x64756e);
    const curb = color(path ? 0xc3c3a4 : 0xd0c7a5);
    const marking = color(0xdfd9b1);
    for (let i = 1; i < road.points.length; i++) {
      const a = road.points[i - 1], b = road.points[i];
      const length = closeTo(a, b);
      if (length < 0.02) continue;
      const normal = [(b[1] - a[1]) / length, (a[0] - b[0]) / length];
      const steps = Math.ceil(length / 5);
      function strip(p: Point, q: Point, half: number, rise: number, tint: THREE.Color) {
        const at = (point: Point, sign: number) => {
          const offset: Point = [point[0] + normal[0] * half * sign, point[1] + normal[1] * half * sign];
          return vertex(offset, groundHeight(scene.terrain, ...offset) + rise);
        };
        mesh.quad(at(p, 1), at(q, 1), at(q, -1), at(p, -1), tint);
      }
      for (let j = 0; j < steps; j++) {
        const p = interpolate(a, b, j / steps);
        const q = interpolate(a, b, (j + 1) / steps);
        strip(p, q, width / 2 + 0.8, 0.84, curb);
        strip(p, q, width / 2, 0.93, pavement);
        if (width >= 10 && j % 2 === 0) strip(p, interpolate(p, q, 0.62), 0.12, 1.03, marking);
      }
    }
  }
  return mesh.chunked();
}

function block(
  geometry: MeshBuilder, x: number, y: number, base: number, width: number, depth: number,
  height: number, siding: THREE.Color, roof: THREE.Color,
) {
  const outline: Point[] = [
    [x - width / 2, y - depth / 2], [x + width / 2, y - depth / 2],
    [x + width / 2, y + depth / 2], [x - width / 2, y + depth / 2],
  ];
  const upper = outline.map((point) => vertex(point, base + height));
  geometry.quad(upper[0], upper[1], upper[2], upper[3], roof);
  for (let i = 0; i < 4; i++) {
    const next = (i + 1) % 4;
    geometry.quad(vertex(outline[i], base), vertex(outline[next], base), upper[next], upper[i], siding);
  }
}

function drawBuilding(mesh: MeshBuilder, building: Building, terrain: CampusScene['terrain'], detailed: boolean, entrances: BuildingEntrance[]) {
  if (building.model) {
    drawArchitecture(mesh,building,terrain,entrances);
    return;
  }
  if (building.roofShape === 'dome') {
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
    return;
  }
  const landmark = building.landmark === 'main';
  const campus = building.campus;
  const variation = Number(building.id.slice(-2)) % 5;
  const wall = color(landmark ? 0xe8c793 : campus ? [0xe1d7bc, 0xd8bd96, 0xd4c5aa, 0xe6d6ae, 0xd9cbb2][variation] : 0xa5afa4);
  const roof = color(landmark ? 0x92948a : campus ? [0x797970, 0xaf775d, 0x7a8c83, 0x9f8e75, 0xa9755a][variation] : 0xb5bcb0);
  const dark = color(landmark ? 0x576765 : 0x607475);
  const top = building.base + building.height;
  for (const polygon of building.polygons) {
    for (const [a, b, c] of triangulate(polygon)) mesh.triangle(vertex(a, top), vertex(b, top), vertex(c, top), roof);
    for (const ring of polygon) {
      for (let i = 1; i < ring.length; i++) {
        const a = ring[i - 1], b = ring[i];
        const length = closeTo(a, b);
        if (length < 0.02) continue;
        const from = vertex(a, Math.min(building.base, groundHeight(terrain, ...a)) - 0.3);
        const to = vertex(b, Math.min(building.base, groundHeight(terrain, ...b)) - 0.3);
        const lighting = 0.80 + 0.24 * ((b[0] - a[0]) + (b[1] - a[1])) / length;
        mesh.quad(from, to, vertex(b, top), vertex(a, top), wall.clone().multiplyScalar(lighting));
        if (!campus || !detailed || length < 5.5) continue;
        const dx = (b[1] - a[1]) / length * 0.11;
        const dy = (a[0] - b[0]) / length * 0.11;
        const outward = ([x, y]: Point): Point => [x + dx, y + dy];
        mesh.quad(vertex(outward(a), top - 0.9), vertex(outward(b), top - 0.9),
          vertex(outward(b), top - 0.12), vertex(outward(a), top - 0.12), roof);
        const columns = Math.max(1, Math.floor(length / (landmark ? 5.2 : 5.8)));
        const rows = Math.min(11, Math.floor((building.height - 1) / 3.5));
        for (let floor = 0; floor < rows; floor++) {
          const sill = building.base + 1.5 + floor * 3.5;
          for (let col = 0; col < columns; col++) {
            const left = interpolate(a, b, (col + 0.18) / columns);
            const right = interpolate(a, b, (col + 0.82) / columns);
            // Double-sided surfaces use a depth-tested offset toward the outer wall.
            mesh.quad(vertex(outward(left), sill), vertex(outward(right), sill),
              vertex(outward(right), sill + 1.5), vertex(outward(left), sill + 1.5), dark);
          }
        }
      }
    }
  }
  if (landmark) {
    for (const x of [-21, 0, 21]) {
      const sample: Point = [building.center[0] + x, building.center[1] + 8];
      if (building.polygons.some((polygon) => insideRing(sample, polygon[0]))) {
        block(mesh, sample[0], sample[1], top, 13, 9, x === 0 ? 4.2 : 2.5, wall, color(0x735747));
      }
    }
  }
}

function createBuildings(scene: CampusScene, entrances: BuildingEntrance[]) {
  const main = scene.buildings.find((building) => building.landmark === 'main');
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
      drawBuilding(mesh, building, scene.terrain, !!main && closeTo(main.center, building.center) < 230,
        entrances.filter((entry) => entry.building.id === building.id && entry.recess));
      return mesh.count;
    });
    return { mesh: mesh.mesh(), buildings, ends, campus: buildings[0].campus };
  });
}

function createBuildingShadows(scene: CampusScene) {
  const mesh = new MeshBuilder();
  const tint = color(0x364738);
  for (const building of scene.buildings.filter((item) => item.campus && item.status !== 'demolished' && !item.duplicateOf)) {
    const shadowPoint = ([x, y]: Point) => {
      const point: Point = [x + building.height * 0.51, y + building.height * 0.34];
      return vertex(point, groundHeight(scene.terrain, ...point) + 1.12);
    };
    for (const polygon of building.polygons) {
      for (const [a, b, c] of triangulate(polygon)) mesh.triangle(shadowPoint(a), shadowPoint(b), shadowPoint(c), tint);
    }
  }
  return mesh.chunked(new THREE.MeshBasicMaterial({
    vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: 0.27, depthWrite: false,
  }));
}

function offPaving(point: Point, paving: {points: Point[]; radius: number}[]) {
  return paving.every(({points, radius}) => {
    return points.slice(1).every((end, index) => {
      const start = points[index];
      if (point[0] < Math.min(start[0], end[0]) - radius || point[0] > Math.max(start[0], end[0]) + radius ||
          point[1] < Math.min(start[1], end[1]) - radius || point[1] > Math.max(start[1], end[1]) + radius) return true;
      const dx = end[0] - start[0], dy = end[1] - start[1];
      const fraction = THREE.MathUtils.clamp(((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      return closeTo(point, interpolate(start, end, fraction)) > radius;
    });
  });
}

function createTrees(scene: CampusScene) {
  const points: Point[] = [];
  const buildings = scene.buildings;
  const lakes = scene.land.filter((land) => ['water', 'pitch', 'coast', 'sand'].includes(land.kind));
  const woods = scene.land.filter((land) => land.kind === 'wood');
  const courtyard = scene.roads.find((road) => road.id === courtyardRoadId);
  const details = scene.groundDetails ?? [];
  const pavedAreas = details.filter(detail => detail.kind === 'paving');
  const paving = [
    ...scene.roads.map(({points, kind}) => ({points, radius: roadWidth(kind) / 2 + 3})),
    ...details.flatMap(detail => detail.kind === 'paving' ? [] : [{points:detail.points,radius:detail.width/2+2.5}]),
  ];
  const [west, south, east, north] = scene.terrain.bounds;
  const random = (x: number, y: number) => {
    const n = Math.sin(x * 83.78 + y * 127.1) * 43758.5453;
    return n - Math.floor(n);
  };
  const inPolygons = (point: Point, polygons: Polygon[]) => polygons.some(
    ([outer, ...holes]) => insideRing(point, outer) && !holes.some((hole) => insideRing(point, hole)),
  );
  for (let x = west + 30; x < east - 30; x += 17) {
    for (let y = south + 30; y < north - 30; y += 17) {
      const point: Point = [x + random(x, y) * 12, y + random(y, x) * 12];
      const ground = groundHeight(scene.terrain, ...point);
      const inCampus = insideRing(point, scene.boundary);
      const wooded = woods.some((land) => inPolygons(point, land.polygons));
      if (ground < 2 || (!inCampus && ground < 30 && !wooded) ||
          random(y * 2, x) < (wooded ? 0.09 : ground > 28 ? 0.24 : 0.78)) continue;
      if (buildings.some((b) => closeTo(b.center, point) < Math.sqrt(b.area) * 1.12 &&
        inPolygons(point, b.polygons))) continue;
      if (lakes.some((land) => inPolygons(point, land.polygons))) continue;
      if (courtyard && insideRing(point, courtyard.points)) continue;
      if (pavedAreas.some(({points}) => insideRing(point,points))) continue;
      points.push(point);
    }
  }
  const tiles = new Map<string, Point[]>();
  for (const point of points) {
    if (!offPaving(point, paving)) continue;
    const key = tileKey(...point);
    const tile = tiles.get(key);
    if (tile) tile.push(point);
    else tiles.set(key, [point]);
  }
  const canopy = new THREE.IcosahedronGeometry(1, 0);
  canopy.rotateY(0.25);
  const bark = new THREE.BoxGeometry();
  const foliage = new THREE.MeshLambertMaterial({ flatShading: true });
  const wood = new THREE.MeshLambertMaterial({ color: 0x76694e });
  const pose = new THREE.Object3D();
  const leafColors = [0x547e50, 0x6c974e, 0x779d52, 0x80a96a, 0x48825c].map(color);
  const forest = new THREE.Group();
  for (const tile of tiles.values()) {
    const trees = new THREE.InstancedMesh(canopy, foliage, tile.length);
    const trunks = new THREE.InstancedMesh(bark, wood, tile.length);
    tile.forEach(([x, y], index) => {
      const base = groundHeight(scene.terrain, x, y);
      const size = 1.75 + random(x, y) * 2.1;
      pose.position.set(x, base + size * 1.55, -y);
      pose.scale.set(size, size * 1.23, size);
      pose.updateMatrix();
      trees.setMatrixAt(index, pose.matrix);
      trees.setColorAt(index, leafColors[Math.floor(random(y, x) * leafColors.length)]);
      pose.position.y = base + size * 0.55;
      pose.scale.set(0.38, size * 1.1, 0.38);
      pose.updateMatrix();
      trunks.setMatrixAt(index, pose.matrix);
    });
    forest.add(trees, trunks);
  }
  return forest;
}

export function createWorld(model: CampusScene) {
  const scene = new THREE.Scene();
  scene.background = color(0xdde4d7);
  const sunshine = new THREE.DirectionalLight(0xffead2, 1.65);
  sunshine.position.set(-600, 900, 430);
  scene.add(new THREE.HemisphereLight(0xfffbec, 0x758f73, 1.85), sunshine);
  const terrain = createTerrain(model);
  const doors = createEntranceMesh(model);
  const groups = createBuildings(model,doors.entrances);
  scene.add(terrain, createSurfaces(model), createRoads(model), createGroundDetails(model),
    createBuildingShadows(model), ...groups.map((group) => group.mesh), doors.mesh, createFixtures(model), createTrees(model));
  return { scene, groups, terrain, doors };
}
