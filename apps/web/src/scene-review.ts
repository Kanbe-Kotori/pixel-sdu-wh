import type { BuildingEdit, DraftSummary, HeightEdit, SceneVersion } from '../../../packages/contracts/publication';
import type { BuildingCheck } from '../../../packages/contracts/building-checks';
import { projectLonLat, type Building, type CampusScene, type Point } from '../../../packages/contracts/scene';

type Assertion = { id: string; kind: string; original_text: string; payload: Record<string, unknown>; created_at: string };
type Evidence = { assertions: Assertion[]; check?: BuildingCheck; photos: {
  id: string; created_at: string; relationship: string; metadata?: {description?: string; capturedAt?: string|null};
}[] };
type History = SceneVersion & { drafts: DraftSummary[]; events: {
  version: string; previous_version: string; revision: number; kind: string; reason: string; created_at: string;
}[] };

async function request<T>(resource: string, payload?: object): Promise<T> {
  const response = await fetch('/api/review/scene/' + resource,payload && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? '操作失败。');
  return data;
}

const nameOf = (building: Building) => building.name || '未命名建筑';
const date = (value: string) => new Date(value).toLocaleString('zh-CN',{ hour12: false });
const emptyEvidence = { assertions: [], photos: [] };

function node<K extends keyof HTMLElementTagNameMap>(tag: K,text?: string) {
  const item = document.createElement(tag);
  if (text) item.textContent = text;
  return item;
}

function assertDescription(candidate: Assertion) {
  const { kind,payload } = candidate;
  if (kind === 'height') {
    const parts = [payload.height == null ? '' : `${payload.height} 米`,payload.levels == null ? '' : `${payload.levels} 层`];
    return parts.filter(Boolean).join(' · ') || `${payload.value} ${payload.measure === 'levels' ? '层' : '米'}`;
  }
  if (kind === 'membership') return payload.campus ? '校内' : '周边';
  if (kind === 'demolished') return '已拆除';
  if (kind === 'missing') return '缺楼';
  return '文字建议';
}

function mapLink(label: string, buildingId: string, draftId?: string, version?: string) {
  const link = node('a',label);
  const url = new URL(location.href);
  url.search = '';
  url.searchParams.set('building',buildingId);
  if (draftId) url.searchParams.set('draft',draftId);
  if (version) url.searchParams.set('version',version);
  link.href = url.href;
  link.target = '_blank';
  link.rel = 'noopener';
  return link;
}

function footprintComparison(before: Building | null, after: Building) {
  const canvas = node('canvas');
  canvas.width = 492;
  canvas.height = 128;
  canvas.className = 'footprint-comparison';
  canvas.setAttribute('role','img');
  canvas.setAttribute('aria-label','平面轮廓对照，左侧为基准，右侧为草稿。');
  const context = canvas.getContext('2d');
  if (!context) return canvas;
  const points = [before,after].flatMap((item) => item?.polygons.flat(1).flat(1) ?? []);
  const east = points.map(([x]) => x), north = points.map(([,y]) => y);
  const left = Math.min(...east), right = Math.max(...east), bottom = Math.min(...north), top = Math.max(...north);
  const areaWidth = canvas.width / 2;
  const scale = Math.min((areaWidth - 24) / Math.max(right - left,1),(canvas.height - 24) / Math.max(top - bottom,1));
  [before,after].forEach((building,index) => {
    const x0 = areaWidth * (index + 0.5), y0 = canvas.height / 2;
    context.fillStyle = index ? '#e1eadb' : '#eeecdf';
    context.fillRect(index * areaWidth + 1,0,areaWidth - 2,canvas.height);
    if (!building || building.status === 'demolished') return;
    for (const polygon of building.polygons) {
      context.beginPath();
      for (const ring of polygon) {
        ring.forEach(([x,y],i) => {
          const x1 = x0 + (x - (left + right) / 2) * scale, y1 = y0 - (y - (top + bottom) / 2) * scale;
          if (i) context.lineTo(x1,y1);
          else context.moveTo(x1,y1);
        });
        context.closePath();
      }
      context.fillStyle = index ? '#769579' : '#a9a18a';
      context.fill('evenodd');
      context.strokeStyle = '#3d5440';
      context.stroke();
    }
  });
  return canvas;
}

export class SceneReviewPanel {
  private readonly dialog = node('dialog');
  private readonly buildings: Map<string,Building>;
  private readonly drawBar = document.getElementById('scene-draw')!;
  private readonly form: HTMLFormElement;
  private history: History | undefined;
  private missing: Assertion[] = [];
  private evidence: Evidence = emptyEvidence;
  private footprint: Point[] | undefined;
  private drawing: Point[] | undefined;
  private immutableFootprint = false;
  private evidenceRequest = 0;
  private busy = false;

  constructor(private readonly scene: CampusScene, private readonly pageVersion: SceneVersion,
              private readonly selected: () => Building | null,
              private readonly draw: (points: Point[], center?: Point) => void) {
    this.buildings = new Map(scene.buildings.map((building) => [building.id,building]));
    this.dialog.className = 'contribution-dialog scene-review-dialog';
    this.dialog.setAttribute('aria-label','场景审阅与发布');
    this.dialog.innerHTML = `
      <div class="contribution-header"><h2>场景审阅与发布</h2><button type="button" data-close aria-label="关闭">×</button></div>
      <p data-head></p><p data-feedback role="status"></p>
      <details open><summary>建筑审阅</summary>
        <form data-draft>
          <label>要修改哪栋楼<select name="target"></select></label>
          <p class="review-target-help">也可以关闭窗口，先在地图上点楼，再打开这里。</p>
          <label data-new hidden>新建筑名称<input name="name" maxlength="80"></label>
          <fieldset><legend>这栋楼的核对、照片和修改建议</legend><div data-evidence></div><button type="button" data-export>导出当前证据</button></fieldset>
          <div class="form-columns">
            <label>改高度或层数<select name="measure"><option value="">留空或采用勾选的建议</option><option value="height">米</option><option value="levels">层</option></select></label>
            <label>新高度或层数<input name="value" type="number" step="any" min="0" disabled></label>
            <label>归属<select name="campus"><option value="">沿用或取所选证据</option><option value="yes">校内</option><option value="no">周边</option></select></label>
            <label>状态<select name="status"><option value="">沿用或取所选证据</option><option value="existing">现存</option><option value="construction">在建</option><option value="demolished">已拆除</option></select></label>
          </div>
          <div class="review-buttons"><button type="button" data-draw>在地图上绘制轮廓</button><button type="button" data-reset-outline hidden>清除轮廓修改</button></div>
          <p data-outline role="status" hidden></p>
          <label>为什么要改<textarea name="reason" required maxlength="1000" rows="2"></textarea></label>
          <button type="submit" data-build>构建草稿</button>
        </form>
      </details>
      <details open><summary>草稿与版本</summary><div data-drafts></div><div data-compare></div>
        <form data-publish hidden><label>操作理由<textarea name="reason" required maxlength="1000" rows="2"></textarea></label>
          <button type="submit">确认</button></form>
        <div data-history></div>
      </details>`;
    document.body.append(this.dialog);
    this.form = this.find('[data-draft]');
    document.getElementById('scene-review')!.addEventListener('click',() => this.open());
    this.find('[data-close]').addEventListener('click',() => this.dialog.close());
    this.find('[name=target]').addEventListener('change',() => void this.run(() => this.loadEvidence()));
    this.find('[name=measure]').addEventListener('change',() => this.paintInputs());
    this.find('[data-export]').addEventListener('click',() => this.exportEvidence());
    this.find('[data-draw]').addEventListener('click',() => this.beginDrawing());
    this.find('[data-reset-outline]').addEventListener('click',() => {
      this.footprint = undefined;
      this.paintInputs();
    });
    this.form.addEventListener('submit',(event) => {
      event.preventDefault();
      void this.run(() => this.build());
    });
    this.drawBar.querySelector('[data-undo-point]')!.addEventListener('click',() => {
      this.drawing?.pop();
      this.paintDrawing();
    });
    this.drawBar.querySelector('[data-keep-outline]')!.addEventListener('click',() => this.stopDrawing(true));
    this.drawBar.querySelector('[data-cancel-outline]')!.addEventListener('click',() => this.stopDrawing(false));
  }

  pickGround(point: Point) {
    if (!this.drawing) return false;
    if (this.drawing.length < 200) this.drawing.push(point);
    this.paintDrawing();
    return true;
  }

  private find<T extends HTMLElement = HTMLElement>(selector: string) {
    return this.dialog.querySelector<T>(selector)!;
  }

  private get target() { return this.find<HTMLSelectElement>('[name=target]').value; }

  private async run(action: () => Promise<void>) {
    if (this.busy) return;
    this.busy = true;
    this.find('[data-feedback]').textContent = '';
    this.dialog.setAttribute('aria-busy','true');
    const targets = this.find<HTMLSelectElement>('[name=target]');
    targets.disabled = true;
    try { await action(); }
    catch (error) { this.find('[data-feedback]').textContent = error instanceof Error ? error.message : '操作失败。'; }
    finally {
      this.busy = false;
      targets.disabled = false;
      this.dialog.removeAttribute('aria-busy');
    }
  }

  private open() {
    this.dialog.showModal();
    void this.run(async () => {
      const [targets,history] = await Promise.all([
        request<{ targets: { building_id: string; count: number }[]; missing: Assertion[] }>('targets'),
        request<History>('history'),
      ]);
      this.missing = targets.missing;
      const counts = new Map(targets.targets.map((item) => [item.building_id,item.count]));
      const select = this.find<HTMLSelectElement>('[name=target]');
      const selected = this.selected()?.id;
      const places = [...this.buildings.values()].filter(({id}) => id === selected || counts.has(id));
      places.sort((a,b) => Number(b.id === selected) - Number(a.id === selected) || nameOf(a).localeCompare(nameOf(b),'zh-CN'));
      if (!places.length) {
        const first = [...this.buildings.values()].find((building) => building.landmark);
        if (first) places.push(first);
      }
      select.replaceChildren(...places.map((building) => new Option(nameOf(building) +
        (counts.has(building.id) ? ` · ${counts.get(building.id)} 条证据` : ''),building.id)));
      const missing = node('optgroup');
      missing.label = '补录建筑';
      missing.append(new Option('手工补录缺楼','new'),...this.missing.map((item) =>
        new Option('缺楼 · ' + item.original_text.slice(0,45),'new:' + item.id)));
      select.append(missing);
      if (selected && this.buildings.has(selected)) select.value = selected;
      this.showHistory(history);
      await this.loadEvidence();
    });
  }

  private async loadEvidence() {
    const current = this.target;
    this.form.reset();
    this.find<HTMLSelectElement>('[name=target]').value = current;
    this.footprint = undefined;
    this.evidence = emptyEvidence;
    const container = this.find('[data-evidence]');
    container.replaceChildren(node('p','正在读取证据。'));
    const building = this.buildings.get(current);
    this.immutableFootprint = !!building && (building.polygons.length !== 1 || building.polygons[0].length !== 1);
    this.paintInputs();
    const id = ++this.evidenceRequest;
    const missing = this.missing.find((item) => 'new:' + item.id === current);
    const result: Evidence = building ? await request<Evidence>('evidence?buildingId=' + encodeURIComponent(current))
      : { assertions: missing ? [missing] : [], photos: [] };
    if (id !== this.evidenceRequest || current !== this.target) return;
    this.evidence = result;
    const evidenceItems = result.assertions.map((candidate) => {
      const label = node('label');
      label.className = 'evidence-option';
      const checkbox = node('input');
      checkbox.type = 'checkbox'; checkbox.name = 'assertions'; checkbox.value = candidate.id;
      checkbox.checked = missing?.id === candidate.id;
      const detail = node('span',`${assertDescription(candidate)} · ${candidate.original_text}`);
      detail.append(node('small',date(candidate.created_at)));
      label.append(checkbox,detail);
      return label;
    });
    const photos = result.photos.map((photo) => {
      const label = node('label');
      label.className = 'evidence-option';
      const checkbox = node('input');
      checkbox.type = 'checkbox'; checkbox.name = 'photos'; checkbox.value = photo.id;
      const link = node('a');
      link.className = 'evidence-photo';
      const title = photo.relationship === 'nearby' ? '附近可能拍到这栋楼' : '已关联这栋楼的照片';
      const image = node('img');
      image.loading = 'lazy';
      image.alt = '';
      link.href = image.src = '/api/photos/' + photo.id + '/image';
      link.target = '_blank'; link.rel = 'noopener';
      const detail = node('span',photo.metadata?.description || title);
      detail.append(node('small',`${title} · ${date(photo.metadata?.capturedAt ?? photo.created_at)}`));
      link.append(image,detail);
      label.append(checkbox,link);
      return label;
    });
    const checkedBuilding = result.check ? node('label') : null;
    if (checkedBuilding && result.check) {
      checkedBuilding.className = 'evidence-option';
      const checkbox = node('input');
      checkbox.type = 'checkbox';
      checkbox.name = 'checkAt';
      checkbox.value = result.check.at;
      checkedBuilding.append(checkbox,this.describeCheck(result.check));
    }
    container.replaceChildren(...(checkedBuilding ? [checkedBuilding] : []),...photos,...evidenceItems);
    if (!container.children.length) container.append(node('p','暂无已审证据，可填写已核实的人工依据。'));
  }

  private describeCheck(check: BuildingCheck) {
    const statuses: Record<string,string> = {
      keep:'正常',demolished:'已拆除',under_construction:'在建或新建',footprint_off:'轮廓偏差',unsure:'待确认',duplicate:'重复建筑',
    };
    const detail = node('span',`建筑核对 · ${statuses[check.verdict] ?? '备注'}`);
    const fields = [check.membership === undefined ? '' : check.membership ? '校内' : '校外',
      check.duplicate ? '重复对象：' + (this.buildings.get(check.duplicate)?.name || '未命名建筑') : '',check.note];
    if (fields.some(Boolean)) detail.append(node('small',fields.filter(Boolean).join(' · ')));
    detail.append(node('small',date(check.at)));
    return detail;
  }

  private paintInputs() {
    this.find('[data-new]').hidden = !this.target.startsWith('new');
    this.find<HTMLInputElement>('[name=value]').disabled = !this.find<HTMLSelectElement>('[name=measure]').value;
    this.find<HTMLButtonElement>('[data-draw]').disabled = this.immutableFootprint;
    this.find('[data-reset-outline]').hidden = !this.footprint;
    const caption = this.find('[data-outline]');
    caption.hidden = !this.immutableFootprint && !this.footprint;
    caption.textContent = this.immutableFootprint ? '此楼包含内洞或多块轮廓，可先修订高度和状态。'
      : `轮廓草稿 · ${this.footprint?.length ?? 0} 个顶点`;
  }

  private beginDrawing() {
    const building = this.buildings.get(this.target);
    const candidate = this.missing.find((item) => 'new:' + item.id === this.target);
    const {longitude,latitude} = candidate?.payload ?? {};
    const center = building?.center ?? (typeof longitude === 'number' && typeof latitude === 'number'
      ? projectLonLat([longitude,latitude],this.scene.origin) : undefined);
    this.drawing = this.footprint ? [...this.footprint] : [];
    this.dialog.close();
    this.drawBar.hidden = false;
    this.draw(this.drawing,center);
    this.paintDrawing();
  }

  private paintDrawing() {
    this.drawBar.querySelector('[data-point-count]')!.textContent = `${this.drawing?.length ?? 0} 个顶点`;
    (this.drawBar.querySelector('[data-keep-outline]') as HTMLButtonElement).disabled = (this.drawing?.length ?? 0) < 3;
    this.draw(this.drawing ?? []);
  }

  private stopDrawing(save: boolean) {
    if (save && this.drawing) this.footprint = this.drawing;
    this.drawing = undefined;
    this.drawBar.hidden = true;
    this.draw([]);
    this.paintInputs();
    this.dialog.showModal();
  }

  private exportEvidence() {
    const blob = new Blob([JSON.stringify({ building: this.target,sceneVersion: this.pageVersion,...this.evidence },null,2)],
      {type:'application/json'});
    const url = URL.createObjectURL(blob);
    const link = node('a');
    link.href = url; link.download = 'building-evidence.json'; link.click();
    setTimeout(() => URL.revokeObjectURL(url),1000);
  }

  private async build() {
    const data = new FormData(this.form), edits: BuildingEdit = {};
    const measure = data.get('measure');
    if (measure) edits.height = { measure: measure as HeightEdit['measure'], value: Number(data.get('value')) };
    const campus = data.get('campus'), status = data.get('status');
    if (campus) edits.campus = campus === 'yes';
    if (status) edits.status = status as BuildingEdit['status'];
    if (this.footprint) edits.footprint = this.footprint;
    const {draft} = await request<{draft: DraftSummary}>('drafts',{
      revision: this.pageVersion.revision, buildingId: this.target,
      newName: this.target.startsWith('new') ? data.get('name') : undefined,
      reason: data.get('reason'), checkAt: data.get('checkAt') ?? undefined,
      assertionIds: data.getAll('assertions'), photoIds: data.getAll('photos'), edits,
    });
    this.showHistory(await request<History>('history'));
    this.compare(draft);
    this.find('[data-feedback]').textContent = '草稿已构建，可以预览。';
  }

  private showHistory(history: History) {
    this.history = history;
    this.find('[data-head]').textContent = '当前发布版本 v' + history.revision;
    this.find<HTMLButtonElement>('[data-build]').disabled = history.revision !== this.pageVersion.revision;
    this.find('[data-compare]').replaceChildren();
    this.find('[data-publish]').hidden = true;
    const drafts = this.find('[data-drafts]');
    drafts.replaceChildren();
    for (const draft of history.drafts) {
      const button = node('button',`${nameOf(draft.after)} · ${draft.baseRevision !== history.revision ? '基准已过时' : '查看草稿'}`);
      button.type = 'button';
      button.addEventListener('click',() => this.compare(draft));
      drafts.append(button);
    }
    const events = this.find('[data-history]');
    events.replaceChildren();
    if (history.events.length) events.append(node('h3','发布记录'));
    for (const event of history.events) {
      const row = node('p',`v${event.revision} · ${event.kind === 'publish' ? '发布' : '回滚'} · ${date(event.created_at)} · ${event.reason}`);
      if (event.previous_version !== history.version) {
        const button = node('button',`回滚此操作`);
        button.type = 'button';
        button.addEventListener('click',() => {
          this.find('[data-compare]').replaceChildren(node('p',`切回 v${event.revision} 这次操作前的场景。`));
          this.action('rollback',event.previous_version);
        });
        row.append(button);
      }
      events.append(row);
    }
  }

  private compare(draft: DraftSummary) {
    const result = this.find('[data-compare]');
    result.replaceChildren(node('h3',nameOf(draft.after)));
    const view = node('div');
    view.className = 'form-columns';
    const describe = (value: Building | null) => value ? `${value.height} 米 · ${value.area} 平方米 · ${value.campus ? '校内' : '周边'} · ${value.status === 'demolished' ? '已拆除' : value.status === 'construction' ? '在建' : '现存'}` : '新增建筑';
    const before = node('div'), after = node('div');
    before.append(node('b','草稿基准 v' + draft.baseRevision),node('p',describe(draft.before)));
    if (draft.before) before.append(mapLink('打开基准地图',draft.buildingId,undefined,draft.baseVersion));
    after.append(node('b','待发布草稿'),node('p',describe(draft.after)),mapLink('打开三维草稿',draft.buildingId,draft.id));
    view.append(before,after);
    result.append(view,footprintComparison(draft.before,draft.after));
    if (draft.reason) result.append(node('p','修改理由 · ' + draft.reason));
    if (draft.buildingCheck) result.append(this.describeCheck(draft.buildingCheck));
    if (draft.archivedTravelPoints.length) result.append(node('p',`草稿中有 ${draft.archivedTravelPoints.length} 个默认传送点失效。`));
    if (draft.baseRevision === this.history?.revision) this.action('publish',draft.id);
    else {
      this.find('[data-publish]').hidden = true;
      result.append(node('p','此草稿基准已过时，请按当前版本新建草稿。'));
    }
    const discard = node('button','撤销此草稿');
    discard.type = 'button';
    discard.addEventListener('click',() => this.action('discard',draft.id));
    result.append(discard);
  }

  private action(kind: 'publish' | 'rollback' | 'discard', version: string) {
    const form = this.find<HTMLFormElement>('[data-publish]');
    form.reset();
    form.hidden = false;
    this.find<HTMLButtonElement>('[data-publish] button').textContent = {
      publish:'确认发布草稿',rollback:'确认回滚',discard:'确认撤销草稿',
    }[kind];
    form.onsubmit = (event) => {
      event.preventDefault();
      void this.run(async () => {
        const reason = new FormData(form).get('reason');
        if (kind === 'discard') {
          await request('drafts/' + version + '/discard',{ reason });
          this.showHistory(await request<History>('history'));
          this.find('[data-feedback]').textContent = '草稿已撤销。';
          return;
        }
        await request(kind,{ version, revision: this.history?.revision, reason });
        location.reload();
      });
    };
  }
}
