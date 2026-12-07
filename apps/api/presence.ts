import websocket from '@fastify/websocket';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';
import { campusEntrances, entrancePosition } from '../../packages/contracts/entrances.ts';
import { createWalkable, createWalkElevation, travelTargets } from '../../packages/contracts/navigation.ts';
import { travelKey, type Point, type TravelConfig } from '../../packages/contracts/scene.ts';
import type { PublishedScene } from '../../packages/contracts/publication.ts';
import type { CampusPeer, Motion, Pose, RoomEvent } from '../../packages/contracts/community.ts';
import { canPlaceVehicle,isTravelMode,travelModes } from '../../packages/contracts/movement.ts';
import { ApiError, type User } from './auth.ts';
import type { CampusDatabase } from './db.ts';

const poses = new Set<Pose>(['standing','sitting','walking','running','waving']);
const maxPlayers = 50;

function roomMap(scene: PublishedScene) {
  const vestibules = campusEntrances(scene.scene).flatMap((entry) => {
    if (!entry.portal || !entry.recess) return [];
    const depth = entry.recess.depth, half = entry.width / 2;
    const rectangle = (width: number, front: number, back: number) => [
      entrancePosition(entry,-width,back), entrancePosition(entry,width,back),
      entrancePosition(entry,width,front), entrancePosition(entry,-width,front),
    ];
    return [{buildingId:entry.building.id, floor:rectangle(half-.24,.15,-depth+.28), door:rectangle(half,-depth+.28,-depth-.42)}];
  });
  const walkable = createWalkable(scene.scene,vestibules);
  const courtyard = scene.scene.roads.find((road) => road.id === 'osm:way/970258577')?.points.slice(0,-1);
  const spawn = courtyard?.length ? courtyard.reduce<Point>((point,[x,y]) =>
    [point[0] + x / courtyard.length, point[1] + y / courtyard.length],[0,0]) : [0,0] as Point;
  return {scene,walkable,spawn,elevation:createWalkElevation(scene.scene),targets:travelTargets(scene.scene)};
}

type Member = {
  id: string;
  name: string;
  user?: User;
  socket: WebSocket;
  room: number;
  revision: number;
  motion?: Motion;
  hidden: boolean;
  weak: boolean;
  alive: boolean;
  allowance: number;
  measuredAt: number;
  lastInput: number;
  lastCorrection: number;
  pendingTravel: boolean;
  messages: number;
  windowEnds: number;
};

export function registerPresence(app: FastifyInstance, db: CampusDatabase, origin: string,
  current: () => Promise<PublishedScene>, optional: (request: FastifyRequest) => Promise<User | undefined>) {
  const members = new Map<string,Member>();
  const recentlyLeft = new Map<string,{motion:Motion; room:number; revision:number; hidden:boolean; until:number}>();
  let blocks = new Set<string>();
  let map: ReturnType<typeof roomMap> | undefined;
  let newestRevision = 0;
  let frame = 0;
  let refreshing = false;
  const pairKey = (a: string,b: string) => [a,b].sort().join(':');
  const send = (member: Member, event: RoomEvent) => {
    if (member.socket.readyState !== 1) return;
    if (member.socket.bufferedAmount > 64 * 1024) member.socket.terminate();
    else member.socket.send(JSON.stringify(event));
  };
  const disconnect = (id: string, code: number, reason: string) => members.get(id)?.socket.close(code,reason);
  async function refreshBlocks() {
    const {rows} = await db.query<{blocker_id:string;blocked_id:string}>('SELECT blocker_id,blocked_id FROM campus_blocks');
    blocks = new Set(rows.map(({blocker_id,blocked_id}) => pairKey(blocker_id,blocked_id)));
  }

  const broadcast = setInterval(() => {
    frame++;
    const active = Array.from(members.values());
    for (const viewer of active) {
      if (viewer.weak && frame % 10 !== 0 && frame % 10 !== 3 && frame % 10 !== 6) continue;
      const peers: CampusPeer[] = [];
      let count = Number(!viewer.hidden);
      for (const player of active) {
        if (player === viewer || player.room !== viewer.room || player.revision !== viewer.revision || player.hidden ||
            blocks.has(pairKey(viewer.id,player.id))) continue;
        count++;
        if (player.motion) peers.push({id:player.id,name:player.name,...player.motion});
      }
      send(viewer,{type:'room',count,peers});
    }
  },100);
  broadcast.unref();

  async function revision() {
    const {rows:[head]} = await db.query<{revision:number}>('SELECT revision FROM scene_head');
    if (head.revision !== newestRevision) {
      newestRevision = head.revision;
      for (const member of members.values()) {
        if (member.revision !== newestRevision) member.socket.close(4002,'scene updated');
      }
    }
    return newestRevision;
  }

  const health = setInterval(async () => {
    if (refreshing || !members.size && !recentlyLeft.size) return;
    refreshing = true;
    try {
      await revision();
      for (const [id,saved] of recentlyLeft) if (saved.until < Date.now()) recentlyLeft.delete(id);
      for (const member of members.values()) {
        if (!member.alive) member.socket.terminate();
        else if (member.socket.readyState === 1) {
          member.alive = false;
          member.socket.ping();
        }
      }
    } catch (error) {
      app.log.warn(error,'Campus room heartbeat failed');
    } finally { refreshing = false; }
  },10000);
  health.unref();

  void app.register(async (service) => {
    await service.register(websocket,{
      options:{maxPayload:1024},
      preClose(done) {
        for (const client of this.websocketServer.clients) client.terminate();
        this.websocketServer.close(done);
      },
    });
    await refreshBlocks();
    service.get<{Querystring:{revision?:string;guest?:string}}>('/api/room',{
      websocket:true,
      async preValidation(request) {
        if (request.headers.origin !== origin) throw new ApiError(403,'连接来源无效。');
      },
    }, (socket,request) => {
      let member: Member | undefined;
      let activeMap: ReturnType<typeof roomMap> | undefined;
      const reset = setInterval(() => {
        if (member?.user) void optional(request).then((user) => {
          if (user?.id !== member?.id) socket.close(4001,'session expired');
        }).catch(() => socket.close(1011));
      },10000);
      reset.unref();
      socket.on('error',() => socket.terminate());
      socket.on('close',() => {
        clearInterval(reset);
        if (!member || members.get(member.id) !== member) return;
        members.delete(member.id);
        if (member.motion) recentlyLeft.set(member.id,{motion:member.motion,room:member.room,
          revision:member.revision,hidden:member.hidden,until:Date.now()+45000});
      });
      socket.on('pong',() => { if (member) member.alive = true; });

      async function join() {
        const [user,liveRevision] = await Promise.all([optional(request),revision()]);
        if (Number(request.query.revision) !== liveRevision) return socket.close(4002,'scene updated');
        if (!map || map.scene.revision !== liveRevision) {
          const published = await current();
          if (published.revision !== liveRevision) return socket.close(4002,'scene updated');
          map ??= roomMap(published);
          if (map.scene.revision !== liveRevision) map = roomMap(published);
        }
        const guest = request.query.guest;
        if (!user && (typeof guest !== 'string' || !/^[a-f0-9]{32}$/i.test(guest))) return socket.close(1008);
        if (user && (await db.query('SELECT 1 FROM campus_chat_limits WHERE user_id=$1 AND banned_until>now()',[user.id])).rows.length) {
          return socket.close(4003,'campus ban');
        }
        if (socket.readyState !== 1 || newestRevision !== liveRevision) return socket.close(4002,'scene updated');
        activeMap = map;
        const id = user?.id ?? 'guest:' + guest;
        const previous = members.get(id);
        const saved = previous ?? recentlyLeft.get(id);
        const restored = saved?.revision === liveRevision && (!('until' in saved) || saved.until >= Date.now()) ? saved : undefined;
        const occupancy = new Map<number,number>();
        for (const player of members.values()) {
          if (player.id !== id && player.revision === liveRevision) occupancy.set(player.room,(occupancy.get(player.room) ?? 0)+1);
        }
        let room = restored?.room ?? 1;
        while ((occupancy.get(room) ?? 0) >= maxPlayers) room++;
        previous?.socket.close(4001,'session replaced');
        member = {id,name:user?.display_name ?? '访客 ' + guest!.slice(0,4),user,socket,room,revision:liveRevision,
          hidden:restored?.hidden ?? false,weak:false,alive:true,motion:restored?.motion,
          allowance:3,measuredAt:Date.now(),lastInput:0,lastCorrection:0,pendingTravel:false,messages:0,windowEnds:Date.now()+1000};
        members.set(id,member);
        recentlyLeft.delete(id);
        send(member,{type:'joined',room,restored:member.motion ?? {point:activeMap.spawn,yaw:0,pose:'standing'}});
      }

      async function receive(input: Record<string,unknown>, player: Member, navigation: ReturnType<typeof roomMap>) {
        const now = Date.now();
        if (now>=player.windowEnds) {
          player.messages=0;
          player.windowEnds=now+1000;
        }
        if (++player.messages>50) return player.socket.close(1008,'rate exceeded');
        if (input.type === 'probe' && typeof input.sent === 'number') {
          player.weak = input.weak === true;
          return send(player,{type:'probe',sent:input.sent});
        }
        if (input.type === 'visibility') {
          player.hidden = input.hidden === true;
          return;
        }
        if (player.pendingTravel) return;
        if (input.type === 'teleport' && typeof input.key === 'string') {
          player.pendingTravel = true;
          try {
            const {rows:[configured]} = await db.query<TravelConfig>('SELECT revision,points FROM travel_config WHERE singleton=true');
            const point = (configured?.points ?? navigation.scene.scene.travelPoints ?? []).find((point) => travelKey(point) === input.key);
            if (point && navigation.targets.has(travelKey(point)) && navigation.walkable(point.arrival)) {
              player.motion = {point:point.arrival,yaw:player.motion?.yaw ?? 0,pose:'standing'};
            }
          } finally { player.pendingTravel = false; }
          return;
        }
        if (input.type !== 'move' || !Array.isArray(input.point) || input.point.length !== 2 || !input.point.every(Number.isFinite) ||
            typeof input.yaw !== 'number' || !Number.isFinite(input.yaw) || !poses.has(input.pose as Pose) ||
            (input.travel!==undefined && !isTravelMode(input.travel))) return;
        if (now - player.lastInput < 55) return;
        player.lastInput = now;
        const point = input.point as Point;
        const yaw=input.yaw%(2*Math.PI), travel=input.travel ?? 'walk';
        const speed=travel==='walk' && input.pose==='running' ? 20 : travelModes[travel].speed;
        const before = player.motion?.point ?? navigation.spawn;
        const correct = () => {
          if (now - player.lastCorrection < 700) return;
          player.lastCorrection = now;
          send(player,{type:'reposition',motion:player.motion ?? {point:before,yaw:0,pose:'standing'}});
        };
        if (!navigation.walkable(point)) return correct();
        player.allowance = Math.min(9,player.allowance + (now-player.measuredAt)*(speed+2)/1000);
        player.measuredAt = now;
        const distance = Math.hypot(point[0]-before[0],point[1]-before[1]);
        if (distance > player.allowance) return correct();
        const steps=Math.max(1,Math.ceil(distance/.5));
        let elevation = navigation.elevation(before);
        for (let step=1;step<=steps;step++) {
          const sample:Point=[before[0]+(point[0]-before[0])*step/steps,before[1]+(point[1]-before[1])*step/steps];
          const next=navigation.elevation(sample);
          if (!navigation.walkable(sample) || Math.abs(next-elevation)>.95 ||
              (travel!=='walk' && !canPlaceVehicle(travel,sample,yaw,navigation.walkable,navigation.elevation))) return correct();
          elevation=next;
        }
        player.allowance -= distance;
        player.motion = {point,yaw,travel,pose:travel!=='walk' && (input.pose==='sitting' || input.pose==='waving') ? 'standing' : input.pose as Pose};
      }

      socket.on('message',(data,binary) => {
        if (!member || !activeMap || binary || members.get(member.id) !== member) return;
        let input;
        try { input = JSON.parse(data.toString()); } catch { return; }
        if (input && typeof input === 'object') void receive(input,member,activeMap).catch(() => socket.close(1011));
      });
      void join().catch((error) => {
        request.log.warn(error,'Campus room join failed');
        socket.close(1011);
      });
    });
  });
  app.addHook('onClose', async () => { clearInterval(health); clearInterval(broadcast); });

  return {
    refreshBlocks,
    ban: (id: string) => { recentlyLeft.delete(id); disconnect(id,4003,'campus ban'); },
    visible: (id: string) => {
      const member = members.get(id);
      return member && !member.hidden && member.socket.readyState === 1 ? member : undefined;
    },
  };
}
