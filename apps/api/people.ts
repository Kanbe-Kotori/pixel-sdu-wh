import type {FastifyInstance,FastifyRequest} from 'fastify';
import {ApiError,audit,body,emailAddress,publicUser,uuid,type User} from './auth.ts';
import type {CampusDatabase,Queryable} from './db.ts';

const columns = 'id,email,display_name,role,verified_at';

async function findUser(tx: Queryable, data: Record<string,unknown>) {
  const byId = data.userId !== undefined;
  const value = byId ? uuid(data.userId) : emailAddress(data.email);
  const {rows:[user]} = await tx.query<User>(`SELECT ${columns} FROM users WHERE ${byId ? 'id' : 'email'}=$1 FOR UPDATE`,[value]);
  if (!user) throw new ApiError(404,'找不到账号。');
  return user;
}

async function verify(tx: Queryable, actor: User, user: User, ref: string) {
  if (!user.verified_at) {
    await tx.query("UPDATE users SET verified_at=now(),verification_method='manual',verification_ref=$1 WHERE id=$2",[ref,user.id]);
    await audit(tx,actor.id,'verify_manual',user.id,{evidenceRef:ref});
  }
}

export function registerPeople(app: FastifyInstance,db:CampusDatabase,requireUser:(request:FastifyRequest,reviewer?:boolean)=>Promise<User>) {
  async function administrator(request: FastifyRequest) {
    const user = await requireUser(request);
    if (user.role !== 'admin') throw new ApiError(403,'需要管理员权限。');
    return user;
  }

  app.get('/api/admin/users/staff',async (request) => {
    await administrator(request);
    const {rows} = await db.query<User>(`SELECT ${columns} FROM users WHERE role IN ('admin','reviewer') ORDER BY role,display_name,id`);
    return {users:rows.map(publicUser)};
  });
  app.get('/api/review/users/search',async (request) => {
    await requireUser(request,true);
    const raw = (request.query as {q?:unknown}).q;
    const q = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if (q.length < 2 || q.length > 254) throw new ApiError(400,'请输入邮箱、昵称或用户 ID。');
    const {rows} = await db.query<User>(`SELECT ${columns} FROM users
      WHERE id::text=$1 OR email=$1 OR strpos(lower(display_name),$1)>0
      ORDER BY (id::text=$1 OR email=$1) DESC,display_name,id LIMIT 20`,[q]);
    return {users:rows.map(publicUser)};
  });
  app.post('/api/admin/users/reviewer',async (request) => {
    const actor = await administrator(request), data = body(request);
    if (typeof data.enabled !== 'boolean') throw new ApiError(400,'请指定授予或撤回审核权限。');
    const role = data.enabled ? 'reviewer' : 'registered';
    return db.transaction(async (tx) => {
      const target = await findUser(tx,data);
      if (target.role === 'admin') throw new ApiError(409,'此入口只管理审核员权限。');
      if (target.role !== role) {
        await tx.query('UPDATE users SET role=$1 WHERE id=$2',[role,target.id]);
        await audit(tx,actor.id,data.enabled ? 'grant_reviewer' : 'revoke_reviewer',target.id,{from:target.role,to:role});
      }
      return {user:publicUser({...target,role})};
    });
  });
  app.get('/api/auth/identity-request',async (request) => {
    const user = await requireUser(request);
    const {rows:[application]} = await db.query('SELECT note,state,decision_note FROM identity_requests WHERE user_id=$1',[user.id]);
    return {application:application ?? null};
  });
  app.post('/api/auth/identity-request',async (request) => {
    const user = await requireUser(request), data = body(request);
    const note = typeof data.note === 'string' ? data.note.trim() : '';
    if (!note || note.length > 256) throw new ApiError(400,'请填写 1 至 256 字的校内身份说明。');
    return db.transaction(async (tx) => {
      const current = await findUser(tx,{userId:user.id});
      if (current.verified_at) throw new ApiError(409,'校内身份已确认。');
      const {rows} = await tx.query(`INSERT INTO identity_requests (user_id,note,state) VALUES ($1,$2,'pending')
        ON CONFLICT (user_id) DO UPDATE SET note=EXCLUDED.note,state='pending',created_at=now(),decided_at=NULL,
        reviewer_id=NULL,decision_note=NULL WHERE identity_requests.state='rejected' RETURNING state`,[user.id,note]);
      if (!rows.length) throw new ApiError(409,'已有一条申请等待核验。');
      await audit(tx,user.id,'request_identity',user.id,{});
      return {state:'pending'};
    });
  });
  app.get('/api/review/identity-requests',async (request) => {
    await requireUser(request,true);
    const {rows} = await db.query(`SELECT i.user_id,u.email,u.display_name,i.note,i.created_at
      FROM identity_requests i JOIN users u ON u.id=i.user_id WHERE i.state='pending'
      ORDER BY i.created_at,i.user_id LIMIT 100`);
    return {applications:rows};
  });
  app.post('/api/review/identity-requests/decision',async (request) => {
    const actor = await requireUser(request,true), data = body(request);
    const {state} = data;
    const note = typeof data.note === 'string' ? data.note.trim() : '';
    if ((state !== 'approved' && state !== 'rejected') || note.length > 256) throw new ApiError(400,'核验结果无效。');
    return db.transaction(async (tx) => {
      const target = await findUser(tx,{userId:uuid(data.userId)});
      const {rows:[application]} = await tx.query<{note:string}>(`UPDATE identity_requests
        SET state=$2,decided_at=now(),reviewer_id=$3,decision_note=$4 WHERE user_id=$1 AND state='pending' RETURNING note`,
      [target.id,state,actor.id,note]);
      if (!application) throw new ApiError(409,'申请已处理，请刷新列表。');
      if (state === 'approved') await verify(tx,actor,target,application.note);
      await audit(tx,actor.id,'decide_identity',target.id,{state,note});
      return {state};
    });
  });
  app.post('/api/review/verify-user',async (request) => {
    const actor = await requireUser(request,true), data = body(request);
    const ref = typeof data.evidenceRef === 'string' ? data.evidenceRef.trim() : '';
    if (!ref || ref.length > 256) throw new ApiError(400,'请填写授予依据。');
    return db.transaction(async (tx) => {
      const target = await findUser(tx,data);
      await verify(tx,actor,target,ref);
      await tx.query(`UPDATE identity_requests SET state='approved',decided_at=now(),reviewer_id=$2
        WHERE user_id=$1 AND state='pending'`,[target.id,actor.id]);
      return {verified:true};
    });
  });
}
