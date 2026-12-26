import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { unpackTerrain } from '../../apps/web/scene-transfer.mjs';
import { chromium } from 'playwright-core';
import { build } from 'vite';
import { PGlite } from '@electric-sql/pglite';
import { createApp } from '../../apps/api/app.ts';
import { bootstrapAdmin } from '../../apps/api/auth.ts';
import { initialize } from '../../apps/api/db.ts';
import { boxRing, modelScale, volumePolygons } from '../../packages/contracts/architecture.ts';
import { campusEntrances, entrancePosition } from '../../packages/contracts/entrances.ts';
import { canMoveBetween, createWalkable, createWalkElevation, moveHeight } from '../../packages/contracts/navigation.ts';
import { perimeterFenceSegments } from '../../packages/contracts/perimeter.ts';
import { insideRing } from '../../packages/contracts/scene.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const appVersion = JSON.parse(await readFile(join(root,'package.json'),'utf8')).version;
const browserPath = [
  process.env.CAMPUS_CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium', '/usr/bin/google-chrome',
].find((path) => path && existsSync(path));
assert(browserPath, 'Set CAMPUS_CHROME to a Chromium browser executable');

const output = join(root, 'local/qa');
const web = join(root, 'dist/web');
const offlineFile = join(root, 'dist/offline/index.html');
const hostedOfflinePath = '/static-map/index.html';
let webSource = web;
const mime = new Map([['html', 'text/html'], ['json', 'application/json'],
  ['js', 'text/javascript'], ['css', 'text/css'], ['png','image/png'], ['jpg','image/jpeg'], ['jpeg','image/jpeg'], ['webp','image/webp']]);
const server = createServer(async (request, response) => {
  const name = new URL(request.url, 'http://127.0.0.1').pathname;
    if (name !== '/' && name !== hostedOfflinePath && name !== '/scene.json' && name !== '/scene.json.gz' && name !== '/scene-grid.json.gz' && !/^\/assets\/[\w.-]+\.(js|css|png|jpe?g|webp)$/.test(name)) {
    response.writeHead(404).end();
    return;
  }
  const path = name === hostedOfflinePath ? offlineFile : join(webSource, name === '/' ? 'index.html' : name.slice(1));
  try {
    const content = await readFile(path);
    response.writeHead(200, { 'Content-Type': `${mime.get(path.split('.').at(-1))}; charset=utf-8` })
      .end(content);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const online = `http://127.0.0.1:${server.address().port}/`;
const offline = pathToFileURL(offlineFile).href;
let browser;

async function waitForCampus(page) {
  await page.locator('#loading').waitFor({state:'hidden',timeout:90000});
  assert.equal(await page.locator('#load-progress').evaluate(bar=>bar.value),100);
}

async function testBetaStartup(browser) {
  const work = await mkdtemp(join(output,'beta-startup-'));
  const page = await browser.newPage();
  try {
    webSource = work;
    await build({configFile:join(root,'apps/web/vite.config.mjs'),mode:'beta',logLevel:'error',build:{outDir:work}});
    const scene = JSON.parse(await readFile(join(web,'scene.json'),'utf8'));
    let fail = true;
    await page.route('**/api/**', route => {
      if (new URL(route.request().url()).pathname !== '/api/scene') return route.fulfill({json:{user:null}});
      return route.fulfill(fail ? {status:503,body:'unavailable'} : {json:{scene,revision:1}});
    });
    await page.routeWebSocket('**/api/room?**',()=>{});
    await page.goto(online);
    await page.locator('#load-retry').waitFor();
    const notice = page.locator('#beta-dialog');
    assert.equal(await notice.isVisible(),false);
    fail = false;
    await page.locator('#load-retry').click();
    await notice.waitFor({timeout:90000});
    assert.equal(await notice.locator('#beta-version').textContent(),'v'+appVersion);
    assert.equal(await page.locator('#loading').isVisible(),false);
    assert.equal(await page.locator('#load-progress').evaluate(bar=>bar.value),100);
    assert.ok(await page.locator('#map-canvas canvas').isVisible());
    await notice.locator('button').click();
    await notice.waitFor({state:'hidden'});
    console.log('Beta loading, retry and notice passed.');
  } finally {
    webSource = web;
    await page.close();
    if (dirname(work) === output) await rm(work,{recursive:true,force:true});
  }
}

async function testContribution(browser) {
  const work = await mkdtemp(join(output,'contribution-'));
  const engine = new PGlite();
  const db = {
    query: (query, values) => engine.query(query,values),
    transaction: (run) => engine.transaction(run),
    close: () => engine.close(),
  };
  await initialize(db);
  const inbox = new Map();
  const options = {
    origin: new URL(online).origin,
    scene: JSON.parse(await readFile(join(web,'scene.json'),'utf8')),
    photoRoot: join(work,'photos'),
    buildingChecksFile: join(work,'building-checks.json'),
    secret: 'browser-local-test-session-secret',
    campusDomains: ['school.test'],
    secureCookies: false,
    emailEnabled: true,
    async deliver(email,code) { inbox.set(email,code); },
  };
  const app = createApp(db,options);
  let page;
  try {
    process.env.CAMPUS_ENABLE_API = '1';
    webSource = join(work,'web');
    await build({ configFile: join(root,'apps/web/vite.config.mjs'), build: { outDir: webSource } });
    page = await browser.newPage({ viewport: { width: 1200, height: 850 } });
    await page.route('**/api/**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const response = await app.inject({
        method: request.method(),
        url: url.pathname + url.search,
        headers: await request.allHeaders(),
        payload: request.postDataBuffer() ?? undefined,
      });
      await route.fulfill({ status: response.statusCode, headers: response.headers, body: response.body });
    });
    const openMenu = async (id) => {
      if (!(await page.locator(id).isVisible())) await page.locator('#account-status').click();
      await page.locator(id).click();
    };
    const closePanel = () => page.locator('dialog[open]').getByRole('button',{name:'关闭',exact:true}).click();
    await page.goto(online);
    await waitForCampus(page);
    await openMenu('#contribute');
    await page.getByRole('button',{name:'去注册',exact:true}).click();
    assert.equal(await page.locator('[data-password]').isVisible(),false);
    assert.equal(await page.getByText('使用管理员签发的登录码',{exact:true}).isVisible(),false);
    await page.getByRole('button',{name:'去登录',exact:true}).click();
    assert.equal(await page.locator('[data-register]').isVisible(),false);
    await page.getByRole('button',{name:'去注册',exact:true}).click();
    const register = page.locator('[data-register]');
    const initialPassword = 'First-8!';
    const nextPassword = 'NewPass8';
    await register.locator('[name=email]').fill('fixture@example.test');
    await register.locator('[name=displayName]').fill('普通测试账号');
    await register.locator('[name=password]').fill(initialPassword);
    await register.locator('[name=confirm]').fill(initialPassword);
    await register.getByRole('button',{name:'注册并登录'}).click();
    await page.waitForFunction(() => document.getElementById('account-status').textContent === '当前用户：普通测试账号');
    await page.getByText('修改密码',{exact:true}).click();
    const changePassword = page.locator('[data-change-password]');
    await changePassword.locator('[name=currentPassword]').fill(initialPassword);
    await changePassword.locator('[name=newPassword]').fill(nextPassword);
    await changePassword.locator('[name=confirm]').fill(nextPassword);
    await changePassword.getByRole('button',{name:'保存密码'}).click();
    await page.getByText('密码已更新。',{exact:true}).waitFor();
    await page.getByText('申请校内身份核验',{exact:true}).click();
    await page.locator('[data-identity-apply] [name=note]').fill('测试身份申请');
    await page.getByRole('button',{name:'提交核验申请'}).click();
    await page.getByText('申请正在等待核验。',{exact:true}).waitFor();
    await page.getByRole('button',{name:'退出登录',exact:true}).click();
    const passwordLogin = page.locator('[data-password]');
    await passwordLogin.locator('[name=email]').fill('fixture@example.test');
    await passwordLogin.locator('[name=password]').fill(nextPassword);
    await passwordLogin.getByRole('button',{name:'密码登录',exact:true}).click();
    await page.waitForFunction(() => document.getElementById('account-status').textContent === '当前用户：普通测试账号');
    await closePanel();
    assert.equal(await page.locator('#moderate-contributions').isVisible(),false);
    await openMenu('#photo-contribution');
    const photo = page.locator('[data-photo]');
    await photo.waitFor();
    assert.equal(await page.locator('#review-tab').isVisible(), false);
    assert.equal(await page.locator('#travel-admin-tab').isVisible(), false);
    assert.equal(await page.locator('.map-label[data-status]').count(),0);
    const image = await page.evaluate(() => document.createElement('canvas').toDataURL('image/png').split(',')[1]);
    await photo.locator('[name=files]').setInputFiles({ name:'fixture.png',mimeType:'image/png',buffer:Buffer.from(image,'base64') });
    const mark = page.locator('#photo-map-step');
    const canvas = page.locator('#map-canvas canvas');
    await mark.getByText(/选拍摄点/).waitFor();
    assert.equal(await mark.locator('[data-step-reset]').isVisible(),false);
    await canvas.click({position:{x:450,y:330}});
    await mark.getByRole('button',{name:'下一步'}).click();
    await mark.getByText(/选拍摄方向/).waitFor();
    assert.equal(await mark.getByRole('button',{name:'下一步'}).isEnabled(),false);
    await canvas.click({position:{x:500,y:330}});
    await page.locator('.photo-direction').waitFor();
    assert.equal(await page.locator('.photo-direction').evaluate((arrow) => arrow.getBoundingClientRect().height >= 24),true);
    await mark.getByRole('button',{name:'下一步'}).click();
    await mark.getByText(/选照片中的建筑/).waitFor();
    await page.locator('#overview').click();
    const mainLabel = page.locator('.map-label[data-building="b-w286743242"]');
    await mainLabel.click();
    await mark.getByText(/已选 1 项/).waitFor();
    assert.equal(await mainLabel.getAttribute('aria-pressed'),'true');
    const placeSearch = mark.getByRole('searchbox',{name:'搜索照片中的建筑或地标'});
    await placeSearch.fill('体育馆');
    await mark.getByRole('button',{name:'关联 体育馆',exact:true}).click();
    await placeSearch.fill('羽毛球馆');
    await mark.getByRole('button',{name:'关联 羽毛球馆',exact:true}).click();
    await mark.getByText(/已选 3 项/).waitFor();
    await mark.getByRole('button',{name:'移除 3. 羽毛球馆',exact:true}).click();
    await mark.getByRole('button',{name:'移除 2. 体育馆',exact:true}).click();
    await page.locator('#overview').click();
    await mark.getByRole('button',{name:'移除 1. 主楼'}).click();
    await mark.getByText(/已选 0 项/).waitFor();
    assert.equal(await mainLabel.getAttribute('data-photo-marked'),null);
    await mainLabel.click();
    await mark.getByRole('button',{name:'完成标注'}).click();
    await photo.waitFor();
    await photo.locator('[name=description]').fill('立面样例');
    await photo.getByRole('button',{name:'提交照片'}).click();
    await page.getByText('照片已提交，等待审核。',{exact:true}).waitFor();
    await closePanel();
    await openMenu('#my-contributions');
    await page.locator('[data-photos] li').waitFor();
    assert.match(await page.locator('[data-photos]').textContent(), /待审/);
    const firstMark = (await db.query('SELECT metadata FROM photos')).rows[0].metadata;
    assert.deepEqual(firstMark.targetIds,['b-w286743242']);
    assert.ok(Math.abs(firstMark.bearing - 90) < 20);
    await page.getByRole('button',{name:'修改标注'}).click();
    await photo.getByRole('button',{name:'修改地图标注'}).click();
    await mark.getByRole('button',{name:'下一步'}).click();
    await canvas.click({position:{x:450,y:475}});
    await mark.getByRole('button',{name:'下一步'}).click();
    await page.locator('#overview').click();
    await mainLabel.click();
    await mark.getByText(/已选 0 项/).waitFor();
    await mark.getByRole('button',{name:'完成标注'}).click();
    await photo.getByRole('button',{name:'保存标注'}).click();
    await page.waitForFunction(() => document.querySelector('[data-feedback]').textContent.includes('标注已保存'));
    const editedMark = (await db.query('SELECT metadata FROM photos')).rows[0].metadata;
    assert.notEqual(editedMark.bearing,firstMark.bearing);
    assert.deepEqual(editedMark.targetIds,[]);
    await db.query("UPDATE photos SET state='approved'");
    await closePanel();
    await page.locator('#search').fill('主楼');
    await page.locator('#search').press('Enter');
    await page.getByRole('button',{name:'反馈这栋楼的问题'}).click();
    const request = page.locator('[data-request]');
    await request.waitFor();
    assert.equal(await request.locator('[name=target]').inputValue(),'b-w286743242');
    await request.locator('[name=kind]').selectOption('height');
    await request.locator('[name=height]').fill('18');
    await request.locator('[name=levels]').fill('5');
    await request.locator('[name=text]').fill('阶段二测试楼层');
    await request.locator('[data-attachments] summary').click();
    await request.locator('[data-attachment-search]').fill('立面');
    await request.locator('[data-attachment-results]').getByText('立面样例').waitFor();
    await request.locator('[data-attachment-results]').getByRole('button',{name:'选择',exact:true}).click();
    await request.locator('[data-attachment-selected] button').waitFor();
    await request.locator('[data-attachments] summary').click();
    await request.getByRole('button',{name:'提交反馈'}).click();
    await page.getByText(/反馈已提交/).waitFor();
    await request.locator('[name=kind]').selectOption('text');
    await request.locator('[name=text]').fill('立面颜色建议');
    await request.getByRole('button',{name:'提交反馈'}).click();
    await page.getByText(/反馈已提交/).waitFor();
    await closePanel();
    await openMenu('#my-contributions');
    await page.locator('[data-requests] li').filter({hasText:'阶段二测试楼层'}).waitFor();
    assert.match(await page.locator('[data-requests]').textContent(), /待审/);
    assert.equal((await db.query('SELECT * FROM assertions')).rows.length,0);
    options.emailEnabled = false;
    await page.context().clearCookies();
    const invite = await bootstrapAdmin(db,options.secret,'administrator@example.test','试运行管理员');
    await page.reload();
    await waitForCampus(page);
    await openMenu('#contribute');
    await page.getByText('使用管理员签发的登录码',{exact:true}).click();
    await page.locator('[data-invite]').getByLabel('管理员签发的登录码',{exact:true}).fill(invite);
    await page.getByRole('button',{name:'使用登录码登录'}).click();
    await page.waitForFunction(() => document.getElementById('account-status').textContent === '当前用户：试运行管理员');
    await closePanel();
    await openMenu('#manage-people');
    await page.getByText('管理员签发登录码',{exact:true}).click();
    const inviteForm = page.locator('[data-admin-invite]');
    await inviteForm.locator('[name=email]').fill('fixture@example.test');
    await inviteForm.getByRole('button',{name:'签发登录码'}).click();
    await page.locator('[data-admin-code] input').waitFor();
    await page.getByRole('button',{name:'新增审核员'}).click();
    const roleForm = page.locator('[data-admin-role]');
    await roleForm.locator('[name=q]').fill('fixture@example.test');
    await roleForm.getByRole('button',{name:'搜索账号'}).click();
    await page.locator('[data-staff-results]').getByRole('button',{name:'授予审核员权限'}).click();
    const staffRow = page.locator('[data-staff-list] li').filter({hasText:'fixture@example.test'});
    await staffRow.waitFor();
    page.once('dialog',(dialog) => dialog.accept());
    await staffRow.getByRole('button',{name:'移除',exact:true}).click();
    await staffRow.waitFor({state:'hidden'});
    const applicant = page.locator('[data-identity-queue] li').filter({hasText:'测试身份申请'});
    await applicant.getByRole('button',{name:'同意',exact:true}).click();
    await page.getByText('已保存核验结果。',{exact:true}).waitFor();
    await page.getByText('直接授予校内身份',{exact:true}).click();
    const grant = page.locator('[data-find-identity]');
    await grant.locator('[name=q]').fill('普通测试账号');
    await grant.getByRole('button',{name:'搜索账号'}).click();
    await page.locator('[data-identity-results]').getByText(/已确认校内身份/).waitFor();
    await closePanel();
    await openMenu('#moderate-contributions');
    assert.equal(await page.locator('[data-identity-queue]').isVisible(),false);
    const submittedRequest = page.locator('[data-queue-results] li').filter({hasText:'阶段二测试楼层'});
    await submittedRequest.getByLabel('采纳高度（米）').fill('');
    await submittedRequest.getByLabel('采纳层数').fill('6');
    await submittedRequest.getByRole('button',{name:'通过'}).click();
    await submittedRequest.waitFor({state:'hidden'});
    assert.deepEqual((await db.query('SELECT payload FROM assertions')).rows.map(({payload}) => payload.payload),[{height:null,levels:6}]);
    const text = page.locator('[data-text-queue]').getByText(/立面颜色建议/);
    await text.waitFor();
    const exported = page.waitForEvent('download');
    await page.getByRole('button',{name:'导出待处理文字'}).click();
    assert.equal((await exported).suggestedFilename(),'campus-text-requests.json');
    await closePanel();
    // Short visitor tab names can now fit even with both admin tabs.
    const narrow=await page.addStyleTag({content:'#sidebar-tab-row { max-width:165px }'});
    await page.locator('#tabs-right').click();
    await page.waitForFunction(() => document.getElementById('sidebar-tabs').scrollLeft > 0);
    await narrow.evaluate(node=>node.remove());
    await page.locator('#travel-admin-tab').click();
    const places = page.locator('#travel-admin fieldset');
    assert.equal(await places.count(),options.scene.travelPoints.length);
    assert.equal(await page.locator('#travel-admin select').count(),0);
    await places.first().locator('.travel-place-heading').click();
    await places.first().getByRole('button',{name:'在地图上选落点'}).click();
    const mapBounds = await canvas.boundingBox();
    await canvas.click({position:{x:Math.round(mapBounds.width/2),y:Math.round(mapBounds.height/2)}});
    await page.getByText(/落点已选，可微调坐标/).waitFor();
    const east = places.first().getByLabel('向东（米）');
    const tunedEast = Number((Number(await east.inputValue()) + 0.02).toFixed(2));
    await east.fill(String(tunedEast));
    await places.last().locator('.travel-place-heading').click();
    await places.last().getByRole('button',{name:'移除'}).click();
    await page.getByRole('button',{name:'保存配置'}).click();
    await page.getByText('已保存地点及传送落点。',{exact:true}).waitFor();
    const published = (await app.inject({method:'GET',url:'/api/travel'})).json();
    assert.equal(published.revision,1);
    assert.equal(published.points.length,options.scene.travelPoints.length-1);
    assert.equal(published.points[0].arrival[0],tunedEast);
    const draftBuilding = page.locator('.map-label[data-building="b-w286743242"]');
    await places.first().locator('.travel-place-heading').click();
    await places.first().getByRole('button',{name:'移除'}).click();
    await page.getByRole('button',{name:'在地图上添加地点'}).click();
    await page.locator('#overview').click();
    await draftBuilding.click();
    await page.getByText('点选传送后要到达的位置。',{exact:true}).waitFor();
    assert.equal(await places.last().getByLabel('向东（米）').isVisible(),true);
    await page.getByRole('button',{name:'取消地图选择'}).click();
    await page.getByRole('button',{name:'重新载入'}).click();
    await page.getByText('已载入服务器配置。',{exact:true}).waitFor();
    await page.getByRole('button',{name:'在地图上添加地点'}).click();
    await page.locator('#overview').click();
    await page.locator('.map-label[data-landmark="track-field"]').click();
    await page.getByText('点选传送后要到达的位置。',{exact:true}).waitFor();
    assert.equal(await places.last().locator('.travel-place-heading').textContent(),'西运动场');
    await canvas.click({position:{x:Math.round(mapBounds.width/2),y:Math.round(mapBounds.height/2)}});
    await page.getByText(/落点已选，可微调坐标/).waitFor();
    await page.getByRole('button',{name:'保存配置'}).click();
    await page.getByText('已保存地点及传送落点。',{exact:true}).waitFor();
    await page.locator('#guide-tab').click();
    await page.locator('#search').fill('西运动场');
    await page.locator('#place-results').getByRole('button',{name:'传送至西运动场',exact:true}).click();
    await page.getByText('已到达西运动场附近。',{exact:true}).waitFor();
    await page.locator('#search').press('Enter');
    await page.getByRole('button',{name:'反馈这个地标的问题',exact:true}).click();
    const landmarkFeedback = page.locator('[data-request]');
    await landmarkFeedback.getByText('地标 · 西运动场',{exact:true}).waitFor();
    await landmarkFeedback.getByLabel('具体情况').fill('测试地标反馈');
    await landmarkFeedback.getByRole('button',{name:'提交反馈'}).click();
    await page.getByText(/反馈已提交/).waitFor();
    const landmarkRequest = await db.query('SELECT building_id,payload FROM requests WHERE original_text=$1',['测试地标反馈']);
    assert.deepEqual(landmarkRequest.rows,[{building_id:null,payload:{landmarkId:'track-field'}}]);
    await closePanel();
    await page.locator('#review-tab').click();
    assert.equal(await page.locator('#review-landmark-title').textContent(),'西运动场');
    assert.equal(await page.locator('#review-landmark-form [type=text]').count(),0);
    await page.locator('#review-landmark-note').fill('建议更名为测试西运动场');
    await page.locator('#review-landmark-form').getByRole('button',{name:'保存核对',exact:true}).click();
    await page.getByText('地标核对已保存，等待应用到地图。',{exact:true}).waitFor();
    assert.equal(JSON.parse(await readFile(options.buildingChecksFile,'utf8')).landmarks[0].note,'建议更名为测试西运动场');
    await page.locator('#guide-tab').click();
    await page.locator('#search').fill('主楼');
    await page.locator('#search').press('Enter');
    await page.locator('#review-tab').click();
    assert.equal(await page.locator('#review-membership').inputValue(),'campus');
    const sites = page.locator('.demolished-map-marker');
    assert.equal(await sites.count(),0);
    const demolished = page.getByRole('button',{name:'显示已拆除建筑原址',exact:true});
    await demolished.click();
    assert.ok(await sites.count() > 0);
    assert.equal(await page.locator('#labels-state').textContent(),'仅重要建筑');
    await page.getByRole('button',{name:'隐藏已拆除建筑原址',exact:true}).click();
    assert.equal(await sites.count(),0);
    assert.equal(await mainLabel.getAttribute('data-status'),'unsure');
    await page.locator('#review-verdict').selectOption('unsure');
    await page.getByRole('button', { name: '保存核对' }).click();
    await page.waitForFunction(() => document.getElementById('review-summary').textContent.includes('1 条待确认'));
    assert.equal(await mainLabel.getAttribute('data-status'),'unsure');
    await page.locator('#review-undo').click();
    await page.waitForFunction(() => document.getElementById('review-summary').textContent.includes('0 条建筑核对'));
    const sampleReview = {
      reviews: [{ id: 'b-w286743242',verdict: 'keep',note: '构建测试记录' }],
      missing: [{ id: 'fixture-missing',longitude: 122.05,latitude: 37.531,note: '构建测试点' }],
    };
    await page.evaluate((review) => localStorage.setItem('sdwh.campus.local-review.v1',JSON.stringify(review)),sampleReview);
    await page.reload();
    await waitForCampus(page);
    await page.locator('#review-tab').click();
    await page.waitForFunction(() => document.querySelector('#review-summary').textContent.includes('1 条建筑核对'));
    assert.match(await page.locator('#review-summary').textContent(), /1 个缺楼点/);
    const persistedReview = JSON.parse(await readFile(options.buildingChecksFile,'utf8'));
    assert.equal(persistedReview.reviews[0].note,'构建测试记录');
    assert.equal(await page.evaluate(() => localStorage.getItem('sdwh.campus.local-review.v1')),null);
    await page.locator('#review-missing').click();
    await page.locator('#map-canvas canvas').click({ position: { x: 448, y: 415 } });
    const missingForm = page.locator('#review-missing-form');
    await missingForm.getByLabel('名称或备注').fill('测试缺楼');
    await missingForm.getByRole('button',{name:'保存标记'}).click();
    await page.waitForFunction(() => document.getElementById('review-summary').textContent.includes('2 个缺楼点'));
    const marker = page.locator('.missing-map-marker').getByText('测试缺楼',{exact:true});
    await marker.click();
    assert.equal(await missingForm.getByLabel('名称或备注').inputValue(),'测试缺楼');
    await page.locator('#overview').click();
    await mainLabel.click();
    assert.equal(await missingForm.isVisible(),false);
    assert.equal(await page.locator('#review-target').textContent(),'主楼');
    await page.locator('#review-undo').click();
    await page.waitForFunction(() => document.getElementById('review-summary').textContent.includes('1 个缺楼点'));
    await page.locator('#review-missing').click();
    await canvas.click({position:{x:448,y:415}});
    await missingForm.getByLabel('名称或备注').fill('照片关联缺楼');
    await missingForm.getByRole('button',{name:'保存标记'}).click();
    await page.getByText('遗漏建筑已保存。',{exact:true}).waitFor();
    await page.locator('#review-new-landmark').click();
    await canvas.click({position:{x:448,y:415}});
    await missingForm.getByLabel('地标名称').fill('照片关联雕像');
    await missingForm.getByRole('button',{name:'保存地标申请'}).click();
    await page.getByText('新增地标申请已保存。',{exact:true}).waitFor();
    const newChecks = JSON.parse(await readFile(options.buildingChecksFile,'utf8'));
    const missingPlace = newChecks.missing.find(({note}) => note === '照片关联缺楼');
    const pendingLandmark = newChecks.newLandmarks[0];
    assert.equal(pendingLandmark.name,'照片关联雕像');
    assert.equal(newChecks.landmarks[0].id,'track-field');
    await openMenu('#photo-contribution');
    // Put a known WGS84 fix near the lodge into a generated JPEG. No real photo
    // or private metadata is needed to exercise the upload and coordinate round trip.
    const jpeg=Buffer.from(await page.evaluate(()=>document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]),'base64');
    const exif=Buffer.alloc(10+128);
    exif.writeUInt16BE(0xffe1);
    exif.writeUInt16BE(exif.length-2,2);
    exif.write('Exif',4);
    const tiff=exif.subarray(10);
    tiff.write('II');
    tiff.writeUInt16LE(42,2);
    tiff.writeUInt32LE(8,4);
    function tag(at,id,type,count,value) {
      tiff.writeUInt16LE(id,at);
      tiff.writeUInt16LE(type,at+2);
      tiff.writeUInt32LE(count,at+4);
      tiff.writeUInt32LE(value,at+8);
    }
    tiff.writeUInt16LE(1,8);
    tag(10,0x8825,4,1,26);
    tiff.writeUInt16LE(4,26);
    tag(28,1,2,2,78); // N
    tag(40,2,5,3,80);
    tag(52,3,2,2,69); // E
    tag(64,4,5,3,104);
    [37,31,55,122,2,59].forEach((n,i)=>{
      tiff.writeUInt32LE(n,80+i*8);
      tiff.writeUInt32LE(1,84+i*8);
    });
    const buffer=Buffer.concat([jpeg.subarray(0,2),exif,jpeg.subarray(2)]);
    await photo.locator('[name=files]').setInputFiles({name:'staff-fixture.jpg',mimeType:'image/jpeg',buffer});
    await mark.getByText(/选拍摄点/).waitFor();
    const reset=mark.locator('[data-step-reset]');
    await reset.waitFor();
    assert.equal(await reset.isDisabled(),true);
    await mark.locator('[data-step-layer]').click();
    await mark.getByRole('button',{name:'返回模型'}).waitFor();
    await canvas.click({position:{x:450,y:250}});
    await mark.getByText(/相对照片定位.*向北/).waitFor();
    await mark.locator('[data-step-layer]').click();
    assert.equal(await reset.isEnabled(),true);
    await reset.click();
    assert.equal(await reset.isDisabled(),true);
    await mark.getByRole('button',{name:'下一步'}).click();
    await canvas.click({position:{x:500,y:330}});
    await mark.getByRole('button',{name:'下一步'}).click();
    await page.locator('#overview').click();
    await mainLabel.click();
    await page.locator('.map-label[data-landmark="track-field"]').click();
    for (const target of [missingPlace,pendingLandmark]) {
      const label = page.locator(`.map-label[data-pending-place="${target.id}"]`);
      await label.click();
      assert.equal(await label.getAttribute('aria-pressed'),'true');
    }
    await mark.getByText(/已选 4 项/).waitFor();
    await mark.getByRole('button',{name:'移除 4. 照片关联雕像'}).waitFor();
    await page.screenshot({path:join(output,'photo-place-selection.png')});
    await mark.getByRole('button',{name:'完成标注'}).click();
    await photo.getByRole('button',{name:'提交照片'}).click();
    await page.getByText('照片已提交并通过。',{exact:true}).waitFor();
    const staffMarks = (await db.query("SELECT metadata FROM photos WHERE metadata->'placeRefs' @> $1::jsonb",
      [JSON.stringify([{kind:'new-landmark',id:pendingLandmark.id}])])).rows;
    assert.deepEqual(staffMarks[0].metadata.placeRefs.map(({kind}) => kind),['building','landmark','missing-building','new-landmark']);
    assert.ok(Math.abs(staffMarks[0].metadata.position.latitude-(37+31/60+55/3600))<1e-7);
    assert.ok(Math.abs(staffMarks[0].metadata.position.longitude-(122+2/60+59/3600))<1e-7);
    await closePanel();
    assert.equal(await page.locator('#review-import, #review-export').count(),0);
    await page.locator('#review-imagery').setInputFiles([
      { name: 'fixture.png',mimeType: 'image/png',buffer: Buffer.from(image,'base64') },
      { name: 'fixture-bounds.json',mimeType: 'application/json',buffer: Buffer.from(JSON.stringify({
        west: 122.0415,east: 122.067,south: 37.522,north: 37.5395,
      })) },
    ]);
    await page.locator('#imagery-credit').waitFor();
    await page.screenshot({ path: join(output, 'imagery-review.png') });
    await page.locator('#review-layer').click();
    assert.equal(await page.locator('#imagery-credit').isVisible(), false);
    await page.locator('#guide-tab').click();
    await page.locator('#search').fill('主楼');
    await page.locator('#search').press('Enter');
    assert.equal(await page.locator('#imagery-credit').isVisible(), false);
    await db.query("UPDATE photos SET metadata=jsonb_set(metadata,'{targetIds}','[\"b-w286743242\"]'::jsonb)");
    const initial = (await app.inject({ method:'GET',url:'/api/scene' })).json();
    if (!(await page.locator('#scene-review').isVisible())) await page.locator('#account-status').click();
    await page.locator('#scene-review').click();
    const publishDialog = page.getByRole('dialog',{name:'场景审阅与发布'});
    const draftForm = publishDialog.locator('[data-draft]');
    await publishDialog.getByText(/阶段二测试楼层/).waitFor();
    const check = draftForm.locator('[name=checkAt]');
    await draftForm.getByText('构建测试记录',{exact:true}).waitFor();
    await check.check();
    await draftForm.locator('[name=photos]').first().check();
    await draftForm.locator('[name=measure]').selectOption('height');
    await draftForm.locator('[name=value]').fill('24');
    await draftForm.locator('[name=reason]').fill('测试用高度依据');
    await draftForm.getByRole('button',{name:'构建草稿'}).click();
    const preview = publishDialog.getByRole('link',{name:'打开三维草稿'});
    await preview.waitFor();
    await publishDialog.locator('[data-compare]').getByText('构建测试记录',{exact:true}).waitFor();
    await publishDialog.getByRole('img',{name:'平面轮廓对照，左侧为基准，右侧为草稿。'}).scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(output, 'scene-publication-review.png') });
    assert.equal((await app.inject({ method:'GET',url:'/api/scene' })).json().version,initial.version);
    const draftUrl = await preview.getAttribute('href');
    await page.goto(draftUrl);
    await waitForCampus(page);
    await page.getByText('待发布草稿 · 只读预览',{exact:true}).waitFor();
    await page.locator('#place-details').getByText('24 米 · 人工审阅',{exact:true}).waitFor();
    assert.equal(await page.locator('#scene-review').isVisible(),false);
    await page.goto(online);
    await waitForCampus(page);
    await page.locator('#account-status').click();
    await page.locator('#scene-review').click();
    await publishDialog.getByRole('button',{name:'主楼 · 查看草稿'}).click();
    await publishDialog.locator('[data-publish] textarea').fill('测试发布');
    await publishDialog.getByRole('button',{name:'确认发布草稿'}).click();
    await page.waitForFunction(() => document.getElementById('data-caption').textContent.endsWith(' · v1'));
    assert.equal((await app.inject({method:'GET',url:'/api/scene'})).json().scene.buildings
      .find((row) => row.landmark === 'main').height,24);
    await page.locator('#account-status').click();
    await page.locator('#scene-review').click();
    await publishDialog.getByRole('button',{name:'回滚此操作'}).click();
    await publishDialog.locator('[data-publish] textarea').fill('测试回滚');
    await publishDialog.getByRole('button',{name:'确认回滚',exact:true}).click();
    await page.waitForFunction(() => document.getElementById('data-caption').textContent.endsWith(' · v2'));
    assert.equal((await app.inject({method:'GET',url:'/api/scene'})).json().version,initial.version);
    await page.locator('#account-status').click();
    await page.locator('#scene-review').click();
    await draftForm.locator('[name=target]').selectOption('new');
    await draftForm.locator('[name=name]').fill('浏览器缺楼绘制测试');
    await draftForm.getByRole('button',{name:'在地图上绘制轮廓'}).click();
    const ground = page.locator('#map-canvas canvas');
    for (const [x,y] of [[410,330],[460,330],[460,365],[410,365]]) await ground.click({position:{x,y}});
    await page.getByRole('button',{name:'撤销一点'}).click();
    await page.getByText('3 个顶点',{exact:true}).waitFor();
    await page.getByRole('button',{name:'完成轮廓'}).click();
    await draftForm.locator('[name=measure]').selectOption('height');
    await draftForm.locator('[name=value]').fill('6');
    await draftForm.locator('[name=reason]').fill('测试缺楼绘制与撤销');
    await draftForm.getByRole('button',{name:'构建草稿'}).click();
    await preview.waitFor();
    await publishDialog.getByRole('button',{name:'撤销此草稿'}).click();
    await publishDialog.locator('[data-publish] textarea').fill('测试结束，撤销草稿');
    await publishDialog.getByRole('button',{name:'确认撤销草稿'}).click();
    await publishDialog.getByText('草稿已撤销。',{exact:true}).waitFor();
    await page.close();
    console.log('Browser online contribution, invite login, draft preview, publish and rollback passed.');
  } finally {
    webSource = web;
    if (page && !page.isClosed()) await page.close();
    await app.close();
    if (dirname(work) === output) await rm(work,{recursive:true,force:true});
  }
}
try {
  await mkdir(output, { recursive: true });
  browser = await chromium.launch({
    executablePath: browserPath,
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  desktop.on('pageerror', (error) => errors.push(error.message));
  desktop.on('console', message=>{
    if (message.type()==='error' && /shader error|THREE.WebGLProgram/i.test(message.text())) errors.push(message.text());
  });
  // Hold the actual scene request instead of relying on a timing delay.
  await desktop.route('**/scene-grid.json.gz',async route=>{
    try {
      assert.ok(await desktop.locator('#loading').isVisible());
      assert.ok(await desktop.locator('#weather-wet').isDisabled());
      assert.ok(await desktop.locator('#season-winter').isDisabled());
      assert.ok(await desktop.locator('#camera-mode').isDisabled());
    } catch (error) { errors.push(String(error)); }
    await route.continue();
  },{times:1});
  const start = Date.now();
  assert.equal((await desktop.goto(online)).status(), 200);
  await waitForCampus(desktop);
  await desktop.locator('#map-canvas canvas').waitFor();
  const coldStartMs = Date.now() - start;
  const transfers = await desktop.evaluate(() => performance.getEntriesByType('resource').map(r => new URL(r.name).pathname));
  assert.ok(transfers.includes('/scene-grid.json.gz') && !transfers.includes('/scene.json'),
    'The normal web entry point loads the compressed terrain');
  await desktop.locator('#walk-controls').waitFor();
  assert.ok(await desktop.locator('#season-winter').isEnabled());
  await desktop.screenshot({ path: join(output, 'walk.png') });
  assert.equal(await desktop.locator('#review-tab').isVisible(), false);
  assert.equal(await desktop.locator('#minimap').isVisible(), true);
  await desktop.locator('#sidebar-toggle').click();
  assert.equal(await desktop.locator('#sidebar-content').isVisible(), false);
  await desktop.locator('#sidebar-toggle').click();
  const gates=desktop.locator('#place-results details').filter({hasText:'南校门'});
  assert.equal(await gates.locator('.teleport').count(),5);
  const dorms=desktop.locator('.place-group').filter({has:desktop.locator('summary',{hasText:'宿舍楼'})});
  const landmarks=desktop.locator('.place-group').filter({has:desktop.locator('summary',{hasText:'校园地标'})});
  assert.equal(await dorms.locator('.place').count(),23);
  assert.equal(await dorms.locator('.teleport').count(),23);
  assert.equal(await dorms.locator('.place-symbol:not(.landmark-symbol)').count(),23);
  assert.equal(await dorms.locator('.place-arrow').count(),23);
  assert.doesNotMatch(await landmarks.textContent(),/学\d+/);
  const sports=desktop.locator('.place-group').filter({has:desktop.locator('summary',{hasText:'运动场馆'})});
  for(const name of ['东运动场','西运动场','田径场','沙排场','网球场','羽毛球馆'])
    assert.equal(await sports.locator('[aria-label="传送至'+name+'"]').count(),1,name);
  await gates.locator('summary').click();
  assert.ok(!await gates.locator('.teleport').first().isVisible());
  await desktop.locator('#search').fill('校门');
  assert.equal(await desktop.locator('#place-results .place').count(),5);
  await desktop.locator('#place-results').getByText('南校门',{exact:true}).waitFor();
  await desktop.locator('#place-results').getByText('文华苑校门',{exact:true}).waitFor();
  for(const [term,name] of [['大活','大学生活动中心'],['食堂','馨园餐厅'],['取件','快递驿站'],['约球','羽毛球馆'],['自习','东序楼'],['网红自习室','北衡楼']]) {
    await desktop.locator('#search').fill(term);
    await desktop.locator('#place-results').getByText(name,{exact:true}).waitFor();
  }
  await desktop.locator('#services-tab').click();
  const booking='https://whzhcgyy.wh.sdu.edu.cn/';
  await desktop.getByRole('button',{name:'场馆预约二维码',exact:true}).click();
  assert.equal(await desktop.locator('#venue-qr-link').evaluate(a=>a.href),booking);
  assert.ok(await desktop.locator('#venue-qr-dialog img').evaluate(img=>img.naturalWidth>0));
  await desktop.locator('#venue-qr-dialog button').click();
  await desktop.locator('#service-links').getByRole('link',{name:'场馆在线预约',exact:true}).click();
  assert.equal(await desktop.locator('#external-url').textContent(),booking);
  await desktop.locator('#external-dialog').getByText('取消').click();
  assert.equal(await desktop.locator('#building-tab').isVisible(),false);
  assert.equal(await desktop.locator('#service-links a').filter({hasText:'学院官网'}).count(),1);
  await desktop.getByRole('link',{name:'各学院官网'}).click();
  assert.equal(await desktop.locator('#external-url').textContent(),'https://www.wh.sdu.edu.cn/jxyb.htm');
  await desktop.locator('#external-dialog').getByText('取消').click();
  assert.equal(await desktop.locator('#external-dialog').isVisible(),false);
  await desktop.locator('#play-tab').click();
  await desktop.locator('#play-share').click();
  await desktop.locator('#meeting-image').waitFor();
  assert.match(await desktop.locator('#share-hint').innerText(),/二维码无效/);
  assert.equal(await desktop.locator('#share-note').inputValue(),'');
  assert.ok(await desktop.locator('#share-time').isDisabled());
  assert.match(await desktop.locator('#share-time').inputValue(),/^\d{4}-\d\d-\d\dT\d\d:\d\d$/);
  await desktop.locator('#share-use-time').check();
  assert.ok(await desktop.locator('#share-time').isEnabled());
  await desktop.locator('#share-use-time').uncheck();
  await desktop.locator('#share-center').click();
  assert.ok(await desktop.locator('#meeting-image').isVisible());
  await desktop.locator('#share-self').click();
  const initialView=await desktop.locator('#share-url').inputValue();
  assert.equal(new URL(initialView).origin,'http://localhost:'+server.address().port);
  await desktop.locator('#share-pitch').press('ArrowUp');
  assert.notEqual(await desktop.locator('#share-url').inputValue(),initialView);
  await desktop.locator('#share-self').click();
  assert.equal(await desktop.locator('#share-url').inputValue(),initialView);
  await desktop.keyboard.press('Escape');
  assert.equal(await desktop.locator('.operation-guide #campus-map-open').count(),1);
  await desktop.locator('#campus-map-open').click();
  assert.equal(await desktop.locator('#campus-map-dialog #satellite-toggle').count(),0);
  await desktop.locator('#map-dorms').click();
  assert.equal(await desktop.locator('#campus-map-destinations button').count(),23);
  assert.equal(await desktop.locator('#campus-map-destinations button[aria-label="传送至学19"]').innerText(),'19');
  await desktop.locator('#map-common').click();
  await desktop.keyboard.press('Escape');
  await desktop.locator('#satellite-tab').click();
  const requests=()=>desktop.evaluate(()=>performance.getEntriesByType('resource')
    .filter(r=>/\/assets\/.*\.(?:jpg|jpeg|webp|png)$/.test(r.name)).length);
  await desktop.locator('#satellite-load').waitFor();
  assert.equal(await requests(),0);
  await desktop.locator('#satellite-cancel').click();
  assert.equal(await requests(),0);
  await desktop.locator('#satellite-tab').click();
  await desktop.locator('#satellite-load').click();
  await desktop.locator('#map-canvas[data-comparison=satellite]').waitFor();
  assert.equal(await requests(),1);
  await desktop.locator('#zoom-in').click();
  await desktop.locator('#model-toggle').click();
  await desktop.locator('#map-canvas[data-comparison=model]').waitFor();
  assert.equal(await desktop.locator('#camera-mode').isVisible(),false);
  await desktop.locator('#satellite-toggle').click();
  await desktop.locator('#compare-exit').click();
  assert.equal(await desktop.locator('#map-canvas').getAttribute('data-comparison'),null);
  await desktop.locator('#satellite-tab').click();
  await desktop.locator('#map-canvas[data-comparison=satellite]').waitFor();
  assert.equal(await requests(),1);
  await desktop.locator('#play-tab').click();
  for(const game of ['flight','run','quiz','album']) {
    await desktop.locator('#open-'+game).click();
    if(game==='run') assert.doesNotMatch(await desktop.locator('#explore-body').innerText(),/孔子|校训石|南门|图书馆/);
    if(game==='flight') {
      const [a,b]=await desktop.locator('#flight-course-dialog form button').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().toJSON()));
      assert.ok(a.y===b.y && a.right<b.left && a.height>=44 && b.height>=44);
    }
    await desktop.locator('dialog[open]').getByRole('button',{name:'取消'}).click();
  }
  await desktop.locator('#open-quiz').click();
  await desktop.getByRole('button',{name:'开始图寻'}).click();
  await desktop.getByLabel('放大图寻地图').click();
  const guessMap=await desktop.locator('.quiz-plan canvas').boundingBox();
  await desktop.mouse.move(guessMap.x+50,guessMap.y+50);
  await desktop.mouse.down();
  await desktop.mouse.move(guessMap.x+120,guessMap.y+60,{steps:4});
  await desktop.mouse.up();
  const submitGuess=desktop.getByRole('button',{name:'提交答案'});
  const slider=desktop.locator('.quiz-heading input');
  for(let i=0;i<3;i++) {
    assert.ok(await submitGuess.isDisabled() && await slider.isDisabled());
    const map=desktop.locator('.quiz-plan canvas');
    await map.click({position:{x:80,y:90}});
    assert.ok(await submitGuess.isDisabled() && await slider.isEnabled());
    if(i===1) {
      await slider.press('ArrowRight');
      assert.equal(await slider.inputValue(),'1');
    } else {
      await map.click({position:{x:180,y:90}});
      assert.equal(await slider.inputValue(),'90');
      if(!i) {
        await desktop.getByRole('button',{name:'重选机位'}).click();
        assert.ok(await submitGuess.isDisabled());
        await map.click({position:{x:120,y:120}});
        await map.click({position:{x:120,y:50}});
        assert.equal(await slider.inputValue(),'0');
      }
    }
    await submitGuess.click();
    assert.match(await desktop.locator('.quiz-result').innerText(),/机位相差.*米.*方向相差.*°/);
    await desktop.getByRole('button',{name:i<2?'下一题':'查看总分'}).click();
  }
  assert.match(await desktop.locator('#explore-body').innerText(),/今日最佳/);
  await desktop.keyboard.press('Escape');
  await desktop.locator('#open-album').click();
  await desktop.getByRole('button',{name:'打开图鉴'}).click();
  assert.equal(await desktop.locator('.album-card').count(),4);
  assert.doesNotMatch(await desktop.locator('.album-grid').textContent(),/鹅屋|奶蛙|威海大学/);
  await desktop.locator('.album-card').first().click();
  assert.match(await desktop.locator('.album-note').innerText(),/游回来/);
  await desktop.locator('.album-pages').getByText('下一页').click();
  assert.equal(await desktop.locator('.album-card svg').count(),4);
  await desktop.keyboard.press('Escape');
  await desktop.locator('#open-study').click();
  const study=desktop.locator('#study-room');
  await study.getByText('西窗',{exact:true}).click();
  await study.getByText('西 · 261°',{exact:true}).waitFor();
  await desktop.keyboard.press('ArrowRight');
  await study.getByText('西 · 266°',{exact:true}).waitFor();
  assert.ok(await study.locator('canvas').evaluate(c=>c.toDataURL().length>5000));
  await study.getByText('北窗',{exact:true}).click();
  await study.getByText('北 · 354°',{exact:true}).waitFor();
  await desktop.keyboard.press('Escape');
  await desktop.locator('#guide-tab').click();
  await desktop.locator('#search').fill('羽毛球馆');
  await desktop.locator('#search').press('Enter');
  await desktop.locator('#place-details').getByRole('button',{name:'查看馆内球场示意',exact:true}).click();
  const courtPlan = desktop.getByRole('dialog',{name:'羽毛球馆 · 球场示意'});
  await courtPlan.locator('canvas').waitFor();
  await courtPlan.getByRole('button',{name:'关闭'}).click();
  await desktop.locator('#guide-tab').click();

  await desktop.locator('#search').fill('南辰楼');
  await desktop.locator('#search').press('Enter');
  assert.equal(await desktop.locator('#place-details h2').textContent(), '南辰楼');
  assert.match(await desktop.locator('#place-details').textContent(), /人工核对/);
  await desktop.locator('#guide-tab').click();
  assert.equal(await desktop.getByRole('button',{name:'传送至南辰楼'}).count(),0);
  await desktop.locator('#search').fill('风雨操场');
  assert.equal(await desktop.locator('.place').count(),1);
  await desktop.locator('#place-results').getByRole('button',{name:'传送至风雨操场'}).click();
  assert.match(await desktop.locator('#guide-feedback').textContent(), /已到达风雨操场/);
  await desktop.locator('#rotate').click();
  await desktop.locator('#north').click();
  await desktop.locator('#pitch-down').click();
  await desktop.locator('#pitch-up').click();
  await desktop.locator('#zoom-in').click();
  await desktop.locator('#zoom-out').click();
  await desktop.locator('#overview').click();
  await desktop.screenshot({ path: join(output, 'overview.png') });
  await desktop.locator('#about-open').click();
  await desktop.locator('#about-dialog').waitFor();
  assert.ok((await desktop.locator('#about-content').textContent()).trim().length);
  assert.ok((await desktop.locator('#about-version').textContent()).includes('v'+appVersion));
  await desktop.locator('#about-dialog').getByRole('button',{name:'关闭'}).click();
  await desktop.locator('#sidebar-toggle').click();
  await desktop.locator('.map-label[data-building="b-w286743242"]').click();
  assert.equal(await desktop.locator('#sidebar-content').isVisible(),true);
  const mapActions=desktop.locator('#place-details .place-actions');
  assert.equal(await mapActions.getByRole('link',{name:'座位预约'}).getAttribute('href'),'https://libseat.sdu.edu.cn/');
  await desktop.locator('.map-label[data-landmark="confucius-statue"]').dispatchEvent('click');
  await mapActions.getByRole('button',{name:'祭拜孔子'}).click();
  const firstReply=await desktop.locator('#place-details [role=status]').textContent();
  assert.match(firstReply,/孔子|温故|抱佛脚|朽木/);
  await mapActions.getByRole('button',{name:'祭拜孔子'}).click();
  assert.notEqual(await desktop.locator('#place-details [role=status]').textContent(),firstReply);
  await desktop.locator('#guide-tab').click();
  await desktop.locator('#search').fill('主楼');
  await desktop.locator('#search').press('Enter');
  await desktop.screenshot({ path: join(output, 'main-building.png') });
  const entranceDialog = desktop.locator('#place-interaction');
  assert.equal(await desktop.locator('.building-entrances').count(),0);
  await desktop.locator('#map-canvas canvas').focus();
  await desktop.keyboard.press('f');
  await entranceDialog.waitFor();
  assert.equal(await entranceDialog.getByRole('link',{name:'威海图书馆'}).getAttribute('href'),'https://lib.wh.sdu.edu.cn/');
  await desktop.keyboard.press('ArrowDown');
  assert.equal(await entranceDialog.locator('[data-current]').textContent(),'图书馆座位预约');
  await desktop.keyboard.press('ArrowUp');
  assert.equal(await entranceDialog.locator('[data-current]').textContent(),'威海图书馆');
  assert.equal(await desktop.locator('dialog[open]').count(),0);
  await desktop.context().route('https://lib.wh.sdu.edu.cn/',route=>route.fulfill({body:'Library'}));
  await desktop.keyboard.press('Enter');
  assert.equal(await desktop.locator('#external-url').textContent(),'https://lib.wh.sdu.edu.cn/');
  const doorLink=desktop.context().waitForEvent('page');
  await desktop.locator('#external-confirm').click();
  await (await doorLink).close();
  await desktop.keyboard.press('Escape');
  assert.equal(await entranceDialog.isVisible(),false);
  await desktop.getByText('设置',{exact:true}).click();
  await desktop.locator('#toggle-labels').click();
  assert.equal(await desktop.locator('#labels-state').textContent(),'不显示');
  assert.equal(await desktop.locator('#landmarks-state').textContent(),'显示所有地标');
  await desktop.locator('#toggle-labels').click();
  assert.equal(await desktop.locator('#labels-state').textContent(),'显示所有建筑');
  await desktop.locator('#toggle-labels').click();
  assert.equal(await desktop.locator('#labels-state').textContent(),'仅重要建筑');
  await desktop.locator('#toggle-landmarks').click();
  assert.equal(await desktop.locator('#landmarks-state').textContent(),'仅重要地标');
  await desktop.locator('#toggle-landmarks').click();
  assert.equal(await desktop.locator('#landmarks-state').textContent(),'不显示');
  assert.equal(await desktop.locator('#labels-state').textContent(),'仅重要建筑');
  await desktop.locator('#toggle-landmarks').click();
  assert.equal(await desktop.locator('#landmarks-state').textContent(),'显示所有地标');
  await desktop.locator('#run-speed').fill('17');
  assert.equal(await desktop.locator('#run-speed-value').textContent(),'17 米/秒');
  assert.equal(await desktop.locator('#context-state').textContent(), '已开启');
  await desktop.locator('#toggle-context').click();
  assert.equal(await desktop.locator('#toggle-context').getAttribute('aria-pressed'), 'false');
  assert.equal(await desktop.locator('#context-state').textContent(), '已关闭');
  await desktop.locator('#toggle-context').click();
  assert.equal(await desktop.locator('#context-state').textContent(), '已开启');
  await desktop.getByText('设置',{exact:true}).click();
  await desktop.locator('#guide-tab').click();
  await desktop.locator('#search').fill('知行会堂');
  await desktop.locator('#search').press('Enter');
  assert.equal(await desktop.locator('#place-details h2').textContent(),'知行会堂');
  await desktop.locator('#place-details').getByRole('button',{name:'步行导航'}).click();
  assert.match(await desktop.locator('#route-end').innerText(),/知行会堂正门/);
  await desktop.keyboard.press('Escape');
  await desktop.getByRole('button',{name:'查看知行楼'}).click();
  for (const part of ['知行南楼','知行北楼','知行会堂']) {
    assert.equal(await desktop.locator('#place-details').getByRole('button',{name:part,exact:true}).count(),1);
  }
  await desktop.locator('#place-details').getByRole('button',{name:'知行北楼',exact:true}).click();
  const northDetails = desktop.locator('#place-details');
  await northDetails.getByRole('button',{name:'地点分享'}).click();
  assert.equal(await desktop.locator('#share-door option:not([value=custom])').count(),3);
  await desktop.locator('#share-door').selectOption({label:'知行北楼东侧门'});
  await desktop.locator('#meeting-image').waitFor();
  await desktop.locator('#copy-share').click();
  const shared=new URL(await desktop.locator('#share-url').inputValue());
  assert.equal(shared.searchParams.get('landmark'),'zhixing-north');
  assert.ok(shared.searchParams.get('meet'));
  assert.equal(shared.searchParams.get('view').split(',').length,5);
  await desktop.keyboard.press('Escape');
  await northDetails.getByRole('button',{name:'查看知行楼',exact:true}).click();
  await northDetails.getByRole('button',{name:'知行南楼',exact:true}).click();
  await northDetails.getByRole('button',{name:'步行导航'}).click();
  assert.equal(await desktop.locator('#route-end option').count(),2);
  assert.match(await desktop.locator('#route-end').innerText(),/知行南楼北侧偏东侧门/);
  await desktop.keyboard.press('Escape');
  await desktop.locator('#guide-tab').click();
  await desktop.locator('#search').fill('文心湖');
  await desktop.locator('#place-results').getByText('文心湖（西）',{exact:true}).waitFor();
  await desktop.locator('#place-results').getByText('文心湖（东）',{exact:true}).click();
  assert.equal(await desktop.locator('#place-details h2').textContent(),'文心湖（东）');
  assert.match(await desktop.locator('#place-details').textContent(),/水域/);
  await desktop.locator('#header-reset').click();
  await desktop.locator('#chat-toggle').click();
  await desktop.locator('#chat-panel').waitFor();
  await desktop.locator('#action-toggle').click();
  assert.equal(await desktop.locator('#chat-panel').isVisible(),false);
  await desktop.locator('#sit-action').click();
  await desktop.waitForFunction(() => document.querySelector('#sit-action').getAttribute('aria-pressed') === 'true');
  await desktop.locator('#sit-action').click();
  await desktop.waitForFunction(() => document.querySelector('#sit-action').getAttribute('aria-pressed') === 'false');
  await desktop.locator('#action-toggle').click();
  const canvas = desktop.locator('#map-canvas canvas');
  await canvas.focus();
  const beforeWalk = await desktop.screenshot();
  await desktop.keyboard.down('Shift');
  await desktop.keyboard.down('s');
  await desktop.waitForTimeout(350);
  await desktop.keyboard.up('s');
  await desktop.keyboard.up('Shift');
  assert.notDeepEqual(await desktop.screenshot(), beforeWalk, 'Walking should move the camera');
  await desktop.locator('#guide-tab').click();
  await desktop.locator('#search').fill('主楼');
  await desktop.locator('#place-results').getByRole('button',{name:'传送至主楼',exact:true}).click();
  await canvas.focus();
  await desktop.keyboard.down('w');
  await desktop.keyboard.down('a');
  try {
    await desktop.locator('#nearby-entrance').waitFor({timeout:8000});
  } finally {
    await desktop.keyboard.up('a');
    await desktop.keyboard.up('w');
  }
  await desktop.keyboard.press('f');
  await entranceDialog.waitFor();
  await desktop.keyboard.press('f');
  await desktop.locator('#external-dialog').waitFor();
  const libraryLink=desktop.context().waitForEvent('page');
  await desktop.locator('#external-confirm').click();
  await (await libraryLink).close();
  await desktop.keyboard.press('Escape');
  assert.equal(await entranceDialog.isVisible(),false);
  await desktop.locator('#guide-tab').click();
  await desktop.locator('#search').fill('南校门');
  await desktop.locator('#place-results').getByRole('button',{name:'传送至南校门',exact:true}).click();
  await desktop.locator('#nearby-entrance').getByText('与飞行领航员对话').waitFor();
  await canvas.focus();
  await desktop.keyboard.press('f');
  await entranceDialog.waitFor();
  assert.match(await entranceDialog.locator('[data-current]').innerText(),/练习赛道/);
  await desktop.keyboard.press('ArrowDown');
  assert.match(await entranceDialog.locator('[data-current]').innerText(),/第一赛季/);
  await desktop.keyboard.press('f');
  const flightCourse=desktop.getByRole('dialog',{name:'环校园飞行赛'});
  const challengeChoice=flightCourse.getByRole('radio',{name:/环校园/});
  const easyChoice=flightCourse.getByRole('radio',{name:/双湖巡游/});
  assert.equal(await challengeChoice.isChecked(),true);
  await easyChoice.check();
  assert.equal(await flightCourse.locator('#flight-course-stops li').count(),9);
  await challengeChoice.check();
  assert.equal(await flightCourse.locator('#flight-course-stops li').count(),34);
  await flightCourse.getByRole('button',{name:'开始比赛'}).click();
  await desktop.getByText('1 / 34 · 南门内轴线',{exact:true}).waitFor();
  const countdown=desktop.locator('#flight-countdown');
  await countdown.waitFor();
  await desktop.keyboard.press('Space');
  await countdown.waitFor({state:'hidden'});
  await desktop.locator('#drone-trail').click();
  await desktop.getByRole('button',{name:'航迹开',pressed:true}).waitFor();
  const altitude=Number.parseInt(await desktop.locator('#flight-altitude').textContent());
  await desktop.keyboard.down('Space');
  try {
    await desktop.waitForFunction(height=>Number.parseInt(document.getElementById('flight-altitude').textContent)>height+2,altitude);
  } finally { await desktop.keyboard.up('Space'); }
  const raised=Number.parseInt(await desktop.locator('#flight-altitude').textContent());
  await desktop.keyboard.down('Shift');
  try {
    await desktop.waitForFunction(height=>Number.parseInt(document.getElementById('flight-altitude').textContent)<height-2,raised);
  } finally { await desktop.keyboard.up('Shift'); }
  await desktop.locator('#flight-course-exit').click();
  await desktop.locator('#flight-course-hud').waitFor({state:'hidden'});
  assert.equal(await desktop.locator('#camera-mode').inputValue(),'default');

  await desktop.close();
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, offline: true });
  const portable = await mobile.newPage();
  const external = [];
  portable.on('pageerror', (error) => errors.push(error.message));
  portable.on('request', (request) => {
    if (request.url().startsWith('http')) external.push(request.url());
  });
  portable.on('console', message=>{
    if (message.type()==='error' && /shader error|THREE.WebGLProgram/i.test(message.text())) errors.push(message.text());
  });
  await portable.goto(offline);
  await waitForCampus(portable);
  await portable.locator('#touch-joystick').waitFor();
  assert.equal(await portable.locator('#walk-controls').isVisible(),false);
  const touch=await mobile.newCDPSession(portable);
  const heading=()=>portable.locator('#north-needle').evaluate(el=>parseFloat(el.style.transform.slice(7)));
  async function swipe(delta) {
    const start=await heading();
    const point={x:225,y:276};
    for (const [type,touchPoints] of [
      ['touchStart',[point]],['touchMove',[{...point,x:point.x+delta}]],['touchEnd',[]],
    ]) await touch.send('Input.dispatchTouchEvent',{type,touchPoints});
    await portable.waitForFunction(angle=>parseFloat(document.getElementById('north-needle').style.transform.slice(7))!==angle,start);
    return Math.sin((await heading())-start);
  }
  await portable.locator('#camera-mode').selectOption('first-person');
  // Put a label at the gesture origin without depending on which landmarks
  // happen to be visible in the initial camera view.
  await portable.evaluate(()=>{
    const button=document.createElement('button');
    button.className='map-label';
    button.id='gesture-label';
    button.style.cssText='left:225px;top:276px';
    button.textContent='0';
    button.onclick=()=>{button.textContent=String(Number(button.textContent)+1)};
    document.getElementById('map-labels').append(button);
  });
  const gestureLabel=portable.locator('#gesture-label');
  await gestureLabel.tap();
  assert.equal(await gestureLabel.textContent(),'1','a label tap is delivered exactly once');
  assert.ok(await swipe(55)>0,'swiping right looks right in first person');
  assert.equal(await gestureLabel.textContent(),'1','dragging a label does not select it');
  await gestureLabel.evaluate(el=>el.remove());
  assert.ok(await swipe(-55)<0,'swiping left looks left in first person');
  await portable.locator('#camera-mode').selectOption('default');
  assert.ok(await swipe(55)<0,'the overhead map keeps its orbit gesture');
  await swipe(-55);
  await touch.detach();
  assert.equal(await portable.locator('#campus-map-open').evaluate(button=>getComputedStyle(button).userSelect),'none');
  assert.match(await portable.title(), /像素崴砖/);
  const summer = portable.locator('#season-summer');
  const winter = portable.locator('#season-winter');
  const wet = portable.locator('#weather-wet');
  const clear = portable.locator('#weather-clear');
  assert.equal(await clear.getAttribute('aria-pressed'),'true');
  await wet.tap();
  assert.equal(await summer.getAttribute('aria-pressed'),'true');
  for(const [id,label] of [['spring','春'],['autumn','秋'],['summer','夏'],['winter','冬']]) {
    const choice=portable.locator('#season-'+id);
    assert.equal(await choice.textContent(),label);
    await choice.tap();
    assert.equal(await choice.getAttribute('aria-pressed'),'true');
    assert.equal(await portable.locator('.map-season [aria-pressed=true]').count(),1);
    assert.equal(await wet.locator('span').textContent(),id==='winter'?'雪':'雨');
    assert.equal(await wet.getAttribute('aria-pressed'),'true');
  }
  await winter.tap();
  assert.equal(await winter.getAttribute('aria-pressed'),'true');
  await portable.reload();
  await waitForCampus(portable);
  assert.equal(await winter.getAttribute('aria-pressed'),'true');
  assert.equal(await wet.getAttribute('aria-pressed'),'true');
  assert.equal(await wet.locator('span').textContent(),'雪');
  await summer.tap();
  assert.equal(await wet.locator('span').textContent(),'雨');
  await clear.tap();
  assert.equal(await wet.getAttribute('aria-pressed'),'false');
  assert.equal(await summer.getAttribute('aria-pressed'),'true');
  assert.ok(await portable.locator('.operation-bar .credit a[href]').count()>0);
  const offlinePolicy = await portable.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  assert.match(offlinePolicy, /connect-src 'none'/);
  assert.equal(await portable.locator('#review-tab').isVisible(), false);
  await portable.locator('#search').fill('主楼');
  await portable.locator('.place').first().tap();
  assert.equal(await portable.locator('#place-details h2').textContent(), '主楼');
  await portable.locator('#place-details .place-actions').getByRole('link',{name:'座位预约'}).tap();
  assert.ok(await portable.locator('#external-dialog').isVisible());
  assert.equal(await portable.locator('#external-url').textContent(),'https://libseat.sdu.edu.cn/');
  await portable.locator('#external-dialog').getByText('取消').tap();
  await portable.locator('#map-canvas canvas').focus();
  await portable.keyboard.press('f');
  await portable.locator('#place-interaction').waitFor();
  await portable.keyboard.press('f');
  await portable.locator('#external-dialog').waitFor();
  assert.equal(await portable.locator('#external-url').textContent(),'https://lib.wh.sdu.edu.cn/');
  await portable.keyboard.press('Escape');
  await portable.keyboard.press('Escape');
  await portable.locator('#share-view').tap();
  await portable.locator('#meeting-image').waitFor();
  assert.match(await portable.locator('#share-hint').innerText(),/二维码无效/);
  await portable.locator('#share-center').tap();
  const valid=await portable.locator('#share-url').inputValue();
  assert.ok(valid);
  await portable.locator('#share-fit').tap();
  await portable.locator('#share-map').tap({position:{x:5,y:5}});
  assert.equal(await portable.locator('#share-url').inputValue(),valid);
  assert.ok(await portable.locator('#meeting-image').isVisible());
  const cardDownload=portable.waitForEvent('download');
  await portable.locator('#save-meeting').tap();
  assert.match((await cardDownload).suggestedFilename(),/地点卡\.png$/);
  await portable.locator('#share-dialog header button').tap();
  await portable.locator('#campus-map-open').tap();
  await portable.locator('#campus-map-dialog').waitFor();
  const pinCount=await portable.locator('#campus-map-destinations button:visible').count();
  assert.equal(pinCount,await portable.locator('#campus-map-destinations button').count());
  const overlap=await portable.locator('.campus-map-marker:visible,.campus-map-viewport .campus-map-zoom').evaluateAll(nodes=>{
    const rects=nodes.map(n=>n.getBoundingClientRect());
    return rects.some((a,i)=>rects.slice(i+1).some(b=>a.left<b.right && b.left<a.right && a.top<b.bottom && b.top<a.bottom));
  });
  assert.ok(!overlap,'travel markers and zoom buttons have separate tap targets');
  assert.equal(await portable.locator('#campus-map-dialog #model-toggle').count(),0);
  await portable.locator('#map-dorms').tap();
  assert.equal(await portable.locator('.campus-map-marker:visible').count(),23);
  await portable.locator('#campus-map-dialog').getByRole('button',{name:'关闭',exact:true}).tap();
  await portable.locator('#satellite-tab').tap();
  await portable.locator('#satellite-load').tap();
  await portable.locator('#map-canvas[data-comparison=satellite]').waitFor();
  await portable.locator('#compare-exit').tap();
  await portable.locator('#camera-photo-toggle').tap();
  await portable.locator('#camera-photo-panel').waitFor();
  await portable.locator('#photo-people').uncheck();
  await portable.locator('[data-player="local"]').waitFor({state:'hidden'});
  const saved=portable.waitForEvent('download');
  await portable.locator('#take-photo').tap();
  const png=await readFile(await (await saved).path());
  assert.equal(png.subarray(1,4).toString(),'PNG');
  assert.ok(png.length>10000,'Screenshot should contain a rendered scene');
  await portable.locator('#exit-photo-mode').tap();
  await portable.screenshot({ path: join(output, 'mobile-offline.png') });
  assert.deepEqual(external, []);
  const hostedOffline = await browser.newPage();
  const hostedRequests = [];
  const hostedUrl = new URL(hostedOfflinePath, online).href;
  hostedOffline.on('request', (request) => {
    if (request.url().startsWith('http')) hostedRequests.push(request.url());
  });
  hostedOffline.on('pageerror', (error) => errors.push(error.message));
  await hostedOffline.goto(hostedUrl);
  await waitForCampus(hostedOffline);
  await hostedOffline.locator('#map-canvas canvas').waitFor();
  await hostedOffline.locator('#walk-controls').waitFor();
  assert.deepEqual(hostedRequests, [hostedUrl]);
  await hostedOffline.close();
  await mobile.close();
  assert.deepEqual(errors, []);
  await testBetaStartup(browser);
  await testContribution(browser);
  const scene = JSON.parse(await readFile(join(web,'scene.json'),'utf8'));
  const walk = createWalkable(scene);
  const bridge = [[455.6,-568.2],[461.7,-584.5],[465.3,-599.4],[469.7,-616.1]];
  for (let i=1;i<bridge.length;i++) {
    for (let t=0;t<=20;t++) assert.ok(walk(bridge[i-1].map((a,axis) => a+(bridge[i][axis]-a)*t/20)));
  }
  assert.ok([[244,-381],[260,-381],[279,-381],[259.5,-432.5],[268,-437]].every(walk));
  assert.ok([[495.1,-592],[512,-555],[266,-390],[265,-429],[450,-595]].every((point) => !walk(point)));
  for (const x of [-98,-93.74,-88]) {
    for (let y=219;y<247;y+=0.5) assert.ok(walk([x,y]), '闻天楼南侧架空门廊');
  }
  assert.ok(!walk([-99.6,230.2]) && !walk([-90.95,230.2]),'闻天楼实心门柱位于中间踏步两侧');
  assert.ok(!walk([-249.8,-207.2]) && !walk([-241.5,-203.8]) && walk([-245.6,-209.3]),
    '林间两间小屋之间留出步行支路');
  for (const [from,to] of [
    [[-114,-222],[-114,-153]],
    [[-249.9,-391.1],[-228,-391.1]],
    [[-250,-448],[-226,-448]],
    [[149.8,-119.2],[132.9,-96.6]],
    [[373,-207.5],[424,-207.5]],
  ]) {
    for (let t=0;t<=30;t++) assert.ok(walk(from.map((a,i)=>a+(to[i]-a)*t/30)));
  }
  assert.ok(!walk([-145,-204]) && !walk([-154,-143]) && !walk([144,-97]) && !walk([410,-217]));
  const doors = campusEntrances(scene);
  const walkElevation = createWalkElevation(scene);
  assert.ok(canMoveBetween([-93.74,218],[-93.74,248],'walk',0,walk,walkElevation),
    '闻天楼南门廊中线由阶前贯通到内院');
  // Climb both flights, turn on the landing and return across the deck above the lower flight.
  const dormBridge=[[-103,-184.65],[-89.5,-184.65],[-86.9,-184.65],[-80,-184.65],
    [-80,-182.2],[-93.8,-182.2],[-96.9,-184.98],[-114,-184.96]];
  let deckFloor=walkElevation(dormBridge[0]);
  for (let i=1;i<dormBridge.length;i++) {
    deckFloor=moveHeight(dormBridge[i-1],dormBridge[i],'walk',0,walk,walkElevation,deckFloor);
    assert.notEqual(deckFloor,undefined);
  }
  assert.ok(Math.abs(deckFloor-21.33)<.02);
  const underBridge=moveHeight([-114,-192],[-114,-184.96],'walk',0,walk,walkElevation);
  assert.ok(underBridge>13 && deckFloor-underBridge>5);
  for (const id of ['b-w286742039','b-w286742527']) {
    const door = doors.find(e=>e.building.id===id && e.id==='main');
    assert.ok(door && Math.abs(walkElevation(door.approach)-door.base)<.08,
      'Teaching street entrance landing meets its door threshold');
  }
  assert.ok(!walk([184.64,-11.29]),'The front arcade pier blocks walking through it');
  const eastAvenue=scene.roads.find(road=>road.id==='east-sports-avenue');
  const profile=scene.streets.roads[eastAvenue.id];
  assert.equal(eastAvenue.kind,'service');
  assert.equal(profile.width,10.3);
  assert.ok(profile.bluePavers && !scene.streets.coveredRoads.includes(eastAvenue.id));
  for (const [x,y] of [[487,-115],[487.5,-166],[488,-226],[488,-300],[489.5,-418]]) {
    const i=eastAvenue.points.findIndex((p,j)=>j>0 && eastAvenue.points[j-1][1]<=y && y<=p[1]);
    assert.ok(i>0,'One asphalt road runs past the laboratory and the playing fields');
    const [a,b]=eastAvenue.points.slice(i-1,i+1);
    const center=a[0]+(b[0]-a[0])*(y-a[1])/(b[1]-a[1]);
    assert.ok(Math.abs(center-x)<1);
    for (const offset of [-4,0,4]) assert.ok(!scene.streets.surfaces.some(s=>
      insideRing([center+offset,y],s.outline) && s.rise>=.93),'Surface overlays must leave both lanes clear');
  }
  const dormWalk=scene.roads.find(road=>road.id==='osm:way/658166222');
  assert.ok(scene.streets.coveredRoads.includes(dormWalk.id));
  assert.equal(scene.groundDetails.filter(d=>d.kind==='three-color-walk' &&
    JSON.stringify(d.points)===JSON.stringify(dormWalk.points)).length,1);
  assert.ok(canMoveBetween([-116.9,-447.9],[-117.3,-442],'walk',0,walk,walkElevation));
  assert.ok(!walk([-121,-445.02]),'The dorm porch is open between its solid piers');
  assert.ok(canMoveBetween([393.76,-191.72],[436,-191.72],'walk',0,walk,walkElevation),
    'The west colonnade opens into the paved laboratory courtyard');
  for (let y=-210;y<=-177;y+=.5) {
    assert.ok(!canMoveBetween([437,y],[470,y],'walk',0,walk,walkElevation),
      'The east wing closes the back of the courtyard, including both junctions');
  }
  assert.ok(!walk([433,-167]),'The main laboratory block has no public through passage');
  const academy = doors.find(e=>e.landmarkId==='linglong-academy');
  assert.ok(academy?.portal && walk(academy.approach) && !walk([191,-20]) && !walk([180,-26]),
    'Linglong has an exterior entrance and an enclosed auditorium');
  const dorm = scene.buildings.find(b=>b.id==='b-w286742094');
  const soffit = dorm.model.volumes.find(v=>v.soffit && !v.ring && !v.box);
  for (const y of [-391,-448]) for (let x=-250;x<=-226;x+=.5) {
    if (insideRing([x,y],dorm.polygons[0][0])) {
      assert.ok(dorm.base+soffit.bottom*modelScale(dorm)-walkElevation([x,y])>2.35,
        'West dormitory passages have headroom above the actual paving');
    }
  }
  const eastCourt=scene.buildings.find(b=>b.id==='b-w286743100');
  const portalPoint=[-80,274.4];
  assert.ok(eastCourt.model.volumes.some(v=>v.soffit && v.ring && insideRing(portalPoint,v.ring) &&
    eastCourt.base+v.bottom>walkElevation(portalPoint)+2.6),'Wentian east passage has a roof above walking clearance');
  assert.ok(!walk([-83.98,275.65]),'Wentian east colonnade has solid piers');
  assert.ok(canMoveBetween([-97,274.4],[-66.2,274.4],'walk',0,walk,walkElevation),'Upper court connects through the colonnade to Haiyang Road');
  const hallForecourt = [[309,-577],[320,-559],[327,-548]].map(walkElevation);
  const lane = [[420,-612],[420.5,-600],[420,-586],[427,-596],[423,-580]];
  assert.ok(lane.every(p=>walk(p) && Math.abs(walkElevation(p)-walkElevation(lane[0]))<.02),
    'Both facades and the gaps beside the planters share one level plaza');
  const ends = [[417.76,-607.22],[430.77,-606.41]];
  const beds = scene.streets.planters.filter(({at:[x,y]})=>x>418 && x<431 && y>-608 && y<-605)
    .sort((a,b)=>a.at[0]-b.at[0]);
  assert.equal(beds.length,4);
  for (const [i,bed] of beds.entries()) {
    const target=ends[0].map((n,axis)=>n+(ends[1][axis]-n)*(i+.5)/4);
    assert.ok(Math.hypot(bed.at[0]-target[0],bed.at[1]-target[1])<.015 && !walk(bed.at));
    if (i) assert.ok(walk(bed.at.map((n,j)=>(n+beds[i-1].at[j])/2)));
  }
  assert.ok(Math.max(...hallForecourt) - Math.min(...hallForecourt) < .06, 'Zhixing west forecourt is level');
  const southFrontage=[.10,.30,.50,.70,.90,.95].map(t=>walkElevation([329.09+88.67*t,-626.57+18.35*t]));
  assert.ok(Math.max(...southFrontage)-Math.min(...southFrontage)<.18,
    'The southern plaza meets the ground-floor window bays along the length of the hall');
  for (let x=405;x<515;x+=5) {
    const apronHeight=e=>walkElevation([e,-635+(e-405)*.19]);
    assert.ok(Math.abs(apronHeight(x+5)-apronHeight(x))<.2,'The plaza continues gently towards the towers');
  }
  const eastShore = [[306.1,-606],[302.35,-600],[298.7,-592],[299.25,-585.65]];
  const deckFromSteps = [298.68,-580.39], eastLakeDeck = [292.3,-559.35];
  const shoreRoute = [...eastShore,deckFromSteps,[295.5,-570],eastLakeDeck,[301,-559.35],[314,-559.35]];
  for (let i=1;i<shoreRoute.length;i++) {
    assert.ok(canMoveBetween(shoreRoute[i-1],shoreRoute[i],'walk',0,walk,walkElevation),
      'East lake footpath connects to the wood deck and the plaza');
  }
  assert.ok(walkElevation(deckFromSteps) - walkElevation(eastShore.at(-1)) >= .4);
  assert.ok(hallForecourt[0] - walkElevation(eastLakeDeck) >= .4);
  assert.ok(!walk([297.8,-585.65]), 'Shore railing prevents walking into the water');
  const lakePath = id => scene.site.walkways.find(path=>path.id===id).points.map(([x,y])=>[x,y]);
  const upperSouthRoute = [
    [312,-582],[317,-592],[318,-607],
    ...lakePath('east-lake-south-upper'),...lakePath('east-lake-south-gate-link').slice(2),
    [214.8,-640.6],[214.8,-637],
  ];
  const lowerSouthRoute = [
    ...lakePath('east-lake-south-walk'),...lakePath('east-lake-south-lower').slice(1),[226.5,-639.1],
    [222.25,-633.1],[221.25,-625.5],[220.1,-622.2],[216.75,-622.2],
  ];
  for (const route of [upperSouthRoute,lowerSouthRoute,lakePath('east-lake-south-brick-entry')]) {
    for (let i=1;i<route.length;i++) {
      const a=route[i-1], b=route[i];
      assert.ok(canMoveBetween(a,b,'walk',0,walk,walkElevation),`East lake route at ${a} to ${b}`);
      assert.ok(canMoveBetween(b,a,'walk',0,walk,walkElevation),`East lake return route at ${b} to ${a}`);
    }
  }
  assert.ok(walkElevation([322.4,-635]) > walkElevation([313.4,-635])+0.5,
    'The square stepping stones stay above the water-side footpath');
  assert.ok(!walk([267.76,-661]),'The new south shore railing blocks entry toward the lake');
  const eastDeck = scene.site.terraces.find(({id}) => id==='zhixing-lake-terrace');
  const northRail = scene.site.railings.find(({points}) => points[0][0]===232.97 && points[0][1]===-514.09);
  assert.deepEqual(northRail.points.at(-1),eastDeck.outline[6]);
  assert.equal(northRail.floors.at(-1),eastDeck.height);
  for (let i=1;i<northRail.points.length;i++) {
    const a=northRail.points[i-1], b=northRail.points[i];
    for (let n=1;n<12;n++) {
      assert.ok(!insideRing(a.map((v,k)=>v+(b[k]-v)*n/12),eastDeck.outline),
        'The north shore railing stays outside the timber deck');
    }
  }
  const shoreMiddle = [86.5,-668.47];
  const tread = walkElevation(shoreMiddle);
  for (const x of [85.85,87.15]) {
    assert.ok(walk([x,shoreMiddle[1]]) && Math.abs(walkElevation([x,shoreMiddle[1]])-tread)<.01,
      'The stepping stones sit on a level cross-section below the west bank');
  }
  assert.ok(walkElevation([85.21,-668.88])>tread+.85 && !walk([85.33,-668.85]),
    'The retaining wall rises on the land side and blocks walking through its face');
  assert.ok(!walk([87.67,-668.09]),'The lakeside handrail bounds the opposite side of the tread');
  assert.ok(walk([425.27,-596.21]) && !walk([430,-596.21]),
    'The space between the south teaching wing and the tower extends up to the tower west wall');
  assert.ok(canMoveBetween([423.06,-612.2],[425.27,-596.21],'walk',0,walk,walkElevation),
    'The paved passage can be reached from its south mouth');
  const gateExterior = createWalkable(scene,[],true);
  assert.ok(gateExterior([185.8,-665]) && !gateExterior([190.1,-664.8]) && !gateExterior([218.35,-665.4]),
    'Pedestrians can pass beside the narrow west column while the column and guard room are solid');
  const westLakeRoute = [[115.2,-689.73],[113.64,-690.18],[106.75,-690.95],[99.81,-691.73],[96.1,-689.2]];
  for (let i=1;i<westLakeRoute.length;i++) {
    assert.ok(canMoveBetween(westLakeRoute[i-1],westLakeRoute[i],'walk',0,walk,walkElevation),
      'The west lake boardwalk connects both sides of the low shore path');
  }
  assert.ok(walkElevation(westLakeRoute[2]) - walkElevation(westLakeRoute[1]) > .65);
  assert.ok(walkElevation(westLakeRoute[2]) - walkElevation(westLakeRoute[3]) > .65);
  assert.ok(walk([107.77,-690.02]) && walkElevation([107.77,-690.02])===3.64,
    'The surveyed viewing point toward the north shore stands on the timber deck');
  assert.ok(!walk.atHeight([106.59,-689.73],3.64) && !walk.atHeight([106.86,-692.18],3.64),
    'Boardwalk railings keep the player on the deck');
  assert.ok(canMoveBetween([-173,-190.5],[-140,-190.1],'walk',0,walk,walkElevation),
    'The blue paving leads through the dorm podium');
  for (const [outside,inside] of [[[11,-475.8],[-9,-478.5]],[[11,-432.8],[-15,-436.1]]]) {
    assert.ok(canMoveBetween(outside,inside,'walk',0,walk,walkElevation),
      'Both red dorm passages connect the sidewalk to the courtyard');
  }
  for (const [name,points] of [
    ['Lake West Building frontage',[[17,-555],[18,-575],[23,-590],[23.6,-600],[27.8,-618]]],
    ['West Sports Field north sidewalk',[[13,-326],[21,-323.45],[31,-323],[55,-322.1],[146,-310.5]]],
    ['Power station steps',[[34.55,-311.12],[34.7,-308],[35.1,-305.3],[36,-300]]],
    ['Track east gate',[[67.5,86.4],[60.45,86.4],[50.1,86.4],[44.3,86.4],[38,86.4]]],
    ['Academy front door',[[191,-4],academy.approach]],
    ['Academy west outside path',[[162,-7],[162,-34]]],
    ['Academy east outside path',[[216,-6],[216,-35]]],
    ['Electronics entrance',[[136,0],[136,7.4],[136,10.1]]],
    ['Network entrance',[[251,-2],[251,4.6],[251,6.5]]],
    ['Dormitory garden and east bridge',[[-49,-263],[-49.08,-260.94],[-47,-256.5],[-41.8,-252],
      [-39.8,-242],[-41.5,-233],[-45,-226],[-56,-223],[-76,-222],[-96,-224],[-99,-217],
      [-106,-213],[-107,-208],[-111,-216],[-111,-193],[-114,-190],[-115,-180],[-116,-171],[-135,-171]]],
  ]) {
    for (let i=1;i<points.length;i++) {
      assert.ok(canMoveBetween(points[i-1],points[i],'walk',0,walk,walkElevation),
        `${name} stays walkable between ${points[i-1]} and ${points[i]}`);
    }
  }
  for (const point of [[-112.14,-218],[-112.81,-212],[-113.48,-206],[-114.36,-198.04]]) {
    assert.ok(!scene.streets.surfaces.some(({outline}) => insideRing(point,outline)),
      'The asphalt stays continuous between the crossing and the bridge');
  }
  const avenue = scene.roads.find(({id}) => id==='osm:way/107236966').points;
  const nearRoad = scene.fixtures.filter(({kind,at:[x,y]})=>kind==='notice-case' && x>=0 && x<15 && y<-535 && y>-550);
  assert.equal(nearRoad.length,3);
  for (const {at:[x,y]} of nearRoad) {
    const i=avenue.findIndex(([east])=>east>x);
    const [a,b]=[avenue[i-1],avenue[i]];
    const north=a[1]+(b[1]-a[1])*(x-a[0])/(b[0]-a[0]);
    assert.ok(north-y>6.4,'The notice boards stand outside the drive and its sidewalk');
  }
  const titleStone = scene.fixtures.find(({kind,at:[x,y]}) => kind==='granite' && x>320 && x<330 && y>-544 && y<-540);
  assert.ok(titleStone && titleStone.rise > .9, 'The auditorium title stone sits on the plaza paving');
  for (const [west,east] of [
    [[309,-533.65],[380,-533.8]],
    [[309,-585.22],[391,-585.78]],
  ]) {
    assert.ok(canMoveBetween(west,east,'walk',0,walk,walkElevation), 'Both side paths reach the east courtyard');
  }
  for (let x=324;x<=381;x++) for (const y of [-535,-533.7,-532.5]) {
    assert.ok(Math.abs(walkElevation([x,y])-3.16)<.01,'North auditorium passage is level across its width');
  }
  const zhixing = scene.buildings.find(b=>b.id==='b-w228341941');
  for (const point of [[375,-543],[387,-559],[378,-576]]) {
    assert.ok(zhixing.model.volumes.some(v=>!v.bottom && v.top>4 &&
      volumePolygons(zhixing,v).some(([ring])=>insideRing(point,ring))),
      'The oval auditorium has exterior walls at ground level');
  }
  const hallLanding = [348,-559], gallery = [348,-577.5];
  assert.ok(canMoveBetween([320,-559],hallLanding,'walk',0,walk,walkElevation));
  assert.ok(canMoveBetween(hallLanding,gallery,'walk',0,walk,walkElevation));
  assert.ok(walkElevation(gallery) - walkElevation([348,-585.5]) > 2.8, 'The second-floor subject stands above the ramp');
  const withExterior = createWalkable(scene,[],true);
  const gateApproaches = {
    'campus-gate': [[204,-650],[204,-675]],
    'southwest-gate': [[-153,-561.75],[-174,-565.56]],
    'northwest-gate': [[-402,38.68],[-423,37.73]],
    'east-gate': [[625,-253],[643,-253]],
    'wenhuayuan-gate': [[-373.3,-588.8],[-372.5,-604.2]],
  };
  assert.deepEqual(Object.keys(scene.perimeterGates).sort(),Object.keys(gateApproaches).sort());
  for (const [id,[inside,outside]] of Object.entries(gateApproaches)) {
    assert.ok(insideRing(inside,scene.boundary) && !insideRing(outside,scene.boundary),id);
    for (const [from,to] of [[inside,outside],[outside,inside]]) {
      const yaw = Math.atan2(from[0]-to[0],to[1]-from[1]);
      for (const travel of ['walk','car']) {
        assert.ok(canMoveBetween(from,to,travel,yaw,withExterior,walkElevation),id+' '+travel);
      }
    }
  }
  const narrowFrom=[-176.94,289.41], narrowTo=[-174.8,300.27];
  const narrowYaw=Math.atan2(narrowFrom[0]-narrowTo[0],narrowTo[1]-narrowFrom[1]);
  assert.ok(canMoveBetween(narrowFrom,narrowTo,'scooter',narrowYaw,withExterior,walkElevation));
  assert.ok(!canMoveBetween(narrowFrom,narrowTo,'car',narrowYaw,withExterior,walkElevation));
  for (const [inside,outside] of [
    [[494,252],[501,268]],
    [[480,-128],[504,-128]],
    [[-357,40.6],[-357,48.6]],
    [[-149,-555],[-164,-555]],
    [[-149,-575],[-169,-575]],
    [[-220,-522],[-220,-534]],
    [[-244,-523],[-244,-535]],
  ]) {
    const route = inside.join(',')+' to '+outside.join(',');
    assert.ok(insideRing(inside,scene.boundary) && !insideRing(outside,scene.boundary),route);
    assert.ok([inside,outside].every(withExterior),'Both ends are walkable: '+route);
    for (const [from,to] of [[inside,outside],[outside,inside]]) {
      assert.ok(!canMoveBetween(from,to,'walk',0,withExterior,walkElevation),'The boundary blocks crossing');
      assert.ok(!canMoveBetween(from,to,'car',0,withExterior,walkElevation),'Vehicles cannot cross the boundary');
    }
  }
  const distance = (a,b) => Math.hypot(b[0]-a[0],b[1]-a[1]);
  const boundaryLength = scene.boundary.slice(1).reduce((sum,b,i)=>sum+distance(scene.boundary[i],b),0);
  const fenceLength = perimeterFenceSegments(scene).reduce((sum,[a,b])=>sum+distance(a,b),0);
  const openings = Object.values(scene.perimeterGates).reduce((sum,width)=>sum+(Array.isArray(width)?width[0]+width[1]:width),0);
  const byGate = perimeterFenceSegments(scene).filter(([a,b]) =>
    Math.min(a[1],b[1]) < -660 && Math.max(a[1],b[1]) > -669);
  assert.ok(byGate.length && byGate.every(([a,b]) =>
    Math.max(a[0],b[0]) <= 187.2 || Math.min(a[0],b[0]) >= 223.85),
    'The perimeter stops on the outside of the west column and east guardhouse');
  const approachArms = scene.roads.filter(r=>['osm:way/287830586','osm:way/287830587'].includes(r.id));
  const stones = scene.fixtures.filter(f=>f.kind==='stone-bollard' && f.at[1]<-670 && f.at[0]>170 && f.at[0]<242);
  assert.equal(approachArms.length,2);
  assert.ok(stones.filter(f=>f.at[0]<204).length>=4 && stones.filter(f=>f.at[0]>204).length>=4);
  for (const {at:[x,y],width} of stones) for (const arm of approachArms) {
    for (let i=1;i<arm.points.length;i++) {
      const [ax,ay]=arm.points[i-1], [bx,by]=arm.points[i];
      const dx=bx-ax,dy=by-ay;
      const t=Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy)));
      assert.ok(Math.hypot(x-ax-t*dx,y-ay-t*dy)>6.5+width/2,'Every stone clears the gate asphalt');
    }
  }
  assert.ok(Math.abs(boundaryLength-fenceLength-openings)<.01,'Only the five planned openings interrupt the fence');
  for (const {points} of scene.site.stonePaths) {
    let priorHeight = walkElevation(points[0]);
    for (let index=1;index<points.length;index++) {
      const [from,to] = [points[index-1],points[index]];
      const steps = Math.ceil(Math.hypot(to[0]-from[0],to[1]-from[1])/.5);
      for (let step=0;step<=steps;step++) {
        const point = from.map((value,axis)=>value+(to[axis]-value)*step/steps);
        const height = walkElevation(point);
        assert.ok(walk(point) && Math.abs(height-priorHeight)<.95,'Shore paths remain walkable at ' + point);
        priorHeight = height;
      }
    }
  }
  for (const id of ['west-lake-north-walk','east-lake-north-walk']) {
    const path=lakePath(id);
    assert.ok(scene.site.stonePaths.some(({points})=>JSON.stringify(points)===JSON.stringify(path)));
    for (const points of [path,path.slice().reverse()]) {
      for (let i=1;i<points.length;i++) {
        assert.ok(canMoveBetween(points[i-1],points[i],'walk',0,walk,walkElevation),id+' must connect its two shores');
      }
    }
  }
  assert.ok(canMoveBetween([296.09,-538],[296.09,-537.4],'walk',0,walk,walkElevation) &&
    canMoveBetween([296.09,-537.4],[295.34,-536.52],'walk',0,walk,walkElevation),
    'The east lake north path meets the timber deck across the walking width');
  const diningDoors=doors.filter(d=>d.building.id==='b-w221407446');
  const centralDoor=diningDoors.find(d=>d.id==='innovation-east');
  const forecourt=entrancePosition(centralDoor,0,15);
  for (let depth=1.8;depth<=15;depth+=.5) {
    assert.ok(Math.abs(walkElevation(entrancePosition(centralDoor,0,depth))-centralDoor.base)<.2,
      'The entire central approach to the innovation entrance is level');
  }
  assert.ok(canMoveBetween(forecourt,centralDoor.approach,'walk',0,walk,walkElevation));
  for (const id of ['main-east','dining-north']) {
    const door=diningDoors.find(d=>d.id===id);
    const stairs=scene.site.stairs.find(s=>s.top===door.base && distance(s.upper,door.approach)<5);
    assert.ok(stairs && stairs.top-centralDoor.base>3);
    assert.ok(canMoveBetween(stairs.lower,stairs.upper,'walk',0,walk,walkElevation));
    assert.ok(canMoveBetween(stairs.upper,door.approach,'walk',0,walk,walkElevation));
  }
  for (const name of ['学5','学6','学7','学9','学14']) {
    const building=scene.buildings.find(b=>b.name===name);
    const room=building.model.volumes.reduce((a,b)=>a.top>b.top?a:b);
    assert.ok(room.top-room.bottom>2.5 && room.top-room.bottom<3.5);
    assert.ok(room.ring.every(p=>insideRing(p,building.polygons[0][0])),name+' rooftop room must stay inside the junction');
  }
  const gymDoor = doors.find(entry => entry.building.id === 'b-local-gymnasium' && entry.id === 'main');
  for(let lateral=-gymDoor.width/2;lateral<=gymDoor.width/2;lateral+=.4) {
    const approach=entrancePosition(gymDoor,lateral,1.4);
    assert.ok(walk(approach),'The wooden seats leave the south gym entrance clear across its full width');
  }
  const badmintonDoor = doors.find(entry => entry.building.id === 'b-local-badminton-hall' && entry.id === 'badminton');
  for (const door of [gymDoor,badmintonDoor]) {
    assert.ok(door?.recess && walk(door.approach));
    assert.equal(walkElevation(door.approach),door.base);
  }
  const poolDoor = doors.find(entry => entry.building.id === badmintonDoor.building.id && entry.id === 'pool');
  assert.ok(Math.abs(poolDoor.point[1] - badmintonDoor.point[1]) < .5 && poolDoor.point[0] < badmintonDoor.point[0]);
  for (const door of [poolDoor,badmintonDoor]) {
    for (const point of [door.approach,entrancePosition(door,0,-.85)]) {
      assert.ok(Math.abs(walkElevation(point) - door.base) < .2,'Both entrances retain their own floor height');
    }
  }
  const roofRoute = [[-113.5,64.5],[-113.5,badmintonDoor.point[1]],badmintonDoor.approach];
  for (const [i,to] of roofRoute.slice(1).entries()) {
    assert.ok(canMoveBetween(roofRoute[i],to,'walk',0,walk,walkElevation),'The high platform connects to the upper hall entrance');
  }
  const westCourts = scene.sportsGrounds.filter(({id,kind}) => id.startsWith('west-') && kind !== 'surface');
  for (const {id,plan:[x,y,width,length,bearing]} of westCourts) {
    const clearance = boxRing([x,y,width+2,length+2,bearing]);
    for (const {points} of scene.site.railings.filter(({courtScreen}) => courtScreen)) {
      for (const [i,to] of points.slice(1).entries()) {
        const from = points[i];
        const samples = Math.ceil(distance(from,to)/.4);
        for (let j=0;j<=samples;j++) {
          const point = from.map((value,axis)=>value+(to[axis]-value)*j/samples);
          assert.ok(!insideRing(point,clearance),id+' has room between the court line and fence');
        }
      }
    }
  }
  for (const id of ['west-courts-northwest-entrance','west-courts-south-entrance','west-courts-tennis-entrance']) {
    const {points} = scene.roads.find(road => road.id === id);
    for (const [i,to] of points.slice(1).entries()) {
      assert.ok(canMoveBetween(points[i],to,'walk',0,walk,walkElevation),id+' remains open');
    }
  }
  const trackLanding = [-68,11], poolLanding = [-68,3.5], stairFoot = [-68,-5];
  const courtExit = [trackLanding,poolLanding,[-68,-1],stairFoot,[-68,-8],[-67,-12],[-66,-19],[-58,-23],[-48,-39],
    [-33,-50],[-22,-62],[-21,-75],[-21,-91]];
  for (const [i,to] of courtExit.slice(1).entries()) {
    assert.ok(canMoveBetween(courtExit[i],to,'walk',0,walk,walkElevation),'Court gates and southern steps connect');
  }
  assert.ok(walkElevation(trackLanding)-walkElevation(poolLanding)>2);
  assert.ok(walkElevation(poolLanding)-walkElevation(stairFoot)>2);
  assert.ok(walkElevation(courtExit.at(-3))-walkElevation(courtExit.at(-1))>1);
  const lakeGalleryDoor = doors.find(door=>door.building.id==='b-w286743148' && door.id==='east-gallery');
  assert.ok(lakeGalleryDoor && Math.abs(walkElevation(lakeGalleryDoor.approach)-lakeGalleryDoor.base)<.25,'Lake gallery entry meets its landing');
  const expected = {
    'b-w228341736':['main','northwest'],
    'b-w228341941':['main','north-back','north-east','south-west','south-north','auditorium'],
    'b-w286743112':['main','court'],
    'b-w970258574':['main','north','west'],
    'b-w970258575':['main','north'],
    'b-w970258576':['main'],
    'b-w286755081':['main'],
    'b-w286743100':['main'],
    'b-w286742457':['hotel','research'],
    'b-local-badminton-hall':['pool','badminton'],
    'b-local-materials-lab':['main'],
    'b-w286743099':['main'],
    'b-w286742446':['north-forecourt'],
    'b-w286742704':['north-wing','student-community'],
    'b-w221407448':['south-court'],
    'b-w286743132':['main'],
    'b-w286743242':['main','west-ring','academy'],
    'b-w286743148':['north','west'],
    'b-w424023183':['west'],
    'b-local-art-building':['main'],
  };
  for(const [building,ids] of Object.entries(expected)) for(const id of ids) {
    const door = doors.find((entry) => entry.building.id === building && entry.id === id);
    assert.ok(door?.recess && door.portal && walk(door.approach),
      building + ' ' + id + ' should have a recessed entrance hall and reachable approach');
    assert.ok(door.portal.doorWidth < door.width && door.portal.doorHeight < door.height);
  }
  assert.ok(doors.some(({id,landmarkId}) => id === 'auditorium' && landmarkId === 'zhixing-hall'));
  assert.ok(!doors.some(({building}) => building.id === 'b-w424022835' || building.id === 'b-local-waste-station'));
  const packedScene = await readFile(join(web, 'scene.json.gz'));
  assert.deepEqual(gunzipSync(packedScene),await readFile(join(web,'scene.json')));
  const compactScene = await readFile(join(web,'scene-grid.json.gz'));
  assert.deepEqual(unpackTerrain(JSON.parse(gunzipSync(compactScene))),scene);
  const sceneGzipBytes = compactScene.length;
  if (sceneGzipBytes > 512 * 1024) console.warn(`Compressed scene is ${(sceneGzipBytes / 1024).toFixed(1)} KiB. Check mobile startup performance.`);
  console.log(JSON.stringify({ browser: browser.version(), coldStartMs, sceneGzipBytes, offlineNetworkRequests: external.length }));
  console.log('Desktop, local review, and mobile offline smoke checks passed.');
} finally {
  await browser?.close();
  server.close();
}
