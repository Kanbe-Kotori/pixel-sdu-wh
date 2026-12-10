import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.argv[2] ?? 'local/research/campus-open-suite/upstream';
const fromKit = path => import(pathToFileURL(resolve(root,path)));
const { createArchKitBuilder } = await fromKit('packages/world-kits/src/campus-arch-kit.js');
const { Matrix4, MeshBasicMaterial, Vector3 } = await fromKit('vendor/three/build/three.module.js');
const source = JSON.parse(await readFile(new URL('../../data/curation/photo-models.json',import.meta.url),'utf8'));
const wallMat = new MeshBasicMaterial();
const glassMatte = new MeshBasicMaterial();
const palette = {stoneWhite:wallMat,glassMatte,mullionDark:wallMat};
const matrix = new Matrix4(), point = new Vector3(), size = new Vector3();
const near = (actual,expected) => assert.ok(Math.abs(actual-expected)<.0002,`${actual} differs from ${expected}`);

const report = [];
for (const [buildingId, building] of Object.entries(source.models)) {
  for (const volume of building.volumes) {
    for (const {edge:[a,b],recess,bands} of volume.facades ?? []) {
      if (!recess) continue;
      const length = Math.hypot(a[0]-b[0],a[1]-b[1]);
      const height = volume.top-(volume.bottom ?? 0);
      let glassBays = 0;
      let upstreamTriangles = 0;
      for (const band of bands) {
        if (band.flush) continue;
        const bays = band.bays ?? 1, floors = band.rows ?? 1;
        const paneHeight = (band.top-band.bottom)*height;
        const floorH = floors>1 ? band.step*height : paneHeight+.3;
        const spandrelH = floorH-paneHeight;
        assert.ok(floorH >= paneHeight && paneHeight > .2);
        const start = band.from * length, width = (band.to-band.from)*length;
        const kit = createArchKitBuilder(null,{palette});
        kit.addRecessedBayWall({
          x:start+width/2,z:0,length:width,y0:band.bottom*height-spandrelH,
          floors,floorH,spandrelH,bays,recess,endPierW:0,topBandH:0,
          pierW:(band.gap ?? 0)*width/bays,mullionsPerBay:0,subTransom:false,
        });
        const {group,stats} = kit.flush();
        upstreamTriangles += stats.triangles;
        const glazing = group.children.find(mesh=>mesh.material===glassMatte);
        assert.equal(glazing.count,floors*bays);
        for (let i=0;i<glazing.count;i++) {
          glazing.getMatrixAt(i,matrix);
          point.setFromMatrixPosition(matrix);
          size.setFromMatrixScale(matrix);
          near(point.x,start+(i%bays+.5)*width/bays);
          near(point.y,band.bottom*height+paneHeight/2+Math.floor(i/bays)*floorH);
          near(-point.z-size.z/2,recess);
        }
        glassBays += glazing.count;
      }
      report.push({buildingId,edge:[a,b],glassBays,upstreamTriangles});
    }
  }
}
assert.ok(report.length>0);
console.log(JSON.stringify(report,null,2));
