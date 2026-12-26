import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { resolve, join } from 'node:path';
import { chromium } from 'playwright-core';
import { PGlite } from '@electric-sql/pglite';
import { createApp } from '../../apps/api/app.ts';
import { startLocalAdminSession } from '../../apps/api/auth.ts';
import { initialize } from '../../apps/api/db.ts';

const browserPath = [process.env.CAMPUS_CHROME,'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/chromium','/usr/bin/google-chrome']
  .find((path) => path && existsSync(path));
assert(browserPath,'Set CAMPUS_CHROME to a Chromium browser executable');
const reserve = createServer();
await new Promise((done) => reserve.listen(0,'127.0.0.1',done));
const {port} = reserve.address();
await new Promise((done,reject) => reserve.close((error) => error ? reject(error) : done()));
const origin = `http://127.0.0.1:${port}`;
const engine = new PGlite();
const db = {query:(sql,args)=>engine.query(sql,args),transaction:(callback)=>engine.transaction(callback),close:()=>engine.close()};
await initialize(db);
const out = resolve('local/qa');
await mkdir(out,{recursive:true});
const work = await mkdtemp(join(out,'community-'));
const secret = 'local-community-isolated-test-session-0001';
const admin = await startLocalAdminSession(db,secret);
const scene=JSON.parse(await readFile('data/generated/scene.json','utf8'));
const app = createApp(db,{origin,secret,secureCookies:false,allowLocalAdminSession:true,campusDomains:[],
  webRoot:resolve('dist/server'),scene,
  photoRoot:join(work,'photos'),buildingChecksFile:join(work,'checks.json'),async deliver() {}});
let browser;

try {
  await app.listen({host:'127.0.0.1',port});
  browser=await chromium.launch({executablePath:browserPath,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  // Keep the CSS viewport intact while reducing software rasterization on CI.
  const pageOptions={deviceScaleFactor:0.75};
  const contexts = await Promise.all([browser.newContext(pageOptions),browser.newContext(pageOptions),browser.newContext()]);
  const [first,second,third] = contexts;
  const adminContext=await browser.newContext();
  await adminContext.addCookies([{name:admin.name,value:admin.value,url:origin}]);
  async function verify(user) {
    const response=await adminContext.request.post(origin+'/api/review/verify-user',
      {data:{userId:user.id,evidenceRef:'公频浏览器回归'}});
    assert.ok(response.ok(),await response.text());
  }
  const url=(path)=>origin+'/api/community/'+path;
  async function register(context,name) {
    const response=await context.request.post(origin+'/api/auth/register',{data:{email:name+'@example.test',displayName:name,password:'example-pass-712'}});
    assert.equal(response.status(),200,await response.text());
    return (await response.json()).user;
  }
  const a=await register(first,'north');
  const b=await register(second,'west');
  const {revision}=await (await first.request.get(origin+'/api/scene')).json();
  assert.equal((await third.request.post(url('messages'),{data:{text:'guest'}})).status(),401);
  await post(first,'messages',{text:'未认证用户不能发言'},403);
  await verify(a);
  const {id:publicId}=await post(first,'messages',{text:'已核验用户可以发言'},201);
  await post(first,'messages',{text:'发言太快'},429);
  const c=await register(third,'east');
  assert.equal((await (await third.request.get(url('messages'))).json()).messages.length,0);

  const pageA=await first.newPage(),pageB=await second.newPage();
  const roomErrors=[];
  for (const page of [pageA,pageB]) {
    page.on('pageerror',(error)=>roomErrors.push(error.message));
    page.on('websocket',(socket)=>socket.on('socketerror',(error)=>roomErrors.push(error)));
  }
  // Observe the actual browser connection. Never forward frames from an old
  // document into the room opened by a shared link.
  let updates=[];
  pageB.on('websocket',socket=>{
    if (new URL(socket.url()).pathname!=='/api/room') return;
    const frames=[];
    updates=frames;
    socket.on('framereceived',({payload})=>frames.push(JSON.parse(String(payload))));
  });

  async function roomStatus(page) {
    return page.evaluate(()=>({
      stage:document.querySelector('#load-stage')?.textContent,
      presence:document.querySelector('#presence')?.textContent,
      room:document.querySelector('#presence')?.title,
      peers:document.querySelector('#map-canvas canvas')?.dataset.remotePlayers,
    })).catch(()=>null);
  }
  // Two simultaneous cold starts compete for the same SwiftShader worker.
  // Measure scene creation and the first room broadcast separately.
  async function openMap(page,url=origin) {
    const start=Date.now();
    const label=page===pageA?'A':page===pageB?'B':'guest';
    const shared=new URL(url).searchParams.has('view');
    try {
      await page.goto(url,{waitUntil:'domcontentloaded'});
      await page.locator('#loading').waitFor({state:'hidden',timeout:90000});
      await page.locator('#map-canvas canvas').waitFor();
      const ready=Date.now();
      console.log('Campus ready', {label,shared,loadMs:ready-start});
      // data-remote-players is also set when clearing a disconnected room.
      await page.locator('#presence').filter({hasText:/^在线 \d+$/}).waitFor({state:'attached'});
      console.log('First room broadcast', {label,shared,joinMs:Date.now()-ready});
    } catch(error) {
      throw new Error(JSON.stringify({label,shared,status:await roomStatus(page),roomErrors}),{cause:error});
    }
  }
  async function waitForPeer(page,peer,timeout=30000) {
    try {
      await page.locator('#map-canvas canvas[data-remote-players="1"]').waitFor({timeout});
      // The nameplate can be outside the camera frustum but must belong to this player.
      if (peer) assert.equal(await page.locator(`[data-player="${peer.id}"]`).count(),1);
    } catch(error) {
      const [A,B]=await Promise.all([pageA,pageB].map(roomStatus));
      const latest=updates.findLast(m=>m.type==='room');
      throw new Error('Peer discovery failed '+JSON.stringify({
        viewer:page===pageA?'A':'B',A,B,roomErrors,
        lastBroadcastToB:latest && {count:latest.count,peers:latest.peers.length},
      }),{cause:error});
    }
  }
  await openMap(pageA);
  await openMap(pageB);
  await Promise.all([waitForPeer(pageA,b,10000),waitForPeer(pageB,a,10000)]);
  await openMap(pageB);
  await waitForPeer(pageB,a);
  const hasMotion=(test)=>updates.some((message)=>message.peers?.some((peer)=>peer.id===a.id && test(peer)));
  await pageA.locator('#map-canvas canvas').focus();
  assert.equal(await pageA.locator('[data-player="local"]').textContent(),'north');
  assert.equal(await pageB.locator(`[data-player="${a.id}"]`).textContent(),'north');
  await pageA.keyboard.down('w');
  try { await waitFor(()=>hasMotion(({pose})=>pose==='walking')); } finally { await pageA.keyboard.up('w'); }
  await pageA.evaluate(()=>{
    const canvas=document.querySelector('#map-canvas canvas');
    const key=(type)=>canvas.dispatchEvent(new KeyboardEvent(type,{key:'a',bubbles:true}));
    key('keydown');
    key('keyup');
    key('keydown');
  });
  try { await waitFor(()=>hasMotion(({pose})=>pose==='running')); } finally { await pageA.keyboard.up('a'); }
  const latestMotion=()=>updates.findLast((message)=>message.peers?.some((peer)=>peer.id===a.id))?.peers.find((peer)=>peer.id===a.id);
  const travel=pageA.locator('#travel-mode');
  for (const mode of ['bicycle','scooter','car','walk']) {
    await pageA.getByText('设置',{exact:true}).click();
    await travel.selectOption(mode);
    await waitFor(()=>latestMotion()?.travel===mode);
  }
  await pageA.locator('#camera-mode').selectOption('first-person');
  await pageA.locator('#first-person-help').waitFor();
  const grounded=latestMotion().point;
  await pageA.keyboard.down('ArrowUp');
  try { await pageA.waitForTimeout(260); } finally { await pageA.keyboard.up('ArrowUp'); }
  assert.deepEqual(latestMotion().point,grounded);
  await pageA.locator('#camera-mode').selectOption('drone');
  await pageA.locator('#flight-controls').waitFor();
  const height=await pageA.locator('#flight-altitude').textContent();
  await pageA.keyboard.down('Space');
  await pageA.keyboard.down('d');
  try { await pageA.waitForFunction((height)=>document.querySelector('#flight-altitude').textContent!==height,height); }
  finally { await pageA.keyboard.up('d'); await pageA.keyboard.up('Space'); }
  await pageA.evaluate(()=>new Promise((done)=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  assert.deepEqual(latestMotion().point,grounded);
  const flightAltitude=await pageA.locator('#flight-altitude').textContent();
  const flightMap=await pageA.locator('#minimap').evaluate((canvas)=>canvas.toDataURL());
  await pageA.locator('.map-label[data-building="b-w286743242"]').dispatchEvent('click');
  assert.equal(await pageA.locator('#camera-mode').inputValue(),'drone');
  await pageA.locator('#place-details .place-actions').getByRole('link',{name:'座位预约'}).waitFor();
  await pageA.locator('#map-canvas canvas').focus();
  await pageA.keyboard.press('Escape');
  await pageA.locator('#flight-controls').waitFor({state:'hidden'});
  assert.equal(await pageA.locator('#camera-mode').inputValue(),'default');
  await pageA.locator('#recall-drone').waitFor();
  assert.equal(await pageA.locator('#minimap').evaluate((canvas)=>canvas.toDataURL()),flightMap);
  await pageA.locator('#camera-mode').selectOption('drone');
  await pageA.locator('#flight-controls').waitFor();
  assert.equal(await pageA.locator('#flight-altitude').textContent(),flightAltitude);
  await pageA.locator('#recall-drone').click();
  await pageA.locator('#recall-drone').waitFor({state:'hidden'});
  assert.notEqual(await pageA.locator('#minimap').evaluate((canvas)=>canvas.toDataURL()),flightMap);
  assert.equal(await pageB.locator('#recall-drone').isVisible(),false);
  assert.deepEqual(latestMotion().point,grounded);
  await pageA.locator('#camera-photo-toggle').click();
  await pageA.locator('#camera-mode').selectOption('first-person');
  await pageA.keyboard.down('w');
  try { await pageA.waitForTimeout(320); } finally { await pageA.keyboard.up('w'); }
  assert.deepEqual(latestMotion().point,grounded);
  await pageA.keyboard.press('Escape');
  await pageA.locator('#camera-photo-panel').waitFor({state:'hidden'});
  await pageA.keyboard.press('m');
  const board=pageA.locator('#campus-map-dialog');
  await board.waitFor();
  const canvas=board.locator('canvas');
  await canvas.click({position:{x:4,y:4}});
  assert.equal(await board.isVisible(),true);
  const destination=board.locator('[data-destination="building:b-w228341941"]');
  const beforeZoom=await destination.getAttribute('style');
  await board.locator('#campus-map-zoom-out').click();
  assert.notEqual(await destination.getAttribute('style'),beforeZoom);
  const point=scene.travelPoints.find((item)=>item.buildingId==='b-w228341941').arrival;
  await destination.click();
  await board.waitFor({state:'hidden'});
  await waitFor(()=>{
    const arrived=latestMotion()?.point;
    return arrived && Math.hypot(arrived[0]-point[0],arrived[1]-point[1])<4;
  });
  await pageA.locator('#action-toggle').click();
  await pageA.locator('#sit-action').click();
  await waitFor(()=>hasMotion(({pose})=>pose==='sitting'));
  await pageA.locator('#wave-action').click();
  await waitFor(()=>hasMotion(({pose})=>pose==='waving'));
  let secondRoom;
  await pageA.routeWebSocket('**/api/room?**',(socket) => {
    secondRoom=socket;
    socket.connectToServer();
  });
  await openMap(pageA);
  await waitForPeer(pageA,b);
  const reconnectFrom=secondRoom;
  await secondRoom.close({code:1012,reason:'local test restart'});
  await waitFor(()=>secondRoom!==reconnectFrom);
  await waitForPeer(pageA,b);
  await pageB.locator('#chat-toggle').click();
  await pageB.locator('#chat-messages').getByText('已核验用户可以发言',{exact:false}).waitFor();
  assert.equal(await pageB.locator('#chat-form').isVisible(),false);
  await verify(b);
  await pageB.locator('#chat-form').waitFor();
  await pageB.locator('#chat-text').fill('网页发送成功');
  await pageB.locator('#chat-form').getByRole('button',{name:'发送'}).click();
  await pageB.locator('#chat-messages').getByText('网页发送成功',{exact:false}).waitFor();

  await post(first,'contacts/'+b.id,{action:'request'});
  await post(second,'contacts/'+a.id,{action:'accept'});
  await pageA.locator('#share-view').click();
  await pageA.locator('#share-note').fill('约在这里见');
  await pageA.locator('#share-use-time').check();
  await pageA.locator('#share-time').fill('2027-04-01T11:30');
  await pageA.locator('#share-friend').selectOption(b.id);
  await pageA.locator('#send-place').click();
  await pageA.locator('#share-status').filter({hasText:'已发送给'}).waitFor();
  await pageA.keyboard.press('Escape');
  await pageB.locator('#chat-contacts').click();
  await pageB.locator('#chat-friends').getByText('新地点').click();
  await pageB.locator('#chat-messages').getByText('打开地点').waitFor();
  assert.match(await pageB.locator('#chat-messages').innerText(),/约在这里见[\s\S]*2027-04-01 11:30/);
  await pageB.locator('#chat-public').click();
  await post(first,'contacts/'+b.id,{action:'share'});
  assert.equal((await contacts(first,b.id)).position,undefined);
  await post(second,'contacts/'+a.id,{action:'share'});
  assert.equal((await contacts(first,b.id)).position.length,2);
  assert.equal((await contacts(third,b.id)),undefined);
  await post(second,'contacts/'+a.id,{action:'unshare'});
  assert.equal((await contacts(first,b.id)).position,undefined);
  await post(third,'messages',{text:'陌生人私信',peer:b.id},403);
  for (let i=0;i<3;i++) await post(first,'messages',{text:'私信 '+i,peer:b.id},201);
  await post(first,'messages',{text:'第四条私信',peer:b.id},429);
  const inbox=await (await second.request.get(url('messages?peer='+a.id))).json();
  assert.equal(inbox.messages.length,4);
  assert.equal(inbox.messages[0].place.meetAt,'2027-04-01T11:30');
  await post(first,'messages',{text:'阅读后可以再发',peer:b.id},201);
  await post(second,'contacts/'+a.id,{action:'remove'});
  assert.equal((await contacts(first,b.id)).relationship,'past');
  await post(first,'messages',{text:'解除好友后拒绝私信',peer:b.id},403);
  await post(second,'contacts/'+a.id,{action:'block'});
  assert.equal((await first.request.get(url('messages?peer='+b.id))).status(),403);
  await pageA.locator('#map-canvas canvas[data-remote-players="0"]').waitFor();
  await post(second,'contacts/'+a.id,{action:'unblock'});
  await waitForPeer(pageA,b);
  await post(second,'reports',{id:publicId,reason:'回归测试举报'},201);
  const {reports}=await (await adminContext.request.get(url('moderation'))).json();
  const reportPath='moderation/'+reports[0].id;
  const inspected=await post(adminContext,reportPath,{action:'inspect',reason:'回归记录'});
  assert.equal(inspected.text,'已核验用户可以发言');
  await post(adminContext,reportPath,{action:'mute',reason:'测试禁言',minutes:5});
  assert.match((await post(first,'messages',{text:'禁言测试'},403)).error,/秒/);
  // Page B already has a saved room position. A shared link takes priority on
  // the first join and must preserve the camera after authoritative sync.
  await pageA.locator('#camera-mode').selectOption('first-person');
  await pageA.locator('#map-canvas canvas').focus();
  await pageA.keyboard.press('q');
  await pageA.locator('#pitch-up').click();
  await pageA.locator('#share-view').click();
  const shared=new URL(await pageA.locator('#share-url').inputValue());
  assert.ok(shared.searchParams.has('view'));
  const previous=updates;
  await openMap(pageB,shared.href);
  assert.ok(updates!==previous,'The shared link must open a new room connection');
  const joined=updates.find(m=>m.type==='joined');
  assert.ok(joined,'The new room must acknowledge the shared arrival');
  await waitForPeer(pageB,a);
  assert.equal(await pageB.locator('#camera-mode').inputValue(),'first-person');
  const [east,north,floor,yaw]=shared.searchParams.get('view').split(',').map(Number);
  assert.deepEqual(joined.restored.point,[east,north]);
  assert.ok(Math.abs(joined.restored.floor-floor)<.001);
  assert.equal(joined.restored.yaw,yaw);
  await pageB.locator('#share-view').click();
  assert.equal(await pageB.locator('#share-url').inputValue(),shared.href);
  await pageB.close();
  await pageA.locator('#map-canvas canvas[data-remote-players="0"]').waitFor();

  const guest = await browser.newPage(pageOptions);
  await openMap(guest);
  await waitForPeer(pageA);
  const roomIsolation = await guest.evaluate(async (revision) => {
    const address=new URL('/api/room',location.href);
    address.protocol='ws:';
    address.searchParams.set('revision',String(revision-1));
    address.searchParams.set('guest','a'.repeat(32));
    return await new Promise((resolve) => {
      const socket=new WebSocket(address);
      socket.onclose=({code})=>resolve(code);
    });
  },revision);
  assert.equal(roomIsolation,4002);
  await guest.close();
  await pageA.close();

  console.log('Two-browser checks passed, starting 100 moving clients.');
  const loadPage=await browser.newPage();
  await loadPage.goto(origin+'/api/health');
  const rooms=await loadPage.evaluate(async (revision) => {
    const url=new URL('/api/room',location.href);
    url.protocol='ws:';
    url.searchParams.set('revision',String(revision));
    const sockets=[];
    const movement=[];
    try {
      return await Promise.all(Array.from({length:100},(_,n) => new Promise((resolve,reject) => {
        const address=new URL(url);
        address.searchParams.set('guest',String(n+1).padStart(32,'0'));
        const socket=new WebSocket(address);
        sockets.push(socket);
        let room, count;
        let frames=0;
        const timer=setTimeout(()=>reject(new Error('Room timed out '+JSON.stringify({client:n,room,count,frames}))),15000);
        socket.onmessage=({data})=>{
          const event=JSON.parse(data);
          if (event.type==='joined') {
            room=event.room;
            let step=0;
            const [x,y]=event.restored.point;
            socket.send(JSON.stringify({type:'probe',sent:performance.now(),weak:n%10===0}));
            movement.push(setInterval(()=>{
              const offset=Math.sin(step++*0.2)*1.2;
              socket.send(JSON.stringify({type:'move',point:[x+offset,y],yaw:0,pose:'walking'}));
            },n%10===0 ? 330 : 100));
          }
          if (event.type!=='room') return;
          count=event.count;
          if (count===50 && event.peers.length>=40 && ++frames===8) {
            clearTimeout(timer);
            resolve(room);
          }
        };
      })));
    } finally {
      movement.forEach(clearInterval);
      sockets.forEach((socket)=>socket.close());
    }
  },revision);
  assert.equal(rooms.filter((room)=>room===1).length,50);
  assert.equal(rooms.filter((room)=>room===2).length,50);
  assert.ok(c.id);
  console.log('Two-browser presence, movement, poses, reconnect, visitor, revision isolation, public chat, friend privacy, reports, mute and 100 moving clients passed.');
} catch (error) {
  console.error(error);
  process.exitCode=1;
} finally {
  await browser?.close();
  await app.close();
  await rm(work,{recursive:true,force:true});
}

async function waitFor(condition) {
  const deadline=Date.now()+15000;
  while (Date.now()<deadline) {
    if (condition()) return;
    await new Promise((done)=>setTimeout(done,50));
  }
  throw new Error('No matching room update for '+condition.toString());
}

async function post(context,path,data,status=200) {
  const response=await context.request.post(origin+'/api/community/'+path,{data});
  assert.equal(response.status(),status,await response.text());
  return response.json();
}

async function contacts(context,id) {
  const response=await context.request.get(origin+'/api/community/contacts');
  assert.equal(response.status(),200,await response.text());
  return (await response.json()).contacts.find((item)=>item.id===id);
}
