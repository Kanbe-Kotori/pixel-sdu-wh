import {Color} from 'three';
import type {CampusGroundDetail} from '../../../packages/contracts/architecture';
import type {Point,Terrain} from '../../../packages/contracts/scene';
import {MeshBuilder, closeTo, color, interpolate, vertex} from './mesh';
import {groundPainter,pathJoins,stroke} from './ground-painter';

export function drawPathFinish(mesh:MeshBuilder,terrain:Terrain,detail:CampusGroundDetail,pedestrian:ReturnType<typeof groundPainter>) {
  const {kind,points}=detail;
  if (kind==='cycle-symbol') {
    // Rotate a single stencil to match the direction of each lane.
    const angle=detail.bearing*Math.PI/180, ink=color(0xf5f2e2);
    const scale=detail.width/1.46, c=Math.cos(angle)*scale, s=Math.sin(angle)*scale;
    for (const [x,y] of points) {
      const at=([u,v]:Point):Point=>[x+u*c-v*s,y+u*s+v*c];
      const line=(path:Point[])=>{
        for(let i=1;i<path.length;i++) pedestrian(stroke(at(path[i-1]),at(path[i]),.062*scale),detail.rise,ink);
      };
      for (const u of [-.49,.49]) {
        line(Array.from({length:13},(_,i)=>[u+.24*Math.cos(i*Math.PI/6),-.16+.24*Math.sin(i*Math.PI/6)]));
      }
      line([[-.49,-.16],[-.18,.19],[-.035,-.16],[-.49,-.16]]);
      line([[-.035,-.16],[.26,.19],[-.18,.19]]);
      line([[.49,-.16],[.22,.32],[.39,.32]]);
      line([[-.33,.25],[-.09,.25]]);
    }
    return true;
  }
  if (kind==='utility-cover') {
    const paint=groundPainter(mesh,terrain);
    for (const [x,y] of points) {
      const disc=(radius:number,lift:number,tint:Color) => {
        const ring=Array.from({length:12},(_,i):Point=>[x+radius*Math.cos(i*Math.PI/6),y+radius*Math.sin(i*Math.PI/6)]);
        if (detail.floor===undefined) paint(ring,detail.rise+lift,tint);
        else for (let i=2;i<ring.length;i++) {
          const floor=detail.floor+detail.rise+lift;
          mesh.triangle(vertex(ring[0],floor),vertex(ring[i-1],floor),vertex(ring[i],floor),tint);
        }
      };
      disc(detail.width/2,0,color(0x78786d));
      disc(detail.width*.43,.006,color(0x525851));
    }
    return true;
  }
  if (kind!=='paired-slabs' && kind!=='flagstones' && kind!=='garden-path' && kind!=='brick-inlay' && kind!=='courtyard-tiles' && kind!=='three-color-walk' && kind!=='drain' && kind!=='keep-clear') return false;
  const paint=kind==='drain' || kind==='keep-clear' ? groundPainter(mesh,terrain) : pedestrian;
  const {rise,width}=detail;
  const floor=kind==='drain' ? detail.floor : undefined;
  const red=color(0x975d51), cream=color(0xd2c7a6), yellow=color(0xcfab54);
  const stones=[0xada999,0xbcb8a6,0x9eaaa2,0xa5a59c,0xb2aa98].map(color);
  const pathTint = kind==='garden-path' && detail.tint ? new Color(detail.tint) : color(0xc4baa1);
  const pathRim = pathTint.clone().multiplyScalar(.74);
  // Adjacent sections share the same cross-section at a bend, including each colored strip.
  const joins=pathJoins(points);
  let stone=0;
  for (let i=1;i<points.length;i++) {
    const a=points[i-1],b=points[i],len=closeTo(a,b);
    if(len<.02) continue;
    const dx=(b[0]-a[0])/len,dy=(b[1]-a[1])/len;
    const at=(u:number,v:number):Point => {
      const normal=interpolate(joins[i-1],joins[i],u/len);
      return [a[0]+u*dx+v*normal[0],a[1]+u*dy+v*normal[1]];
    };
    const patch=(l:number,r:number,v:number,V:number,z:number,tint:typeof red) => {
      const corners=[at(l,v),at(r,v),at(r,V),at(l,V)];
      if (floor!==undefined) {
        const [a,b,c,d]=corners.map(point=>vertex(point,floor+z));
        mesh.quad(a,b,c,d,tint);
      } else paint(corners,z,tint);
    };
    const half=width/2;
    if(kind==='garden-path' && detail.lanes) {
      const white=color(0xe8e5d7), line=.075;
      patch(0,len,-half,-half+line,rise,white);
      patch(0,len,half-line,half,rise,white);
      const split=width*.115;
      patch(0,len,-half+line,detail.lanes==='blue'?half-line:split,rise,color(0x427ea9));
      if(detail.lanes==='red-blue') {
        patch(0,len,split,split+line,rise,white);
        patch(0,len,split+line,half-line,rise,color(0xb96356));
      }
    } else if(kind==='garden-path') {
      const edge=Math.min(.15,half*.2);
      patch(0,len,-half,-half+edge,rise,pathRim);
      patch(0,len,-half+edge,half-edge,rise,pathTint);
      patch(0,len,half-edge,half,rise,pathRim);
    } else if(kind==='three-color-walk') {
      patch(0,len,-half,-width*.17,rise,yellow);
      patch(0,len,-width*.17,width*.19,rise,color(0x4c82a7));
      patch(0,len,width*.19,half,rise,red);
      patch(0,len,-half+.23,-half+.32,rise+.009,cream);
    } else if(kind==='keep-clear') {
      const line=(u:number,v:number,U:number,V:number) => paint(stroke(at(u,v),at(U,V),.14),rise,yellow);
      for(const v of [-half,half]) line(0,v,len,v);
      for(const u of [0,len]) line(u,-half,u,half);
      const pitch=width*1.4;
      for(let u=-pitch;u<len;u+=pitch) {
        const l=Math.max(0,u),r=Math.min(len,u+pitch);
        if(r<=l) continue;
        const v=-half+(l-u)*width/pitch,V=-half+(r-u)*width/pitch;
        line(l,v,r,V);
        line(l,-v,r,-V);
      }
    } else if(kind==='drain') {
      patch(0,len,-half,half,rise,color(0x797c72));
      for(let j=.1;j<len-.09;j+=.27) patch(j,j+.075,-half*.77,half*.77,rise+.008,color(0x414a48));
    } else if(kind==='courtyard-tiles') {
      patch(0,len,-half,half,rise,red);
      for(const [l,r,v,V] of [[.26,len-.26,.28-half,half-.28],[len*.46,len*.54,-.25,.25]]) {
        for(const y of [v,V-.105]) patch(l,r,y,y+.105,rise+.009,yellow);
        for(const x of [l,r-.105]) patch(x,x+.105,v,V,rise+.009,yellow);
      }
    } else if(kind==='brick-inlay') {
      patch(0,len,-half,half,rise,red);
      const count=Math.max(1,Math.round(len/(detail.panelSpacing ?? 3.4)));
      for(let j=0;j<count;j++) {
        const start=(j+.09)*len/count,end=(j+(detail.panelSpacing ? .66 : .90))*len/count;
        const low=-half*.78, high=half*.74;
        for(const v of [low,high-.14]) patch(start,end,v,v+.14,rise+.013,cream);
        patch(start,start+.16,low+.14,high-.14,rise+.013,cream);
        if (detail.panelSpacing) {
          patch(end-.16,end,low+.14,high-.14,rise+.013,cream);
          if (j%5===4) patch((j+.85)*len/count,(j+.97)*len/count,-half,half,rise+.013,cream);
        }
      }
    } else if(kind==='paired-slabs') {
      patch(0,len,-half,half,rise,color(0x8b795f));
      const count=Math.max(1,Math.round(len/.91));
      for(let j=0;j<count;j++) for(const side of [-1,1]) {
        const start=(j+.09)*len/count,end=(j+.85+(stone%3)*.018)*len/count;
        patch(start,end,side*width*.035,side*half*.97,rise+.021,stones[stone++%5]);
      }
    } else {
      // Two offset seams divide each course into irregular fitted pieces.
      const count=Math.max(1,Math.round(len/.74));
      const row=(j:number) => {
        const u=j*len/count;
        const middle=j===0 || j===count ? at(u,.11*width) : at(u+Math.sin(j*1.8)*.16,(.11+.17*Math.cos(j*2.2))*width);
        return [at(u,-half),middle,at(u,half)];
      };
      for(let j=0;j<count;j++) {
        const from=row(j),to=row(j+1);
        for(const k of [0,1]) {
          const corners=[from[k],to[k],to[k+1],from[k+1]],center=interpolate(from[k],to[k+1],.5);
          paint(corners,rise,color(0x777a69));
          paint(corners.map(p=>interpolate(center,p,.94)),rise+.014,stones[stone++%5]);
        }
      }
    }
  }
  return true;
}
