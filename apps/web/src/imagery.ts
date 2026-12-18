import * as THREE from 'three';
import { projectLonLat, type CampusScene, type Point } from '../../../packages/contracts/scene';

// Projected rasters may specify their true top-left, top-right and bottom-left corners.
export type Bounds = { west:number; east:number; north:number; south:number; corners?:[Point,Point,Point] };

function mercator(lat: number) {
  return Math.asinh(Math.tan(lat * Math.PI / 180));
}

export async function readLocalImagery(files: FileList | File[]) {
  const list = Array.from(files);
  const metadata = list.find((file) => file.name.toLowerCase().endsWith('.json'));
  const image = list.find((file) => /\.(jpe?g|png|webp)$/i.test(file.name));
  if (!metadata || !image) throw new Error('请一起选择影像文件和 JSON 范围文件。');
  const bounds: Bounds = JSON.parse(await metadata.text());
  if (!bounds || ![bounds.west, bounds.east, bounds.north, bounds.south].every(Number.isFinite) ||
      bounds.west >= bounds.east || bounds.south >= bounds.north ||
      (bounds.corners && (!Array.isArray(bounds.corners) || bounds.corners.length!==3 ||
        !bounds.corners.every(p=>Array.isArray(p) && p.length===2 && p.every(Number.isFinite)))) ||
      bounds.west < -180 || bounds.east > 180 || bounds.south < -85 || bounds.north > 85) {
    throw new Error('影像范围文件无效。');
  }
  const blob = URL.createObjectURL(image);
  const element = new Image();
  try {
    element.src = blob;
    await element.decode();
  } catch {
    throw new Error('影像无法打开。');
  } finally {
    URL.revokeObjectURL(blob);
  }
  return { image: element, bounds };
}

export function makeImageryScene(model: CampusScene, image: HTMLImageElement, bounds: Bounds, outlinesEnabled=true) {
  const texture = new THREE.Texture(image);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  const [south, north] = [mercator(bounds.south), mercator(bounds.north)];
  const geometry = new THREE.PlaneGeometry(1, 1, 16, 16);
  const uv = geometry.getAttribute('uv');
  const points = geometry.getAttribute('position');
  for (let i = 0; i < points.count; i++) {
    const long = bounds.west + (bounds.east - bounds.west) * uv.getX(i);
    const lat = Math.atan(Math.sinh(south + (north - south) * uv.getY(i))) * 180 / Math.PI;
    const [a,b,c] = bounds.corners ?? [];
    const coords:Point = a && b && c ? [
      a[0]+uv.getX(i)*(b[0]-a[0])+(1-uv.getY(i))*(c[0]-a[0]),
      a[1]+uv.getX(i)*(b[1]-a[1])+(1-uv.getY(i))*(c[1]-a[1]),
    ] : [long,lat];
    const [x, y] = projectLonLat(coords, model.origin);
    points.setXYZ(i, x, 0, -y);
  }
  geometry.computeBoundingSphere();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x273b30);
  scene.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide })));
  if (!outlinesEnabled) return scene;
  const inside: number[] = [], outside: number[] = [];
  for (const building of model.buildings) {
    if (building.duplicateOf || building.status === 'demolished') continue;
    const paths = building.campus ? inside : outside;
    const line = (from: Point, to: Point) => paths.push(from[0], 1, -from[1], to[0], 1, -to[1]);
    for (const polygon of building.polygons) {
      for (const ring of polygon) {
        for (let i = 1; i < ring.length; i++) line(ring[i - 1], ring[i]);
      }
    }
  }
  const outlines = (paths: number[], color: number) => new THREE.LineSegments(
    new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(paths, 3)),
    new THREE.LineBasicMaterial({color}),
  );
  const outsideOutline = outlines(outside,0xb4bea5);
  outsideOutline.name = 'reference-outside';
  scene.add(outlines(inside,0xffcc82),outsideOutline);
  return scene;
}
