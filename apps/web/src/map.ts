import * as THREE from 'three';
import {modelScale, volumePolygons} from '../../../packages/contracts/architecture';
import type {BuildingEntrance} from '../../../packages/contracts/entrances';
import { groundHeight, insideRing, type Building, type CampusScene, type Point } from '../../../packages/contracts/scene';
import { createWorld } from './world';
import { CampusWalker } from './walk';

const defaultYaw = -0.52;
const defaultPitch = 0.86;
const minimumSpan = 25;
const maximumSpan = 2500;
const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

export class CampusMap {
  private readonly renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  private readonly camera = new THREE.OrthographicCamera();
  private readonly ray = new THREE.Raycaster();
  private readonly world: ReturnType<typeof createWorld>;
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
  private savedYaw = defaultYaw;
  private selected: Building | null = null;
  private markers: Point[] = [];
  private readonly markerGroup = new THREE.Group();
  private readonly photoGroup = new THREE.Group();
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

  constructor(
    private readonly host: HTMLElement,
    private readonly model: CampusScene,
    private readonly onPick: (building: Building) => void,
    private readonly afterDraw: () => void,
    private readonly onGround: (point: Point) => boolean,
    private readonly onEntrance: (entrance: BuildingEntrance) => boolean,
  ) {
    this.renderer.setPixelRatio(Math.min(1.65, window.devicePixelRatio));
    this.renderer.domElement.tabIndex = 0;
    this.renderer.domElement.setAttribute('aria-label', '三维校园。WASD 或方向键步行，Q、E 旋转镜头。');
    this.photoArrow.className = 'photo-direction';
    this.photoArrow.setAttribute('aria-hidden','true');
    this.photoArrow.hidden = true;
    host.append(this.renderer.domElement,this.photoArrow);
    this.world = createWorld(model);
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
    const west = Math.min(...model.boundary.map((p) => p[0]));
    const east = Math.max(...model.boundary.map((p) => p[0]));
    const south = Math.min(...model.boundary.map((p) => p[1]));
    const north = Math.max(...model.boundary.map((p) => p[1]));
    this.overview = { center: [(west + east) / 2, (south + north) / 2], span: Math.max(east - west, north - south) * 0.9 };
    this.span = this.overview.span;
    this.bind();
    new ResizeObserver(() => this.render()).observe(host);
    this.walker.setEnabled(true);
    this.reset();
  }

  private get canvas() {
    return this.renderer.domElement;
  }

  reset() {
    this.entranceView = false;
    this.target.copy(this.avatarAnchor);
    this.yaw = this.flat ? 0 : defaultYaw;
    this.pitch = defaultPitch;
    this.span = 178 / Math.min(1, this.host.clientWidth / Math.max(1, this.host.clientHeight));
    this.render();
  }

  showOverview() {
    this.entranceView = false;
    this.target.set(this.overview.center[0], 2, -this.overview.center[1]);
    this.span = this.overview.span;
    this.render();
  }

  lookAtGround([x,y]: Point) {
    this.entranceView = false;
    this.target.set(x,groundHeight(this.model.terrain,x,y),-y);
    this.yaw = 0;
    this.pitch = 1.42;
    this.span = 130 / Math.min(1,this.host.clientWidth / Math.max(1,this.host.clientHeight));
    this.render();
  }

  focusFixture([x,y]: Point, width: number, height: number) {
    this.entranceView = false;
    this.target.set(x,groundHeight(this.model.terrain,x,y)+height*.45,-y);
    this.yaw = 0;
    this.pitch = 0.42;
    this.span = Math.max(minimumSpan,Math.max(width,height)*3) /
      Math.min(1,this.host.clientWidth / Math.max(1,this.host.clientHeight));
    this.render();
  }

  focusEntrance(entrance: BuildingEntrance) {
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
    if (this.flat) return null;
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

  setPhotoGuide(point: Point | null, bearing: number | null, buildings: readonly Building[]) {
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

  toggleSit() {
    if (!this.flat) this.walker.sit(!this.walker.seated);
  }

  teleport(point: Point) {
    if (this.flat || !this.walker.teleport(point)) return false;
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
    this.yaw = this.flat ? 0 : defaultYaw;
    this.render();
  }

  get angle() {
    return this.yaw;
  }

  rotate(angle = Math.PI / 5) {
    if (this.flat) return;
    this.yaw = (this.yaw + angle) % (Math.PI * 2);
    this.render();
  }

  tilt(delta: number) {
    if (this.flat) return;
    this.pitch = THREE.MathUtils.clamp(this.pitch + delta, 0.24, 1.42);
    this.render();
  }

  zoom(factor: number, cursor?: [number, number]) {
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
    const previous = this.flat ? this.imagery : this.world.scene;
    previous?.remove(this.selectedOutline);
    previous?.remove(this.markerGroup);
    if (visible) this.savedYaw = this.yaw;
    this.flat = visible;
    this.walker.setEnabled(!visible);
    (document.getElementById('sit-action') as HTMLButtonElement).disabled = visible;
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

  private get viewPitch() {
    return this.flat ? Math.PI / 2 - 0.0001 : this.pitch;
  }

  private updateCamera() {
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    const half = this.span / 2;
    this.camera.left = -half * width / height;
    this.camera.right = -this.camera.left;
    this.camera.top = half;
    this.camera.bottom = -half;
    this.camera.near = 0.1;
    this.camera.far = 6500;
    const radius = !this.flat && this.entranceView ? 7 : 3100;
    this.camera.position.copy(this.target).add(new THREE.Vector3(
      Math.sin(this.yaw) * Math.cos(this.viewPitch) * radius,
      Math.sin(this.viewPitch) * radius,
      Math.cos(this.yaw) * Math.cos(this.viewPitch) * radius,
    ));
    this.camera.lookAt(this.target);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  private render() {
    if (this.framePending) return;
    this.framePending = true;
    requestAnimationFrame(() => {
      this.framePending = false;
      this.updateCamera();
      const width = this.host.clientWidth, height = this.host.clientHeight;
      if (width !== this.size[0] || height !== this.size[1]) {
        this.size = [width, height];
        this.renderer.setSize(width, height, false);
      }
      const scene = this.flat ? this.imagery ?? this.world.scene : this.world.scene;
      this.renderer.render(scene, this.camera);
      this.drawPhotoArrow(width,height);
      this.afterDraw();
    });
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
    const ground = this.flat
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
      if (index >= 0 && this.onEntrance(doors.entrances[index])) {
        this.walker.release();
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
    this.canvas.addEventListener('contextmenu', (event) => event.preventDefault());
    this.canvas.addEventListener('wheel', (event) => {
      event.preventDefault();
      this.zoom(Math.exp(THREE.MathUtils.clamp(event.deltaY, -150, 150) * 0.0028), [event.clientX, event.clientY]);
    }, { passive: false });
    this.canvas.addEventListener('pointerdown', (event) => {
      if (!pointers.size) dragged = event.button !== 0;
      pointers.set(event.pointerId, [event.clientX, event.clientY]);
      this.canvas.setPointerCapture(event.pointerId);
      this.canvas.classList.add('dragging');
    });
    this.canvas.addEventListener('pointermove', (event) => {
      const previous = pointers.get(event.pointerId);
      if (!previous) return;
      const next: Point = [event.clientX, event.clientY];
      const [dx, dy] = [next[0] - previous[0], next[1] - previous[1]];
      pointers.set(event.pointerId, next);
      const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
      if (other) {
        dragged = true;
        const before = Math.hypot(previous[0] - other[0], previous[1] - other[1]);
        const after = Math.hypot(next[0] - other[0], next[1] - other[1]);
        if (before > 5 && after > 5) this.zoom(before / after, [(next[0] + other[0]) / 2, (next[1] + other[1]) / 2]);
        this.pan(dx / 2, dy / 2);
      } else if (dragged || Math.abs(dx) + Math.abs(dy) > 2) {
        dragged = true;
        if ((event.buttons & 2) || event.shiftKey) {
          this.rotate(dx * 0.011);
          this.tilt(-dy * 0.008);
        } else this.pan(dx, dy);
      }
    });
    const finish = (event: PointerEvent) => {
      const wasDown = pointers.delete(event.pointerId);
      if (!pointers.size) this.canvas.classList.remove('dragging');
      if (wasDown && !dragged && event.type === 'pointerup') this.pick(event.clientX, event.clientY);
    };
    this.canvas.addEventListener('pointerup', finish);
    this.canvas.addEventListener('pointercancel', finish);
    this.canvas.addEventListener('lostpointercapture', finish);
    window.addEventListener('keydown', (event) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey ||
          (event.target instanceof Element && event.target.closest('input, textarea, select, button, [contenteditable], dialog'))) return;
      if (!event.repeat && event.key.toLowerCase() === 'f') {
        const entrance = this.nearbyEntrance();
        if (entrance && this.onEntrance(entrance)) {
          this.walker.release();
          event.preventDefault();
        }
        return;
      }
      if (this.walker.handleKey(event.key, true, event.shiftKey)) {
        event.preventDefault();
        return;
      }
      const actions: Record<string, () => void> = {
        ArrowUp: () => this.pan(0, 45), ArrowDown: () => this.pan(0, -45),
        ArrowLeft: () => this.pan(45, 0), ArrowRight: () => this.pan(-45, 0),
        q: () => this.rotate(-0.2), e: () => this.rotate(0.2),
        '+': () => this.zoom(0.8), '=': () => this.zoom(0.8), '-': () => this.zoom(1.25),
      };
      if (actions[event.key]) {
        event.preventDefault();
        actions[event.key]();
      }
    });
    window.addEventListener('keyup', (event) => this.walker.handleKey(event.key, false, event.shiftKey));
    this.canvas.addEventListener('blur', () => this.walker.release());
  }
}
