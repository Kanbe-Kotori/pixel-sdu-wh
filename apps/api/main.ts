import { access, mkdir, readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import nodemailer from 'nodemailer';
import type { CampusScene } from '../../packages/contracts/scene.ts';
import { createApp } from './app.ts';
import { initializeStaff } from './auth.ts';
import { pgliteDatabase, postgres } from './db.ts';

function setting(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(name + ' is required');
  return value;
}

const beta = process.argv.includes('--beta');
const origin = new URL(setting('CAMPUS_ORIGIN')).origin;
const secret = beta ? randomBytes(32).toString('hex') : setting('CAMPUS_AUTH_SECRET');
const emailEnabled = !beta && process.env.CAMPUS_ENABLE_EMAIL === '1';
const sender = emailEnabled ? setting('CAMPUS_MAIL_FROM') : undefined;
const smtp = emailEnabled ? nodemailer.createTransport(setting('CAMPUS_SMTP_URL')) : undefined;
const webRoot = process.argv.includes('--serve-web') ? fileURLToPath(new URL('../../dist/server/',import.meta.url)) : undefined;
if (webRoot) {
  await access(join(webRoot,'index.html')).catch(() => { throw new Error('找不到服务端网页，请先运行 npm run build:server。'); });
}
const scene: CampusScene = JSON.parse(await readFile(new URL('../../data/generated/scene.json', import.meta.url), 'utf8'));
const betaDatabase = beta ? resolve(process.env.CAMPUS_BETA_DATABASE_PATH ||
  fileURLToPath(new URL('../../local/workstation/database/',import.meta.url))) : undefined;
if (betaDatabase) await mkdir(dirname(betaDatabase),{recursive:true});
const db = betaDatabase ? await pgliteDatabase(betaDatabase) : await postgres(setting('CAMPUS_DATABASE_URL'));
const staffCount = await initializeStaff(db,process.env.CAMPUS_STAFF_ACCOUNTS).catch(async (error) => {
  await db.close();
  throw error;
});
const app = createApp(db, {
  origin,
  secret,
  secureCookies: origin.startsWith('https:'),
  emailEnabled,
  campusDomains: (process.env.CAMPUS_EMAIL_DOMAINS ?? '').split(',').filter(Boolean),
  scene,
  webRoot,
  beta,
  betaChatModeration: staffCount > 0,
  behindProxy: process.env.CAMPUS_TRUST_PROXY === '1',
  photoRoot: process.env.CAMPUS_PHOTO_PATH ?? fileURLToPath(new URL('../../local/private/photos/', import.meta.url)),
  buildingChecksFile: process.env.CAMPUS_BUILDING_CHECKS_PATH ??
    fileURLToPath(new URL('../../local/private/building-checks.json', import.meta.url)),
  async deliver(to, code, purpose) {
    if (!smtp) throw new Error('Email verification is paused');
    await smtp.sendMail({
      from: sender, to,
      subject: purpose === 'campus' ? '像素崴砖 · 校内身份验证' : '像素崴砖 · 登录验证',
      text: '验证码：' + code + '。有效期 10 分钟。',
    });
  },
});
try {
  const address = await app.listen({ host: process.env.CAMPUS_API_HOST || '127.0.0.1', port: Number(process.env.CAMPUS_API_PORT ?? 4174) });
  process.stdout.write('Campus server listening at ' + address + '\n');
  for (const signal of ['SIGINT','SIGTERM'] as const) process.once(signal,() => { void app.close(); });
} catch (error) {
  await app.close();
  throw error;
}
