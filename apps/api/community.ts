import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { packView, unpackView } from '../../packages/contracts/shared-view.ts';
import { validMeetingTime, type CampusContact, type SharedPlace } from '../../packages/contracts/community.ts';
import { ApiError, audit, body, uuid, type User } from './auth.ts';
import type { CampusDatabase, Queryable } from './db.ts';
import type { registerPresence } from './presence.ts';

const blockedPair = `SELECT 1 FROM campus_blocks
  WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1)`;
const contactSql = `SELECT u.id,u.display_name,f.accepted,f.requested_by,f.first_id,f.first_shares,f.second_shares,
  EXISTS (SELECT 1 FROM campus_messages m WHERE m.recipient_id=$1 AND m.sender_id=u.id AND m.read_at IS NULL
    AND m.place IS NOT NULL AND m.created_at>now()-interval '90 days') AS unread
  FROM campus_friends f JOIN users u ON u.id=CASE WHEN f.first_id=$1 THEN f.second_id ELSE f.first_id END
  WHERE f.first_id=$1 OR f.second_id=$1`;

function messageText(value: unknown, maximum: number) {
  const text = typeof value === 'string' ? value.trim().replace(/\s+/g,' ') : '';
  if (!text || text.includes('\0') || [...text].length > maximum) throw new ApiError(400,`请输入 1 至 ${maximum} 字。`);
  return text;
}

function sharedPlace(value:unknown): SharedPlace {
  if (!value || typeof value!=='object' || !('view' in value)) throw new ApiError(400,'地点格式无效。');
  const pose=unpackView(value.view);
  if (!pose || pose.point.some(n=>Math.abs(n)>10000) || Math.abs(pose.floor)>10000) throw new ApiError(400,'地点坐标无效。');
  const place: SharedPlace={view:packView(pose)};
  if ('meetAt' in value) {
    if (!validMeetingTime(value.meetAt)) throw new ApiError(400,'相约时间无效。');
    place.meetAt=value.meetAt;
  }
  return place;
}

function messageId(value: unknown) {
  if (typeof value !== 'string' || !/^\d{1,19}$/.test(value) || BigInt(value)>9223372036854775807n) throw new ApiError(400,'消息编号无效。');
  return value;
}

async function lockAccounts(tx: Queryable, first: string, second = first) {
  const {rows} = await tx.query('SELECT id FROM users WHERE id IN ($1,$2) ORDER BY id FOR UPDATE',[first,second]);
  if (rows.length !== (first === second ? 1 : 2)) throw new ApiError(404,'账号不存在。');
}

function registerContacts(app: FastifyInstance, db: CampusDatabase,
  requireUser: (request: FastifyRequest, reviewer?: boolean) => Promise<User>, presence: ReturnType<typeof registerPresence>, beta:boolean) {
  app.get<{Querystring:{q?:string}}>('/api/community/find',async (request) => {
    const user = await requireUser(request);
    const query = messageText(request.query.q,60);
    const {rows} = await db.query(`SELECT id,display_name AS name FROM users u WHERE u.id<>$1
      AND (u.id::text=$2 OR strpos(lower(u.display_name),lower($2))>0)
      AND NOT EXISTS (SELECT 1 FROM campus_blocks b WHERE (b.blocker_id=$1 AND b.blocked_id=u.id)
        OR (b.blocker_id=u.id AND b.blocked_id=$1)) ORDER BY display_name,id LIMIT 20`,[user.id,query]);
    return {people:rows};
  });

  app.get('/api/community/contacts',async (request) => {
    const user = await requireUser(request);
    const {rows} = await db.query<{id:string;display_name:string;accepted:boolean;requested_by:string;
      first_id:string;unread:boolean;first_shares:boolean;second_shares:boolean}>(contactSql,[user.id]);
    const contacts: CampusContact[] = rows.map((row) => {
      const friend = row.accepted ? presence.visible(row.id) : undefined;
      const me = row.first_id === user.id;
      const position = !beta && friend?.revision === presence.visible(user.id)?.revision && row.first_shares && row.second_shares
        ? friend?.motion?.point : undefined;
      return {id:row.id,name:row.display_name,relationship:row.accepted ? 'friend' : row.requested_by===user.id ? 'outgoing' : 'incoming',
        online:!!friend,unreadPlace:row.unread,sharing:!beta && (me ? row.first_shares : row.second_shares),position};
    });
    const {rows:blocked} = await db.query<{id:string;name:string}>(`SELECT u.id,u.display_name AS name
      FROM campus_blocks b JOIN users u ON u.id=b.blocked_id WHERE b.blocker_id=$1`,[user.id]);
    contacts.push(...blocked.map((item): CampusContact => ({...item,relationship:'blocked',online:false,sharing:false})));
    const {rows:past} = await db.query<{id:string;name:string}>(`SELECT DISTINCT u.id,u.display_name AS name
      FROM campus_messages m JOIN users u ON u.id=CASE WHEN m.sender_id=$1 THEN m.recipient_id ELSE m.sender_id END
      WHERE (m.sender_id=$1 OR m.recipient_id=$1) AND m.recipient_id IS NOT NULL
        ${beta ? 'AND m.place IS NOT NULL' : ''}
        AND m.created_at>now()-interval '90 days'
        AND m.id>coalesce((SELECT through_id FROM campus_conversation_clears WHERE owner_id=$1 AND partner_id=u.id),0)
        AND NOT EXISTS (SELECT 1 FROM campus_blocks b WHERE b.blocked_id=$1 AND b.blocker_id=u.id)
      ORDER BY name,u.id LIMIT 100`,[user.id]);
    const known = new Set(contacts.map(({id}) => id));
    contacts.push(...past.filter(({id}) => !known.has(id)).map((item): CampusContact => ({...item,relationship:'past',online:false,sharing:false})));
    return {contacts};
  });

  app.post<{Params:{id:string}}>('/api/community/contacts/:id',async (request) => {
    const user = await requireUser(request);
    const id = uuid(request.params.id), action = body(request).action;
    if (id === user.id) throw new ApiError(400,'请选择其他同学。');
    const [first,second] = [user.id,id].sort();
    await db.transaction(async (tx) => {
      await lockAccounts(tx,user.id,id);
      if (action === 'block') {
        await tx.query('INSERT INTO campus_blocks VALUES ($1,$2) ON CONFLICT DO NOTHING',[user.id,id]);
        await tx.query('DELETE FROM campus_friends WHERE first_id=$1 AND second_id=$2',[first,second]);
        return;
      }
      if (action === 'unblock') {
        await tx.query('DELETE FROM campus_blocks WHERE blocker_id=$1 AND blocked_id=$2',[user.id,id]);
        return;
      }
      if ((await tx.query(blockedPair,[user.id,id])).rows.length) throw new ApiError(403,'当前无法联系该用户。');
      if (action === 'request') {
        await tx.query('INSERT INTO campus_friends (first_id,second_id,requested_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
          [first,second,user.id]);
      } else if (action === 'accept') {
        const accepted = await tx.query(`UPDATE campus_friends SET accepted=true
          WHERE first_id=$1 AND second_id=$2 AND requested_by<>$3 RETURNING first_id`,[first,second,user.id]);
        if (!accepted.rows.length) throw new ApiError(409,'没有待接受的好友申请。');
      } else if (action === 'remove') {
        await tx.query('DELETE FROM campus_friends WHERE first_id=$1 AND second_id=$2',[first,second]);
      } else if (action === 'share' || action === 'unshare') {
        if (beta) throw new ApiError(403,'内测期间不开放实时位置共享。');
        const column = first === user.id ? 'first_shares' : 'second_shares';
        const changed = await tx.query(`UPDATE campus_friends SET ${column}=$3 WHERE first_id=$1 AND second_id=$2 AND accepted
          RETURNING first_id`,[first,second,action === 'share']);
        if (!changed.rows.length) throw new ApiError(403,'仅可向好友共享位置。');
      } else throw new ApiError(400,'该操作无效。');
    });
    if (action === 'block' || action === 'unblock') await presence.refreshBlocks();
    return {ok:true};
  });

  app.delete<{Params:{id:string}}>('/api/community/conversations/:id',async (request) => {
    const user = await requireUser(request), peer = uuid(request.params.id);
    await db.transaction(async (tx) => {
      await lockAccounts(tx,user.id,peer);
      await tx.query(`INSERT INTO campus_conversation_clears (owner_id,partner_id,through_id)
        SELECT $1,$2,coalesce(max(id),0) FROM campus_messages WHERE (sender_id=$1 AND recipient_id=$2)
          OR (sender_id=$2 AND recipient_id=$1) ON CONFLICT (owner_id,partner_id) DO UPDATE SET through_id=excluded.through_id`,[user.id,peer]);
      await tx.query('UPDATE campus_messages SET read_at=now() WHERE recipient_id=$1 AND sender_id=$2 AND read_at IS NULL',[user.id,peer]);
    });
    return {ok:true};
  });
}

export function registerCommunity(app: FastifyInstance, db: CampusDatabase,
  requireUser: (request: FastifyRequest, reviewer?: boolean) => Promise<User>, presence: ReturnType<typeof registerPresence>,
  {beta = false, moderation = true} = {}) {
  const canPostPublic = (user:User) => beta || !!user.verified_at;
  registerContacts(app,db,requireUser,presence,beta);
  app.get<{Querystring:{after?:string;peer?:string}}>('/api/community/messages',async (request) => {
    const user = await requireUser(request);
    const after = messageId(request.query.after ?? '0');
    const peer = request.query.peer ? uuid(request.query.peer) : null;
    const fields = `SELECT m.id::text,m.sender_id AS "senderId",u.display_name AS name,m.body AS text,m.created_at AS at,m.place
      FROM campus_messages m JOIN users u ON u.id=m.sender_id`;
    if (!peer) {
      const {rows} = await db.query(`${fields} WHERE m.recipient_id IS NULL AND m.id>$2 AND m.created_at >= $3
        AND m.created_at>now()-interval '7 days'
        AND NOT EXISTS (SELECT 1 FROM campus_blocks b WHERE (b.blocker_id=$1 AND b.blocked_id=m.sender_id)
          OR (b.blocker_id=m.sender_id AND b.blocked_id=$1)) ORDER BY m.id LIMIT 100`,[user.id,after,user.signed_in_at]);
      return {messages:rows,canPostPublic:canPostPublic(user)};
    }
    return db.transaction(async (tx) => {
      await lockAccounts(tx,user.id,peer);
      if ((await tx.query(blockedPair,[user.id,peer])).rows.length) throw new ApiError(403,'当前无法查看该会话。');
      const {rows} = await tx.query<{id:string}>(`${fields}
        WHERE ((m.sender_id=$1 AND m.recipient_id=$2) OR (m.sender_id=$2 AND m.recipient_id=$1))
        ${beta ? 'AND m.place IS NOT NULL' : ''}
        AND m.id>greatest($3,coalesce((SELECT through_id FROM campus_conversation_clears WHERE owner_id=$1 AND partner_id=$2),0))
        AND m.created_at>now()-interval '90 days' ORDER BY m.id LIMIT 100`,[user.id,peer,after]);
      if (rows.length) await tx.query(`UPDATE campus_messages SET read_at=now() WHERE sender_id=$2 AND recipient_id=$1
        AND read_at IS NULL AND id<=$3`,[user.id,peer,rows.at(-1)!.id]);
      return {messages:rows};
    });
  });

  app.post('/api/community/messages',async (request,reply) => {
    const user = await requireUser(request);
    const input = body(request), peer = input.peer ? uuid(input.peer) : null;
    if (!peer && input.place!==undefined) throw new ApiError(400,'地点只能发给好友。');
    const place=input.place===undefined ? null : sharedPlace(input.place);
    if (peer && beta && !place) throw new ApiError(403,'内测期间仅向好友发送地点。');
    if (!peer && !canPostPublic(user)) throw new ApiError(403,'完成校内身份认证后即可在公频发言。');
    const text = messageText(input.text,place ? 48 : peer ? 500 : 100);
    if (peer === user.id) throw new ApiError(400,'请选择其他同学。');
    const id = await db.transaction(async (tx) => {
      await lockAccounts(tx,user.id,peer ?? user.id);
      const {rows:[limits]} = await tx.query<{seconds:number;banned:boolean}>(`SELECT
        ceil(extract(epoch FROM muted_until-now()))::int AS seconds,banned_until>now() AS banned
        FROM campus_chat_limits WHERE user_id=$1`,[user.id]);
      if (limits?.banned) throw new ApiError(403,'该账号暂时无法参与校园交流。');
      if (!peer) {
        if (limits?.seconds > 0) throw new ApiError(403,`公频禁言剩余 ${limits.seconds} 秒。`);
        // A cursor can advance past a lower ID only after that message commits.
        await tx.query('SELECT singleton FROM campus_public_feed WHERE singleton=true FOR UPDATE');
        const {rows:[rate]} = await tx.query<{recent:boolean;hour:number}>(`SELECT
          coalesce(bool_or(created_at>now()-interval '10 seconds'),false) AS recent,count(*)::int AS hour
          FROM campus_messages WHERE sender_id=$1 AND recipient_id IS NULL AND created_at>now()-interval '1 hour'`,[user.id]);
        if (rate.recent || rate.hour >= 60) throw new ApiError(429,'公频发言过于频繁，请稍后再试。');
      } else {
        if ((await tx.query(blockedPair,[user.id,peer])).rows.length || !(await tx.query(
          'SELECT 1 FROM campus_friends WHERE first_id=$1 AND second_id=$2 AND accepted',[user.id,peer].sort(),
        )).rows.length) throw new ApiError(403,'仅可向好友发送消息。');
        const {rows:[rate]} = await tx.query<{total:number}>(`SELECT count(*)::int AS total FROM campus_messages
          WHERE sender_id=$1 AND recipient_id=$2 AND id>coalesce((SELECT max(id) FROM campus_messages
            WHERE (sender_id=$1 AND recipient_id=$2 AND read_at IS NOT NULL) OR (sender_id=$2 AND recipient_id=$1)),0)`,[user.id,peer]);
        if (rate.total >= 3) throw new ApiError(429,'对方有 3 条未读消息，请等对方查看后再发送。');
      }
      const {rows:[saved]} = await tx.query<{id:string}>(
        'INSERT INTO campus_messages (sender_id,recipient_id,body,place) VALUES ($1,$2,$3,$4::jsonb) RETURNING id::text',
        [user.id,peer,text,place ? JSON.stringify(place) : null]);
      return saved.id;
    });
    if (!peer) presence.speak(user.id,text);
    return reply.code(201).send({id});
  });
  if (!moderation) return;

  app.post('/api/community/reports',async (request,reply) => {
    const user = await requireUser(request);
    const input = body(request), id = messageId(input.id), reason = messageText(input.reason,140);
    const {rows} = await db.query(`INSERT INTO campus_message_reports (id,reporter_id,message_id,reason)
      SELECT $1,$2,m.id,$4 FROM campus_messages m WHERE m.id=$3 AND m.sender_id<>$2
        AND ((m.recipient_id=$2 AND m.created_at>now()-interval '90 days')
          OR (m.recipient_id IS NULL AND m.created_at >= $5 AND m.created_at>now()-interval '7 days'))
      ON CONFLICT (reporter_id,message_id) DO NOTHING RETURNING id`,[randomUUID(),user.id,id,reason,user.signed_in_at]);
    return reply.code(rows.length ? 201 : 409).send(rows.length ? {ok:true} : {error:'无法举报该消息，或你已经举报过。'});
  });

  app.get('/api/community/moderation',async (request) => {
    await requireUser(request,true);
    const {rows} = await db.query(`SELECT r.id,r.reason,r.created_at AS at,m.sender_id AS "senderId",u.display_name AS name,
      m.recipient_id IS NOT NULL AS private FROM campus_message_reports r JOIN campus_messages m ON m.id=r.message_id
      JOIN users u ON u.id=m.sender_id WHERE r.resolved_at IS NULL ORDER BY r.created_at LIMIT 100`);
    return {reports:rows};
  });

  app.post<{Params:{id:string}}>('/api/community/moderation/:id',async (request) => {
    const user = await requireUser(request,true), id = uuid(request.params.id);
    const input = body(request), action = input.action, reason = messageText(input.reason,200);
    const result = await db.transaction(async (tx) => {
      const {rows:[item]} = await tx.query<{sender_id:string;recipient_id:string|null;body:string}>(`SELECT m.sender_id,m.recipient_id,m.body
        FROM campus_message_reports r JOIN campus_messages m ON m.id=r.message_id WHERE r.id=$1 AND r.resolved_at IS NULL FOR UPDATE OF r`,[id]);
      if (!item) throw new ApiError(404,'举报已处理或不存在。');
      if (action === 'inspect') {
        await audit(tx,user.id,'read_reported_campus_message',id,{reason,private:item.recipient_id!==null});
        return {text:item.body};
      }
      if (action === 'mute' || action === 'ban') {
        const duration = input.minutes;
        if (typeof duration !== 'number' || !Number.isInteger(duration) || duration<1 || duration>10080) throw new ApiError(400,'时长需为 1 至 10080 分钟。');
        const column = action === 'mute' ? 'muted_until' : 'banned_until';
        await lockAccounts(tx,item.sender_id);
        const {rows:[target]} = await tx.query<{role:string}>('SELECT role FROM users WHERE id=$1',[item.sender_id]);
        if (target.role === 'admin' || (target.role === 'reviewer' && user.role !== 'admin')) throw new ApiError(403,'无法限制该账号。');
        await tx.query(`INSERT INTO campus_chat_limits (user_id,${column}) VALUES ($1,now()+$2*interval '1 minute')
          ON CONFLICT (user_id) DO UPDATE SET ${column}=excluded.${column}`,[item.sender_id,duration]);
      } else if (action !== 'resolve') throw new ApiError(400,'该处理方式无效。');
      await tx.query('UPDATE campus_message_reports SET resolved_at=now() WHERE id=$1',[id]);
      await audit(tx,user.id,'campus_report_'+action,id,{reason,minutes:input.minutes ?? null});
      return {ok:true,banned:action === 'ban' ? item.sender_id : undefined};
    });
    if ('banned' in result && result.banned) presence.ban(result.banned);
    return result;
  });
}
