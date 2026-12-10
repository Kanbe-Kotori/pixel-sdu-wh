import type { FastifyInstance } from 'fastify';
import { flightCourses, flightRankingLimit, type FlightRanking } from '../../packages/contracts/flight.ts';
import { ApiError, type registerAuth } from './auth.ts';
import type { CampusDatabase } from './db.ts';

export function registerFlightRankings(app: FastifyInstance, db: CampusDatabase, auth: ReturnType<typeof registerAuth>) {
  app.post<{ Body: { course?: unknown; seconds?: unknown; speed?: unknown }; Reply: FlightRanking }>(
    '/api/flight/score', async (request) => {
      const {course, seconds, speed} = request.body ?? {};
      if (!Object.values(flightCourses).some(entry=>entry.id===course)) throw new ApiError(409, '赛道已更新，请刷新页面后重新参赛。');
      if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 1 ||
          typeof speed !== 'number' || !Number.isFinite(speed) || speed <= 0 || speed > 55) {
        throw new ApiError(400, '飞行成绩无效。');
      }
      const user = await auth.optional(request);
      return db.transaction(async (connection) => {
        await connection.query('INSERT INTO campus_flight_rankings (course) VALUES ($1) ON CONFLICT DO NOTHING',[course]);
        await connection.query('SELECT course FROM campus_flight_rankings WHERE course=$1 FOR UPDATE',[course]);
        const {rows:[record]} = await connection.query<{id:string}>(
          'INSERT INTO campus_flight_scores (course,user_id,seconds,speed) VALUES ($1,$2,$3,$4) RETURNING id::text AS id',
          [course,user?.id ?? null,seconds,speed]);
        const {rows} = await connection.query<{id:string;pilot:string;seconds:number;speed:number}>(`
          SELECT s.id::text AS id,s.seconds,s.speed,
            COALESCE(u.display_name,'访客') AS pilot
          FROM campus_flight_scores s LEFT JOIN users u ON u.id=s.user_id
          WHERE s.course=$1 ORDER BY s.seconds,s.id LIMIT $2
        `,[course,flightRankingLimit]);
        await connection.query('DELETE FROM campus_flight_scores WHERE course=$1 AND NOT (id=ANY($2::bigint[]))',
          [course,rows.map(({id})=>id)]);
        const index = rows.findIndex(({id})=>id===record.id);
        return {scores:rows.map(({seconds,speed,pilot})=>({seconds,speed,pilot})),place:index < 0 ? null : index+1};
      });
    });
}
