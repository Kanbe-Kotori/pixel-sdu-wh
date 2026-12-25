import { gps, parse } from 'exifr';
import type { Scene } from 'three';
import { maxPasswordLength, minPasswordLength } from '../../../packages/contracts/auth';
import { gateForBuilding, projectLonLat, unproject, type Building, type CampusScene, type Landmark, type Point } from '../../../packages/contracts/scene';
import { photoPlaceKey, type PendingPhotoPlace, type PhotoPlaceRef } from '../../../packages/contracts/photo-places';

interface Session { id: string; displayName: string; role: string; verified: boolean; commandOnly?: boolean }
interface Person extends Session {email:string}
interface IdentityApplication {user_id:string;email:string;display_name:string;note:string;state?:string;decision_note?:string}
interface Photo {
  id: string;
  state: string;
  metadata: {
    targetIds: string[];
    placeRefs?: PhotoPlaceRef[];
    position: { longitude: number; latitude: number } | null;
    bearing: number | null;
    capturedAt: string | null;
    width: number | null;
    height: number | null;
    description?: string;
  };
}
interface RequestItem {
  id: string;
  original_text: string;
  state: string;
  kind: string;
  building_id: string | null;
  payload: Record<string,unknown>;
  assertion_id?: string;
  review_reason?: string;
}
type Panel = 'account' | 'request' | 'photo' | 'mine' | 'review' | 'people';
type PhotoMark = { point: Point; gps?: Point; bearing: number | null; places: Map<string,PhotoPlaceRef> };
type SearchablePhotoPlace = PhotoPlaceRef & {point: Point; aliases?: string[]};
type PhotoTargets = { selected: PhotoPlaceRef[]; pending: PendingPhotoPlace[] };

const statuses: Record<string, string> = { pending: '待审', approved: '已通过', rejected: '已驳回' };

async function api<T>(path: string, data?: unknown, method = 'POST'): Promise<T> {
  const response = await fetch('/api/' + path, data === undefined ? {} : {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? '请求失败。');
  return result;
}

function formText(form: FormData, field: string) {
  return String(form.get(field) ?? '').trim();
}

function formNumber(form: FormData, field: string) {
  const text = formText(form, field);
  return text ? Number(text) : null;
}

async function photoLocation(file: File) {
  const [location, exif] = await Promise.all([
    gps(file).catch(() => undefined),
    parse(file, ['DateTimeOriginal', 'GPSImgDirection']).catch(() => undefined),
  ]);
  return { longitude: location?.longitude ?? null, latitude: location?.latitude ?? null,
    bearing: Number.isFinite(exif?.GPSImgDirection) ? ((exif.GPSImgDirection % 360) + 360) % 360 : null,
    capturedAt: exif?.DateTimeOriginal instanceof Date && Number.isFinite(exif.DateTimeOriginal.getTime())
      ? exif.DateTimeOriginal.toISOString() : null };
}

async function compress(file: File) {
  if (file.size > 24 * 1024 * 1024) throw new Error('单张原图超过 24 MB。');
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  try {
    const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法处理图片。');
    context.drawImage(bitmap,0,0,canvas.width,canvas.height);
    return {
      content: canvas.toDataURL('image/jpeg', 0.86).split(',')[1],
      width: bitmap.width,
      height: bitmap.height,
    };
  } finally {
    bitmap.close();
  }
}

export class ContributionPanel {
  private readonly dialog = document.createElement('dialog');
  private readonly mapBar = document.querySelector<HTMLElement>('#photo-map-step')!;
  private readonly placeQuery = this.mapBar.querySelector<HTMLInputElement>('[data-place-query]')!;
  private readonly placeResults = this.mapBar.querySelector<HTMLElement>('[data-place-results]')!;
  private readonly buildings = new Map<string, Building>();
  private user: Session | null = null;
  private pin: HTMLFormElement | null = null;
  private editing: Photo | null = null;
  private mode: Panel = 'account';
  private photoFiles: File[] = [];
  private photoTime: string | null = null;
  private photoUrl: string | null = null;
  private photoMark: PhotoMark | null = null;
  private photoDraft: PhotoMark | null = null;
  private pendingPhotoPlaces: PendingPhotoPlace[] = [];
  private photoStep = 0;
  private photoLayer?: Scene;
  private photoReady = false;
  private requestPicking = false;
  private requestLandmark: Landmark | null = null;
  private attachmentPage = 0;
  private attachmentLoad = 0;
  private readonly attachments = new Map<string,Photo>();
  private authMode: 'login' | 'register' = 'login';

  constructor(private readonly scene: CampusScene, private readonly selected: () => Building | Landmark | null,
              private readonly emailEnabled: boolean, private readonly accountChanged: () => Promise<void>,
              private readonly focusMap: (point: Point) => void,
              private readonly photoGuide?: (point: Point | null, bearing: number | null, targets: PhotoTargets | null, layer?: Scene) => void,
              private readonly satellite?: {bundledScene(): Promise<Scene>; photoLabel:string; credit:string}) {
    this.dialog.className = 'contribution-dialog';
    this.dialog.setAttribute('aria-label', '参与维护');
    this.dialog.innerHTML = `
      <div class="contribution-header"><h2 data-title>账号</h2><button type="button" data-close aria-label="关闭">×</button></div>
      <p data-feedback role="status"></p>
      <div data-auth>
        <section data-auth-login>
        <form data-password>
          <label>邮箱<input name="email" type="email" autocomplete="username" required></label>
          <label>密码<input name="password" type="password" autocomplete="current-password" maxlength="${maxPasswordLength}" required></label>
          <button type="submit">密码登录</button>
        </form>
      <form data-login>
        <label>邮箱<input name="email" type="email" required></label>
        <label>昵称<input name="displayName" maxlength="32"></label>
        <label>验证码<input name="code" inputmode="numeric" maxlength="6" autocomplete="one-time-code"></label>
        <div><button type="button" data-code>发验证码</button> <button type="submit">登录</button></div>
      </form>
      <details data-invite-login><summary>使用管理员签发的登录码</summary>
      <form data-invite hidden>
        <label>管理员签发的登录码<input name="invite" type="password" required maxlength="64" autocomplete="off"></label>
        <button type="submit">使用登录码登录</button>
      </form>
      </details>
      <button type="button" data-to-register>去注册</button>
      </section>
      <section data-auth-register hidden>
        <form data-register>
          <label>邮箱<input name="email" type="email" autocomplete="username" required></label>
          <label>昵称<input name="displayName" maxlength="32" required></label>
          <label>密码（${minPasswordLength}–${maxPasswordLength} 字符）<input name="password" type="password" autocomplete="new-password" minlength="${minPasswordLength}" maxlength="${maxPasswordLength}" required></label>
          <label>确认密码<input name="confirm" type="password" autocomplete="new-password" minlength="${minPasswordLength}" maxlength="${maxPasswordLength}" required></label>
          <button type="submit">注册并登录</button>
        </form>
        <button type="button" data-to-login>去登录</button>
      </section></div>
      <div data-work hidden>
        <section data-panel="account">
        <div class="contribution-user"><b data-user></b><button type="button" data-logout>退出登录</button></div>
        <p data-command-account hidden>此账号由本机终端启动。</p>
        <details data-password-settings><summary>修改密码</summary>
          <form data-change-password>
            <label>当前密码（首次设置可留空）<input name="currentPassword" type="password" autocomplete="current-password" maxlength="${maxPasswordLength}"></label>
            <label>新密码（${minPasswordLength}–${maxPasswordLength} 字符）<input name="newPassword" type="password" autocomplete="new-password" minlength="${minPasswordLength}" maxlength="${maxPasswordLength}" required></label>
            <label>确认新密码<input name="confirm" type="password" autocomplete="new-password" minlength="${minPasswordLength}" maxlength="${maxPasswordLength}" required></label>
            <button type="submit">保存密码</button>
          </form>
        </details>
        <details data-own-identity><summary>申请校内身份核验</summary>
          <p data-identity-status role="status"></p>
          <form data-identity-apply>
            <label>校内身份说明<textarea name="note" required maxlength="256" rows="2"></textarea></label>
            <button type="submit">提交核验申请</button>
          </form>
        </details>
        <details data-campus-details><summary>校内身份验证</summary>
          <form data-campus>
            <label>校内邮箱<input name="email" type="email" required></label>
            <label>验证码<input name="code" inputmode="numeric" maxlength="6"></label>
            <div><button type="button" data-campus-code>发验证码</button> <button type="submit">验证</button></div>
          </form>
        </details>
        </section>
        <section data-panel="people" hidden>
        <details open><summary>核验校内身份申请</summary>
          <ul data-identity-queue></ul>
        </details>
        <details><summary>直接授予校内身份</summary>
          <form data-find-identity>
            <label>邮箱、昵称或用户 ID<input name="q" type="search" required maxlength="254"></label>
            <button type="submit">搜索账号</button>
          </form>
          <ul data-identity-results></ul>
        </details>
        <div data-admin hidden>
          <details><summary>管理员签发登录码</summary>
          <form data-admin-invite>
            <label>账号邮箱<input name="email" type="email" required></label>
            <label>昵称<input name="displayName" maxlength="32"></label>
            <button type="submit">签发登录码</button>
          </form>
          <label data-admin-code hidden>管理员签发的登录码<input readonly autocomplete="off"></label>
          </details>
          <details open><summary>管理员和审核员名册</summary>
          <ul data-staff-list></ul>
          <form data-admin-role hidden>
            <label>邮箱、昵称或用户 ID<input name="q" type="search" required maxlength="254"></label>
            <button type="submit">搜索账号</button>
          </form>
          <ul data-staff-results></ul>
          <button type="button" data-add-staff>新增审核员</button>
          </details>
          <p data-admin-result role="status"></p>
        </div>
        </section>
        <section data-panel="photo" hidden>
          <form data-photo>
            <label>选择照片<input name="files" type="file" accept="image/jpeg,image/png,image/webp" multiple></label>
            <p data-photo-location role="status"></p>
            <img data-photo-preview class="contribution-preview" alt="当前待投稿照片" hidden>
            <div data-photo-mark-summary hidden><p data-photo-marked role="status"></p>
              <button type="button" data-photo-mark>在地图上标注</button></div>
            <label>照片说明（选填）<textarea name="description" rows="2" maxlength="1000"></textarea></label>
            <div><button type="submit" data-photo-save disabled>提交照片</button>
              <button type="button" data-photo-cancel hidden>取消编辑</button></div>
          </form>
        </section>
        <section data-panel="request" hidden>
          <form data-request>
            <label data-request-kind>要反馈什么<select name="kind"><option value="text">地图问题或建议</option><option value="height">高度或层数有误</option><option value="demolished">建筑已拆除</option><option value="membership">校内外归属有误</option><option value="missing">地图上缺少建筑</option></select></label>
            <p data-request-landmark hidden></p>
            <div data-request-building>
              <input type="hidden" name="target"><p data-request-target>未选择建筑</p>
              <button type="button" data-request-pick>在地图上选建筑</button>
              <button type="button" data-request-clear hidden>取消所选建筑</button>
            </div>
            <div data-height hidden class="form-columns"><label>建筑高度（米）<input name="height" type="number" min="0.1" max="200" step="any"></label><label>层数<input name="levels" type="number" min="1" max="60" step="1"></label></div>
            <label data-membership hidden>实际归属<select name="campus"><option value="yes">校内</option><option value="no">校外</option></select></label>
            <div data-missing hidden><input name="longitude" type="hidden"><input name="latitude" type="hidden">
              <p data-missing-location>未标记位置</p><button type="button" data-pin>在地图上选位置</button></div>
            <details data-attachments><summary>添加参考照片（选填）</summary>
              <p>可选你上传过且已通过审核的照片。</p>
              <label>按建筑名称或照片说明搜索<input type="search" data-attachment-search maxlength="100"></label>
              <div class="attachment-grid" data-attachment-results></div>
              <p data-attachment-status role="status"></p>
              <div class="attachment-pages">
                <button type="button" data-attachment-prev disabled>上一页</button>
                <button type="button" data-attachment-next disabled>下一页</button>
              </div>
            </details>
            <div class="attachment-selected" data-attachment-selected></div>
            <label>具体情况<textarea name="text" rows="2" maxlength="1000"></textarea></label>
            <button type="submit">提交反馈</button>
          </form>
        </section>
        <section data-panel="mine" hidden><h3>问题反馈</h3><ul data-requests></ul><h3>照片投稿</h3><ul data-photos></ul></section>
        <section data-panel="review" data-review hidden>
          <button type="button" data-queue>刷新待审内容</button>
          <details open><summary>直接审核</summary><ul data-queue-results></ul></details>
          <details open><summary>文字待处理</summary><p>集中查看和导出文字投稿，供管理员分批整理。</p>
            <button type="button" data-text-export>导出待处理文字</button><ul data-text-queue></ul></details>
        </section>
      </div>
    `;
    document.body.append(this.dialog);
    for (const building of scene.buildings) this.buildings.set(building.id, building);
    this.mapBar.querySelector('[data-step-next]')!.addEventListener('click', () => this.advanceMap());
    this.mapBar.querySelector('[data-step-back]')!.addEventListener('click', () => { this.photoStep--; this.paintMap(); });
    this.mapBar.querySelector('[data-step-reset]')!.addEventListener('click', () => {
      const draft=this.photoDraft;
      if (!draft?.gps) return;
      draft.point=draft.gps;
      this.focusMap(draft.point);
      this.paintMap();
    });
    const layer=this.mapBar.querySelector<HTMLButtonElement>('[data-step-layer]')!;
    layer.addEventListener('click', async () => {
      const draft=this.photoDraft;
      if (!draft || !this.satellite) return;
      layer.disabled=true;
      layer.textContent='载入中…';
      try {
        const scene=this.photoLayer ? undefined : await this.satellite.bundledScene();
        if (draft!==this.photoDraft || this.photoStep!==0) return;
        this.photoLayer=scene;
        this.paintMap();
      } catch {
        if (draft===this.photoDraft) layer.textContent='重试载入卫星图';
      } finally {
        layer.disabled=false;
      }
    });
    this.mapBar.querySelector('[data-step-cancel]')!.addEventListener('click', () => this.closeMap());
    this.placeQuery.addEventListener('input',() => this.paintPlaceResults());
    this.placeQuery.addEventListener('keydown',(event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.placeResults.querySelector('button')?.click();
      }
    });
    this.find('[data-close]').addEventListener('click', () => this.dialog.close());
    this.find('[data-photo-cancel]').addEventListener('click', () => this.edit(null));
    this.find('[data-logout]').addEventListener('click', () => this.run(async () => {
      await api('auth/logout', {});
      this.user = null;
      this.authMode = 'login';
      this.resetAttachments();
      this.edit(null);
      await this.refresh();
      await this.accountChanged();
    }));
    this.bind();
  }

  pickGround(point: Point) {
    if (this.photoDraft) {
      if (this.photoStep === 2) return false;
      if (this.photoStep === 0) this.photoDraft.point = point;
      else {
        const [x,y] = this.photoDraft.point;
        const east = point[0] - x, north = point[1] - y;
        if (Math.hypot(east,north) < 1) return true;
        this.photoDraft.bearing = (Math.atan2(east,north) * 180 / Math.PI + 360) % 360;
      }
      this.paintMap();
      return true;
    }
    if (!this.pin) return false;
    const form = this.pin;
    this.pin = null;
    const [longitude,latitude] = unproject(point,this.scene.origin);
    (form.elements.namedItem('longitude') as HTMLInputElement).value = String(longitude);
    (form.elements.namedItem('latitude') as HTMLInputElement).value = String(latitude);
    this.find('[data-missing-location]').textContent = '已标记位置';
    this.closeMap();
    return true;
  }

  pickBuilding(building: Building) {
    if (this.pickPhotoPlace({kind:'building',id:building.id,name:building.name || '未命名建筑'})) return true;
    if (!this.requestPicking) return false;
    this.setRequestBuilding(building);
    this.closeMap();
    return true;
  }

  pickPhotoPlace(place: PhotoPlaceRef) {
    if (!this.photoDraft || this.photoStep !== 2) return false;
    const targets = this.photoDraft.places;
    const key = photoPlaceKey(place);
    if (targets.has(key)) targets.delete(key);
    else if (targets.size < 20) targets.set(key,{kind:place.kind,id:place.id,name:place.name});
    this.paintMap();
    return true;
  }

  private find<T extends HTMLElement = HTMLElement>(selector: string) {
    return this.dialog.querySelector<T>(selector)!;
  }

  private feedback(text: string) {
    this.find('[data-feedback]').textContent = text;
  }

  private async run(action: () => Promise<void>) {
    try {
      this.feedback('');
      await action();
    } catch (error) {
      this.feedback(error instanceof Error ? error.message : '请求失败。');
    }
  }

  open(mode: Panel = 'account',target?: Building | Landmark) {
    if (this.photoDraft || this.requestPicking || this.pin) this.closeMap(false);
    this.mode = mode;
    this.pin = null;
    if (!this.dialog.open) this.authMode = 'login';
    if (mode === 'request') {
      const place = target ?? this.selected();
      this.requestLandmark = place && 'kind' in place ? place : null;
      this.setRequestBuilding(place && !('kind' in place) ? place : null);
      const summary = this.find('[data-request-landmark]');
      summary.textContent = this.requestLandmark ? `地标 · ${this.requestLandmark.name}` : '';
      summary.hidden = !this.requestLandmark;
      this.find('[data-request-kind]').hidden = !!this.requestLandmark;
      if (this.requestLandmark) this.find<HTMLSelectElement>('[name=kind]').value = 'text';
      this.paintRequestKind();
    }
    this.paintPanels();
    if (!this.dialog.open) this.dialog.showModal();
    void this.run(async () => {
      const state = await api<{ user: Session | null }>('auth/me');
      if (this.user?.id !== state.user?.id) this.resetAttachments();
      this.user = state.user;
      await this.refresh();
      if (this.mode === 'review' && this.user && this.user.role !== 'registered') await this.queue();
    });
  }

  private paintAuth() {
    this.find('[data-auth-login]').hidden = this.authMode !== 'login';
    this.find('[data-auth-register]').hidden = this.authMode !== 'register';
    if (!this.user) {
      const title = this.authMode === 'register' ? '注册' : '登录';
      this.find('[data-title]').textContent = title;
      this.dialog.setAttribute('aria-label',title);
    }
  }

  private paintPanels() {
    this.find('[data-invite-login]').hidden = __CAMPUS_BETA__;
    this.find('[data-own-identity]').hidden = __CAMPUS_BETA__;
    this.find('[data-login]').hidden = !!this.user || !this.emailEnabled;
    this.find('[data-invite]').hidden = !!this.user;
    this.find('[data-auth]').hidden = !!this.user;
    this.dialog.querySelectorAll<HTMLElement>('[data-panel]').forEach((panel) => { panel.hidden = panel.dataset.panel !== this.mode; });
    const title = {account:'我的账号',request:'问题反馈',photo:'照片投稿',mine:'我的反馈和照片',
      review:'审核反馈和照片',people:'人员管理'}[this.mode];
    this.find('[data-title]').textContent = title;
    this.dialog.setAttribute('aria-label',title);
    this.paintAuth();
    this.find('[data-campus-details]').hidden = !this.emailEnabled;
    this.find('[data-work]').hidden = !this.user;
    this.find('[data-admin]').hidden = this.user?.role !== 'admin';
    if (this.user?.role !== 'admin') {
      this.find('[data-admin-code]').hidden = true;
      this.find<HTMLInputElement>('[data-admin-code] input').value = '';
    }
    if (!this.user) return;
    this.find('[data-user]').textContent = this.user.displayName + (this.user.verified ? ' · 已认证' : '');
    this.find('[data-command-account]').hidden = !this.user.commandOnly;
    this.find('[data-password-settings]').hidden = !!this.user.commandOnly;
    this.find('[data-review]').hidden = this.mode !== 'review' || this.user.role === 'registered';
    this.find('[data-panel="people"]').hidden = this.mode !== 'people' || this.user.role === 'registered';
    this.find('[data-text-export]').hidden = this.user.role !== 'admin';
  }

  private async refresh() {
    this.paintPanels();
    if (!__CAMPUS_BETA__ && this.user && this.mode === 'account') await this.loadOwnIdentity();
    if (this.user && this.mode === 'people' && this.user.role !== 'registered') await this.loadPeople();
    if (!this.user || this.mode !== 'mine') return;
    const [{photos}, {requests}] = await Promise.all([
      api<{photos:Photo[]}>('photos'), api<{requests:RequestItem[]}>('requests'),
    ]);
    this.find('[data-photos]').replaceChildren(...photos.map((photo) => {
      const row = document.createElement('li');
      row.textContent = this.photoLabel(photo) + ' · ' + statuses[photo.state];
      if (photo.metadata.description) row.append(' · ' + photo.metadata.description);
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.textContent = '修改标注';
      edit.addEventListener('click', () => { this.edit(photo); this.open('photo'); });
      row.append(edit);
      return row;
    }));
    this.find('[data-requests]').replaceChildren(...requests.map((item) => {
      const row = document.createElement('li');
      const state = item.kind === 'text' && item.state === 'pending' ? '文字待处理' : statuses[item.state];
      row.textContent = this.requestLabel(item) + ' · ' + state;
      if (item.assertion_id) {
        const result = document.createElement('small');
        result.textContent = item.kind === 'missing' ? ' · 已记录缺楼位置' : ' · 已纳入地图更新记录';
        row.append(result);
      } else if (item.kind === 'height' && item.state === 'approved') {
        row.append(' · 未采纳数值');
      }
      if (item.review_reason) row.append(' · ' + item.review_reason);
      return row;
    }));
  }

  private edit(photo: Photo | null) {
    this.editing = photo;
    this.photoFiles = [];
    this.photoTime = photo?.metadata.capturedAt ?? null;
    const position = photo?.metadata.position;
    this.photoMark = photo ? {
      point: position ? projectLonLat([position.longitude,position.latitude],this.scene.origin) : this.defaultPhotoPoint(),
      bearing: photo.metadata.bearing,
      places: new Map(this.photoPlaces(photo).map((place) => [photoPlaceKey(place),place])),
    } : null;
    this.photoReady = !!position && photo?.metadata.bearing != null;
    const form = this.find<HTMLFormElement>('[data-photo]');
    form.reset();
    const file = form.elements.namedItem('files') as HTMLInputElement;
    file.disabled = !!photo;
    this.find('[data-photo-save]').textContent = photo ? '保存标注' : '提交照片';
    this.find('[data-photo-cancel]').hidden = !photo;
    this.showPhoto(photo ? '/api/photos/' + photo.id + '/image' : null);
    this.find('[data-photo-location]').textContent = '';
    this.find<HTMLTextAreaElement>('[data-photo] [name=description]').value = photo?.metadata.description ?? '';
    this.paintPhoto();
  }

  private showPhoto(url: string | null) {
    if (this.photoUrl?.startsWith('blob:')) URL.revokeObjectURL(this.photoUrl);
    this.photoUrl = url;
    const preview = this.find<HTMLImageElement>('[data-photo-preview]');
    preview.hidden = !url;
    if (url) preview.src = url;
    else preview.removeAttribute('src');
  }

  private async preparePhoto() {
    const active = this.photoFiles[0];
    if (!active) return;
    this.showPhoto(URL.createObjectURL(active));
    this.photoReady = false;
    this.photoMark = null;
    this.paintPhoto();
    const location = await photoLocation(active);
    if (active !== this.photoFiles[0]) return;
    const point = location.longitude !== null && location.latitude !== null
      ? projectLonLat([location.longitude,location.latitude],this.scene.origin) : null;
    const [west,south,east,north] = this.scene.terrain.bounds;
    const hasGps = point && point[0] >= west && point[0] <= east && point[1] >= south && point[1] <= north;
    // Keep the unedited fix only for this file. Submission sends the confirmed point.
    const gps=hasGps ? point : undefined;
    this.photoMark = {point: gps ?? this.defaultPhotoPoint(), gps, bearing:location.bearing, places:new Map()};
    this.find<HTMLTextAreaElement>('[data-photo] [name=description]').value = '';
    this.photoTime = location.capturedAt;
    const initial = hasGps ? '已读取照片定位' : point ? '照片定位在地图范围外，已定位到校园' : '照片无定位，已定位到校园';
    this.find('[data-photo-location]').textContent = `${active.name} · ${initial} · 剩余 ${this.photoFiles.length} 张`;
    this.paintPhoto();
    if (this.dialog.open && this.mode === 'photo') await this.startPhotoMap();
  }

  private defaultPhotoPoint(): Point {
    const [west,south,east,north] = this.scene.terrain.bounds;
    const fallback = this.scene.travelPoints?.[0]?.arrival ?? this.scene.buildings.find((building) => building.landmark)?.center;
    return fallback ?? [(west+east)/2,(south+north)/2];
  }

  private paintPhoto() {
    const mark = this.photoMark;
    this.find('[data-photo-mark-summary]').hidden = !mark;
    this.find('[data-photo-mark]').textContent = this.photoReady ? '修改地图标注' : '在地图上标注';
    this.find<HTMLButtonElement>('[data-photo-save]').disabled = !this.photoReady;
    const names = mark ? Array.from(mark.places.values(), ({name}) => name) : [];
    this.find('[data-photo-marked]').textContent = this.photoReady && mark
      ? `位置已确认 · 方向 ${Math.round(mark.bearing!) % 360}° · ${names.length ? names.join('、') : '未关联建筑或地标'}`
      : '';
  }

  private async startPhotoMap() {
    const mark = this.photoMark;
    if (!mark || this.photoDraft) return;
    if (!this.photoGuide) {
      this.feedback('此设备没有可用的交互地图，暂时无法标注照片。');
      return;
    }
    const {pending} = await api<{pending:PendingPhotoPlace[]}>('photos/places');
    if (mark !== this.photoMark || this.photoDraft || !this.dialog.open || this.mode !== 'photo') return;
    this.pendingPhotoPlaces = pending;
    this.placeQuery.value = '';
    this.placeResults.replaceChildren();
    this.photoDraft = {...mark,places:new Map(mark.places)};
    this.photoStep = 0;
    this.dialog.close();
    this.focusMap(this.photoDraft.point);
    this.paintMap();
  }

  private paintMap() {
    const draft = this.photoDraft;
    this.mapBar.hidden = !draft && !this.requestPicking && !this.pin;
    const pickingPlaces = !!draft && this.photoStep === 2;
    this.mapBar.closest<HTMLElement>('.map')!.dataset.pick =
      pickingPlaces ? 'photo-buildings' : this.pin || draft ? 'point' : '';
    this.mapBar.querySelector<HTMLElement>('[data-place-search]')!.hidden = !pickingPlaces;
    if (this.mapBar.hidden) return;
    const preview = this.mapBar.querySelector<HTMLImageElement>('[data-step-preview]')!;
    preview.hidden = !draft || !this.photoUrl;
    if (!preview.hidden && preview.getAttribute('src') !== this.photoUrl) preview.src = this.photoUrl!;
    const chosen = pickingPlaces ? [...draft.places.values()] : null;
    const title = ['1 / 3 · 选拍摄点','2 / 3 · 选拍摄方向','3 / 3 · 选照片中的建筑和地标'];
    const choosing = !!draft && this.photoStep===0;
    if (!choosing) this.photoLayer=undefined;
    const layer=this.mapBar.querySelector<HTMLButtonElement>('[data-step-layer]')!;
    layer.hidden=!choosing || !this.satellite;
    if (this.satellite) layer.textContent=this.photoLayer ? '返回模型' : this.satellite.photoLabel;
    const reset=this.mapBar.querySelector<HTMLButtonElement>('[data-step-reset]')!;
    reset.hidden=!choosing || !draft?.gps;
    let positionHelp='点击地图标出拍摄者的站位。';
    if (draft?.gps) {
      const dx=draft.point[0]-draft.gps[0],dy=draft.point[1]-draft.gps[1];
      reset.disabled=Math.hypot(dx,dy)<.05;
      positionHelp=reset.disabled ? '当前为照片 GPS 定位，点地图校正站位。' :
        '相对照片定位，向'+(dx<0?'西':'东')+Math.abs(dx).toFixed(1)+' 米，向'+(dy<0?'南':'北')+Math.abs(dy).toFixed(1)+' 米。';
    }
    if (this.photoLayer) positionHelp+=' · '+this.satellite?.credit;
    const help = [positionHelp,
      '从标记出发，点击镜头朝向的任意位置。',
      `点建筑或地标选中，待补录的标记也可以选。已选 ${chosen?.length ?? 0} 项（最多 20 项），也可以留空。`];
    this.mapBar.querySelector('[data-step-title]')!.textContent = draft ? title[this.photoStep] : this.pin ? '标记遗漏建筑的位置' : '选择要反馈的建筑';
    this.mapBar.querySelector('[data-step-help]')!.textContent = draft ? help[this.photoStep] : '点选后会返回反馈表单。';
    this.mapBar.querySelector<HTMLButtonElement>('[data-step-back]')!.hidden = !draft || this.photoStep === 0;
    const next = this.mapBar.querySelector<HTMLButtonElement>('[data-step-next]')!;
    next.hidden = !draft;
    next.disabled = !!draft && this.photoStep === 1 && draft.bearing === null;
    next.textContent = this.photoStep === 2 ? '完成标注' : '下一步';
    this.mapBar.querySelector('[data-step-cancel]')!.textContent = draft ? '返回照片' : '返回反馈';
    const selection = this.mapBar.querySelector<HTMLElement>('[data-step-buildings]')!;
    selection.hidden = !chosen?.length;
    selection.replaceChildren(...(chosen ?? []).map((place,index) => {
      const remove = document.createElement('button');
      const label = `${index + 1}. ${place.name}`;
      remove.type = 'button';
      remove.textContent = label + ' ×';
      remove.setAttribute('aria-label','移除 ' + label);
      remove.addEventListener('click',() => this.pickPhotoPlace(place));
      return remove;
    }));
    if (draft) this.photoGuide?.(draft.point,draft.bearing,chosen ? {selected:chosen,pending:this.pendingPhotoPlaces} : null,this.photoLayer);
  }

  private paintPlaceResults() {
    const query = this.placeQuery.value.trim().toLocaleLowerCase();
    this.placeResults.replaceChildren();
    if (!query) return;
    const candidates: SearchablePhotoPlace[] = [...this.pendingPhotoPlaces];
    for (const building of this.buildings.values()) {
      if (building.name && building.status !== 'demolished' && !building.duplicateOf && !building.partOf && !gateForBuilding(this.scene,building.id)) {
        candidates.push({kind:'building',id:building.id,name:building.name,point:building.center,aliases:building.aliases});
      }
    }
    for (const place of this.scene.landmarks ?? []) {
      if (place.point) candidates.push({kind:'landmark',id:place.id,name:place.name,point:place.point,aliases:place.aliases});
    }
    const results = candidates.filter(({name,aliases}) =>
      [name,...(aliases ?? [])].some((value) => value.toLocaleLowerCase().includes(query)))
      .sort((a,b) => Number(b.name.toLocaleLowerCase() === query) - Number(a.name.toLocaleLowerCase() === query))
      .slice(0,6);
    if (!results.length) {
      this.placeResults.textContent = '没有匹配的建筑或地标。';
      return;
    }
    for (const place of results) {
      const button = document.createElement('button');
      const chosen = this.photoDraft?.places.has(photoPlaceKey(place));
      button.type = 'button';
      button.textContent = `${chosen ? '取消' : '关联'} ${place.name}`;
      button.addEventListener('click',() => {
        this.placeQuery.value = '';
        this.placeResults.replaceChildren();
        this.focusMap(place.point);
        this.pickPhotoPlace(place);
        this.placeQuery.focus({preventScroll:true});
      });
      this.placeResults.append(button);
    }
  }

  private advanceMap() {
    const draft = this.photoDraft;
    if (!draft) return;
    if (this.photoStep === 2) {
      this.photoMark = draft;
      this.photoReady = true;
      this.paintPhoto();
      this.closeMap();
    } else if (this.photoStep === 0 || draft.bearing !== null) {
      this.photoStep++;
      this.paintMap();
    }
  }

  private closeMap(reopen = true) {
    this.photoLayer=undefined;
    this.photoDraft = null;
    this.requestPicking = false;
    this.pin = null;
    this.paintMap();
    this.photoGuide?.(null,null,null);
    if (reopen && !this.dialog.open) this.dialog.showModal();
  }

  private setRequestBuilding(building: Building | null) {
    this.find<HTMLInputElement>('[name=target]').value = building?.id ?? '';
    this.find('[data-request-target]').textContent = building ? building.name || '已选未命名建筑' : '未选择建筑';
    this.find('[data-request-clear]').hidden = !building;
    if (building) this.find<HTMLSelectElement>('[name=campus]').value = building.campus ? 'yes' : 'no';
  }

  private paintRequestKind() {
    const kind = this.find<HTMLSelectElement>('[name=kind]').value;
    for (const key of ['height','membership','missing']) this.find('[data-' + key + ']').hidden = key !== kind;
    this.find('[data-request-building]').hidden = !!this.requestLandmark || kind === 'missing';
  }

  private photoPlaces(photo: Photo): PhotoPlaceRef[] {
    return photo.metadata.placeRefs ?? (photo.metadata.targetIds ?? []).map((id) =>
      ({kind:'building',id,name:this.buildings.get(id)?.name || '未命名建筑'}));
  }

  private photoLabel(photo: Photo) {
    return this.photoPlaces(photo).map(({name}) => name).join('、') || photo.metadata.description || '校园照片';
  }

  private paintAttachments() {
    this.find('[data-attachment-selected]').replaceChildren(...Array.from(this.attachments.values(), (photo) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = `移除：${this.photoLabel(photo)}`;
      button.addEventListener('click', () => {
        this.attachments.delete(photo.id);
        this.paintAttachments();
        const result = this.find<HTMLButtonElement>(`[data-attachment-id="${photo.id}"]`);
        if (result) { result.textContent = '选择'; result.setAttribute('aria-pressed','false'); }
      });
      return button;
    }));
  }

  private resetAttachments() {
    this.attachmentLoad++;
    this.attachmentPage = 0;
    this.attachments.clear();
    this.find<HTMLDetailsElement>('[data-attachments]').open = false;
    this.find<HTMLInputElement>('[data-attachment-search]').value = '';
    this.find('[data-attachment-results]').replaceChildren();
    this.find('[data-attachment-status]').textContent = '';
    this.paintAttachments();
  }

  private async loadAttachments() {
    const load = ++this.attachmentLoad;
    const status = this.find('[data-attachment-status]');
    status.textContent = '正在加载照片…';
    const query = new URLSearchParams({q: this.find<HTMLInputElement>('[data-attachment-search]').value, page:String(this.attachmentPage)});
    try {
      const {photos,more} = await api<{photos:Photo[];more:boolean}>('photos/attachments?' + query);
      if (load !== this.attachmentLoad) return;
      this.find('[data-attachment-results]').replaceChildren(...photos.map((photo) => {
        const card = document.createElement('div');
        const image = new Image();
        image.src = '/api/photos/' + photo.id + '/image';
        image.alt = '';
        image.loading = 'lazy';
        const label = document.createElement('span');
        label.textContent = this.photoLabel(photo);
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.attachmentId = photo.id;
        const update = () => {
          const chosen = this.attachments.has(photo.id);
          button.textContent = chosen ? '已选 · 移除' : '选择';
          button.setAttribute('aria-pressed',String(chosen));
        };
        button.addEventListener('click', () => {
          if (this.attachments.has(photo.id)) this.attachments.delete(photo.id);
          else if (this.attachments.size < 12) this.attachments.set(photo.id,photo);
          else {
            status.textContent = '最多添加 12 张参考照片。';
            return;
          }
          this.paintAttachments();
          update();
        });
        update();
        card.append(image,label,button);
        return card;
      }));
      status.textContent = photos.length ? `第 ${this.attachmentPage+1} 页` : '没有符合条件的照片。';
      this.find<HTMLButtonElement>('[data-attachment-prev]').disabled = this.attachmentPage === 0;
      this.find<HTMLButtonElement>('[data-attachment-next]').disabled = !more;
    } catch (error) {
      if (load === this.attachmentLoad) status.textContent = error instanceof Error ? error.message : '无法读取照片。';
    }
  }

  private action(label:string,action:()=>void) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click',action);
    return button;
  }

  private async loadOwnIdentity() {
    const {application} = await api<{application:IdentityApplication|null}>('auth/identity-request');
    const state = application?.state;
    this.find('[data-identity-apply]').hidden = !!this.user?.verified || state === 'pending' || state === 'approved';
    this.find('[data-identity-status]').textContent = this.user?.verified || state === 'approved' ? '校内身份已确认。'
      : state === 'pending' ? '申请正在等待核验。'
      : state === 'rejected' ? `申请未通过。${application?.decision_note || '可补充说明后重新申请。'}` : '';
  }

  private async loadPeople() {
    const {applications} = await api<{applications:IdentityApplication[]}>('review/identity-requests');
    const queue = this.find('[data-identity-queue]');
    queue.replaceChildren(...applications.map((item) => {
      const row = document.createElement('li');
      row.textContent = `${item.display_name} · ${item.email} · ${item.note}`;
      for (const [state,label] of [['approved','同意'],['rejected','拒绝']] as const) {
        row.append(this.action(label,() => void this.run(async () => {
          const note = state === 'rejected' ? prompt('拒绝理由（选填）','') : '';
          if (note === null) return;
          await api('review/identity-requests/decision',{userId:item.user_id,state,note});
          await this.loadPeople();
          this.feedback('已保存核验结果。');
        })));
      }
      return row;
    }));
    if (!applications.length) queue.append(Object.assign(document.createElement('li'),{textContent:'没有待核验的申请。'}));
    if (this.user?.role !== 'admin') return;
    const {users} = await api<{users:Person[]}>('admin/users/staff');
    this.find('[data-staff-list]').replaceChildren(...users.map((user) => {
      const row = document.createElement('li');
      row.className = 'staff-row';
      const label = document.createElement('span');
      label.textContent = `${user.displayName} · ${user.email} · ${user.role === 'admin' ? '管理员' : '审核员'}`;
      row.append(label);
      if (user.role === 'reviewer') row.append(this.action('移除',() => {
        if (confirm(`移除 ${user.displayName} 的审核员权限？`)) void this.run(() => this.changeReviewer(user,false));
      }));
      return row;
    }));
  }

  private async changeReviewer(person: Person, enabled: boolean) {
    await api('admin/users/reviewer',{userId:person.id,enabled});
    this.find('[data-admin-result]').textContent = `${person.displayName} · ${enabled ? '已授予审核员权限' : '已移除审核员权限'}`;
    this.find('[data-staff-results]').replaceChildren();
    if (enabled) this.find<HTMLFormElement>('[data-admin-role]').hidden = true;
    await this.loadPeople();
  }

  private async searchPeople(query: string, staff: boolean) {
    const {users} = await api<{users:Person[]}>('review/users/search?' + new URLSearchParams({q:query}));
    const list = this.find(staff ? '[data-staff-results]' : '[data-identity-results]');
    const available = staff ? users.filter((user) => user.role === 'registered') : users;
    list.replaceChildren(...available.map((user) => {
      const row = document.createElement('li');
      row.textContent = `${user.displayName} · ${user.email}`;
      if (staff) row.append(this.action('授予审核员权限',() => void this.run(() => this.changeReviewer(user,true))));
      else if (user.verified) row.append(' · 已确认校内身份');
      else row.append(this.action('授予校内身份',() => void this.run(async () => {
        const evidenceRef = prompt('填写授予依据','');
        if (evidenceRef === null) return;
        await api('review/verify-user',{userId:user.id,evidenceRef});
        await this.searchPeople(query,false);
        await this.loadPeople();
        await this.accountChanged();
        this.feedback('已授予校内身份。');
      })));
      return row;
    }));
    if (!available.length) list.append(Object.assign(document.createElement('li'),{textContent:'没有匹配的账号。'}));
  }

  private bind() {
    const login = this.find<HTMLFormElement>('[data-login]');
    const invite = this.find<HTMLFormElement>('[data-invite]');
    const campus = this.find<HTMLFormElement>('[data-campus]');
    const verify = this.find<HTMLFormElement>('[data-find-identity]');
    const applyIdentity = this.find<HTMLFormElement>('[data-identity-apply]');
    const adminInvite = this.find<HTMLFormElement>('[data-admin-invite]');
    const adminRole = this.find<HTMLFormElement>('[data-admin-role]');
    for (const mode of ['login','register'] as const) {
      this.find(`[data-to-${mode}]`).addEventListener('click',() => {
        this.authMode = mode;
        this.feedback('');
        this.paintAuth();
        this.find<HTMLInputElement>(mode === 'login' ? '[data-password] [name=email]' : '[data-register] [name=email]').focus();
      });
    }
    const changePassword = this.find<HTMLFormElement>('[data-change-password]');
    changePassword.addEventListener('submit',(event) => {
      event.preventDefault();
      void this.run(async () => {
        const values = new FormData(changePassword);
        if (values.get('newPassword') !== values.get('confirm')) throw new Error('两次填写的新密码须一致。');
        await api('auth/password/change',{ currentPassword:values.get('currentPassword'),newPassword:values.get('newPassword') });
        changePassword.reset();
        this.feedback('密码已更新。');
      });
    });
    for (const route of ['register','password'] as const) {
      const form = this.find<HTMLFormElement>(`[data-${route}]`);
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        void this.run(async () => {
          const fields = new FormData(form);
          if (route === 'register' && fields.get('confirm') !== fields.get('password')) throw new Error('两次填写的密码须一致。');
          fields.delete('confirm');
          this.user = (await api<{user:Session}>('auth/' + route,Object.fromEntries(fields))).user;
          form.reset();
          await this.refresh();
          await this.accountChanged();
        });
      });
    }
    adminInvite.addEventListener('submit',(event) => {
      event.preventDefault();
      void this.run(async () => {
        this.find('[data-admin-code]').hidden = true;
        const { invite } = await api<{invite:string}>('admin/invites',Object.fromEntries(new FormData(adminInvite)));
        this.find<HTMLInputElement>('[data-admin-code] input').value = invite;
        this.find('[data-admin-code]').hidden = false;
        this.find('[data-admin-result]').textContent = '管理员签发的登录码可使用一次，有效期 15 分钟。';
      });
    });
    adminRole.addEventListener('submit',(event) => {
      event.preventDefault();
      void this.run(() => this.searchPeople(formText(new FormData(adminRole),'q'),true));
    });
    this.find('[data-add-staff]').addEventListener('click',() => {
      adminRole.hidden = false;
      adminRole.querySelector('input')?.focus();
    });
    verify.addEventListener('submit',(event) => {
      event.preventDefault();
      void this.run(() => this.searchPeople(formText(new FormData(verify),'q'),false));
    });
    applyIdentity.addEventListener('submit',(event) => {
      event.preventDefault();
      void this.run(async () => {
        await api('auth/identity-request',{note:formText(new FormData(applyIdentity),'note')});
        applyIdentity.reset();
        await this.loadOwnIdentity();
      });
    });
    invite.addEventListener('submit',(event) => {
      event.preventDefault();
      void this.run(async () => {
        this.user = (await api<{user: Session}>('auth/invite',{ invite: formText(new FormData(invite),'invite') })).user;
        invite.reset();
        await this.refresh();
        await this.accountChanged();
      });
    });
    this.find('[data-code]').addEventListener('click', () => this.run(async () => {
      await api('auth/code',{ email: formText(new FormData(login),'email') });
      this.feedback('验证码已发送。');
    }));
    login.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.run(async () => {
        this.user = (await api<{ user: Session }>('auth/confirm',Object.fromEntries(new FormData(login)))).user;
        await this.refresh();
        await this.accountChanged();
      });
    });
    this.find('[data-campus-code]').addEventListener('click', () => this.run(async () => {
      await api('auth/campus-code',{email:formText(new FormData(campus),'email')});
      this.feedback('校内邮箱验证码已发送。');
    }));
    campus.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.run(async () => {
        await api('auth/campus-confirm',Object.fromEntries(new FormData(campus)));
        this.user = (await api<{ user: Session }>('auth/me')).user;
        await this.refresh();
      });
    });
    this.dialog.querySelectorAll<HTMLButtonElement>('[data-pin]').forEach((button) => button.addEventListener('click', () => {
      this.pin = button.form;
      if (this.pin) {
        const fields = new FormData(this.pin), lon = formNumber(fields,'longitude'), lat = formNumber(fields,'latitude');
        if (lon !== null && lat !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) this.focusMap(projectLonLat([lon,lat],this.scene.origin));
      }
      this.dialog.close();
      this.paintMap();
    }));
    const photo = this.find<HTMLFormElement>('[data-photo]');
    this.find('[data-photo-mark]').addEventListener('click', () => void this.run(() => this.startPhotoMap()));
    const files = this.find<HTMLInputElement>('[data-photo] [name=files]');
    files.addEventListener('change',() => {
      this.photoFiles = Array.from(files.files ?? []);
      if (!this.photoFiles.length) this.edit(null);
      else void this.run(() => this.preparePhoto());
    });
    photo.addEventListener('submit', (event) => {
      event.preventDefault();
      const button = this.find<HTMLButtonElement>('[data-photo-save]');
      if (button.disabled) return;
      button.disabled = true;
      void this.run(async () => {
        const data = new FormData(photo);
        const mark = this.photoMark;
        if (!this.photoReady || !mark || mark.bearing === null) throw new Error('请先完成地图标注。');
        const [longitude,latitude] = unproject(mark.point,this.scene.origin);
        const tags = {
          placeRefs: [...mark.places.values()], longitude, latitude, bearing: mark.bearing,
          description: formText(data,'description'),
        };
        if (this.editing) {
          const { id, metadata } = this.editing;
          const {state} = await api<{state:string}>('photos/' + id, { ...metadata, ...tags }, 'PATCH');
          this.edit(null);
          await this.refresh();
          this.feedback(state === 'approved' ? '标注已保存。' : '标注已保存，照片返回待审。');
          return;
        }
        const file = this.photoFiles[0];
        if (!file) throw new Error('请选择照片。');
        const {photo: saved,duplicate} = await api<{photo:Photo;duplicate:boolean}>('photos',{
          ...await compress(file),...tags,capturedAt:this.photoTime,
        });
        this.photoFiles.shift();
        if (this.photoFiles.length) await this.preparePhoto();
        else this.edit(null);
        await this.refresh();
        this.feedback(duplicate ? '这张照片已投稿。' : saved.state === 'approved' ? '照片已提交并通过。' : '照片已提交，等待审核。');
      }).finally(() => this.paintPhoto());
    });
    const request = this.find<HTMLFormElement>('[data-request]');
    this.find('[data-request-pick]').addEventListener('click', () => {
      this.requestPicking = true;
      this.dialog.close();
      this.paintMap();
    });
    this.find('[data-request-clear]').addEventListener('click', () => this.setRequestBuilding(null));
    const attachments = this.find<HTMLDetailsElement>('[data-attachments]');
    attachments.addEventListener('toggle', () => { if (attachments.open) void this.loadAttachments(); });
    this.find('[data-attachment-search]').addEventListener('input', () => {
      this.attachmentPage = 0;
      void this.loadAttachments();
    });
    for (const [key,increment] of [['prev',-1],['next',1]] as const) {
      this.find(`[data-attachment-${key}]`).addEventListener('click', () => {
        this.attachmentPage += increment;
        void this.loadAttachments();
      });
    }
    this.find('[name=kind]').addEventListener('change',() => this.paintRequestKind());
    request.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.run(async () => {
        const data = new FormData(request);
        const kind = formText(data,'kind');
        if (!['text','missing'].includes(kind) && !formText(data,'target')) throw new Error('请先在地图上选择要反馈的建筑。');
        if (kind !== 'height' && !formText(data,'text')) throw new Error('请说明你发现的情况。');
        if (kind === 'missing' && formNumber(data,'latitude') === null) throw new Error('请先在地图上标记建筑位置。');
        await api('requests',{ kind, buildingId:formText(data,'target'), landmarkId:this.requestLandmark?.id, text:formText(data,'text'),
          photoIds:[...this.attachments.keys()], height:formNumber(data,'height'), levels:formNumber(data,'levels'),
          campus:formText(data,'campus') === 'yes', longitude:formNumber(data,'longitude'), latitude:formNumber(data,'latitude') });
        this.resetAttachments();
        this.find<HTMLTextAreaElement>('[data-request] [name=text]').value = '';
        await this.refresh();
        this.feedback('反馈已提交。可在「我的反馈和照片」查看进度。');
      });
    });
    this.find('[data-queue]').addEventListener('click', () => this.run(() => this.queue()));
    this.find('[data-text-export]').addEventListener('click',() => void this.run(async () => {
      const batch = await api('review/text-export');
      const url = URL.createObjectURL(new Blob([JSON.stringify(batch,null,2)],{type:'application/json'}));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'campus-text-requests.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url),1000);
    }));
  }

  private async queue() {
    const { photos, requests, text } = await api<{ photos: Photo[]; requests: RequestItem[]; text: RequestItem[] }>('review/queue');
    const item = (type: string, id: string, label: string, request?: RequestItem) => {
      const row = document.createElement('li');
      const title = document.createElement(type === 'photos' ? 'a' : 'span');
      title.textContent = label;
      if (title instanceof HTMLAnchorElement) {
        title.href = '/api/photos/' + id + '/image';
        title.target = '_blank';
        title.rel = 'noopener';
      }
      row.append(title);
      const numeric = request?.kind === 'height';
      if (numeric && this.user?.role !== 'admin') {
        row.append(' · 待管理员确认');
        return row;
      }
      const numericFields = numeric ? this.numberReviewFields(row,request) : null;
      for (const [state,text] of [['approved','通过'],['rejected','驳回']]) {
        if (request?.kind === 'text' && state === 'approved') continue;
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = text;
        button.addEventListener('click', () => this.run(async () => {
          const reason = state === 'rejected' ? prompt('驳回理由') : '';
          if (reason === null) return;
          const numbers = state === 'approved' && numericFields ? Object.fromEntries(numericFields.map((input) =>
            [input.name,input.value ? input.valueAsNumber : null])) : undefined;
          if (state === 'approved' && numericFields?.some((input) => !input.checkValidity())) {
            numericFields.find((input) => !input.checkValidity())?.reportValidity();
            return;
          }
          await api('review/' + type + '/' + id,{ state,reason,numbers });
          await this.queue();
        }));
        row.append(button);
      }
      return row;
    };
    this.find('[data-queue-results]').replaceChildren(
      ...photos.map((photo) => item('photos',photo.id,['待审照片',...this.photoPlaces(photo).map(({name}) => name),
        photo.metadata.description].filter(Boolean).join(' · '))),
      ...requests.filter((request) => request.kind !== 'text').map((request) => item('requests',request.id,this.requestLabel(request),request)),
    );
    this.find('[data-text-queue]').replaceChildren(...text.map((request) => item('requests',request.id,this.requestLabel(request),request)));
    if (!photos.length && !requests.length) this.feedback('当前没有待审记录。');
  }

  private numberReviewFields(row: HTMLLIElement, request: RequestItem) {
    const fields = document.createElement('div');
    fields.className = 'form-columns';
    const inputs = (['height','levels'] as const).map((field) => {
      const label = document.createElement('label');
      label.textContent = field === 'height' ? '采纳高度（米）' : '采纳层数';
      const input = document.createElement('input');
      input.type = 'number';
      input.name = field;
      input.step = field === 'height' ? 'any' : '1';
      input.min = field === 'height' ? '0.1' : '1';
      input.max = field === 'height' ? '200' : '60';
      const suggested = request.payload[field] ?? (request.payload.measure === field ? request.payload.value : null);
      input.value = suggested == null ? '' : String(suggested);
      input.placeholder = '留空不修改';
      label.append(input);
      fields.append(label);
      return input;
    });
    row.append(fields);
    return inputs;
  }

  private requestLabel(item: RequestItem) {
    const target = this.scene.buildings.find(({id}) => id === item.building_id);
    const payload = item.payload ?? {};
    const landmark = (this.scene.landmarks ?? []).find(({id}) => id === payload.landmarkId);
    const numbers = [payload.height == null ? '' : `${payload.height} 米`,payload.levels == null ? '' : `${payload.levels} 层`].filter(Boolean);
    const detail = item.kind === 'height' ? numbers.join(' · ') || `${payload.value} ${payload.measure === 'levels' ? '层' : '米'}`
      : item.kind === 'membership' ? (payload.campus ? '校内' : '校外')
      : item.kind === 'demolished' ? '已拆除'
      : item.kind === 'missing' ? `缺楼 · ${payload.longitude}, ${payload.latitude}` : '文字建议';
    return [landmark?.name ?? (target && (target.name || '未命名建筑')),detail,item.original_text].filter(Boolean).join(' · ');
  }
}
