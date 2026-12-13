import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createSurfaceQuery,createWalkElevation,createWalkable,moveHeight} from '../../packages/contracts/navigation.ts';
import {stairPlan} from '../../packages/contracts/site.ts';
import {campusEntrances} from '../../packages/contracts/entrances.ts';

const model=JSON.parse(readFileSync(new URL('../../data/generated/scene.json',import.meta.url)));
const surfaces=createSurfaceQuery(model), floor=createWalkElevation(model), allowed=createWalkable(model);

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
