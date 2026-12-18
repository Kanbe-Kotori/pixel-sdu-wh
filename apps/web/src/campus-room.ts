import * as THREE from 'three';
import type { CampusPeer, Pose, RoomEvent } from '../../../packages/contracts/community';
import { createWalkElevation } from '../../../packages/contracts/navigation';
import type { CampusScene } from '../../../packages/contracts/scene';
import { TravelAvatar,nameplateHeight } from './travel-avatar';
import type { TravelMode } from '../../../packages/contracts/movement';
import type { CampusMap } from './map';

type Remote = {
  rig: TravelAvatar;
  goal: THREE.Vector3;
  yaw: number;
  pose: Pose;
  travel: TravelMode;
};

export class CampusRoom {
  private readonly group = new THREE.Group();
  private readonly players = new Map<string,Remote>();
  private readonly height: ReturnType<typeof createWalkElevation>;
  private readonly guest = Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('');
  private readonly presence = document.getElementById('presence')!;
  private readonly hidden = document.querySelector<HTMLInputElement>('#room-hidden')!;
  private readonly retry = document.querySelector<HTMLButtonElement>('#room-retry')!;
  private socket?: WebSocket;
  private identity?: string | null;
  private tick?: number;
  private reconnect?: number;
  private retryCount = 0;
  private lastMove = '';
  private room = 0;
  private roundTrip = 0;
  private nextMove = 0;
  private probeAt = 0;
  private frame = 0;

  constructor(private readonly view: CampusMap, scene: CampusScene, private readonly revision: number,private arrival?:string) {
    this.height = createWalkElevation(scene);
    view.addRemoteAvatars(this.group);
    this.hidden.parentElement!.hidden = false;
    this.hidden.addEventListener('change',() => this.send({type:'visibility',hidden:this.hidden.checked}));
    this.retry.addEventListener('click',() => { this.retryCount = 0; this.connect(); });
    window.addEventListener('pagehide',() => {
      clearTimeout(this.reconnect);
      const socket = this.socket;
      this.socket = undefined;
      this.clear();
      socket?.close();
    });
    window.addEventListener('pageshow',(event) => { if (event.persisted) this.connect(); });
  }

  account(id: string | null) {
    if (id === this.identity) return;
    this.identity = id;
    this.retryCount = 0;
    this.connect();
  }

  teleport(key: string) { this.send({type:'teleport',key}); }

  private send(value: object) {
    const socket = this.socket;
    if (socket?.readyState === WebSocket.OPEN && socket.bufferedAmount < 8192) socket.send(JSON.stringify(value));
  }

  private connect() {
    const old = this.socket;
    this.socket = undefined;
    old?.close();
    this.clear();
    clearTimeout(this.reconnect);
    this.retry.hidden = true;
    this.presence.textContent = '正在连接';
    this.presence.title = '校园房间';
    const url = new URL('/api/room', location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('revision',String(this.revision));
    url.searchParams.set('guest',this.guest);
    if(this.arrival) url.searchParams.set('view',this.arrival);
    const socket = this.socket = new WebSocket(url);
    socket.addEventListener('message',(event: MessageEvent<string>) => {
      if (socket !== this.socket) return;
      const update = JSON.parse(event.data) as RoomEvent;
      if (update.type === 'joined') {
        this.arrival=undefined;
        this.retryCount = 0;
        this.room = update.room;
        if (update.restored) this.view.restoreMotion(update.restored);
        this.send({type:'visibility',hidden:this.hidden.checked});
        this.tick = window.setInterval(() => this.update(),100);
      } else if (update.type === 'probe') {
        this.roundTrip = performance.now()-update.sent;
      } else if (update.type === 'reposition') {
        this.view.restoreMotion(update.motion);
      } else if (update.type === 'speech') {
        this.view.showPlayerSpeech(update.senderId===this.identity ? 'local' : update.senderId,update.text);
      } else {
        this.presence.textContent = `在线 ${update.count}`;
        this.presence.title = `房间 ${this.room} · 可见人数`;
        this.draw(update.peers);
      }
    });
    socket.addEventListener('close',(event) => {
      if (socket !== this.socket) return;
      this.clear();
      if (event.code === 4002) { this.presence.textContent = '地图已更新，请刷新'; return; }
      if (event.code === 4003) { this.presence.textContent = '校园互动受限'; return; }
      if (event.code === 4001) { this.presence.textContent = '同屏已断开'; this.retry.hidden=false; return; }
      if (this.retryCount >= 3) { this.presence.textContent='同屏未连接'; this.retry.hidden=false; return; }
      this.presence.textContent = '正在重连';
      this.reconnect = window.setTimeout(() => this.connect(),800 * 2**this.retryCount++);
    });
  }

  private update() {
    const now = performance.now(), weak = document.hidden || this.roundTrip>400;
    if (now>=this.nextMove) {
      this.nextMove = now + (weak ? 280 : 80);
      const move = JSON.stringify({type:'move',...this.view.motion});
      if (move !== this.lastMove && this.socket?.readyState === WebSocket.OPEN && this.socket.bufferedAmount<8192) {
        this.socket.send(move);
        this.lastMove = move;
      }
    }
    if (now-this.probeAt>=3000) {
      this.probeAt=now;
      this.send({type:'probe',sent:now,weak});
    }
  }

  private clear() {
    clearInterval(this.tick);
    this.lastMove = '';
    this.nextMove = 0;
    this.draw([]);
  }

  private draw(peers: CampusPeer[]) {
    const current = new Set(peers.map(({id}) => id));
    let removed = false;
    for (const [id,player] of this.players) {
      if (current.has(id)) continue;
      this.group.remove(player.rig.group);
      player.rig.dispose();
      this.view.removePlayerLabel(id);
      this.players.delete(id);
      removed = true;
    }
    const canvas = document.querySelector('#map-canvas canvas');
    if (canvas) (canvas as HTMLElement).dataset.remotePlayers = String(peers.length);
    for (const {id,name,point,yaw,pose,travel='walk',floor} of peers) {
      const goal = new THREE.Vector3(point[0],floor ?? this.height(point),-point[1]);
      const player = this.players.get(id);
      if (player) {
        player.goal.copy(goal);
        if (player.rig.group.position.distanceTo(goal)>15) player.rig.group.position.copy(goal);
        player.yaw = yaw;
        player.pose = pose;
        player.travel = travel;
        this.view.setPlayerLabel(id,name,player.rig.group.position,nameplateHeight(travel,pose));
      } else {
        const rig=new TravelAvatar(true);
        rig.group.position.copy(goal);
        rig.group.rotation.y=yaw;
        this.group.add(rig.group);
        this.players.set(id,{rig,goal,yaw,pose,travel});
        this.view.setPlayerLabel(id,name,rig.group.position,nameplateHeight(travel,pose));
      }
    }
    if (removed) this.view.refreshAvatars();
    if (peers.length && !this.frame) this.frame = requestAnimationFrame(this.animate);
  }

  private animate = (now: number) => {
    this.frame = 0;
    let moving = false;
    for (const {rig,goal,pose,yaw,travel} of this.players.values()) {
      const avatar=rig.group;
      const distance = avatar.position.distanceTo(goal);
      if (distance>.015) avatar.position.lerp(goal,.27);
      else avatar.position.copy(goal);
      const angle = yaw-avatar.rotation.y;
      avatar.rotation.y += Math.atan2(Math.sin(angle),Math.cos(angle))*.35;
      rig.update(travel,pose,now/1000,distance>.015 ? distance*.27 : 0);
      moving ||= distance>.015 || Math.abs(Math.sin(angle/2))>.015 || travel==='walk' && (pose==='walking' || pose==='running' || pose==='waving');
    }
    if (this.players.size) this.view.refreshAvatars();
    if (moving) this.frame = requestAnimationFrame(this.animate);
  };
}
