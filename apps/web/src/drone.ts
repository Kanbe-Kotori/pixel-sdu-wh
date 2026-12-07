import * as THREE from 'three';
import { groundHeight,insideRing,type CampusScene,type Point } from '../../../packages/contracts/scene';
import { directionFor,movementVector,type Direction } from '../../../packages/contracts/movement';
import { createQuadcopter } from './vehicles';

type FlightInput = Direction | 'rise' | 'descend';

export class DroneFlight {
  private readonly craft = createQuadcopter();
  readonly model = this.craft.group;
  private readonly input = new Map<string|number,FlightInput>();
  private readonly roofs: CampusScene['buildings'];
  private frame = 0;
  private time = 0;
  private rotorAngle = 0;
  private airborne = false;

  constructor(private readonly scene: CampusScene, private readonly yaw: () => number, private readonly draw: () => void) {
    this.roofs=scene.buildings.filter((building) => building.status!=='demolished' && !building.duplicateOf);
    this.model.visible=false;
    this.model.scale.setScalar(.8);
  }

  get position() { return this.model.position; }
  get deployed() { return this.airborne; }
  get point(): Point { return [this.position.x,-this.position.z]; }
  get altitude() { return this.position.y-groundHeight(this.scene.terrain,...this.point); }

  launch(point: Point) {
    this.position.set(point[0],this.clearance(point)+8,-point[1]);
    this.airborne=true;
  }

  resume() {
    if (this.frame) return;
    this.time=performance.now();
    this.frame=requestAnimationFrame(this.tick);
  }

  hover() {
    this.release();
    cancelAnimationFrame(this.frame);
    this.frame=0;
  }

  recall() {
    this.hover();
    this.airborne=false;
  }

  release() { this.input.clear(); }

  handleKey(key: string, down: boolean) {
    const direction = key===' ' ? 'rise' : key.toLowerCase()==='c' ? 'descend' : directionFor(key);
    if (!direction) return false;
    this.setInput(key.toLowerCase(),direction,down);
    return true;
  }

  setInput(source: string|number, input: FlightInput, down: boolean) {
    if (!down) this.input.delete(source);
    else if (!this.input.has(source)) {
      this.input.set(source,input);
      this.advance(this.input.values(),.064);
    }
  }

  nudge(input: FlightInput) {
    this.advance([input],.16);
  }

  private clearance(point: Point) {
    let height=groundHeight(this.scene.terrain,...point)+5;
    for (const building of this.roofs) {
      if (building.base+building.height+5<=height ||
          Math.hypot(building.center[0]-point[0],building.center[1]-point[1])>220) continue;
      if (building.polygons.some(([outer,...holes])=>insideRing(point,outer) && !holes.some((hole)=>insideRing(point,hole)))) {
        height=building.base+building.height+5;
      }
    }
    return height;
  }

  private advance(input: Iterable<FlightInput>, elapsed: number) {
    const pressed=new Set(input);
    const rise=Number(pressed.delete('rise'))-Number(pressed.delete('descend'));
    const [x,y]=movementVector(pressed as Set<Direction>,this.yaw());
    if (!x && !y && !rise) return;
    const [west,south,east,north]=this.scene.terrain.bounds;
    const next: Point=[THREE.MathUtils.clamp(this.position.x+x*32*elapsed,west,east),
      THREE.MathUtils.clamp(-this.position.z+y*32*elapsed,south,north)];
    const floor=this.clearance(next);
    const height=THREE.MathUtils.clamp(this.position.y+rise*16*elapsed,floor,floor+170);
    this.position.set(next[0],height,-next[1]);
  }

  private tick = (now: number) => {
    const elapsed=Math.min(.05,(now-this.time)/1000);
    this.time=now;
    this.advance(this.input.values(),elapsed);
    this.model.rotation.y=this.yaw();
    this.rotorAngle+=elapsed*45;
    this.craft.motors.forEach((motor,index)=>{ motor.rotation.y=this.rotorAngle*(index%2 ? 1 : -1); });
    this.draw();
    this.frame=requestAnimationFrame(this.tick);
  };
}
