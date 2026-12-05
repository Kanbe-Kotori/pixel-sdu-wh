import { projectLonLat, unproject, type Building, type CampusScene, type Landmark, type Point } from '../../../packages/contracts/scene';
import {checkVerdicts, missingBuildingName, type BuildingCheck, type BuildingChecks, type LandmarkCheck, type MissingBuilding, type NewLandmark} from '../../../packages/contracts/building-checks';
import { makeImageryScene, readLocalImagery } from './imagery';
import type { CampusMap } from './map';

const storage = 'sdwh.campus.local-review.v1';
const api = '/api/admin/building-checks';
type Draft = Omit<BuildingChecks,'revision'>;
type PendingLocation = MissingBuilding | NewLandmark;
type PendingKind = 'building' | 'landmark';

function element<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing review element ${id}`);
  return node as T;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function time(value: unknown) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : new Date().toISOString();
}

export class LocalReview {
  private readonly root = element('review');
  private readonly fields = element<HTMLFieldSetElement>('review-fields');
  private readonly verdict = element<HTMLSelectElement>('review-verdict');
  private readonly membership = element<HTMLSelectElement>('review-membership');
  private readonly duplicate = element<HTMLButtonElement>('review-duplicate');
  private readonly note = element<HTMLTextAreaElement>('review-note');
  private readonly missingButton = element<HTMLButtonElement>('review-missing');
  private readonly newLandmarkButton = element<HTMLButtonElement>('review-new-landmark');
  private readonly pendingName = element<HTMLInputElement>('review-pending-name');
  private readonly missingForm = element<HTMLFormElement>('review-missing-form');
  private readonly missingNote = element<HTMLTextAreaElement>('review-missing-note');
  private readonly landmarkForm = element<HTMLFormElement>('review-landmark-form');
  private readonly landmarkNote = element<HTMLTextAreaElement>('review-landmark-note');
  private readonly landmarkPick = element<HTMLButtonElement>('review-landmark-pick');
  private readonly layer = element<HTMLButtonElement>('review-layer');
  private readonly feedback = element('review-feedback');
  private readonly retry = element<HTMLButtonElement>('review-reload');
  private readonly undo = element<HTMLButtonElement>('review-undo');
  private readonly byId = new Map<string, Building>();
  private readonly bySource = new Map<string, Building>();
  private draft: BuildingChecks = {revision:0,reviews:[],missing:[]};
  private previous: Draft | undefined;
  private ready = false;
  private pending = false;
  private selected: Building | null = null;
  private selectedLandmark: Landmark | null = null;
  private landmarkPoint: Point | undefined;
  private pickingLandmarkPoint = false;
  private missingMode: PendingKind | null = null;
  private movingMissing = false;
  private open = false;
  private missingEdit: PendingLocation | null = null;
  private markers: {point:Point;button:HTMLButtonElement}[] = [];
  private imageryEnabled = false;
  private imageryLoaded = false;
  private duplicateMode = false;
  private duplicateId = '';
  private verdictById = new Map<string,string>();

  constructor(private readonly scene: CampusScene, private readonly map: CampusMap | undefined,
              private readonly changed: () => void) {
    for (const building of scene.buildings) {
      this.byId.set(building.id, building);
      this.bySource.set(building.sourceId, building);
    }
    this.verdict.addEventListener('change', () => this.updateDuplicate());
    element<HTMLFormElement>('review-form').addEventListener('submit', (event) => {
      event.preventDefault();
      this.save();
    });
    this.duplicate.addEventListener('click', () => {
      this.setMissing(false);
      this.setDuplicate(!this.duplicateMode);
      if (this.duplicateMode) this.feedback.textContent = '点选地图上与当前建筑重复的轮廓。';
    });
    const startPending = (kind: PendingKind) => {
      this.setDuplicate(false);
      this.setLandmarkPicking(false);
      this.movingMissing = false;
      this.setMissing(this.missingMode === kind ? false : kind);
    };
    this.missingButton.addEventListener('click', () => startPending('building'));
    this.newLandmarkButton.addEventListener('click', () => startPending('landmark'));
    this.landmarkPick.addEventListener('click',() => {
      this.setMissing(false);
      this.setLandmarkPicking(!this.pickingLandmarkPoint);
    });
    this.landmarkForm.addEventListener('submit',(event) => {
      event.preventDefault();
      if (!this.selectedLandmark) return;
      const item: LandmarkCheck = {id:this.selectedLandmark.id,point:this.landmarkPoint,
        note:this.landmarkNote.value.trim(),at:new Date().toISOString()};
      const landmarks = (this.draft.landmarks ?? []).filter(({id}) => id !== item.id);
      void this.update({...this.draft,landmarks:[...landmarks,item]},'地标核对已保存，等待应用到地图。');
    });
    element('review-missing-move').addEventListener('click', () => {
      if (!this.missingEdit) return;
      this.setDuplicate(false);
      this.setLandmarkPicking(false);
      this.movingMissing = true;
      this.setMissing('name' in this.missingEdit ? 'landmark' : 'building');
    });
    element('review-missing-close').addEventListener('click', () => this.editMissing(null));
    element('review-missing-delete').addEventListener('click', async () => {
      const item = this.missingEdit;
      if (!item) return;
      const change = 'name' in item
        ? {newLandmarks:(this.draft.newLandmarks ?? []).filter(({id}) => id !== item.id)}
        : {missing:this.draft.missing.filter(({id}) => id !== item.id)};
      if (await this.update({...this.draft,...change},'已移除标记。')) {
        this.editMissing(null);
      }
    });
    this.missingForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!this.missingEdit) return;
      const item = {...this.missingEdit,note:this.missingNote.value.trim(),at:new Date().toISOString()};
      if ('name' in item) {
        item.name = this.pendingName.value.trim();
        if (!item.name) {
          this.feedback.textContent = '请填写地标名称。';
          this.pendingName.focus();
          return;
        }
        const newLandmarks = (this.draft.newLandmarks ?? []).filter(({id}) => id !== item.id);
        if (await this.update({...this.draft,newLandmarks:[...newLandmarks,item]},'新增地标申请已保存。')) this.editMissing(null);
      } else {
        const missing = this.draft.missing.filter(({id}) => id !== item.id);
        if (await this.update({...this.draft,missing:[...missing,item]},'遗漏建筑已保存。')) this.editMissing(null);
      }
    });
    this.undo.addEventListener('click', () => {
      if (this.previous) void this.update(this.previous,'已撤销上次保存。',true);
    });
    this.retry.addEventListener('click', () => void this.load());
    const imagery = element<HTMLInputElement>('review-imagery');
    imagery.disabled = !map;
    imagery.addEventListener('change', async () => {
      if (!map || !imagery.files?.length) return;
      try {
        const { image, bounds } = await readLocalImagery(imagery.files);
        map.loadImagery(makeImageryScene(scene, image, bounds));
        this.imageryLoaded = true;
        element('review-imagery-picker').hidden = true;
        this.setImagery(!this.root.hidden);
        this.feedback.textContent = '影像仅在本机用于比对。';
      } catch (error) {
        this.feedback.textContent = error instanceof Error ? error.message : '无法打开影像。';
      } finally {
        imagery.value = '';
      }
    });
    this.layer.disabled = !map;
    this.layer.addEventListener('click', () => void this.toggleImagery());
    void this.load();
  }

  setTarget(building: Building | null) {
    if (this.missingEdit) this.editMissing(null);
    if (this.selected === building && !this.selectedLandmark) return;
    this.selected = building;
    this.selectedLandmark = null;
    this.setLandmarkPicking(false);
    this.setDuplicate(false);
    this.refresh();
  }

  setLandmark(place: Landmark) {
    if (this.missingEdit) this.editMissing(null);
    if (this.selectedLandmark === place) return;
    this.selectedLandmark = place;
    this.selected = null;
    this.setMissing(false);
    this.setLandmarkPicking(false);
    this.setDuplicate(false);
    this.refresh();
  }

  setOpen(open: boolean) {
    this.open = open;
    if (!open) {
      this.setMissing(false);
      this.setLandmarkPicking(false);
      this.setDuplicate(false);
      this.setImagery(false);
    }
    this.showMarkers();
  }

  clickGround(point: Point) {
    if (!this.missingMode && !this.pickingLandmarkPoint) return false;
    const [west, south, east, north] = this.scene.terrain.bounds;
    if (point[0] < west || point[0] > east || point[1] < south || point[1] > north) {
      this.feedback.textContent = '请选择当前地图数据范围内的位置。';
      return true;
    }
    if (this.pickingLandmarkPoint) {
      this.landmarkPoint = point.map((axis) => Math.round(axis*100)/100) as Point;
      this.setLandmarkPicking(false);
      this.paintLandmarkPosition();
      this.feedback.textContent = '位置已选，保存后纳入核对记录。';
      return true;
    }
    const kind = this.missingMode;
    const moving = this.movingMissing ? this.missingEdit : null;
    this.setMissing(false);
    const [longitude, latitude] = unproject(point, this.scene.origin);
    const id = moving?.id ?? globalThis.crypto.randomUUID?.() ?? `missing-${Date.now()}`;
    const pointRecord = {id,longitude,latitude,note:moving ? this.missingNote.value : '',at:new Date().toISOString()};
    this.editMissing(kind === 'landmark' ? {...pointRecord,name:moving ? this.pendingName.value : ''} : pointRecord);
    return true;
  }

  cancelPointPick() {
    this.setMissing(false);
    this.setLandmarkPicking(false);
    this.setDuplicate(false);
  }

  status(building: Building) {
    const saved = this.verdictById.get(building.id);
    if (saved) return saved === 'keep' ? '' : saved;
    if (building.status === 'demolished') return 'demolished';
    if (building.status === 'construction') return 'under_construction';
    if (building.footprintNeedsReview) return 'footprint_off';
    if (building.model?.review) return 'unsure';
    if (building.checked) return '';
    return building.campus ? 'pending' : '';
  }

  pickBuilding(building: Building) {
    if (!this.duplicateMode) return false;
    if (building.id === this.selected?.id) {
      this.feedback.textContent = '请选择另一栋建筑。';
      return true;
    }
    this.duplicateId = building.id;
    this.setDuplicate(false);
    this.feedback.textContent = '已选重复建筑，可以保存核对。';
    return true;
  }

  private setDuplicate(enabled: boolean) {
    this.duplicateMode = enabled;
    this.duplicate.setAttribute('aria-pressed', String(enabled));
    const target = this.byId.get(this.duplicateId);
    this.duplicate.textContent = enabled ? '取消选择' :
      target ? `重复建筑：${target.name || '未命名建筑'}（重选）` : '在地图上选重复的建筑';
  }

  private async toggleImagery() {
    if (this.imageryLoaded) {
      this.setImagery(!this.imageryEnabled);
      return;
    }
    if (!this.map) return;
    this.layer.disabled = true;
    this.feedback.textContent = '正在载入卫星图…';
    try {
      const [image, bounds] = await Promise.all(['image','bounds'].map((part) =>
        fetch('/api/admin/reference-imagery/' + part)));
      if (!image.ok || !bounds.ok) throw new Error();
      const files = [new File([await image.blob()], 'campus-z17.jpg'), new File([await bounds.blob()], 'campus-z17.json')];
      const imagery = await readLocalImagery(files);
      this.map.loadImagery(makeImageryScene(this.scene, imagery.image, imagery.bounds));
      this.imageryLoaded = true;
      this.setImagery(!this.root.hidden);
      this.feedback.textContent = '';
    } catch {
      element('review-imagery-picker').hidden = false;
      this.feedback.textContent = '服务器没有可用的卫星图，可手动选择对照影像。';
    } finally {
      this.layer.disabled = false;
    }
  }

  private setImagery(visible: boolean) {
    this.imageryEnabled = visible;
    this.map?.setImageryMode(visible);
    this.layer.setAttribute('aria-pressed', String(visible));
    this.layer.textContent = visible ? '返回三维地图' : '查看卫星图';
    element('imagery-credit').hidden = !visible;
  }

  private setMissing(kind: PendingKind | false) {
    this.missingMode = kind || null;
    if (!kind) this.movingMissing = false;
    this.missingButton.setAttribute('aria-pressed',String(kind === 'building'));
    this.newLandmarkButton.setAttribute('aria-pressed',String(kind === 'landmark'));
    this.missingButton.textContent = kind === 'building' ? '取消建筑选点' : '标记遗漏的建筑';
    this.newLandmarkButton.textContent = kind === 'landmark' ? '取消地标选点' : '申请新增地标';
    if (kind) this.feedback.textContent = this.movingMissing ? '点地图上的新位置，再保存。'
      : kind === 'building' ? '点地图上的遗漏建筑位置。' : '点地图上要新增地标的位置。';
  }

  private updateDuplicate() {
    this.duplicate.hidden = this.verdict.value !== 'duplicate';
    if (this.duplicate.hidden) this.setDuplicate(false);
  }

  private setLandmarkPicking(enabled: boolean) {
    this.pickingLandmarkPoint = enabled;
    this.landmarkPick.setAttribute('aria-pressed',String(enabled));
    this.landmarkPick.textContent = enabled ? '取消选择位置' : '在地图上选位置';
    if (enabled) this.feedback.textContent = '请点地图上的地标位置，再保存核对。';
  }

  private paintLandmarkPosition() {
    element('review-landmark-position').textContent = this.landmarkPoint
      ? `点位 ${unproject(this.landmarkPoint,this.scene.origin).map((value) => value.toFixed(6)).join(' / ')}` : '点位待确认';
  }

  private refresh() {
    const saved = this.draft.reviews.find((item) => item.id === this.selected?.id);
    this.verdictById = new Map(this.draft.reviews.map((item) => [item.id,item.verdict]));
    const pending = this.draft.reviews.filter((item) => item.verdict === 'unsure').length;
    this.controls();
    this.showTargetForm();
    element('review-target').textContent = this.selected ? this.selected.name || '未命名建筑' : '选择建筑';
    const landmarkCount = this.draft.landmarks?.length ?? 0;
    const additionCount = this.draft.newLandmarks?.length ?? 0;
    element('review-summary').textContent =
      `${this.draft.reviews.length} 条建筑核对 · ${pending} 条待确认 · ${this.draft.missing.length} 个缺楼点` +
      (landmarkCount ? ` · ${landmarkCount} 条地标核对` : '') +
      (additionCount ? ` · ${additionCount} 条新增地标申请` : '');
    if (this.selectedLandmark) {
      const saved = this.draft.landmarks?.find(({id}) => id === this.selectedLandmark?.id);
      element('review-landmark-title').textContent = this.selectedLandmark.name;
      const previousName = saved?.name && saved.name !== this.selectedLandmark.name ? '建议更名为' + saved.name : '';
      this.landmarkNote.value = [saved?.note,previousName].filter(Boolean).join('\n');
      this.landmarkPoint = saved?.point ?? this.selectedLandmark.point;
      this.paintLandmarkPosition();
    }
    const status = this.selected ? this.status(this.selected) : '';
    this.verdict.value = saved?.verdict ?? (status || (this.selected?.checked ? 'keep' : ''));
    if (this.verdict.selectedIndex < 0) this.verdict.value = '';
    this.note.value = saved?.note ?? '';
    this.membership.value = (saved?.membership ?? this.selected?.campus) ? 'campus' : 'outside';
    this.duplicateId = saved?.duplicate ?? '';
    this.setDuplicate(false);
    this.updateDuplicate();
    this.showMarkers();
  }

  private showTargetForm() {
    element('review-form').hidden = !this.selected || !!this.missingEdit;
    this.landmarkForm.hidden = !this.selectedLandmark || !!this.missingEdit;
    this.missingForm.hidden = !this.missingEdit;
  }

  private showMarkers() {
    const newLandmarks = this.draft.newLandmarks ?? [];
    const all = [...this.draft.missing,...newLandmarks].filter((item) =>
      item.id !== this.missingEdit?.id || ('name' in item) !== ('name' in this.missingEdit));
    if (this.missingEdit) all.push(this.missingEdit);
    const makeButton = (item: PendingLocation, center: boolean) => {
      const point = projectLonLat([item.longitude,item.latitude],this.scene.origin);
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'name' in item ? item.name || '新增地标' : missingBuildingName(item);
      button.setAttribute('aria-pressed',String(this.missingEdit?.id === item.id && ('name' in item) === ('name' in this.missingEdit)));
      button.addEventListener('click',() => {
        if (center) this.map?.lookAtGround(point);
        this.editMissing(item);
      });
      return {point,button};
    };
    element('review-missing-list').replaceChildren(...this.draft.missing.map((item) => makeButton(item,true).button));
    element('review-new-landmark-list').replaceChildren(...newLandmarks.map((item) => makeButton(item,true).button));
    this.markers = this.open ? all.map((item) => {
      const marker = makeButton(item,false);
      marker.button.className = 'map-label missing-map-marker';
      marker.button.classList.toggle('new-landmark-marker','name' in item);
      return marker;
    }) : [];
    element('missing-map-markers').replaceChildren(...this.markers.map(({button}) => button));
    this.drawMarkers();
  }

  drawMarkers() {
    if (!this.map) return;
    for (const {point,button} of this.markers) {
      const position = this.map.screenPoint(point);
      button.hidden = !position.visible;
      button.style.left = `${position.x}px`;
      button.style.top = `${position.y}px`;
    }
  }

  private editMissing(item: PendingLocation | null) {
    this.setMissing(false);
    this.setDuplicate(false);
    this.missingEdit = item;
    this.showTargetForm();
    if (item) {
      const landmark = 'name' in item;
      this.pendingName.value = landmark ? item.name : '';
      this.pendingName.required = landmark;
      element('review-pending-name-label').hidden = !landmark;
      element('review-pending-title').textContent = landmark ? '新增地标申请' : '遗漏建筑';
      element('review-pending-note-label').textContent = landmark ? '补充说明（可选）' : '名称或备注';
      element('review-pending-save').textContent = landmark ? '保存地标申请' : '保存标记';
      this.missingNote.value = item.note;
      element('review-missing-coordinates').textContent = `${item.longitude.toFixed(6)}°E · ${item.latitude.toFixed(6)}°N`;
      element('review-missing-delete').hidden = !(landmark ? this.draft.newLandmarks ?? [] : this.draft.missing)
        .some(({id}) => id === item.id);
    }
    this.showMarkers();
  }

  private save() {
    if (!this.selected) return;
    const id = this.selected.id;
    const item: BuildingCheck = { id, verdict: this.verdict.value, note: this.note.value.trim(), at: new Date().toISOString() };
    const campus = this.membership.value === 'campus';
    if (campus !== this.selected.campus) item.membership = campus;
    if (item.verdict === 'duplicate') {
      if (!this.duplicateId) {
        this.feedback.textContent = '请先在地图上选择重复的建筑。';
        return;
      }
      item.duplicate = this.duplicateId;
    }
    const reviews = this.draft.reviews.filter((entry) => entry.id !== id);
    if (item.verdict || item.note || item.membership !== undefined) reviews.push(item);
    void this.update({ ...this.draft, reviews }, '核对已保存到服务器。');
  }

  private controls() {
    this.fields.disabled = !this.selected || this.pending || !this.ready;
    this.missingButton.disabled = !this.map || this.pending || !this.ready;
    this.newLandmarkButton.disabled = this.missingButton.disabled;
    this.undo.hidden = !this.previous;
    this.undo.disabled = this.pending || !this.ready;
    this.retry.disabled = this.pending;
    this.missingForm.querySelector('fieldset')!.disabled = this.pending || !this.ready;
    this.landmarkForm.querySelector('fieldset')!.disabled = this.pending || !this.ready;
    this.landmarkPick.disabled = !this.map;
  }

  private async load() {
    this.pending = true;
    this.ready = false;
    this.controls();
    try {
      const response = await fetch(api);
      if (!response.ok) throw new Error('无法读取服务器上的核对记录。');
      this.draft = await response.json();
      await this.restoreBrowserRecords();
      this.previous = undefined;
      this.ready = true;
      this.retry.hidden = true;
      this.feedback.textContent = '';
    } catch (error) {
      this.retry.hidden = false;
      this.feedback.textContent = error instanceof Error ? error.message : '无法读取核对记录。';
    } finally {
      this.pending = false;
      this.refresh();
      this.changed();
    }
  }

  private async store(value: Draft) {
    const response = await fetch(api,{method:'PUT',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...value,landmarks:value.landmarks ?? [],newLandmarks:value.newLandmarks ?? [],revision:this.draft.revision})});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? '无法保存核对记录。');
    return result as BuildingChecks;
  }

  private async update(value: Draft, message: string, undo = false) {
    if (!this.ready || this.pending) return;
    this.pending = true;
    this.controls();
    try {
      const last = this.draft;
      this.draft = await this.store(value);
      this.previous = undo ? undefined : last;
      this.retry.hidden = true;
      this.feedback.textContent = message;
      this.refresh();
      this.changed();
      return true;
    } catch (error) {
      this.retry.hidden = false;
      this.feedback.textContent = error instanceof Error ? error.message : '无法保存核对记录。';
    } finally {
      this.pending = false;
      this.controls();
    }
    return false;
  }

  private async restoreBrowserRecords() {
    let cached: Draft;
    try {
      const saved = localStorage.getItem(storage);
      if (!saved) return;
      cached = this.parse(JSON.parse(saved));
    } catch {
      return;
    }
    const merge = <T extends {id: string; at: string}>(current: T[], older: T[]) => {
      const records = new Map(current.map((item) => [item.id,item]));
      for (const item of older) {
        if ((records.get(item.id)?.at ?? '') < item.at) records.set(item.id,item);
      }
      return Array.from(records.values());
    };
    const reviews = merge(this.draft.reviews,cached.reviews);
    const missing = merge(this.draft.missing,cached.missing);
    if (JSON.stringify([reviews,missing]) !== JSON.stringify([this.draft.reviews,this.draft.missing])) {
      this.draft = await this.store({...this.draft,reviews,missing});
    }
    try { localStorage.removeItem(storage); } catch { /* Browser storage access may be disabled. */ }
  }

  private parse(input: unknown): Draft {
    const value = record(input);
    if (!Array.isArray(value.reviews)) throw new Error('核对记录格式无效。');
    const id = (key: unknown) => typeof key === 'string' ? (this.byId.get(key) ?? this.bySource.get(key))?.id : undefined;
    const memberships = new Map<string, boolean>();
    for (const raw of Array.isArray(value.assertions) ? value.assertions : []) {
      const item = record(raw), key = id(item.building_id);
      const assignment = record(item.value).v;
      if (key && item.field === 'in_campus' && typeof assignment === 'boolean') memberships.set(key, assignment);
    }
    const reviews: BuildingCheck[] = [];
    for (const raw of value.reviews) {
      const item = record(raw), key = id(item.id ?? item.building_id);
      const verdict = item.verdict;
      if (!key || typeof verdict !== 'string' || (verdict && !checkVerdicts.some((known) => known === verdict))) continue;
      const duplicate = id(item.duplicate ?? item.merge_with);
      const membership = typeof item.membership === 'boolean' ? item.membership : memberships.get(key);
      reviews.push({ id: key, verdict: verdict === 'duplicate' && (!duplicate || duplicate === key) ? 'unsure' : verdict,
        membership, duplicate: duplicate !== key ? duplicate : undefined,
        note: typeof item.note === 'string' ? item.note.slice(0, 1000) : '', at: time(item.at) });
    }
    const missing: MissingBuilding[] = [];
    const markers = Array.isArray(value.missing) ? value.missing : Array.isArray(value.tasks) ? value.tasks : [];
    for (const raw of markers) {
      const item = record(raw);
      const longitude = item.longitude ?? item.lon, latitude = item.latitude ?? item.lat;
      if (typeof item.id !== 'string' || typeof longitude !== 'number' || typeof latitude !== 'number' ||
          !Number.isFinite(longitude) || !Number.isFinite(latitude) || Math.abs(longitude) > 180 || Math.abs(latitude) > 90) continue;
      missing.push({ id: item.id, longitude, latitude,
        note: typeof item.note === 'string' ? item.note.slice(0, 1000) : '', at: time(item.at) });
    }
    return { reviews, missing };
  }
}
