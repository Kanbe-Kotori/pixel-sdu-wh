import type {CampusScene,Point,StreetDetails} from '../../../packages/contracts/scene';
import {modelScale,volumePolygons} from '../../../packages/contracts/architecture';
import {triangulate} from './mesh';
import {bounds,outside} from './site-paving';
import {sidewalkBoundary} from './road-layout';

type Surface=StreetDetails['surfaces'][number];
type Extent=ReturnType<typeof bounds>;
const cached=new WeakMap<CampusScene,Map<Surface,Point[][]>>();
const overlaps=(a:Extent,b:Extent)=>a.west<b.east && a.east>b.west && a.south<b.north && a.north>b.south;

function faces(outline:Point[]) {
  return triangulate([[...outline,outline[0]]]).map(face=>[...face]);
}

function counterclockwise(points:Point[]) {
  const area=points.reduce((sum,p,i)=>{
    const q=points[(i+1)%points.length];return sum+p[0]*q[1]-p[1]*q[0];
  },0);
  return area<0 ? [...points].reverse() : points;
}

function subtract(parts:Point[][],points:Point[]) {
  const cutter=counterclockwise(points),extent=bounds(cutter);
  return parts.flatMap(part=>overlaps(bounds(part),extent) ? outside(part,cutter) : [part]);
}

// Broad paving often continues beneath a small inset. Within a centimetre the
// depth buffer can alternate between them, especially from the overview camera.
// Use the same upper face (first on ties) as groundFinishes. Road and slab
// cutouts apply equally to both faces and are handled by the painter afterwards.
export function insetPaving(surfaces:Surface[]) {
  const layers=surfaces.filter(s=>s.material!=='asphalt' && !s.hedgeHeight)
    .map(surface=>({surface,box:bounds(surface.outline)}))
    .sort((a,b)=>b.surface.rise-a.surface.rise);
  const exposed=new Map<Surface,Point[][]>();
  for (const [i,{surface,box}] of layers.entries()) {
    let parts:Point[][]|undefined;
    for (let j=i-1;j>=0;j--) {
      const above=layers[j];
      if (above.surface.rise-surface.rise>.01+Number.EPSILON) break;
      if (!overlaps(box,above.box)) continue;
      parts ??= faces(surface.outline);
      for (const face of faces(above.surface.outline)) {
        parts=subtract(parts,face);
      }
      if (!parts.length) break;
    }
    if (parts) exposed.set(surface,parts);
  }
  return exposed;
}

// An asphalt court may enclose a planting island or continue beneath an open
// gallery. Keep those openings in the court surface when cutting its footprint.
export function asphaltAprons(scene:CampusScene) {
  const stored=cached.get(scene);
  if (stored) return stored;
  const result=new Map<Surface,Point[][]>();
  const surfaces=scene.streets?.surfaces ?? [];
  for (const apron of surfaces.filter(surface=>surface.material==='asphalt')) {
    const extent=bounds(apron.outline);
    let parts=faces(apron.outline);
    const cut=(points:Point[])=>{
      parts=subtract(parts,points);
    };
    for (const surface of surfaces) {
      if (surface.material==='asphalt' || surface.rise+(surface.hedgeHeight ?? 0)<apron.rise ||
          !overlaps(extent,bounds(surface.outline))) continue;
      for (const face of faces(surface.outline)) for (const piece of sidewalkBoundary(scene,face)) cut(piece);
    }
    for (const building of scene.buildings) {
      if (!building.campus || building.status==='demolished' || building.duplicateOf) continue;
      const scale=modelScale(building);
      const solids=building.model ? building.model.volumes.filter(v=>(v.bottom ?? 0)*scale<1.8 && v.top*scale>.3)
        .flatMap(v=>volumePolygons(building,v)) : building.polygons;
      const passageFaces=(building.model?.passages ?? []).filter(r=>overlaps(extent,bounds(r)))
        .flatMap(faces).map(counterclockwise);
      for (const poly of solids) {
        if (!overlaps(extent,bounds(poly[0]))) continue;
        for (const triangle of triangulate(poly)) {
          let pieces=[[...triangle]];
          for (const opening of passageFaces) pieces=pieces.flatMap(p=>outside(p,opening));
          for (const piece of pieces) cut(piece);
        }
      }
    }
    result.set(apron,parts);
  }
  cached.set(scene,result);
  return result;
}
