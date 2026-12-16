import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createSurfaceQuery,createWalkElevation,createWalkable,moveHeight} from '../../packages/contracts/navigation.ts';
import {createSiteElevation,stairPlan} from '../../packages/contracts/site.ts';
import {campusEntrances,entrancePosition} from '../../packages/contracts/entrances.ts';
import {boxRing,modelScale} from '../../packages/contracts/architecture.ts';
import {insideRing} from '../../packages/contracts/scene.ts';
import {swanPose} from '../../apps/web/src/swan-motion.ts';

const model=JSON.parse(readFileSync(new URL('../../data/generated/scene.json',import.meta.url)));
const surfaces=createSurfaceQuery(model), floor=createWalkElevation(model), allowed=createWalkable(model);

function walkBothWays(points) {
  const trip=points.concat(points.slice(0,-1).reverse());
  let z=floor(trip[0]);
  for(let i=1;i<trip.length;i++){
    z=moveHeight(trip[i-1],trip[i],'walk',0,allowed,floor,z);
    assert.notEqual(z,undefined,`blocked between ${trip[i-1]} and ${trip[i]}`);
  }
}

test('the swimming routes stay on the west lake and clear both the raft and each other',()=>{
  const {lakeId,at,bearing,swans}=model.site.swanHouse;
  const lake=model.land.find(l=>l.id===lakeId);
  const level=model.waterLevels[lakeId], site=createSiteElevation(model);
  assert.equal(lakeId,'osm:way/110497599');
  assert.ok(Number.isFinite(level));
  function afloat(p) {
    assert.ok(lake.polygons.some(([ring,...holes])=>insideRing(p,ring) && !holes.some(h=>insideRing(p,h))));
    assert.ok(!allowed(p));
    assert.ok((site(p) ?? -Infinity)<level,'dry bank intersects '+p);
  }
  afloat(at);
  boxRing([...at,3.14,4.14,bearing]).forEach(afloat);
  assert.equal(swans.length,3);
  const margin=boxRing([...at,3.14+1.8,4.14+1.8,bearing]);
  const paths=swans.map(route=>{
    const start=swanPose(route,0), end=swanPose(route,route.period);
    assert.ok(Math.hypot(start.east-end.east,start.north-end.north)<1e-6);
    assert.ok(Math.cos(start.bearing-end.bearing)>.99999);
    return Array.from({length:96},(_,i)=>{
      const t=i*route.period/96;
      const {east,north,bearing}=swanPose(route,t), next=swanPose(route,t+.01);
      const dx=next.east-east,dy=next.north-north;
      assert.ok(Math.hypot(dx,dy)>.001 && Math.hypot(dx,dy)<.012);
      assert.ok(Math.cos(Math.atan2(dx,dy)-bearing)>.999,'bill points along travel');
      assert.ok(!insideRing([east,north],margin),'bird too close to the deck');
      for (let j=0;j<8;j++) afloat([east+.9*Math.cos(j*Math.PI/4),north+.9*Math.sin(j*Math.PI/4)]);
      return [east,north];
    });
  });
  // Periods differ, so compare all pairs of positions, including later laps.
  for(const [i,path] of paths.entries()) for(const other of paths.slice(i+1)){
    for(const [x,y] of path) for(const [u,v] of other) assert.ok(Math.hypot(x-u,y-v)>1.75);
  }
});

test('the inscribed cover sits in the walkable tree strip opposite Huiyuan',()=>{
  const covers=model.fixtures.filter(p=>p.kind==='inspection-cover' && p.inscription==='威海大学');
  assert.equal(covers.length,1);
  const {at,width,depth,bearing,rise}=covers[0];
  const bed=model.streets.surfaces.find(s=>s.material==='mulch' && insideRing(at,s.outline));
  assert.equal(rise,bed.rise);
  for (const p of [at,...boxRing([...at,width,depth,bearing])]) {
    assert.ok(insideRing(p,bed.outline));
    assert.ok(allowed(p));
  }
});

test('short dorm wings have no bedroom grids and one southwest pane has a standee',()=>{
  const dorms=[
    ['b-w221407444',[1,4,7,8,9,10,11]],
    ['b-w221407440',[2,6,10,11,12,13,14]],
    ['b-w221407442',[1,5,9]],
    ['b-w424023183',[2,5,8]],
  ];
  for(const [id,ends] of dorms) {
    const facades=model.buildings.find(b=>b.id===id).model.volumes[1].indexedFacades;
    for(const edge of ends) {
      const wall=facades.find(f=>f.edges.includes(edge));
      assert.ok(wall,id+' missing end wall '+edge);
      const windows=wall.bands.filter(b=>!b.flush);
      assert.equal(windows.length,id==='b-w221407442'?1:0);
      for(const b of windows) assert.ok((b.bays ?? 1)===1 && b.to-b.from<.12);
    }
    const prints=facades.flatMap(f=>f.bands.filter(b=>b.standee==='naiwa').map(b=>[f.edges,b]));
    assert.equal(prints.length,id==='b-w221407442'?1:0);
    for(const [edges,b] of prints) {
      assert.deepEqual(edges,[2]);
      assert.ok(b.rows===1 && b.bays===1 && b.bottom<.1 && b.to<.21);
      assert.equal(b.recess,undefined,'glass stays flush with the rest of the row');
    }
  }
});

test('the five beds south of the west courts have individual fences and open aisles',()=>{
  const beds=model.streets.surfaces.filter(s=>s.flowerBed);
  const fences=model.site.railings.filter(r=>r.bedRise!==undefined);
  assert.equal(beds.length,5);
  assert.equal(fences.length,beds.length);
  const mid=([x,y],[u,v])=>[(x+u)/2,(y+v)/2];
  for (const [i,{outline,rise}] of beds.entries()){
    const {points,bedRise}=fences[i];
    assert.deepEqual(points,[...outline,outline[0]]);
    assert.equal(bedRise,rise);
    for (let j=1;j<points.length;j++) assert.ok(!allowed(mid(points[j-1],points[j])));
    if(i){
      const left=beds[i-1].outline;
      const aisle=[mid(left[1],outline[0]),mid(left[2],outline[3])];
      walkBothWays(aisle);
      assert.equal(surfaces(mid(...aisle))[0].kind,'paving');
    }
  }
  walkBothWays([[21,-485],[22,-497.4],[26,-499.2],[29,-499],[42,-498],[68,-496],
    [94,-494],[120,-492],[151,-490],[151,-485],[152,-479]]);
});

test('the dorm court has one continuous red lane and two clear sides around the pier',()=>{
  const lane=model.streets.surfaces.find(s=>s.material==='red-rubber' && insideRing([-60,-484],s.outline));
  assert.ok(lane?.walkable);
  for(let x=-78;x<=12;x+=.5){
    const p=[x,-486.59+(x+79.19)*.111];
    assert.ok(insideRing(p,lane.outline));
    assert.equal(surfaces(p)[0].kind,'paving');
    assert.ok(!model.streets.surfaces.some(s=>s.material==='brick' && insideRing(p,s.outline)));
  }
  assert.ok(!allowed([.72,-477.88]));
  for(const y of [-476.55,-479.38]){
    walkBothWays([[-79.19,-486.59],[-50.27,-483.05],[-13,-478.99],[-1,y],[4,y+.45],[12,-476.5]]);
  }
});

test('the glass passage stays open under the connecting volume and beside the screen',()=>{
  const b=model.buildings.find(b=>b.id==='b-w970258575');
  const p=[463.3,-588.8];
  const bridge=b.model.volumes.find(v=>v.soffit && v.box && insideRing(p,boxRing(v.box)));
  assert.ok(bridge && b.base+bridge.bottom*modelScale(b)-floor(p)>3);
  assert.ok(!allowed([466.78,-588.8]));
  walkBothWays([[459.71,-570.55],p,[466.97,-606.32]]);
});

test('Xinyuan rooftop rooms and both rows of posts bear on the roof deck',()=>{
  const b=model.buildings.find(b=>b.id==='b-w286742446');
  const {volumes}=b.model, roof=volumes.find(v=>v.roofFrame);
  const {rim,inset}=roof.roofFrame;
  const inside=p=>assert.ok(insideRing(p,b.polygons[0][0]),'unsupported roof element at '+p);
  for(const [x,y] of rim){
    inside([x,y]);
    inside([x+inset[0],y+inset[1]]);
  }
  const rooms=volumes.filter(v=>v.bottom>=roof.top);
  assert.ok(rooms.length);
  for(const v of rooms){
    const corners=boxRing(v.box);
    corners.forEach(inside);
    assert.ok(volumes.some(s=>s.top===v.bottom && (s===roof ||
      (s.box && insideRing(v.box.slice(0,2),boxRing(s.box))))));
  }
});

test('entry landings meet their own doors across the full opening and connect to walkable paths',()=>{
  const doors=campusEntrances(model);
  const landings=model.site.terraces.filter(t=>t.id.startsWith('entry-'));
  assert.ok(landings.length>=19);
  for(const {id,outline,height} of landings){
    const e=doors.find(d=>'entry-'+d.building.id+':'+d.id===id);
    assert.ok(e,id);
    for(const t of [-.5,0,.5]){
      const p=entrancePosition(e,e.width*t,.51);
      assert.ok(insideRing(p,outline),id);
      assert.ok(Math.abs(floor(p)-e.base)<.005,id);
    }
    const center=outline[2].map((v,i)=>(v+outline[3][i])/2);
    const link=model.site.ramps.find(r=>Math.hypot(r.from[0]-center[0],r.from[1]-center[1])<.01);
    if(link){
      assert.equal(link.startHeight,height);
      walkBothWays([link.from,link.to]);
    }
  }
  for(const e of doors){
    const p=entrancePosition(e,0,.4);
    assert.ok(Math.abs(floor(p)-e.base)<.25,e.building.id+':'+e.id);
  }
});

test('the two lakeside stone paths follow their bends without crossing a drop',()=>{
  const westApproaches=[-.9,-.55,.55,.9].map(offset=>
    [-1,1].map(t=>[175.4+.88*t-.48*offset,-649.3+.48*t+.88*offset]));
  for(const path of [
    ...westApproaches,
    [[180,-645],[179.2,-645.2],[177.56,-647.38],[175.4,-649.3],[169,-652.7],
      [165.7,-654.6],[160.8,-657.97],[148.1,-666.7],[134,-676.3],[115.2,-689.73]],
    [[313,-652],[310.9,-655.5],[301,-661]],
  ]){
    let prev=path[0],h=floor(prev);
    for(const end of [...path.slice(1),...path.slice(0,-1).reverse()]){
      const [x,y]=prev, dx=end[0]-x, dy=end[1]-y;
      const n=Math.ceil(Math.hypot(dx,dy)/.05);
      for(let i=1;i<=n;i++){
        const p=[x+dx*i/n,y+dy*i/n];
        const z=moveHeight(prev,p,'walk',0,allowed,floor,h);
        assert.ok(allowed(p),`blocked shore path at ${p}`);
        assert.ok(Math.abs(z-h)<.025,`height change at ${p} from ${h} to ${z}`);
        prev=p;h=z;
      }
    }
  }
});

test('dorm bridge keeps two independent floors, including on return',()=>{
  const p=[-114,-184.96];
  const layers=surfaces(p);
  assert.equal(layers.length,2);
  assert.equal(layers[1].kind,'deck');
  assert.ok(Math.abs(layers[1].height-21.33)<.01);
  assert.ok(layers[0].height<16);
  assert.equal(floor(p),layers[0].height);
  assert.equal(floor(p,21.33),layers[1].height);
  assert.equal(floor(p,15),layers[0].height);
  assert.equal(surfaces([-75,-183.06]).length,1,'the landing and deck meet at one level');
});

test('dorm arcade allows walking beside the blue strip, clear of the glass and piers',()=>{
  for (const x of [-161.2,-154.4,-147.65]){
    assert.ok(!allowed([x,-188.14]),'pier at '+x);
    assert.ok(allowed([x,-190.1]),'clear strip at '+x);
  }
  assert.ok(!allowed([-154,-184]),'glazing remains solid');
  assert.ok(allowed([-153,-186.1]),'open bay behind the pier');
  const from=[-145,-190.1],to=[-164,-190.1];
  assert.equal(moveHeight(from,to,'walk',0,allowed,floor,floor(from)),floor(to));
  assert.equal(moveHeight(to,from,'walk',0,allowed,floor,floor(to)),floor(from));
});

test('the recessed academy entry meets its landing and the auditorium stays enclosed',()=>{
  const door=campusEntrances(model).find(e=>e.id==='academy');
  assert.ok(door);
  assert.equal(floor(door.approach),door.base);
  assert.ok(!allowed([190,-16]));
  assert.ok(!allowed([184.63,-11.29]));
  assert.ok(allowed([190,-12.6]));
});

test('Wentian entry steps clear the full road, with a continuous path through the south opening',()=>{
  const road=model.roads.find(r=>r.id==='osm:way/110497605');
  const [a,b]=road.points.slice(-2);
  const {width,sidewalk}=model.streets.roads[road.id];
  for (let x=-133;x<=-85;x++){
    const y=a[1]+(b[1]-a[1])*(x-a[0])/(b[0]-a[0]);
    const outer=width/2+sidewalk;
    for(const north of [y-outer,y,y+outer]){
      const p=[x,north];
      assert.ok(allowed(p),'open road at '+p);
      assert.ok(Math.abs(floor(p)-floor([x,y]))<.08,'cross slope at '+p);
    }
  }
  const flights=model.site.stairs.filter(s=>s.lower[0]===-93.97);
  assert.equal(flights.length,2);
  for (const stairs of flights){
    assert.ok((stairs.top-stairs.bottom)/stairs.steps<=.19);
  }
  assert.ok(!allowed([-99.6,230.2]));
  const foot=[-94,219],courtyard=[-94,242];
  assert.equal(moveHeight(foot,courtyard,'walk',0,allowed,floor,floor(foot)),floor(courtyard));
  assert.equal(moveHeight(courtyard,foot,'walk',0,allowed,floor,floor(courtyard)),floor(foot));
});

test('the playable areas of both tennis terraces are level, including the outer baselines',()=>{
  const courts=model.sportsGrounds.filter(c=>c.id.startsWith('north-tennis-'));
  assert.equal(courts.length,12);
  for(const {id,plan} of courts){
    const z=floor([plan[0],plan[1]]);
    for(const corner of boxRing(plan)){
      assert.ok(Math.abs(floor(corner)-z)<.04,id+' corner at '+corner);
    }
  }
  assert.ok(floor([-120,190])-floor([-120,152])>2);
});

test('continuous walks return via the same level, including the switchback above the stairs',()=>{
  for (const path of [
    [[-103,-184.65],[-73.7,-184.65],[-73.7,-182.91],[-90.8,-182.91],[-96.9,-184.98],[-114,-184.96]],
    [[-114,-192],[-114,-184.96],[-114,-179]],
    [[192.5,-201],[192.5,-81.65]],
    [[-127,221.7],[-127,226]],
    [[-108.15,262.9],[-108.15,271.5]],
    [[115.2,-689.73],[113.64,-690.18],[106.75,-690.95],[99.81,-691.73],[96.1,-689.2]],
  ]) {
    const start=floor(path[0]);
    let height=start, previous=path[0];
    for (const point of [...path.slice(1),...path.slice(0,-1).reverse()]) {
      height=moveHeight(previous,point,'walk',0,allowed,floor,height);
      assert.ok(Number.isFinite(height),'blocked at '+point+' from '+previous);
      previous=point;
    }
    assert.ok(Math.abs(height-start)<.001,'return height at '+path[0]);
  }
});

test('library plaza meets every red tread and the main door landing',()=>{
  const door=campusEntrances(model).find(e=>e.building.id==='b-w286743242' && e.id==='main');
  const start=[192.5,-100];
  const low=floor(start);
  assert.equal(low,10.59);
  assert.equal(door.base,13.84);
  for(let i=0;i<18;i++) {
    const p=[192.5,-99.39+.82*i];
    const surface=surfaces(p)[0];
    assert.equal(surface.kind,'step');
    assert.ok(Math.abs(surface.height-(low+(door.base-low)*(i+1)/18))<.001);
  }
  assert.equal(moveHeight(start,door.approach,'walk',0,allowed,floor,low),door.base);
  assert.equal(moveHeight(door.approach,start,'walk',0,allowed,floor,door.base),low);
});

test('stairs meet the approach and are traversable in both directions',()=>{
  assert.ok(model.site.stairs.length>=39);
  for (const flight of model.site.stairs) {
    const {lower,upper,bottom,top,steps}=flight;
    const plan=stairPlan(flight);
    const length=Math.hypot(upper[0]-lower[0],upper[1]-lower[1]);
    const approach=plan.point(-.01/length,0), landing=plan.point(1+.01/length,0);
    const low=floor(approach,bottom), high=floor(landing,top);
    const name='stairs at '+lower;
    assert.ok(Math.abs(low-bottom)<.16,name+' lower connection');
    assert.ok(Math.abs(high-top)<.16,name+' upper connection');
    let last=low;
    for (let i=0;i<steps;i++) {
      const next=floor(plan.point((i+.5)/steps,0),last);
      assert.ok(next>=last-.005 && Math.abs(next-plan.stepHeight(i+1))<.01,name+' tread '+(i+1));
      last=next;
    }
    assert.equal(moveHeight(approach,landing,'walk',0,allowed,floor,low),high,name+' uphill');
    assert.equal(moveHeight(landing,approach,'walk',0,allowed,floor,high),low,name+' downhill');
  }
});
