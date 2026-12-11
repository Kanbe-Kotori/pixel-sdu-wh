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
      const cutter=counterclockwise(points),box=bounds(cutter);
      parts=parts.flatMap(part=>overlaps(bounds(part),box) ? outside(part,cutter) : [part]);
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
