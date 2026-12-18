import type { FastifyInstance, FastifyRequest } from 'fastify';
import { createWalkable, travelTargets } from '../../packages/contracts/navigation.ts';
import { maxTravelPoints, travelKey, type Point, type TravelPoint, type TravelConfig, type TravelTarget } from '../../packages/contracts/scene.ts';
import type { PublishedScene } from '../../packages/contracts/publication.ts';
import { ApiError, audit, body, type User } from './auth.ts';
import type { CampusDatabase, Queryable } from './db.ts';

export function registerTravel(
  app: FastifyInstance, db: CampusDatabase, current: (connection?: Queryable) => Promise<PublishedScene>,
  requireUser: (request: FastifyRequest) => Promise<User>,
) {
  app.get('/api/travel', async () => {
    const {scene} = await current();
    const { rows } = await db.query<TravelConfig>('SELECT revision,points FROM travel_config WHERE singleton=true');
    const {revision,points} = rows[0] ?? {revision:0,points:scene.travelPoints};
    const targets = travelTargets(scene), walkable = createWalkable(scene);
    return {revision,points:points.filter((point) => targets.has(travelKey(point)) && walkable(point.arrival))};
  });

  app.put('/api/admin/travel', async (request) => {
    const user = await requireUser(request);
    if (user.role !== 'admin') throw new ApiError(403, '只有管理员可以设置传送点。');
    const { revision, points } = body(request);
    if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0 ||
        !Array.isArray(points) || points.length > maxTravelPoints) throw new ApiError(400, '地点配置无效。');

    return db.transaction(async (connection) => {
      const {scene} = await current(connection);
      const targets = travelTargets(scene), walkable = createWalkable(scene);
      const seen = new Set<string>();
      const valid: TravelPoint[] = points.map((item) => {
        const {buildingId,landmarkId,arrival} = item ?? {};
        const target: TravelTarget | null = typeof buildingId === 'string' && landmarkId === undefined ? {buildingId}
          : typeof landmarkId === 'string' && buildingId === undefined ? {landmarkId} : null;
        if (!target) throw new ApiError(400,'请选择一栋建筑或一个地标。');
        const key = travelKey(target);
        if (!targets.has(key) || seen.has(key)) throw new ApiError(400,'同一个校内建筑或已定位地标只能设置一个传送点。');
        if (!Array.isArray(arrival) || arrival.length !== 2 || !arrival.every(Number.isFinite) ||
            !walkable(arrival as Point)) throw new ApiError(400, '传送落点须在校内可步行区域。');
        seen.add(key);
        return {...target,arrival:arrival as Point};
      });
      const encoded = JSON.stringify(valid);
      const { rows } = revision === 0
        ? await connection.query<TravelConfig>(
            'INSERT INTO travel_config (revision,points) VALUES (1,$1::jsonb) ON CONFLICT DO NOTHING RETURNING revision,points',
            [encoded],
          )
        : await connection.query<TravelConfig>(
            'UPDATE travel_config SET revision=revision+1,points=$1::jsonb WHERE singleton=true AND revision=$2 RETURNING revision,points',
            [encoded, revision],
          );
      if (!rows.length) throw new ApiError(409, '配置已更新，请重新载入再编辑。');
      await audit(connection,user.id,'configure_travel','00000000-0000-0000-0000-000000000001',rows[0]);
      return rows[0];
    });
  });
}
