import { fork } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { BuildingEdit, DraftSummary, HeightEdit, PublishedScene, SceneChange } from '../../packages/contracts/publication.ts';
import type { BuildingChecks } from '../../packages/contracts/building-checks.ts';
import { projectLonLat, unproject, type CampusScene, type Point } from '../../packages/contracts/scene.ts';
import { ApiError, audit, body, uuid, type User } from './auth.ts';
import type { CampusDatabase, Queryable } from './db.ts';
import type { buildRevision } from './scene-build.ts';

type Authorize = (request: FastifyRequest, reviewer?: boolean) => Promise<User>;
type Draft = { id: string; base_version: string; base_revision: number; scene: CampusScene;
  change: DraftSummary; evidence: PhotoReference[]; published_at: string | null; discarded_at: string | null };
type PhotoReference = { id: string; annotation_revision: number };
type EvidencePhoto = PhotoReference & { created_at: string; metadata: { targetIds: string[]; capturedAt: string | null; description?: string;
  position: { longitude: number; latitude: number } | null; bearing: number | null } };
type Assertion = { id: string; building_id: string | null; kind: string; payload: Record<string, unknown>;
  original_text: string; photo_ids: string[]; created_at: string; request_id: string };
const baselineId = '00000000-0000-0000-0000-000000000010';
const assertionFields = "a.id,a.created_at,a.request_id,r.building_id,r.kind,COALESCE(a.payload->'payload',r.payload) AS payload,r.original_text,r.photo_ids";
const assertionsJoin = " FROM assertions a JOIN requests r ON r.id=a.request_id AND r.state='approved'";

function missingBuildingId(assertion: string) {
  return 'b-local-' + createHash('sha256').update(assertion).digest('hex').slice(0,32);
}

function nearbyPhoto(photo: EvidencePhoto, center: Point, origin: Point, latest: number) {
  const { position,bearing,capturedAt } = photo.metadata;
  const observed = capturedAt ? Date.parse(capturedAt) : NaN;
  if (!position || bearing === null || !Number.isFinite(observed) || observed > latest) return false;
  const [east,north] = projectLonLat([position.longitude,position.latitude],origin);
  const dx = center[0] - east, dy = center[1] - north;
  const distance = Math.hypot(dx,dy);
  const delta = ((Math.atan2(dx,dy) * 180 / Math.PI - bearing + 540) % 360) - 180;
  return distance <= 80 && (distance < 1 || Math.abs(delta) <= 45);
}

function revision(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 2147483647) {
    throw new ApiError(400,'场景版本号无效。');
  }
  return value;
}

function reason(value: unknown) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > 1000) throw new ApiError(400,'请填写 1 至 1000 字的依据或操作理由。');
  return text;
}

function references(value: unknown) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 30) throw new ApiError(400,'每份草稿最多关联 30 条同类证据。');
  return [...new Set(value.map(uuid))];
}

function height(data: Record<string, unknown>): HeightEdit {
  const {measure,value} = data;
  if ((measure !== 'height' && measure !== 'levels') || typeof value !== 'number' || !Number.isFinite(value) ||
      value <= 0 || value > (measure === 'levels' ? 60 : 200) || (measure === 'levels' && !Number.isInteger(value))) {
    throw new ApiError(400,'请填写合理的高度或整数层数。');
  }
  return {measure,value};
}

function editsFrom(value: unknown): BuildingEdit {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ApiError(400,'建筑修改无效。');
  const input = value as Record<string,unknown>;
  const edits: BuildingEdit = {};
  if ('height' in input) {
    if (!input.height || typeof input.height !== 'object') throw new ApiError(400,'建筑高度无效。');
    edits.height = height(input.height as Record<string,unknown>);
  }
  if ('levels' in input) edits.levels = height({measure:'levels',value:input.levels}).value;
  if ('campus' in input) {
    if (typeof input.campus !== 'boolean') throw new ApiError(400,'建筑归属无效。');
    edits.campus = input.campus;
  }
  if ('status' in input) {
    if (input.status !== 'existing' && input.status !== 'construction' && input.status !== 'demolished') {
      throw new ApiError(400,'建筑状态无效。');
    }
    edits.status = input.status;
  }
  if ('footprint' in input) {
    const vertices = input.footprint;
    if (!Array.isArray(vertices) || vertices.length < 3 || vertices.length > 200 ||
        !vertices.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) {
      throw new ApiError(400,'请提供 3 至 200 个有效轮廓顶点。');
    }
    edits.footprint = vertices as Point[];
  }
  return edits;
}

function fillFromAssertions(edits: BuildingEdit, assertions: Assertion[]) {
  const candidates: BuildingEdit[] = assertions.map(({kind,payload}) => {
    if (kind === 'height') {
      if ('height' in payload || 'levels' in payload) return {
        height: payload.height == null ? undefined : height({measure:'height',value:payload.height}),
        levels: payload.levels == null ? undefined : height({measure:'levels',value:payload.levels}).value,
      };
      return { height: height(payload) };
    }
    if (kind === 'membership' && typeof payload.campus === 'boolean') return { campus: payload.campus };
    if (kind === 'demolished') return { status: 'demolished' };
    return {};
  });
  for (const field of ['height','levels','campus','status'] as const) {
    const values = candidates.flatMap((candidate) => candidate[field] === undefined ? [] : [candidate[field]]);
    if (edits[field] !== undefined || !values.length) continue;
    if (new Set(values.map((item) => JSON.stringify(item))).size > 1) throw new ApiError(409,'候选存在冲突，请填写人工裁定值和依据。');
    Object.assign(edits,{ [field]: values[0] });
  }
}

function buildInWorker(base: CampusScene, change: SceneChange): Promise<ReturnType<typeof buildRevision>> {
  return new Promise((resolve,reject) => {
    const child = fork(fileURLToPath(new URL('./scene-build-worker.ts',import.meta.url)),[],{
      execArgv: [], stdio: ['ignore','ignore','ignore','ipc'],
    });
    const timer = setTimeout(() => fail(new ApiError(503,'草稿构建超时，请重试。')),20_000);
    const fail = (error: Error) => {
      clearTimeout(timer);
      if (child.connected) child.kill();
      reject(error);
    };
    child.once('error',() => fail(new ApiError(503,'无法启动场景构建，请重试。')));
    child.once('exit',() => fail(new ApiError(503,'场景构建提前结束，请重试。')));
    child.once('message',(message: { result?: ReturnType<typeof buildRevision>; error?: string }) => {
      clearTimeout(timer);
      child.disconnect();
      if (message.result) resolve(message.result);
      else reject(new ApiError(400,message.error ?? '草稿构建失败。'));
    });
    child.send({base,change},(error) => { if (error) fail(new ApiError(503,'无法提交场景构建，请重试。')); });
  });
}

async function head(db: Queryable, lock: '' | 'share' | 'update' = '') {
  const locking = lock === 'share' ? ' FOR SHARE OF h' : lock === 'update' ? ' FOR UPDATE OF h' : '';
  const {rows} = await db.query<PublishedScene>(
    'SELECT h.version,h.revision,v.scene FROM scene_head h JOIN scene_versions v ON v.id=h.version' + locking,
  );
  if (!rows[0]) throw new ApiError(503,'场景版本暂不可用。');
  return rows[0];
}

async function recordPublication(tx: Queryable, current: PublishedScene, target: string, kind: 'publish' | 'rollback',
                                 actorId: string, reason: string) {
  const revision = current.revision + 1;
  await tx.query('UPDATE scene_head SET version=$1,revision=$2 WHERE singleton',[target,revision]);
  await tx.query('INSERT INTO scene_publications (revision,version,previous_version,kind,actor_id,reason) VALUES ($1,$2,$3,$4,$5,$6)',
    [revision,target,current.version,kind,actorId,reason]);
  await audit(tx,actorId,kind + '_scene',target,{ revision, previousVersion: current.version, reason });
  return { version: target, revision };
}

export async function syncWorkstationScene(db: CampusDatabase, source: CampusScene, actorId: string) {
  return db.transaction(async (tx) => {
    const current = await head(tx,'update');
    if (isDeepStrictEqual(current.scene,source)) return { status:'current', revision:current.revision };
    const id = randomUUID();
    await tx.query('INSERT INTO scene_versions (id,base_version,base_revision,scene,author_id,published_at) ' +
      'VALUES ($1,$2,$3,$4::jsonb,$5,now())',[id,current.version,current.revision,JSON.stringify(source),actorId]);
    const {revision} = await recordPublication(tx,current,id,'publish',actorId,'从项目文件同步本机地图');
    return { status:'updated', revision };
  });
}

export function registerPublications(app: FastifyInstance, db: CampusDatabase, initial: CampusScene, authorize: Authorize,
                                     readBuildingChecks?: () => Promise<BuildingChecks>) {
  const current = (connection?: Queryable) => head(connection ?? db,connection ? 'share' : '');
  app.addHook('onReady', async () => {
    await db.transaction(async (tx) => {
      await tx.query('INSERT INTO scene_versions (id,scene,published_at) VALUES ($1,$2::jsonb,now()) ON CONFLICT DO NOTHING',
        [baselineId,JSON.stringify(initial)]);
      await tx.query('INSERT INTO scene_head (version,revision) VALUES ($1,0) ON CONFLICT DO NOTHING',[baselineId]);
    });
  });

  app.get('/api/scene', async () => head(db));
  if (!readBuildingChecks) return { current };
  app.get('/api/review/scene/targets', async (request) => {
    await authorize(request,true);
    const known = new Set((await head(db)).scene.buildings.map(({id}) => id));
    const groups = await db.query<{building_id:string;count:number}>(
      "SELECT r.building_id,count(*)::int AS count" + assertionsJoin + " WHERE r.building_id IS NOT NULL GROUP BY r.building_id",
    );
    const missing = await db.query<Assertion>('SELECT ' + assertionFields + assertionsJoin +
      " WHERE r.kind='missing' ORDER BY a.created_at DESC LIMIT 100");
    const {reviews} = await readBuildingChecks();
    const photoGroups = await db.query<{building_id:string;count:number}>(
      "SELECT tagged.id AS building_id,count(*)::int AS count FROM photos CROSS JOIN LATERAL " +
      "jsonb_array_elements_text(metadata->'targetIds') AS tagged(id) WHERE state='approved' GROUP BY tagged.id",
    );
    const counts = new Map<string,number>();
    for (const {building_id,count} of [...groups.rows,...photoGroups.rows]) {
      counts.set(building_id,(counts.get(building_id) ?? 0) + count);
    }
    for (const {id} of reviews) counts.set(id,(counts.get(id) ?? 0) + 1);
    const targets = Array.from(counts,([building_id,count]) => ({building_id,count})).filter(({building_id}) => known.has(building_id));
    return {targets, missing:missing.rows.filter(({id}) => !known.has(missingBuildingId(id)))};
  });

  app.get('/api/review/scene/evidence', async (request) => {
    await authorize(request,true);
    const {buildingId} = request.query as {buildingId?: string};
    const {scene} = await head(db);
    const building = scene.buildings.find(({id}) => id === buildingId);
    if (!building || !buildingId) throw new ApiError(404,'找不到建筑。');
    const assertions = await db.query<Assertion>('SELECT ' + assertionFields + assertionsJoin +
      ' WHERE r.building_id=$1 ORDER BY a.created_at DESC LIMIT 100',[buildingId]);
    const linked = [...new Set(assertions.rows.flatMap(({photo_ids}) => photo_ids))];
    const [longitude,latitude] = unproject(building.center,scene.origin);
    const lonMargin = 100 / Math.max(100,111000 * Math.cos(latitude * Math.PI / 180));
    const latMargin = 100 / 111000;
    const photos = await db.query<EvidencePhoto>(
      "SELECT id,metadata,created_at,annotation_revision FROM photos WHERE state='approved' AND (metadata->'targetIds' ? $1 OR id=ANY($2::uuid[]) OR " +
      "((metadata->'position'->>'longitude')::float BETWEEN $3 AND $4 AND (metadata->'position'->>'latitude')::float BETWEEN $5 AND $6)) " +
      "ORDER BY (metadata->'targetIds' ? $1 OR id=ANY($2::uuid[])) DESC,created_at DESC LIMIT 300",
      [buildingId,linked,longitude-lonMargin,longitude+lonMargin,latitude-latMargin,latitude+latMargin],
    );
    const latest = Date.now();
    const relevant = photos.rows.flatMap((photo) => {
      if (photo.metadata.targetIds.includes(buildingId) || linked.includes(photo.id)) return [{...photo, relationship:'marked'}];
      return nearbyPhoto(photo,building.center,scene.origin,latest) ? [{...photo, relationship:'nearby'}] : [];
    });
    const check = (await readBuildingChecks()).reviews.find(({id}) => id === buildingId);
    return { assertions: assertions.rows, photos: relevant.slice(0,100), check };
  });

  app.get('/api/review/scene/history', async (request) => {
    await authorize(request,true);
    const {version,revision} = await head(db);
    const drafts = await db.query<Draft>(
      'SELECT id,base_version,base_revision,change FROM scene_versions WHERE published_at IS NULL AND discarded_at IS NULL ' +
      'ORDER BY created_at DESC LIMIT 50',
    );
    const events = await db.query('SELECT revision,version,previous_version,kind,reason,created_at FROM scene_publications ' +
      'ORDER BY revision DESC LIMIT 50');
    return { version, revision, drafts: drafts.rows.map(({change}) => change), events: events.rows };
  });

  app.get('/api/review/scene/drafts/:id', async (request) => {
    await authorize(request,true);
    const id = uuid((request.params as {id: string}).id);
    const {rows} = await db.query<Draft>(
      'SELECT id,scene,change FROM scene_versions WHERE id=$1 AND change IS NOT NULL AND discarded_at IS NULL',[id],
    );
    if (!rows.length) throw new ApiError(404,'找不到草稿。');
    return { scene: rows[0].scene, draft: rows[0].change };
  });

  app.get('/api/review/scene/versions/:id', async (request) => {
    await authorize(request,true);
    const id = uuid((request.params as {id: string}).id);
    const {rows} = await db.query<{scene: CampusScene}>(
      'SELECT scene FROM scene_versions WHERE id=$1 AND published_at IS NOT NULL',[id],
    );
    if (!rows.length) throw new ApiError(404,'找不到已发布版本。');
    return rows[0];
  });

  app.post('/api/review/scene/drafts/:id/discard', async (request) => {
    const user = await authorize(request,true);
    const id = uuid((request.params as {id: string}).id);
    const notes = reason(body(request).reason);
    await db.transaction(async (tx) => {
      const {rows} = await tx.query('UPDATE scene_versions SET discarded_at=now() WHERE id=$1 ' +
        'AND published_at IS NULL AND discarded_at IS NULL RETURNING id',[id]);
      if (!rows.length) throw new ApiError(409,'草稿不存在、已撤销或已发布。');
      await audit(tx,user.id,'discard_scene_draft',id,{ reason:notes });
    });
    return { discarded:true };
  });

  let buildingDraft = false;
  app.post('/api/review/scene/drafts', async (request) => {
    const user = await authorize(request,true), data = body(request);
    const expected = revision(data.revision), explanation = reason(data.reason);
    const ids = references(data.assertionIds), photoIds = references(data.photoIds);
    const active = await head(db);
    if (active.revision !== expected) throw new ApiError(409,'当前版本已更新，请刷新后重做草稿。');
    const newName = typeof data.newName === 'string' ? data.newName.trim() : '';
    if (newName.length > 80) throw new ApiError(400,'建筑名称不能超过 80 字。');
    const id = randomUUID();
    if (newName && ids.length > 1) throw new ApiError(400,'每个新增建筑只能关联一个缺楼任务。');
    const buildingId = newName ? (ids[0] ? missingBuildingId(ids[0]) : 'b-local-' + id)
      : active.scene.buildings.find(({id}) => id === data.buildingId)?.id;
    if (!buildingId) throw new ApiError(404,'找不到要修订的建筑。');
    const check = data.checkAt === undefined ? undefined :
      (await readBuildingChecks()).reviews.find(({id,at}) => id === buildingId && at === data.checkAt);
    if (data.checkAt !== undefined && !check) throw new ApiError(409,'这栋楼的核对记录已变动，请重新打开审阅页。');
    if (newName && active.scene.buildings.some(({id}) => id === buildingId)) throw new ApiError(409,'此缺楼任务已生成建筑。');
    const edits = editsFrom(data.edits);
    const assertions = await db.query<Assertion>('SELECT ' + assertionFields + assertionsJoin + ' WHERE a.id=ANY($1::uuid[])',[ids]);
    if (assertions.rows.length !== ids.length || assertions.rows.some((item) =>
      newName ? item.kind !== 'missing' : item.building_id !== buildingId)) throw new ApiError(400,'断言与当前目标不匹配。');
    fillFromAssertions(edits,assertions.rows);
    if (!Object.keys(edits).length) throw new ApiError(400,'请选择结构化修改或填写人工修订值。');
    const linkedPhotoIds = [...new Set([...photoIds,...assertions.rows.flatMap(({photo_ids}) => photo_ids)])];
    if (linkedPhotoIds.length > 100) throw new ApiError(400,'草稿关联照片过多。');
    const evidence = await approvedPhotos(db,linkedPhotoIds);
    const change = { buildingId, edits, newName: newName || undefined };
    if (buildingDraft) throw new ApiError(409,'已有草稿正在构建，请稍后重试。');
    buildingDraft = true;
    try {
      const {scene,before,after,archivedTravelPoints} = await buildInWorker(active.scene,change).catch(async (error: Error) => {
        await audit(db,user.id,'build_scene_failed',id,{ buildingId, revision:expected, error:error.message });
        throw error;
      });
      const draft: DraftSummary = { id,baseVersion: active.version,baseRevision: expected,buildingId,before,after,
        createdAt: new Date().toISOString(),archivedTravelPoints,buildingCheck:check,reason:explanation };
      await db.transaction(async (tx) => {
        if ((await head(tx,'share')).revision !== expected) throw new ApiError(409,'构建期间当前版本已更新，请重做草稿。');
        await tx.query('INSERT INTO scene_versions (id,base_version,base_revision,scene,change,evidence,author_id) ' +
          'VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6::jsonb,$7)',
          [id,active.version,expected,JSON.stringify(scene),JSON.stringify(draft),JSON.stringify(evidence),user.id]);
        await audit(tx,user.id,'build_scene_draft',id,{ change, assertionIds: ids, evidence, reason: explanation });
      });
      return { draft };
    } finally {
      buildingDraft = false;
    }
  });

  for (const kind of ['publish','rollback'] as const) {
    app.post('/api/review/scene/' + kind, async (request) => {
      const user = await authorize(request,true), data = body(request);
      const expected = revision(data.revision), target = uuid(data.version), notes = reason(data.reason);
      return db.transaction(async (tx) => {
        const current = await head(tx,'update');
        if (current.revision !== expected || current.version === target) throw new ApiError(409,'当前版本已变更，或目标已经生效。');
        const {rows} = await tx.query<Draft>(
          'SELECT id,base_revision,base_version,evidence,change,published_at,discarded_at FROM scene_versions WHERE id=$1 FOR UPDATE',[target],
        );
        const next = rows[0];
        if (!next) throw new ApiError(404,'找不到目标版本。');
        if (kind === 'publish') {
          if (next.published_at || next.discarded_at || next.base_revision !== current.revision || next.base_version !== current.version) {
            throw new ApiError(409,'草稿的基准已过时，请按当前版本重做。');
          }
          const refs = next.evidence;
          const photos = await approvedPhotos(tx,refs.map(({id}) => id),true);
          if (photos.some((photo) => !refs.some((ref) => ref.id === photo.id && ref.annotation_revision === photo.annotation_revision))) {
            throw new ApiError(409,'关联照片的标注已更新，请重新核对并构建草稿。');
          }
          const check = next.change?.buildingCheck;
          if (check && !(await readBuildingChecks()).reviews.some(({id,at}) => id === check.id && at === check.at)) {
            throw new ApiError(409,'关联的建筑核对已变更，请重新打开审阅页并构建草稿。');
          }
          await tx.query('UPDATE scene_versions SET published_at=now() WHERE id=$1',[target]);
        } else if (!next.published_at) {
          throw new ApiError(409,'只能切回已发布的版本。');
        }
        return recordPublication(tx,current,target,kind,user.id,notes);
      });
    });
  }

  return { current };
}

async function approvedPhotos(db: Queryable, ids: string[], lock = false) {
  if (!ids.length) return [];
  const {rows} = await db.query<PhotoReference>(
    "SELECT id,annotation_revision FROM photos WHERE id=ANY($1::uuid[]) AND state='approved'" + (lock ? ' FOR SHARE' : ''),[ids],
  );
  if (rows.length !== ids.length) throw new ApiError(409,'部分关联照片尚未通过审核，请先处理照片。');
  return rows;
}
