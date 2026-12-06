import {groundHeight, insideRing, type CampusScene, type Point, type SiteStairs} from './scene.ts';

export function stairPlan(stairs: SiteStairs) {
  const dx = stairs.upper[0] - stairs.lower[0], dy = stairs.upper[1] - stairs.lower[1];
  const length = Math.hypot(dx, dy);
  const point = (along: number, across: number): Point => [
    stairs.lower[0] + dx * along - dy / length * stairs.width * across,
    stairs.lower[1] + dy * along + dx / length * stairs.width * across,
  ];
  const edge = stairs.lowerEdge ?? [point(0,-.5),point(0,.5)];
  const sections = edge.slice(1).map((b,i) => {
    const a = edge[i];
    const sx = b[0]-a[0], sy = b[1]-a[1], determinant = dx*sy-dy*sx;
    return {
      at: (along: number, across: number): Point => [a[0]+along*dx+across*sx,a[1]+along*dy+across*sy],
      fraction: ([x,y]: Point) => {
        const u = x-a[0], v = y-a[1];
        const across = (dx*v-dy*u)/determinant;
        return across >= 0 && across <= 1 ? (u*sy-v*sx)/determinant : -1;
      },
    };
  });
  return {
    point, sections,
    stepHeight: (index: number) => stairs.bottom + (stairs.top - stairs.bottom) * index / stairs.steps,
    stepAt: (position: Point) => {
      for (const section of sections) {
        const along = section.fraction(position);
        if (along >= 0 && along <= 1) return Math.min(stairs.steps, 1 + Math.floor(along * stairs.steps));
      }
      return 0;
    },
  };
}

export function createSiteElevation(scene: CampusScene) {
  const stairs = (scene.site?.stairs ?? []).map(stairPlan);
  const terraces = scene.site?.terraces ?? [];
  return (point: Point) => {
    for (const flight of stairs) {
      const index = flight.stepAt(point);
      if (index) return Math.max(flight.stepHeight(index), groundHeight(scene.terrain, ...point));
    }
    const terrace = terraces.find(({outline}) => insideRing(point, outline));
    return terrace && Math.max(terrace.height, groundHeight(scene.terrain, ...point));
  };
}
