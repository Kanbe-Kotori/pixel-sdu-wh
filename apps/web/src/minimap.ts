import type { CampusScene, Point } from '../../../packages/contracts/scene';

export function campusPlan(scene: CampusScene,width: number,height: number,margin: number) {
  const background = document.createElement('canvas');
  background.width = width;
  background.height = height;
  const ctx = background.getContext('2d')!;
  const xs = scene.boundary.map(([x]) => x), ys = scene.boundary.map(([, y]) => y);
  const west = Math.min(...xs), east = Math.max(...xs);
  const south = Math.min(...ys), north = Math.max(...ys);
  const scale = Math.min((width - margin) / (east - west), (height - margin) / (north - south));
  const at = ([x, y]: Point): Point => [
    width / 2 + (x - (west + east) / 2) * scale,
    height / 2 - (y - (south + north) / 2) * scale,
  ];
  function trace(points: Point[]) {
    ctx.moveTo(...at(points[0]));
    for (const point of points.slice(1)) ctx.lineTo(...at(point));
  }
  ctx.fillStyle = '#e8ecdb';
  ctx.fillRect(0, 0, width, height);
  ctx.beginPath();
  trace(scene.boundary);
  ctx.closePath();
  ctx.fillStyle = '#b7cd9a';
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = '#80afaf';
  for (const land of scene.land) if (land.kind === 'water') for (const polygon of land.polygons) {
    ctx.beginPath();
    for (const ring of polygon) { trace(ring); ctx.closePath(); }
    ctx.fill('evenodd');
  }
  ctx.strokeStyle = '#789077';
  ctx.lineWidth = width>300 ? 1.2 : .7;
  ctx.beginPath();
  scene.roads.forEach(({ points }) => trace(points));
  ctx.stroke();
  ctx.fillStyle = '#55715f';
  for (const building of scene.buildings.filter((item) => item.campus && item.status !== 'demolished')) {
    for (const polygon of building.polygons) {
      ctx.beginPath();
      for (const ring of polygon) { trace(ring); ctx.closePath(); }
      ctx.fill('evenodd');
    }
  }
  ctx.restore();

  return {background,at};
}

export function makeMinimap(canvas: HTMLCanvasElement,scene: CampusScene) {
  const context=canvas.getContext('2d')!;
  const {background,at}=campusPlan(scene,canvas.width,canvas.height,14);

  let lastPosition: Point | undefined;
  let lastDrone: Point | undefined;
  return (position?: Point, drone?: Point) => {
    if (position===lastPosition && drone?.[0]===lastDrone?.[0] && drone?.[1]===lastDrone?.[1] && position) return;
    lastPosition = position;
    lastDrone = drone;
    context.drawImage(background, 0, 0);
    if (!position) return;
    const [x, y] = at(position);
    context.beginPath();
    context.arc(x, y, 4.3, 0, Math.PI * 2);
    context.fillStyle = '#a7462a';
    context.fill();
    context.strokeStyle = '#ffefce';
    context.lineWidth = 1.6;
    context.stroke();
    if (drone) {
      const [x,y]=at(drone);
      context.beginPath();
      context.moveTo(x,y-5);
      context.lineTo(x+4,y);
      context.lineTo(x,y+5);
      context.lineTo(x-4,y);
      context.closePath();
      context.fillStyle='#295f83';
      context.fill();
      context.stroke();
    }
  };
}
