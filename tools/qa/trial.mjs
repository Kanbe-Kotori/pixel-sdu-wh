import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { createApp } from '../../apps/api/app.ts';
import { bootstrapAdmin, initializeStaff, startLocalAdminSession } from '../../apps/api/auth.ts';
import { initialize } from '../../apps/api/db.ts';
import { syncWorkstationScene } from '../../apps/api/publications.ts';
import { lockLocalWorkspace } from '../local-workspace-lock.mjs';

const root = fileURLToPath(new URL('../../',import.meta.url));
const args = process.argv.slice(2);
const workstation = args.includes('local-admin');
const persistent = workstation || args.includes('persistent');
const commandAdmin = workstation || args.includes('test-admin');
if (args.includes('test-admin') && persistent) throw new Error('长期本机测试请使用 dev:local。');
const executablePath = commandAdmin ? [
  process.env.CAMPUS_CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
].find((path) => path && existsSync(path)) : undefined;
if (commandAdmin && !executablePath) throw new Error('请安装 Chrome 或 Edge，或用 CAMPUS_CHROME 指定 Chromium 浏览器路径。');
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
let web, app, browser;
try {
  await initialize(db);
  const staffCount = await initializeStaff(db,process.env.CAMPUS_STAFF_ACCOUNTS);
  const session = commandAdmin ? await startLocalAdminSession(db,secret) : null;
  const invite = commandAdmin || staffCount ? null : await bootstrapAdmin(db,secret,'admin@example.test','试运行管理员');
  const scene = JSON.parse(await readFile(join(work,'scene.json'),'utf8'));
  app = createApp(db,{
    origin, secret, secureCookies:false, emailEnabled:false, campusDomains:[],allowLocalAdminSession:commandAdmin,
    scene,
    photoRoot: join(work,'photos'),
    buildingChecksFile: join(work,'building-checks.json'),
    localImageryRoot: join(root,'local','reference','imagery'),
    async deliver() { throw new Error('Email verification is disabled in local trial'); },
  });
  if (workstation && session) {
    await app.ready();
    const {status,revision} = await syncWorkstationScene(db,scene,session.userId);
    if (status === 'updated') console.log(`已同步项目地图（第 ${revision} 版）。`);
  }
  await app.listen({ host:'127.0.0.1',port:0 });
  process.env.CAMPUS_ENABLE_API = '1';
  process.env.CAMPUS_API_PORT = String(app.server.address().port);
  web = await createServer({ configFile: join(root,'apps','web','vite.config.mjs'),
    server:{ host:'127.0.0.1',port,strictPort:true } });
  await web.listen();
  if (session) {
    browser = await chromium.launch({executablePath,headless:false});
    const page = await browser.newPage({viewport:null});
    await page.context().addCookies([{name:session.name,value:session.value,url:origin+'/',httpOnly:true,sameSite:'Lax'}]);
    await page.goto(origin+'/',{waitUntil:'domcontentloaded'});
    const state = await (await page.request.get(origin+'/api/auth/me')).json();
    if (state.user?.role !== 'admin' || !state.user.commandOnly) throw new Error('无法在本机浏览器启动管理员会话。');
    await page.locator('#review-tab').waitFor({state:'visible'});
  }
  console.log(`测试地址 ${origin}/`);
  if (persistent) console.log(`账号、投稿和照片保存在 local/${workstation ? 'workstation' : 'contributions'}。`);
  if (commandAdmin) console.log('已在独立浏览器窗口打开本机管理员 admin。');
  if (invite) console.log(`管理员一次性登录码 ${invite}（15 分钟内有效）`);
  console.log('Ctrl+C 结束此次测试。');
  await new Promise((resolve) => {
    process.once('SIGINT', resolve);
    process.once('SIGTERM', resolve);
  });
} finally {
  await browser?.close();
  await web?.close();
  if (app) await app.close();
  else await db.close();
  unlock?.();
}
