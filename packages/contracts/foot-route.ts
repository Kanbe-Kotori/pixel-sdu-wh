import {type CampusScene, type Point} from './scene.ts';
import {campusEntrances, walkVestibules} from './entrances.ts';
import {createWalkable, createWalkElevation, moveHeight} from './navigation.ts';
import {groundFinishes} from './ground.ts';

export const distance=([x,y]:Point,[u,v]:Point)=>Math.hypot(u-x,v-y);
export const routeLength=(points:Point[])=>points.slice(1).reduce((sum,p,i)=>sum+distance(points[i],p),0);
type Node={point:Point; cost:number; score:number; parent?:Node};

class Frontier {
  items:Node[]=[];
  add(node:Node) {
    let i=this.items.length;
    while (i && this.items[(i-1)>>1].score>node.score) {
      this.items[i]=this.items[(i-1)>>1];
      i=(i-1)>>1;
    }
    this.items[i]=node;
  }
  take() {
    const a=this.items, first=a[0],last=a.pop()!;
    if (a.length) {
      let i=0;
      while (2*i+1<a.length) {
        let child=2*i+1;
        if (child+1<a.length && a[child+1].score<a[child].score) child++;
        if (a[child].score>=last.score) break;
        a[i]=a[child];
        i=child;
      }
      a[i]=last;
    }
    return first;
  }
}

// Only test the fine collision samples along candidate routes. Remember failed
// edges, then search around them. A coarse search may fail in narrow passages.
export function footPlanner(scene:CampusScene) {
  const doors=walkVestibules(campusEntrances(scene));
  const permits=createWalkable(scene,doors), elevation=createWalkElevation(scene,doors);
  const finishes=groundFinishes(scene);
  const terrain=new Map<string,number>();
  const floorsAt=new Map<string,number>();
  function weight(p:Point) {
    const key=p.join();
    let cost=terrain.get(key);
    if (cost===undefined) {
      const kind=finishes.at(p)?.kind;
      cost=!permits(p) ? Infinity : kind==='walk' || kind==='path' ? 1 :
        kind==='road' || kind==='apron' || kind==='surface' ? 1.12 : 2.8;
      terrain.set(key,cost);
      if (isFinite(cost)) floorsAt.set(key,elevation(p));
    }
    return cost;
  }
  function nearest(target:Point,limit=60) {
    if (permits(target)) return target;
    for (let r=2;r<=limit;r+=2) {
      const ring:Point[]=[];
      for(let i=0;i<24;i++) {
        const a=i*Math.PI/12;
        const p:Point=[target[0]+r*Math.cos(a),target[1]+r*Math.sin(a)];
        if (permits(p)) ring.push(p);
      }
      if (ring.length) return ring.sort((a,b)=>weight(a)-weight(b))[0];
    }
    return null;
  }
  async function plan(start:Point,end:Point,initialFloor?:number,signal?:AbortSignal) {
    if (!permits.atHeight(start,elevation(start,initialFloor)) || !permits(end)) return null;
    if(distance(start,end)<.01) return [start];
    const blocked=new Set<string>(),penalty=new Set<string>();
    let budget=performance.now()+12;
    const pause=async()=>{
      await new Promise<void>(resolve=>setTimeout(resolve,0));
      budget=performance.now()+12;
    };
    const edge=(a:Point,b:Point)=>a.join()+'/'+b.join();
    // Keep the search bounded even when the destination is disconnected.
    let remaining=225000;
    for(const step of [4,2]) {
      let prefix:Point[]=[start], floors=[elevation(start,initialFloor)];
      for(let round=0;round<70;round++) {
        const closed=new Set<string>();
        const frontier=new Frontier(), best=new Map<string,number>();
        frontier.add({point:start,cost:0,score:0});
        best.set(start.join(),0);
        let path:Point[]=[];
        while (frontier.items.length && remaining>0) {
          if (performance.now()>budget) await pause();
          if (signal?.aborted) return null;
          const node=frontier.take(), p=node.point;
          if(closed.has(p.join())) continue;
          closed.add(p.join());
          if (p===end) {
            for(let n:Node|undefined=node;n;n=n.parent) path.push(n.point);
            path.reverse();
            break;
          }
          remaining--;
          function offer(q:Point) {
            const key=q.join(),prev=best.get(key) ?? Infinity;
            if(closed.has(key)) return;
            const d=distance(p,q);
            if(d===0 || node.cost+d>=prev || blocked.has(edge(p,q))) return;
            const cost=node.cost+d*weight(q)*(penalty.has(key) ? 5 : 1);
            if (cost>=prev) return;
            // Avoid choosing steep shortcuts across level changes. The final
            // route must still pass the same height and collision checks as walking.
            const dh=Math.abs((floorsAt.get(p.join()) ?? 0)-(floorsAt.get(key) ?? 0));
            if(dh>1.75 && p!==start && dh>Math.min(2.6,d*.54)) return;
            best.set(key,cost);
            frontier.add({point:q,cost,score:cost+1.95*distance(q,end),parent:node});
          }
          if (distance(p,end)<step*2) offer(end);
          const x=Math.round(p[0]/step),y=Math.round(p[1]/step);
          for(let i=x-1;i<=x+1;i++) for(let j=y-1;j<=y+1;j++) {
            const q:Point=[i*step,j*step];
            offer(distance(q,end)<.01 ? end : q);
          }
        }
        if(!path.length) break;
        let i=1;
        while(i<path.length && i<prefix.length && !distance(prefix[i],path[i])) i++;
        floors.length=i;
        for(;i<path.length;i++) {
          if(performance.now()>budget) await pause();
          if(signal?.aborted) return null;
          const a=path[i-1],b=path[i];
          const height=moveHeight(a,b,'walk',0,permits,elevation,floors[i-1]);
          if(height===undefined) {
            // A rejected segment often crosses a continuous railing or retaining wall.
            // Encourage the next search to try a different crossing without sealing the area.
            for(let x=-2;x<=2;x++) for(let y=-2;y<=2;y++) penalty.add([b[0]+step*x,b[1]+step*y].join());
            blocked.add(edge(a,b));
            blocked.add(edge(b,a));
            break;
          }
          floors.push(height);
        }
        if(i===path.length) return path;
        prefix=path.slice(0,i);
      }
      if(remaining<=0) break;
    }
    return null;
  }
  return {nearest,plan};
}
