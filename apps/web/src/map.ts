import {maxPitch,type SharedView} from '../../../packages/contracts/shared-view';
import type {Season} from './environment/seasons';
import * as THREE from 'three';
import {modelScale, volumePolygons} from '../../../packages/contracts/architecture';
import type {BuildingEntrance} from '../../../packages/contracts/entrances';
import { groundHeight, insideRing, type Building, type CampusScene, type Point } from '../../../packages/contracts/scene';
import type { createWorld } from './world';
import { CampusWalker } from './walk';
import type { Motion } from '../../../packages/contracts/community';
import { travelModes,type Direction,type ViewMode,type TravelMode } from '../../../packages/contracts/movement';
import { DroneFlight } from './drone';
import { nameplateHeight } from './travel-avatar';
import { createAvatar } from './avatar';
import { FlightCourse, flightHostPoint, flightRoutes } from './drone-course';
import type { FlightCourseId, FlightDifficulty, FlightResult } from '../../../packages/contracts/flight';
import { createFlightCollision, type DroneCrash } from './flight-collision';
import { createWalkElevation } from '../../../packages/contracts/navigation';

const defaultYaw = -0.52;
const defaultPitch = 0.86;
const minimumSpan = 25;
const maximumSpan = 2500;
const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

export type FlightEvent = {result:FlightResult; course:FlightCourseId} | {crash:DroneCrash; racing:boolean};

export class CampusMap {
  private readonly renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  private readonly orthographic = new THREE.OrthographicCamera();
  private readonly perspective = new THREE.PerspectiveCamera(62,1,.08,3400);
  private mode: ViewMode = 'default';
  private previousView = {yaw:defaultYaw,pitch:defaultPitch};
  private flightView?: {yaw:number;pitch:number;fov:number};
  private drone?: DroneFlight;
  private resetJoystick = () => {};
  readonly course: FlightCourse;
  readonly courseHost?: {point:Point; height:number};
  private readonly movementLocks = new Set<'map'|'interaction'|'photo'|'share'|'compare'|'study'>();
  private photo?: { people:boolean; drone:boolean };
  private remoteAvatars?: THREE.Group;
  private readonly ray = new THREE.Raycaster();
  private readonly target = new THREE.Vector3();
  private readonly overview: { center: Point; span: number };
  private yaw = defaultYaw;
  private pitch = defaultPitch;
  private entranceView = false;
  private span: number;
  private selectedOutline = new THREE.LineSegments(
    new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffd596, depthTest: true }),
  );
  private framePending = false;
  private size: [number, number] = [0, 0];
  private imagery?: THREE.Scene;
  private contextVisible = true;
  private flat = false;
  private comparison?:THREE.Scene;
  private beforeComparison?:{mode:ViewMode;yaw:number;pitch:number;firstPitch:number};
  private savedYaw = defaultYaw;
  private selected: Building | null = null;
  private markers: Point[] = [];
  private readonly markerGroup = new THREE.Group();
  private readonly photoGroup = new THREE.Group();
  private photoLayer?: THREE.Scene;
  private readonly photoArrow = document.createElement('div');
  private photoDirection: THREE.Vector3 | null = null;
  private readonly photoMaterial = new THREE.LineBasicMaterial({color: 0xcdfff5, depthTest: false});
  private readonly photoFill = new THREE.MeshBasicMaterial({ color: 0x008d7c, transparent:true, opacity:0.68,
    side:THREE.DoubleSide, depthTest:false, depthWrite:false });
  private readonly photoPin = new THREE.Mesh(new THREE.OctahedronGeometry(3),
    new THREE.MeshBasicMaterial({color: 0xffa733, depthTest:false}));
  private readonly markerGeometry = new THREE.OctahedronGeometry(2.9);
  private readonly markerMaterial = new THREE.MeshBasicMaterial({ color: 0x9e3f34 });
  private readonly travelPin = new THREE.Mesh(this.markerGeometry,
    new THREE.MeshBasicMaterial({color:0x2879ac,depthTest:false}));
  private readonly draftOutline = new THREE.LineLoop(new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: 0x9e3f34,depthTest: false }));
  private readonly walker: CampusWalker;
  private readonly avatarAnchor = new THREE.Vector3();
  private readonly playerLabels = new Map<string,{label:HTMLSpanElement;position:THREE.Vector3;height:number;speechTimer?:number}>();

  constructor(
    private readonly host: HTMLElement,
    private readonly model: CampusScene,
    private readonly world: Awaited<ReturnType<typeof createWorld>>,
    private readonly onPick: (building: Building) => void,
    private readonly afterDraw: () => void,
    private readonly onGround: (point: Point) => boolean,
    private readonly onInteract: (entrance: BuildingEntrance | null) => boolean,
    private readonly onFlightEvent: (event:FlightEvent)=>void,
  ) {
    this.renderer.setPixelRatio(Math.min(1.65, window.devicePixelRatio));
    this.renderer.domElement.tabIndex = 0;
    this.renderer.domElement.setAttribute('aria-label', '三维校园。WASD 移动，Q、E 旋转镜头。');
    this.photoArrow.className = 'photo-direction';
    this.photoArrow.setAttribute('aria-hidden','true');
    this.photoArrow.hidden = true;
    host.append(this.renderer.domElement,this.photoArrow);
    this.course=new FlightCourse(model);
    this.world.scene.add(this.course.marker);
    this.world.scene.add(this.selectedOutline);
    this.world.scene.add(this.markerGroup);
    this.world.scene.add(this.photoGroup);
    this.travelPin.visible = false;
    this.travelPin.renderOrder = 10;
    this.world.scene.add(this.travelPin);
    this.world.scene.add(this.draftOutline);
    this.walker = new CampusWalker(model, this.world.doors.entrances, () => this.yaw, (position) => {
      this.target.add(position).sub(this.avatarAnchor);
      this.avatarAnchor.copy(position);
      this.render();
    });
    this.world.scene.add(this.walker.avatar);
    const hostPoint=flightHostPoint(model);
    if (hostPoint && this.walker.permits(hostPoint)) {
      this.courseHost={point:hostPoint,height:createWalkElevation(model)(hostPoint)};
      const guide=createAvatar(true);
      guide.position.set(hostPoint[0],this.courseHost.height,-hostPoint[1]);
      guide.rotation.y=Math.PI;
      this.world.scene.add(guide);
    }
    this.setPlayerName('访客');
    const west = Math.min(...model.boundary.map((p) => p[0]));
    const east = Math.max(...model.boundary.map((p) => p[0]));
    const south = Math.min(...model.boundary.map((p) => p[1]));
    const north = Math.max(...model.boundary.map((p) => p[1]));
    this.overview = { center: [(west + east) / 2, (south + north) / 2], span: Math.max(east - west, north - south) * 0.9 };
    this.span = this.overview.span;
    this.bind();
    new ResizeObserver(() => this.render()).observe(host);
    this.walker.setEnabled(true);
    document.getElementById('walk-controls')!.hidden=false;
    this.reset();
    // Establish the library and both flights of steps before the first walk.
    this.yaw = -.25;
    this.pitch = .48;
    this.target.z -= 45;
    this.span = Math.max(186, Math.min(275, 242 * host.clientHeight / Math.max(1,host.clientWidth)));
  }

  private get canvas() {
    return this.renderer.domElement;
  }

  setPrecipitation(enabled:boolean) {
    this.world.setPrecipitation(enabled);
    this.render();
  }

  setSeason(season: Season) {
    this.world.setSeason(season);
    this.render();
  }

  // A clue uses the live season and geometry without moving the player's camera.
  drawClue(canvas:HTMLCanvasElement, from:Point, toward:Point, lift:number, aim:number, fov=54) {
    const aspect=canvas.width/canvas.height;
    const camera=new THREE.PerspectiveCamera(fov,aspect,.08,3000);
    camera.position.set(from[0],groundHeight(this.model.terrain,...from)+lift,-from[1]);
    camera.lookAt(toward[0],groundHeight(this.model.terrain,...toward)+aim,-toward[1]);
    this.drawSnapshot(canvas,camera);
  }

  drawSharedView(canvas:HTMLCanvasElement,pose:SharedView,fullSize=false,fov=62) {
    const camera=new THREE.PerspectiveCamera(fov,canvas.width/canvas.height,.08,3400);
    camera.position.set(pose.point[0],pose.floor+travelModes.walk.eye,-pose.point[1]);
    camera.rotation.set(-pose.pitch,pose.yaw,0,'YXZ');
    if(!fullSize || (this.canvas.width>=canvas.width && this.canvas.height>=canvas.height)) {
      this.drawSnapshot(canvas,camera);
      return;
    }
    // A phone's live drawing buffer can be much narrower than a postcard.
    // Resize only for the export, leaving the CSS size and live camera alone.
    const size=this.renderer.getSize(new THREE.Vector2());
    const ratio=this.renderer.getPixelRatio();
    try {
      this.renderer.setDrawingBufferSize(canvas.width,canvas.height,1);
      this.drawSnapshot(canvas,camera);
    } finally {
      this.renderer.setDrawingBufferSize(size.x,size.y,ratio);
      this.drawScene(performance.now());
    }
  }

  private drawSnapshot(canvas:HTMLCanvasElement,camera:THREE.PerspectiveCamera) {
    const {width,height}=this.canvas,aspect=canvas.width/canvas.height;
    const hidden=[this.course.marker,this.drone?.trail,this.draftOutline,this.photoGroup,
      this.walker.avatar,this.remoteAvatars,this.selectedOutline,this.markerGroup,this.travelPin,this.drone?.model]
      .filter((item):item is NonNullable<typeof item>=>!!item && item.visible);
    const w=Math.min(width,height*aspect),h=w/aspect;
    try {
      hidden.forEach(o=>o.visible=false);
      this.renderer.setViewport(0,0,w/this.renderer.getPixelRatio(),h/this.renderer.getPixelRatio());
      this.renderer.render(this.world.scene,camera);
      canvas.getContext('2d')!.drawImage(this.canvas,0,height-h,w,h,0,0,canvas.width,canvas.height);
    } finally {
      hidden.forEach(o=>o.visible=true);
      this.renderer.setViewport(0,0,width/this.renderer.getPixelRatio(),height/this.renderer.getPixelRatio());
      // Restore the background before a continuous window pan repaints the dialog.
      if(this.movementLocks.has('study')) this.drawScene(performance.now());
      else this.render();
    }
  }

  reset() {
    this.setViewMode('default');
    this.entranceView = false;
    this.target.copy(this.avatarAnchor);
    this.yaw = this.flat || this.comparing ? 0 : defaultYaw;
    this.pitch = defaultPitch;
    this.span = 52 / Math.min(1, this.host.clientWidth / Math.max(1, this.host.clientHeight));
    this.render();
  }

  showOverview() {
    this.setViewMode('default');
    this.entranceView = false;
    this.target.set(this.overview.center[0], 2, -this.overview.center[1]);
    this.span = this.overview.span;
    this.render();
  }

  lookAtGround([x,y]: Point) {
    if (this.mode==='drone') return;
    this.setViewMode('default');
    this.entranceView = false;
    this.target.set(x,groundHeight(this.model.terrain,x,y),-y);
    this.yaw = 0;
    this.pitch = 1.42;
    this.span = 130 / Math.min(1,this.host.clientWidth / Math.max(1,this.host.clientHeight));
    this.render();
  }

  focusFixture([x,y]: Point, width: number, height: number) {
    if (this.mode==='drone') return;
    this.entranceView = false;
    this.target.set(x,groundHeight(this.model.terrain,x,y)+height*.45,-y);
    this.yaw = 0;
    this.pitch = 0.42;
    this.span = Math.max(minimumSpan,Math.max(width,height)*3) /
      Math.min(1,this.host.clientWidth / Math.max(1,this.host.clientHeight));
    this.render();
  }

  focusEntrance(entrance: BuildingEntrance) {
    if (this.mode==='drone') return;
    this.setViewMode('default');
    const [x,y] = entrance.point, [nx,ny] = entrance.normal;
    this.entranceView = !!entrance.portal;
    const size = this.entranceView ? Math.max(14,entrance.width*2.8) : 63;
    const height = this.entranceView ? size*.28 : entrance.height*.55;
    this.target.set(x,entrance.base+height,-y);
    this.yaw = Math.atan2(nx,-ny) + (entrance.portal ? .13 : 0);
    this.pitch = entrance.portal ? .19 : .30;
    this.span = size / Math.min(1,this.host.clientWidth / Math.max(1,this.host.clientHeight));
    this.render();
  }

  entrancesOf(building: Building) {
    return this.world.doors.entrances.filter((entry) => entry.building.id === building.id);
  }

  nearbyEntrance() {
    if (this.flat || this.mode==='drone' || this.walker.mode!=='walk') return null;
    const [x,y] = this.position;
    let best: BuildingEntrance | null = null, nearest = 6;
    for (const entrance of this.world.doors.entrances) {
      const [nx,ny] = entrance.normal;
      if ((x-entrance.point[0])*nx + (y-entrance.point[1])*ny < -(entrance.recess?.depth ?? .5)) continue;
      const distance = Math.min(
        Math.hypot(x-entrance.approach[0],y-entrance.approach[1]),
        Math.hypot(x-entrance.point[0],y-entrance.point[1]),
      );
      if (distance < nearest) {
        nearest = distance;
        best = entrance;
      }
    }
    return best;
  }

  setDraftOutline(points: Point[]) {
    this.draftOutline.geometry.dispose();
    this.draftOutline.geometry = new THREE.BufferGeometry().setFromPoints(points.map(([x,y]) =>
      new THREE.Vector3(x,this.flat ? 1.8 : groundHeight(this.model.terrain,x,y) + 1.8,-y)));
    this.setMarkers(points);
  }

  setPhotoGuide(point: Point | null, bearing: number | null, buildings: readonly Building[], layer?:THREE.Scene) {
    this.photoLayer=layer;
    const scene=layer ?? (this.flat ? this.imagery : this.comparison) ?? this.world.scene;
    if (scene!==this.photoGroup.parent) scene.add(this.photoGroup);
    this.photoDirection = null;
    for (const object of this.photoGroup.children) {
      if (object instanceof THREE.Line || (object instanceof THREE.Mesh && object !== this.photoPin)) object.geometry.dispose();
    }
    this.photoGroup.clear();
    const addLine = (points: THREE.Vector3[]) => {
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points),this.photoMaterial);
      line.renderOrder = 10;
      this.photoGroup.add(line);
    };
    if (point) {
      const [x,y] = point;
      const height = this.flat ? 3 : groundHeight(this.model.terrain,x,y) + 4;
      this.photoPin.position.set(x,height,-y);
      this.photoPin.renderOrder = 11;
      this.photoGroup.add(this.photoPin);
      if (bearing !== null) {
        const angle = bearing * Math.PI / 180;
        this.photoDirection = new THREE.Vector3(Math.sin(angle)*24,0,-Math.cos(angle)*24);
      }
    }
    for (const building of buildings) {
      for (const {polygon:[shell,...holes],top} of this.roofPlanes(building)) {
        const height = this.flat ? 2 : top + 0.3;
        const ring = (points: Point[]) => points.map(([x,y]) => new THREE.Vector2(x,y));
        const contour = ring(shell), cutouts = holes.map(ring);
        const triangles = THREE.ShapeUtils.triangulateShape(contour,cutouts);
        const vertices = [...contour,...cutouts.flat()];
        const positions = triangles.flatMap((triangle) => triangle.flatMap((index) =>
          [vertices[index].x,height,-vertices[index].y]));
        const fill = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute(positions,3)),this.photoFill);
        fill.renderOrder = 9;
        this.photoGroup.add(fill);
        for (const edge of [shell,...holes]) {
          addLine([...edge,edge[0]].map(([x,y]) => new THREE.Vector3(x,height,-y)));
        }
      }
    }
    this.render();
  }

  setTravelMarker(point: Point | null) {
    this.travelPin.visible = point !== null;
    if (point) this.travelPin.position.set(point[0],groundHeight(this.model.terrain,...point)+4,-point[1]);
    this.render();
  }

  private drawPhotoArrow(width: number, height: number) {
    this.photoArrow.hidden = !this.photoDirection;
    if (!this.photoDirection) return;
    const start = this.photoPin.position.clone().project(this.camera);
    const end = this.photoPin.position.clone().add(this.photoDirection).project(this.camera);
    const dx = (end.x-start.x)*width/2, dy = (start.y-end.y)*height/2;
    this.photoArrow.style.left = `${(start.x+1)*width/2}px`;
    this.photoArrow.style.top = `${(1-start.y)*height/2}px`;
    this.photoArrow.style.width = `${Math.max(54,Math.min(180,Math.hypot(dx,dy)))}px`;
    this.photoArrow.style.transform = `translateY(-50%) rotate(${Math.atan2(dy,dx)}rad)`;
  }

  get position() {
    return this.walker.position;
  }

  get seated() {
    return this.walker.seated;
  }

  get motion() { return this.walker.motion; }

  get travelMode() { return this.walker.mode; }
  get viewMode() { return this.mode; }
  get droneDeployed() { return this.drone?.deployed ?? false; }
  get dronePoint() { return this.drone?.deployed ? this.drone.point : undefined; }
  get droneAltitude() { return this.drone?.deployed ? this.drone.altitude : undefined; }
  get droneHeight() { return this.drone?.deployed ? this.drone.position.y : undefined; }
  get droneTrail() { return this.drone?.trail.visible ?? false; }
  get nearFlightHost() {
    const host=this.courseHost;
    return this.canAct && !!host && Math.hypot(host.point[0]-this.position[0],host.point[1]-this.position[1])<9;
  }
  get canAct() { return !this.movementLocks.size && !this.flat && this.mode!=='drone' && this.walker.mode==='walk'; }
  get photographing() { return !!this.photo; }

  private get canMoveDrone() {
    return !this.course.countdown && !this.movementLocks.has('map') && !this.movementLocks.has('share') && !this.movementLocks.has('study') && !this.movementLocks.has('interaction');
  }

  get canUseDirectionControls() {
    return !this.flat && (this.mode==='drone' ? this.canMoveDrone : !this.movementLocks.size);
  }

  setMovementLock(lock: 'map'|'interaction'|'photo'|'share'|'compare'|'study', locked: boolean) {
    if (locked===this.movementLocks.has(lock)) return;
    if (locked) this.movementLocks.add(lock);
    else this.movementLocks.delete(lock);
    this.walker.release();
    this.drone?.release();
    this.resetJoystick();
    this.render();
  }

  setPhotoOptions(options?: {people:boolean; drone:boolean}) {
    if (!!options!==this.photographing) this.setMovementLock('photo',!!options);
    this.photo=options;
    this.host.toggleAttribute('data-photographing',!!options);
    this.render();
  }

  async takePhoto() {
    this.drawFrame();
    return new Promise<Blob>((resolve,reject)=>this.canvas.toBlob((blob)=>{
      if (blob) resolve(blob);
      else reject(new Error('无法生成照片。'));
    },'image/png'));
  }

  setTravelMode(mode: TravelMode) {
    if (this.movementLocks.size || this.flat || this.mode==='drone') return false;
    return this.walker.setTravel(mode);
  }

  setViewMode(mode: ViewMode) {
    if (mode===this.mode) return true;
    if ((this.flat || this.comparing) && mode!=='default') return false;
    this.resetJoystick();
    this.walker.release();
    if (this.mode==='default') this.previousView={yaw:this.yaw,pitch:this.pitch};
    if (this.mode==='drone') {
      if (this.course.active) this.course.clear();
      this.flightView={yaw:this.yaw,pitch:this.pitch,fov:this.perspective.fov};
      this.drone?.hover();
    }
    this.mode=mode;
    if (mode==='default') {
      this.target.copy(this.avatarAnchor);
      this.yaw=this.previousView.yaw;
      this.pitch=this.previousView.pitch;
    } else if (mode==='first-person') {
      this.yaw=this.walker.avatar.rotation.y;
      this.pitch=.1;
      this.perspective.fov=62;
    } else {
      if (!this.drone) {
        this.drone=new DroneFlight(this.model,createFlightCollision(this.model,this.world.groups),()=>this.yaw,()=>{
          const result=this.course.update(this.drone!.position);
          if (result) {
            this.drone!.hover();
            this.onFlightEvent({result,course:this.course.id});
          }
          this.render();
        },(crash)=>{
          const racing=this.course.active;
          this.recallDrone();
          this.onFlightEvent({crash,racing});
        });
        this.world.scene.add(this.drone.model,this.drone.trail);
      }
      const flight=this.flightView ?? {yaw:this.yaw,pitch:.52,fov:62};
      this.yaw=flight.yaw;
      this.pitch=flight.pitch;
      this.perspective.fov=flight.fov;
      if (!this.drone.deployed) this.drone.launch(this.walker.position);
      this.drone.resume();
    }
    this.walker.avatar.visible=!this.flat && mode!=='first-person';
    this.host.dataset.viewMode=mode;
    this.render();
    return true;
  }

  recallDrone() {
    if (!this.drone?.deployed) return;
    if (this.mode==='drone') this.reset();
    this.drone.recall();
    this.flightView=undefined;
    this.render();
  }

  toggleDroneTrail() {
    if (!this.drone?.deployed) return;
    this.drone.toggleTrail();
    this.render();
  }

  startFlightCourse(difficulty:FlightDifficulty) {
    if (!this.nearFlightHost || !this.setViewMode('drone')) return false;
    const drone=this.drone!, host=this.courseHost!.point;
    drone.launch([host[0]-17.2,host[1]-4.8],flightRoutes[difficulty].launch);
    this.yaw=0;
    this.pitch=.22;
    this.perspective.fov=62;
    this.course.start(drone.position,difficulty);
    this.render();
    return true;
  }

  dismissFlightCourse() {
    if (this.course.active) this.recallDrone();
    this.course.clear();
    this.render();
  }

  get shareCenter():Point {
    return this.mode==='drone' ? this.drone!.point : [this.target.x,-this.target.z];
  }

  sharePosition() {
    return this.walker.resolveView(this.model,this.position,this.yaw,this.mode==='first-person' ? this.pitch : 0,this.motion.floor);
  }

  resolveSharePoint(point:Point,yaw:number,pitch:number,floor?:number) {
    return this.walker.resolveView(this.model,point,yaw,pitch,floor);
  }

  enterView(pose:SharedView) {
    const v=this.walker.resolveView(this.model,pose.point,pose.yaw,pose.pitch,pose.floor);
    if (!v || !this.walker.teleport(v.point,v.floor)) return false;
    this.walker.avatar.rotation.y=v.yaw;
    this.setViewMode('first-person');
    this.yaw=v.yaw;
    this.pitch=v.pitch;
    this.render();
    return true;
  }

  restoreMotion(motion: Motion) {
    if (!this.walker.teleport(motion.point,motion.floor)) return;
    this.walker.avatar.rotation.y = motion.yaw;
    this.walker.setTravel(motion.travel ?? 'walk');
    this.walker.sit(motion.pose === 'sitting');
    this.render();
  }

  wave() { if (this.canAct) this.walker.wave(); }

  addRemoteAvatars(group: THREE.Group) {
    this.remoteAvatars=group;
    this.world.scene.add(group);
  }

  setPlayerName(name: string) {
    this.setPlayerLabel('local',name,this.walker.avatar.position,0);
    this.render();
  }

  setPlayerLabel(id: string, name: string, position: THREE.Vector3, height: number) {
    const existing=this.playerLabels.get(id);
    const label=existing?.label ?? document.createElement('span');
    if (!existing) {
      label.className='player-label';
      label.dataset.player=id;
      label.hidden=true;
      document.getElementById('player-labels')!.append(label);
    }
    if (label.textContent!==name) label.textContent=name;
    if (existing) existing.height=height;
    else this.playerLabels.set(id,{label,position,height});
  }

  removePlayerLabel(id: string) {
    const player = this.playerLabels.get(id);
    if (!player) return;
    clearTimeout(player.speechTimer);
    player.label.remove();
    this.playerLabels.delete(id);
  }

  showPlayerSpeech(id: string, text: string) {
    const player = this.playerLabels.get(id);
    if (!player) return;
    clearTimeout(player.speechTimer);
    player.label.dataset.speech = text;
    player.speechTimer = window.setTimeout(() => { delete player.label.dataset.speech; },5000);
  }

  private drawPlayerLabels() {
    const occupied: [number,number,number][]=[];
    for (const [id,{label,position,height}] of this.playerLabels) {
      const local=id==='local';
      const offset=local ? nameplateHeight(this.walker.mode,this.walker.motion.pose) : height;
      const point=this.screenPoint([position.x,-position.z],position.y+offset);
      label.hidden=this.flat || this.photo?.people===false || !point.visible || (local && this.mode==='first-person');
      if (label.hidden) continue;
      const half=Math.min(74,label.textContent!.length*5.5+8);
      let top=point.y-(local && this.mode==='default' ? 11 : 0);
      while (occupied.some(([x,y,width])=>Math.abs(point.x-x)<half+width && Math.abs(top-y)<19)) top-=19;
      if (top<19) { label.hidden=true; continue; }
      label.style.left=`${point.x}px`;
      label.style.top=`${top}px`;
      occupied.push([point.x,top,half]);
    }
  }

  refreshAvatars() { this.render(); }

  toggleSit() {
    if (this.canAct) this.walker.sit(!this.walker.seated);
  }

  teleport(point: Point) {
    if (this.photographing || this.flat || this.mode==='drone' || !this.walker.teleport(point)) return false;
    this.reset();
    this.canvas.focus({ preventScroll: true });
    return true;
  }

  setRunSpeed(speed: number) {
    this.walker.runSpeed = speed;
  }

  canLand(point: Point) {
    return this.walker.permits(point);
  }

  resetDirection() {
    if (this.course.countdown) return;
    this.yaw = this.flat || this.comparing ? 0 : defaultYaw;
    this.render();
  }

  get angle() {
    return this.yaw;
  }

  rotate(angle = Math.PI / 5) {
    if (this.flat || this.comparing || this.course.countdown) return;
    this.yaw = (this.yaw + angle) % (Math.PI * 2);
    this.render();
  }

  tilt(delta: number) {
    if (this.flat || this.comparing || this.course.countdown) return;
    const [minimum,maximum] = this.mode==='first-person' ? [-maxPitch,maxPitch] : this.mode==='drone' ? [-.6,1.28] : [.24,1.42];
    this.pitch = THREE.MathUtils.clamp(this.pitch + delta,minimum,maximum);
    this.render();
  }

  zoom(factor: number, cursor?: [number, number]) {
    if (this.course.countdown) return;
    if (this.mode!=='default') {
      this.perspective.fov=THREE.MathUtils.clamp(this.perspective.fov*factor,32,88);
      this.render();
      return;
    }
    this.updateCamera();
    const before = cursor && this.unproject(...cursor);
    this.span = Math.max(this.entranceView ? 12 : minimumSpan, Math.min(maximumSpan, this.span * factor));
    if (this.span > 75) this.entranceView = false;
    this.updateCamera();
    if (cursor && before) {
      const after = this.unproject(...cursor);
      if (after) this.target.add(before.sub(after));
    }
    this.clampTarget();
    this.render();
  }

  private pan(dx: number, dy: number) {
    const scale = this.span / Math.max(1, this.host.clientHeight);
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const depth = new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    this.target.addScaledVector(right, -dx * scale);
    this.target.addScaledVector(depth, -dy * scale / Math.sin(this.viewPitch));
    this.clampTarget();
    this.render();
  }

  private clampTarget() {
    this.target.x = THREE.MathUtils.clamp(this.target.x, this.overview.center[0] - 1600, this.overview.center[0] + 1600);
    this.target.z = THREE.MathUtils.clamp(this.target.z, -this.overview.center[1] - 1300, -this.overview.center[1] + 1300);
  }

  setContext(visible: boolean) {
    this.contextVisible = visible;
    this.world.groups.forEach((group) => { group.mesh.visible = group.campus || visible; });
    const outside = this.imagery?.getObjectByName('reference-outside');
    if (outside) outside.visible = visible;
    this.render();
  }

  focus(building: Building) {
    if (this.mode==='drone') return;
    this.setViewMode('default');
    this.entranceView = false;
    this.target.set(building.center[0], building.base + building.height / 2, -building.center[1]);
    const aspect = this.host.clientWidth / Math.max(1, this.host.clientHeight);
    this.span = Math.max(300, Math.sqrt(building.area) * 3.4 / Math.min(1, aspect));
    this.render();
  }

  highlight(building: Building | null) {
    this.selected = building;
    const coordinates: number[] = [];
    if (building) {
      for (const {polygon,top} of this.roofPlanes(building)) {
        const height = (point: Point) => this.flat ? 1.2 : building.status === 'demolished'
          ? groundHeight(this.model.terrain,...point)+1.2 : top + 0.16;
        for (const ring of polygon) {
          for (let i = 1; i < ring.length; i++) {
            const [a, b] = [ring[i - 1], ring[i]];
            coordinates.push(a[0], height(a), -a[1], b[0], height(b), -b[1]);
          }
        }
      }
    }
    this.selectedOutline.geometry.dispose();
    this.selectedOutline.geometry = new THREE.BufferGeometry().setAttribute(
      'position', new THREE.Float32BufferAttribute(coordinates, 3),
    );
    this.render();
  }

  private roofPlanes(building: Building) {
    if (this.flat || !building.model || building.status === 'demolished') {
      return building.polygons.map((polygon) => ({polygon,top:building.base+building.height}));
    }
    const scale = modelScale(building);
    return building.model.volumes.filter(({top}) => top >= 2.5).flatMap((volume) =>
      volumePolygons(building,volume).map((polygon) => ({polygon,top:building.base+(volume.top+(volume.roofRise ?? 0))*scale})));
  }

  screenPosition(building: Building) {
    return this.screenPoint(building.center,building.base + building.height + 11);
  }

  screenPoint([x,y]: Point, height = groundHeight(this.model.terrain,x,y)+4) {
    const v = new THREE.Vector3(x,this.flat ? 2 : height,-y).project(this.camera);
    return {
      x: (v.x + 1) * this.host.clientWidth / 2,
      y: (1 - v.y) * this.host.clientHeight / 2,
      visible: Math.abs(v.x) < 0.91 && Math.abs(v.y) < 0.87 && Math.abs(v.z) < 1,
    };
  }

  loadImagery(scene: THREE.Scene) {
    this.setImageryMode(false);
    this.imagery?.traverse((object) => {
      if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments) {
        object.geometry.dispose();
        if (object.material instanceof THREE.MeshBasicMaterial) object.material.map?.dispose();
        object.material.dispose();
      }
    });
    this.imagery = scene;
    this.setContext(this.contextVisible);
    this.setImageryMode(true);
  }

  setImageryMode(visible: boolean) {
    if ((visible && !this.imagery) || visible === this.flat) return;
    if (visible) this.setViewMode('default');
    const previous = this.flat ? this.imagery : this.world.scene;
    previous?.remove(this.selectedOutline);
    previous?.remove(this.markerGroup);
    if (visible) this.savedYaw = this.yaw;
    this.flat = visible;
    this.walker.setEnabled(!visible);
    document.getElementById('walk-controls')!.hidden=visible;
    this.yaw = visible ? 0 : this.savedYaw;
    (this.flat ? this.imagery : this.world.scene)?.add(this.selectedOutline, this.markerGroup, this.photoGroup);
    this.highlight(this.selected);
    this.setMarkers(this.markers);
  }

  setMarkers(points: Point[]) {
    this.markers = points;
    this.markerGroup.clear();
    for (const [x, y] of points) {
      const icon = new THREE.Mesh(this.markerGeometry, this.markerMaterial);
      icon.position.set(x, this.flat ? 3 : groundHeight(this.model.terrain, x, y) + 4, -y);
      this.markerGroup.add(icon);
    }
    this.render();
  }

  get comparing() { return !!this.beforeComparison; }

  // The public comparison shares the main orthographic camera, never the editor's overlays.
  compare(layer:'model'|'satellite'|undefined, imagery?:THREE.Scene) {
    if (!layer) {
      const previous=this.beforeComparison;
      if (!previous) return;
      this.beforeComparison=undefined;
      this.comparison=undefined;
      delete this.host.dataset.comparison;
      this.setMovementLock('compare',false);
      this.yaw=previous.yaw;
      this.pitch=previous.pitch;
      this.setViewMode(previous.mode);
      if(previous.mode==='first-person') this.pitch=previous.firstPitch;
    } else {
      if (!this.comparing) {
        const mode=this.mode,firstPitch=this.pitch;
        const droneCenter=mode==='drone' ? this.shareCenter : undefined;
        this.setViewMode('default');
        if (droneCenter) this.target.set(droneCenter[0],2,-droneCenter[1]);
        this.beforeComparison={mode,yaw:this.yaw,pitch:this.pitch,firstPitch};
        this.setMovementLock('compare',true);
      }
      this.entranceView=false;
      this.yaw=0;
      this.host.dataset.comparison=layer;
      this.comparison=layer==='satellite' ? imagery : undefined;
    }
    this.render();
  }

  private get viewPitch() {
    // A tilted view displaces an elevated pin relative to the terrain under it.
    return this.flat || this.comparing || this.photoGroup.children.length ? Math.PI / 2 - 0.0001 : this.pitch;
  }

  private get camera() { return this.mode==='default' ? this.orthographic : this.perspective; }

  private updateCamera() {
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    if (this.mode!=='default') {
      const camera=this.perspective;
      camera.aspect=width/height;
      const x=Math.sin(this.yaw)*Math.cos(this.pitch), y=Math.sin(this.pitch), z=Math.cos(this.yaw)*Math.cos(this.pitch);
      if (this.mode==='drone') {
        const point=this.drone!.position;
        camera.position.copy(point).add(new THREE.Vector3(x*12,y*12+1.8,z*12));
        if (this.pitch<0) camera.position.y=Math.max(camera.position.y,
          groundHeight(this.model.terrain,camera.position.x,-camera.position.z)+1.35);
        camera.lookAt(point.x-x*2,point.y-.25+Math.max(0,-this.pitch)*7,point.z-z*2);
      } else {
        const eye=travelModes[this.walker.mode].eye-(this.walker.seated ? .7 : 0);
        camera.position.copy(this.avatarAnchor).add(new THREE.Vector3(0,eye,0));
        camera.lookAt(camera.position.x-x,camera.position.y-y,camera.position.z-z);
      }
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      return;
    }
    const camera=this.orthographic;
    const half = this.span / 2;
    camera.left = -half * width / height;
    camera.right = -camera.left;
    camera.top = half;
    camera.bottom = -half;
    camera.near = 0.1;
    camera.far = 6500;
    const radius = !this.flat && this.entranceView ? 7 : 3100;
    camera.position.copy(this.target).add(new THREE.Vector3(
      Math.sin(this.yaw) * Math.cos(this.viewPitch) * radius,
      Math.sin(this.viewPitch) * radius,
      Math.cos(this.yaw) * Math.cos(this.viewPitch) * radius,
    ));
    camera.lookAt(this.target);
    this.world.weather.overviewTarget.copy(this.target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  render() {
    if (this.framePending) return;
    this.framePending = true;
    requestAnimationFrame(() => {
      this.framePending = false;
      this.drawFrame();
    });
  }

  private ambientFrame=0;
  private lastSceneDraw=0;

  // Camera frames take priority. Rain, snow and swans share one idle loop.
  private readonly redrawAmbient=(now:number)=>{
    this.ambientFrame=0;
    if (this.framePending || this.flat || this.comparison || this.photoLayer) return;
    if (now-this.lastSceneDraw>=1000/24) this.drawScene(now);
    else this.ambientFrame=requestAnimationFrame(this.redrawAmbient);
  };

  private drawScene(now:number) {
    this.lastSceneDraw=now;
    if (!this.flat && !this.comparison && !this.photoLayer) {
      const {swans,weather}=this.world;
      const swimming=swans?.inView(this.camera);
      if (swimming) swans?.swim(now*.001);
      if ((swimming || weather.enabled) && !this.ambientFrame) {
        this.ambientFrame=requestAnimationFrame(this.redrawAmbient);
      }
    }
    this.renderer.render(this.photoLayer ?? (this.flat ? this.imagery : this.comparison) ?? this.world.scene,this.camera);
  }

  private drawFrame() {
    this.updateCamera();
    const width=this.host.clientWidth, height=this.host.clientHeight;
    if (width!==this.size[0] || height!==this.size[1]) {
      this.size=[width,height];
      this.renderer.setSize(width,height,false);
    }
    const people=this.photo?.people!==false;
    this.walker.avatar.visible=!this.flat && this.mode!=='first-person' && people;
    if (this.remoteAvatars) this.remoteAvatars.visible=people;
    if (this.drone) this.drone.model.visible=this.drone.deployed && this.photo?.drone!==false;
    // Keep the GPS marker small enough to see the path underneath when zoomed in.
    if (this.photoPin.parent) this.photoPin.scale.setScalar(this.span * 3 / Math.max(1,height));
    this.drawScene(performance.now());
    this.drawPlayerLabels();
    this.drawPhotoArrow(width,height);
    this.afterDraw();
  }

  private setRay(x: number, y: number) {
    const rect = this.canvas.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(
      ((x - rect.left) / rect.width) * 2 - 1, 1 - ((y - rect.top) / rect.height) * 2,
    ), this.camera);
  }

  private unproject(x: number, y: number) {
    this.setRay(x, y);
    return this.ray.ray.intersectPlane(floorPlane, new THREE.Vector3());
  }

  private pick(x: number, y: number) {
    this.setRay(x, y);
    const ground = this.flat || this.photoLayer || this.comparison
      ? this.ray.ray.intersectPlane(floorPlane, new THREE.Vector3())
      : this.ray.intersectObject(this.world.terrain, true)[0]?.point;
    if (ground) {
      const point: Point = [ground.x, -ground.z];
      if (this.onGround(point)) return;
      if (this.flat) {
        const match = this.model.buildings.find((building) => !building.duplicateOf && building.status !== 'demolished' &&
          (building.campus || this.contextVisible) && building.polygons
          .some(([shell, ...holes]) => insideRing(point, shell) && !holes.some((hole) => insideRing(point, hole))));
        if (match) this.onPick(match);
        return;
      }
    }
    const groups = this.world.groups.filter((group) => group.mesh.visible);
    const hit = this.ray.intersectObjects(groups.map((group) => group.mesh), false)[0];
    const doors = this.world.doors;
    const door = this.ray.intersectObject(doors.mesh,false)[0];
    if (door?.faceIndex != null && (!hit || door.distance <= hit.distance+.06)) {
      const index = doors.ends.findIndex((end) => door.faceIndex! < end);
      if (index>=0) {
        const entrance=doors.entrances[index];
        this.onPick(entrance.building);
        return;
      }
    }
    if (!hit || hit.faceIndex == null) return;
    const group = groups.find((item) => item.mesh === hit.object);
    const index = group?.ends.findIndex((end) => hit.faceIndex! < end) ?? -1;
    if (group && index >= 0) this.onPick(group.buildings[index]);
  }

  private bind() {
    const pointers = new Map<number, Point>();
    let dragged = false;
    const joystick=document.getElementById('touch-joystick')!;
    let joystickPointer: number|undefined;
    const setStick=(stick?: Point)=>{
      if (this.mode==='drone') this.drone?.setStick(stick);
      else this.walker.setStick(stick);
    };
    this.resetJoystick=()=>{
      if (joystickPointer===undefined) return;
      const pointer=joystickPointer;
      joystickPointer=undefined;
      if (joystick.hasPointerCapture(pointer)) joystick.releasePointerCapture(pointer);
      joystick.style.removeProperty('--stick-x');
      joystick.style.removeProperty('--stick-y');
      setStick();
    };
    const steer=(event:PointerEvent)=>{
      if (joystickPointer!==event.pointerId) return;
      if (!this.canUseDirectionControls) { this.resetJoystick(); return; }
      const bounds=joystick.getBoundingClientRect();
      const distance=bounds.width*.34;
      if (!distance) { this.resetJoystick(); return; }
      const x=(event.clientX-bounds.left-bounds.width/2)/distance;
      const y=(event.clientY-bounds.top-bounds.height/2)/distance;
      const length=Math.hypot(x,y);
      const magnitude=THREE.MathUtils.clamp((length-.12)/.88,0,1);
      const factor=magnitude/(length || 1);
      joystick.style.setProperty('--stick-x',`${x*factor*distance}px`);
      joystick.style.setProperty('--stick-y',`${y*factor*distance}px`);
      setStick(magnitude ? [x*factor,-y*factor] : undefined);
    };
    joystick.addEventListener('pointerdown',(event)=>{
      if (event.button!==0 || joystickPointer!==undefined || !this.canUseDirectionControls) return;
      event.preventDefault();
      joystick.setPointerCapture(event.pointerId);
      joystickPointer=event.pointerId;
      steer(event);
    });
    joystick.addEventListener('pointermove',steer);
    for (const name of ['pointerup','pointercancel','lostpointercapture'] as const) {
      joystick.addEventListener(name,(event)=>{ if (joystickPointer===event.pointerId) this.resetJoystick(); });
    }
    joystick.addEventListener('contextmenu',(event)=>event.preventDefault());
    const bindControl = (button: HTMLButtonElement, direction: Direction|'rise'|'descend') => {
      const move = (source: number,down: boolean) => {
        if (down && !this.canUseDirectionControls) return;
        if (this.mode==='drone') this.drone?.setInput(source,direction,down);
        else if (direction!=='rise' && direction!=='descend') this.walker.setDirection(source,direction,down);
      };
      button.addEventListener('pointerdown',(event)=>{
        event.preventDefault();
        button.setPointerCapture(event.pointerId);
        move(event.pointerId,true);
      });
      for (const name of ['pointerup','pointercancel','lostpointercapture'] as const) {
        button.addEventListener(name,(event)=>move(event.pointerId,false));
      }
      button.addEventListener('click',(event)=>{
        if (event.detail!==0 || !this.canUseDirectionControls) return;
        if (this.mode==='drone') this.drone?.nudge(direction);
        else if (direction!=='rise' && direction!=='descend') this.walker.nudge(direction);
      });
    };
    document.querySelectorAll<HTMLButtonElement>('[data-walk]').forEach((button)=>bindControl(button,button.dataset.walk as Direction));
    document.querySelectorAll<HTMLButtonElement>('[data-flight]').forEach((button)=>bindControl(button,button.dataset.flight as 'rise'|'descend'));
    const releaseInput=()=>{ this.resetJoystick(); this.walker.release(); this.drone?.release(); };
    window.addEventListener('blur',releaseInput);
    document.addEventListener('visibilitychange',()=>{ if (document.hidden) releaseInput(); });
    this.canvas.addEventListener('contextmenu', (event) => event.preventDefault());
    this.canvas.addEventListener('wheel', (event) => {
      event.preventDefault();
      this.zoom(Math.exp(THREE.MathUtils.clamp(event.deltaY, -150, 150) * 0.0028), [event.clientX, event.clientY]);
    }, { passive: false });
    const labels=document.getElementById('map-labels')!;
    const beginGesture = (event:PointerEvent) => {
      dragged = pointers.size > 0 || event.button !== 0;
      pointers.set(event.pointerId, [event.clientX, event.clientY]);
      // Keep native taps on labels. Transfer capture to the canvas once
      // the finger starts dragging, or a second finger starts a pinch.
      if (dragged) {
        for (const id of pointers.keys()) this.canvas.setPointerCapture(id);
      } else if (event.currentTarget===this.canvas) this.canvas.setPointerCapture(event.pointerId);
      this.canvas.classList.add('dragging');
    };
    this.canvas.addEventListener('pointerdown', beginGesture);
    labels.addEventListener('pointerdown', event=>{
      if (this.mode==='first-person' && event.pointerType==='touch') beginGesture(event);
    });
    const moveGesture = (event:PointerEvent) => {
      const previous = pointers.get(event.pointerId);
      if (!previous) return;
      const next: Point = [event.clientX, event.clientY];
      const [dx, dy] = [next[0] - previous[0], next[1] - previous[1]];
      const touchLook = this.mode==='first-person' && event.pointerType==='touch';
      // Measure the initial tap tolerance from contact, even on high refresh rate screens.
      if (touchLook && !dragged && Math.abs(dx)+Math.abs(dy)<=2) return;
      pointers.set(event.pointerId, next);
      const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
      if (other) {
        dragged = true;
        const before = Math.hypot(previous[0] - other[0], previous[1] - other[1]);
        const after = Math.hypot(next[0] - other[0], next[1] - other[1]);
        if (before > 5 && after > 5) this.zoom(before / after, [(next[0] + other[0]) / 2, (next[1] + other[1]) / 2]);
        if (this.mode==='default') this.pan(dx/2,dy/2);
      } else if (dragged || Math.abs(dx) + Math.abs(dy) > 2) {
        dragged = true;
        if (this.comparing || this.flat) this.pan(dx,dy);
        else if (this.mode!=='default' || event.pointerType==='touch' || (event.buttons & 2) || event.shiftKey) {
          // Looking around with a thumb turns the gaze towards the swipe.
          // Orbit controls drag the scene in the opposite direction.
          const direction = touchLook ? -1 : 1;
          this.rotate(direction * dx * 0.011);
          this.tilt(-direction * dy * 0.008);
        } else this.pan(dx, dy);
      }
      if (dragged && event.currentTarget===labels) this.canvas.setPointerCapture(event.pointerId);
    };
    const finish = (event: PointerEvent) => {
      const wasDown = pointers.delete(event.pointerId);
      if (!pointers.size) this.canvas.classList.remove('dragging');
      if (wasDown && !dragged && event.currentTarget===this.canvas && event.type==='pointerup' && !this.movementLocks.size) {
        this.pick(event.clientX,event.clientY);
      }
    };
    for (const layer of [this.canvas,labels]) {
      layer.addEventListener('pointermove',moveGesture);
      layer.addEventListener('pointerup',finish);
      layer.addEventListener('pointercancel',finish);
    }
    this.canvas.addEventListener('lostpointercapture', finish);
    window.addEventListener('keydown', (event) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.target instanceof Element && (event.target.closest('input, textarea, select, [contenteditable], dialog') ||
        (event.target.closest('button') && event.key.toLowerCase()!=='f'))) return;
      if (this.mode==='drone') {
        if (event.key==='Escape') {
          this.setViewMode('default');
          event.preventDefault();
          return;
        }
        if (this.course.countdown) {
          event.preventDefault();
          return;
        }
        if (!event.repeat && this.canMoveDrone && this.drone?.handleKey(event.key,true)) {
          event.preventDefault();
          return;
        }
      }
      if (!this.movementLocks.size && !event.repeat && event.key.toLowerCase() === 'f') {
        const entrance = this.nearbyEntrance();
        if (this.onInteract(entrance)) {
          this.walker.release();
          event.preventDefault();
        }
        return;
      }
      if (!this.movementLocks.size && this.mode!=='drone' && this.walker.handleKey(event.key, true, event.shiftKey)) {
        event.preventDefault();
        return;
      }
      const actions: Record<string, () => void> = {
        q: () => this.rotate(-0.2), e: () => this.rotate(0.2),
        '+': () => this.zoom(0.8), '=': () => this.zoom(0.8), '-': () => this.zoom(1.25),
      };
      const action=actions[event.key.toLowerCase()];
      if (action) {
        event.preventDefault();
        action();
      }
    });
    window.addEventListener('keyup',(event)=>{
      if (this.mode==='drone') this.drone?.handleKey(event.key,false);
      else this.walker.handleKey(event.key,false,event.shiftKey);
    });
    this.canvas.addEventListener('blur',()=>{ this.walker.release(); this.drone?.release(); });
  }
}
