import type { CampusScene, Point } from '../../../packages/contracts/scene';

export function makeMinimap(canvas: HTMLCanvasElement, scene: CampusScene) {
  const context = canvas.getContext('2d')!;
  const background = document.createElement('canvas');
  const { width, height } = canvas;
  background.width = width;
  background.height = height;
  const ctx = background.getContext('2d')!;
  const xs = scene.boundary.map(([x]) => x), ys = scene.boundary.map(([, y]) => y);
  const west = Math.min(...xs), east = Math.max(...xs);
  const south = Math.min(...ys), north = Math.max(...ys);
  const scale = Math.min((width - 14) / (east - west), (height - 14) / (north - south));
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
  ctx.lineWidth = 0.7;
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

  let lastPosition: Point | undefined;
  return (position?: Point) => {
    if (position && position === lastPosition) return;
    lastPosition = position;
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
  };
}
