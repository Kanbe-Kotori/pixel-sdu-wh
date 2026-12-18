import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import Fastify from 'fastify';
import { createApp } from './app.ts';
import { bootstrapAdmin, initializeStaff, inviteDigest, registerAuth, startLocalAdminSession } from './auth.ts';
import { initialize, pgliteDatabase, type CampusDatabase } from './db.ts';
import { syncWorkstationScene } from './publications.ts';
import type { Building, CampusScene, Point } from '../../packages/contracts/scene.ts';
import { flightCourses } from '../../packages/contracts/flight.ts';

test('beta flight rankings and accounts persist across database reopen', async () => {
  const storage = await mkdtemp(join(tmpdir(),'campus-flight-test-'));
  const database = join(storage,'database');
  const options = {
    scene:{schema:1} as CampusScene,
    photoRoot:storage, buildingChecksFile:join(storage,'checks.json'),
    origin:'http://localhost:5173', secret:'test-flight-session-secret-for-fixture',
    secureCookies:false, campusDomains:[], beta:true, async deliver() {},
  };
  const account = {email:'pilot@example.test',displayName:'飞行员甲',password:'TestPass8'};
  const payload = {course:flightCourses.challenge.id,seconds:120,speed:32};
  let db=await pgliteDatabase(database);
  let app = createApp(db,options);
  try {
    const signup=await app.inject({method:'POST',url:'/api/auth/register',payload:account});
    assert.equal(signup.statusCode,200,signup.body);
    const cookie = signup.cookies[0].name+'='+signup.cookies[0].value;
    const post=(values:object)=>app.inject({method:'POST',url:'/api/flight/score',payload:values,headers:{cookie}});
    assert.equal((await post({...payload,course:'campus-ridge-v4'})).statusCode,409);
    assert.equal((await post({...payload,seconds:0})).statusCode,400);
    const response=await post({...payload,pilot:'忽略客户端昵称'});
    assert.equal(response.statusCode,200,response.body);
    assert.deepEqual(response.json(),{place:1,scores:[{pilot:account.displayName,seconds:120,speed:32}]});
    const pilotId=signup.json().user.id;
    assert.deepEqual((await db.query('SELECT user_id FROM campus_flight_scores WHERE seconds=120')).rows,[{user_id:pilotId}]);
    await db.query('UPDATE users SET display_name=$1 WHERE id=$2',['飞行员改名后',pilotId]);
    await app.close();
    db=await pgliteDatabase(database);
    app=createApp(db,options);
    const login=await app.inject({method:'POST',url:'/api/auth/password',payload:account});
    assert.equal(login.statusCode,200,login.body);
    const guest=await app.inject({method:'POST',url:'/api/flight/score',payload:{...payload,seconds:140}});
    assert.equal(guest.statusCode,200,guest.body);
    assert.deepEqual(guest.json().scores.map((score:{pilot:string})=>score.pilot),['飞行员改名后','访客']);
    const easy=await post({...payload,course:flightCourses.easy.id,seconds:45,speed:22});
    assert.equal(easy.statusCode,200,easy.body);
    assert.deepEqual(easy.json(),{place:1,scores:[{pilot:'飞行员改名后',seconds:45,speed:22}]});
  } finally {
    await app.close();
    await rm(storage,{recursive:true,force:true});
  }
});

test('beta friends can send one-time places but cannot share live positions or ordinary private messages',async t=>{
  const db=await pgliteDatabase();
  const app=createApp(db,{
    scene:{schema:1} as CampusScene,photoRoot:'',buildingChecksFile:'',
    origin:'http://localhost:5173',secret:'test-place-session-secret-for-fixture',
    secureCookies:false,campusDomains:[],beta:true,async deliver() {},
  });
  t.after(()=>app.close());
  async function register(name:string) {
    const response=await app.inject({method:'POST',url:'/api/auth/register',
      payload:{displayName:name,email:name+'@example.test',password:'TestPass8'}});
    assert.equal(response.statusCode,200,response.body);
    const cookie=response.cookies[0].name+'='+response.cookies[0].value;
    return {
      id:response.json().user.id as string,
      post:async(path:string,payload:object)=>(await app.inject({method:'POST',url:'/api/community/'+path,headers:{cookie},payload})).statusCode,
      get:async(path:string)=>(await app.inject({method:'GET',url:'/api/community/'+path,headers:{cookie}})).json(),
    };
  }
  const a=await register('garden'),b=await register('lake');
  const place={view:'-114,-184.96,21.33,-0.63,0.28',meetAt:'2026-12-19T15:30'};
  const item={peer:b.id,text:'天桥见',place};
  assert.equal(await a.post('messages',item),403);
  assert.equal(await a.post('contacts/'+b.id,{action:'request'}),200);
  assert.equal(await b.post('contacts/'+a.id,{action:'accept'}),200);
  assert.equal(await a.post('contacts/'+b.id,{action:'share'}),403);
  assert.equal(await a.post('messages',{peer:b.id,text:'private'}),403);
  assert.equal(await a.post('messages',{text:'public',place}),400);
  assert.equal(await a.post('messages',{...item,place:{view:'https://example.invalid'}}),400);
  assert.equal(await a.post('messages',{...item,place:{...place,meetAt:'2026-02-30T19:00'}}),400);
  assert.equal(await a.post('messages',item),201);
  assert.equal((await b.get('contacts')).contacts[0].unreadPlace,true);
  assert.equal((await b.get('messages')).messages.length,0);
  const received=(await b.get('messages?peer='+a.id)).messages;
  assert.equal(received.length,1);
  assert.deepEqual(received[0].place,place);
  assert.equal(received[0].text,item.text);
  assert.equal((await b.get('contacts')).contacts[0].unreadPlace,false);
  await b.post('contacts/'+a.id,{action:'block'});
  assert.equal(await a.post('messages',item),403);
});

test('deployment initializes several staff accounts and revokes sessions when an account changes role', async (context) => {
  const db = await pgliteDatabase();
  const app = Fastify();
  context.after(async () => {
    await app.close();
    await db.close();
  });
  registerAuth(app,db,{secret:'deployment-staff-test-secret-0001',secureCookies:false,campusDomains:[],async deliver() {}});
  const post = (path:string,payload:object) => app.inject({method:'POST',url:'/api/auth/'+path,payload});
  const password = 'Seed-7';
  const regular = { email:'existing@example.test', displayName:'已有账号', password:'Pass-8ab' };
  assert.equal((await post('register',{...regular,password:'Short-7'})).statusCode,400);
  assert.equal((await post('register',{...regular,password:'a'.repeat(129)})).statusCode,400);
  const registered = await post('register',regular);
  assert.equal(registered.statusCode,200);
  const cookie = registered.cookies[0].name+'='+registered.cookies[0].value;
  assert.equal(await initializeStaff(db,'[]'),0);
  const accounts = [
    {email:regular.email,displayName:'管理员甲',password,role:'admin'},
    {email:'second-admin@example.test',displayName:'管理员乙',password,role:'admin'},
    {email:'reviewer@example.test',displayName:'审核员',password,role:'reviewer'},
  ];
  await assert.rejects(initializeStaff(db,JSON.stringify([...accounts,accounts[0]])),/邮箱重复/);
  assert.equal(await initializeStaff(db,JSON.stringify(accounts)),3);
  assert.equal((await app.inject({url:'/api/auth/me',headers:{cookie}})).json().user,null);
  assert.equal((await post('password',regular)).statusCode,401);
  for (const account of accounts) {
    const login = await post('password',{email:account.email,password});
    assert.equal(login.statusCode,200);
    assert.equal(login.json().user.role,account.role);
    assert.equal(login.json().user.verified,false);
  }
  await initializeStaff(db,JSON.stringify(accounts.map(account => ({...account,password:'other-example-password'}))));
  const login = await post('password',{email:regular.email,password});
  assert.equal(login.statusCode,200);
  const staffCookie = login.cookies[0].name+'='+login.cookies[0].value;
  const changePassword = (newPassword:string) => app.inject({method:'POST',url:'/api/auth/password/change',
    headers:{cookie:staffCookie},payload:{currentPassword:password,newPassword}});
  assert.equal((await changePassword('Short-7')).statusCode,400);
  assert.equal((await changePassword('Newpass8')).statusCode,200);
});

test('the workstation administrator only accepts a command-issued loopback session', async (context) => {
  const engine = new PGlite();
  const db: CampusDatabase = {
    query: (query,values) => engine.query(query,values),
    transaction: (run) => engine.transaction(run),
    close: () => engine.close(),
  };
  const app = Fastify(), deployed = Fastify();
  context.after(async () => {
    await Promise.all([app.close(),deployed.close()]);
    await db.close();
  });
  await initialize(db);
  const secret = 'workstation-fixture-secret-not-for-use';
  const email = 'admin@local.campus.test';
  const id = randomUUID(), legacySession = randomBytes(32).toString('hex');
  const invite = randomBytes(32).toString('hex');
  const digest = (value: string) => createHmac('sha256',secret).update(value).digest('hex');
  const legacyPassword = 'workstation-fixture-password';
  const salt = randomBytes(16).toString('hex');
  const legacyDigest = salt + ':' + scryptSync(legacyPassword,salt,64).toString('hex');
  await db.query("INSERT INTO users (id,email,display_name,role,password_digest) VALUES ($1,$2,'admin','admin',$3)",
    [id,email,legacyDigest]);
  await db.query("INSERT INTO sessions VALUES ($1,$2,now()+interval '1 day')",[digest(legacySession),id]);
  await db.query("INSERT INTO login_invites VALUES ($1,$2,'admin','registered',now()+interval '1 day')",[inviteDigest(secret,invite),email]);
  await db.query("INSERT INTO login_codes (purpose,email,owner,digest,expires_at) VALUES ('login',$1,'',$2,now()+interval '1 day')",
    [email,digest(['login',email,'','123456'].join('\n'))]);
  const settings = {secret,secureCookies:false,emailEnabled:true,campusDomains:[],async deliver() { assert.fail('No email should be sent'); }};
  registerAuth(app,db,{...settings,allowLocalAdminSession:true});
  registerAuth(deployed,db,settings);
  const call = (url: string,payload?: object,cookie?: string) => app.inject({
    method:payload ? 'POST' : 'GET',url,payload,headers:cookie ? {cookie} : {},remoteAddress:'127.0.0.1',
  });
  assert.equal((await call('/api/auth/password',{email:'admin',password:legacyPassword})).statusCode,401);
  assert.equal((await call('/api/auth/password',{email,password:legacyPassword})).statusCode,401);
  assert.equal((await call('/api/auth/confirm',{email,code:'123456'})).statusCode,409);
  assert.equal((await call('/api/auth/invite',{invite})).statusCode,400);
  assert.equal((await call('/api/auth/code',{email})).statusCode,409);
  assert.equal((await call('/api/auth/register',{email,displayName:'测试',password:'test-password-only'})).statusCode,409);
  await assert.rejects(bootstrapAdmin(db,secret,email,'admin'),/只能从终端进入/);
  const session = await startLocalAdminSession(db,secret);
  const cookie = session.name + '=' + session.value;
  assert.deepEqual((await db.query('SELECT id,password_digest FROM users WHERE email=$1',[email])).rows,[{id,password_digest:null}]);
  assert.equal((await db.query('SELECT digest FROM login_invites WHERE email=$1',[email])).rows.length,0);
  assert.equal((await db.query('SELECT digest FROM login_codes WHERE email=$1',[email])).rows.length,0);
  assert.equal((await call('/api/auth/me',undefined,'campus_session='+legacySession)).json().user,null);
  const {user} = (await call('/api/auth/me',undefined,cookie)).json();
  assert.equal(user.id,id);
  assert.equal(user.role,'admin');
  assert.equal(user.commandOnly,true);
  assert.equal((await call('/api/auth/password/change',{newPassword:'test-password-only'},cookie)).statusCode,409);
  assert.equal((await call('/api/admin/invites',{email},cookie)).statusCode,409);
  assert.equal((await app.inject({url:'/api/auth/me',headers:{cookie},remoteAddress:'192.0.2.1'})).json().user,null);
  assert.equal((await deployed.inject({url:'/api/auth/me',headers:{cookie}})).json().user,null);
  const next = await startLocalAdminSession(db,secret);
  assert.equal((await call('/api/auth/me',undefined,cookie)).json().user,null);
  assert.equal((await call('/api/auth/me',undefined,next.name+'='+next.value)).json().user.id,id);
});

test('account, photo, request and approval boundaries', async (context) => {
  const storage = await mkdtemp(join(tmpdir(), 'campus-api-test-'));
  const webRoot = join(storage,'site');
  await mkdir(webRoot);
  await writeFile(join(webRoot,'index.html'),'<!doctype html><title>Campus deployment fixture</title>');
  await writeFile(join(storage,'private.txt'),'private fixture');
  const engine = new PGlite();
  const db: CampusDatabase = {
    query: (query, values) => engine.query(query,values),
    transaction: (run) => engine.transaction(run),
    close: () => engine.close(),
  };
  await initialize(db);
  const outbox = new Map<string, string>();
  const building = (id: string, center: Point): Building => ({
    id, sourceId: id, name: id, center, campus: true,
    polygons: [[[[center[0]-1,-1],[center[0]+1,-1],[center[0]+1,1],[center[0]-1,1],[center[0]-1,-1]]]],
    base: 0, height: 3, area: 4, heightSource: 'estimate', levels: null, updated: null, landmark: null,
  });
  const scene: CampusScene = {
    schema: 1, origin: [0,0], sourceDate: '', environmentSource: '',
    boundary: [[-25,-25],[25,-25],[25,25],[-25,25],[-25,-25]],
    terrain: { size:[2,2], bounds:[-25,-25,25,25], heights:[0,0,0,0] },
    buildings: [building('b-w286743242',[0,0]),building('b-w228341736',[10,0])],
    roads: [], land: [], travelPoints: [{buildingId:'b-w286743242', arrival:[-4,0]}],
    landmarks:[{id:'track',name:'测试运动场',kind:'sports',point:[-10,0]}],
  };
  const options = {
    scene, photoRoot: storage, webRoot, buildingChecksFile:join(storage,'building-checks.json'),
    origin: 'http://localhost:5173', secret: 'first-party-local-test-session-secret',
    secureCookies: false, emailEnabled: false, campusDomains: ['school.test'],
    async deliver(email: string,code: string,purpose: string) { outbox.set(purpose + '/' + email,code); },
  };
  const app = createApp(db,options);
  context.after(async () => {
    await app.close();
    await rm(storage,{ recursive: true, force: true });
  });
  const call = (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, payload?: object, cookie?: string) =>
    app.inject({ method,url,payload,headers: cookie ? {cookie} : {} });
  assert.match((await call('GET','/')).body,/Campus deployment fixture/);
  assert.equal((await call('GET','/private.txt')).statusCode,404);
  assert.deepEqual((await call('GET','/api/health')).json(),{ok:true});
  assert.equal((await call('GET','/api/photos')).statusCode,401);
  assert.equal((await call('GET','/api/photos/attachments')).statusCode,401);
  assert.equal((await call('GET','/api/auth/me')).json().emailEnabled,false);
  assert.equal((await call('POST','/api/auth/code',{email:'reader@school.test'})).statusCode,503);
  assert.equal((await call('POST','/api/auth/campus-confirm',{})).statusCode,503);
  assert.equal(outbox.size,0);
  const adminInvite = await bootstrapAdmin(db,options.secret,'review@example.test','试运行管理员');
  assert.equal((await db.query("SELECT role FROM users WHERE email='review@example.test'")).rows[0].role,'admin');
  await assert.rejects(bootstrapAdmin(db,options.secret,'other-admin@example.test','另一管理员'), /数据库已有管理员/);
  const invite = randomBytes(32).toString('hex');
  await db.query("INSERT INTO login_invites VALUES ($1,'operator@example.test','试运行审核员','reviewer',now()+interval '15 minutes')",
    [inviteDigest(options.secret,invite)]);
  assert.equal((await call('POST','/api/auth/invite',{invite})).statusCode,400);
  const bootstrap = await call('POST','/api/auth/invite',{invite:adminInvite});
  assert.equal(bootstrap.statusCode,200,bootstrap.body);
  assert.equal(bootstrap.json().user.role,'admin');
  assert.equal((await call('POST','/api/auth/invite',{invite:adminInvite})).statusCode,400);
  const admin = {cookie:String(bootstrap.headers['set-cookie']).split(';')[0],user:bootstrap.json().user};
  const password = 'Fixture-only-pass-1234';
  const registered = await call('POST','/api/auth/register',{email:'new@example.test',displayName:'普通注册',password,role:'admin'});
  assert.equal(registered.statusCode,200,registered.body);
  assert.equal(registered.json().user.role,'registered');
  assert.equal((await call('POST','/api/auth/register',{email:'review@example.test',displayName:'重复注册',password})).statusCode,409);
  assert.equal((await call('POST','/api/auth/password',{email:'new@example.test',password})).statusCode,200);
  assert.equal((await call('POST','/api/auth/password',{email:'new@example.test',password:password + 'bad'})).statusCode,401);
  const change = (url: string,payload: object,cookie?: string) => app.inject({
    method:'POST',url,payload,remoteAddress:'127.0.0.2',headers:cookie ? {cookie} : {},
  });
  const initialCookie = String(registered.headers['set-cookie']).split(';')[0];
  const sibling = await change('/api/auth/password',{email:'new@example.test',password});
  const siblingCookie = String(sibling.headers['set-cookie']).split(';')[0];
  const newPassword = 'Fixture-rotated-pass-5678';
  assert.equal((await change('/api/auth/password/change',{newPassword,currentPassword:'wrong'},initialCookie)).statusCode,403);
  assert.equal((await change('/api/auth/password/change',{newPassword,currentPassword:password},initialCookie)).statusCode,200);
  assert.equal((await call('GET','/api/auth/me',undefined,siblingCookie)).json().user,null);
  assert.equal((await call('GET','/api/auth/me',undefined,initialCookie)).json().user.email,'new@example.test');
  assert.equal((await change('/api/auth/password',{email:'new@example.test',password})).statusCode,401);
  assert.equal((await change('/api/auth/password',{email:'new@example.test',password:newPassword})).statusCode,200);
  assert.equal((await change('/api/auth/password',{email:'admin',password:'fixture-not-for-production'})).statusCode,401);
  options.emailEnabled = true;
  assert.equal((await app.inject({method:'POST',url:'/api/auth/code',headers:{origin:'https://elsewhere.example'},
    payload:{email:'reader@school.test'}})).statusCode,403);

  async function login(email: string) {
    assert.equal((await call('POST','/api/auth/code',{email})).statusCode,200);
    assert.equal((await call('POST','/api/auth/code',{email})).statusCode,429);
    const code = outbox.get('login/' + email);
    assert.ok(code?.match(/^\d{6}$/));
    const response = await call('POST','/api/auth/confirm',{email,code});
    assert.equal(response.statusCode,200,response.body);
    assert.equal((await call('POST','/api/auth/confirm',{email,code})).statusCode,400);
    const header = response.headers['set-cookie'];
    assert.ok(typeof header === 'string' && header.includes('HttpOnly'));
    return { cookie: header.split(';')[0], user: response.json().user };
  }
  const regular = await login('reader@school.test');
  const outsider = await login('other@example.test');
  const reviewerEmail = 'operator@example.test';
  const promotion = { email:reviewerEmail, enabled:true };
  assert.equal((await call('POST','/api/admin/invites',{email:reviewerEmail},regular.cookie)).statusCode,403);
  const issued = await call('POST','/api/admin/invites',{email:reviewerEmail,role:'admin'},admin.cookie);
  assert.equal(issued.statusCode,200,issued.body);
  const invited = await call('POST','/api/auth/invite',{invite:issued.json().invite});
  assert.equal(invited.statusCode,200,invited.body);
  assert.equal(invited.json().user.role,'registered');
  assert.equal(invited.json().user.verified,false);
  const reviewerCookie = String(invited.headers['set-cookie']).split(';')[0];
  assert.equal((await call('POST','/api/admin/users/reviewer',promotion,reviewerCookie)).statusCode,403);
  assert.equal((await call('POST','/api/admin/users/reviewer',promotion,admin.cookie)).json().user.role,'reviewer');
  assert.equal((await call('GET','/api/review/queue',undefined,reviewerCookie)).statusCode,200);
  const identityPath = '/api/auth/identity-request', reviewIdentity = '/api/review/identity-requests';
  const application = {note:'测试身份'};
  const identity = {userId:registered.json().user.id};
  assert.equal((await call('GET',reviewIdentity,undefined,regular.cookie)).statusCode,403);
  assert.equal((await call('POST',identityPath,application,initialCookie)).statusCode,200);
  assert.equal((await call('POST',identityPath,application,initialCookie)).statusCode,409);
  assert.equal((await call('GET',reviewIdentity,undefined,reviewerCookie)).json().applications[0].user_id,identity.userId);
  assert.equal((await call('POST',reviewIdentity + '/decision',{...identity,state:'rejected',note:'补充依据'},reviewerCookie)).statusCode,200);
  assert.equal((await call('GET',identityPath,undefined,initialCookie)).json().application.decision_note,'补充依据');
  assert.equal((await call('POST',identityPath,application,initialCookie)).statusCode,200);
  assert.equal((await call('POST',reviewIdentity + '/decision',{...identity,state:'approved'},reviewerCookie)).statusCode,200);
  assert.equal((await call('GET','/api/auth/me',undefined,initialCookie)).json().user.verified,true);
  assert.ok((await call('GET','/api/review/users/search?q=' + identity.userId,undefined,admin.cookie)).json().users[0].verified);
  assert.equal((await call('GET','/api/admin/users/staff',undefined,admin.cookie)).json().users.length,2);
  assert.equal((await call('POST','/api/admin/users/reviewer',{...promotion,enabled:false},admin.cookie)).json().user.role,'registered');
  assert.equal((await call('GET','/api/review/queue',undefined,reviewerCookie)).statusCode,403);
  assert.equal(regular.user.role,'registered');
  assert.equal(admin.user.role,'admin');
  const checksUrl = '/api/admin/building-checks';
  const checks = {revision:0,reviews:[{id:'b-w286743242',verdict:'unsure',note:'核对样例',at:'2026-12-01T00:00:00.000Z'}],missing:[]};
  assert.equal((await call('GET',checksUrl)).statusCode,401);
  assert.equal((await call('GET',checksUrl,undefined,regular.cookie)).statusCode,403);
  assert.equal((await call('PUT',checksUrl,checks,regular.cookie)).statusCode,403);
  assert.deepEqual((await call('GET',checksUrl,undefined,admin.cookie)).json(),{revision:0,reviews:[],missing:[]});
  const writes = await Promise.all([call('PUT',checksUrl,checks,admin.cookie),call('PUT',checksUrl,checks,admin.cookie)]);
  assert.deepEqual(writes.map((result) => result.statusCode).sort(),[200,409]);
  const onDisk = JSON.parse(await readFile(options.buildingChecksFile,'utf8'));
  assert.deepEqual(onDisk,{...checks,revision:1});
  assert.deepEqual((await call('GET',checksUrl,undefined,admin.cookie)).json(),onDisk);
  const landmarkCheck = {id:'track',name:'测试西运动场',point:[-10,0],note:'核对地名',at:checks.reviews[0].at};
  assert.equal((await call('PUT',checksUrl,{...onDisk,landmarks:[landmarkCheck]},regular.cookie)).statusCode,403);
  const updatedChecks = await call('PUT',checksUrl,{...onDisk,landmarks:[landmarkCheck]},admin.cookie);
  assert.equal(updatedChecks.statusCode,200,updatedChecks.body);
  assert.deepEqual((await call('GET',checksUrl,undefined,admin.cookie)).json().landmarks,[landmarkCheck]);
  assert.equal((await call('PUT',checksUrl,{...onDisk,revision:2},admin.cookie)).statusCode,200);
  assert.deepEqual((await call('GET',checksUrl,undefined,admin.cookie)).json().landmarks,[landmarkCheck]);
  assert.equal((await call('GET','/building-checks.json')).statusCode,404);
  const missingPlace = {id:'pending-campus-place',longitude:122.054,latitude:37.531,note:'待补楼\n补充说明',at:landmarkCheck.at};
  const newPlace = {...missingPlace,name:'待补雕像',note:'地标审核备注'};
  assert.equal((await call('PUT',checksUrl,{...checks,revision:3,missing:[missingPlace],newLandmarks:[newPlace]},admin.cookie)).statusCode,200);
  assert.equal((await call('GET','/api/photos/places')).statusCode,401);
  const pendingPlaces = (await call('GET','/api/photos/places',undefined,regular.cookie)).json().pending;
  assert.deepEqual(pendingPlaces.map(({kind,id,name}: {kind:string;id:string;name:string}) => ({kind,id,name})),[
    {kind:'missing-building',id:missingPlace.id,name:'待补楼'},
    {kind:'new-landmark',id:newPlace.id,name:'待补雕像'},
  ]);
  assert.deepEqual((await call('GET','/api/travel')).json(),{revision:0,points:scene.travelPoints});
  const update = { revision:0, points:[{buildingId:'b-w228341736',arrival:[14,0]},{landmarkId:'track',arrival:[-12,0]}] };
  assert.equal((await call('PUT','/api/admin/travel',update,regular.cookie)).statusCode,403);
  assert.equal((await call('PUT','/api/admin/travel',{revision:0,points:[{landmarkId:'track',buildingId:'b-w228341736',arrival:[14,0]}]},admin.cookie)).statusCode,400);
  assert.equal((await call('PUT','/api/admin/travel',{ revision:0, points:[{buildingId:'b-w228341736',arrival:[10,0]}] },
    admin.cookie)).statusCode,400);
  assert.equal((await call('PUT','/api/admin/travel',update,admin.cookie)).statusCode,200);
  assert.deepEqual((await call('GET','/api/travel')).json(),{revision:1,points:update.points});
  assert.equal((await call('PUT','/api/admin/travel',update,admin.cookie)).statusCode,409);
  assert.equal((await call('PUT','/api/admin/travel',{revision:1,points:[]},admin.cookie)).statusCode,200);
  assert.deepEqual((await call('GET','/api/travel')).json(),{revision:2,points:[]});
  assert.equal((await call('GET','/api/review/queue',undefined,regular.cookie)).statusCode,403);
  const message = {text:'认证后的公频测试'};
  assert.equal((await call('POST','/api/community/messages',message,regular.cookie)).statusCode,403);
  assert.equal((await call('POST','/api/auth/campus-code',{email:'reader@school.test'},regular.cookie)).statusCode,200);
  const verified = await call('POST','/api/auth/campus-confirm',
    {email:'reader@school.test',code:outbox.get('campus/reader@school.test')},regular.cookie);
  assert.equal(verified.statusCode,200,verified.body);
  assert.equal((await call('GET','/api/auth/me',undefined,regular.cookie)).json().user.verified,true);
  assert.equal((await call('POST','/api/community/messages',message,regular.cookie)).statusCode,201);
  assert.equal((await call('POST','/api/review/verify-user',{userId:outsider.user.id,evidenceRef:'test-intake/1'},admin.cookie)).statusCode,200);
  assert.equal((await call('POST','/api/review/verify-user',{email:'operator@example.test',evidenceRef:'test-intake/2'},admin.cookie)).statusCode,200);

  const payload = {
    longitude:122.054, latitude:37.531, bearing:180, targetIds:['b-w286743242','b-w228341736'],
    content:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jg4sAAAAASUVORK5CYII=',
  };
  const uploaded = await call('POST','/api/photos',payload,regular.cookie);
  assert.equal(uploaded.statusCode,200,uploaded.body);
  const id = uploaded.json().photo.id;
  assert.equal(uploaded.json().photo.state,'pending');
  assert.equal((await call('POST','/api/photos',payload,regular.cookie)).json().duplicate,true);
  assert.equal((await call('GET','/api/photos/' + id + '/image',undefined,outsider.cookie)).statusCode,404);
  assert.equal((await call('GET','/api/photos/' + id + '/image',undefined,admin.cookie)).statusCode,200);
  const placeRefs = [...payload.targetIds.map((id) => ({kind:'building',id})), {kind:'landmark',id:'track'}, ...pendingPlaces];
  assert.equal((await call('POST','/api/photos',{...payload,placeRefs:[{kind:'landmark',id:'unknown'}]},admin.cookie)).statusCode,400);
  const staffPhoto = await call('POST','/api/photos',{...payload,description:'立面说明',placeRefs},admin.cookie);
  assert.equal(staffPhoto.statusCode,200,staffPhoto.body);
  assert.equal(staffPhoto.json().photo.state,'approved');
  assert.equal(staffPhoto.json().photo.metadata.description,'立面说明');
  assert.deepEqual(staffPhoto.json().photo.metadata.targetIds,payload.targetIds);
  assert.deepEqual(staffPhoto.json().photo.metadata.placeRefs.map(({name}: {name:string}) => name),
    [...payload.targetIds,'测试运动场','待补楼','待补雕像']);
  assert.equal((await call('PUT',checksUrl,{...checks,revision:4,newLandmarks:[]},admin.cookie)).statusCode,200);
  assert.equal((await call('PATCH','/api/photos/' + staffPhoto.json().photo.id,
    {...payload,description:'立面说明',placeRefs},admin.cookie)).statusCode,200);
  const findPhotos = (cookie: string, params = '') => call('GET','/api/photos/attachments' + params,undefined,cookie);
  assert.equal((await findPhotos(regular.cookie)).json().photos.length,0);
  assert.equal((await findPhotos(outsider.cookie)).json().photos.length,0);
  assert.equal((await findPhotos(admin.cookie,'?q=' + encodeURIComponent('立面'))).json().photos[0].id,staffPhoto.json().photo.id);
  assert.equal((await findPhotos(admin.cookie,'?q=b-w228341736')).json().photos[0].id,staffPhoto.json().photo.id);
  assert.equal((await findPhotos(admin.cookie,'?q=' + encodeURIComponent('待补雕像'))).json().photos[0].id,staffPhoto.json().photo.id);
  assert.equal((await findPhotos(admin.cookie,'?page=-1')).statusCode,400);
  for (let index = 0; index < 8; index++) {
    await db.query("INSERT INTO photos (id,author_id,sha256,mime,metadata,state) VALUES ($1,$2,$3,'image/png','{}','approved')",
      [randomUUID(),admin.user.id,randomBytes(32).toString('hex')]);
  }
  const firstPage = (await findPhotos(admin.cookie)).json();
  const secondPage = (await findPhotos(admin.cookie,'?page=1')).json();
  assert.equal(firstPage.photos.length,8);
  assert.equal(firstPage.more,true);
  assert.equal(secondPage.photos.length,1);
  assert.equal(secondPage.more,false);
  assert.ok(firstPage.photos.every((photo: {id:string}) => photo.id !== secondPage.photos[0].id));

  const request = { kind:'height',buildingId:'b-w286743242',measure:'levels',value:5,text:'核对楼层',photoIds:[id] };
  assert.equal((await call('POST','/api/requests',request,regular.cookie)).statusCode,400);
  assert.equal((await call('POST','/api/review/photos/' + id,{state:'approved'},admin.cookie)).statusCode,200);
  const submitted = await call('POST','/api/requests',request,regular.cookie);
  assert.equal(submitted.statusCode,200,submitted.body);
  const requestId = submitted.json().id;
  assert.equal((await db.query('SELECT * FROM assertions')).rows.length,0);
  assert.equal((await call('PATCH','/api/photos/' + id,{targetIds:['b-w286743242']},regular.cookie)).statusCode,200);
  assert.equal((await call('POST','/api/review/requests/' + requestId,{state:'approved'},admin.cookie)).statusCode,409);
  assert.equal((await call('POST','/api/review/photos/' + id,{state:'approved'},admin.cookie)).statusCode,200);
  const reviewed = await call('POST','/api/review/requests/' + requestId,{state:'approved'},admin.cookie);
  assert.equal(reviewed.statusCode,200,reviewed.body);
  assert.ok(reviewed.json().assertion);
  assert.equal((await db.query('SELECT * FROM assertions')).rows.length,1);
  assert.equal((await call('GET','/api/requests',undefined,regular.cookie)).json().requests[0].assertion_id,reviewed.json().assertion);
  assert.equal((await call('POST','/api/review/requests/' + requestId,{state:'approved'},admin.cookie)).statusCode,409);

  const initialScene = (await call('GET','/api/scene')).json();
  const updatedSource = { ...scene, sourceDate:'2026-12-06' };
  const buildingId = request.buildingId;
  const reviewPath = '/api/review/scene/';
  const draftInput = { revision:0,buildingId,assertionIds:[reviewed.json().assertion],reason:'核对楼层依据',
    checkAt:checks.reviews[0].at };
  assert.equal((await call('GET',reviewPath + 'evidence?buildingId=' + buildingId,undefined,regular.cookie)).statusCode,403);
  const evidence = await call('GET',reviewPath + 'evidence?buildingId=' + buildingId,undefined,admin.cookie);
  assert.equal(evidence.statusCode,200,evidence.body);
  assert.ok(evidence.json().photos.some((item: { id: string }) => item.id === id));
  assert.equal(evidence.json().assertions[0].original_text,'核对楼层');
  assert.deepEqual(evidence.json().check,checks.reviews[0]);
  const targets = await call('GET',reviewPath + 'targets',undefined,admin.cookie);
  assert.equal(targets.statusCode,200,targets.body);
  assert.ok(targets.json().targets.some((item: {building_id:string}) => item.building_id === 'b-w228341736'));
  assert.equal((await call('POST',reviewPath + 'drafts',{...draftInput,checkAt:'older'},admin.cookie)).statusCode,409);
  assert.equal((await call('POST',reviewPath + 'drafts',draftInput,regular.cookie)).statusCode,403);
  const bad = await call('POST',reviewPath + 'drafts',{
    ...draftInput, edits:{footprint:[[-2,-2],[2,2],[-2,2],[2,-2]]},
  },admin.cookie);
  assert.equal(bad.statusCode,400,bad.body);
  assert.match(bad.json().error,/相交/);
  assert.deepEqual((await call('GET','/api/scene')).json(),initialScene);
  const draftReply = await call('POST',reviewPath + 'drafts',draftInput,admin.cookie);
  assert.equal(draftReply.statusCode,200,draftReply.body);
  const draft = draftReply.json().draft;
  assert.equal(draft.before.height,3);
  assert.deepEqual(draft.buildingCheck,checks.reviews[0]);
  assert.equal(draft.after.height,17.5);
  assert.equal(draft.after.heightSource,'reviewed_levels');
  assert.equal((await call('GET',reviewPath + 'drafts/' + draft.id,undefined,regular.cookie)).statusCode,403);
  assert.equal((await call('GET',reviewPath + 'drafts/' + draft.id,undefined,admin.cookie)).json().scene.buildings[0].height,17.5);
  const secondDraft = await call('POST',reviewPath + 'drafts',{ ...draftInput,edits:{height:{measure:'height',value:19}} },admin.cookie);
  assert.equal(secondDraft.statusCode,200,secondDraft.body);
  const publish = { revision:0,version:draft.id,reason:'测试发布' };
  assert.equal((await call('POST',reviewPath + 'publish',publish,regular.cookie)).statusCode,403);
  assert.deepEqual((await call('GET','/api/scene')).json(),initialScene);
  const publication = await call('POST',reviewPath + 'publish',publish,admin.cookie);
  assert.equal(publication.statusCode,200,publication.body);
  assert.equal((await call('GET','/api/scene')).json().scene.buildings[0].height,17.5);
  const stale = await call('POST',reviewPath + 'publish',{...publish,revision:1,version:secondDraft.json().draft.id},admin.cookie);
  assert.equal(stale.statusCode,409);
  const rollback = await call('POST',reviewPath + 'rollback',{ revision:1,version:initialScene.version,reason:'测试回滚' },admin.cookie);
  assert.equal(rollback.statusCode,200,rollback.body);
  const restored = (await call('GET','/api/scene')).json();
  assert.equal(restored.revision,2);
  assert.deepEqual(restored.scene,initialScene.scene);
  assert.equal((await call('POST',reviewPath + 'publish',{...publish,revision:2,version:secondDraft.json().draft.id},admin.cookie)).statusCode,409);
  const staleDraft = secondDraft.json().draft.id;
  assert.equal((await call('POST',reviewPath + 'drafts/' + staleDraft + '/discard',{reason:'测试撤销'},admin.cookie)).statusCode,200);
  assert.equal((await call('GET',reviewPath + 'drafts/' + staleDraft,undefined,admin.cookie)).statusCode,404);

  const another = await call('POST','/api/requests',{...request,value:6},regular.cookie);
  assert.equal(another.statusCode,200,another.body);
  const conflict = await call('POST','/api/review/requests/' + another.json().id,{state:'approved'},admin.cookie);
  assert.equal(conflict.statusCode,200,conflict.body);
  const conflicting = { ...draftInput,revision:2,assertionIds:[...draftInput.assertionIds,conflict.json().assertion] };
  assert.equal((await call('POST',reviewPath + 'drafts',conflicting,admin.cookie)).statusCode,409);
  const resolved = await call('POST',reviewPath + 'drafts',{...conflicting,edits:{height:{measure:'levels',value:6}}},admin.cookie);
  assert.equal(resolved.statusCode,200,resolved.body);
  await call('PATCH','/api/photos/' + id,{targetIds:[buildingId],bearing:45},regular.cookie);
  await call('POST','/api/review/photos/' + id,{state:'approved'},admin.cookie);
  const changedEvidence = await call('POST',reviewPath + 'publish',{
    revision:2,version:resolved.json().draft.id,reason:'照片标注更新后的发布尝试',
  },admin.cookie);
  assert.equal(changedEvidence.statusCode,409);
  assert.match(changedEvidence.json().error,/标注已更新/);

  const traced = await call('POST',reviewPath + 'drafts',{
    revision:2,newName:'测试缺楼',reason:'测试补录',edits:{height:{measure:'height',value:7},footprint:[[3,3],[8,3],[8,7],[3,7]]},
  },admin.cookie);
  assert.equal(traced.statusCode,200,traced.body);
  assert.equal(traced.json().draft.before,null);
  assert.equal(traced.json().draft.after.area,20);
  assert.equal(traced.json().draft.after.center[0],5.5);
  const pending = await call('POST','/api/requests',{kind:'height',buildingId,height:20,levels:6,text:'采纳部分数字'},regular.cookie);
  assert.equal(pending.statusCode,200,pending.body);
  const corrected = await call('POST','/api/review/requests/' + pending.json().id,
    {state:'approved',numbers:{height:null,levels:7}},admin.cookie);
  assert.equal(corrected.statusCode,200,corrected.body);
  const testDraft = await call('POST',reviewPath + 'drafts',{
    revision:2,buildingId,assertionIds:[corrected.json().assertion],reason:'只采纳层数',
  },admin.cookie);
  assert.equal(testDraft.statusCode,200,testDraft.body);
  assert.equal(testDraft.json().draft.after.height,3);
  assert.equal(testDraft.json().draft.after.levels,7);
  const text = await call('POST','/api/requests',{kind:'text',buildingId,text:'立面颜色建议'},regular.cookie);
  assert.equal((await call('POST','/api/review/requests/' + text.json().id,{state:'approved'},admin.cookie)).statusCode,409);
  const exported = await call('GET','/api/review/text-export',undefined,admin.cookie);
  assert.equal(exported.json().requests[0].id,text.json().id);
  const landmarkFeedback = await call('POST','/api/requests',{kind:'text',landmarkId:'track',text:'运动场标识建议'},regular.cookie);
  assert.equal(landmarkFeedback.statusCode,200,landmarkFeedback.body);
  assert.equal((await call('POST','/api/requests',{kind:'text',landmarkId:'unknown',text:'无效地标'},regular.cookie)).statusCode,400);
  const withLandmark = await call('GET','/api/review/text-export',undefined,admin.cookie);
  const entry = withLandmark.json().requests.find((item: {id:string}) => item.id === landmarkFeedback.json().id);
  assert.equal(entry.landmarkId,'track');
  assert.equal(entry.landmark,'测试运动场');
  assert.equal((await call('POST','/api/auth/logout-all',{},regular.cookie)).statusCode,200);
  assert.equal((await call('GET','/api/photos',undefined,regular.cookie)).statusCode,401);

  assert.deepEqual(await syncWorkstationScene(db,updatedSource,admin.user.id),{status:'updated',revision:3});
  assert.deepEqual(await syncWorkstationScene(db,updatedSource,admin.user.id),{status:'current',revision:3});
  assert.equal((await call('POST',reviewPath + 'publish',{
    revision:3,version:testDraft.json().draft.id,reason:'尝试发布同步前的草稿',
  },admin.cookie)).statusCode,409);
  const localEdit = await call('POST',reviewPath + 'drafts',{
    revision:3,buildingId,reason:'临时核对楼高',edits:{height:{measure:'height',value:21}},
  },admin.cookie);
  assert.equal(localEdit.statusCode,200,localEdit.body);
  const localVersion = localEdit.json().draft.id;
  assert.equal((await call('POST',reviewPath + 'publish',{
    revision:3,version:localVersion,reason:'临时发布网页审核结果',
  },admin.cookie)).statusCode,200);
  assert.equal((await call('GET','/api/scene')).json().scene.buildings[0].height,21);
  const newSource = { ...updatedSource, sourceDate:'2026-12-07' };
  assert.deepEqual(await syncWorkstationScene(db,newSource,admin.user.id),{status:'updated',revision:5});
  assert.deepEqual((await call('GET','/api/scene')).json().scene,newSource);
  assert.equal((await call('GET',reviewPath + 'versions/' + localVersion,undefined,admin.cookie)).json().scene.buildings[0].height,21);
});
