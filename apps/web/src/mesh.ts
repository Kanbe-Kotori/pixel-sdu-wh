import * as THREE from 'three';
import type {Point, Polygon} from '../../../packages/contracts/scene';

export type Vertex = [x: number, y: number, z: number];
const shadeMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
export const color = (hex: number) => new THREE.Color(hex);

export class MeshBuilder {
  coordinates: number[] = [];
  colors: number[] = [];
  readonly buildingDetails: THREE.Object3D[] = [];

  // Only architecture batches need the extra attribute. Plain walls use 0,
  // windows use 1 with local pane coordinates, exposed roof surfaces use 2.
  private finishes:number[] = [];

  markRoof(start:number) {
    this.padFinish(start);
    while (this.finishes.length<this.coordinates.length) this.finishes.push(0,0,2);
  }

  private padFinish(start:number) {
    while (this.finishes.length<start*9) this.finishes.push(0,0,0);
  }

  markGlass(panes:number) {
    this.padFinish(this.count-2);
    this.finishes.push(0,0,1, panes,0,1, panes,1,1, 0,0,1, panes,1,1, 0,1,1);
  }

  buildingMesh(material:THREE.MeshLambertMaterial) {
    this.padFinish(this.count);
    const geometry=this.geometry();
    geometry.setAttribute('finish',new THREE.Float32BufferAttribute(this.finishes,3));
    const building=new THREE.Mesh(geometry,material);
    for (const detail of this.buildingDetails) building.add(detail);
    return building;
  }

  get count() {
    return this.coordinates.length / 9;
  }

  triangle(a: Vertex, b: Vertex, c: Vertex, tint: THREE.Color, tintB = tint, tintC = tint) {
    this.coordinates.push(...a, ...b, ...c);
    this.colors.push(tint.r, tint.g, tint.b, tintB.r, tintB.g, tintB.b, tintC.r, tintC.g, tintC.b);
  }

  quad(a: Vertex, b: Vertex, c: Vertex, d: Vertex, tint: THREE.Color) {
    this.triangle(a, b, c, tint);
    this.triangle(a, c, d, tint);
  }

  private geometry() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.coordinates, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    return geometry;
  }

  mesh(material = shadeMaterial) {
    return new THREE.Mesh(this.geometry(), material);
  }

  chunked(material = shadeMaterial) {
    const chunks = new Map<string, MeshBuilder>();
    for (let i = 0; i < this.coordinates.length; i += 9) {
      const x = (this.coordinates[i] + this.coordinates[i + 3] + this.coordinates[i + 6]) / 3;
      const z = (this.coordinates[i + 2] + this.coordinates[i + 5] + this.coordinates[i + 8]) / 3;
      const key = tileKey(x, z);
      let chunk = chunks.get(key);
      if (!chunk) {
        chunk = new MeshBuilder();
        chunks.set(key, chunk);
      }
      for (let j = i; j < i + 9; j++) {
        chunk.coordinates.push(this.coordinates[j]);
        chunk.colors.push(this.colors[j]);
      }
    }
    const group = new THREE.Group();
    group.add(...[...chunks.values()].map((chunk) => chunk.mesh(material)));
    return group;
  }
}

export const tileKey = (x: number, y: number) => Math.floor(x / 240) + ':' + Math.floor(y / 240);
export const closeTo = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const vertex = ([x, y]: Point, height: number): Vertex => [x, height, -y];
export const interpolate = (a: Point, b: Point, t: number): Point => [
  a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t,
];

export function triangulate(polygon: Polygon) {
  const vectors = polygon.map((ring) => ring.slice(0, -1).map(([x, y]) => new THREE.Vector2(x, y)));
  const faces = THREE.ShapeUtils.triangulateShape(vectors[0], vectors.slice(1));
  const points = vectors.flat().map((point): Point => [point.x, point.y]);
  return faces.map(([a, b, c]) => [points[a], points[b], points[c]] as const);
}

