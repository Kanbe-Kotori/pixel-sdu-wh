import {insideRing, type CampusScene, type Point} from '../../../packages/contracts/scene';
import {bounds} from './site-paving';

type Cover = NonNullable<CampusScene['groundCover']>;

// The regional raster identifies forest at 16 m resolution. Surveyed patches
// override its margins without lifting the ground over stairs, courts or roads.
export function patchAt(cover?:Cover) {
  const patches=(cover?.patches ?? []).map(p=>({...p,...bounds(p.outline)})).reverse();
  return (point:Point)=>patches.find(p=>point[0]>=p.west && point[0]<=p.east &&
    point[1]>=p.south && point[1]<=p.north && insideRing(point,p.outline))?.cover;
}

export function vegetationMask(cover:Cover) {
  const [cols,rows]=cover.size;
  const [west,south,east,north]=cover.bounds;
  if(!cover.patches?.length) {
    const mask=new Uint8Array(cols*rows);
    for(const [j,line] of cover.rows.entries()) {
      for(let i=0;i<cols;i++) mask[j*cols+i]=line[i]==='w' ? 255 : 0;
    }
    return {mask,width:cols,height:rows};
  }
  const width=cols*16,height=rows*16;
  const mask=new Uint8Array(width*height);
  // Bilinear interpolation of the old canopy mask, sampled at cell centres.
  for(let y=0;y<height;y++) {
    const v=(y+.5)/16-.5, j=Math.floor(v), fy=v-j;
    const upper=cover.rows[Math.max(0,j)],lower=cover.rows[Math.min(rows-1,j+1)];
    const column=(i:number)=>(upper[i]==='w' ? 1-fy : 0)+(lower[i]==='w' ? fy : 0);
    for(let x=0;x<width;x++) {
      const u=(x+.5)/16-.5,i=Math.floor(u),fx=u-i;
      mask[y*width+x]=Math.round(255*((1-fx)*column(Math.max(0,i))+fx*column(Math.min(cols-1,i+1))));
    }
  }
  for(const {outline} of cover.patches) {
    const box=bounds(outline);
    const dx=(east-west)/width,dy=(north-south)/height;
    for(let y=Math.floor((north-box.north)/dy);y<(north-box.south)/dy;y++) {
      for(let x=Math.floor((box.west-west)/dx);x<(box.east-west)/dx;x++) {
        if(insideRing([west+(x+.5)*dx,north-(y+.5)*dy],outline)) mask[y*width+x]=255;
      }
    }
  }
  return {mask,width,height};
}
