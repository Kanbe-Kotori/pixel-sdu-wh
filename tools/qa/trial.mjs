import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { createServer } from 'vite';
import { createApp } from '../../apps/api/app.ts';
import { bootstrapAdmin, seedLocalTestAdmin } from '../../apps/api/auth.ts';
import { initialize } from '../../apps/api/db.ts';
import { lockLocalWorkspace } from '../local-workspace-lock.mjs';

const root = fileURLToPath(new URL('../../',import.meta.url));
const args = process.argv.slice(2);
const workstation = args.includes('local-admin');
const persistent = workstation || args.includes('persistent');
const localTestAdmin = workstation || args.includes('test-admin');
const localTestPassword = localTestAdmin ? process.env.CAMPUS_LOCAL_TEST_ADMIN_PASSWORD : undefined;
delete process.env.CAMPUS_LOCAL_TEST_ADMIN_PASSWORD;
if (args.includes('test-admin') && persistent) throw new Error('长期本机测试请使用 dev:local。');
if (localTestAdmin && !workstation && !localTestPassword) throw new Error('请在本机设置 CAMPUS_LOCAL_TEST_ADMIN_PASSWORD。');
const port = Number(args.find((arg) => !['persistent','test-admin','local-admin'].includes(arg)) ?? (workstation ? 5178 : 5176));
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('请指定有效的本机端口。');
const origin = `http://127.0.0.1:${port}`;
const trialRoot = join(root,'local','trial');
await mkdir(trialRoot,{ recursive:true });
const work = persistent ? join(root,'local',workstation ? 'workstation' : 'contributions') : await mkdtemp(join(trialRoot,'run-'));
await mkdir(work,{recursive:true});
const unlock = persistent ? lockLocalWorkspace(work) : undefined;
execFileSync('python',[join(root,'tools','geo','compile_scene.py'),'--output',work],{ cwd:root });

let secret = randomBytes(32).toString('hex');
if (persistent) {
  const key = join(work,'session-secret');
  try { await writeFile(key,secret,{flag:'wx'}); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  secret = await readFile(key,'utf8');
}
const engine = new PGlite(persistent ? join(work,'database') : undefined);
const db = {
  query: (query,values) => engine.query(query,values),
  transaction: (run) => engine.transaction(run),
  close: () => engine.close(),
};
let web, app;
try {
  await initialize(db);
  const invite = localTestAdmin ? await seedLocalTestAdmin(db,secret,localTestPassword)
    : await bootstrapAdmin(db,secret,'admin@example.test','试运行管理员');
  app = createApp(db,{
    origin, secret, secureCookies:false, emailEnabled:false, campusDomains:[],localTestAdmin,
    scene: JSON.parse(await readFile(join(work,'scene.json'),'utf8')),
    photoRoot: join(work,'photos'),
    buildingChecksFile: join(work,'building-checks.json'),
    localImageryRoot: join(root,'local','reference','imagery'),
    async deliver() { throw new Error('Email verification is disabled in local trial'); },
  });
  await app.listen({ host:'127.0.0.1',port:0 });
  process.env.CAMPUS_ENABLE_API = '1';
  process.env.CAMPUS_API_PORT = String(app.server.address().port);
  web = await createServer({ configFile: join(root,'apps','web','vite.config.mjs'),
    server:{ host:'127.0.0.1',port,strictPort:true } });
  await web.listen();
  console.log(`测试地址 ${origin}/`);
  if (persistent) console.log(`账号、投稿和照片保存在 local/${workstation ? 'workstation' : 'contributions'}。`);
  if (localTestAdmin) console.log('本机测试管理员 admin，可用本机设置的密码登录。');
  if (invite) console.log(`管理员一次性登录码 ${invite}（15 分钟内有效）`);
  console.log('Ctrl+C 结束此次测试。');
  await new Promise((resolve) => {
    process.once('SIGINT', resolve);
    process.once('SIGTERM', resolve);
  });
} finally {
  await web?.close();
  if (app) await app.close();
  else await db.close();
  unlock?.();
}
