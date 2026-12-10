import Fastify from 'fastify';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import serveStatic from '@fastify/static';
import { ApiError, registerAuth, type AuthOptions } from './auth.ts';
import { registerContributions } from './contributions.ts';
import type { CampusDatabase } from './db.ts';
import type { CampusScene } from '../../packages/contracts/scene.ts';
import { registerTravel } from './travel.ts';
import { registerPublications } from './publications.ts';
import { registerBuildingChecks } from './building-checks.ts';
import { registerPeople } from './people.ts';
import { registerPresence } from './presence.ts';
import { registerCommunity } from './community.ts';
import { registerFlightRankings } from './flight.ts';

export function createApp(db: CampusDatabase, options: AuthOptions & {
  origin: string;
  scene: CampusScene;
  photoRoot: string;
  webRoot?: string;
  localImageryRoot?: string;
  buildingChecksFile: string;
  behindProxy?: boolean;
}) {
  const app = Fastify({
    bodyLimit: options.beta ? 16 * 1024 : 12 * 1024 * 1024,
    trustProxy: options.behindProxy ? (_address, hop) => hop === 0 : false,
  });
  app.addHook('onRequest', async (request, reply) => {
    if (request.url.startsWith('/api/') || !options.webRoot) reply.header('Cache-Control', 'no-store');
    if (request.method !== 'GET' && request.headers.origin && request.headers.origin !== options.origin) {
      throw new ApiError(403, '请求来源无效。');
    }
  });
  app.setErrorHandler((error, _request, reply) => {
    const code = error instanceof Error && 'statusCode' in error ? error.statusCode : null;
    const status = typeof code === 'number' && (code < 500 || error instanceof ApiError) ? code : 500;
    reply.code(status).send({ error: error instanceof ApiError ? error.message : status === 413 ? '请求太大。' : '请求无法完成。' });
  });
  app.get('/api/health', async () => ({ ok: true }));
  const requireUser = registerAuth(app,db,options);
  registerFlightRankings(app,db,requireUser);
  const readBuildingChecks = options.beta ? undefined : registerBuildingChecks(app,options.buildingChecksFile,requireUser);
  const imageryRoot = options.beta ? undefined : options.localImageryRoot;
  if (imageryRoot) {
    app.get<{Params: {part:string}}>('/api/admin/reference-imagery/:part', async (request, reply) => {
      if ((await requireUser(request)).role !== 'admin') throw new ApiError(403, '需要管理员权限。');
      const {part} = request.params;
      if (part !== 'image' && part !== 'bounds') throw new ApiError(404, '没有这项影像资料。');
      try {
        const data = await readFile(join(imageryRoot, part === 'image' ? 'campus-z17.jpg' : 'campus-z17.json'));
        return reply.type(part === 'image' ? 'image/jpeg' : 'application/json').send(data);
      } catch {
        throw new ApiError(404, '本机尚未配置卫星图。');
      }
    });
  }
  const {current} = registerPublications(app,db,options.scene,requireUser,readBuildingChecks);
  const presence = registerPresence(app,db,options.origin,current,requireUser.optional);
  registerCommunity(app,db,requireUser,presence,{
    publicOnly:options.beta,moderation:!options.beta || !!options.betaChatModeration,
  });
  if (readBuildingChecks) {
    registerPeople(app,db,requireUser);
    registerContributions(app,db,requireUser,{ photoRoot: options.photoRoot, scene: async () => (await current()).scene,
      readBuildingChecks });
    registerTravel(app,db,current,requireUser);
  }
  if (options.webRoot) {
    void app.register(serveStatic, { root: options.webRoot, dotfiles: 'ignore', cacheControl: true, maxAge: 0 });
  }
  app.addHook('onClose', () => db.close());
  return app;
}
