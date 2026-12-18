import type {SeasonChange} from './environment/seasons';
import * as THREE from 'three';
import {siteGroundPainter} from './site-paving';
import {pedestrianPaint,roadsideIntervals} from './road-layout';
import {asphaltAprons,insetPaving} from './apron-layout';
import {nearMotorRoad,roadRise} from '../../../packages/contracts/roads';
import {groundHeight, type CampusScene, type Point, type StreetDetails} from '../../../packages/contracts/scene';
import {groundPainter, stroke} from './ground-painter';
import {closeTo, color, interpolate, MeshBuilder, triangulate, vertex} from './mesh';

type Material = StreetDetails['surfaces'][number]['material'] | 'timber' | 'masonry';

const finishes: Record<Material, {tones: string[]; seam: string; cell: number; period: number}> = {
  'blue-rubber': {tones:['#5283a0','#5587a4','#4c7998','#5887a0'],seam:'#54839e',cell:4,period:3},
  'red-rubber': {tones:['#a75754','#ac5b56','#9e5452','#b1605a'],seam:'#a75754',cell:4,period:3},
  timber: {tones:['#716653','#7b7059','#84765c','#726952'],seam:'#484739',cell:8,period:1.9},
  masonry: {tones:['#98927f','#a59e89','#928d7c','#9d9783'],seam:'#807c6c',cell:16,period:2.4},
  dormant: {tones: ['#aa966c','#ae9a6d','#9f8f64','#b19d72'], seam: '#aa966c', cell: 8, period: 4.8},
  clinker: {tones: ['#69665e','#726d64','#6d6961','#756e65'], seam: '#58574f', cell: 8, period: 1.8},
  'grass-pavers': {tones:['#969779','#858b65','#969069','#8b855e'],seam:'#a9a491',cell:8,period:1.85},
  stone: {tones: ['#d4cabe','#c1b8ac','#cec7bb','#c8bfb3'], seam: '#afa699', cell: 16, period: 2.9},
  concrete: {tones:['#aba599','#a9a396','#ada79b','#aaa49a'],seam:'#969084',cell:32,period:10},
  granite: {tones:['#a29e94','#a5a197','#a39f96','#9f9b92'],seam:'#939087',cell:16,period:3},
  'white-pavers': {tones:['#ccc5b3','#c3bdad','#d0c9b8','#c8c1af'],seam:'#77776c',cell:8,period:1.36},
  'blue-pavers': {tones:['#749cac','#81a7b6','#85aab7','#688f9f'],seam:'#647f85',cell:8,period:1.36},
  mosaic: {tones: ['#bdbaa9','#b5ae9c','#b8b7ae','#637e89'], seam: '#8f8c7e', cell: 8, period: 2.1},
  interlocking: {tones:['#ad7b65','#a6725e','#b8896c','#c39a70'], seam:'#886e5c', cell:16, period:1.1},
  brick: {tones: ['#995f4b','#a36a54','#98664f','#a56a55'], seam: '#825745', cell: 16, period: 1.55},
  turf: {tones: ['#859764','#819361','#8e9c6c','#798b58'], seam: '#859764', cell: 8, period: 6.4},
  mulch: {tones: ['#8e7c60','#81745a','#9a8867','#75694f'], seam: '#8e7c60', cell: 4, period: 5.4},
  gravel: {tones: ['#666761','#95948a','#535650','#afab9f'], seam: '#666761', cell: 4, period: 1.85},
  planting: {tones: ['#687b4e','#798854','#86965e','#5d7147'], seam: '#687b4e', cell: 8, period: 4.2},
  'ornamental-grass': {tones: ['#b57e84','#c38d94','#a6747b','#85745a'], seam: '#997e71', cell: 8, period: 3.1},
  asphalt: {tones: ['#515956','#535b58','#555c59','#4f5754'], seam: '#535b58', cell: 4, period: 3.6},
  'rubber-tiles': {tones:['#384d49','#40544c','#384e48','#3e514c'], seam:'#263532', cell:16, period:3.2},
  relief: {tones: ['#b5a07d','#bca884','#c4af8b','#baa481'], seam: '#9c886a', cell: 16, period: 17},
};

function pavingMaterial(kind: Material, palette = kind) {
  const {tones,seam} = finishes[palette];
  const {cell} = finishes[kind];
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const context = canvas.getContext('2d')!;
  context.fillStyle = seam;
  context.fillRect(0,0,64,64);
  if (kind === 'relief') {
    context.fillStyle = tones[1];
    context.fillRect(0,0,64,64);
    for (let y = -8; y < 68; y += 13) {
      for (let x = 0; x < 64; x++) {
        const sway = Math.round(Math.sin(x / 10 + y / 16) * 7 + Math.sin(x / 4.7 - y / 19) * 2.3);
        context.fillStyle = seam;
        context.fillRect(x, y + sway, 1, 1);
        context.fillStyle = tones[2];
        context.fillRect(x, y + sway + 1, 1, 1);
      }
    }
  } else if (kind === 'interlocking') {
    // The ends of each block fit into the waist of the next staggered row.
    const h=cell/2, q=cell/4;
    for(let y=0;y<=64;y+=h) {
      const row=y/h;
      for(let x=-(row%2)*h;x<64;x+=cell) {
        const col=Math.floor(x/cell);
        context.fillStyle=tones[(col+4+(row>>1))%4===0 ? 3 : (row+col+4)%3];
        context.fillRect(x,y-1,cell-1,h+1);
        context.fillStyle=seam;
        context.fillRect(x+q-1,y-1,h+1,2);
        context.fillRect(x+q-1,y+h-3,h+1,2);
      }
    }
  } else if (kind === 'rubber-tiles') {
    for (let y=0;y<64;y+=cell) for (let x=0;x<64;x+=cell) {
      context.fillStyle=tones[(x/cell+3*y/cell)%4];
      context.fillRect(x,y,cell-1,cell-1);
    }
  } else if (kind === 'grass-pavers') {
    for (let y=0;y<64;y+=cell) for (let x=0;x<64;x+=cell) {
      context.fillStyle=tones[(x/cell+3*y/cell)%4];
      context.fillRect(x+1,y+1,cell-2,cell-2);
    }
  } else if (kind === 'timber') {
    for (let y=0;y<64;y+=cell) {
      const split=(y*3+19)%64;
      context.fillStyle=tones[(y/cell)%4];
      context.fillRect(0,y,split,cell-1);
      context.fillStyle=tones[(1+y/cell)%4];
      context.fillRect(split+1,y,63-split,cell-1);
    }
  } else if (palette==='turf' || kind==='planting' || kind==='dormant') {
    // Tufts have a dark root, a pair of angled blades and a brighter tip.
    // Modulate small patches together so distant turf reads as grass.
    let seed=15679;
    const random=()=>((seed=Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
    for(let i=0;i<118;i++) {
      const x=Math.floor(random()*64),y=Math.floor(random()*64);
      context.fillStyle=tones[i%3];
      context.fillRect(x,y,3+Math.floor(random()*6),2+Math.floor(random()*3));
    }
    for(let i=0;i<76;i++) {
      const x=Math.floor(random()*64),y=Math.floor(random()*64);
      context.fillStyle='rgba(27,48,18,.33)';
      context.fillRect(x,y,3,1);
      context.fillRect(x,y-1,1,1);
      context.fillStyle='rgba(244,251,162,.30)';
      context.fillRect(x+1,y-2,1,2);
      context.fillRect(x+3,y-1,1,1);
    }
  } else if (kind === 'ornamental-grass') {
    for (let y=0;y<64;y+=8) {
      for (let x=0;x<64;x+=8) {
        const shift = (Math.imul(x+13,8831)^Math.imul(y+7,1531)) >>> 8;
        context.fillStyle = tones[shift%4];
        context.fillRect(x+(shift%3),y+(shift%2),5+(shift%2),4);
      }
    }
  } else if (kind === 'asphalt' || kind === 'mulch' || kind === 'blue-rubber' || kind === 'red-rubber' || kind === 'gravel') {
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const hash = Math.imul(x + 1, 15485863) ^ Math.imul(y + 7, 7297);
        const noise = ((hash >>> 5) ^ (hash >>> 14)) & 15;
        context.fillStyle = tones[noise < 3 ? noise+1 : 0];
        context.fillRect(x,y,1,1);
      }
    }
  } else {
    const courses = kind === 'brick' || kind === 'masonry';
    const height = courses ? cell / 2 : cell;
    for (let y = 0; y < 64; y += height) {
      const shift = courses && (y / height) % 2 ? cell / 2 : 0;
      for (let x = -shift; x < 64; x += cell) {
        const col = (x + shift) / cell, row = y / height;
        const hash = Math.imul(col + 11, 374761393) ^ Math.imul(row + 3, 1261009);
        const shade = (hash ^ (hash >>> 13)) >>> 0;
        const tile = kind === 'mosaic' ? (col + row * 2) % 7 === 0 ? 3 : shade % 3 : shade % 4;
        context.fillStyle = tones[tile];
        context.fillRect(x,y,cell - 1,height - 1);
      }
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.NearestFilter;
  return new THREE.MeshBasicMaterial({map: texture, side: THREE.DoubleSide});
}

export function texturedPaving(mesh: MeshBuilder, kind: Material, seasonal?: SeasonChange[]) {
  const summer = pavingMaterial(kind,kind === 'dormant' && seasonal ? 'turf' : kind);
  const surface = mesh.mesh(summer);
  if (seasonal && (kind === 'turf' || kind === 'planting' || kind === 'dormant' || kind === 'ornamental-grass')) {
    const base=new THREE.Color(finishes[kind==='dormant' ? 'turf' : kind].tones[0]);
    seasonal.push(season=>{
      const tint = season==='winter' ? 0xe3edf6 : season==='spring' ? 0x98c85b
        : season==='autumn' ? 0xc6a45d : 0x7dad51;
      if (kind==='ornamental-grass' && season!=='winter') surface.material.color.setHex(0xffffff);
      else {
        const c=surface.material.color.setHex(tint);
        c.setRGB(c.r/base.r,c.g/base.g,c.b/base.b);
      }
    });
  }
  const positions = surface.geometry.getAttribute('position');
  const uv = new Float32Array(positions.count * 2);
  const period = finishes[kind].period;
  surface.geometry.computeBoundingBox();
  const bounds = surface.geometry.boundingBox!;
  let masonryAxis: 'getX' | 'getZ' = 'getX';
  for (let i=0;i<positions.count;i++) {
    if (kind==='masonry') {
      if (i%3===0) {
        // Choose the horizontal axis from the triangle's extent. Its first
        // two vertices can be a vertical edge.
        const span=(axis:'getX'|'getZ')=>Math.max(Math.abs(positions[axis](i+1)-positions[axis](i)),Math.abs(positions[axis](i+2)-positions[axis](i)));
        masonryAxis=span('getX')>=span('getZ') ? 'getX' : 'getZ';
      }
      uv[2*i]=positions[masonryAxis](i)/period;
      uv[2*i+1]=positions.getY(i)/period;
      continue;
    }
    uv[2*i] = kind === 'relief' ? (positions.getX(i)-bounds.min.x)/(bounds.max.x-bounds.min.x) : positions.getX(i)/period;
    uv[2*i+1] = kind === 'relief' ? (bounds.max.z-positions.getZ(i))/(bounds.max.z-bounds.min.z) : -positions.getZ(i)/period;
  }
  surface.geometry.setAttribute('uv',new THREE.BufferAttribute(uv,2));
  return surface;
}

export function addCurb(mesh: MeshBuilder, scene: CampusScene, a: Point, b: Point, width: number, base: number, height: number | [number,number], finish?: string, faces=mesh) {
  const topColor = finish ? new THREE.Color(finish) : color(0xb9b6aa);
  const faceColor = finish ? topColor.clone().multiplyScalar(.76) : color(0x8f8c81);
  const segments = Math.ceil(closeTo(a,b) / 2);
  for (let index = 0; index < segments; index++) {
    const from = interpolate(a,b,index / segments), to = interpolate(a,b,(index + 1) / segments);
    const corners = stroke(from,to,width);
    if (!corners.length) continue;
    const levels = corners.map(point => groundHeight(scene.terrain,...point) + base);
    const heightAt = (t: number) => typeof height === 'number' ? height : THREE.MathUtils.lerp(...height,t);
    const top = corners.map((point,i) => vertex(point, levels[i] + heightAt((index+(i===1||i===2?1:0))/segments)));
    mesh.quad(top[0],top[1],top[2],top[3],topColor);
    if (!index) faces.quad(vertex(corners[3],levels[3]),vertex(corners[0],levels[0]),top[0],top[3],faceColor);
    if (index===segments-1) faces.quad(vertex(corners[1],levels[1]),vertex(corners[2],levels[2]),top[2],top[1],faceColor);
    for (const [left,right] of [[0,1],[2,3]]) {
      faces.quad(vertex(corners[left],levels[left]),vertex(corners[right],levels[right]),top[right],top[left],faceColor);
    }
  }
}

export function createStreetDetails(scene: CampusScene, seasonal: SeasonChange[]) {
  const group = new THREE.Group();
  const data = scene.streets;
  if (!data) return group;
  const meshes = new Map<Material, MeshBuilder>();
  const hedgeTops = new MeshBuilder();
  const planterTops = new MeshBuilder();
  const masonryFaces = new MeshBuilder();
  const mesh = new MeshBuilder();
  function pave(outline: Point[], material: Material, rise: number, clippedHedge = false, pieces?:Point[][]) {
    let mesh = clippedHedge ? hedgeTops : meshes.get(material);
    if (!mesh) {
      mesh = new MeshBuilder();
      meshes.set(material,mesh);
    }
    const floor = clippedHedge ? groundPainter(mesh,scene.terrain) : siteGroundPainter(mesh,scene);
    const paint = material==='asphalt' ? floor : pedestrianPaint(scene,floor);
    for (const face of pieces ?? triangulate([[...outline,outline[0]]])) paint([...face],rise,color(0xffffff));
  }
  const aprons=asphaltAprons(scene),insets=insetPaving(data.surfaces);
  for (const surface of data.surfaces) {
    const {outline,material,rise,hedgeHeight=0}=surface;
    pave(outline,material,rise+hedgeHeight,hedgeHeight > 0,aprons.get(surface) ?? insets.get(surface));
    // Parking aprons cut the asphalt below them. Close the exposed step at a sloping entrance.
    if (material==='asphalt' && rise>roadRise && nearMotorRoad(scene,outline).length) {
      const side=color(0x49504e);
      for (const [i,a] of outline.entries()) {
        const b=outline[(i+1)%outline.length], n=Math.ceil(closeTo(a,b)/2);
        for(let j=0;j<n;j++) {
          const p=interpolate(a,b,j/n), q=interpolate(a,b,(j+1)/n);
          const h=groundHeight(scene.terrain,...p), k=groundHeight(scene.terrain,...q);
          mesh.quad(vertex(p,h+roadRise-.02),vertex(q,k+roadRise-.02),vertex(q,k+rise),vertex(p,h+rise),side);
        }
      }
    }
    if (!hedgeHeight) continue;
    for (const [i,a] of outline.entries()) {
      const b = outline[(i+1)%outline.length];
      const length = closeTo(a,b);
      const tint = color(0x4b6140).multiplyScalar(1+.13*(b[1]-a[1])/(length||1));
      const soil = color(0x776b56);
      for (const [lo,hi] of roadsideIntervals(scene,a,b)) {
        const segments=Math.ceil(length*(hi-lo)/3);
        for (let j=0;j<segments;j++) {
          const from=interpolate(a,b,lo+(hi-lo)*j/segments),to=interpolate(a,b,lo+(hi-lo)*(j+1)/segments);
          const low = groundHeight(scene.terrain,...from)+rise-.07, high = groundHeight(scene.terrain,...to)+rise-.07;
          // The adjacent paving can end partway along a hedge, exposing the planting bed.
          mesh.quad(vertex(from,low-rise),vertex(to,high-rise),vertex(to,high),vertex(from,low),soil);
          mesh.quad(vertex(from,low),vertex(to,high),
            vertex(to,high+hedgeHeight+.07),vertex(from,low+hedgeHeight+.07),tint);
        }
      }
    }
  }
  for (const [kind,mesh] of meshes) {
    if (mesh.count) group.add(texturedPaving(mesh,kind,seasonal));
  }
  if (hedgeTops.count) group.add(texturedPaving(hedgeTops,'planting'));
  const paint = groundPainter(mesh,scene.terrain);
  for (const {points,width,base,height,masonry,taper} of data.curbs) {
    const distances = [0];
    if(taper) for(let i=1;i<points.length;i++) distances.push(distances[i-1]+closeTo(points[i-1],points[i]));
    const length = distances[distances.length-1];
    const heightAt = (distance: number) => height*Math.min(1,Math.min(distance,length-distance)/(taper ?? 1));
    for (let i = 1; i < points.length; i++) {
      const a=points[i-1], b=points[i];
      for (const [lo,hi] of roadsideIntervals(scene,a,b,(width+(masonry ? .13 : 0))/2)) {
        const from=interpolate(a,b,lo),to=interpolate(a,b,hi);
        if (masonry) {
          addCurb(mesh,scene,from,to,width,base,height-.12,'#a19b83',masonryFaces);
          addCurb(mesh,scene,from,to,width+.13,base+height-.12,.12,'#b2aa95');
        } else {
          const h=(t:number)=>heightAt(distances[i-1]+t*closeTo(a,b));
          addCurb(mesh,scene,from,to,width,base,taper?[h(lo),h(hi)]:height);
        }
      }
    }
  }
  if (masonryFaces.count) group.add(texturedPaving(masonryFaces,'masonry'));
  for (const {from,to,width,rise,tint,dash} of data.markings ?? []) {
    const pigment = new THREE.Color(tint);
    if (!dash) {
      paint(stroke(from,to,width),rise,pigment);
      continue;
    }
    const length = closeTo(from,to);
    const [stripe,gap] = dash;
    if (stripe <= 0 || gap < 0) continue;
    for (let start = 0; start < length; start += stripe + gap) {
      const end = Math.min(length,start + stripe);
      paint(stroke(interpolate(from,to,start/length),interpolate(from,to,end/length),width),rise,pigment);
    }
  }
  const paintPlanter = groundPainter(planterTops,scene.terrain);
  for (const {at,radius,base,height,rim,square} of data.planters ?? []) {
    const ring: Point[] = square ? [[-1,-1],[1,-1],[1,1],[-1,1],[-1,-1]].map(([x,y]) => [at[0]+x*radius,at[1]+y*radius]) : Array.from({length:17},(_,index): Point => {
      const angle = index*Math.PI/8;
      return [at[0]+Math.cos(angle)*radius,at[1]+Math.sin(angle)*radius];
    });
    for (let index=1;index<ring.length;index++) {
      paintPlanter([at,ring[index-1],ring[index]],base+height-.03,color(0xffffff));
      addCurb(mesh,scene,ring[index-1],ring[index],.42,base,height,rim);
    }
  }
  if (planterTops.count) group.add(texturedPaving(planterTops,'planting',seasonal));
  for (const {from,to,width,rise=1.066} of data.crossings) {
    const length = closeTo(from,to);
    const stripes = Math.max(1,Math.floor(length/.88));
    const pitch = length/stripes;
    for (let stripe=0;stripe<stripes;stripe++) {
      const middle = (stripe+.5)*pitch;
      paint(stroke(interpolate(from,to,(middle-.21)/length),interpolate(from,to,(middle+.21)/length),width),rise,color(0xe7dfce));
    }
  }
  for (const {from,to,size,rise} of data.diamondLines) {
    const length = closeTo(from,to);
    for (let offset = 0; offset < length; offset += size * 2.22) {
      const [x,y] = interpolate(from,to,offset/length);
      paint([[x-size,y],[x,y-size],[x+size,y],[x,y+size]],rise,color(0x97654f));
    }
  }
  group.add(mesh.chunked());
  return group;
}
