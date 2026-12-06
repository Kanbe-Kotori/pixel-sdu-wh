import * as THREE from 'three';
import type {CampusScene, Point} from '../../../packages/contracts/scene';
import {createWalkable, createWalkElevation} from '../../../packages/contracts/navigation';
import {entranceCoordinates, entrancePosition, type BuildingEntrance} from '../../../packages/contracts/entrances';
import {avatarParts} from './avatar';

const directions = new Map([
  ['w', 'up'], ['ArrowUp', 'up'], ['s', 'down'], ['ArrowDown', 'down'],
  ['a', 'left'], ['ArrowLeft', 'left'], ['d', 'right'], ['ArrowRight', 'right'],
]);

export class CampusWalker {
  readonly avatar = new THREE.Group();
  private readonly activeInputs = new Map<string | number, string>();
  readonly permits: (point: Point) => boolean;
  private readonly elevation: (point: Point) => number;
  private readonly vestibules: BuildingEntrance[];
  private point: Point;
  private active = false;
  private frame = 0;
  private previousTime = 0;
  private sitting = false;
  private running = false;
  runSpeed = 12;

  constructor(scene: CampusScene, entrances:BuildingEntrance[], private readonly angle: () => number,
              private readonly moveCamera: (position: THREE.Vector3) => void) {
    const courtyard = scene.roads.find((road) => road.id === 'osm:way/970258577');
    const trace = courtyard?.points.slice(0, -1) ?? [];
    this.point = trace.length ? [
      trace.reduce((sum, point) => sum + point[0], 0) / trace.length,
      trace.reduce((sum, point) => sum + point[1], 0) / trace.length,
    ] : [0, 0];
    this.vestibules = entrances.filter((entry)=>entry.portal && entry.recess);
    this.permits = createWalkable(scene,this.vestibules.map((entry)=>{
      const depth=entry.recess!.depth, half=entry.width/2;
      const rectangle=(side:number,front:number,back:number)=>[
        entrancePosition(entry,-side,back), entrancePosition(entry,side,back),
        entrancePosition(entry,side,front), entrancePosition(entry,-side,front),
      ];
      return {buildingId:entry.building.id,floor:rectangle(half-.24,.15,-depth+.28),
        door:rectangle(half,-depth+.28,-depth-.42)};
    }));
    this.elevation = createWalkElevation(scene);
    for (const {size,center,color} of avatarParts) this.addPart(size,center,color);
    const outline = new THREE.Mesh(new THREE.RingGeometry(1.25, 1.48, 16),
      new THREE.MeshBasicMaterial({ color: 0xf5e4b9, side: THREE.DoubleSide }));
    outline.rotation.x = -Math.PI / 2;
    outline.position.y = 0.15;
    this.avatar.add(outline);
    this.avatar.scale.setScalar(1.8);
    this.avatar.visible = false;
    this.bind();
  }

  private addPart(size: [number, number, number], offset: [number, number, number], color: number) {
    const part = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshLambertMaterial({ color }));
    part.position.set(...offset);
    this.avatar.add(part);
  }

  setEnabled(enabled: boolean) {
    this.active = enabled;
    this.avatar.visible = enabled;
    this.activeInputs.clear();
    document.getElementById('walk-controls')!.hidden = !enabled;
    if (enabled) this.place();
  }

  get position(): Point {
    return this.point;
  }

  get seated() {
    return this.sitting;
  }

  sit(sitting: boolean) {
    if (!this.active || sitting === this.sitting) return;
    this.sitting = sitting;
    this.release();
    const [head, hat, body, left, right] = this.avatar.children;
    head.position.y = sitting ? 1.45 : 1.9;
    hat.position.y = sitting ? 1.97 : 2.42;
    body.position.y = sitting ? 0.61 : 1.06;
    for (const leg of [left, right]) {
      leg.rotation.x = sitting ? Math.PI / 2 : 0;
      leg.position.set(leg.position.x, sitting ? 0.22 : 0.31, sitting ? -0.34 : 0);
    }
    this.place();
  }

  teleport(point: Point) {
    if (!this.permits(point)) return false;
    this.sit(false);
    this.release();
    this.point = point;
    this.place();
    return true;
  }

  handleKey(key: string, down: boolean, shift = false) {
    this.running = shift;
    const identifier = key.length === 1 ? key.toLowerCase() : key;
    const direction = directions.get(identifier);
    if (!this.active || !direction) return false;
    if (down) this.start(identifier, direction);
    else this.activeInputs.delete(identifier);
    return true;
  }

  release() {
    this.activeInputs.clear();
  }

  private bind() {
    document.querySelectorAll<HTMLButtonElement>('[data-walk]').forEach((button) => {
      button.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        if (!this.active) return;
        button.setPointerCapture(event.pointerId);
        this.advance([button.dataset.walk!], 0.06);
        this.start(event.pointerId, button.dataset.walk!);
      });
      for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        button.addEventListener(eventName, (event) => this.activeInputs.delete((event as PointerEvent).pointerId));
      }
      button.addEventListener('click', (event) => {
        if (this.active && event.detail === 0) this.advance([button.dataset.walk!], 0.1);
      });
    });
    window.addEventListener('blur', () => {
      this.running = false;
      this.release();
    });
  }

  private start(key: string | number, direction: string) {
    if (this.sitting) this.sit(false);
    this.activeInputs.set(key, direction);
    if (!this.frame) {
      this.previousTime = performance.now();
      this.frame = requestAnimationFrame(this.tick);
    }
  }

  private tick = (now: number) => {
    this.frame = 0;
    if (!this.active || !this.activeInputs.size) return;
    this.advance([...this.activeInputs.values()], Math.min(0.06, (now - this.previousTime) / 1000));
    this.previousTime = now;
    this.frame = requestAnimationFrame(this.tick);
  };

  private advance(input: string[], elapsed: number) {
    const axis = (a: string, b: string) => Number(input.includes(a)) - Number(input.includes(b));
    const right = axis('right', 'left'), forward = axis('up', 'down');
    const magnitude = Math.hypot(right, forward);
    if (!magnitude) return;
    if (this.sitting) this.sit(false);
    const angle = this.angle();
    const stride = (this.running ? this.runSpeed : 8) * elapsed / magnitude;
    const x = (right * Math.cos(angle) - forward * Math.sin(angle)) * stride;
    const y = (right * Math.sin(angle) + forward * Math.cos(angle)) * stride;
    const candidate: Point = [this.point[0] + x, this.point[1] + y];
    const midpoint: Point = [this.point[0] + x / 2, this.point[1] + y / 2];
    if (!this.permits(candidate) || (stride > .55 && !this.permits(midpoint)) ||
        Math.abs(this.elevation(candidate) - this.elevation(this.point)) > .95) return;
    this.point = candidate;
    this.avatar.rotation.y = Math.atan2(-x, y);
    this.place();
  }

  private place() {
    const [x, y] = this.point;
    const nearby = this.vestibules.find((entry)=>{
      const [lateral,depth]=entranceCoordinates(entry,this.point);
      return Math.abs(lateral)<entry.width/2 && depth> -entry.recess!.depth && depth<2;
    });
    const depth = nearby ? entranceCoordinates(nearby,this.point)[1] : 2;
    const blend = THREE.MathUtils.clamp(depth/1.55,0,1);
    this.avatar.scale.setScalar(THREE.MathUtils.lerp(.9,1.8,THREE.MathUtils.clamp(depth/2,0,1)));
    const grade=this.elevation(this.point);
    this.avatar.position.set(x,nearby ? THREE.MathUtils.lerp(nearby.base,grade,blend) : grade,-y);
    this.moveCamera(this.avatar.position);
  }
}
