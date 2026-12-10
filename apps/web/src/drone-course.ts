import * as THREE from 'three';
import { groundHeight, type CampusScene, type Point } from '../../../packages/contracts/scene';
import { flightCourses, type FlightDifficulty, type FlightResult } from '../../../packages/contracts/flight';

type FlightGate = {name:string; point:Point; radius:number} & ({altitude:number} | {height:number});

// Altitude is above terrain. The low passage uses model elevations so that
// its checks stay between the ramp and the beams at the currently mapped grade.
const challengeRoute: FlightGate[] = [
  {name:'南门内轴线', point:[201,-617], altitude:21, radius:12},
  {name:'低飞文心湖东湖', point:[263,-611], altitude:8, radius:8},
  {name:'知行会堂南侧匝道入口', point:[318,-585.1], height:7, radius:4.6},
  {name:'知行会堂打卡点', point:[347.8,-585.5], height:6.8, radius:2.15},
  {name:'匝道东端', point:[386,-585.9], height:7.1, radius:3.55},
  {name:'含光楼西侧急升', point:[409,-581], altitude:61, radius:8},
  {name:'含光楼楼顶', point:[440,-591], altitude:77, radius:9},
  {name:'北衡楼西侧绕行', point:[409,-501.5], altitude:75, radius:9},
  {name:'北衡楼观海自习室窗外', point:[430,-479], altitude:64, radius:9},
  {name:'俯冲东运动场', point:[431,-369.5], altitude:12, radius:9},
  {name:'科学实验楼顶', point:[433,-166], height:39, radius:10},
  {name:'孔子像前低飞', point:[371.5,-35], altitude:5.6, radius:3.7},
  {name:'文学楼南侧拉升', point:[371.5,-35], height:51, radius:7},
  {name:'文学楼顶', point:[370,14], height:52, radius:9},
  {name:'网络楼屋顶进近', point:[255,20.7], height:50, radius:5},
  {name:'穿过网络楼屋顶拱廊', point:[229.67,20.7], height:49.8, radius:1},
  {name:'网络楼西侧出拱', point:[215,20.7], height:49.8, radius:4},
  {name:'下冲田径场跑道', point:[36,85], altitude:11, radius:7},
  {name:'东天文台', point:[12,415], height:120, radius:13},
  {name:'西天文台', point:[-187,476], height:120, radius:13},
  {name:'闻天楼内院上空', point:[-100,259], height:71, radius:10},
  {name:'闻天楼内院下降', point:[-89.7,248], height:44.25, radius:4.4},
  {name:'闻天楼东南镂空门', point:[-89.7,230.2], height:44.25, radius:2.4},
  {name:'闻天楼下山', point:[-89.7,214], height:43, radius:4.5},
  {name:'体育馆顶', point:[-111.5,105], height:51, radius:9},
  {name:'学24楼顶', point:[-176.9,-78], height:84, radius:9},
  {name:'学1与学2西侧转向', point:[-188,-173], height:70, radius:8},
  {name:'学1与学2楼间', point:[-152,-174], height:32, radius:6},
  {name:'楼间向东出航', point:[-108,-174], height:40, radius:8},
  {name:'主楼楼顶', point:[192,-70], height:69, radius:10},
  {name:'掠过雕塑《航》', point:[195.8,-301.3], altitude:16, radius:4.8},
  {name:'西运动场', point:[91,-388], altitude:32, radius:18},
  {name:'文心湖西湖', point:[123,-582], altitude:18, radius:12},
  {name:'南门终点', point:[203,-636], altitude:18, radius:12},
];

const easyRoute: FlightGate[] = [
  {name:'南门起航', point:[202,-615], height:48, radius:16},
  {name:'文心湖东湖', point:[267,-619], height:48, radius:17},
  {name:'知行会堂上空', point:[318,-565], height:48, radius:17},
  {name:'学思楼附近', point:[300,-450], height:48, radius:17},
  {name:'校园中轴', point:[195,-341], height:48, radius:17},
  {name:'西运动场', point:[91,-388], height:48, radius:17},
  {name:'湖西林道', point:[88,-512], height:48, radius:17},
  {name:'文心湖西湖', point:[123,-591], height:48, radius:17},
  {name:'南门终点', point:[201,-640], height:48, radius:17},
];

export const flightRoutes: Record<FlightDifficulty,{
  gates: FlightGate[];
  points: Point[];
  launch?: {altitude:number; speedScale:number};
}> = {
  challenge:{gates:challengeRoute,points:challengeRoute.map(gate=>gate.point)},
  easy:{gates:easyRoute,points:easyRoute.map(gate=>gate.point),launch:{altitude:45,speedScale:.68}},
};

export function flightHostPoint(scene: CampusScene): Point | undefined {
  const gate=scene.landmarks?.find(({id})=>id==='campus-gate')?.point;
  return gate && [gate[0]+17.2,gate[1]+22.5];
}

function intersectsCheckpoint(from: THREE.Vector3, to: THREE.Vector3, center: THREE.Vector3, radius: number) {
  const segment=to.clone().sub(from);
  const nearest=from.clone().addScaledVector(segment,
    THREE.MathUtils.clamp(center.clone().sub(from).dot(segment)/(segment.lengthSq() || 1),0,1));
  return nearest.distanceToSquared(center)<=radius**2;
}

export class FlightCourse {
  private difficulty:FlightDifficulty='challenge';
  private checkpoints: (FlightGate & { position: THREE.Vector3 })[]=[];
  private readonly ringGroup=new THREE.Group();
  private readonly rings: THREE.Mesh[];
  private readonly previous=new THREE.Vector3();
  private readonly launch=new THREE.Vector3();
  private startedAt=0;
  private leg=0;
  private routeLength=0;
  active=false;

  constructor(private readonly scene: CampusScene) {
    const shape=new THREE.TorusGeometry(1,.033,6,40);
    this.rings=Array.from({length:4},(_,i)=>new THREE.Mesh(shape,new THREE.MeshBasicMaterial({
      color:i===0 ? 0xffc04e : 0x6aceff, transparent:true, opacity:i===0 ? .95 : .67-i*.09, depthWrite:false,
    })));
    this.ringGroup.visible=false;
    this.ringGroup.name='无人机赛道检查环';
    this.ringGroup.add(...this.rings);
  }

  get marker() { return this.ringGroup; }
  get id() { return flightCourses[this.difficulty].id; }
  get route() { return flightRoutes[this.difficulty]; }
  get next() { return this.active ? this.checkpoints[this.leg] : undefined; }
  get index() { return this.leg; }
  get seconds() { return Math.max(0,(performance.now()-this.startedAt)/1000); }
  get countdown() { return this.active ? Math.max(0,Math.ceil((this.startedAt-performance.now())/1000)) : 0; }

  start(position: THREE.Vector3, difficulty: FlightDifficulty) {
    this.difficulty=difficulty;
    this.checkpoints=this.route.gates.map(gate=>({...gate,position:new THREE.Vector3(
      gate.point[0],'height' in gate ? gate.height : groundHeight(this.scene.terrain,...gate.point)+gate.altitude,-gate.point[1])}));
    let previous=position;
    this.routeLength=0;
    for (const gate of this.checkpoints) {
      this.routeLength+=gate.position.distanceTo(previous);
      previous=gate.position;
    }
    this.leg=0;
    this.startedAt=performance.now()+3000;
    this.previous.copy(position);
    this.launch.copy(position);
    this.active=true;
    this.showGates();
  }

  private showGates() {
    this.ringGroup.visible=this.active;
    for (const [ahead,ring] of this.rings.entries()) {
      const index=this.leg+ahead, gate=this.checkpoints[index];
      ring.visible=!!gate;
      if (!gate) continue;
      const from=this.checkpoints[index-1]?.position ?? this.launch;
      ring.position.copy(gate.position);
      ring.scale.setScalar(gate.radius);
      ring.lookAt(from);
    }
  }

  update(position: THREE.Vector3): FlightResult | undefined {
    const gate=this.next;
    if (!gate || this.countdown) return;
    if (intersectsCheckpoint(this.previous,position,gate.position,gate.radius)) {
      this.leg++;
      if (this.leg===this.checkpoints.length) {
        const seconds=Math.max(.1,this.seconds);
        this.clear();
        return {seconds,speed:this.routeLength/seconds};
      }
      this.showGates();
    }
    this.previous.copy(position);
  }

  clear() {
    this.active=false;
    this.ringGroup.visible=false;
  }
}
