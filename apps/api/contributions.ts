import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ApiError, audit, body, uuid, type User } from './auth.ts';
import type { CampusDatabase } from './db.ts';
import { projectLonLat, type CampusScene } from '../../packages/contracts/scene.ts';
import { missingBuildingName, type BuildingChecks } from '../../packages/contracts/building-checks.ts';
import { photoPlaceKey, photoPlaceKinds, type PendingPhotoPlace, type PhotoPlaceRef } from '../../packages/contracts/photo-places.ts';

type RequireUser = (request: FastifyRequest, reviewer?: boolean) => Promise<User>;
type Photo = { id: string; author_id: string; sha256: string; mime: string; metadata: unknown; state: string };
const photoFields = 'id,author_id,sha256,mime,metadata,state,created_at';
const photoLimit = 8 * 1024 * 1024;

function numbers(data: Record<string, unknown>) {
  const height = data.height ?? null, levels = data.levels ?? null;
  if (height !== null && (typeof height !== 'number' || !Number.isFinite(height) || height <= 0 || height > 200)) {
    throw new ApiError(400,'高度须大于 0 米且不超过 200 米。');
  }
  if (levels !== null && (typeof levels !== 'number' || !Number.isInteger(levels) || levels < 1 || levels > 60)) {
    throw new ApiError(400,'层数须为 1 至 60 的整数。');
  }
  return {height,levels};
}

function coordinates(value: Record<string, unknown>) {
  const { longitude, latitude } = value;
  if (longitude == null && latitude == null) return null;
  if (typeof longitude !== 'number' || typeof latitude !== 'number' || !Number.isFinite(longitude) ||
      !Number.isFinite(latitude) || Math.abs(longitude) > 180 || Math.abs(latitude) > 90) {
    throw new ApiError(400, '经纬度无效。');
  }
  return { longitude, latitude };
}

function imageBytes(value: unknown) {
  if (typeof value !== 'string' || value.length > Math.ceil(photoLimit / 3) * 4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4) throw new ApiError(400, '图片编码无效或超过 8 MB。');
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length < 12 || bytes.length > photoLimit) throw new ApiError(400, '图片大小无效。');
  if (bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return { bytes, mime: 'image/png' };
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return { bytes, mime: 'image/jpeg' };
  if (bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP') return { bytes, mime: 'image/webp' };
  throw new ApiError(400, '请上传 JPEG、PNG 或 WebP。');
}

async function writeBlob(root: string, key: string, bytes: Buffer) {
  await mkdir(root, { recursive: true });
  const temporary = join(root, '.' + randomUUID());
  try {
    await writeFile(temporary,bytes,{ flag: 'wx' });
    await rename(temporary,join(root,key));
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}

export function registerContributions(app: FastifyInstance, db: CampusDatabase, requireUser: RequireUser,
                                      options: { scene: () => Promise<CampusScene>; photoRoot: string;
                                        readBuildingChecks: () => Promise<BuildingChecks> }) {
  function building(value: unknown, scene: CampusScene) {
    if (typeof value !== 'string' || !scene.buildings.some(({ id }) => id === value)) throw new ApiError(400, '建筑不存在。');
    return value;
  }

  async function pendingPlaces(scene: CampusScene): Promise<PendingPhotoPlace[]> {
    const checks = await options.readBuildingChecks();
    const point = ({longitude,latitude}: {longitude:number;latitude:number}) =>
      projectLonLat([longitude,latitude],scene.origin);
    return [
      ...checks.missing.map((item) => ({
        kind:'missing-building' as const,id:item.id,name:missingBuildingName(item),point:point(item),
      })),
      ...(checks.newLandmarks ?? []).map((item) => ({
        kind:'new-landmark' as const,id:item.id,name:item.name,point:point(item),
      })),
    ];
  }

  async function metadata(data: Record<string, unknown>) {
    const position = coordinates(data);
    const bearing = data.bearing ?? null;
    if (bearing !== null && (typeof bearing !== 'number' || !Number.isFinite(bearing) || bearing < 0 || bearing >= 360)) {
      throw new ApiError(400, '镜头朝向应为 0 至 359 度。');
    }
    const invalidPlaces = () => new ApiError(400, '照片中的建筑或地标标注无效。');
    const raw = data.placeRefs === undefined
      ? (Array.isArray(data.targetIds ?? []) ? ((data.targetIds ?? []) as unknown[]).map((id) => ({kind:'building',id})) : null)
      : data.placeRefs;
    if (!Array.isArray(raw) || raw.length > 20) throw invalidPlaces();
    const refs = raw.map((item): Pick<PhotoPlaceRef,'kind'|'id'> => {
      if (!item || !photoPlaceKinds.includes(item.kind) || typeof item.id !== 'string' ||
          !item.id.trim() || item.id.length > 256) throw invalidPlaces();
      return {kind:item.kind,id:item.id};
    });
    const capturedAt = data.capturedAt ?? null;
    if (capturedAt !== null && (typeof capturedAt !== 'string' || !Number.isFinite(Date.parse(capturedAt)))) {
      throw new ApiError(400, '拍摄时间无效。');
    }
    const dimension = (value: unknown) => typeof value === 'number' && Number.isInteger(value) &&
      value > 0 && value <= 20000 ? value : null;
    const description = typeof data.description === 'string' ? data.description.trim() : '';
    if (description.length > 1000) throw new ApiError(400,'照片描述最多 1000 字。');
    const scene = refs.length ? await options.scene() : null;
    const pending = scene && refs.some(({kind}) => kind === 'missing-building' || kind === 'new-landmark')
      ? await pendingPlaces(scene) : [];
    return (previous?: unknown) => {
      const prior = previous as {placeRefs?: PhotoPlaceRef[]; targetIds?: string[]} | undefined;
      const placeRefs = new Map<string,PhotoPlaceRef>();
      for (const ref of refs) {
        const key = photoPlaceKey(ref);
        const name = ref.kind === 'building'
          ? scene?.buildings.find(({id}) => id === ref.id)?.name || (scene?.buildings.some(({id}) => id === ref.id) ? '未命名建筑' : undefined)
          : ref.kind === 'landmark' ? scene?.landmarks?.find(({id}) => id === ref.id)?.name
            : pending.find((item) => photoPlaceKey(item) === key)?.name;
        const saved = prior?.placeRefs?.find((item) => photoPlaceKey(item) === key)?.name ??
          (ref.kind === 'building' && prior?.targetIds?.includes(ref.id) ? '未命名建筑' : undefined);
        if (!name && !saved) throw invalidPlaces();
        placeRefs.set(key,{...ref,name:name ?? saved!});
      }
      const places = [...placeRefs.values()];
      return { position, bearing, capturedAt, width: dimension(data.width), height: dimension(data.height),
        description, placeRefs:places, targetIds:places.filter(({kind}) => kind === 'building').map(({id}) => id) };
    };
  }

  app.get('/api/photos', async (request) => {
    const user = await requireUser(request);
    const { rows } = await db.query('SELECT ' + photoFields + ' FROM photos WHERE author_id=$1 ORDER BY created_at DESC LIMIT 100', [user.id]);
    return { photos: rows };
  });
  app.get('/api/photos/places', async (request) => {
    await requireUser(request);
    return {pending:await pendingPlaces(await options.scene())};
  });
  app.get<{Querystring: {q?:string;page?:string}}>('/api/photos/attachments', async (request) => {
    const user = await requireUser(request);
    const q = typeof request.query.q === 'string' ? request.query.q.trim().slice(0,100).toLowerCase() : '';
    const page = Number(request.query.page ?? 0);
    if (!Number.isSafeInteger(page) || page < 0 || page > 100000) throw new ApiError(400, '页码无效。');
    const size = 8;
    const targets = q ? (await options.scene()).buildings
      .filter((item) => item.name?.toLowerCase().includes(q)).map(({id}) => id) : [];
    const {rows} = await db.query<Photo>(
      'SELECT ' + photoFields + " FROM photos WHERE author_id=$1 AND state='approved' " +
      "AND ($2='' OR strpos(lower(coalesce(metadata->>'description','')), $2)>0 OR (metadata->'targetIds') ?| $3::text[] " +
      "OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(metadata->'placeRefs','[]'::jsonb)) ref " +
      "WHERE strpos(lower(ref->>'name'), $2)>0)) " +
      'ORDER BY created_at DESC,id DESC LIMIT $4 OFFSET $5', [user.id,q,targets,size+1,page*size],
    );
    return {photos:rows.slice(0,size),more:rows.length > size};
  });
  app.post('/api/photos', async (request) => {
    const user = await requireUser(request), data = body(request), tags = (await metadata(data))();
    const { bytes, mime } = imageBytes(data.content);
    const digest = createHash('sha256').update(bytes).digest('hex');
    return db.transaction(async (connection) => {
      const actor = await connection.query<{role: User['role']}>('SELECT role FROM users WHERE id=$1 FOR UPDATE',[user.id]);
      const state = actor.rows[0].role === 'registered' ? 'pending' : 'approved';
      const existing = await connection.query<Photo>(
        'SELECT ' + photoFields + ' FROM photos WHERE author_id=$1 AND sha256=$2', [user.id,digest],
      );
      if (existing.rows[0]) return { photo: existing.rows[0], duplicate: true };
      if (actor.rows[0].role !== 'admin') {
        const count = await connection.query<{ count: string }>(
          "SELECT count(*) FROM photos WHERE author_id=$1 AND created_at>now()-interval '1 day'", [user.id],
        );
        if (Number(count.rows[0].count) >= 50) throw new ApiError(429, '今日照片已达 50 张。');
      }
      await writeBlob(options.photoRoot,digest,bytes);
      const created = await connection.query<Photo>(
        'INSERT INTO photos (id,author_id,sha256,mime,metadata,state) VALUES ($1,$2,$3,$4,$5::jsonb,$6) RETURNING ' + photoFields,
        [randomUUID(),user.id,digest,mime,JSON.stringify(tags),state],
      );
      await audit(connection,user.id,'upload_photo',created.rows[0].id,{state});
      return { photo: created.rows[0], duplicate: false };
    });
  });
  app.get('/api/photos/:id/image', async (request, reply) => {
    const user = await requireUser(request), id = uuid((request.params as { id: string }).id);
    const result = await db.query<Photo>('SELECT ' + photoFields + ' FROM photos WHERE id=$1', [id]);
    const photo = result.rows[0];
    if (!photo || (user.role === 'registered' && photo.author_id !== user.id)) throw new ApiError(404, '照片不存在。');
    const contents = await readFile(join(options.photoRoot,photo.sha256));
    return reply.header('Cache-Control','private, no-store').header('X-Content-Type-Options','nosniff').type(photo.mime).send(contents);
  });
  app.patch('/api/photos/:id', async (request) => {
    const user = await requireUser(request), id = uuid((request.params as { id: string }).id), annotate = await metadata(body(request));
    return db.transaction(async (connection) => {
      const actor = await connection.query<{role: User['role']}>('SELECT role FROM users WHERE id=$1 FOR SHARE',[user.id]);
      const state = actor.rows[0].role === 'registered' ? 'pending' : 'approved';
      const result = await connection.query<Photo>(
        'SELECT ' + photoFields + ' FROM photos WHERE id=$1 AND author_id=$2 FOR UPDATE', [id,user.id],
      );
      const previous = result.rows[0];
      if (!previous) throw new ApiError(404, '照片不存在。');
      const tags = annotate(previous.metadata);
      await connection.query('UPDATE photos SET metadata=$1::jsonb,state=$2,annotation_revision=annotation_revision+1 WHERE id=$3',
        [JSON.stringify(tags),state,id]);
      await audit(connection,user.id,'annotate_photo',id,{ previous: previous.metadata, next: tags,state });
      return { state };
    });
  });

  app.get('/api/requests', async (request) => {
    const user = await requireUser(request);
    const { rows } = await db.query('SELECT r.*,a.id AS assertion_id FROM requests r LEFT JOIN assertions a ON a.request_id=r.id ' +
      'WHERE r.author_id=$1 ORDER BY r.created_at DESC LIMIT 100', [user.id]);
    return { requests: rows };
  });
  app.post('/api/requests', async (request) => {
    const user = await requireUser(request), data = body(request);
    const kind = data.kind;
    const text = typeof data.text === 'string' ? data.text.trim() : '';
    if ((!text && kind !== 'height') || text.length > 1000 || typeof kind !== 'string' ||
        !['height','demolished','membership','missing','text'].includes(kind)) throw new ApiError(400, '请检查反馈类型和说明。');
    const target = kind === 'missing' || (kind === 'text' && !data.buildingId) ? null : building(data.buildingId,await options.scene());
    let change: unknown = {};
    if (data.landmarkId !== undefined) {
      if (kind !== 'text' || target || !(await options.scene()).landmarks?.some(({id}) => id === data.landmarkId)) {
        throw new ApiError(400,'请选择有效的地标，并填写问题说明。');
      }
      change = {landmarkId:data.landmarkId};
    } else if (kind === 'height') {
      if ('height' in data || 'levels' in data) {
        const proposed = numbers(data);
        if (proposed.height === null && proposed.levels === null) throw new ApiError(400,'请填写高度或层数。');
        change = proposed;
      } else {
        const measure = data.measure, value = data.value;
        if ((measure !== 'height' && measure !== 'levels') || typeof value !== 'number' || !Number.isFinite(value) ||
            value <= 0 || value > (measure === 'height' ? 200 : 60) || (measure === 'levels' && !Number.isInteger(value))) {
          throw new ApiError(400, '请填写合理的建筑高度或层数。');
        }
        change = { measure, value };
      }
    } else if (kind === 'membership') {
      if (typeof data.campus !== 'boolean') throw new ApiError(400, '请选择建筑归属。');
      change = { campus: data.campus };
    } else if (kind === 'missing') {
      change = coordinates(data);
      if (!change) throw new ApiError(400, '请填写缺楼点的经纬度。');
    }
    const files = data.photoIds ?? [];
    if (!Array.isArray(files) || files.length > 12) throw new ApiError(400, '关联照片无效。');
    const photos = [...new Set(files.map(uuid))];
    const id = randomUUID();
    await db.transaction(async (connection) => {
      if (photos.length) {
        const approved = await connection.query(
          "SELECT id FROM photos WHERE id=ANY($1::uuid[]) AND author_id=$2 AND state='approved' FOR SHARE",
          [photos,user.id],
        );
        if (approved.rows.length !== photos.length) throw new ApiError(400, '关联照片须由本人上传且通过审核。');
      }
      await connection.query(
        'INSERT INTO requests (id,author_id,building_id,kind,payload,original_text,photo_ids) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7::jsonb)',
        [id,user.id,target,kind,JSON.stringify(change),text,JSON.stringify(photos)],
      );
      await audit(connection,user.id,'submit_request',id,{kind,target,landmarkId:data.landmarkId});
    });
    return { id, state: 'pending' };
  });

  app.get('/api/review/queue', async (request) => {
    await requireUser(request,true);
    const photos = await db.query("SELECT " + photoFields + " FROM photos WHERE state='pending' ORDER BY created_at LIMIT 100");
    const requests = await db.query("SELECT * FROM requests WHERE state='pending' AND kind<>'text' ORDER BY created_at,id LIMIT 100");
    const text = await db.query("SELECT id,building_id,kind,payload,original_text,photo_ids,state,created_at FROM requests " +
      "WHERE state='pending' AND kind='text' ORDER BY created_at,id LIMIT 100");
    return { photos: photos.rows, requests: [...requests.rows,...text.rows], text: text.rows };
  });

  app.get('/api/review/text-export', async (request) => {
    const user = await requireUser(request,true);
    if (user.role !== 'admin') throw new ApiError(403,'需要管理员权限。');
    const {rows} = await db.query<{building_id:string|null;payload:{landmarkId?:string}}>('SELECT id,building_id,payload,original_text,photo_ids,created_at FROM requests ' +
      "WHERE state='pending' AND kind='text' ORDER BY created_at,id LIMIT 1000");
    const scene = await options.scene();
    const buildings = new Map(scene.buildings.map((item) => [item.id,item]));
    const landmarks = new Map((scene.landmarks ?? []).map(({id,name}) => [id,name]));
    return { requests: rows.map(({payload,...item}) => ({
      ...item, building: buildings.get(String(item.building_id))?.name ?? null,
      ...(payload?.landmarkId ? {landmarkId:payload.landmarkId,landmark:landmarks.get(payload.landmarkId) ?? null} : {}),
    })) };
  });

  function verdict(request: FastifyRequest) {
    const data = body(request);
    const state = data.state;
    const reason = typeof data.reason === 'string' ? data.reason.trim().slice(0,1000) : '';
    if ((state !== 'approved' && state !== 'rejected') || (state === 'rejected' && !reason)) {
      throw new ApiError(400, '请选择审核结果，驳回时填写理由。');
    }
    return { state, reason };
  }

  app.post('/api/review/photos/:id', async (request) => {
    const user = await requireUser(request,true), id = uuid((request.params as { id: string }).id);
    const { state, reason } = verdict(request);
    await db.transaction(async (connection) => {
      const result = await connection.query("UPDATE photos SET state=$1 WHERE id=$2 AND state='pending' RETURNING id", [state,id]);
      if (!result.rows.length) throw new ApiError(409, '照片已处理或不存在。');
      await audit(connection,user.id,'review_photo',id,{ state,reason });
    });
    return { state };
  });
  app.post('/api/review/requests/:id', async (request) => {
    const user = await requireUser(request,true), id = uuid((request.params as { id: string }).id);
    const { state, reason } = verdict(request);
    const data = body(request);
    const assertion = await db.transaction(async (connection) => {
      const result = await connection.query<{ building_id: string | null; kind: string; payload: unknown; photo_ids: string[]; author_id: string }>(
        "SELECT building_id,kind,payload,photo_ids,author_id FROM requests WHERE id=$1 AND state='pending' FOR UPDATE", [id],
      );
      const revision = result.rows[0];
      if (!revision) throw new ApiError(409, '请求已处理或不存在。');
      if (revision.kind === 'text' && state === 'approved') throw new ApiError(409,'文字投稿须等待人工整理。');
      if (revision.kind === 'height' && user.role !== 'admin') throw new ApiError(403,'数字更新需要管理员确认。');
      let accepted = revision.payload;
      if (state === 'approved' && revision.kind === 'height' && 'numbers' in data) {
        if (data.numbers === null || typeof data.numbers !== 'object' || Array.isArray(data.numbers)) throw new ApiError(400,'数字审核值无效。');
        accepted = numbers(data.numbers as Record<string,unknown>);
        const values = accepted as ReturnType<typeof numbers>;
        if (values.height === null && values.levels === null) accepted = null;
      }
      if (state === 'approved' && revision.photo_ids.length) {
        const result = await connection.query("SELECT id FROM photos WHERE id=ANY($1::uuid[]) AND state='approved' FOR SHARE",
          [revision.photo_ids]);
        if (result.rows.length !== revision.photo_ids.length) throw new ApiError(409, '关联照片正在重新审核。');
      }
      await connection.query('UPDATE requests SET state=$1,review_reason=$3 WHERE id=$2', [state,id,reason]);
      const assertionId = state === 'approved' && accepted !== null ? randomUUID() : null;
      if (assertionId) await connection.query('INSERT INTO assertions (id,request_id,payload) VALUES ($1,$2,$3::jsonb)',
        [assertionId,id,JSON.stringify({...revision,payload:accepted})]);
      await audit(connection,user.id,'review_request',id,{ state,reason,assertionId,accepted:state === 'approved' ? accepted : null });
      return assertionId;
    });
    return { state, assertion };
  });
}
