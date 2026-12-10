import * as THREE from 'three';
import { groundHeight,type CampusScene,type Point } from '../../../packages/contracts/scene';
import { directionFor,movementVector,type Direction } from '../../../packages/contracts/movement';
import { createWalkElevation } from '../../../packages/contracts/navigation';
import { createQuadcopter } from './vehicles';
import type { createFlightCollision, DroneCrash } from './flight-collision';

type FlightInput = Direction | 'rise' | 'descend';
const trailCapacity=180, trailLifetime=1500;

export class DroneFlight {
  private readonly craft = createQuadcopter();
  readonly model = this.craft.group;
  readonly trail=new THREE.Group();
  private readonly trailGeometry=new THREE.BufferGeometry();
  private readonly trailPositions=new THREE.BufferAttribute(new Float32Array(trailCapacity*3),3).setUsage(THREE.DynamicDrawUsage);
  private readonly trailTimes=new Float64Array(trailCapacity);
  private readonly candidate=new THREE.Vector3();
  private trailSize=0;
  private readonly input = new Map<string|number,FlightInput>();
  private stick?: Point;
  private readonly ground: (point:Point)=>number;
  private frame = 0;
  private time = 0;
  private rotorAngle = 0;
  private speedScale = 1;
  private airborne = false;

  constructor(private readonly scene: CampusScene, private readonly collisions:ReturnType<typeof createFlightCollision>,
    private readonly yaw: () => number, private readonly draw: () => void, private readonly crash:(cause:DroneCrash)=>void) {
    this.ground=createWalkElevation(scene);
    this.model.visible=false;
    this.model.scale.setScalar(.8);
    this.trailGeometry.setAttribute('position',this.trailPositions);
    this.trailGeometry.setDrawRange(0,0);
    const trace=new THREE.Line(this.trailGeometry,new THREE.LineBasicMaterial({color:0xffb452,transparent:true,opacity:.82,depthWrite:false}));
    const sparks=new THREE.Points(this.trailGeometry,new THREE.PointsMaterial({color:0xffd396,size:.42,transparent:true,
      opacity:.88,depthWrite:false,blending:THREE.AdditiveBlending}));
    trace.frustumCulled=sparks.frustumCulled=false;
    this.trail.visible=false;
    this.trail.add(trace,sparks);
  }

  get position() { return this.model.position; }
  get deployed() { return this.airborne; }
  get point(): Point { return [this.position.x,-this.position.z]; }
  get altitude() { return this.position.y-groundHeight(this.scene.terrain,...this.point); }

  launch(point: Point, {altitude=12,speedScale=1} = {}) {
    this.release();
    this.speedScale=speedScale;
    const floor=this.ground(point);
    const launch=new THREE.Vector3(point[0],floor+1.6,-point[1]);
    this.position.copy(launch);
    for (let rise=2;rise<=altitude;rise++) {
      this.candidate.set(launch.x,floor+rise,launch.z);
      if (this.collisions.buildingHit(this.position,this.candidate)) break;
      this.position.copy(this.candidate);
    }
    this.airborne=true;
    this.clearTrail();
    this.updateTrail(performance.now());
  }

  toggleTrail() {
    this.trail.visible=!this.trail.visible;
  }

  private clearTrail() {
    this.trailSize=0;
    this.trailGeometry.setDrawRange(0,0);
  }

  private updateTrail(now:number) {
    let expired=0;
    while (expired<this.trailSize && now-this.trailTimes[expired]>trailLifetime) expired++;
    if (expired) {
      this.trailPositions.array.copyWithin(0,expired*3,this.trailSize*3);
      this.trailTimes.copyWithin(0,expired,this.trailSize);
      this.trailSize-=expired;
    }
    const {x,y,z}=this.position, last=this.trailSize-1;
    const moved=last<0 || Math.hypot(x-this.trailPositions.getX(last),y-this.trailPositions.getY(last),z-this.trailPositions.getZ(last))>=1.9;
    if (moved && this.trailSize<trailCapacity) {
      this.trailTimes[this.trailSize]=now;
      this.trailPositions.setXYZ(this.trailSize++,x,y,z);
    }
    if (expired || moved) {
      this.trailPositions.needsUpdate=true;
      this.trailGeometry.setDrawRange(0,this.trailSize);
    }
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
    this.clearTrail();
  }

  recall() {
    this.hover();
    this.airborne=false;
    this.clearTrail();
  }

  release() { this.input.clear(); this.stick=undefined; }

  setStick(stick?: Point) { this.stick=stick; }

  handleKey(key: string, down: boolean) {
    const direction = key===' ' ? 'rise' : key==='Shift' ? 'descend' : directionFor(key);
    if (!direction) return false;
    this.setInput(key.toLowerCase(),direction,down);
    return true;
  }

  setInput(source: string|number, input: FlightInput, down: boolean) {
    if (!down) this.input.delete(source);
    else if (!this.input.has(source)) {
      this.input.set(source,input);
      this.advance(this.input.values(),.025);
    }
  }

  nudge(input: FlightInput) {
    this.advance([input],.16);
  }

  private advance(input: Iterable<FlightInput>, elapsed: number) {
    const pressed=new Set(input);
    const rise=Number(pressed.delete('rise'))-Number(pressed.delete('descend'));
    const [x,y]=movementVector(pressed as Set<Direction>,this.yaw(),this.stick);
    if (!x && !y && !rise) return;
    const flightTime=elapsed*this.speedScale;
    const [west,south,east,north]=this.scene.terrain.bounds;
    const next: Point=[THREE.MathUtils.clamp(this.position.x+x*32*flightTime,west,east),
      THREE.MathUtils.clamp(-this.position.z+y*32*flightTime,south,north)];
    const ground=this.ground(next);
    const floor=this.collisions.waterHeight(next)===undefined ? ground+.65 : -Infinity;
    const height=THREE.MathUtils.clamp(this.position.y+rise*22*flightTime,floor,ground+175);
    this.candidate.set(next[0],height,-next[1]);
    const crash=this.collisions.hit(this.position,this.candidate);
    if (crash) {
      this.crash(crash);
      return;
    }
    this.position.copy(this.candidate);
    this.updateTrail(performance.now());
  }

  private tick = (now: number) => {
    const elapsed=Math.min(.05,(now-this.time)/1000);
    this.time=now;
    this.advance(this.input.values(),elapsed);
    if (!this.frame) return;
    this.updateTrail(now);
    this.model.rotation.y=this.yaw();
    this.rotorAngle+=elapsed*45;
    this.craft.motors.forEach((motor,index)=>{ motor.rotation.y=this.rotorAngle*(index%2 ? 1 : -1); });
    this.draw();
    if (this.frame) this.frame=requestAnimationFrame(this.tick);
  };
}
