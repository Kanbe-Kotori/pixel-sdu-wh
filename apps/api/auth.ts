import { createHmac, randomBytes, randomInt, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { maxPasswordLength, minPasswordLength } from '../../packages/contracts/auth.ts';
import type { CampusDatabase, Queryable } from './db.ts';

const cookieName = 'campus_session';
const userColumns = 'id,email,display_name,role,verified_at';
const derivePassword = promisify(scrypt);
const localAdminEmail = 'admin@local.campus.test';

function passwordInput(input: unknown, minimum: number = minPasswordLength) {
  if (typeof input !== 'string' || input.length < minimum || input.length > maxPasswordLength) {
    throw new ApiError(400,`密码须为 ${minimum} 至 ${maxPasswordLength} 个字符。`);
  }
  return input;
}

async function makePasswordDigest(password: string) {
  const salt = randomBytes(16).toString('hex');
  const candidate = await derivePassword(password,salt,64) as Buffer;
  return `${salt}:${candidate.toString('hex')}`;
}

async function passwordMatches(password: string, digest?: string | null) {
  const [salt,stored] = digest?.split(':') ?? ['0'.repeat(32),'0'.repeat(128)];
  const candidate = await derivePassword(password,salt,64) as Buffer;
  return timingSafeEqual(candidate,Buffer.from(stored,'hex')) && !!digest;
}

export type User = {
  id: string;
  email: string;
  display_name: string;
  role: 'registered' | 'reviewer' | 'admin';
  verified_at: string | null;
  signed_in_at?: string;
};
export type AuthOptions = {
  secret: string;
  secureCookies: boolean;
  emailEnabled?: boolean;
  beta?: boolean;
  betaChatModeration?: boolean;
  allowLocalAdminSession?: boolean;
  campusDomains: string[];
  deliver: (email: string, code: string, purpose: 'login' | 'campus') => Promise<void>;
};

export class ApiError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function body(request: FastifyRequest) {
  const value = request.body;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ApiError(400, '请求内容无效。');
  return value as Record<string, unknown>;
}

export function uuid(value: unknown) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)) {
    throw new ApiError(400, '记录 ID 无效。');
  }
  return value;
}

export function audit(db: Queryable, actor: string, action: string, target: string, fields: unknown) {
  return db.query('INSERT INTO audit_events (actor_id,action,target_id,fields) VALUES ($1,$2,$3,$4::jsonb)',
    [actor,action,target,JSON.stringify(fields)]);
}

export function emailAddress(input: unknown) {
  const email = typeof input === 'string' ? input.trim().toLowerCase() : '';
  if (!/^[a-z0-9.!#$%&'*+/=?^_{|}~-]{1,64}@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,24}$/.test(email) ||
      email.length > 254 || email.includes('..')) throw new ApiError(400, '请输入有效的邮箱地址。');
  return email;
}

export function inviteDigest(secret: string, invite: string) {
  return createHmac('sha256',secret).update('login-invite\n' + invite).digest('hex');
}

function sessionDigest(secret: string, token: string) {
  return createHmac('sha256',secret).update(token).digest('hex');
}

function requireWebAccount(email: string) {
  if (email === localAdminEmail) throw new ApiError(409,'本机管理员只能从终端进入。');
}

async function issueInvite(db: Queryable, secret: string, email: string, name: string) {
  if (secret.length < 32) throw new Error('CAMPUS_AUTH_SECRET must have at least 32 characters');
  const invite = randomBytes(32).toString('hex');
  await db.query('DELETE FROM login_invites WHERE email=$1 OR expires_at<=now()',[email]);
  await db.query("INSERT INTO login_invites (digest,email,display_name,role,expires_at) VALUES ($1,$2,$3,'registered',now()+interval '15 minutes')",
    [inviteDigest(secret,invite),email,name]);
  return invite;
}

export async function initializeStaff(db: CampusDatabase, configured?: string) {
  if (!configured?.trim()) return 0;
  let entries: unknown;
  try { entries = JSON.parse(configured); }
  catch { throw new Error('CAMPUS_STAFF_ACCOUNTS 必须是有效的 JSON 数组。'); }
  if (!Array.isArray(entries)) throw new Error('CAMPUS_STAFF_ACCOUNTS 必须是有效的 JSON 数组。');
  const emails = new Set<string>();
  const staff = entries.map((entry, index) => {
    try {
      const email = emailAddress(entry?.email), password = passwordInput(entry?.password,1);
      const {role} = entry;
      const displayName = typeof entry.displayName === 'string' ? entry.displayName.trim() : '';
      requireWebAccount(email);
      if (role !== 'admin' && role !== 'reviewer') throw new Error('角色必须是 admin 或 reviewer。');
      if (!displayName || displayName.length > 32) throw new Error('昵称须为 1 至 32 个字符。');
      if (emails.has(email)) throw new Error('邮箱重复。');
      emails.add(email);
      return {email,password,role,displayName};
    } catch (error) {
      throw new Error(`CAMPUS_STAFF_ACCOUNTS 第 ${index+1} 项无效。 ${(error as Error).message}`);
    }
  });
  if (!staff.length) return 0;

  await db.transaction(async (tx) => {
    await tx.query('LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE');
    for (const {email,password,role,displayName} of staff) {
      const {rows:[existing]} = await tx.query<{id:string;role:User['role'];password_digest:string|null}>(
        'SELECT id,role,password_digest FROM users WHERE email=$1 FOR UPDATE',[email]);
      if (existing?.role === role && existing.password_digest) continue;
      const digest = await makePasswordDigest(password);
      const id = existing?.id ?? randomUUID();
      if (existing) {
        await tx.query('UPDATE users SET role=$1,display_name=$2,password_digest=$3 WHERE id=$4',[role,displayName,digest,id]);
        await tx.query('DELETE FROM sessions WHERE user_id=$1',[id]);
        await tx.query('DELETE FROM login_invites WHERE email=$1',[email]);
        await tx.query('DELETE FROM login_codes WHERE email=$1 OR owner=$2',[email,id]);
      } else {
        await tx.query('INSERT INTO users (id,email,display_name,role,password_digest) VALUES ($1,$2,$3,$4,$5)',
          [id,email,displayName,role,digest]);
      }
      await audit(tx,id,'initialize_staff',id,{from:existing?.role ?? null,to:role});
    }
  });
  return staff.length;
}

export async function bootstrapAdmin(db: CampusDatabase, secret: string, address: unknown, name: string) {
  const email = emailAddress(address);
  requireWebAccount(email);
  const displayName = name.trim().slice(0,32) || '校园管理员';
  return db.transaction(async (tx) => {
    await tx.query('LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE');
    const admins = await tx.query<{email: string}>("SELECT email FROM users WHERE role='admin'");
    if (admins.rows.length && !admins.rows.some((admin) => admin.email === email)) {
      throw new ApiError(409,'数据库已有管理员。请使用现有管理员账号。');
    }
    if (!admins.rows.length && (await tx.query('SELECT id FROM users WHERE email=$1',[email])).rows.length) {
      throw new ApiError(409,'该邮箱已注册为普通账号，请使用未注册的管理员地址。');
    }
    const {rows} = await tx.query<{id: string}>("INSERT INTO users (id,email,display_name,role) VALUES ($1,$2,$3,'admin') " +
      "ON CONFLICT(email) DO UPDATE SET role='admin' RETURNING id",[randomUUID(),email,displayName]);
    await audit(tx,rows[0].id,admins.rows.length ? 'reissue_admin_login' : 'bootstrap_admin',rows[0].id,{});
    return issueInvite(tx,secret,email,displayName);
  });
}

export async function provisionAccount(tx: Queryable, secret: string, address: unknown, name: string) {
  const email = emailAddress(address), displayName = name.trim().slice(0,32) || '校园访客';
  requireWebAccount(email);
  const {rows} = await tx.query<Pick<User,'id' | 'role'>>(
    "INSERT INTO users (id,email,display_name,role) VALUES ($1,$2,$3,'registered') " +
    'ON CONFLICT(email) DO UPDATE SET email=EXCLUDED.email RETURNING id,role', [randomUUID(),email,displayName],
  );
  if (rows[0].role === 'admin') throw new ApiError(409,'请使用管理员初始化命令。');
  const invite = await issueInvite(tx,secret,email,displayName);
  return { invite,id:rows[0].id };
}

export async function startLocalAdminSession(db: CampusDatabase, secret: string) {
  if (secret.length < 32) throw new Error('CAMPUS_AUTH_SECRET must have at least 32 characters');
  const value = randomBytes(32).toString('hex');
  const userId = await db.transaction(async (tx) => {
    await tx.query("INSERT INTO users (id,email,display_name,role) VALUES ($1,$2,'admin','admin') ON CONFLICT(email) DO NOTHING",
      [randomUUID(),localAdminEmail]);
    const {rows:[user]} = await tx.query<Pick<User,'id' | 'role'>>('SELECT id,role FROM users WHERE email=$1 FOR UPDATE',[localAdminEmail]);
    if (user.role !== 'admin') throw new ApiError(409,'本机管理员邮箱已被其他角色占用。');
    await tx.query('UPDATE users SET password_digest=NULL WHERE id=$1 AND password_digest IS NOT NULL',[user.id]);
    await tx.query('DELETE FROM login_invites WHERE email=$1',[localAdminEmail]);
    await tx.query("DELETE FROM login_codes WHERE email=$1 AND purpose='login'",[localAdminEmail]);
    await tx.query('DELETE FROM sessions WHERE user_id=$1',[user.id]);
    await tx.query("INSERT INTO sessions (digest,user_id,expires_at) VALUES ($1,$2,now()+interval '7 days')",
      [sessionDigest(secret,value),user.id]);
    await audit(tx,user.id,'start_local_admin_session',user.id,{});
    return user.id;
  });
  return {name:cookieName,value,userId};
}

export function publicUser(u: User) {
  return { id: u.id, email: u.email, displayName: u.display_name, role: u.role, verified: !!u.verified_at,
    ...(u.email === localAdminEmail ? {commandOnly:true} : {}) };
}

export function registerAuth(app: FastifyInstance, db: CampusDatabase, options: AuthOptions) {
  if (options.secret.length < 32) throw new Error('CAMPUS_AUTH_SECRET must have at least 32 characters');
  const hash = (text: string) => sessionDigest(options.secret,text);
  const sessionCookie = (token: string, maxAge: number) => cookieName + '=' + token +
    '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' + maxAge + (options.secureCookies ? '; Secure' : '');
  const token = (request: FastifyRequest) => request.headers.cookie?.split(';')
    .map((item) => item.trim()).find((item) => item.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  const domains = new Set(options.campusDomains.map((domain) => domain.trim().toLowerCase()));
  const ipLimits = new Map<string, { count: number; until: number }>();

  async function optional(request: FastifyRequest) {
    const value = token(request);
    if (!value || !/^[a-f0-9]{64}$/.test(value)) return undefined;
    const result = await db.query<User>(
      "SELECT u.*,s.expires_at-interval '7 days' AS signed_in_at FROM users u JOIN sessions s ON u.id=s.user_id WHERE s.digest=$1 AND s.expires_at > now()",
      [hash(value)],
    );
    const user = result.rows[0];
    if (user?.email === localAdminEmail && (!options.allowLocalAdminSession || user.role !== 'admin' ||
        !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(request.ip))) return undefined;
    return user;
  }

  async function requireUser(request: FastifyRequest, reviewer = false) {
    const user = await optional(request);
    if (!user) throw new ApiError(401, '请先登录。');
    if (reviewer && user.role === 'registered') throw new ApiError(403, '此操作需要审核权限。');
    return user;
  }

  function limitAttempt(request: FastifyRequest) {
    const now = Date.now();
    for (const [ip, entry] of ipLimits) if (entry.until < now) ipLimits.delete(ip);
    const bucket = ipLimits.get(request.ip) ?? { count: 0, until: now + 600000 };
    if (bucket.count >= 12) throw new ApiError(429, '请求过于频繁，请稍后再试。');
    bucket.count++;
    ipLimits.set(request.ip, bucket);
  }

  const codeHash = (purpose: string, email: string, owner: string, code: string) => hash([purpose,email,owner,code].join('\n'));
  function requireEmail() {
    if (!options.emailEnabled) throw new ApiError(503, '邮箱验证码暂缓启用。');
  }
  async function issue(request: FastifyRequest, email: string, purpose: 'login' | 'campus', owner = '') {
    limitAttempt(request);
    const code = String(randomInt(0, 1000000)).padStart(6, '0');
    const digest = codeHash(purpose,email,owner,code);
    const result = await db.query(
      "INSERT INTO login_codes (purpose,email,owner,digest,expires_at) VALUES ($1,$2,$3,$4,now()+interval '10 minutes') " +
      "ON CONFLICT (purpose,email,owner) DO UPDATE SET digest=EXCLUDED.digest,created_at=now(),expires_at=EXCLUDED.expires_at,attempts=0 " +
      "WHERE login_codes.created_at <= now()-interval '60 seconds' RETURNING digest", [purpose,email,owner,digest],
    );
    if (!result.rows.length) throw new ApiError(429, '验证码请求间隔为 60 秒。');
    try {
      await options.deliver(email, code, purpose);
    } catch {
      await db.query('DELETE FROM login_codes WHERE purpose=$1 AND email=$2 AND owner=$3 AND digest=$4', [purpose,email,owner,digest]);
      throw new ApiError(503, '暂时无法发送验证码。');
    }
  }

  async function consume(connection: Queryable, purpose: string, email: string, owner: string, code: unknown) {
    const result = await connection.query<{ digest: string }>(
      'UPDATE login_codes SET attempts=attempts+1 WHERE purpose=$1 AND email=$2 AND owner=$3 ' +
      'AND expires_at>now() AND attempts<5 RETURNING digest', [purpose,email,owner],
    );
    if (!result.rows.length || typeof code !== 'string' || !/^\d{6}$/.test(code)) return false;
    const expected = codeHash(purpose,email,owner,code);
    if (!timingSafeEqual(Buffer.from(result.rows[0].digest, 'hex'), Buffer.from(expected, 'hex'))) return false;
    await connection.query('DELETE FROM login_codes WHERE purpose=$1 AND email=$2 AND owner=$3', [purpose,email,owner]);
    return true;
  }

  app.get('/api/auth/me', async (request) => {
    const user = await optional(request);
    return { user: user ? publicUser(user) : null, emailEnabled: !!options.emailEnabled,
      chatModeration: !options.beta || !!options.betaChatModeration };
  });
  app.post('/api/auth/register', async (request,reply) => {
    limitAttempt(request);
    const data = body(request), email = emailAddress(data.email), password = passwordInput(data.password);
    requireWebAccount(email);
    const name = typeof data.displayName === 'string' ? data.displayName.trim().slice(0,32) : '';
    if (!name) throw new ApiError(400,'请填写昵称。');
    const digest = await makePasswordDigest(password);
    const session = randomBytes(32).toString('hex');
    const user = await db.transaction(async (tx) => {
      const {rows} = await tx.query<User>(
        "INSERT INTO users (id,email,display_name,role,password_digest) VALUES ($1,$2,$3,'registered',$4) " +
        'ON CONFLICT(email) DO NOTHING RETURNING ' + userColumns,[randomUUID(),email,name,digest],
      );
      if (!rows[0]) throw new ApiError(409,'该账号已存在，请登录或联系管理员。');
      await tx.query("INSERT INTO sessions (digest,user_id,expires_at) VALUES ($1,$2,now()+interval '7 days')",[hash(session),rows[0].id]);
      await audit(tx,rows[0].id,'register_account',rows[0].id,{});
      return rows[0];
    });
    reply.header('Set-Cookie',sessionCookie(session,604800));
    return { user:publicUser(user) };
  });
  app.post('/api/auth/password', async (request,reply) => {
    limitAttempt(request);
    const data = body(request), password = passwordInput(data.password,1);
    const alias = typeof data.email === 'string' && data.email.trim().toLowerCase() === 'admin';
    if (alias) throw new ApiError(401,'邮箱或密码无效。');
    const email = emailAddress(data.email);
    if (email === localAdminEmail) throw new ApiError(401,'邮箱或密码无效。');
    const {rows} = await db.query<User & {password_digest: string | null}>(
      'SELECT ' + userColumns + ',password_digest FROM users WHERE email=$1',[email]);
    const user = rows[0];
    if (!await passwordMatches(password,user?.password_digest)) throw new ApiError(401,'邮箱或密码无效。');
    const session = randomBytes(32).toString('hex');
    const signedIn = await db.query(
      "INSERT INTO sessions (digest,user_id,expires_at) SELECT $1,id,now()+interval '7 days' FROM users " +
      'WHERE id=$2 AND password_digest=$3 FOR SHARE RETURNING digest',[hash(session),user.id,user.password_digest]);
    if (!signedIn.rows.length) throw new ApiError(401,'邮箱或密码无效。');
    reply.header('Set-Cookie',sessionCookie(session,604800));
    return { user:publicUser(user) };
  });
  app.post('/api/auth/password/change', async (request) => {
    const user = await requireUser(request);
    requireWebAccount(user.email);
    limitAttempt(request);
    const data = body(request), password = passwordInput(data.newPassword);
    const digest = await makePasswordDigest(password);
    const activeSession = hash(token(request)!);
    await db.transaction(async (tx) => {
      const {rows} = await tx.query<{password_digest: string | null}>(
        'SELECT password_digest FROM users WHERE id=$1 FOR UPDATE',[user.id]);
      if (rows[0].password_digest && !await passwordMatches(passwordInput(data.currentPassword,1),rows[0].password_digest)) {
        throw new ApiError(403,'当前密码不正确。');
      }
      await tx.query('UPDATE users SET password_digest=$1 WHERE id=$2',[digest,user.id]);
      await tx.query('DELETE FROM sessions WHERE user_id=$1 AND digest<>$2',[user.id,activeSession]);
      await tx.query('DELETE FROM login_invites WHERE email=$1',[user.email]);
      await audit(tx,user.id,'change_password',user.id,{});
    });
    return { updated:true };
  });
  app.post('/api/auth/logout', async (request, reply) => {
    const session = token(request);
    if (session) await db.query('DELETE FROM sessions WHERE digest=$1', [hash(session)]);
    reply.header('Set-Cookie', sessionCookie('', 0));
    return { success: true };
  });
  if (options.beta) return Object.assign(requireUser,{ optional });

  app.post('/api/auth/code', async (request) => {
    requireEmail();
    const email = emailAddress(body(request).email);
    requireWebAccount(email);
    await issue(request,email,'login');
    return { sent: true };
  });
  app.post('/api/auth/confirm', async (request, reply) => {
    requireEmail();
    const data = body(request), email = emailAddress(data.email);
    requireWebAccount(email);
    const session = randomBytes(32).toString('hex');
    const user = await db.transaction(async (connection) => {
      if (!await consume(connection, 'login', email, '', data.code)) return null;
      const name = typeof data.displayName === 'string' ? data.displayName.trim().slice(0, 32) : '';
      const { rows } = await connection.query<User>(
        "INSERT INTO users (id,email,display_name,role) VALUES ($1,$2,$3,'registered') " +
        'ON CONFLICT(email) DO UPDATE SET email=EXCLUDED.email RETURNING ' + userColumns,
        [randomUUID(),email,name || '校园访客'],
      );
      await connection.query("INSERT INTO sessions (digest,user_id,expires_at) VALUES ($1,$2,now()+interval '7 days')",
        [hash(session),rows[0].id]);
      return rows[0];
    });
    if (!user) throw new ApiError(400, '验证码无效或已过期。');
    reply.header('Set-Cookie', sessionCookie(session, 604800));
    return { user: publicUser(user) };
  });
  app.post('/api/auth/invite', async (request, reply) => {
    const invite = body(request).invite;
    if (typeof invite !== 'string' || !/^[a-f0-9]{64}$/.test(invite)) throw new ApiError(400,'邀请码无效或已过期。');
    const session = randomBytes(32).toString('hex');
    const user = await db.transaction(async (connection) => {
      const result = await connection.query<Pick<User,'email' | 'display_name'>>(
        "DELETE FROM login_invites WHERE digest=$1 AND role='registered' AND expires_at>now() RETURNING email,display_name",
        [inviteDigest(options.secret,invite)],
      );
      const grant = result.rows[0];
      if (!grant || grant.email === localAdminEmail) throw new ApiError(400,'邀请码无效或已过期。');
      await connection.query("INSERT INTO users (id,email,display_name,role) VALUES ($1,$2,$3,'registered') ON CONFLICT(email) DO NOTHING",
        [randomUUID(),grant.email,grant.display_name]);
      const {rows} = await connection.query<User>('SELECT ' + userColumns + ' FROM users WHERE email=$1 FOR SHARE',[grant.email]);
      await connection.query("INSERT INTO sessions (digest,user_id,expires_at) VALUES ($1,$2,now()+interval '7 days')",
        [hash(session),rows[0].id]);
      await audit(connection,rows[0].id,'redeem_login_invite',rows[0].id,{});
      return rows[0];
    });
    reply.header('Set-Cookie',sessionCookie(session,604800));
    return { user: publicUser(user) };
  });
  app.post('/api/auth/logout-all', async (request, reply) => {
    const user = await requireUser(request);
    await db.query('DELETE FROM sessions WHERE user_id=$1', [user.id]);
    reply.header('Set-Cookie', sessionCookie('', 0));
    return { success: true };
  });

  async function administrator(request: FastifyRequest) {
    const user = await requireUser(request);
    if (user.role !== 'admin') throw new ApiError(403,'需要管理员权限。');
    return user;
  }

  app.post('/api/admin/invites', async (request) => {
    const actor = await administrator(request), data = body(request), email = emailAddress(data.email);
    const name = typeof data.displayName === 'string' ? data.displayName.trim().slice(0,32) : '';
    return db.transaction(async (tx) => {
      const {invite,id} = await provisionAccount(tx,options.secret,email,name);
      await audit(tx,actor.id,'issue_user_login',id,{});
      return { invite };
    });
  });

  function campusEmail(value: unknown) {
    const email = emailAddress(value);
    if (!domains.has(email.split('@')[1])) throw new ApiError(400, '该校内邮箱域名尚未启用。');
    return email;
  }
  app.post('/api/auth/campus-code', async (request) => {
    requireEmail();
    const user = await requireUser(request);
    await issue(request, campusEmail(body(request).email), 'campus', user.id);
    return { sent: true };
  });
  app.post('/api/auth/campus-confirm', async (request) => {
    requireEmail();
    const user = await requireUser(request), data = body(request), email = campusEmail(data.email);
    const verified = await db.transaction(async (connection) => {
      if (!await consume(connection,'campus',email,user.id,data.code)) return false;
      await connection.query("UPDATE users SET verified_at=now(),verification_method='email',verified_email_key=$1 WHERE id=$2",
        [hash(email),user.id]);
      await audit(connection,user.id,'verify_email',user.id,{});
      return true;
    });
    if (!verified) throw new ApiError(400, '验证码无效或已过期。');
    return { verified: true };
  });
  return Object.assign(requireUser,{ optional });
}
