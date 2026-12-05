import { bootstrapAdmin } from './auth.ts';
import { postgres } from './db.ts';

const [, , email, ...name] = process.argv;
if (!email) throw new Error('用法：npm run dev:admin -- 邮箱 昵称');
const databaseUrl = process.env.CAMPUS_DATABASE_URL, secret = process.env.CAMPUS_AUTH_SECRET;
if (!databaseUrl || !secret || secret.length < 32) throw new Error('请配置与 API 相同的数据库和会话私钥。');
const db = await postgres(databaseUrl);
try {
  process.stdout.write(await bootstrapAdmin(db,secret,email,name.join(' ')) + '\n');
} finally {
  await db.close();
}
