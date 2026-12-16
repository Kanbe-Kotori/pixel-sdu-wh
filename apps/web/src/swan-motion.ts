import type {SwanRoute} from '../../../packages/contracts/scene';

// Both the bird and individual wake marks can sample the same path, even
// across the end of a lap. The bearing is the tangent, east of north.
export function swanPose(route:SwanRoute,seconds:number) {
  const {center:[x,y],radii:[rx,ry],phase,period,clockwise}=route;
  const sign=clockwise ? -1 : 1;
  const t=phase*Math.PI/180+sign*seconds*Math.PI*2/period;
  const angle=t+.13*Math.sin(2*t)+.045*Math.sin(3*t);
  const c=Math.cos(angle),s=Math.sin(angle);
  return {
    east:x+rx*c, north:y+ry*s,
    bearing:Math.atan2(-sign*rx*s,sign*ry*c),
  };
}
