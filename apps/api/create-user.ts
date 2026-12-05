import { provisionAccount } from './auth.ts';
import { postgres } from './db.ts';

const [, , email, ...name] = process.argv;
if (!email) throw new Error('用法：npm run admin:create-user -- 邮箱 昵称');
const url = process.env.CAMPUS_DATABASE_URL, secret = process.env.CAMPUS_AUTH_SECRET;
if (!url || !secret) throw new Error('请配置与 API 相同的数据库和会话私钥。');
const db = await postgres(url);
try {
  const {invite} = await db.transaction((tx) => provisionAccount(tx,secret,email,name.join(' ')));
  process.stdout.write(invite + '\n');
} finally {
  await db.close();
}
