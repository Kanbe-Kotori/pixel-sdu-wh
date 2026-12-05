import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { checkVerdicts, type BuildingChecks, type LandmarkCheck, type NewLandmark } from '../../packages/contracts/building-checks.ts';
import { ApiError, body, type User } from './auth.ts';

function decode(value: Record<string,unknown>): BuildingChecks {
  const {revision,reviews,missing,landmarks,newLandmarks} = value;
  const invalid = () => new ApiError(400, '地图核对记录格式无效。');
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0 ||
      !Array.isArray(reviews) || !Array.isArray(missing) || reviews.length > 10000 || missing.length > 10000) throw invalid();
  const validId = (id: unknown) => typeof id === 'string' && id.trim().length > 0 && id.length <= 256;
  const checkRecord = (item: unknown) => {
    if (!item || typeof item !== 'object') throw invalid();
    const {id,note,at} = item as Record<string,unknown>;
    if (!validId(id) || typeof note !== 'string' || note.length > 1000 ||
        typeof at !== 'string' || at.length > 32 || !Number.isFinite(Date.parse(at))) throw invalid();
    return {id:id as string,note,at:new Date(at).toISOString()};
  };
  const checked = reviews.map((item) => {
    const record = checkRecord(item);
    const {verdict,membership,duplicate} = item;
    if (verdict !== '' && !checkVerdicts.some((known) => known === verdict)) throw invalid();
    if (membership !== undefined && typeof membership !== 'boolean') throw invalid();
    if (verdict === 'duplicate' && (!validId(duplicate) || duplicate === record.id)) throw invalid();
    return {...record,verdict,membership,duplicate:verdict === 'duplicate' ? duplicate : undefined};
  });
  const location = (item: unknown) => {
    const record = checkRecord(item);
    const {longitude,latitude} = item as Record<string,unknown>;
    if (typeof longitude !== 'number' || !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
        typeof latitude !== 'number' || !Number.isFinite(latitude) || Math.abs(latitude) > 90) throw invalid();
    return {...record,longitude,latitude};
  };
  const locations = missing.map(location);
  let additions: NewLandmark[] | undefined;
  if (newLandmarks !== undefined) {
    if (!Array.isArray(newLandmarks) || newLandmarks.length > 10000) throw invalid();
    additions = newLandmarks.map((item) => {
      const record = location(item);
      const name = (item as Record<string,unknown>).name;
      if (typeof name !== 'string' || !name.trim() || name.length > 80) throw invalid();
      return {...record,name:name.trim()};
    });
    if (new Set(additions.map(({id}) => id)).size !== additions.length) throw invalid();
  }
  let places: LandmarkCheck[] | undefined;
  if (landmarks !== undefined) {
    if (!Array.isArray(landmarks) || landmarks.length > 10000) throw invalid();
    places = landmarks.map((item) => {
      const record = checkRecord(item);
      const {name,point} = item;
      if ((name !== undefined && (typeof name !== 'string' || !name.trim() || name.length > 80)) ||
          (point !== undefined && (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)))) throw invalid();
      return {...record,name:name?.trim(),point};
    });
    if (new Set(places.map(({id}) => id)).size !== places.length) throw invalid();
  }
  if (new Set(checked.map(({id}) => id)).size !== checked.length ||
      new Set(locations.map(({id}) => id)).size !== locations.length) throw invalid();
  return {revision,reviews:checked,missing:locations,landmarks:places,newLandmarks:additions};
}

export function registerBuildingChecks(app: FastifyInstance, path: string, requireUser: (request: FastifyRequest) => Promise<User>) {
  let writes = Promise.resolve();
  const admin = async (request: FastifyRequest) => {
    if ((await requireUser(request)).role !== 'admin') throw new ApiError(403, '需要管理员权限。');
  };
  const read = async (): Promise<BuildingChecks> => {
    try {
      return decode(JSON.parse(await readFile(path,'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {revision:0,reviews:[],missing:[]};
      throw new ApiError(500, '无法读取服务器上的地图核对记录。');
    }
  };
  app.get('/api/admin/building-checks', async (request) => {
    await admin(request);
    return read();
  });
  app.put('/api/admin/building-checks', async (request) => {
    await admin(request);
    const data = decode(body(request));
    const save = writes.then(async () => {
      const current = await read();
      if (current.revision !== data.revision) throw new ApiError(409, '核对记录有新改动，请重新读取后再保存。');
      const updated = {...data,landmarks:data.landmarks ?? current.landmarks,
        newLandmarks:data.newLandmarks ?? current.newLandmarks,revision:data.revision+1};
      const temporary = path + '.' + randomUUID() + '.tmp';
      await mkdir(dirname(path),{recursive:true});
      try {
        await writeFile(temporary,JSON.stringify(updated,null,2) + '\n',{flag:'wx'});
        await rename(temporary,path);
        return updated;
      } finally {
        await unlink(temporary).catch(() => undefined);
      }
    });
    writes = save.then(() => undefined, () => undefined);
    return save;
  });
  return read;
}
