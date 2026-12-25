import {packView,unpackView,resolveView} from '../../packages/contracts/shared-view.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {travelTargets,parkedVehiclePlacements,createSurfaceQuery,createWalkElevation,createWalkable,moveHeight} from '../../packages/contracts/navigation.ts';
import {footPlanner} from '../../packages/contracts/foot-route.ts';
import {createSiteElevation,stairPlan} from '../../packages/contracts/site.ts';
import {campusEntrances,entrancePosition,walkVestibules} from '../../packages/contracts/entrances.ts';
import {boxRing,modelScale} from '../../packages/contracts/architecture.ts';
import {finishedGround,groundFinishes} from '../../packages/contracts/ground.ts';
import {travelKey,groundHeight,insideRing,maxTravelPoints,isDormName} from '../../packages/contracts/scene.ts';
import {clues,collection,dailyClues,scoreShot,shotBearing} from '../../apps/web/src/campus-scenes.ts';
import {swanPose} from '../../apps/web/src/swan-motion.ts';
import {packTerrain,unpackTerrain} from '../../apps/web/scene-transfer.mjs';

import {roadRise,sectionsOf,streetEdge,walkRise} from '../../packages/contracts/roads.ts';

const model=JSON.parse(readFileSync(new URL('../../data/generated/scene.json',import.meta.url)));
const surfaces=createSurfaceQuery(model), floor=createWalkElevation(model), allowed=createWalkable(model);

function walkBothWays(points,vestibules) {
  const permitted=vestibules ? createWalkable(model,vestibules) : allowed;
  const elevation=vestibules ? createWalkElevation(model,vestibules) : floor;
  const trip=points.concat(points.slice(0,-1).reverse());
  let z=elevation(trip[0]);
  for(let i=1;i<trip.length;i++){
    z=moveHeight(trip[i-1],trip[i],'walk',0,permitted,elevation,z);
    assert.notEqual(z,undefined,`blocked between ${trip[i-1]} and ${trip[i]}`);
  }
}

test('northwest road, the inner gate and the four west courtyard porches connect without breaching the boundary',()=>{
  for (const id of ['170','667','128','207']) {
    const house=model.buildings.find(b=>b.id==='b-w286742'+id);
    assert.ok(house.campus && insideRing(house.center,model.boundary) && !allowed(house.center));
    const landing=model.site.terraces.find(t=>t.id==='west-court-'+id);
    assert.equal(landing.height,house.base);
  }
  for (const id of ['b-w286742821','b-w286743095','b-w286743073']) {
    const outside=model.buildings.find(b=>b.id===id);
    assert.ok(!outside.campus && !insideRing(outside.center,model.boundary));
  }
  const west=model.landmarks.find(l=>l.id==='northwest-gate');
  assert.ok(allowed(west.point));
  walkBothWays([west.point,[-390,39.1],[-283.4,43.9],[-283.4,49.97],[-306.5,49.52],
    [-306.5,71],[-333.75,71],[-333.75,80.86]]);
  walkBothWays([[-273,45],[-274,53.32],[-282.84,53.32],[-282.84,50],[-294,50],[-294,54.2]]);
  walkBothWays([[-306.5,49.52],[-318.8,49.1],[-318.8,53.6]]);
  walkBothWays([[-318.8,49.1],[-342.4,48.42],[-342.4,52.93]]);
  walkBothWays([[-306.5,70],[-291.4,70],[-283.92,71.08],[-281.95,73.63]]);
  walkBothWays([[-250,69.16],[-257.45,69.16],[-260.94,69.16]]);
  walkBothWays([[-239,115.95],[-239.55,121.44]]);
  walkBothWays([[-197.66,121],[-198.16,125.74]]);
  for (const point of [[-279.7,49.45],[-355.8,70],[-320,46.205],[-276,63]]) {
    assert.equal(allowed(point),false,'walked through a building or fence at '+point);
  }
});

test('centimetre terrain round-trips across row boundaries and still reads older exports',()=>{
  const terrain={size:[3,2],heights:[1.11,1.05,1.24,-.21,.04,0]};
  assert.deepEqual(unpackTerrain(packTerrain({terrain})),{terrain});
  const cliff={size:[8,1], heights:[-.27,-.53,-.54,-.54,-.29,-.03,45,-8]};
  assert.deepEqual(unpackTerrain(packTerrain({terrain:cliff})).terrain,cliff);
  assert.deepEqual(unpackTerrain({terrain:{size:[3,2],slopeDeltasCm:[111,-6,19,-132,31,-23]}}),{terrain});
  assert.deepEqual(unpackTerrain({terrain:{size:[3,2],heightDeltasCm:[111,-6,19,-145,25,-4]}}),{terrain});
  assert.deepEqual(unpackTerrain(packTerrain(model)).terrain,model.terrain);
});

test('Zhixing South west door rises three steps above the forecourt',()=>{
  const route=[[320,-585],[321,-606.2],[326.25,-606.2],[326.6,-606.2],[327.1,-606.2],[327.6,-606.2],[328.5,-606.2]];
  const levels=[3.16,3.16,3.33,3.50,3.67,3.67];
  route.slice(1).forEach((p,i)=>assert.ok(Math.abs(floor(p)-levels[i])<.001, String(p)));
  walkBothWays(route);
  walkBothWays([[321,-606.2],[323.55,-620],[325.5,-628],[326,-639],[331,-641]]);
});

test('east lake retaining wall separates two traversable paths through the south bend',()=>{
  const low=[[296,-575.65],[298.68,-580.49],[299.25,-585.7],[298.95,-592.25],[302.3,-600.4],
    [306.45,-606.77],[310.9,-614.99],[314.06,-626.76],[313.4,-636.6],[310,-647.4],
    [302.9,-654.86],[294.85,-658.27],[283.8,-661.08],[276.1,-660.68],[275.5,-660.86],[272.25,-661.83]];
  const high=[[318,-607],[316.15,-609.85],[317.85,-614.9],[319.75,-617.6],
    [322.4,-625.65],[322.45,-635.2],[318.55,-645.65],[310.9,-655.5],[301,-661.7]];
  walkBothWays(low);
  walkBothWays(high);
  assert.ok(Math.abs(floor(low[0])-2.68)<.001);
  for(const p of low.slice(2)) assert.ok(Math.abs(floor(p)-2.19)<.001,String(p));
  assert.ok(floor(high[1])-floor(low[5])>.9);
  assert.equal(moveHeight(low[5],[313,-606.77],'walk',0,allowed,floor),undefined);
});

test('street cross sections account for slope, kerb rise and adjoining soil',()=>{
  const grade=finishedGround(model), finishes=groundFinishes(model);
  for(const [x,kind,rise] of [[482,'walk',1.025],[484,'road',.93],[493,'road',.93],[495,'walk',1.025]]) {
    const p=[x,-318];
    assert.equal(finishes.at(p)?.kind,kind);
    assert.ok(Math.abs(floor(p)-groundHeight(model.terrain,...p)-rise)<.001);
  }
  const soil=[497,-318];
  assert.equal(finishes.at(soil),undefined);
  assert.equal(floor(soil),groundHeight(grade,...soil));
  assert.ok(floor(soil)>groundHeight(model.terrain,...soil)+.7);
  walkBothWays([[488,-268],[489,-350],[489.68,-426]]);
  walkBothWays([[-65,219],[-64.15,300]]);
});

test('occupied parking spaces block only their own level and spare travel destinations',()=>{
  const vehicles=parkedVehiclePlacements(model);
  const scooter=vehicles.find(v=>v.mode==='scooter' && v.point[0]>310 && v.point[0]<320 && v.point[1]<-585);
  assert.ok(scooter);
  for(const v of vehicles) assert.ok(!allowed(v.point),String(v.point));
  assert.ok(allowed.atHeight(scooter.point,scooter.height+4));
});

test('guide destinations include the gates, playing fields and dorms with walkable arrivals',()=>{
  const targets=travelTargets(model),keys=new Set();
  assert.ok(model.travelPoints.length<=maxTravelPoints);
  const allowed=createWalkable(model);
  for(const stop of model.travelPoints) {
    const key=travelKey(stop);
    assert.ok(targets.has(key) && !keys.has(key),key);
    assert.ok(insideRing(stop.arrival,model.boundary) && allowed(stop.arrival),key);
    keys.add(key);
  }
  for(const p of model.landmarks.filter(l=>l.kind==='gate' || l.kind==='sports' || isDormName(l.name)))
    assert.ok(keys.has(travelKey({landmarkId:p.id})),p.name);
  for(const b of model.buildings.filter(b=>b.campus && isDormName(b.name) && b.status!=='demolished' && !b.partOf && !b.duplicateOf))
    assert.ok(keys.has(travelKey({buildingId:b.id})),b.name);
});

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

test('the old covers sit on the walks east of the library after the Huiyuan renovation',()=>{
  const covers=model.fixtures.filter(p=>p.kind==='inspection-cover' && p.inscription==='威海大学');
  assert.ok(covers.length>=3);
  for(const {at,width,depth,bearing,rise} of covers) {
    assert.ok(at[0]>287 && at[0]<297 && at[1]>-138 && at[1]<-60);
    const bed=model.streets.surfaces.find(s=>['brick','interlocking'].includes(s.material) && insideRing(at,s.outline));
    assert.equal(rise,bed.rise);
    for(const p of [at,...boxRing([...at,width,depth,bearing])]) {
      assert.ok(insideRing(p,bed.outline));
      assert.ok(allowed(p),String(p));
    }
  }
});

test('the east library pavement runs from the grove past four covers below the bay sills',()=>{
  const library=model.buildings.find(b=>b.id==='b-w286743242');
  const covers=model.fixtures.filter(f=>f.kind==='inspection-cover' && f.inscription==='威海大学')
    .map(f=>f.at).sort((a,b)=>a[1]-b[1]);
  assert.equal(covers.length,4);
  walkBothWays([[291,-138],...covers,[295,-63],[302,-63],[299,-18]]);
  for(let y=-137;y<=-64;y++) {
    const p=[292,y];
    assert.ok(allowed(p));
    assert.ok(Math.abs(floor(p)-floor([292,y-1]))<.1,'uneven courtyard at '+p);
  }
  const volumes=library.model.volumes, scale=modelScale(library);
  assert.equal(volumes.flatMap(v=>v.roofFrame ?? []).filter(f=>f.rim[0][0]>275).length,3);
  const screens=volumes.flatMap(v=>v.indexedFacades ?? []).filter(f=>f.bands.some(b=>b.louvers));
  assert.ok(screens.length>=2 && screens.every(f=>f.bands[0].rows===2));
  let walls=0;
  for(const volume of volumes) {
    const bottom=volume.bottom ?? 0;
    if(bottom>0 || !volume.ring) continue;
    for(const {edges,bands} of volume.indexedFacades ?? []) {
      if(!bands.length) continue;
      const sill=library.base+scale*(bottom+(volume.top-bottom)*Math.min(...bands.map(b=>b.bottom)));
      for(const edge of edges) {
        const [a,b]=volume.ring.slice(Math.abs(edge)-1,Math.abs(edge)+1);
        if(Math.min(a[0],b[0])<277 || Math.max(a[1],b[1])>-50) continue;
        walls++;
        for(const t of [0,.5,1]) {
          const p=a.map((x,k)=>x+(b[k]-x)*t);
          assert.ok(sill-floor(p)>.8,'buried sill at '+p);
        }
      }
    }
  }
  assert.ok(walls>=25);
});

test('AC stacks are assigned to long occupied faces and never to dorms 1 or 2',()=>{
  const stacks=name=>model.buildings.find(b=>b.name===name).model.volumes.flatMap(v=>v.equipment ?? []);
  for(const name of ['学1','学2']) assert.ok(!stacks(name).some(e=>e.bays));
  for(const name of ['学4','学5','学6','学7','学8','学9','学10','学14','学23','学24','电子楼','文学楼','主楼']) {
    const units=stacks(name);
    assert.ok(units.filter(e=>e.bays>0).length>=2,name);
  }
  for(const [id,ends] of [[5,[0,4,8,9,10,11,12]],[6,[1,5,9,10,11,12,13]],[7,[0,4,8]],[9,[2,6,10]]]) {
    assert.ok(stacks('学'+id).every(e=>e.paired && !ends.includes(e.edge)));
  }
});

test('short dorm wings have no bedroom grids and one southwest pane has a standee',()=>{
  const dorms=[
    ['b-w221407444',[1,5,9,10,11,12,13]],
    ['b-w221407440',[2,6,10,11,12,13,14]],
    ['b-w221407442',[1,5,9]],
    ['b-w424023183',[3,7,11]],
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

test('the central roofs of dorms 5 and 9 fit inside the three chamfered junctions',()=>{
  for (const name of ['学5','学9']) {
    const building=model.buildings.find(b=>b.name===name && b.model);
    const outline=building.polygons[0][0], roof=building.model.volumes.at(-1).ring;
    assert.equal(roof.length,7);
    assert.deepEqual(roof[0],roof.at(-1));
    for(const [i,p] of roof.slice(0,-1).entries()) {
      const q=roof[i+1];
      assert.ok(insideRing(p,outline) && insideRing([(p[0]+q[0])/2,(p[1]+q[1])/2],outline));
    }
  }
});

test('the five beds south of the west courts have individual fences and open aisles',()=>{
  const beds=model.streets.surfaces.filter(s=>s.flowerBed);
  const fences=model.site.railings.filter(r=>r.bedRise!==undefined);
  const west=beds.filter(b=>b.outline[0][0]<180);
  assert.equal(west.length,5);
  assert.equal(fences.length,beds.length);
  const mid=([x,y],[u,v])=>[(x+u)/2,(y+v)/2];
  for (const [i,{outline,rise}] of beds.entries()){
    const {points,bedRise}=fences[i];
    assert.deepEqual(points,[...outline,outline[0]]);
    assert.equal(bedRise,rise);
    for (let j=1;j<points.length;j++) assert.ok(!allowed(mid(points[j-1],points[j])));
    const index=west.indexOf(beds[i]);
    if(index>0){
      const left=west[index-1].outline;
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

test('walk into every recessed lobby at sill level and return through the same opening',()=>{
  const entries=campusEntrances(model), lobbies=walkVestibules(entries);
  const clear=createWalkable(model,lobbies,true), level=createWalkElevation(model,lobbies);
  for(const e of entries) {
    if(!e.portal || e.portal.through || !e.recess) continue;
    const p=entrancePosition(e,0,.36-e.recess.depth), name=e.building.id+':'+e.id;
    assert.ok(clear(p),name);
    assert.equal(moveHeight(e.approach,p,'walk',0,clear,level),e.base,name);
    assert.equal(moveHeight(p,e.approach,'walk',0,clear,level),level(e.approach),name);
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
  assert.equal(surfaces([-81.5,-183.06]).length,1,'the landing and deck meet at one level');
  const stair=[-85,-184.65];
  assert.ok(floor(stair)>16.92 && floor(stair)<21.33);
  assert.ok(!surfaces(stair).some(s=>s.kind==='deck'),'the upper stair opens to the sky');
  for (const y of [-187.51,-181.79]) {
    const pier=[-82.12,y], deck=floor(pier,21.33);
    assert.ok(Math.abs(deck-21.33)<.01,'a suspended walkway on each side');
    assert.ok(!allowed.atHeight(pier,floor(pier)) && allowed.atHeight(pier,deck),
      'the supporting column stops below the walkway');
  }
});

test('Wentian east wing has a single covered passage at the upper court',()=>{
  for (const y of [252,255,258]) assert.ok(!allowed([-80,y]),'solid east wing at '+y);
  walkBothWays([[-91,276.75],[-66,276.75]]);
});

test('the two flights beside the pool meet a flat landing at the service door',()=>{
  const landing=floor([-73,2.7]);
  for (const x of [-73,-69.3,-65.5]) {
    assert.equal(floor([x,2]),landing);
    assert.equal(floor([x,5.25]),landing);
    assert.ok(floor([x,11])>landing+2 && floor([x,-5])<landing-2);
    walkBothWays([[x,17],[x,3.2],[x,-12],[x,-23]]);
  }
  walkBothWays([[-60.5,23],[-60.7,18],[-64,16.6],[-69,14.3],[-70.8,10.35]]);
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

test('dorms 1 and 2 have separate blue ground passage, upper galleries and rooms',()=>{
  const lobby=campusEntrances(model).find(e=>e.building.id==='b-w286743132' && e.id==='main');
  assert.ok(lobby?.portal && lobby.recess && lobby.normal[1]<-.99,'dorm 2 must keep its south lobby below the deck');
  assert.ok(Math.abs(lobby.point[1]+164.095)<.1);
  walkBothWays([[-148.1,-170],lobby.approach]);
  const below=[-154,-170];
  assert.ok(allowed.atHeight(below,floor(below)));
  assert.ok(!allowed.atHeight(below,21.33));
  walkBothWays([[-172,-170],[-120,-170]]);
  const approach=[-122,-178.45];
  const route=[[-140,-178.45],[-140,-166.4],[-167.3,-166.4],[-167.3,-186.3],[-141,-186.3],[-114,-184.96]];
  let p=approach,z=floor(p);
  for(const q of [...route,...route.slice(0,-1).reverse(),approach]) {
    z=moveHeight(p,q,'walk',0,allowed,floor,z);
    assert.ok(Math.abs(z-(q===approach ? floor(q) : 21.33))<.01,'wrong level at '+q);
    p=q;
  }
});

test('garden paths pass the four tree beds and the moon gate leads through the student centre',()=>{
  walkBothWays([[-100.25,-155],[-100.25,-161],[-98,-163.6],[-81.3,-163.6],[-78.6,-161],
    [-78.6,-151.8],[-81.1,-148.5],[-98,-148.5],[-100.25,-151],[-100.25,-155]]);
  for(const x of [-95.43,-84.1]) for(const y of [-159.65,-152.35]) assert.ok(!allowed([x,y]));
  walkBothWays([[-73,-176.96],[-60,-176.96],[-56,-175.52],[-20,-175.52]]);
  assert.ok(!allowed([-65.6,-173]));
  walkBothWays([[-20,-142.8],[-46.82,-142.8],[-46.82,-134]]);
});

test('the gym walk is clear and the entire exercise area is south of it',()=>{
  const pad=model.streets.surfaces.find(t=>t.material==='rubber-tiles' && insideRing([-84,-30],t.outline));
  assert.ok(pad?.walkable);
  const kinds=['fitness-bars','parallel-bars','sit-up-bench'];
  const equipment=model.fixtures.filter(({at:[x,y],kind})=>
    x>-120 && x<-63 && y>-46 && y<-6 && kinds.includes(kind));
  const pits=model.site.treeRows.filter(t=>t.pit).flatMap(t=>t.points);
  for(const kind of kinds){
    const ys=equipment.filter(item=>item.kind===kind).map(item=>item.at[1]);
    assert.ok(Math.max(...ys)-Math.min(...ys)>3,kind+' should extend beyond the first row');
  }
  for(const {at,width,depth,bearing,kind} of equipment){
    const footprint=boxRing([...at,width,depth,bearing]);
    assert.ok(footprint.every(p=>insideRing(p,pad.outline)),kind+' outside pad at '+at);
    assert.ok(!allowed(at),'missing post or base at '+at);
    const clearance=boxRing([...at,width+1.82,depth+1.82,bearing]);
    assert.ok(!pits.some(p=>insideRing(p,clearance)),'overlapping tree pit at '+at);
  }
  walkBothWays([[-60,-22],[-120,-22]]);
  walkBothWays([[-84,-22],[-84,-46]]);
  walkBothWays([[-110.5,-44],[-72,-44],[-72,-30],[-72,-22]]);
});

test('both marked lanes at dorm 4 clear the racks and the turn towards dorm 5',()=>{
  const door=campusEntrances(model).find(e=>e.building.id==='b-w658166201' && e.id==='main');
  assert.ok(door && door.normal[0]>.95 && allowed(door.approach));
  const south=(x,y)=>[-210+x*.9931-y*.11745,-150.4+x*.11745+y*.9931];
  const marks=model.groundDetails.filter(t=>t.kind==='cycle-symbol').flatMap(t=>t.points);
  for(const y of [-6.19,-8.19]){
    const [x0,y0]=south(-18.18,y);
    assert.ok(marks.some(([x,y])=>Math.hypot(x-x0,y-y0)<.5),'missing west lane symbol at '+y);
    walkBothWays([[-179,-154],south(24,y),south(-21.6,y),[-229,-173.8]]);
  }
  assert.ok(!allowed(south(-15.5,-10.29)),'first high bar has a centre post');
  assert.ok(!allowed(south(-16.7-5.95/2,-4.09)),'end of the drying rack');
  assert.ok(allowed(south(-16.7,-4.09)),'the space under the clothes rail stays open');
});

test('the lower passage follows the walls of Queyuan independently of the garden',()=>{
  const passage=[[-67.57,-176.96],[-67.57,-166.22],[-69.3,-140.2],[-69.3,-138.1],
    [-49.51,-136.42],[-49.38,-142],[-46.82,-142],[-46.82,-134]];
  walkBothWays([[-73,-176.96],...passage]);
  walkBothWays([[-73,-185],[-73,-169],[-73.8,-155],[-73.8,-147],[-74.48,-142],[-76.1,-139],[-80,-137]]);
  assert.ok(floor([-73.4,-184.5])-floor([-68.5,-184.5])>.35,'garden dipped below the southern end of the passage');
  for(const y of [-169,-157,-152,-143]){
    const high=[-73.8,y],low=[-68.5,y];
    assert.ok(floor(high)-floor(low)>.5,'missing drop at '+y);
    assert.equal(moveHeight(high,low,'walk',0,allowed,floor,floor(high)),undefined,'walked through the wall at '+y);
  }
  assert.equal(floor(passage[0]),12.99);
  assert.equal(floor(passage[3]),14.52);
  assert.equal(floor([-46.82,-138.2]),14.52,'flat lane below north stairs');
  for (const x of [-48.8,-44.85]) assert.ok(!allowed([x,-138.2]),'missing stone side at '+x);
});

test('the sole east door of the student centre opens straight into the courtyard gallery',()=>{
  const id='b-w286742670';
  const doors=campusEntrances(model).filter(e=>e.building.id===id && e.normal[0]>.9);
  assert.equal(doors.length,1);
  const [door]=doors;
  assert.ok(door.portal?.through && door.recess);
  assert.ok(Math.abs(door.point[1]+175.52)<.03);
  for(const lateral of [-.85,0,.85]){
    const p=entrancePosition(door,lateral,-door.recess.depth/2);
    assert.equal(floor(p),door.base);
    walkBothWays([[-13,p[1]],p,[-50,p[1]]]);
  }
  for(const lateral of [-1.48,1.48]){
    assert.ok(!allowed(entrancePosition(door,lateral,-.45)),'walked through the door frame');
  }
  assert.ok(!allowed([-21,-185]),'the projecting south wall must stay closed');
  const east=model.site.stairs.find(s=>s.top===door.base && s.lower[0]>door.point[0]);
  const stairs=stairPlan(east);
  for(let j=1;j<east.steps;j++){
    assert.equal(floor(stairs.point(j/east.steps-1e-13,0)),stairs.stepHeight(j+1));
  }
  walkBothWays([[-12,-175.52],[-56,-175.52],[-60,-176.96],[-73,-176.96]]);
});

test('the west straight, northwest corner and north arc meet on every tier',()=>{
  const sectors=model.site.stairs.filter(s=>s.upperEdge && s.seating);
  assert.ok(sectors.length>0);
  const plans=sectors.map(stairPlan);
  for(let i=0;i<sectors[0].steps;i++){
    const t=(i+.5)/sectors[0].steps, level=plans[0].stepHeight(i+1);
    const straightX=-60.3-5.9*t;
    const row=[[straightX,111],[straightX,125],[straightX,139.5],[straightX,153]];
    for (const plan of plans){
      const section=plan.sections[0], start=section.at(t,0);
      const [x,y]=row.at(-1);
      assert.ok(Math.hypot(start[0]-x,start[1]-y)<.001,'open joint at '+start);
      row.push(section.at(t,.5),section.at(t,1));
    }
    for(const p of row)assert.ok(Math.abs(floor(p)-level)<.001,'tier height at '+p);
    walkBothWays(row);
    // Stop short of the two stone stair handrails.
    walkBothWays([[straightX,47.85],[straightX,64.5],[straightX,81.6]]);
  }
  walkBothWays([[-59,46.2],[-68,46.2],[-68,152.5]]);
  assert.ok(!allowed([-65.85,99.45]),'the stage backdrop must be solid');
  walkBothWays([[-59,85.2],[-67.5,85.2],[-67.5,90],[-63.5,90],[-63.5,109]]);
});

test('south court stairs lead down to parking and the steep track bank has no crossing',()=>{
  walkBothWays([[-21,-91],[-21,-65],[-21,-59]]);
  for(const x of [-60,-22,21]) {
    assert.ok(floor([x,1])-floor([x,-5])>4);
    assert.equal(moveHeight([x,-5],[x,1],'walk',0,allowed,floor),undefined);
  }
  assert.equal(moveHeight([-10.6,183],[-10.6,187],'walk',0,allowed,floor),undefined);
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
    for(const north of [y-outer,y-width/2+.04,y,y+width/2-.04,y+outer]){
      const p=[x,north];
      assert.ok(allowed(p),'open road at '+p);
      // Check the road crown separately from the raised footways.
      const lip=Math.abs(north-y)>width/2 ? .095 : 0;
      assert.ok(Math.abs(floor(p)-floor([x,y])-lip)<.006,'cross slope at '+p);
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
    ...[-182.2,-187.1].map(y=>[[-103,-184.65],[-80,-184.65],[-80,y],[-93.8,y],[-96.9,-184.98],[-114,-184.96]]),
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

test('both covered library passages lead to the sides of Linglong Hall',()=>{
  walkBothWays([[234,-114],[241.65,-106.2],[250.6,-99.4],[247,-89],[238,-81],[222,-75],[222,-31]]);
  walkBothWays([[148,-115],[141.68,-107.88],[133.5,-97.2],[139,-87],[159.8,-74],[159.8,-29]]);
  for(const p of [[250,-115],[133,-117],[267.9,-91],[114,-94]]) assert.ok(!allowed(p),String(p));
  const stairs=model.buildings.find(t=>t.name==='主楼').model.volumes.filter(t=>t.walkableTop && t.box?.[0]===192.5);
  assert.ok(stairs[0].box[2]>stairs[15].box[2]);
  assert.ok(stairs.some(t=>t.stairInscription?.text.includes('学在山大')));
});

test('new garden paths meet the north road and both blocked road arms stay closed',()=>{
  walkBothWays([[370.9,84],[370.9,72.5],[371,65.3],[358,61],[354,55],[355,48],[361,44],[370,45.7],[376,51.4],[378,58.8],[371,65.3]]);
  walkBothWays([[298.18,3.5],[298.18,11.4],[298.18,15.25],[297.9,38.63],[297.9,41]]);
  walkBothWays([[183.9,84],[183.9,73],[184,51]]);
  walkBothWays([[-172,-157],[-125,-157]]);
  for(const p of [[485,98],[496,88]]) assert.equal(moveHeight([485,88],p,'walk',0,allowed,floor),undefined);
  assert.notEqual(model.streets.roads['east-campus-north-avenue'].surface,'concrete');
});

test('library east grove has one tiled connection to each destination and no duplicate roadbed',()=>{
  const paths=model.groundDetails.filter(d=>d.kind==='brick-inlay' &&
    d.points.some(([x,y])=>x>242 && x<368 && y>-263 && y<-139));
  assert.equal(paths.length,2);
  const road=id=>model.roads.find(r=>r.id===id);
  const west=model.groundDetails.find(d=>d.kind==='brick-inlay' &&
    d.points.some(([x,y])=>x===75.26 && y===-167.45));
  for (const [id,exit] of [['library-east-grove',[291,-138]],['osm:way/680301594',[374.01,-264.35]]]) {
    const {points}=road(id);
    assert.ok(model.streets.coveredRoads.includes(id));
    const route=points[0][0]===exit[0] ? [...points].reverse() : points;
    const finish=paths.find(d=>d.points[0][0]===points[0][0]);
    assert.deepEqual(finish.points,points);
    assert.equal(finish.panelSpacing,west.panelSpacing);
    assert.deepEqual(route.at(-1),exit);
    const y=route[0][1];
    assert.ok(y>-196.65 && y<-189);
    walkBothWays([[235,y],...route]);
  }
});

test('asphalt approaches keep their widths, the dorm footway and the two courtyard exits',()=>{
  for(const [id,width] of [['literature-east-access',8.1],['east-sports-avenue',10.3],['osm:way/154815992',3.1]]) {
    const profile=model.streets.roads[id];
    assert.equal(profile.width,width);
    assert.notEqual(profile.surface,'concrete');
    if(width<4) assert.equal(profile.surface,'asphalt');
    walkBothWays(model.roads.find(r=>r.id===id).points);
  }
  const ground=groundFinishes(model);
  for(const x of [-104,-97,-90,-60,-54]) {
    const y=-329.23+(x+107.02)*5.15/56.37;
    assert.equal(ground.at([x,y+4.8]).kind,'walk');
  }
  for(const [x,y] of [[-115,-330],[-75,-326]]) {
    assert.equal(ground.at([x,y+4.8]).kind,'apron');
    walkBothWays([[x,y-1],[x,y+8]]);
  }
});

test('the speed display is scenery and the track enclosure excludes tree rows',()=>{
  const board=model.fixtures.find(f=>f.kind==='speed-board');
  assert.ok(board && !board.landmarkId);
  assert.ok(!model.landmarks.some(m=>m.id==='speed-board'));
  const {treeExclusion}=model.sportsGrounds.find(g=>g.id==='athletics-apron');
  for(const pt of [[47,24],[49,53],[43.7,60.8],[48,78.25]]) assert.ok(insideRing(pt,treeExclusion));
  for(const pt of [[55,23],[55,70]]) assert.ok(!insideRing(pt,treeExclusion));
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

test('ridge path reaches both observatory courts and both west entrances',()=>{
  const west=model.buildings.find(b=>b.id==='b-w431877037');
  const tower=model.buildings.find(b=>b.partOf===west.id && b.model?.volumes.some(v=>v.observatory));
  const east=model.buildings.find(b=>b.id==='b-w431877035');
  assert.ok(tower.model.volumes.some(v=>v.observatory==='slider' && v.roofRise>0));
  assert.ok(east.model.volumes.some(v=>v.observatory==='fan' && v.roofRise>0));
  assert.equal(tower.base,west.base);
  const ridge=model.roads.find(r=>r.id==='osm:way/110497607');
  walkBothWays(ridge.points);
  const approach=ridge.points.at(-1);
  walkBothWays([approach,[-172.47,476.67],[-174.88,479.08]]);
  walkBothWays([approach,[-178.3,473.735],[-180.97,473.735]]);
});

test('library flower boxes leave the axis open and the west flight reaches the door',()=>{
  const boxes=model.fixtures.filter(f=>f.kind==='flower-box');
  const plaza=model.site.terraces.find(t=>t.id==='library-middle-terrace');
  const local=boxes.filter(f=>insideRing(f.at,plaza.outline));
  assert.equal(local.length,6);
  for(const f of local){
    assert.equal(floor(f.at),f.floor);
    assert.ok(!allowed(f.at));
  }
  walkBothWays([[193.7,-211],[193.7,-170]]);
  walkBothWays([[84,-167.42],[132.4,-167.29],[145.81,-166.59],[153,-166.5]]);
  const entries=campusEntrances(model);
  const door=entries.find(e=>e.building.id==='b-w286743242' && e.id==='west-ring');
  const path=[[112.5,-167.3],[112.5,-145.9],entrancePosition(door,0,.45)];
  walkBothWays(path,walkVestibules(entries));
  assert.equal(floor(path.at(-1)),door.base);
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

test('a path with sub-centimetre survey points keeps its precision in transit',()=>{
  const original={terrain:{size:[2,1],heights:[.08,.11]}, outline:[[43.1,-57],[45.36,-56.87],[43.1,-57]],
    lowerEdge:[[-60.3,153],[-57.78124,157.253]]};
  const wire=JSON.parse(JSON.stringify(packTerrain(original)));
  assert.deepEqual(wire.outline.pointsCm,[4310,-5700,226,13,-226,-13]);
  assert.deepEqual(wire.lowerEdge,original.lowerEdge);
  assert.deepEqual(unpackTerrain(wire),original);
  assert.throws(()=>unpackTerrain({deltaPaths:true,outline:{pointsCm:[1,2,3]}}));
});

test('road tapers leave both sides of the carriageway and walk facing forward',()=>{
  for(const s of sectionsOf(model)){
    const [a,b]=s.band(0,0);
    for(const [p,q,r,t] of [s.roadbed,s.outline]){
      for(const [from,to] of [[p,q],[t,r]]) {
        const projection=(to[0]-from[0])*(b[0]-a[0])+(to[1]-from[1])*(b[1]-a[1]);
        assert.ok(projection>0,s.road+' '+s.index);
      }
    }
  }
});

test('surveyed kerbs vary by street, side and section',()=>{
  const sections=sectionsOf(model);
  const section=(id,index)=>sections.find(s=>s.road===id && s.index===index);
  const avenue=section('east-sports-avenue',1);
  assert.equal(streetEdge(avenue,1).paving,'blue');
  assert.equal(streetEdge(avenue,-1).paving,'brick');
  assert.equal(streetEdge(section('osm:way/110497605',11),-1).paving,'rubber');
  const lane=section('osm:way/110497603',8);
  assert.equal(walkRise(lane,1),roadRise);
  assert.ok(walkRise(lane,-1)>roadRise);
  assert.ok(walkRise(section('osm:way/110497603',2),1)<walkRise(avenue,1));
  for (const [road,profile] of Object.entries(model.streets.roads)) {
    for(const [key,width] of Object.entries(profile.sidewalkWidths ?? {})) {
      assert.ok(width>0 && section(road,Number(key))?.sidewalk===width,road+' '+key);
    }
    for(const rule of profile.edges ?? []) for(const i of rule.sections ?? []) assert.ok(section(road,i),road+' '+i);
  }
});

test('Xuesi to the Arts Building has matching kerbs, paving and passable crossings',()=>{
  const road=sectionsOf(model).filter(s=>s.road==='osm:way/658166233');
  for(const index of [1,2,3]) {
    const s=road.find(section=>section.index===index);
    assert.deepEqual(streetEdge(s,1),streetEdge(s,-1));
    assert.equal(streetEdge(s,1).paving,'interlocking');
    assert.equal(streetEdge(s,1).kind,'sawn');
    assert.ok(s.sidewalk>=2.5);
  }
  const bend=road.find(s=>s.index===4);
  assert.equal(streetEdge(bend,1).paving,undefined);
  assert.equal(bend.sidewalk,bend.profile.sidewalk);
  for(const [x,y] of [[374.32,-290.25],[375.02,-349.35],[376.12,-442.3],[373.36,-207.97]]) {
    const crossing=model.streets.crossings.find(c=>Math.hypot((c.from[0]+c.to[0])/2-x,(c.from[1]+c.to[1])/2-y)<.1);
    assert.ok(crossing);
    assert.ok(crossing.rise>roadRise && crossing.rise<roadRise+.03);
    walkBothWays(Array.from({length:57},(_,i)=>[x-5.6+i*.2,y]));
  }
});

test('Haiyun Road carries both brick walks across the Xuesi junction up to the east gate',()=>{
  const road=sectionsOf(model).filter(s=>s.road==='osm:way/110498177');
  assert.equal(road.length,6);
  for(const section of road) {
    assert.equal(streetEdge(section,1).kind,'sawn');
    assert.deepEqual(streetEdge(section,1),streetEdge(section,-1));
    assert.ok(section.profile.centerLine);
    const gate=section.index===6;
    assert.equal(streetEdge(section,1).paving,gate ? undefined : 'brick');
    if(!gate) assert.ok(section.sidewalk>=2.5);
  }
  for(const offset of [-5.55,0,5.55]) {
    const path=[];
    for(const s of road.slice(0,-1)) {
      for(let i=0;i<s.length;i+=.25) {
        const p=s.band(offset,offset,i/s.length,i/s.length)[0];
        if(p[0]>244 && p[0]<544) path.push(p);
      }
    }
    walkBothWays(path);
  }
});

test('through streets retain the surveyed paving between junctions and across way IDs',()=>{
  const sections=sectionsOf(model);
  const run=id=>sections.filter(s=>s.road===id);
  for(const s of [...run('west-courts-south-road'),...run('osm:way/110497614')]) {
    assert.equal(s.sidewalk,2.6);
    assert.equal(streetEdge(s,1).kind,'sawn');
    assert.deepEqual(streetEdge(s,1),streetEdge(s,-1));
    assert.ok(s.profile.centerLine && s.profile.edgeLines);
  }
  const teaching=run('osm:way/656128891');
  for(const s of teaching.filter(s=>s.index>=2 && s.index<=4)) {
    assert.equal(streetEdge(s,1).paving,'brick');
    assert.equal(streetEdge(s,-1).paving,'brick');
  }
  assert.equal(streetEdge(teaching.at(-1),-1).paving,'blue');
  for(const s of run('east-campus-north-avenue').slice(0,4)) {
    assert.equal(streetEdge(s,1).paving,'blue');
    assert.equal(streetEdge(s,-1).paving,'blue');
  }
  assert.ok(run('osm:way/110497613')[0].profile.centerLine);
  assert.ok(run('osm:way/658166208')[0].profile.dashed);
});

test('the east fence clears the blue walk and keeps the residential blocks outside',()=>{
  const path=[];
  for(const s of sectionsOf(model)) {
    if(s.road!=='east-sports-avenue' && s.road!=='east-campus-north-avenue') continue;
    for(let i=0;i<s.length;i+=.3) {
      const p=s.band(-5.73,-5.73,i/s.length,i/s.length)[0];
      if(p[1]>-256 && p[1]<79) path.push(p);
    }
  }
  assert.ok(path.length>1100);
  walkBothWays(path.sort((a,b)=>a[1]-b[1]));
  for(const id of ['b-w286742195','b-w286742623','b-w286742167','b-w286743159']) {
    assert.equal(model.buildings.find(b=>b.id===id).campus,false);
  }
});

test('the track has fifteen equal painted blocks measured along the middle tier',()=>{
  const tiers=model.site.stairs.filter(s=>s.seating && s.lower[1]>0);
  const straight=tiers.filter(s=>!s.upperEdge).sort((a,b)=>a.lower[1]-b.lower[1]);
  const blocks=[];
  for(const s of [...straight,...tiers.filter(s=>s.upperEdge)]) {
    const plan=stairPlan(s);
    const length=plan.sections.reduce((n,{at})=>n+Math.hypot(...at(.5,0).map((x,i)=>x-at(.5,1)[i])),0);
    const prev=blocks.at(-1);
    if(prev && prev.color===s.seating && s!==straight[2]) prev.length+=length;
    else blocks.push({color:s.seating,length});
  }
  assert.equal(blocks.length,15);
  for(const b of blocks) assert.ok(Math.abs(b.length-17.475)<.001,JSON.stringify(b));
  assert.deepEqual(blocks.slice(10,14).map(b=>b.color),blocks.slice(2,6).map(b=>b.color));
  assert.equal(blocks.at(-1).color,'#36825b');
  assert.ok(tiers.some(s=>s.lower[0]>40 && s.lower[1]<104));
  assert.deepEqual(blocks.slice(2,6).map(b=>b.color),blocks.slice(6,10).map(b=>b.color));
});

test('art courtyard and literature forecourt keep a clear drive through the paving',()=>{
  const asphalt=p=>model.streets.surfaces.some(s=>s.material==='asphalt' && insideRing(p,s.outline));
  const ground=groundFinishes(model);
  for(let x=377;x<=387;x+=.25){
    const p=[x,-208];
    assert.ok(asphalt(p));
    assert.equal(ground.at(p)?.kind,'apron');
    assert.ok(!model.streets.surfaces.some(s=>s.material==='brick' && insideRing(p,s.outline)));
  }
  for(let x=360;x<=383;x++) assert.ok(asphalt([x,-6]));
  walkBothWays([[370,-208],[380,-208],[386,-206],[391,-205]]);
  walkBothWays([[349,-6],[370.5,-6],[370.5,-2],[370.5,1],[370.5,1.95]],walkVestibules(campusEntrances(model)));
  assert.ok(!allowed([364.13,1.97]));
  walkBothWays([[390,-6],[371,-6],[365,-14],[365,-37],[378,-37],[378,-17],[390,-6]]);
});

test('waste yard has open bays but the posts, end rooms and rear wall block passage',()=>{
  for(const p of [[-224.29,205.45],[-232.43,205.45],[-220,209],[-219,192],[-233,213.87]]) assert.ok(!allowed(p),String(p));
  walkBothWays([[-186,193],[-195,195],[-206,200],[-232,200],[-234,201],[-234,211]]);
  walkBothWays([[-230,210],[-230,200],[-230,192]]);
});

test('the brick parking court turns north to the separate east entrance',()=>{
  const doors=campusEntrances(model).filter(e=>e.building.id==='b-w286742960');
  const vestibules=walkVestibules(doors);
  const elevation=createWalkElevation(model,vestibules);
  assert.equal(doors.length,2);
  for(const e of doors) {
    assert.ok(e.id==='south' ? e.normal[1]<-.99 : e.id==='east' && e.normal[0]>.99);
    assert.ok(Math.abs(elevation(entrancePosition(e,0,-.13))-e.base)<.01);
  }
  walkBothWays([[405,-4],[420,1],[422,13],[424,17],[446.15,17],[446.15,26.29],[446.15,27.9],[446.15,28.85]],vestibules);
  walkBothWays([[447,18],[471,19],[472,25],[471.15,42],[471.15,47.9],[468.81,47.9]]);
  walkBothWays([[469,47.9],[480.6,47.9],[481,33],[482,9],[483,-35]]);
  assert.ok(!allowed([441,10.25]));
});

test('campus wayfinding follows walkable segments through the course and to upper and lower sports entrances',async()=>{
  const doors=campusEntrances(model);
  const entries=walkVestibules(doors);
  const permits=createWalkable(model,entries),elevation=createWalkElevation(model,entries);
  const planner=footPlanner(model);
  const landmark=id=>model.landmarks.find(l=>l.id===id).point;
  const door=label=>doors.find(e=>e.label===label).approach;
  const south=model.travelPoints.find(p=>p.landmarkId==='campus-gate').arrival;
  const checkpoints=[south,landmark('motto-stone'),landmark('hang-sculpture'),door('图书馆南侧主入口'),landmark('confucius-statue')];
  const trace=model.roads.find(r=>r.id==='osm:way/970258577').points.slice(0,-1);
  const spawn=[0,1].map(i=>trace.reduce((sum,p)=>sum+p[i],0)/trace.length);
  const paths=checkpoints.slice(1).map((p,i)=>[planner.nearest(checkpoints[i]),planner.nearest(p)]);
  for(const label of ['知行会堂正门','体育馆高台入口','一楼游泳馆西侧入口','二楼羽毛球馆西侧入口']) {
    paths.push([spawn,door(label)]);
  }
  for(const [start,end] of paths){
    const result=await planner.plan(start,end);
    assert.ok(result,'missing path '+start+' -> '+end);
    assert.deepEqual(result.at(-1),end);
    let z=elevation(start);
    for(let i=1;i<result.length;i++) {
      z=moveHeight(result[i-1],result[i],'walk',0,permits,elevation,z);
      assert.notEqual(z,undefined,'path crosses barrier at '+result[i]);
    }
    assert.ok(Math.abs(z-elevation(end))<.1,'wrong destination floor');
  }
});

test('tennis levels meet at two narrow stairs, with no shortcut over the bank or east wall',()=>{
  const slots=[];
  for(let i=-1675;i<=-720;i+=2) {
    const x=i/10;
    const step=moveHeight([x,164],[x,176],'walk',0,allowed,floor);
    if(step!==undefined) slots.push(x);
  }
  for(const x of [-163.8,-73.1]) {
    walkBothWays([[x,164],[x,166.4],[x,174],[x,176]]);
    assert.ok(slots.some(a=>Math.abs(a-x)<.2));
  }
  assert.ok(slots.every(x=>Math.abs(x+163.8)<.91 || Math.abs(x+73.1)<.91),slots.join(','));
  walkBothWays([[-74,138],[-72.4,138],[-71.6,138],[-68,138],[-61,138]]);
  assert.ok(Math.abs(floor([-72.4,138])-floor([-71.6,138])-.5)<.01);
  assert.equal(moveHeight([-92,136],[-92,131],'walk',0,allowed,floor),undefined);
  for(const y of [142,157,167,185,201])
    assert.equal(moveHeight([-74,y],[-68,y],'walk',0,allowed,floor),undefined);
});

test('dorm 24 has two entrances on the southern facades and no freestanding glass room',()=>{
  const dorm=model.buildings.find(b=>b.id==='b-w424023173');
  const doors=campusEntrances(model).filter(a=>a.building.id===dorm.id);
  assert.equal(doors.length,2);
  assert.ok(doors.every(a=>a.normal[1]<-.98 && allowed(a.approach)));
  assert.ok(!dorm.model.volumes.some(v=>v.box?.[0]===-194 && v.top===3));
});

test('a shared viewpoint distinguishes the two levels and rejects forged floors and invalid locations',()=>{
  const point=[-114,-184.96];
  for(const {height} of surfaces(point)) {
    const pose={point,floor:height,yaw:-2.412345,pitch:-.123456};
    const decoded=unpackView(packView(pose));
    assert.deepEqual(resolveView(model,allowed,floor,decoded),pose);
    assert.equal(resolveView(model,allowed,floor,{...pose,floor:999}),undefined);
    assert.equal(resolveView(model,allowed,floor,{...pose,point:[1e4,1e4]}),undefined);
  }
  for(const raw of ['','1,2,3,4','NaN,2,3,4,5','1,,3,4,0','1,2,3,4,-20','1,2,3,10,0',['1,2,3,4,0']])
    assert.equal(unpackView(raw),undefined);
});

test('roadside planting reaches both library approaches without extending the laboratory walk',()=>{
  const patches=model.groundCover.patches;
  for(const p of [[32,-87],[86,-105],[338,-175],[253,-480],[276,-476],[401,-430]]) {
    assert.ok(patches.some(v=>insideRing(p,v.outline)),String(p));
  }
  const teaching=model.streets.roads['osm:way/656128891'];
  assert.ok(teaching.surface!=='concrete' && teaching.centerLine);
  const road=sectionsOf(model).filter(s=>s.road==='osm:way/658166233' && s.index<=3);
  for(const s of road) assert.equal(s.sidewalk,2.65);
  for(const p of [[380.1,-164],[366,-145]]) {
    assert.ok(!model.streets.surfaces.some(s=>s.material==='interlocking' && insideRing(p,s.outline)));
  }
});

test('the two shores, garden walks, library steps and engraved stones keep their finished surfaces',()=>{
  for(const id of ['west-lake-path','east-lake-path']) {
    assert.equal(model.site.terraces.find(t=>t.id===id).paving,'turf');
  }
  const path=id=>model.roads.find(r=>r.id===id).points;
  const south=path('east-courts-south-path');
  assert.ok(south.every(([,y])=>y<-430));
  assert.ok(south.some(p=>p.join()===path('east-courts-entrance-path')[0].join()));
  walkBothWays(south);
  for(const n of [210,212,213,214]) {
    const id='osm:way/658166'+n;
    assert.ok(model.streets.coveredRoads.includes(id));
    assert.ok(model.groundDetails.some(d=>d.kind==='garden-path' && JSON.stringify(d.points)===JSON.stringify(path(id))));
  }
  for(const x of [168,193.7,220]) walkBothWays([[x,-202],[x,-168]]);
  for(const name of ['文心湖','實崇','新求','賢育國為','有蛇出没 注意安全','学思楼']) {
    assert.ok(model.fixtures.some(f=>f.inscription===name && f.height>=1.5),name);
    assert.ok(!model.signs.some(f=>f.text===name));
  }
  const bed=model.streets.surfaces.find(b=>b.flowerBed && insideRing([199,-446],b.outline));
  assert.ok(bed && bed.outline.every(p=>p[1]<-444));
});

test('south fence bows around the track and the raised north fence meets the hillside',()=>{
  const rails=model.site.railings;
  const south=rails.find(r=>r.lettering==='人人爱运动无处不体育');
  assert.ok(south.courtScreen && south.points[0][1]>9 && south.points.at(-1)[1]>9);
  assert.ok(Math.min(...south.points.map(p=>p[1]))<0);
  const walls=rails.filter(r=>r.wallHeight);
  assert.ok(walls.length>0 && walls.every(r=>r.courtScreen));
  for(let i=1;i<walls.length;i++) assert.deepEqual(walls[i-1].points.at(-1),walls[i].points[0]);
  assert.ok(groundHeight(model.terrain,-11,200)>walls[0].floor+3.25);
});

test('the track slogan has one source and no old sign faces behind the curved fence',()=>{
  const slogan='人人爱运动无处不体育';
  assert.equal(model.site.railings.filter(r=>r.lettering===slogan).length,1);
  const reversed=[...slogan].reverse().join('');
  assert.ok(!model.signs.some(s=>[slogan,reversed].includes(s.text.replace(/\s+/g,''))));
});

test('fans are on the trench floor, clear of the retaining lip and the former bank slope',()=>{
  const trench=model.site.terraces.find(t=>t.id==='track-cooling-trench');
  const units=model.fixtures.filter(f=>f.kind==='condenser');
  const siteHeight=createSiteElevation(model);
  assert.ok(units.length>1);
  for(const f of units) {
    assert.ok(f.floor+f.height>trench.cut.rimHeight+.12);
    for(const point of [f.at,...boxRing([...f.at,f.width,f.depth,f.bearing])]) {
      assert.ok(insideRing(point,trench.outline));
      assert.equal(siteHeight(point),trench.height);
    }
  }
});

test('the east sign and three-figure sculpture remain scenery, with a paved plinth',()=>{
  const sign=model.fixtures.find(f=>f.kind==='direction-post');
  assert.ok(sign && !sign.landmarkId);
  for(const road of ['致远路','彩槐路','玲珑路']) assert.ok(sign.inscription.includes(road));
  const star=model.fixtures.find(f=>f.kind==='wisdom-star');
  assert.ok(star && !star.landmarkId);
  assert.ok(!model.landmarks.some(l=>['智慧之星','田径场东门路牌','文学楼北侧林间步道'].includes(l.name)));
  for(const pt of boxRing([...star.at,star.width,star.depth,star.bearing])) {
    const paving=model.streets.surfaces.filter(s=>insideRing(pt,s.outline));
    assert.ok(paving.some(s=>s.material==='stone'));
    assert.ok(!paving.some(s=>s.material==='planting'));
  }
});

test('the dormitory approaches stay open past the cycle bays and the sign faces the street',()=>{
  const stone=model.fixtures.find(f=>f.inscription==='文乐苑');
  const [,,a,b]=model.roads.find(r=>r.id==='west-dorm-access').points;
  const bearing=Math.atan2(a[1]-b[1],a[0]-b[0])*180/Math.PI;
  assert.ok(Math.abs(stone.bearing-bearing)<1);
  for(const {point:[x,y]} of parkedVehiclePlacements(model)) {
    if(x<-175 && x>-183) assert.ok(Math.abs(y+206.85)>2);
  }
  walkBothWays([[-171,-227],[-184,-227],[-202,-232],[-220,-228],[-227,-226]]);
  const east=campusEntrances(model).find(e=>e.building.name==='学7' && e.id==='east-court');
  assert.ok(east?.portal && east.normal[0]>.99 && east.canopy?.rise>0);
  walkBothWays([[-79,-292.04],[-95,-292.04],east.approach]);
  walkBothWays([[-76.5,-251.2],[-76,-259],[-75,-272],[-65,-278],[-65,-290],[-45.4,-290]]);
  walkBothWays([[-174,-126],[-160,-124],[-147,-121],[-138,-121],[-135,-121]]);
});

test('the brick sidewalk continues east of the literature west steps',()=>{
  const segment=sectionsOf(model).find(s=>s.road==='osm:way/656128891' && s.index===1);
  for(const side of [1,-1]) assert.equal(streetEdge(segment,side).paving,'brick');
  walkBothWays([[288,-4],[298.21,-4],[298.2,1],[298.18,5.6],[298.18,12.2],[298.18,16.3]]);
});

test('the four crossings under dorm 14 stay open between the two courtyards',()=>{
  const dorm=model.buildings.find(b=>b.name==='学14');
  for(const route of [
    [[-143,-385.2],[-166,-387.8],[-183,-390]],
    [[-141,-413.3],[-168,-416.7],[-187,-419.1],[-197,-420.2]],
    [[-139,-436.07],[-157,-438.2],[-179,-440.85]],
    [[-136,-465.46],[-158,-468.03],[-177,-470.13]],
  ]) walkBothWays(route);
  for(const p of [[-160,-386.8],[-188,-419],[-151,-437.5],[-159,-468]]) {
    assert.ok(dorm.model.volumes.some(v=>v.soffit && insideRing(p,v.ring ?? dorm.polygons[0][0])),String(p));
  }
});

test('the dorm courtyards have real portals and clear approaches between parking strips',()=>{
  const entries=campusEntrances(model);
  for(const n of [19,20,21,22]){
    const e=entries.find(e=>e.landmarkId==='dorm-'+n);
    assert.ok(e?.portal && e.recess && allowed(e.approach),'dorm '+n);
  }
  walkBothWays([[-79.06,-486],[-78.31,-492.47]]);
  walkBothWays([[-28.2,-481],[-27.24,-495]]);
  walkBothWays([[-32.19,-441],[-30.75,-453.9]]);
  walkBothWays([[-32.2,-438],[-33.22,-433.2]]);
  walkBothWays([[-54,-440],[14.6,-431.9]]);
  walkBothWays([[-129,-437.2],[-116,-436],[-111,-435.7]]);
  walkBothWays([[-94,-445],[-95.88,-428]]);
  const entry=model.streets.surfaces.find(s=>s.material==='stone' && insideRing([-95,-434],s.outline));
  assert.ok(entry && !insideRing([-94,-445],entry.outline));
});

test('the sculpture garden, track steps and west court gates meet their paths',()=>{
  walkBothWays([[-120.7,-222],[-122.21,-229],[-121,-238],[-119,-243]]);
  assert.ok(!model.streets.surfaces.some(s=>s.material==='brick' && insideRing([-122,-233],s.outline)));
  walkBothWays([[67,86.4],[60.45,86.4],[50.1,86.4],[44.3,86.4],[38,86.4]]);
  assert.ok(floor([50,86.4])-floor([60.5,86.4])>2);
  assert.equal(allowed([57.62,87.73]),false);
  walkBothWays([[21,-452.44],[35.4,-452.08]]);
  walkBothWays([[35.8,-462],[35.8,-452]]);
  assert.equal(allowed([31.3,-434.6]),false);
});

test('the motto junction is clear across the zebra and the diagonal path reaches Zhixing',()=>{
  const throat=model.streets.surfaces.find(s=>s.driveway && s.material==='asphalt' && insideRing([200,-475],s.outline));
  assert.ok(throat);
  for(const x of [192,197,203,208]) assert.ok(insideRing([x,-478],throat.outline));
  walkBothWays([[289,-462],[312,-482],[345,-481.7],[375,-481.2],[405,-480]]);
});

test('the opening next to the dorm 12 storefront connects to the inner court',()=>{
  const west=model.buildings.find(b=>b.name==='西区宿舍群');
  walkBothWays([[-145,-372],[-165.62,-374.21],[-195.48,-377.64],[-197.4,-377.85],[-196.7,-385.16]]);
  for(const q of [[-166,-379],[-167,-369],[-165.36,-376.543]])assert.equal(allowed(q),false);
  assert.ok(west.model.volumes.some(v=>v.soffit && west.base+v.bottom*modelScale(west)>floor([-174,-375.15])+2.6));
});

test('photo guesses score camera position and compass heading independently',()=>{
  const from=[10,-2];
  for(const [target,bearing] of [[[10,8],0],[[20,-2],90],[[10,-12],180],[[0,-2],270]]) {
    assert.equal(shotBearing(from,target),bearing);
  }
  const answer={from,bearing:359};
  assert.equal(scoreShot({from,bearing:1},answer).degrees,2);
  assert.equal(scoreShot({from,bearing:1},answer).points,1000);
  assert.equal(scoreShot({from,bearing:179},answer).points,600);
  assert.equal(scoreShot({from:[10,398],bearing:359},answer).points,400);
  assert.equal(scoreShot({from:[10,398],bearing:89},answer).points,0);
  const partial=scoreShot({from:[10,98],bearing:44},answer);
  assert.ok(partial.position>0 && partial.position<600 && partial.direction>0 && partial.direction<400);
  assert.equal(partial.points,partial.position+partial.direction);
  for(const c of clues) {
    const focus=c.point ?? model.landmarks.find(l=>l.id===c.id)?.point ?? model.buildings.find(b=>b.id===c.id).center;
    const separation=Math.hypot(c.from[0]-focus[0],c.from[1]-focus[1]);
    assert.ok(separation>4 && separation>Math.abs(c.lift-c.aim)*.4,'near vertical shot at '+c.from);
  }
});

test('daily rounds cover the survey, including the three-way sign, without consecutive repeats',()=>{
  assert.equal(clues.length,18);
  assert.ok(clues.some(c=>c.name==='田径场东门路牌' && model.fixtures.some(f=>f.kind==='direction-post' && Math.hypot(f.at[0]-c.point[0],f.at[1]-c.point[1])<.1)));
  for(const c of clues) {
    if(c.id) assert.ok(model.buildings.some(b=>b.id===c.id) || model.landmarks.some(l=>l.id===c.id && l.point));
    else assert.ok(insideRing(c.point,model.boundary));
  }
  const days=clues.length/3;
  for(let start=21000;start<21366;start+=days) {
    const seen=new Set();
    for(let day=start;day<start+days;day++) {
      const set=dailyClues(clues,day);
      assert.equal(set.length,3);
      assert.deepEqual(dailyClues(clues,day),set);
      for(const clue of set) {
        assert.ok(!dailyClues(clues,day-1).includes(clue));
        seen.add(clue);
      }
    }
    assert.equal(seen.size,clues.length);
  }
});

test('every collection item is within discovery range of a walkable spot',()=>{
  const entries=collection(model);
  assert.deepEqual(entries.map(i=>i.id),['swan','iron','frog','sail','confucius','pan','wisdom','snake']);
  for(const entry of entries) {
    let found=false;
    for(let r=1;r<entry.radius && !found;r++) for(let i=0;i<32;i++) {
      const a=Math.PI*i/16;
      if(allowed([entry.at[0]+r*Math.cos(a),entry.at[1]+r*Math.sin(a)])) { found=true; break; }
    }
    assert.ok(found,entry.id);
  }
});

test('the recessed reading room wraps the northwest corner of Beiheng',()=>{
  const building=model.buildings.find(b=>b.name==='北衡楼');
  const faces=building.model.volumes.find(v=>v.top===78.2).indexedFacades;
  const glazing=edge=>faces.find(f=>f.edges.includes(edge)).bands.find(b=>b.rows===3 && b.recess>.5);
  const west=glazing(1),north=glazing(5);
  assert.ok(west.from<.04 && west.to>.3 && north.to>.98);
  for(const key of ['bottom','top','step','recess']) assert.equal(west[key],north[key]);
});
