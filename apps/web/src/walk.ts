import * as THREE from 'three';
import type {CampusScene, Point} from '../../../packages/contracts/scene';
import {moveHeight, createWalkable, createWalkElevation} from '../../../packages/contracts/navigation';
import {entranceCoordinates, entrancePosition, type BuildingEntrance} from '../../../packages/contracts/entrances';
import { TravelAvatar } from './travel-avatar';
import type { Motion } from '../../../packages/contracts/community';
import { canPlaceVehicle, directionFor, movementVector, travelModes, type Direction, type TravelMode } from '../../../packages/contracts/movement';

export class CampusWalker {
  private readonly rig = new TravelAvatar();
  readonly avatar = this.rig.group;
  private readonly activeInputs = new Map<string | number, Direction>();
  private stick?: Point;
  private readonly lastTap = new Map<Direction,number>();
  private sprintInput?: string | number;
  private shift = false;
  readonly permits: ReturnType<typeof createWalkable>;
  private readonly elevation: ReturnType<typeof createWalkElevation>;
  private floor?: number;
  private readonly vestibules: BuildingEntrance[];
  private point: Point;
  private active = false;
  private frame = 0;
  private previousTime = 0;
  private sitting = false;
  private travel: TravelMode = 'walk';
  private movedAt = -Infinity;
  private waveUntil = 0;
  private waveFrame = 0;
  private readonly outline: THREE.Mesh;
  runSpeed = 12;

  constructor(scene: CampusScene, entrances:BuildingEntrance[], private readonly angle: () => number,
              private readonly moveCamera: (position: THREE.Vector3) => void) {
    const courtyard = scene.roads.find((road) => road.id === 'osm:way/970258577');
    const trace = courtyard?.points.slice(0, -1) ?? [];
    this.point = trace.length ? [
      trace.reduce((sum, point) => sum + point[0], 0) / trace.length,
      trace.reduce((sum, point) => sum + point[1], 0) / trace.length,
    ] : [0, 0];
    this.vestibules = entrances.filter((entry)=>entry.portal && !entry.portal.through && entry.recess);
    this.permits = createWalkable(scene,this.vestibules.map((entry)=>{
      const depth=entry.recess!.depth, half=entry.width/2;
      const rectangle=(side:number,front:number,back:number)=>[
        entrancePosition(entry,-side,back), entrancePosition(entry,side,back),
        entrancePosition(entry,side,front), entrancePosition(entry,-side,front),
      ];
      return {buildingId:entry.building.id,floor:rectangle(half-.24,.15,-depth+.28),
        door:rectangle(half,-depth+.28,-depth-.42)};
    }),true);
    this.elevation = createWalkElevation(scene);
    this.outline = new THREE.Mesh(new THREE.RingGeometry(.78, .92, 16),
      new THREE.MeshBasicMaterial({ color: 0xf5e4b9, side: THREE.DoubleSide }));
    this.outline.rotation.x = -Math.PI / 2;
    this.outline.position.y = .08;
    this.avatar.add(this.outline);
    this.avatar.visible = false;
  }

  setEnabled(enabled: boolean) {
    this.active = enabled;
    this.avatar.visible = enabled;
    this.release();
    if (enabled) this.place();
  }

  get position(): Point {
    return this.point;
  }

  get seated() {
    return this.sitting;
  }

  get mode() { return this.travel; }

  private get running() {
    return this.travel==='walk' && (this.shift || this.sprintInput!==undefined || !!this.stick && Math.hypot(...this.stick)>.9);
  }

  get motion(): Motion {
    const now = performance.now();
    return {point:this.point,floor:this.floor,yaw:this.avatar.rotation.y,travel:this.travel,pose:this.sitting ? 'sitting' : now<this.waveUntil ? 'waving'
      : now-this.movedAt<200 ? this.running ? 'running' : 'walking' : 'standing'};
  }

  setTravel(mode: TravelMode) {
    if (mode===this.travel) return true;
    if (mode!=='walk' && !this.vehicleFits(mode)) return false;
    this.sit(false);
    this.release();
    this.waveUntil=0;
    this.travel=mode;
    this.place();
    return true;
  }

  private vehicleFits(mode: Exclude<TravelMode,'walk'>) {
    const elevation = (point:Point) => this.elevation(point,this.floor);
    return canPlaceVehicle(mode,this.point,this.avatar.rotation.y,point=>this.permits.atHeight(point,elevation(point)),elevation);
  }

  wave() {
    if (!this.active || this.travel!=='walk') return;
    this.sit(false);
    this.waveUntil = performance.now() + 1500;
    if (this.waveFrame) return;
    const draw = (now: number) => {
      this.rig.update(this.travel,this.motion.pose,now/1000);
      this.moveCamera(this.avatar.position);
      this.waveFrame = now<this.waveUntil ? requestAnimationFrame(draw) : 0;
    };
    this.waveFrame = requestAnimationFrame(draw);
  }

  sit(sitting: boolean) {
    if (!this.active || this.travel!=='walk' || sitting === this.sitting) return;
    this.sitting = sitting;
    this.release();
    this.waveUntil = 0;
    this.place();
  }

  teleport(point: Point, floor?:number) {
    if (!this.permits.atHeight(point,this.elevation(point,floor))) return false;
    this.sit(false);
    this.release();
    this.point = point;
    this.floor = this.elevation(point,floor);
    if (this.travel!=='walk' && !this.vehicleFits(this.travel)) this.travel='walk';
    this.place();
    return true;
  }

  handleKey(key: string, down: boolean, shift = false) {
    this.shift = shift;
    const identifier = key.length === 1 ? key.toLowerCase() : key;
    const direction = directionFor(key);
    if (!this.active || !direction) return false;
    this.setDirection(identifier,direction,down);
    return true;
  }

  release() {
    this.activeInputs.clear();
    this.stick=undefined;
    this.lastTap.clear();
    this.sprintInput=undefined;
    this.shift=false;
  }

  setDirection(key: string | number, direction: Direction, down: boolean) {
    if (!down) {
      this.activeInputs.delete(key);
      if (this.sprintInput===key) this.sprintInput=undefined;
      return;
    }
    if (!this.active || this.activeInputs.has(key)) return;
    if (this.sitting) this.sit(false);
    const now=performance.now();
    if (now-(this.lastTap.get(direction) ?? -Infinity)<=300) {
      this.sprintInput=key;
      this.lastTap.delete(direction);
    } else this.lastTap.set(direction,now);
    this.waveUntil=0;
    this.activeInputs.set(key, direction);
    this.advance(this.activeInputs.values(),.025);
    this.queueMovement();
  }

  setStick(stick?: Point) {
    if (!this.active) return;
    if (stick && this.sitting) this.sit(false);
    this.stick=stick;
    if (stick) {
      this.waveUntil=0;
      this.queueMovement();
    }
  }

  private queueMovement() {
    if (!this.frame) {
      this.previousTime = performance.now();
      this.frame = requestAnimationFrame(this.tick);
    }
  }

  nudge(direction: Direction) { if (this.active) this.advance([direction],.1); }

  private tick = (now: number) => {
    this.frame = 0;
    if (!this.active || (!this.activeInputs.size && !this.stick)) return;
    this.advance(this.activeInputs.values(), Math.min(0.06, (now - this.previousTime) / 1000));
    this.previousTime = now;
    this.frame = requestAnimationFrame(this.tick);
  };

  private advance(input: Iterable<Direction>, elapsed: number) {
    const [dx,dy] = movementVector(input,this.angle(),this.stick);
    if (!dx && !dy) return;
    if (this.sitting) this.sit(false);
    const stride = (this.running ? this.runSpeed : travelModes[this.travel].speed)*elapsed;
    const x=dx*stride, y=dy*stride, yaw=Math.atan2(-x,y);
    const candidate: Point = [this.point[0] + x, this.point[1] + y];
    const floor=moveHeight(this.point,candidate,this.travel,yaw,this.permits,this.elevation,this.floor);
    if (floor===undefined) return;
    this.floor=floor;
    this.point = candidate;
    this.movedAt = performance.now();
    this.avatar.rotation.y = yaw;
    this.place(stride);
  }

  private place(distance = 0) {
    const [x, y] = this.point;
    const nearby = this.vestibules.find((entry)=>{
      const [lateral,depth]=entranceCoordinates(entry,this.point);
      return Math.abs(lateral)<entry.width/2 && depth> -entry.recess!.depth && depth<2;
    });
    const depth = nearby ? entranceCoordinates(nearby,this.point)[1] : 2;
    const blend = THREE.MathUtils.clamp(depth/1.55,0,1);
    this.outline.visible=this.travel==='walk';
    this.rig.update(this.travel,this.motion.pose,performance.now()/1000,distance);
    const grade=this.floor ?? this.elevation(this.point);
    this.avatar.position.set(x,nearby ? THREE.MathUtils.lerp(nearby.base,grade,blend) : grade,-y);
    this.moveCamera(this.avatar.position);
  }
}
