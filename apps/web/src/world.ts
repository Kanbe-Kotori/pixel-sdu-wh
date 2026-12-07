import * as THREE from 'three';
import {treeGeometry, type TreeForm} from './trees';
import {
  groundHeight, insideRing, type Building, type CampusScene, type Point, type Polygon,
} from '../../../packages/contracts/scene';

import {MeshBuilder, closeTo, color, interpolate, tileKey, triangulate, vertex, type Vertex} from './mesh';
import {drawArchitecture, createFixtures} from './architecture';
import {boxRing} from '../../../packages/contracts/architecture';
import {createEntranceMesh} from './entrance-mesh';
import type {BuildingEntrance} from '../../../packages/contracts/entrances';
import {drawSportsGrounds} from './sports';
import {createSiteMesh} from './site';
import {groundPainter, stroke} from './ground-painter';
import {addCurb, createStreetDetails} from './street-details';
import {drawPathFinish} from './path-finishes';

const courtyardRoadId = 'osm:way/970258577';
const trackId = 'osm:way/110498057';
const soccerId = 'osm:way/970258572';

function hasPavedCourtyard(scene: CampusScene, outline: Point[]) {
  return scene.groundDetails?.some((detail) =>
    detail.kind === 'paving' && outline.every((point) => insideRing(point,detail.points)));
}

const groundTones: Record<string, THREE.Color> = {
  '.': color(0xb8b5a5), c: color(0xb8b3a9), s: color(0xc3b197), g: color(0xa1aa7e), w: color(0x7e8a65),
};

function groundCoverAt(cover: NonNullable<CampusScene['groundCover']>, x: number, y: number) {
  const [west, south, east, north] = cover.bounds;
  const [columns, rows] = cover.size;
  return [
    THREE.MathUtils.clamp((x - west) / (east - west) * columns - .5, 0, columns - 1),
    THREE.MathUtils.clamp((north - y) / (north - south) * rows - .5, 0, rows - 1),
  ];
}

function groundTint(cover: CampusScene['groundCover'], x: number, y: number) {
  if (!cover) return groundTones['.'].clone();
  const [u, v] = groundCoverAt(cover, x, y);
  const [column, row] = [Math.floor(u), Math.floor(v)];
  const tone = (i: number, j: number) => groundTones[cover.rows[j]?.[i]] ?? groundTones['.'];
  return tone(column, row).clone().lerp(tone(Math.ceil(u), row), u - column)
    .lerp(tone(column, Math.ceil(v)).clone().lerp(tone(Math.ceil(u), Math.ceil(v)), u - column), v - row);
}

function createTerrain(scene: CampusScene) {
  const mesh = new MeshBuilder();
  const [columns, rows] = scene.terrain.size;
  const [west, south, east, north] = scene.terrain.bounds;
  const heightAt = (x: number, y: number) => scene.terrain.heights[
    THREE.MathUtils.clamp(y, 0, rows - 1) * columns + THREE.MathUtils.clamp(x, 0, columns - 1)
  ];
  const points: Vertex[] = [];
  const tints: THREE.Color[] = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      const px = west + (east - west) * x / (columns - 1);
      const py = north - (north - south) * y / (rows - 1);
      points.push(vertex([px, py], heightAt(x, y)));
      const dx = (heightAt(x + 1, y) - heightAt(x - 1, y)) / 2;
      const dy = (heightAt(x, y + 1) - heightAt(x, y - 1)) / 2;
      const grain = Math.sin(x * 25.47 + y * 39.19) * .025;
      const shade = THREE.MathUtils.clamp((dx * .6 - dy * .7) * .04, -.16, .16);
      tints.push(groundTint(scene.groundCover, px, py).multiplyScalar(1 + grain + shade));
    }
  }
  for (let y = 0; y < rows - 1; y++) {
    for (let x = 0; x < columns - 1; x++) {
      const a = y * columns + x, b = a + 1, d = a + columns, c = d + 1;
      mesh.triangle(points[a], points[b], points[c], tints[a], tints[b], tints[c]);
      mesh.triangle(points[a], points[c], points[d], tints[a], tints[c], tints[d]);
    }
  }
  return mesh.chunked();
}

function createSurfaces(scene: CampusScene) {
  const mesh = new MeshBuilder();
  const lakes = new MeshBuilder();
  const paint = groundPainter(mesh, scene.terrain);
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
    // OSM park boundaries describe a place, often including paved paths and plazas.
    if (scene.groundCover && (land.kind === 'green' || land.kind === 'wood')) continue;
    const waterLevel = scene.waterLevels?.[land.id];
    if (waterLevel !== undefined) {
      for (const polygon of land.polygons) {
        for (const [a,b,c] of triangulate(polygon)) {
          lakes.triangle(vertex(a,waterLevel),vertex(b,waterLevel),vertex(c,waterLevel),color(0x70979a));
          const area = Math.abs((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]))/2;
          const longest = Math.max(closeTo(a,b),closeTo(a,c),closeTo(b,c));
          for (let i=0;i<Math.floor(area/93);i++) {
            let u=(.23+i*.618034)%1, v=(.37+i*.414214)%1;
            if (u+v>1) { u=1-u; v=1-v; }
            const x=a[0]+u*(b[0]-a[0])+v*(c[0]-a[0]), y=a[1]+u*(b[1]-a[1])+v*(c[1]-a[1]);
            // Bound the highlight by its distance to all three triangle edges.
            const reach=Math.min(2.3, Math.min(u,v,1-u-v)*area/longest);
            if (reach<.45) continue;
            mesh.quad(vertex([x-reach,y],waterLevel+.012),vertex([x-reach*.22,y+.09],waterLevel+.012),
              vertex([x+reach,y+.12],waterLevel+.012),vertex([x+reach*.31,y-.02],waterLevel+.012),color(0x89a9a7));
          }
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
        if (land.kind === 'green') paint([...face], raise, tint);
        else triangle(...face, tint, raise, 5);
      }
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
    const rise = detail.rise ?? 1;
    const hedge = detail.hedgeHeight ?? 0;
    if (!hedge) {
      for (const face of triangulate([ring])) paint([...face], rise, tint);
      continue;
    }
    const center = detail.points.reduce(([x,y],[u,v]) =>
      [x+u/detail.points.length,y+v/detail.points.length] as Point, [0,0] as Point);
    const crown = ring.map(point => interpolate(point,center,.09));
    for (const face of triangulate([crown])) paint([...face], rise + hedge, tint.clone().multiplyScalar(1.16));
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
    const water = lakes.mesh(new THREE.MeshBasicMaterial({
      vertexColors:true,side:THREE.DoubleSide,depthFunc:THREE.AlwaysDepth,
    }));
    water.renderOrder = -1;
    group.add(water);
  }
  return group;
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
    if (detail.kind === 'paving' || drawPathFinish(mesh,scene.terrain,detail)) continue;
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
        const painted = detail.tint ? new THREE.Color(detail.tint) : color(0xeae6d9);
        const rise = detail.rise ?? 1.20;
        const floor = detail.floor;
        const slots = Math.max(1,Math.round(length/2.65));
        const stripe = (from: Point,to: Point) => {
          if (floor === undefined) groundStripe(mesh,scene,from,to,.13,rise,painted);
          else {
            const [a,b,c,d] = stroke(from,to,.13).map(point => vertex(point,floor+.016));
            mesh.quad(a,b,c,d,painted);
          }
        };
        stripe(a,b);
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

function roadWidth(kind: string) {
  if (kind.startsWith('primary')) return 13;
  if (kind.startsWith('secondary')) return 10;
  if (kind === 'service' || kind === 'residential' || kind.startsWith('tertiary')) return 6.5;
  return 3.1;
}

function createRoads(scene: CampusScene) {
  const mesh = new MeshBuilder();
  const paint = groundPainter(mesh, scene.terrain);
  const coveredRoads = new Set(scene.streets?.coveredRoads);
  function join(point: Point, radius: number) {
    return Array.from({length: 12}, (_, index): Point => {
      const angle = index * Math.PI / 6;
      return [point[0] + Math.cos(angle) * radius, point[1] + Math.sin(angle) * radius];
    });
  }
  for (const road of scene.roads) {
    if (road.id === courtyardRoadId && hasPavedCourtyard(scene,road.points)) continue;
    if (coveredRoads.has(road.id)) continue;
    const profile = scene.streets?.roads[road.id];
    const width = profile?.width ?? roadWidth(road.kind);
    const shoulder = profile?.sidewalk ?? .8;
    const path = width < 4;
    const pavement = color(profile ? 0x515957 : path ? 0xc9b99e : 0x59635e);
    const curb = color(path ? 0xb7b698 : 0xc3bca9);
    const marking = color(0xdfd9b1);
    // Round off bends and caps on the terrain itself. Independent strips leave triangular gaps.
    for (const point of road.points) {
      paint(join(point, width / 2 + shoulder), .84, curb);
      paint(join(point, width / 2), .93, pavement);
    }
    for (let i = 1; i < road.points.length; i++) {
      const a = road.points[i - 1], b = road.points[i];
      const length = closeTo(a, b);
      if (length < 0.02) continue;
      paint(stroke(a, b, width + 2 * shoulder), .84, curb);
      paint(stroke(a, b, width), .93, pavement);
      if (profile) {
        const nx = (b[1] - a[1]) / length, ny = (a[0] - b[0]) / length;
        const offset = ([x,y]: Point, d: number): Point => [x + nx * d, y + ny * d];
        for (const side of [-1,1]) {
          const middle = (width + shoulder) / 2 * side;
          const sidewalk = profile.fourLanes ? 1.1 : 1.025;
          paint(stroke(offset(a,middle),offset(b,middle),shoulder),sidewalk,curb);
          addCurb(mesh,scene,offset(a,width * .5 * side),offset(b,width * .5 * side),.15,.91,sidewalk - .91 + .015);
          if (profile.edgeLines) {
            const edge = side * (width / 2 - .48);
            paint(stroke(offset(a,edge),offset(b,edge),.12),.964,color(0xe5e3d5));
          }
          if (profile.fourLanes) {
            paint(stroke(offset(a,side * .19),offset(b,side * .19),.155),.977,color(0xe1ba50));
            paint(stroke(offset(a,side * (width / 2 - .33)),offset(b,side * (width / 2 - .33)),.12),.977,marking);
            const laneDivider = side * (width / 4);
            for (let start = 2.3; start < length - 1.5; start += 8.4) {
              const from = offset(interpolate(a,b,start / length),laneDivider);
              const to = offset(interpolate(a,b,Math.min(length - .4,start + 3.15) / length),laneDivider);
              paint(stroke(from,to,.145),.978,marking);
            }
          }
        }
        if (profile.centerLine) paint(stroke(a,b,.13),.958,color(0xbfa35e));
      } else if (width >= 10) {
        for (let start = 3; start + 2.3 < length - 2; start += 9) {
          paint(stroke(interpolate(a, b, start / length), interpolate(a, b, (start + 2.3) / length), .24), 1.03, marking);
        }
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

function segmentClearance(paths: {points: Point[]; radius: number}[]) {
  const segments = paths.flatMap(({points,radius}) => points.slice(1).map(([x,y],i) => {
    const [ax,ay] = points[i], dx = x-ax, dy = y-ay;
    return {ax,ay,dx,dy,squared: dx*dx+dy*dy || 1,radius,
      west:Math.min(x,ax)-radius,east:Math.max(x,ax)+radius,
      south:Math.min(y,ay)-radius,north:Math.max(y,ay)+radius};
  }));
  return ([x,y]: Point, inset=0) => !segments.some(s => {
    if (x<s.west || x>s.east || y<s.south || y>s.north) return false;
    const along = THREE.MathUtils.clamp(((x-s.ax)*s.dx+(y-s.ay)*s.dy)/s.squared,0,1);
    return Math.hypot(x-s.ax-along*s.dx,y-s.ay-along*s.dy) < s.radius-inset;
  });
}

function createTrees(scene: CampusScene) {
  type Tree = {point: Point; type: TreeForm; pit?: boolean | 'grate'; size?: number};
  const points: Tree[] = [];
  const buildings = scene.buildings.filter(b => b.status !== 'demolished' && !b.duplicateOf)
    .flatMap(b => b.polygons.map(polygon => {
      const xs = polygon[0].map(p => p[0]), ys = polygon[0].map(p => p[1]);
      return {polygon, west: Math.min(...xs), east: Math.max(...xs), south: Math.min(...ys), north: Math.max(...ys)};
    }));
  const replacedPitch = new Set(scene.sportSurfaceLandIds);
  const noPlanting = scene.land.filter((land) => ['water', 'pitch', 'coast', 'sand'].includes(land.kind) && !replacedPitch.has(land.id));
  const sports = (scene.sportsGrounds ?? []).filter(({buildingId}) => !buildingId).map(({plan}) => boxRing(plan));
  const woods = scene.land.filter((land) => land.kind === 'wood');
  const courtyard = scene.roads.find((road) => road.id === courtyardRoadId);
  const details = scene.groundDetails ?? [];
  const pavedAreas = details.filter(detail => detail.kind === 'paving');
  const streetSurfaces = [...(scene.streets?.surfaces ?? [])].sort((a, b) => b.rise - a.rise);
  const plantingSurface = (surface: typeof streetSurfaces[number]) => ['turf', 'planting', 'mulch', 'dormant'].includes(surface.material);
  const surfaceAt = (point: Point) => streetSurfaces.find(({outline}) => insideRing(point, outline));
  const planterAt = (point: Point) => scene.streets?.planters?.find(({at}) => closeTo(at, point) < .35);
  const pavedTerraces = (scene.site?.terraces ?? []).filter(terrace => terrace.paving !== 'turf');
  const plantedTerraces = (scene.site?.terraces ?? []).filter(terrace => terrace.paving === 'turf');
  const clearOfRoads = segmentClearance([
    ...scene.roads.map(({id,points,kind}) => ({points, radius:(scene.streets?.roads[id]?.width ?? roadWidth(kind)) / 2 + 3})),
    ...details.flatMap(detail => detail.kind === 'paving' ? [] : [{points:detail.points,radius:Math.abs(detail.width)/2+2.5}]),
  ]);
  const clearOfPaths = segmentClearance([
    ...(scene.site?.stonePaths ?? []).map(p => ({points:p.points,radius:p.width/2+.65})),
    ...(scene.site?.railings ?? []).map(p => ({points:p.points,radius:.78})),
    ...(scene.site?.stairs ?? []).map(p => ({points:[p.lower,p.upper],radius:p.width/2+.35})),
  ]);
  const fixtureBases = (scene.fixtures ?? []).filter(f => f.kind !== 'plaza-star' && f.kind !== 'plaza-compass')
    .map(f => boxRing([...f.at,f.width+.5,f.depth+.5,f.bearing]));
  const [west, south, east, north] = scene.terrain.bounds;
  const random = (x: number, y: number) => {
    const n = Math.sin(x * 83.78 + y * 127.1) * 43758.5453;
    return n - Math.floor(n);
  };
  const inPolygons = (point: Point, polygons: Polygon[]) => polygons.some(
    ([outer, ...holes]) => insideRing(point, outer) && !holes.some((hole) => insideRing(point, hole)),
  );
  function canPlant(point: Point, type: Tree['type'], inPlanter = false) {
    const surface = surfaceAt(point);
    return !buildings.some(b => point[0] >= b.west && point[0] <= b.east && point[1] >= b.south && point[1] <= b.north && inPolygons(point,[b.polygon])) &&
      !noPlanting.some((land) => inPolygons(point, land.polygons)) &&
      !sports.some((ring) => insideRing(point, ring)) &&
      !(courtyard && insideRing(point, courtyard.points)) &&
      !pavedAreas.some(({points}) => insideRing(point, points)) &&
      (inPlanter || !surface || plantingSurface(surface)) &&
      !pavedTerraces.some(({outline}) => insideRing(point, outline)) &&
      clearOfPaths(point) && !fixtureBases.some(r => insideRing(point,r)) &&
      clearOfRoads(point, inPlanter ? 2.8 : type === 'street-tree' ? 1.5 : type === 'hedge' ? 1.3 : 0);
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
  const planted = points.slice();
  const cover = scene.groundCover;
  const step = cover ? 9.6 : 13.5;
  for (let x = west + 26; x < east - 26; x += step) {
    for (let y = south + 26; y < north - 26; y += step) {
      const point: Point = [x + random(x, y) * step, y + random(y, x) * step];
      const ground = groundHeight(scene.terrain, ...point);
      if (ground < 2 || random(y * 2, x) < .22) continue;
      const [column, row] = cover ? groundCoverAt(cover, ...point).map(Math.round) : [0, 0];
      const wooded = cover ? cover.rows[row]?.[column] === 'w' : woods.some((land) => inPolygons(point, land.polygons));
      if (!wooded) continue;
      // A classified forest cell can overlap a recently landscaped courtyard.
      if (surfaceAt(point) || plantedTerraces.some(t => insideRing(point,t.outline))) continue;
      const type = random(y, x) < .34 ? 'conifer' : 'deciduous';
      if (!canPlant(point, type) || planted.some((tree) => closeTo(point, tree.point) < 5)) continue;
      // Adjacent wooded cells support a closed canopy. Keep scattered edge trees smaller.
      const interior = cover && [[-1,0],[1,0],[0,-1],[0,1]].every(
        ([dx,dy]) => cover.rows[row+dy]?.[column+dx] === 'w');
      points.push({point, type, size:(interior ? 4.8 : 3.3) + 1.7 * random(x,-y)});
    }
  }
  const tiles = new Map<string, Tree[]>();
  for (const tree of points) {
    const key = tree.type + ':' + tileKey(...tree.point);
    const tile = tiles.get(key);
    if (tile) tile.push(tree);
    else tiles.set(key, [tree]);
  }
  const models = new Map<TreeForm, THREE.BufferGeometry>();
  const material = new THREE.MeshLambertMaterial({flatShading: true, vertexColors: true});
  const forest = new THREE.Group();
  const pose = new THREE.Object3D();
  const variation = new THREE.Color();
  const shadows = new MeshBuilder();
  const pits = new MeshBuilder();
  const paintPit = groundPainter(pits,scene.terrain);
  const shadowTint = color(0x324137);
  for (const tile of tiles.values()) {
    const form = tile[0].type;
    let geometry = models.get(form);
    if (!geometry) {
      geometry = treeGeometry(form);
      models.set(form, geometry);
    }
    const instances = new THREE.InstancedMesh(geometry, material, tile.length);
    instances.name = form;
    tile.forEach(({point, pit, size: specified}, i) => {
      const [x,y] = point;
      const surface = surfaceAt(point);
      const planter = planterAt(point);
      const rise = pit ? Math.max(surface?.rise ?? 1.026,pit==='grate' ? 1.105 : 0) + .02 : planter ? planter.base + planter.height : surface && plantingSurface(surface) ? surface.rise : 0;
      const terrace = plantedTerraces.find(t => insideRing(point,t.outline));
      const base = terrace?.height ?? groundHeight(scene.terrain,x,y) + rise;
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
      const shade = .8 + .2 * random(x,-y);
      instances.setColorAt(i,variation.setRGB(shade,shade * (.94+.06*random(y,x)),shade * .95));
      // Small contact shadows follow the slope. Keep shoreline shadows off lake water.
      if (form === 'hedge' || !insideRing(point,scene.boundary)) return;
      const radius = size * (form === 'winter-tree' ? .31 : form === 'pollard' ? .48 : .93);
      const offset = radius * .27;
      const shadePoint = (angle: number) => {
        const p: Point = [x+offset+Math.cos(angle)*radius,y+offset*.65+Math.sin(angle)*radius*.73];
        return vertex(p,terrace?.height !== undefined ? base+.021 : groundHeight(scene.terrain,...p)+rise+.024);
      };
      const first = shadePoint(0);
      for (let j=1;j<6;j++) shadows.triangle(first,shadePoint(j*Math.PI*2/7),shadePoint((j+1)*Math.PI*2/7),shadowTint);
    });
    forest.add(instances);
  }
  forest.add(pits.chunked());
  forest.add(shadows.chunked(new THREE.MeshBasicMaterial({
    vertexColors:true, side:THREE.DoubleSide, transparent:true, opacity:.22, depthWrite:false,
  })));
  return forest;
}

export function createWorld(model: CampusScene) {
  const scene = new THREE.Scene();
  scene.background = color(0xdde4d7);
  const sunshine = new THREE.DirectionalLight(0xffead2, 1.65);
  sunshine.position.set(-600, 900, 430);
  scene.add(new THREE.HemisphereLight(0xfffbec, 0x758f73, 1.85), sunshine);
  const terrain = createTerrain(model);
  terrain.children.forEach(tile => { tile.renderOrder = -2; });
  if (model.site) terrain.add(createSiteMesh(model));
  const doors = createEntranceMesh(model);
  const groups = createBuildings(model,doors.entrances);
  scene.add(terrain, createSurfaces(model), createRoads(model), createGroundDetails(model), createStreetDetails(model),
    createBuildingShadows(model), ...groups.map((group) => group.mesh), doors.mesh, createFixtures(model), createTrees(model));
  return { scene, groups, terrain, doors };
}
