import type {SeasonChange} from './environment/seasons';
import {Group, type Color} from 'three';
import {groundHeight, type CampusScene, type Point} from '../../../packages/contracts/scene';
import {MeshBuilder,closeTo,color,interpolate,vertex} from './mesh';
import {bounds,outside,siteGroundPainter} from './site-paving';
import {walkRise,roadRise,streetEdge} from '../../../packages/contracts/roads';
import {sectionsOf,type Section} from './road-layout';
import {texturedPaving} from './street-details';
import {stroke} from './ground-painter';
import {createKerbs} from './kerbs';
import {asphaltAprons} from './apron-layout';

export function createRoads(scene:CampusScene,seasonal:SeasonChange[],skip?:string) {
  const mesh=new MeshBuilder(), tiles=new MeshBuilder(), pavers=new MeshBuilder();
  const paint=siteGroundPainter(mesh,scene), tile=siteGroundPainter(tiles,scene), pave=siteGroundPainter(pavers,scene);
  const asphalt=color(0x515957), path=color(0xc9b99e), curb=color(0xbcb8ac);
  const concrete=color(0xb5afa1);
  const white=color(0xe4dfce), yellow=color(0xc6a357), neutral=color(0xffffff);
  const kerbs=createKerbs(scene);
  const bricks=new MeshBuilder(), rubber=new MeshBuilder(), blue=new MeshBuilder();
  const interlocking=new MeshBuilder(), blockWalk=siteGroundPainter(interlocking,scene);
  const blueWalk=siteGroundPainter(blue,scene);
  const brickWalk=siteGroundPainter(bricks,scene),trackWalk=siteGroundPainter(rubber,scene);
  const grate=color(0x41494a),bar=color(0x818585);
  const crossings=(scene.streets?.crossings ?? []).map(({from,to,width})=>{
    const points=stroke(from,to,width+.4);
    return {points,box:bounds(points),mid:interpolate(from,to,.5),width};
  });
  const sections=sectionsOf(scene).filter(section=>section.road!==skip);
  // Count arms at shared survey points, including turns where the same road ID continues.
  const junctions=new Map<string,{arms:number;radius:number}>();
  const ends=(s:Section)=>s.band(0,0).slice(0,2);
  const keyOf=([x,y]:Point)=>[Math.round(x*1000),Math.round(y*1000)].join(',');
  for (const s of sections) if (s.width>=4) for (const end of ends(s)) {
    const key=keyOf(end);
    const node=junctions.get(key) ?? {arms:0,radius:0};
    node.arms++;
    node.radius=Math.max(node.radius,s.width/2);
    junctions.set(key,node);
  }
  const aprons=[...asphaltAprons(scene)].filter(([surface])=>surface.driveway || surface.rise>=.93)
    .flatMap(([{rise,driveway},parts])=>parts.map(points=>({points,rise,driveway,box:bounds(points)})));
  for (const s of sections) {
    const {width,sidewalk,profile,band,length}=s, half=width/2;
    const nearby=sections.filter(o=>!(o.road===s.road && Math.abs(o.index-s.index)<=1) &&
      o.box.west<s.box.east && s.box.west<o.box.east && o.box.south<s.box.north && s.box.south<o.box.north);
    const higher=(o:Section)=>o.width>width || (o.width===width && (o.order<s.order || (o.order===s.order && o.index<s.index)));
    // Asphalt owns the junction. For footpaths, end the surface at the outer walk.
    // For driveways, cut the raised walk only to the far edge of the intersecting asphalt.
    const roadCuts=nearby.filter(higher).map(o=>width<4 && o.width>=4 ? o.outline : o.roadbed);
    const junctionCuts=nearby.filter(o=>width<4 || o.width>=4).map(o=>higher(o) ? o.outline : o.roadbed);
    const markingCuts=nearby.filter(o=>o.width>=4).map(o=>o.roadbed);
    const zebras=crossings.filter(({box})=>box.west<s.box.east && box.east>s.box.west &&
      box.south<s.box.north && box.north>s.box.south);
    const crossingCuts=zebras.map(c=>c.points);
    const mouths=aprons.filter(apron=>
      apron.box.west<s.box.east && apron.box.east>s.box.west &&
      apron.box.south<s.box.north && apron.box.north>s.box.south);
    for (const apron of mouths) {
      roadCuts.push(apron.points);
      markingCuts.push(apron.points);
    }
    function pieces(poly:Point[],cuts:Point[][]) {
      let parts=[poly];
      for (const cutter of cuts) parts=parts.flatMap(part=>outside(part,cutter));
      return parts;
    }
    const unmarked=profile?.concreteSections?.includes(s.index);
    const finish=unmarked || profile?.surface==='concrete' ? concrete :
      width<4 && profile?.surface!=='asphalt' ? path : asphalt;
    for (const poly of pieces(s.roadbed,roadCuts)) paint(poly,roadRise,finish);
    for (const sign of [-1,1]) {
      const edge=streetEdge(s,sign),level=walkRise(s,sign);
      const walkCuts=[...junctionCuts,...mouths.filter(a=>a.driveway || a.rise>=level).map(a=>a.points)];
      if(width>=4 && edge.width && sidewalk>=edge.width) {
        const kerbCuts=[...walkCuts,...crossingCuts,...nearby.filter(o=>o.width<4).map(o=>o.roadbed)];
        const strip=(l:number,r:number)=>sign>0 ? band(half+r,half+l) : band(-half-l,-half-r);
        const lip=strip(0,edge.width);
        const [a,b]=sign>0 ? lip : [lip[3],lip[2]];
        for(const part of pieces(lip,kerbCuts)) kerbs.draw(part,a,b,level,edge);
        if(edge.kind==='avenue') {
          for(const part of pieces(strip(-.16,0),[...kerbCuts,...roadCuts])) paint(part,roadRise+.009,grate);
        } else if (edge.kind==='drain') {
          // Recessed inlets along the blue-tiled avenue. Keep crossings clear.
          const offset=sign*(half-.28);
          for(let x=9;x<length-2;x+=24) {
            const slot=(at:number,w:number)=>pieces(band(offset+.22,offset-.22,at/length,(at+w)/length),[...kerbCuts,...roadCuts]);
            for(const part of slot(x,.78)) paint(part,roadRise+.012,grate);
            for(let j=1;j<8;j++) for(const part of slot(x+j*.095,.035)) paint(part,roadRise+.021,bar);
          }
        }
      }
      const lo=sign*half, hi=sign*(half+sidewalk);
      for (const poly of pieces(band(Math.max(lo,hi),Math.min(lo,hi)),walkCuts)) {
        if (edge.kind==='open') paint(poly,level,finish);
        else if (edge.paving==='brick') brickWalk(poly,level,neutral);
        else if (edge.paving==='interlocking') blockWalk(poly,level,neutral);
        else if (edge.paving==='rubber') trackWalk(poly,level,neutral);
        else if (edge.paving==='blue') pave(poly,level,neutral);
        else if (profile?.fourLanes || width>=4 && sidewalk>=.8) tile(poly,level,neutral);
        else paint(poly,level,curb);
        // Close exposed curb faces along the actual cut, including a junction mouth.
        for (const [i,a] of poly.entries()) {
          const b=poly[(i+1)%poly.length], n=Math.ceil(closeTo(a,b)/4);
          for (let j=0;j<n;j++) {
            const p=interpolate(a,b,j/n),q=interpolate(a,b,(j+1)/n);
            const h=groundHeight(scene.terrain,...p), k=groundHeight(scene.terrain,...q);
            mesh.quad(vertex(p,h+.88),vertex(q,k+.88),vertex(q,k+level),vertex(p,h+level),curb);
          }
        }
      }
      if (edge.paving==='blue') for (const inset of [.42,sidewalk-.27]) {
        const mid=sign*(half+inset);
        for (const poly of pieces(band(mid+.14,mid-.14),walkCuts)) blueWalk(poly,level+.009,neutral);
      }
    }
    if (unmarked || width<4) continue;
    // At a bend a side road can leave a short, diagonal tip on the far edge of the junction.
    const [head,tail]=ends(s).map(end=>{
      const node=junctions.get(keyOf(end));
      if (!node || node.arms<3) return 0;
      let gap=node.radius+.4;
      // Where the crossing is at the mouth, do not leave a stub of paint between them.
      for (const {mid,width} of zebras) {
        const distance=closeTo(end,mid);
        if (distance-width/2 < node.radius+half) gap=Math.max(gap,distance);
      }
      return gap/length;
    });
    markingCuts.push(...crossingCuts);
    function stripe(offset:number,w:number,tint:Color,start=0,end=1) {
      const lo=Math.max(start,head),hi=Math.min(end,1-tail);
      if (lo>=hi) return;
      for (const poly of pieces(band(offset+w/2,offset-w/2,lo,hi),markingCuts)) paint(poly,.957,tint);
    }
    if (profile?.dashed) for(let x=1;x<length-1;x+=6)
      stripe(0,.16,yellow,x/length,Math.min(1,(x+2)/length));
    if (profile?.centerLine) stripe(0,.14,yellow);
    for (const side of [-1,1]) {
      if (profile?.edgeLines || profile?.fourLanes) {
        const setback=streetEdge(s,side).kind==='drain' ? .66 : .4;
        stripe(side*(half-setback),.13,white);
      }
      if (profile?.fourLanes) {
        stripe(side*.19,.15,yellow);
        for (let x=2;x<length-1;x+=8.4) stripe(side*width/4,.14,white,x/length,Math.min(1,(x+3.15)/length));
      }
    }
    if (!profile && width>=10) for (let x=3;x<length-2;x+=9)
      stripe(0,.21,white,x/length,Math.min(1,(x+2.3)/length));
  }
  const group=new Group();
  group.add(mesh.chunked(),kerbs.build());
  if (tiles.count) group.add(texturedPaving(tiles,'stone',seasonal));
  if (pavers.count) group.add(texturedPaving(pavers,'white-pavers',seasonal));
  if (blue.count) group.add(texturedPaving(blue,'blue-pavers',seasonal));
  if (bricks.count) group.add(texturedPaving(bricks,'brick',seasonal));
  if (interlocking.count) group.add(texturedPaving(interlocking,'interlocking',seasonal));
  if (rubber.count) group.add(texturedPaving(rubber,'red-rubber',seasonal));
  return group;
}
